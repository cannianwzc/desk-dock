use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};
use crate::infra::sync::lock_unpoisoned;
use crate::models::desktop_organizer::{DesktopEntry, DesktopEntrySource, DesktopScanSnapshot};
use crate::modules::{BackendModule, ModuleContext};
use crate::platform;

pub const DESKTOP_ORGANIZER_MODULE_ID: &str = "desktop-organizer";
pub const DESKTOP_CHANGED_EVENT: &str = "desktop-organizer://changed";
pub const DESKTOP_ICONS_CHANGED_EVENT: &str = "desktop-organizer://icons-changed";
pub const WATCHDOG_CLI_FLAG: &str = "--desktop-icons-watchdog";

const GUARD_SENTINEL_FILENAME: &str = ".desktop-icons-guard";
const MAX_DESKTOP_ENTRIES: usize = 600;

#[derive(Clone)]
pub struct DesktopOrganizerService {
    enabled: Arc<AtomicBool>,
    shutting_down: Arc<AtomicBool>,
    hid_by_app: Arc<AtomicBool>,
    restore_on_exit: Arc<AtomicBool>,
    watcher_started: Arc<AtomicBool>,
    guard_path: Arc<Mutex<Option<PathBuf>>>,
    watchdog_child: Arc<Mutex<Option<Child>>>,
}

impl Default for DesktopOrganizerService {
    fn default() -> Self {
        Self::new()
    }
}

impl DesktopOrganizerService {
    pub fn new() -> Self {
        Self {
            enabled: Arc::new(AtomicBool::new(true)),
            shutting_down: Arc::new(AtomicBool::new(false)),
            hid_by_app: Arc::new(AtomicBool::new(false)),
            restore_on_exit: Arc::new(AtomicBool::new(true)),
            watcher_started: Arc::new(AtomicBool::new(false)),
            guard_path: Arc::new(Mutex::new(None)),
            watchdog_child: Arc::new(Mutex::new(None)),
        }
    }

