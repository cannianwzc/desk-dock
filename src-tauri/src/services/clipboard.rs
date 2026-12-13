use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};
use crate::infra::sync::lock_unpoisoned;
use crate::models::clipboard::ClipboardCapturedPayload;
use crate::modules::{BackendModule, ModuleContext};
use crate::platform::{self, ForegroundWindowTracker};
use crate::services::clipboard_image::{
    decode_dib_to_rgba, delete_cached_image, encode_rgba_to_dib, load_png_rgba_in_dir,
    load_preview_data_url_in_dir, prune_orphaned_images, save_clipboard_image,
};

pub const CLIPBOARD_MODULE_ID: &str = "clipboard-history";
pub const CLIPBOARD_CHANGED_EVENT: &str = "clipboard://changed";
const MAX_TEXT_BYTES: usize = 64 * 1024;
const MAX_PREVIEW_BATCH: usize = 96;

#[derive(Deserialize)]
struct ClipboardStoredRefs {
    #[serde(default)]
    entries: Vec<ClipboardEntryRef>,
}

#[derive(Deserialize)]
struct ClipboardEntryRef {
    #[serde(rename = "imagePath")]
    image_path: Option<String>,
}

#[derive(Clone)]
pub struct ClipboardService {
    enabled: Arc<AtomicBool>,
    started: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
    writing_self: Arc<AtomicBool>,
    canon_images_dir: PathBuf,
    last_written_seq: Arc<AtomicU32>,
    msg_hwnd: Arc<AtomicIsize>,
    foreground: ForegroundWindowTracker,
    clipboard_op_lock: Arc<Mutex<()>>,
    paste_lock: Arc<Mutex<()>>,
    worker_handle: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl ClipboardService {
    pub fn new(
        initially_enabled: bool,
        app_data_dir: &Path,
        foreground: ForegroundWindowTracker,
    ) -> Self {
        let images_dir = app_data_dir.join("modules").join("clipboard-images");
        let _ = fs::create_dir_all(&images_dir);
        let canon_images_dir = fs::canonicalize(&images_dir).unwrap_or(images_dir);

        Self {
            enabled: Arc::new(AtomicBool::new(initially_enabled)),
            started: Arc::new(AtomicBool::new(false)),
            shutdown: Arc::new(AtomicBool::new(false)),
            writing_self: Arc::new(AtomicBool::new(false)),
            canon_images_dir,
            last_written_seq: Arc::new(AtomicU32::new(0)),
            msg_hwnd: Arc::new(AtomicIsize::new(0)),
            foreground,
            clipboard_op_lock: Arc::new(Mutex::new(())),
            paste_lock: Arc::new(Mutex::new(())),
            worker_handle: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    pub fn write_text(&self, app: &AppHandle, text: &str) -> AppResult<()> {
        if text.len() > MAX_TEXT_BYTES {
            return Err(AppError::PayloadTooLarge(
                "文本长度超出剪贴板写入上限（64KB）".to_string(),
            ));
        }
        let _op = lock_unpoisoned(&self.clipboard_op_lock, "clipboard_write_text");
        self.writing_self.store(true, Ordering::Release);
        let result = write_clipboard_text(app, text);
        if let Ok(seq) = result {
            if seq != 0 {
                self.last_written_seq.store(seq, Ordering::Release);
            }
        }
        self.writing_self.store(false, Ordering::Release);
        result.map(|_| ())
    }

    /// Writes `text` to the system clipboard and pastes it straight into the active input caret.
    pub fn paste_text(&self, app: &AppHandle, text: &str) -> AppResult<bool> {
        let _guard = lock_unpoisoned(&self.paste_lock, "clipboard_paste_text");
        self.write_text(app, text)?;
        let target_hwnd = self.foreground.last_hwnd();
        Ok(paste_into_active_or_external(app, target_hwnd))
    }

    pub fn write_image(&self, app: &AppHandle, image_path: &str) -> AppResult<()> {
        let (width, height, rgba) = load_png_rgba_in_dir(&self.canon_images_dir, image_path)?;
        let dib = encode_rgba_to_dib(width, height, &rgba)?;
        // Release the full RGBA buffer before allocating the Win32 HGLOBAL copy (cuts 4K peak RAM).
        drop(rgba);

        let _op = lock_unpoisoned(&self.clipboard_op_lock, "clipboard_write_image");
        self.writing_self.store(true, Ordering::Release);
        let result = write_clipboard_dib(app, &dib);
        if let Ok(seq) = result {
            if seq != 0 {
                self.last_written_seq.store(seq, Ordering::Release);
            }
        }
        self.writing_self.store(false, Ordering::Release);
        result.map(|_| ())
    }

    pub fn paste_image(&self, app: &AppHandle, image_path: &str) -> AppResult<bool> {
        let _guard = lock_unpoisoned(&self.paste_lock, "clipboard_paste_image");
        self.write_image(app, image_path)?;
        let target_hwnd = self.foreground.last_hwnd();
        Ok(paste_into_active_or_external(app, target_hwnd))
    }

    pub fn get_image_previews(&self, paths: &[String]) -> HashMap<String, String> {
        let capped = &paths[..paths.len().min(MAX_PREVIEW_BATCH)];
        let mut map = HashMap::with_capacity(capped.len());
        for raw in capped {
            if let Some(preview) = load_preview_data_url_in_dir(&self.canon_images_dir, raw) {
                map.insert(raw.clone(), preview);
            }
        }
        map
    }

    pub fn delete_image(&self, image_path: &str) {
        delete_cached_image(&self.canon_images_dir, image_path);
    }

    pub fn read_current_text() -> Option<String> {
        read_clipboard_text().filter(|text| is_recordable_text(text))
    }

    fn start_watcher(&self, app: AppHandle) {
        if self.started.swap(true, Ordering::AcqRel) {
            return;
        }
        let service = self.clone();
        match thread::Builder::new()
            .name("deskdock-clipboard".to_string())
            .spawn(move || service.run_watch_loop(&app))
        {
            Ok(handle) => {
                *lock_unpoisoned(&self.worker_handle, "clipboard_worker_handle") = Some(handle);
            }
            Err(err) => {
                self.started.store(false, Ordering::Release);
                tracing::error!(error = %err, "Failed to spawn clipboard watcher thread");
            }
        }
    }

    fn handle_clipboard_change(&self, app: &AppHandle, last_seq: &mut u32) {
        let seq = get_clipboard_sequence_number();
        if !self.enabled.load(Ordering::Relaxed) {
            *last_seq = seq;
            return;
        }

        if seq == 0 || seq == *last_seq {
            return;
        }

        // Wait on clipboard_op_lock so any in-progress DeskDock write finishes recording
        // `last_written_seq`, eliminating self-write echo races deterministically.
        let suppressed = {
            let _op = lock_unpoisoned(&self.clipboard_op_lock, "clipboard_watch_check");
            if self.writing_self.load(Ordering::Acquire) {
                true
            } else {
                let written_seq = self.last_written_seq.load(Ordering::Acquire);
                if written_seq != 0 {
                    self.last_written_seq.store(0, Ordering::Release);
                    seq == written_seq
                } else {
                    false
                }
            }
        };
        *last_seq = seq;
        if suppressed {
            return;
        }

        if let Some(text) = read_clipboard_text() {
            if is_recordable_text(&text) {
                let payload = ClipboardCapturedPayload::Text {
                    text,
                    captured_at: now_unix_ms(),
                };
                if let Err(err) = app.emit(CLIPBOARD_CHANGED_EVENT, payload) {
                    tracing::warn!(error = %err, "Failed to emit clipboard text event");
                }
                return;
            }
        }

        if let Some((width, height, rgba)) = read_and_decode_clipboard_dib() {
            match save_clipboard_image(&self.canon_images_dir, width, height, &rgba) {
                Ok(saved) => {
                    let payload = ClipboardCapturedPayload::Image {
                        image_path: saved.image_path,
                        width: saved.width,
                        height: saved.height,
                        image_hash: saved.hash,
                        preview_data_url: saved.preview_data_url,
                        captured_at: now_unix_ms(),
                    };
                    if let Err(err) = app.emit(CLIPBOARD_CHANGED_EVENT, payload) {
                        tracing::warn!(error = %err, "Failed to emit clipboard image event");
                    }
                }
                Err(err) => {
                    tracing::warn!(error = %err, width, height, "Failed to persist clipboard image");
                }
            }
        }
    }

    #[cfg(windows)]
    fn run_watch_loop(&self, app: &AppHandle) {
        self.foreground.seed_from_current(app);
        win_watcher::run_event_driven_watcher(self, app);
    }

    #[cfg(not(windows))]
    fn run_watch_loop(&self, _app: &AppHandle) {}
}

impl BackendModule for ClipboardService {
    fn id(&self) -> &'static str {
        CLIPBOARD_MODULE_ID
    }

    fn on_start(&self, ctx: &ModuleContext<'_>) -> AppResult<()> {
        // Use a lightweight typed deserializer to extract only `imagePath` without building
        // a multi-megabyte serde_json::Value DOM. Skip pruning on parse/IO error so backups stay safe.
        match ctx
            .storage
            .load_module_typed::<ClipboardStoredRefs>(CLIPBOARD_MODULE_ID)
        {
            Ok(Some(refs)) => {
                let referenced: Vec<String> = refs
                    .entries
                    .into_iter()
                    .filter_map(|entry| entry.image_path)
                    .collect();
                prune_orphaned_images(&self.canon_images_dir, &referenced);
            }
            Ok(None) => {
                prune_orphaned_images(&self.canon_images_dir, &[]);
            }
            Err(err) => {
                tracing::warn!(
                    error = %err,
                    "Skipped clipboard image orphan pruning to protect corrupted backup recovery"
                );
            }
        }

        self.start_watcher(ctx.app.clone());
        Ok(())
    }

    fn on_enabled_changed(&self, enabled: bool) {
        self.set_enabled(enabled);
    }

    fn on_shutdown(&self) {
        self.shutdown.store(true, Ordering::Release);
        #[cfg(windows)]
        {
            let raw_hwnd = self.msg_hwnd.load(Ordering::Acquire);
            if raw_hwnd != 0 {
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::PostMessageW(
                        raw_hwnd as windows_sys::Win32::Foundation::HWND,
                        windows_sys::Win32::UI::WindowsAndMessaging::WM_CLOSE,
                        0,
                        0,
                    );
                }
            }
        }
        let handle = lock_unpoisoned(&self.worker_handle, "clipboard_worker_shutdown").take();
        if let Some(h) = handle {
            let _ = h.join();
        }
    }
}

#[cfg(windows)]
mod win_watcher {
    use std::cell::RefCell;
    use std::sync::atomic::Ordering;

