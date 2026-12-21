use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::models::dock::DockTheme;
use crate::services::dock::geometry::{WindowRect, WorkArea};

pub const MAIN_WINDOW_LABEL: &str = "main";

/// Encodes a Rust string slice into a null-terminated UTF-16 buffer for Win32 `*W` APIs.
#[cfg(windows)]
pub fn to_wide_null(s: &str) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

/// RAII COM STA initializer for worker threads invoking Shell APIs (`SHGetFileInfoW`,
/// `SHOpenFolderAndSelectItems`, etc.).
#[cfg(windows)]
pub struct ComGuard(bool);

#[cfg(windows)]
impl ComGuard {
    pub fn init_sta() -> Self {
        use windows_sys::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        let hr = unsafe { CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32) };
        Self(hr >= 0)
    }
}

#[cfg(windows)]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe {
                windows_sys::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[cfg(windows)]
pub fn last_os_error() -> u32 {
    unsafe { windows_sys::Win32::Foundation::GetLastError() }
}

/// Shared shell-level tracker for the most recent external (non-DeskDock) foreground window.
/// Reusable by clipboard paste, future snippets, quick-launcher, or AI composer modules.
#[derive(Clone, Default)]
pub struct ForegroundWindowTracker {
    last_external_hwnd: Arc<AtomicIsize>,
}

impl ForegroundWindowTracker {
    pub fn seed_from_current(&self, app: &AppHandle) {
        if let Some(fg) = get_external_foreground_hwnd(app) {
            self.last_external_hwnd.store(fg, Ordering::Relaxed);
        }
    }

    pub fn record_external(&self, hwnd: isize) {
        if hwnd != 0 {
            self.last_external_hwnd.store(hwnd, Ordering::Relaxed);
        }
    }

    pub fn last_hwnd(&self) -> isize {
        self.last_external_hwnd.load(Ordering::Relaxed)
    }
}

#[cfg(windows)]
pub fn get_own_hwnd(app: &AppHandle) -> windows_sys::Win32::Foundation::HWND {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|w| w.hwnd().ok())
        .map_or(std::ptr::null_mut(), |h| h.0)
}

#[cfg(windows)]
pub fn get_external_foreground_hwnd(app: &AppHandle) -> Option<isize> {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let own = get_own_hwnd(app);
    let fg = unsafe { GetForegroundWindow() };
    if fg.is_null() || fg == own {
        None
    } else {
        Some(fg as isize)
    }
}

#[cfg(not(windows))]
pub fn get_external_foreground_hwnd(_app: &AppHandle) -> Option<isize> {
    None
}

#[cfg(windows)]
pub fn get_primary_work_area() -> WorkArea {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETWORKAREA};

    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1040,
    };
    let ok = unsafe { SystemParametersInfoW(SPI_GETWORKAREA, 0, (&raw mut rect).cast(), 0) };
    if ok != 0 {
        WorkArea {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        }
    } else {
        tracing::warn!(
            os_error = last_os_error(),
            "SPI_GETWORKAREA failed, using fallback"
        );
        WorkArea::fallback()
    }
}

#[cfg(windows)]
pub fn get_work_area_for_window(window: &WebviewWindow) -> WorkArea {
    use std::mem::size_of;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let hmon = MonitorFromWindow(hwnd.0, MONITOR_DEFAULTTONEAREST);
            if !hmon.is_null() {
                let mut info: MONITORINFO = std::mem::zeroed();
                info.cbSize = size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(hmon, &raw mut info) != 0 {
                    return WorkArea {
                        left: info.rcWork.left,
                        top: info.rcWork.top,
                        right: info.rcWork.right,
                        bottom: info.rcWork.bottom,
                    };
                }
            }
        }
    }

    get_primary_work_area()
}

#[cfg(not(windows))]
pub fn get_work_area_for_window(_window: &WebviewWindow) -> WorkArea {
    WorkArea::fallback()
}

#[cfg(windows)]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&raw mut pt) };
    if ok != 0 {
        Some((pt.x, pt.y))
    } else {
        None
    }
}

#[cfg(not(windows))]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    None
}

/// Checks whether the user's primary mouse button is held, respecting `SM_SWAPBUTTON`
/// for left-handed mouse configurations.
#[cfg(windows)]
pub fn is_primary_mouse_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

    let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
    let vk = if swapped { VK_RBUTTON } else { VK_LBUTTON };
    let state = unsafe { GetAsyncKeyState(i32::from(vk)) };
    (state as u16 & 0x8000) != 0
}

