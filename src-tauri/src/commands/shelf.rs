use std::collections::HashMap;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::models::shelf::InspectedPath;
use crate::services::file_meta;
use crate::services::icon_extract::IconCache;

#[tauri::command]
pub async fn shelf_inspect_paths(paths: Vec<String>) -> AppResult<Vec<InspectedPath>> {
    tauri::async_runtime::spawn_blocking(move || file_meta::inspect_paths(&paths))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn shelf_check_paths_exist(paths: Vec<String>) -> AppResult<Vec<bool>> {
    tauri::async_runtime::spawn_blocking(move || file_meta::check_paths_exist(&paths))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn shelf_get_icons(
    cache: State<'_, IconCache>,
    paths: Vec<String>,
) -> AppResult<HashMap<String, String>> {
    let cache = cache.inner().clone();
    tauri::async_runtime::spawn_blocking(move || cache.get_icons(&paths))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn shelf_open_path(path: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || file_meta::open_path(&path))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn shelf_open_external_url(url: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || file_meta::open_external_url(&url))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn shelf_reveal_in_explorer(path: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || file_meta::reveal_in_explorer(&path))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}
