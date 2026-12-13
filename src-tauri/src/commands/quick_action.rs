use crate::error::{AppError, AppResult};
use crate::services::quick_action::{self, SystemQuickAction};

#[tauri::command]
pub async fn system_run_quick_action(action: SystemQuickAction) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || quick_action::run_system_action(action))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}