    use tauri::AppHandle;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::DataExchange::{
        AddClipboardFormatListener, RemoveClipboardFormatListener,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        PostMessageW, PostQuitMessage, RegisterClassW, TranslateMessage, EVENT_SYSTEM_FOREGROUND,
        HWND_MESSAGE, MSG, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_CLIPBOARDUPDATE,
        WM_CLOSE, WM_DESTROY, WNDCLASSW,
    };

    use super::{get_clipboard_sequence_number, ClipboardService};
    use crate::platform;

    struct WatcherContext {
        service: ClipboardService,
        app: AppHandle,
        own_hwnd: isize,
        last_seq: u32,
    }

    thread_local! {
        static WATCHER_CTX: RefCell<Option<WatcherContext>> = const { RefCell::new(None) };
    }

    struct WatcherCleanup {
        hwnd: HWND,
        listener_added: bool,
        win_event_hook: HWINEVENTHOOK,
        service: ClipboardService,
    }

    impl Drop for WatcherCleanup {
        fn drop(&mut self) {
            WATCHER_CTX.with(|slot| {
                *slot.borrow_mut() = None;
            });
            self.service.msg_hwnd.store(0, Ordering::Release);
            unsafe {
                if !self.win_event_hook.is_null() {
                    UnhookWinEvent(self.win_event_hook);
                }
                if self.listener_added && !self.hwnd.is_null() {
                    RemoveClipboardFormatListener(self.hwnd);
                }
                if !self.hwnd.is_null() {
                    DestroyWindow(self.hwnd);
                }
            }
        }
    }

