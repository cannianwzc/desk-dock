use std::collections::HashMap;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::services::clipboard::ClipboardService;

#[tauri::command]
pub async fn clipboard_read_text() -> AppResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(ClipboardService::read_current_text)
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn clipboard_write_text(
    app: AppHandle,
    clipboard: State<'_, ClipboardService>,
    text: String,
) -> AppResult<()> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.write_text(&app, &text))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn clipboard_paste_text(
    app: AppHandle,
    clipboard: State<'_, ClipboardService>,
    text: String,
) -> AppResult<bool> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.paste_text(&app, &text))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn clipboard_write_image(
    app: AppHandle,
    clipboard: State<'_, ClipboardService>,
    image_path: String,
) -> AppResult<()> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.write_image(&app, &image_path))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn clipboard_paste_image(
    app: AppHandle,
    clipboard: State<'_, ClipboardService>,
    image_path: String,
) -> AppResult<bool> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.paste_image(&app, &image_path))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn clipboard_get_image_previews(
    clipboard: State<'_, ClipboardService>,
    paths: Vec<String>,
) -> AppResult<HashMap<String, String>> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.get_image_previews(&paths))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn clipboard_delete_image(
    clipboard: State<'_, ClipboardService>,
    image_path: String,
) -> AppResult<()> {
    let service = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.delete_image(&image_path))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}