    pub fn scan_desktop(include_public: bool) -> DesktopScanSnapshot {
        let (user_dir, public_dir) = platform::get_known_desktop_paths();
        let mut entries = Vec::new();
        let mut seen_paths = HashSet::new();

        if let Some(ref dir) = user_dir {
            collect_desktop_dir(dir, DesktopEntrySource::User, &mut entries, &mut seen_paths);
        }
        if include_public {
            if let Some(ref dir) = public_dir {
                let same_as_user = user_dir.as_ref().is_some_and(|u| {
                    u.to_string_lossy()
                        .eq_ignore_ascii_case(&dir.to_string_lossy())
                });
                if !same_as_user {
                    collect_desktop_dir(
                        dir,
                        DesktopEntrySource::Public,
                        &mut entries,
                        &mut seen_paths,
                    );
                }
            }
        }

        entries.sort_by(|a, b| {
            a.display_name
                .to_lowercase()
                .cmp(&b.display_name.to_lowercase())
                .then_with(|| a.path.cmp(&b.path))
        });
        entries.truncate(MAX_DESKTOP_ENTRIES);

        let scanned_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));

        DesktopScanSnapshot {
            entries,
            user_desktop_dir: user_dir.map(|p| p.to_string_lossy().to_string()),
            public_desktop_dir: public_dir.map(|p| p.to_string_lossy().to_string()),
            icons_visible: Self::get_icons_visible(),
            scanned_at,
        }
    }

    pub fn get_icons_visible() -> bool {
        platform::is_desktop_icons_visible().unwrap_or(true)
    }

    pub fn set_restore_on_exit(&self, enabled: bool) {
        self.restore_on_exit.store(enabled, Ordering::Release);
        self.sync_icon_guard();
    }

    pub fn set_icons_visible(
        &self,
        app: &AppHandle,
        visible: bool,
        restore_on_exit: Option<bool>,
    ) -> AppResult<bool> {
        if let Some(restore) = restore_on_exit {
            self.restore_on_exit.store(restore, Ordering::Release);
        }
        let actual = platform::set_desktop_icons_visible(visible).map_err(AppError::Message)?;
        self.hid_by_app.store(!actual, Ordering::Release);
        self.sync_icon_guard();
        let _ = app.emit(DESKTOP_ICONS_CHANGED_EVENT, actual);
        Ok(actual)
    }

    fn current_guard_path(&self) -> Option<PathBuf> {
        lock_unpoisoned(&self.guard_path, "organizer_guard_path").clone()
    }

    fn sync_icon_guard(&self) {
        let Some(path) = self.current_guard_path() else {
            return;
        };
        let should_guard =
            self.hid_by_app.load(Ordering::Acquire) && self.restore_on_exit.load(Ordering::Acquire);
        if should_guard {
            let pid = std::process::id();
            if let Err(err) = write_guard_sentinel(&path, pid) {
                tracing::warn!(error = %err, "Failed to write desktop icon guard sentinel");
                return;
            }
            self.ensure_watchdog_spawned(&path, pid);
        } else {
            remove_guard_sentinel(&path);
        }
    }

    #[cfg(windows)]
    fn ensure_watchdog_spawned(&self, guard_path: &Path, parent_pid: u32) {
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let mut slot = lock_unpoisoned(&self.watchdog_child, "organizer_watchdog_slot");
        if let Some(child) = slot.as_mut() {
            match child.try_wait() {
                Ok(None) => return,
                Ok(Some(_)) | Err(_) => {
                    *slot = None;
                }
            }
        }

        let Ok(exe_path) = std::env::current_exe() else {
            tracing::warn!("Could not resolve current_exe for desktop icon watchdog");
            return;
        };

        let mut cmd = Command::new(exe_path);
        cmd.arg(WATCHDOG_CLI_FLAG)
            .arg(parent_pid.to_string())
            .arg(guard_path.as_os_str())
            .creation_flags(CREATE_NO_WINDOW);

        match cmd.spawn() {
            Ok(child) => {
                tracing::info!(
                    watchdog_pid = child.id(),
                    parent_pid,
                    "Spawned crash-safe desktop icon restore watchdog"
                );
                *slot = Some(child);
            }
            Err(err) => {
                tracing::warn!(error = %err, "Failed to spawn desktop icon restore watchdog");
            }
        }
    }

    #[cfg(not(windows))]
    fn ensure_watchdog_spawned(&self, _guard_path: &Path, _parent_pid: u32) {}

    pub fn toggle_icons_visible(&self, app: &AppHandle) -> AppResult<bool> {
        let current = Self::get_icons_visible();
        self.set_icons_visible(app, !current, None)
    }

    #[cfg(windows)]
    fn start_watcher(&self, app: AppHandle) {
        if self.watcher_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let (user_dir, public_dir) = platform::get_known_desktop_paths();
        let mut dirs: Vec<PathBuf> = Vec::new();
        if let Some(u) = user_dir {
            dirs.push(u);
        }
        if let Some(p) = public_dir {
            let duplicate = dirs.iter().any(|d| {
                d.to_string_lossy()
                    .eq_ignore_ascii_case(&p.to_string_lossy())
            });
            if !duplicate {
                dirs.push(p);
            }
        }
        if dirs.is_empty() {
            return;
        }

        let enabled = Arc::clone(&self.enabled);
        let shutting_down = Arc::clone(&self.shutting_down);

        let _ = thread::Builder::new()
            .name("deskdock-desktop-watch".to_string())
            .spawn(move || {
                run_desktop_watcher_loop(&app, &dirs, &enabled, &shutting_down);
            });
    }

    #[cfg(not(windows))]
    fn start_watcher(&self, _app: AppHandle) {}
}

