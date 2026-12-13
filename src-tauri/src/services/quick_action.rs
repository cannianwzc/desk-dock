use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// Strict allowlist of safe Windows built-in quick actions (zero arbitrary shell injection risk).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SystemQuickAction {
    LockScreen,
    SnipScreen,
    OpenCalc,
    OpenNotepad,
    OpenExplorer,
    OpenSettings,
    OpenTaskmgr,
    OpenTerminal,
}

#[cfg(windows)]
fn shell_open_target(target: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let _com = crate::platform::ComGuard::init_sta();
    let verb = crate::platform::to_wide_null("open");
    let file = crate::platform::to_wide_null(target);

    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if (res as isize) <= 32 {
        return Err(AppError::Win32 {
            api: "ShellExecuteW",
            code: crate::platform::last_os_error(),
            message: format!("无法启动系统指令（{target}）"),
        });
    }
    Ok(())
}

#[cfg(windows)]
pub fn run_system_action(action: SystemQuickAction) -> AppResult<()> {
    use windows_sys::Win32::System::Shutdown::LockWorkStation;

    match action {
        SystemQuickAction::LockScreen => {
            let ok = unsafe { LockWorkStation() };
            if ok == 0 {
                return Err(AppError::Win32 {
                    api: "LockWorkStation",
                    code: crate::platform::last_os_error(),
                    message: "一键锁屏调用失败".to_string(),
                });
            }
            Ok(())
        }
        SystemQuickAction::SnipScreen => shell_open_target("ms-screenclip:"),
        SystemQuickAction::OpenCalc => shell_open_target("calc.exe"),
        SystemQuickAction::OpenNotepad => shell_open_target("notepad.exe"),
        SystemQuickAction::OpenExplorer => shell_open_target("explorer.exe"),
        SystemQuickAction::OpenSettings => shell_open_target("ms-settings:"),
        SystemQuickAction::OpenTaskmgr => shell_open_target("taskmgr.exe"),
        SystemQuickAction::OpenTerminal => {
            shell_open_target("wt.exe").or_else(|_| shell_open_target("powershell.exe"))
        }
    }
}

#[cfg(not(windows))]
pub fn run_system_action(_action: SystemQuickAction) -> AppResult<()> {
    Err(AppError::Message(
        "系统快捷指令仅支持 Windows 平台".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::SystemQuickAction;

    #[test]
    fn deserializes_allowlisted_kebab_actions_and_rejects_unknown() {
        let parsed: SystemQuickAction =
            serde_json::from_str("\"lock-screen\"").expect("lock-screen should deserialize");
        assert_eq!(parsed, SystemQuickAction::LockScreen);

        let term: SystemQuickAction =
            serde_json::from_str("\"open-terminal\"").expect("open-terminal should deserialize");
        assert_eq!(term, SystemQuickAction::OpenTerminal);

        let rejected: Result<SystemQuickAction, _> = serde_json::from_str("\"cmd-exec\"");
        assert!(rejected.is_err());
    }
}