#[cfg(not(windows))]
pub fn is_primary_mouse_down() -> bool {
    false
}

/// Returns true when the main window owns an active visible popup (e.g. native file picker dialog).
#[cfg(windows)]
pub fn has_active_owned_popup(window: &WebviewWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetLastActivePopup, IsWindowVisible};

    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    unsafe {
        let popup = GetLastActivePopup(hwnd.0);
        !popup.is_null() && popup != hwnd.0 && IsWindowVisible(popup) != 0
    }
}

#[cfg(not(windows))]
pub fn has_active_owned_popup(_window: &WebviewWindow) -> bool {
    false
}

#[cfg(windows)]
pub fn get_window_rect(window: &WebviewWindow) -> Option<WindowRect> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;

    let hwnd = window.hwnd().ok()?;
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let ok = unsafe { GetWindowRect(hwnd.0, &raw mut rect) };
    if ok != 0 {
        Some(WindowRect {
            x: rect.left,
            y: rect.top,
            w: (rect.right - rect.left).max(1),
            h: (rect.bottom - rect.top).max(1),
        })
    } else {
        None
    }
}

#[cfg(not(windows))]
pub fn get_window_rect(_window: &WebviewWindow) -> Option<WindowRect> {
    None
}

#[cfg(windows)]
pub fn apply_tool_window_style(window: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_SYSMENU,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            // Strip WS_SYSMENU / min / max so Windows DWM never paints a ghost tool-window `[x]` button.
            let style = GetWindowLongW(hwnd.0, GWL_STYLE);
            let next_style = style & !((WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX) as i32);
            if next_style != style {
                SetWindowLongW(hwnd.0, GWL_STYLE, next_style);
            }

            let ex_style = GetWindowLongW(hwnd.0, GWL_EXSTYLE);
            let next_ex = (ex_style | (WS_EX_TOOLWINDOW as i32) | (WS_EX_NOACTIVATE as i32))
                & !(WS_EX_APPWINDOW as i32);
            if next_ex != ex_style {
                SetWindowLongW(hwnd.0, GWL_EXSTYLE, next_ex);
            }

            SetWindowPos(
                hwnd.0,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(not(windows))]
pub fn apply_tool_window_style(_window: &WebviewWindow) {}

/// Toggles `WS_EX_NOACTIVATE` serialized on the main UI thread to prevent cross-thread
/// `GetWindowLongW`/`SetWindowLongW` races.
pub fn set_window_focusable_on_main_thread(app: &AppHandle, focusable: bool) {
    set_labeled_window_focusable_on_main_thread(app, MAIN_WINDOW_LABEL, focusable);
}

pub fn set_labeled_window_focusable_on_main_thread(app: &AppHandle, label: &str, focusable: bool) {
    let app_clone = app.clone();
    let target_label = label.to_string();
    if let Err(err) = app.run_on_main_thread(move || {
        if let Some(window) = app_clone.get_webview_window(&target_label) {
            set_window_focusable(&window, focusable);
        }
    }) {
        tracing::warn!(error = %err, label, focusable, "Failed to dispatch set_window_focusable on main thread");
    }
}

#[cfg(windows)]
fn set_window_focusable(window: &WebviewWindow, focusable: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetForegroundWindow, SetWindowLongW, GWL_EXSTYLE, WS_EX_NOACTIVATE,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let style = GetWindowLongW(hwnd.0, GWL_EXSTYLE);
            let next_style = if focusable {
                style & !(WS_EX_NOACTIVATE as i32)
            } else {
                style | (WS_EX_NOACTIVATE as i32)
            };
            if next_style != style {
                SetWindowLongW(hwnd.0, GWL_EXSTYLE, next_style);
            }
            if focusable {
                let _ = SetForegroundWindow(hwnd.0);
            }
        }
    }
}

#[cfg(not(windows))]
fn set_window_focusable(_window: &WebviewWindow, _focusable: bool) {}

