use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::error::{AppError, AppResult};
use crate::models::shelf::InspectedPath;

const MAX_BATCH_PATHS: usize = 512;

pub fn inspect_paths(paths: &[String]) -> Vec<InspectedPath> {
    paths
        .iter()
        .take(MAX_BATCH_PATHS)
        .map(|raw| inspect_single_path(raw))
        .collect()
}

pub fn check_paths_exist(paths: &[String]) -> Vec<bool> {
    paths
        .iter()
        .take(MAX_BATCH_PATHS)
        .map(|p| {
            let trimmed = p.trim();
            !trimmed.is_empty() && !trimmed.contains('\0') && Path::new(trimmed).exists()
        })
        .collect()
}

fn inspect_single_path(raw: &str) -> InspectedPath {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return InspectedPath {
            name: String::new(),
            path: String::new(),
            is_dir: false,
            extension: String::new(),
            size_bytes: 0,
            modified_ms: 0,
            exists: false,
        };
    }

    let path = Path::new(trimmed);

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(trimmed)
        .to_string();

    match fs::metadata(path) {
        Ok(meta) => {
            let is_dir = meta.is_dir();
            let extension = if is_dir {
                String::new()
            } else {
                path.extension()
                    .and_then(|ext| ext.to_str())
                    .map(str::to_lowercase)
                    .unwrap_or_default()
            };
            let size_bytes = if is_dir { 0 } else { meta.len() };
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));

            InspectedPath {
                name,
                path: trimmed.to_string(),
                is_dir,
                extension,
                size_bytes,
                modified_ms,
                exists: true,
            }
        }
        Err(_) => InspectedPath {
            name,
            path: trimmed.to_string(),
            is_dir: false,
            extension: path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(str::to_lowercase)
                .unwrap_or_default(),
            size_bytes: 0,
            modified_ms: 0,
            exists: false,
        },
    }
}

pub fn normalize_web_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 || trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f)
    {
        return Err(AppError::Validation("无效的网页链接格式".to_string()));
    }

    let lower = trimmed.to_ascii_lowercase();
    let (scheme, rest) = if let Some(rest) = lower.strip_prefix("https://") {
        ("https://", &trimmed[8..8 + rest.len()])
    } else if let Some(rest) = lower.strip_prefix("http://") {
        ("http://", &trimmed[7..7 + rest.len()])
    } else {
        return Err(AppError::Validation(
            "仅支持打开 http:// 或 https:// 网页链接".to_string(),
        ));
    };

    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.starts_with('.') || host.contains('\\') {
        return Err(AppError::Validation("无效的网页链接地址".to_string()));
    }

    Ok(format!("{scheme}{rest}"))
}

#[cfg(windows)]
fn shell_open_wide(target: &str, err_label: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let _com = crate::platform::ComGuard::init_sta();
    let operation = crate::platform::to_wide_null("open");
    let file = crate::platform::to_wide_null(target);

    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };

    let code = result as isize;
    if code <= 32 {
        return Err(AppError::Win32 {
            api: "ShellExecuteW",
            code: u32::try_from(code.max(0)).unwrap_or(0),
            message: format!("无法打开{err_label}（可能缺少关联程序或权限不足）"),
        });
    }
    Ok(())
}

#[cfg(windows)]
pub fn open_path(path: &str) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(AppError::PathNotFound(path.to_string()));
    }
    if !Path::new(trimmed).exists() {
        return Err(AppError::PathNotFound(trimmed.to_string()));
    }
    shell_open_wide(trimmed, "目标文件")
}

#[cfg(not(windows))]
pub fn open_path(path: &str) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || !Path::new(trimmed).exists() {
        return Err(AppError::PathNotFound(path.to_string()));
    }
    Err(AppError::UnsupportedPlatform)
}

#[cfg(windows)]
pub fn open_external_url(url: &str) -> AppResult<()> {
    let normalized = normalize_web_url(url)?;
    shell_open_wide(&normalized, "网页链接")
}

#[cfg(not(windows))]
pub fn open_external_url(url: &str) -> AppResult<()> {
    let _ = normalize_web_url(url)?;
    Err(AppError::UnsupportedPlatform)
}

#[cfg(windows)]
pub fn reveal_in_explorer(path: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};

    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || !Path::new(trimmed).exists() {
        return Err(AppError::PathNotFound(path.to_string()));
    }

    let normalized = fs::canonicalize(trimmed).ok().map_or_else(
        || trimmed.replace('/', "\\"),
        |p| {
            let s = p.to_string_lossy();
            s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
        },
    );

    let _com = crate::platform::ComGuard::init_sta();
    let wide = crate::platform::to_wide_null(&normalized);

    unsafe {
        let pidl = ILCreateFromPathW(wide.as_ptr());
        if pidl.is_null() {
            return Err(AppError::Win32 {
                api: "ILCreateFromPathW",
                code: crate::platform::last_os_error(),
                message: "无法解析目标文件路径".to_string(),
            });
        }
        let hr = SHOpenFolderAndSelectItems(pidl, 0, std::ptr::null(), 0);
        ILFree(pidl.cast());
        if hr >= 0 {
            Ok(())
        } else {
            Err(AppError::Win32 {
                api: "SHOpenFolderAndSelectItems",
                code: hr as u32,
                message: "无法在资源管理器中定位目标".to_string(),
            })
        }
    }
}

#[cfg(not(windows))]
pub fn reveal_in_explorer(path: &str) -> AppResult<()> {
    let _ = path;
    Err(AppError::UnsupportedPlatform)
}

#[cfg(test)]
mod tests {
    use super::normalize_web_url;

    #[test]
    fn normalizes_valid_http_and_https_urls() {
        assert_eq!(
            normalize_web_url("  HTTPS://Example.COM/path?a=1 ").unwrap(),
            "https://Example.COM/path?a=1"
        );
        assert_eq!(
            normalize_web_url("http://localhost:3000/test").unwrap(),
            "http://localhost:3000/test"
        );
    }

    #[test]
    fn rejects_non_http_and_malformed_urls() {
        assert!(normalize_web_url("C:\\Windows\\System32\\calc.exe").is_err());
        assert!(normalize_web_url("file:///C:/Windows/win.ini").is_err());
        assert!(normalize_web_url("javascript:alert(1)").is_err());
        assert!(normalize_web_url("https://example.com\0evil").is_err());
        assert!(normalize_web_url("https://example.com/a b").is_err());
        assert!(normalize_web_url("https://").is_err());
    }
}