    unsafe extern "system" fn watcher_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_CLIPBOARDUPDATE => {
                WATCHER_CTX.with(|slot| {
                    if let Ok(mut guard) = slot.try_borrow_mut() {
                        if let Some(ctx) = guard.as_mut() {
                            ctx.service
                                .handle_clipboard_change(&ctx.app, &mut ctx.last_seq);
                        }
                    }
                });
                0
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    unsafe extern "system" fn foreground_event_proc(
        _hook: HWINEVENTHOOK,
        _event: u32,
        hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _event_thread: u32,
        _event_time: u32,
    ) {
        if hwnd.is_null() {
            return;
        }
        let raw = hwnd as isize;
        WATCHER_CTX.with(|slot| {
            if let Ok(guard) = slot.try_borrow() {
                if let Some(ctx) = guard.as_ref() {
                    if raw != ctx.own_hwnd {
                        ctx.service.foreground.record_external(raw);
                    }
                }
            }
        });
    }

    fn register_and_create_message_window() -> Option<HWND> {
        const ERROR_CLASS_ALREADY_EXISTS: u32 = 1410;

        let class_name = platform::to_wide_null("DeskDockClipboardWatcherClass");
        let window_title = platform::to_wide_null("DeskDockClipboardWatcher");
        let hinstance = unsafe { GetModuleHandleW(std::ptr::null()) };

        let wc = WNDCLASSW {
            style: 0,
            lpfnWndProc: Some(watcher_wnd_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinstance,
            hIcon: std::ptr::null_mut(),
            hCursor: std::ptr::null_mut(),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class_name.as_ptr(),
        };

        let atom = unsafe { RegisterClassW(&raw const wc) };
        if atom == 0 && platform::last_os_error() != ERROR_CLASS_ALREADY_EXISTS {
            tracing::error!(
                os_error = platform::last_os_error(),
                "Failed to register clipboard watcher window class"
            );
            return None;
        }

        let hwnd = unsafe {
            CreateWindowExW(
                0,
                class_name.as_ptr(),
                window_title.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                hinstance,
                std::ptr::null(),
            )
        };
        if hwnd.is_null() {
            tracing::error!(
                os_error = platform::last_os_error(),
                "Failed to create hidden message window for clipboard watcher"
            );
            return None;
        }
        Some(hwnd)
    }

    pub fn run_event_driven_watcher(service: &ClipboardService, app: &AppHandle) {
        let Some(hwnd) = register_and_create_message_window() else {
            return;
        };

        let own_hwnd = platform::get_own_hwnd(app) as isize;
        WATCHER_CTX.with(|slot| {
            *slot.borrow_mut() = Some(WatcherContext {
                service: service.clone(),
                app: app.clone(),
                own_hwnd,
                last_seq: get_clipboard_sequence_number(),
            });
        });

        let listener_added = unsafe { AddClipboardFormatListener(hwnd) != 0 };
        if !listener_added {
            tracing::warn!(
                os_error = platform::last_os_error(),
                "AddClipboardFormatListener failed"
            );
        }

        let win_event_hook = unsafe {
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                std::ptr::null_mut(),
                Some(foreground_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
        };
        if win_event_hook.is_null() {
            tracing::warn!(
                os_error = platform::last_os_error(),
                "SetWinEventHook(EVENT_SYSTEM_FOREGROUND) failed"
            );
        }

        let mut cleanup = WatcherCleanup {
            hwnd,
            listener_added,
            win_event_hook,
            service: service.clone(),
        };

        service.msg_hwnd.store(hwnd as isize, Ordering::Release);
        if service.shutdown.load(Ordering::Acquire) {
            unsafe {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
        }

        let mut msg: MSG = unsafe { std::mem::zeroed() };
        loop {
            let status = unsafe { GetMessageW(&raw mut msg, std::ptr::null_mut(), 0, 0) };
            if status <= 0 {
                break;
            }
            unsafe {
                TranslateMessage(&raw const msg);
                DispatchMessageW(&raw const msg);
            }
        }

        // Window has already been destroyed if WM_DESTROY ran via WM_CLOSE.
        cleanup.hwnd = std::ptr::null_mut();
        drop(cleanup);
    }
}

fn is_recordable_text(text: &str) -> bool {
    !text.trim().is_empty() && text.len() <= MAX_TEXT_BYTES
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

#[cfg(windows)]
struct ClipboardGuard;

#[cfg(windows)]
impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::DataExchange::CloseClipboard();
        }
    }
}

#[cfg(windows)]
struct GlobalLockGuard(windows_sys::Win32::Foundation::HGLOBAL);

#[cfg(windows)]
impl Drop for GlobalLockGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::System::Memory::GlobalUnlock(self.0);
            }
        }
    }
}

