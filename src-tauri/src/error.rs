use serde::ser::SerializeStruct;
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("路径不存在或无法访问")]
    PathNotFound(String),

    #[error("{0}")]
    Validation(String),

    #[error("{0}")]
    PayloadTooLarge(String),

    #[error("{0}")]
    SecurityViolation(String),

    #[error("{0}")]
    ClipboardBusy(String),

    #[error("{message}")]
    Win32 {
        api: &'static str,
        code: u32,
        message: String,
    },

    #[error("文件系统读写失败")]
    Io(#[from] std::io::Error),

    #[error("数据序列化或解析失败")]
    Serde(#[from] serde_json::Error),

    #[error("应用运行时异常")]
    Tauri(#[from] tauri::Error),

    #[error("后台任务执行异常: {0}")]
    TaskJoin(String),

    #[allow(dead_code)]
    #[error("当前仅支持 Windows 平台")]
    UnsupportedPlatform,

    #[error("{0}")]
    Message(String),
}

impl AppError {
    pub const fn code(&self) -> &'static str {
        match self {
            Self::PathNotFound(_) => "PATH_NOT_FOUND",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::PayloadTooLarge(_) => "PAYLOAD_TOO_LARGE",
            Self::SecurityViolation(_) => "SECURITY_VIOLATION",
            Self::ClipboardBusy(_) => "CLIPBOARD_BUSY",
            Self::Win32 { .. } => "WIN32_ERROR",
            Self::Io(_) => "IO_ERROR",
            Self::Serde(_) => "SERDE_ERROR",
            Self::Tauri(_) => "TAURI_ERROR",
            Self::TaskJoin(_) => "TASK_JOIN_ERROR",
            Self::UnsupportedPlatform => "UNSUPPORTED_PLATFORM",
            Self::Message(_) => "INTERNAL_ERROR",
        }
    }

    pub const fn retryable(&self) -> bool {
        matches!(
            self,
            Self::ClipboardBusy(_) | Self::Io(_) | Self::TaskJoin(_)
        )
    }

    pub fn user_message(&self) -> String {
        match self {
            Self::PathNotFound(_) => "目标路径不存在或已被移动".to_string(),
            Self::Io(_) => "本地文件读写失败，请检查磁盘空间或权限".to_string(),
            Self::Serde(_) => "本地数据格式异常".to_string(),
            Self::Tauri(_) => "窗口或运行时操作失败".to_string(),
            Self::Win32 { message, .. } => message.clone(),
            _ => self.to_string(),
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        tracing::warn!(
            error_code = self.code(),
            detail = ?self,
            "IPC command returned error"
        );
        let mut state = serializer.serialize_struct("AppError", 3)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.user_message())?;
        state.serialize_field("retryable", &self.retryable())?;
        state.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::AppError;

    #[test]
    fn serializes_structured_ipc_error_payload() {
        let err = AppError::PathNotFound("C:\\secret\\file.txt".to_string());
        let json = serde_json::to_value(&err).expect("should serialize");
        assert_eq!(json["code"], "PATH_NOT_FOUND");
        assert_eq!(json["retryable"], false);
        assert!(json["message"]
            .as_str()
            .is_some_and(|m| !m.contains("secret")));
    }

    #[test]
    fn marks_clipboard_busy_as_retryable() {
        let err = AppError::ClipboardBusy("剪贴板正被占用".to_string());
        let json = serde_json::to_value(&err).expect("should serialize");
        assert_eq!(json["code"], "CLIPBOARD_BUSY");
        assert_eq!(json["retryable"], true);
    }
}