#[cfg(windows)]
pub fn apply_window_appearance(window: &WebviewWindow, theme: DockTheme) -> bool {
    use std::mem::size_of;

    use windows_sys::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::UI::Controls::MARGINS;

    const DWMSBT_TRANSIENTWINDOW: i32 = 3;
    const DWMSBT_MAINWINDOW: i32 = 2;

    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let raw_hwnd = hwnd.0;

    apply_window_theme(window, theme);

    unsafe {
        let margins = MARGINS {
            cxLeftWidth: -1,
            cxRightWidth: -1,
            cyTopHeight: -1,
            cyBottomHeight: -1,
        };
        let _ = DwmExtendFrameIntoClientArea(raw_hwnd, &raw const margins);

        let corner = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&raw const corner).cast(),
            size_of::<i32>() as u32,
        );

        let acrylic = DWMSBT_TRANSIENTWINDOW;
        if DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&raw const acrylic).cast(),
            size_of::<i32>() as u32,
        ) == 0
        {
            return true;
        }

        let mica = DWMSBT_MAINWINDOW;
        DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&raw const mica).cast(),
            size_of::<i32>() as u32,
        ) == 0
    }
}

#[cfg(not(windows))]
pub fn apply_window_appearance(_window: &WebviewWindow, _theme: DockTheme) -> bool {
    false
}

#[cfg(windows)]
pub fn apply_window_theme(window: &WebviewWindow, theme: DockTheme) {
    use std::mem::size_of;
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};

    if let Ok(hwnd) = window.hwnd() {
        let dark: i32 = i32::from(matches!(theme, DockTheme::Dark));
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                (&raw const dark).cast(),
                size_of::<i32>() as u32,
            );
        }
    }
}

#[cfg(not(windows))]
pub fn apply_window_theme(_window: &WebviewWindow, _theme: DockTheme) {}

#[cfg(windows)]
pub fn apply_widget_window_appearance(
    window: &WebviewWindow,
    theme: DockTheme,
    is_desktop_layer: bool,
) -> bool {
    use std::mem::size_of;

    use windows_sys::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::UI::Controls::MARGINS;

    const DWMSBT_NONE: i32 = 1;
    const DWMSBT_TRANSIENTWINDOW: i32 = 3;

    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let raw_hwnd = hwnd.0;

    apply_window_theme(window, theme);

    unsafe {
        let margins = MARGINS {
            cxLeftWidth: -1,
            cxRightWidth: -1,
            cyTopHeight: -1,
            cyBottomHeight: -1,
        };
        let _ = DwmExtendFrameIntoClientArea(raw_hwnd, &raw const margins);

        let corner = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&raw const corner).cast(),
            size_of::<i32>() as u32,
        );

        // Desktop-pinned widgets disable heavy DWM Acrylic/Mica slabs so they render as a true
        // alpha-transparent glass frame over the wallpaper; topmost widgets use transient Acrylic.
        let backdrop = if is_desktop_layer {
            DWMSBT_NONE
        } else {
            DWMSBT_TRANSIENTWINDOW
        };
        let ok = DwmSetWindowAttribute(
            raw_hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&raw const backdrop).cast(),
            size_of::<i32>() as u32,
        ) == 0;
        !is_desktop_layer && ok
    }
}

#[cfg(not(windows))]
pub fn apply_widget_window_appearance(
    _window: &WebviewWindow,
    _theme: DockTheme,
    _is_desktop_layer: bool,
) -> bool {
    false
}

/// Locates the `SHELLDLL_DefView` child window hosting Windows native desktop icons.
/// Works on both Windows 11 24H2+ (under `Progman`) and Windows 10 / 11 <=23H2 (under `WorkerW`).
#[cfg(windows)]
pub fn find_desktop_defview() -> windows_sys::Win32::Foundation::HWND {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, FindWindowExW, FindWindowW};

    struct SearchCtx {
        defview_cls: *const u16,
        found: HWND,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam as *mut SearchCtx);
        let def = FindWindowExW(
            hwnd,
            std::ptr::null_mut(),
            ctx.defview_cls,
            std::ptr::null(),
        );
        if !def.is_null() {
            ctx.found = def;
            return 0;
        }
        1
    }

    let progman_cls = to_wide_null("Progman");
    let defview_cls = to_wide_null("SHELLDLL_DefView");

    unsafe {
        let progman = FindWindowW(progman_cls.as_ptr(), std::ptr::null());
        if !progman.is_null() {
            let def_in_progman = FindWindowExW(
                progman,
                std::ptr::null_mut(),
                defview_cls.as_ptr(),
                std::ptr::null(),
            );
            if !def_in_progman.is_null() {
                return def_in_progman;
            }
        }

        let mut ctx = SearchCtx {
            defview_cls: defview_cls.as_ptr(),
            found: std::ptr::null_mut(),
        };
        let _ = EnumWindows(Some(enum_proc), (&raw mut ctx) as LPARAM);
        ctx.found
    }
}