#[cfg(windows)]
fn get_clipboard_sequence_number() -> u32 {
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    unsafe { GetClipboardSequenceNumber() }
}

#[cfg(not(windows))]
fn get_clipboard_sequence_number() -> u32 {
    0
}

#[cfg(windows)]
fn open_clipboard_with_retry(
    owner: windows_sys::Win32::Foundation::HWND,
) -> Option<ClipboardGuard> {
    use windows_sys::Win32::System::DataExchange::OpenClipboard;

    for _ in 0..5 {
        if unsafe { OpenClipboard(owner) } != 0 {
            return Some(ClipboardGuard);
        }
        thread::sleep(Duration::from_millis(12));
    }
    None
}

#[cfg(windows)]
fn read_clipboard_text() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize};

    const CF_UNICODETEXT: u32 = 13;

    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return None;
        }
        let _clip = open_clipboard_with_retry(std::ptr::null_mut())?;
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            return None;
        }
        let byte_len = GlobalSize(handle);
        if !(2..=MAX_TEXT_BYTES * 2 + 2).contains(&byte_len) {
            return None;
        }
        let ptr = GlobalLock(handle).cast::<u16>();
        if ptr.is_null() {
            return None;
        }
        let _lock = GlobalLockGuard(handle);

        let max_u16 = byte_len / 2;
        let slice = std::slice::from_raw_parts(ptr, max_u16);
        let nul_pos = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        Some(String::from_utf16_lossy(&slice[..nul_pos]))
    }
}

