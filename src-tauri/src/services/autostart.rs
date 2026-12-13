use std::path::Path;

use crate::error::{AppError, AppResult};

#[cfg(windows)]
const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Matches Tauri's `PRODUCTNAME` so the NSIS uninstaller automatically cleans up this key.
#[cfg(windows)]
const VALUE_NAME: &str = "DeskDock";

/// Strips any Windows extended-length `\\?\` prefix and wraps the executable path in quotes.
fn format_run_command(exe_path: &Path) -> String {
    let raw = exe_path.to_string_lossy();
    let cleaned = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    format!("\"{cleaned}\"")
}

#[cfg(windows)]
struct RegKeyGuard(windows_sys::Win32::System::Registry::HKEY);

#[cfg(windows)]
impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::System::Registry::RegCloseKey(self.0);
            }
        }
    }
}

/// Checks whether `DeskDock` is currently registered under `HKCU\...\Run\DeskDock`.
#[cfg(windows)]
pub fn is_enabled() -> bool {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, REG_SZ,
    };

    let subkey = crate::platform::to_wide_null(RUN_SUBKEY);
    let value_name = crate::platform::to_wide_null(VALUE_NAME);
    let mut hkey: HKEY = std::ptr::null_mut();

    let open_status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_QUERY_VALUE,
            &raw mut hkey,
        )
    };
    if open_status != ERROR_SUCCESS {
        return false;
    }
    let _guard = RegKeyGuard(hkey);

    let mut reg_type: u32 = 0;
    let mut byte_len: u32 = 0;
    let query_status = unsafe {
        RegQueryValueExW(
            hkey,
            value_name.as_ptr(),
            std::ptr::null(),
            &raw mut reg_type,
            std::ptr::null_mut(),
            &raw mut byte_len,
        )
    };

    query_status == ERROR_SUCCESS && reg_type == REG_SZ && byte_len > 2
}

/// Registers or removes the current `DeskDock` executable in `HKCU\...\Run\DeskDock`.
#[cfg(windows)]
pub fn set_enabled(enabled: bool) -> AppResult<bool> {
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        RegCreateKeyW, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };

    let subkey = crate::platform::to_wide_null(RUN_SUBKEY);
    let value_name = crate::platform::to_wide_null(VALUE_NAME);

    if enabled {
        let exe_path = std::env::current_exe()
            .map_err(|e| AppError::Message(format!("无法定位当前程序路径: {e}")))?;
        let command = format_run_command(&exe_path);
        let wide_cmd = crate::platform::to_wide_null(&command);
        let byte_len = u32::try_from(wide_cmd.len() * std::mem::size_of::<u16>())
            .map_err(|_| AppError::Validation("启动路径过长".to_string()))?;

        let mut hkey: HKEY = std::ptr::null_mut();
        let status = unsafe { RegCreateKeyW(HKEY_CURRENT_USER, subkey.as_ptr(), &raw mut hkey) };
        if status != ERROR_SUCCESS {
            return Err(AppError::Win32 {
                api: "RegCreateKeyW",
                code: status,
                message: "无法打开 Windows 开机启动注册表项".to_string(),
            });
        }
        let _guard = RegKeyGuard(hkey);

        let write_status = unsafe {
            RegSetValueExW(
                hkey,
                value_name.as_ptr(),
                0,
                REG_SZ,
                wide_cmd.as_ptr().cast::<u8>(),
                byte_len,
            )
        };
        if write_status != ERROR_SUCCESS {
            return Err(AppError::Win32 {
                api: "RegSetValueExW",
                code: write_status,
                message: "写入开机自启配置失败".to_string(),
            });
        }
        tracing::info!(command = %command, "Enabled DeskDock autostart");
        return Ok(true);
    }

    let mut hkey: HKEY = std::ptr::null_mut();
    let open_status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            KEY_SET_VALUE,
            &raw mut hkey,
        )
    };
    if open_status == ERROR_FILE_NOT_FOUND {
        return Ok(false);
    }
    if open_status != ERROR_SUCCESS {
        return Err(AppError::Win32 {
            api: "RegOpenKeyExW",
            code: open_status,
            message: "无法打开 Windows 开机启动注册表项".to_string(),
        });
    }
    let _guard = RegKeyGuard(hkey);

    let del_status = unsafe { RegDeleteValueW(hkey, value_name.as_ptr()) };
    if del_status != ERROR_SUCCESS && del_status != ERROR_FILE_NOT_FOUND {
        return Err(AppError::Win32 {
            api: "RegDeleteValueW",
            code: del_status,
            message: "移除开机自启配置失败".to_string(),
        });
    }
    tracing::info!("Disabled DeskDock autostart");
    Ok(false)
}

#[cfg(not(windows))]
pub fn is_enabled() -> bool {
    false
}

#[cfg(not(windows))]
pub fn set_enabled(_enabled: bool) -> AppResult<bool> {
    let _ = format_run_command(Path::new("desk-dock"));
    Ok(false)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::format_run_command;

    #[test]
    fn quotes_and_strips_verbatim_prefix() {
        assert_eq!(
            format_run_command(Path::new(r"\\?\C:\Program Files\DeskDock\desk-dock.exe")),
            r#""C:\Program Files\DeskDock\desk-dock.exe""#
        );
        assert_eq!(
            format_run_command(Path::new(r"D:\工具开发\desk-dock.exe")),
            r#""D:\工具开发\desk-dock.exe""#
        );
    }
}
