use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::error::{AppError, AppResult};
use crate::models::storage::ModuleLoadResponse;
use crate::services::storage::StorageService;

pub const STORAGE_MODULE_UPDATED_EVENT: &str = "storage://module-updated";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageModuleUpdatedPayload {
    module_id: String,
    source_window: String,
}

#[tauri::command]
pub async fn storage_load_module(
    storage: State<'_, StorageService>,
    module_id: String,
) -> AppResult<ModuleLoadResponse> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.load_module_data(&module_id))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn storage_save_module(
    app: AppHandle,
    window: WebviewWindow,
    storage: State<'_, StorageService>,
    module_id: String,
    data: Value,
) -> AppResult<()> {
    let storage = storage.inner().clone();
    let module_id_for_event = module_id.clone();
    let source_window = window.label().to_string();

    tauri::async_runtime::spawn_blocking(move || storage.save_module_data(&module_id, &data))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))??;

    let _ = app.emit(
        STORAGE_MODULE_UPDATED_EVENT,
        StorageModuleUpdatedPayload {
            module_id: module_id_for_event,
            source_window,
        },
    );
    Ok(())
}