impl BackendModule for DesktopOrganizerService {
    fn id(&self) -> &'static str {
        DESKTOP_ORGANIZER_MODULE_ID
    }

    fn on_start(&self, ctx: &ModuleContext<'_>) -> AppResult<()> {
        let guard_file = ctx.storage.base_dir().join(GUARD_SENTINEL_FILENAME);
        *lock_unpoisoned(&self.guard_path, "organizer_guard_init") = Some(guard_file.clone());

        if let Ok(Some(saved)) = ctx
            .storage
            .load_module_typed::<serde_json::Value>(DESKTOP_ORGANIZER_MODULE_ID)
        {
            if let Some(restore) = saved
                .get("restoreIconsOnExit")
                .and_then(serde_json::Value::as_bool)
            {
                self.restore_on_exit.store(restore, Ordering::Release);
            }
        }

        // Startup safety net: if a previous session crashed or lost power while hiding icons
        // (and even the watchdog couldn't run), recover native desktop icons immediately.
        if let Some(prev_pid) = read_guard_sentinel(&guard_file) {
            if prev_pid != std::process::id() && !is_process_alive(prev_pid) {
                remove_guard_sentinel(&guard_file);
                if self.restore_on_exit.load(Ordering::Acquire)
                    && platform::is_desktop_icons_visible() == Some(false)
                {
                    tracing::info!(
                        prev_pid,
                        "Recovered hidden Windows desktop icons left by an unclean previous exit"
                    );
                    let _ = platform::set_desktop_icons_visible(true);
                }
            }
        }

        self.start_watcher(ctx.app.clone());
        Ok(())
    }

    fn on_enabled_changed(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Release);
    }

    fn on_shutdown(&self) {
        self.shutting_down.store(true, Ordering::Release);

        if let Some(path) = self.current_guard_path() {
            remove_guard_sentinel(&path);
        }

        if self.hid_by_app.load(Ordering::Acquire) && self.restore_on_exit.load(Ordering::Acquire) {
            tracing::info!("Restoring native Windows desktop icons on DeskDock exit");
            if let Err(err) = platform::set_desktop_icons_visible(true) {
                tracing::warn!(error = %err, "Failed to restore native desktop icons on exit");
            }
        }
    }
}

fn should_skip_entry(name: &str, meta: &fs::Metadata) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.is_empty()
        || lower == "desktop.ini"
        || lower == "thumbs.db"
        || lower == ".ds_store"
        || lower.starts_with("~$")
    {
        return true;
    }

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM,
        };
        let attrs = meta.file_attributes();
        if (attrs & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM)) != 0 {
            return true;
        }
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        if lower.starts_with('.') {
            return true;
        }
    }

    false
}

pub fn format_display_name(name: &str, is_dir: bool) -> String {
    if is_dir {
        return name.to_string();
    }
    let lower = name.to_ascii_lowercase();
    for suffix in [".lnk", ".url", ".appref-ms"] {
        if lower.ends_with(suffix) && name.len() > suffix.len() {
            return name[..name.len() - suffix.len()].to_string();
        }
    }
    name.to_string()
}

pub fn classify_default_box(name: &str, extension: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folders";
    }
    let ext = extension.to_ascii_lowercase();
    match ext.as_str() {
        "lnk" | "url" | "appref-ms" => "apps",
        "exe" => {
            let lower = name.to_ascii_lowercase();
            let looks_like_installer = lower.contains("setup")
                || lower.contains("install")
                || lower.contains("unins")
                || lower.contains("update")
                || lower.contains("portable");
            if looks_like_installer {
                "archives"
            } else {
                "apps"
            }
        }
        "msi" | "msix" | "appx" | "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso"
        | "cab" => "archives",
        "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "pdf" | "txt" | "md" | "csv" | "wps"
        | "et" | "dps" | "rtf" | "json" | "xml" | "yaml" | "yml" | "log" | "epub" | "xmind"
        | "odt" | "ods" | "odp" => "docs",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "ico" | "tif" | "tiff"
        | "heic" | "psd" | "ai" | "fig" | "sketch" | "mp4" | "mkv" | "mov" | "avi" | "webm"
        | "wmv" | "flv" | "mp3" | "wav" | "flac" | "m4a" | "aac" | "ogg" => "media",
        _ => "other",
    }
}