/// Locates the desktop shell host window containing `SHELLDLL_DefView`.
/// Works on both Windows 11 24H2+ (where `SHELLDLL_DefView` is a child of `Progman`)
/// and Windows 10 / 11 <=23H2 (where it sits under a top-level `WorkerW`).
#[cfg(windows)]
pub fn find_desktop_shell_owner() -> windows_sys::Win32::Foundation::HWND {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, FindWindowExW, FindWindowW};

    struct SearchCtx {
        defview_cls: *const u16,
        found: HWND,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam as *mut SearchCtx);
        let def = FindWindowExW(
            hwnd,
            std::ptr::null_mut(),
            ctx.defview_cls,
            std::ptr::null(),
        );
        if !def.is_null() {
            ctx.found = hwnd;
            return 0;
        }
        1
    }

    let progman_cls = to_wide_null("Progman");
    let defview_cls = to_wide_null("SHELLDLL_DefView");

    unsafe {
        let progman = FindWindowW(progman_cls.as_ptr(), std::ptr::null());
        if !progman.is_null() {
            let def_in_progman = FindWindowExW(
                progman,
                std::ptr::null_mut(),
                defview_cls.as_ptr(),
                std::ptr::null(),
            );
            if !def_in_progman.is_null() {
                return progman;
            }
        }

        let mut ctx = SearchCtx {
            defview_cls: defview_cls.as_ptr(),
            found: std::ptr::null_mut(),
        };
        let _ = EnumWindows(Some(enum_proc), (&raw mut ctx) as LPARAM);
        if !ctx.found.is_null() {
            return ctx.found;
        }
        progman
    }
}

/// Queries whether Windows native desktop icons (`SysListView32` inside `SHELLDLL_DefView`)
/// are currently visible.
#[cfg(windows)]
pub fn is_desktop_icons_visible() -> Option<bool> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, IsWindowVisible};

    let defview = find_desktop_defview();
    if defview.is_null() {
        return None;
    }
    let list_cls = to_wide_null("SysListView32");
    unsafe {
        let listview = FindWindowExW(
            defview,
            std::ptr::null_mut(),
            list_cls.as_ptr(),
            std::ptr::null(),
        );
        if listview.is_null() {
            return None;
        }
        Some(IsWindowVisible(listview) != 0)
    }
}

#[cfg(not(windows))]
pub fn is_desktop_icons_visible() -> Option<bool> {
    Some(true)
}

/// Idempotently shows or hides Windows native desktop icons using the official Explorer
/// `FCIDM_SHVIEW_TOGGLEDESKTOPICONS` (`0x7402`) command on `SHELLDLL_DefView`.
#[cfg(windows)]
pub fn set_desktop_icons_visible(visible: bool) -> Result<bool, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, WM_COMMAND};

    const FCIDM_SHVIEW_TOGGLEDESKTOPICONS: usize = 0x7402;

    let defview = find_desktop_defview();
    if defview.is_null() {
        return Err("未能定位到 Windows 桌面视图窗口".to_string());
    }
    let current =
        is_desktop_icons_visible().ok_or_else(|| "未能读取原生桌面图标可见状态".to_string())?;
    if current == visible {
        return Ok(current);
    }

    unsafe {
        let _ = SendMessageW(defview, WM_COMMAND, FCIDM_SHVIEW_TOGGLEDESKTOPICONS, 0);
    }
    Ok(is_desktop_icons_visible().unwrap_or(visible))
}

#[cfg(not(windows))]
pub fn set_desktop_icons_visible(visible: bool) -> Result<bool, String> {
    Ok(visible)
}