#[cfg(not(windows))]
fn read_clipboard_text() -> Option<String> {
    None
}

/// Decodes `CF_DIB` directly from the `GlobalLock` slice without copying up to 64MB into an
/// intermediate `Vec<u8>`.
#[cfg(windows)]
fn read_and_decode_clipboard_dib() -> Option<(u32, u32, Vec<u8>)> {
    use windows_sys::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize};

    const CF_DIB: u32 = 8;
    const MAX_DIB_BYTES: usize = 64 * 1024 * 1024;

    unsafe {
        if IsClipboardFormatAvailable(CF_DIB) == 0 {
            return None;
        }
        let _clip = open_clipboard_with_retry(std::ptr::null_mut())?;
        let handle = GetClipboardData(CF_DIB);
        if handle.is_null() {
            return None;
        }
        let byte_len = GlobalSize(handle);
        if !(40..=MAX_DIB_BYTES).contains(&byte_len) {
            return None;
        }
        let ptr = GlobalLock(handle).cast::<u8>();
        if ptr.is_null() {
            return None;
        }
        let _lock = GlobalLockGuard(handle);
        let dib_slice = std::slice::from_raw_parts(ptr, byte_len);
        decode_dib_to_rgba(dib_slice)
    }
}

#[cfg(not(windows))]
fn read_and_decode_clipboard_dib() -> Option<(u32, u32, Vec<u8>)> {
    None
}

#[cfg(windows)]
fn write_clipboard_raw(app: &AppHandle, format: u32, payload: &[u8]) -> AppResult<u32> {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{EmptyClipboard, SetClipboardData};
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    let owner = platform::get_own_hwnd(app);
    if owner.is_null() {
        return Err(AppError::Message(
            "主窗口未就绪，无法写入剪贴板".to_string(),
        ));
    }

    unsafe {
        let _clip = open_clipboard_with_retry(owner).ok_or_else(|| {
            AppError::ClipboardBusy("系统剪贴板正被其他程序占用，请稍后重试".to_string())
        })?;

        if EmptyClipboard() == 0 {
            return Err(AppError::Win32 {
                api: "EmptyClipboard",
                code: platform::last_os_error(),
                message: "无法清空系统剪贴板".to_string(),
            });
        }
        let hmem = GlobalAlloc(GMEM_MOVEABLE, payload.len());
        if hmem.is_null() {
            return Err(AppError::Win32 {
                api: "GlobalAlloc",
                code: platform::last_os_error(),
                message: "剪贴板内存分配失败".to_string(),
            });
        }
        let ptr = GlobalLock(hmem).cast::<u8>();
        if ptr.is_null() {
            GlobalFree(hmem);
            return Err(AppError::Win32 {
                api: "GlobalLock",
                code: platform::last_os_error(),
                message: "剪贴板内存锁定失败".to_string(),
            });
        }
        std::ptr::copy_nonoverlapping(payload.as_ptr(), ptr, payload.len());
        GlobalUnlock(hmem);

        if SetClipboardData(format, hmem).is_null() {
            let code = platform::last_os_error();
            GlobalFree(hmem);
            return Err(AppError::Win32 {
                api: "SetClipboardData",
                code,
                message: "写入系统剪贴板失败".to_string(),
            });
        }
    }

    Ok(get_clipboard_sequence_number())
}