fn collect_desktop_dir(
    dir: &Path,
    source: DesktopEntrySource,
    out: &mut Vec<DesktopEntry>,
    seen_paths: &mut HashSet<String>,
) {
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    for entry_res in read_dir {
        if out.len() >= MAX_DESKTOP_ENTRIES {
            break;
        }
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if should_skip_entry(&name, &meta) {
            continue;
        }
        let path_str = path.to_string_lossy().to_string();
        let dedup_key = path_str.to_ascii_lowercase();
        if !seen_paths.insert(dedup_key) {
            continue;
        }

        let is_dir = meta.is_dir();
        let extension = if is_dir {
            String::new()
        } else {
            path.extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase)
                .unwrap_or_default()
        };
        let size_bytes = if is_dir { 0 } else { meta.len() };
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        let display_name = format_display_name(&name, is_dir);
        let default_box_id = classify_default_box(&name, &extension, is_dir).to_string();

        out.push(DesktopEntry {
            name,
            display_name,
            path: path_str,
            is_dir,
            extension,
            size_bytes,
            modified_ms,
            source,
            default_box_id,
        });
    }
}

#[cfg(windows)]
fn run_desktop_watcher_loop(
    app: &AppHandle,
    dirs: &[PathBuf],
    enabled: &AtomicBool,
    shutting_down: &AtomicBool,
) {
    use windows_sys::Win32::Foundation::{
        HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        FindCloseChangeNotification, FindFirstChangeNotificationW, FindNextChangeNotification,
        FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME,
    };
    use windows_sys::Win32::System::Threading::WaitForMultipleObjects;

    let mut change_handles: Vec<HANDLE> = Vec::new();
    for dir in dirs {
        let wide = platform::to_wide_null(&dir.to_string_lossy());
        let handle = unsafe {
            FindFirstChangeNotificationW(
                wide.as_ptr(),
                0,
                FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME,
            )
        };
        if !handle.is_null() && handle != INVALID_HANDLE_VALUE {
            change_handles.push(handle);
        }
    }

    if !change_handles.is_empty() {
        while !shutting_down.load(Ordering::Acquire) {
            let result = unsafe {
                WaitForMultipleObjects(change_handles.len() as u32, change_handles.as_ptr(), 0, 500)
            };
            if result == WAIT_TIMEOUT {
                continue;
            }
            if shutting_down.load(Ordering::Acquire) {
                break;
            }
            let idx = result.wrapping_sub(WAIT_OBJECT_0) as usize;
            if idx < change_handles.len() {
                // Coalesce burst file operations (e.g. copy/extract onto Desktop).
                thread::sleep(Duration::from_millis(320));
                if shutting_down.load(Ordering::Acquire) {
                    break;
                }
                for &ch in &change_handles {
                    unsafe {
                        let _ = FindNextChangeNotification(ch);
                    }
                }
                if enabled.load(Ordering::Acquire) {
                    let _ = app.emit(DESKTOP_CHANGED_EVENT, ());
                }
            } else {
                break;
            }
        }
    }

    for ch in change_handles {
        unsafe {
            let _ = FindCloseChangeNotification(ch);
        }
    }
}

fn write_guard_sentinel(path: &Path, pid: u32) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, pid.to_string())
}

fn read_guard_sentinel(path: &Path) -> Option<u32> {
    let raw = fs::read_to_string(path).ok()?;
    raw.trim().parse::<u32>().ok()
}

fn remove_guard_sentinel(path: &Path) {
    let _ = fs::remove_file(path);
}