/// Resolves the active user Desktop folder and the Windows Public Desktop folder using
/// `SHGetKnownFolderPath` so OneDrive-redirected or custom Desktop paths work accurately.
#[cfg(windows)]
pub fn get_known_desktop_paths() -> (Option<std::path::PathBuf>, Option<std::path::PathBuf>) {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::PathBuf;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{
        FOLDERID_Desktop, FOLDERID_PublicDesktop, SHGetKnownFolderPath,
    };

    fn query_folder(folder_id: &windows_sys::core::GUID) -> Option<PathBuf> {
        let mut raw_ptr: *mut u16 = std::ptr::null_mut();
        let hr =
            unsafe { SHGetKnownFolderPath(folder_id, 0, std::ptr::null_mut(), &raw mut raw_ptr) };
        if hr != 0 || raw_ptr.is_null() {
            return None;
        }
        let path = unsafe {
            let mut len = 0usize;
            while *raw_ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(raw_ptr, len);
            let os = OsString::from_wide(slice);
            CoTaskMemFree(raw_ptr.cast());
            PathBuf::from(os)
        };
        path.is_dir().then_some(path)
    }

    let user = query_folder(&FOLDERID_Desktop).or_else(|| {
        std::env::var_os("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Desktop"))
            .filter(|p| p.is_dir())
    });
    let public = query_folder(&FOLDERID_PublicDesktop).or_else(|| {
        std::env::var_os("PUBLIC")
            .map(|p| PathBuf::from(p).join("Desktop"))
            .filter(|p| p.is_dir())
    });
    (user, public)
}

#[cfg(not(windows))]
pub fn get_known_desktop_paths() -> (Option<std::path::PathBuf>, Option<std::path::PathBuf>) {
    let user = std::env::var_os("HOME")
        .map(|h| std::path::PathBuf::from(h).join("Desktop"))
        .filter(|p| p.is_dir());
    (user, None)
}

/// Returns true when `hwnd` is a Windows desktop shell container (`Progman` or `WorkerW`),
/// which becomes foreground during `Win+D` ("Show Desktop") or clicking the desktop wallpaper.
#[cfg(windows)]
pub fn is_desktop_shell_hwnd(hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW;

    if hwnd.is_null() {
        return false;
    }
    let mut buf = [0u16; 64];
    let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if len <= 0 {
        return false;
    }
    let name = String::from_utf16_lossy(&buf[..len as usize]);
    name == "Progman" || name == "WorkerW"
}

#[cfg(windows)]
pub fn apply_widget_window_layer(window: &WebviewWindow, topmost: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWLP_HWNDPARENT, HWND_BOTTOM,
        HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNOACTIVATE,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            if topmost {
                let _ = SetWindowLongPtrW(hwnd.0, GWLP_HWNDPARENT, 0);
                let _ = SetWindowPos(
                    hwnd.0,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            } else {
                let owner = find_desktop_shell_owner();
                if !owner.is_null() {
                    let _ = SetWindowLongPtrW(hwnd.0, GWLP_HWNDPARENT, owner as isize);
                }
                if IsIconic(hwnd.0) != 0 {
                    let _ = ShowWindow(hwnd.0, SW_SHOWNOACTIVATE);
                }
                let _ = SetWindowPos(
                    hwnd.0,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                let _ = SetWindowPos(
                    hwnd.0,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }
}

#[cfg(not(windows))]
pub fn apply_widget_window_layer(window: &WebviewWindow, topmost: bool) {
    let _ = window.set_always_on_top(topmost);
}

/// Ensures a desktop-pinned widget stays visible right above the desktop shell after `Win+D`
/// ("Show Desktop") without stealing focus or popping above normal application windows.
#[cfg(windows)]
pub fn ensure_desktop_widget_visible(window: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindowVisible, ShowWindow, SW_SHOWNOACTIVATE,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            if IsIconic(hwnd.0) != 0 || IsWindowVisible(hwnd.0) == 0 {
                let _ = ShowWindow(hwnd.0, SW_SHOWNOACTIVATE);
            }
        }
        apply_widget_window_layer(window, false);
    }
}

#[cfg(not(windows))]
pub fn ensure_desktop_widget_visible(_window: &WebviewWindow) {}

#[cfg(windows)]
pub fn set_window_bounds(window: &WebviewWindow, rect: WindowRect) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let ok = SetWindowPos(
                hwnd.0,
                std::ptr::null_mut(),
                rect.x,
                rect.y,
                rect.w,
                rect.h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            if ok == 0 {
                tracing::warn!(os_error = last_os_error(), ?rect, "SetWindowPos failed");
            }
        }
    }
}

#[cfg(not(windows))]
pub fn set_window_bounds(window: &WebviewWindow, rect: WindowRect) {
    let _ = window.set_position(tauri::PhysicalPosition::new(rect.x, rect.y));
    let _ = window.set_size(tauri::PhysicalSize::new(rect.w as u32, rect.h as u32));
}
