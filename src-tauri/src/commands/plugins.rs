use std::collections::HashMap;

use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::models::plugin::{
    FeedbackSubmitRequest, FeedbackSubmitResponse, InstalledPluginRecord, PluginHttpResponse,
    StoreCatalogResponse, StoreConfig,
};
use crate::services::plugin_store::PluginStoreService;

#[tauri::command]
pub async fn store_get_config(plugins: State<'_, PluginStoreService>) -> AppResult<StoreConfig> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.get_config())
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn store_set_url(
    plugins: State<'_, PluginStoreService>,
    store_url: String,
) -> AppResult<StoreConfig> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.set_store_url(&store_url))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn store_fetch_catalog(
    plugins: State<'_, PluginStoreService>,
) -> AppResult<StoreCatalogResponse> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.fetch_catalog())
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn store_submit_feedback(
    plugins: State<'_, PluginStoreService>,
    payload: FeedbackSubmitRequest,
) -> AppResult<FeedbackSubmitResponse> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.submit_feedback(&payload))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn plugin_list_installed(
    plugins: State<'_, PluginStoreService>,
) -> AppResult<Vec<InstalledPluginRecord>> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.list_installed())
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn plugin_install(
    app: AppHandle,
    plugins: State<'_, PluginStoreService>,
    plugin_id: String,
) -> AppResult<InstalledPluginRecord> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.install_plugin(&app, &plugin_id))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn plugin_set_enabled(
    app: AppHandle,
    plugins: State<'_, PluginStoreService>,
    plugin_id: String,
    enabled: bool,
) -> AppResult<Vec<InstalledPluginRecord>> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.set_enabled(&app, &plugin_id, enabled))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn plugin_uninstall(
    app: AppHandle,
    plugins: State<'_, PluginStoreService>,
    plugin_id: String,
    clear_data: Option<bool>,
) -> AppResult<Vec<InstalledPluginRecord>> {
    let service = plugins.inner().clone();
    let wipe = clear_data.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || service.uninstall_plugin(&app, &plugin_id, wipe))
        .await
        .map_err(|err| AppError::TaskJoin(err.to_string()))?
}

#[tauri::command]
pub async fn plugin_http_post(
    plugins: State<'_, PluginStoreService>,
    plugin_id: String,
    url: String,
    headers: HashMap<String, String>,
    body: String,
) -> AppResult<PluginHttpResponse> {
    let service = plugins.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        service.http_post_for_plugin(&plugin_id, &url, &headers, &body)
    })
    .await
    .map_err(|err| AppError::TaskJoin(err.to_string()))?
}