#[cfg(windows)]
fn is_process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    if pid == 0 {
        return false;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if handle.is_null() {
            return false;
        }
        let status = WaitForSingleObject(handle, 0);
        let _ = CloseHandle(handle);
        status == WAIT_TIMEOUT
    }
}

#[cfg(not(windows))]
fn is_process_alive(_pid: u32) -> bool {
    false
}

#[cfg(windows)]
fn wait_for_parent_exit(parent_pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE,
    };

    if parent_pid == 0 {
        return;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, parent_pid);
        if handle.is_null() {
            return;
        }
        let _ = WaitForSingleObject(handle, INFINITE);
        let _ = CloseHandle(handle);
    }
}

#[cfg(not(windows))]
fn wait_for_parent_exit(_parent_pid: u32) {}

/// Entrypoint invoked by `main.rs` before Tauri / `WebView2` boots when `DeskDock` is spawned
/// as `--desktop-icons-watchdog <parent_pid> <guard_sentinel_path>`.
/// Sleeps on the OS kernel process handle (0% CPU) and restores Windows native desktop icons
/// immediately if the parent process crashes or is hard-killed while icons were hidden.
pub fn try_run_watchdog_from_args() -> bool {
    let mut args = std::env::args_os();
    let _exe = args.next();
    let Some(flag) = args.next() else {
        return false;
    };
    if flag != WATCHDOG_CLI_FLAG {
        return false;
    }

    let parent_pid = args
        .next()
        .and_then(|s| s.to_str().and_then(|v| v.parse::<u32>().ok()))
        .unwrap_or(0);
    let Some(guard_path) = args.next().map(PathBuf::from) else {
        return true;
    };

    if parent_pid == 0 {
        return true;
    }

    wait_for_parent_exit(parent_pid);

    if read_guard_sentinel(&guard_path) == Some(parent_pid) {
        remove_guard_sentinel(&guard_path);
        let _ = platform::set_desktop_icons_visible(true);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_sentinel_roundtrips_and_clears_cleanly() {
        let tmp =
            std::env::temp_dir().join(format!("deskdock-guard-test-{}.tmp", std::process::id()));
        write_guard_sentinel(&tmp, 4242).expect("sentinel should write");
        assert_eq!(read_guard_sentinel(&tmp), Some(4242));
        remove_guard_sentinel(&tmp);
        assert_eq!(read_guard_sentinel(&tmp), None);
    }

    #[test]
    fn classifies_common_desktop_entries_accurately() {
        assert_eq!(classify_default_box("工作资料", "", true), "folders");
        assert_eq!(classify_default_box("微信.lnk", "lnk", false), "apps");
        assert_eq!(classify_default_box("Notion.url", "url", false), "apps");
        assert_eq!(
            classify_default_box("DeskDock_0.1.0_x64-setup.exe", "exe", false),
            "archives"
        );
        assert_eq!(
            classify_default_box("DeskDock-portable-x64.exe", "exe", false),
            "archives"
        );
        assert_eq!(classify_default_box("工具.exe", "exe", false), "apps");
        assert_eq!(classify_default_box("季度汇报.pptx", "pptx", false), "docs");
        assert_eq!(classify_default_box("发票.pdf", "pdf", false), "docs");
        assert_eq!(classify_default_box("截图.png", "png", false), "media");
        assert_eq!(classify_default_box("素材.zip", "zip", false), "archives");
        assert_eq!(classify_default_box("mystery.bin", "bin", false), "other");
    }

    #[test]
    fn formats_shortcut_display_names_cleanly() {
        assert_eq!(format_display_name("微信.lnk", false), "微信");
        assert_eq!(format_display_name("GitHub.URL", false), "GitHub");
        assert_eq!(format_display_name("项目.lnk", true), "项目.lnk");
        assert_eq!(format_display_name("报价单.xlsx", false), "报价单.xlsx");
    }
}