#[cfg(windows)]
fn write_clipboard_text(app: &AppHandle, text: &str) -> AppResult<u32> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    const CF_UNICODETEXT: u32 = 13;

    let mut bytes = Vec::with_capacity((text.len() + 1) * 2);
    for code_unit in OsStr::new(text).encode_wide().chain(Some(0)) {
        bytes.extend_from_slice(&code_unit.to_le_bytes());
    }
    write_clipboard_raw(app, CF_UNICODETEXT, &bytes)
}

#[cfg(not(windows))]
fn write_clipboard_text(_app: &AppHandle, _text: &str) -> AppResult<u32> {
    Ok(0)
}

#[cfg(windows)]
fn write_clipboard_dib(app: &AppHandle, dib: &[u8]) -> AppResult<u32> {
    const CF_DIB: u32 = 8;
    write_clipboard_raw(app, CF_DIB, dib)
}

#[cfg(not(windows))]
fn write_clipboard_dib(_app: &AppHandle, _dib: &[u8]) -> AppResult<u32> {
    Ok(0)
}

#[cfg(windows)]
fn paste_into_active_or_external(app: &AppHandle, last_external_raw: isize) -> bool {
    use std::sync::mpsc;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, IsIconic, IsWindow, SetForegroundWindow,
    };

    let own = platform::get_own_hwnd(app);
    platform::set_window_focusable_on_main_thread(app, false);

    for _ in 0..10 {
        if !platform::is_primary_mouse_down() {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }

    let current_fg = unsafe { GetForegroundWindow() };

    if !current_fg.is_null() && current_fg != own {
        thread::sleep(Duration::from_millis(20));
        return send_ctrl_v();
    }

    if last_external_raw == 0 {
        return false;
    }

    let (tx, rx) = mpsc::sync_channel(1);
    let dispatched = app.run_on_main_thread(move || {
        let target = last_external_raw as HWND;
        let ok = unsafe {
            IsWindow(target) != 0 && IsIconic(target) == 0 && SetForegroundWindow(target) != 0
        };
        let _ = tx.send(ok);
    });

    let restored =
        dispatched.is_ok() && rx.recv_timeout(Duration::from_millis(250)).unwrap_or(false);

    if !restored {
        tracing::debug!("Unable to restore external foreground window before Ctrl+V");
        return false;
    }

    thread::sleep(Duration::from_millis(75));
    send_ctrl_v()
}

#[cfg(windows)]
fn send_ctrl_v() -> bool {
    use std::mem::size_of;

    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        MAPVK_VK_TO_VSC, VK_LCONTROL, VK_V,
    };

    let ctrl_scan = unsafe { MapVirtualKeyW(u32::from(VK_LCONTROL), MAPVK_VK_TO_VSC) as u16 };
    let v_scan = unsafe { MapVirtualKeyW(u32::from(VK_V), MAPVK_VK_TO_VSC) as u16 };

    let send_one = |vk: u16, scan: u16, flags: u32| -> bool {
        let input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let sent = unsafe { SendInput(1, &raw const input, size_of::<INPUT>() as i32) };
        if sent == 1 {
            true
        } else {
            tracing::warn!(
                vk,
                os_error = platform::last_os_error(),
                "SendInput rejected (possible UIPI elevation mismatch)"
            );
            false
        }
    };

    let mut ok = send_one(VK_LCONTROL, ctrl_scan, 0);
    thread::sleep(Duration::from_millis(15));
    ok &= send_one(VK_V, v_scan, 0);
    thread::sleep(Duration::from_millis(15));
    ok &= send_one(VK_V, v_scan, KEYEVENTF_KEYUP);
    thread::sleep(Duration::from_millis(15));
    ok &= send_one(VK_LCONTROL, ctrl_scan, KEYEVENTF_KEYUP);
    ok
}

#[cfg(not(windows))]
fn paste_into_active_or_external(_app: &AppHandle, _last_external_raw: isize) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::is_recordable_text;
    use crate::services::clipboard_image::hash_rgba;

    #[test]
    fn filters_blank_and_oversized_text() {
        assert!(!is_recordable_text(""));
        assert!(!is_recordable_text("   \n\t  "));
        assert!(is_recordable_text("hello DeskDock"));
        assert!(!is_recordable_text(&"a".repeat(70_000)));
    }

    #[test]
    fn hash_rgba_is_deterministic() {
        let px = [10u8, 20, 30, 255];
        assert_eq!(hash_rgba(1, 1, &px), hash_rgba(1, 1, &px));
    }
}
