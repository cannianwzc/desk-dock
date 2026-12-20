use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::models::dock::{DockEdge, DockStateSnapshot, DockTheme, ResizeDirection};
use crate::modules::ModuleRegistry;
use crate::services::autostart;
use crate::services::dock::DockController;

#[tauri::command]
pub fn dock_get_state(controller: State<'_, DockController>) -> DockStateSnapshot {
    controller.snapshot()
}

#[tauri::command]
pub fn dock_set_expanded(
    app: AppHandle,
    controller: State<'_, DockController>,
    expanded: bool,
) -> DockStateSnapshot {
    controller.set_expanded(&app, expanded)
}

#[tauri::command]
pub async fn dock_set_pinned(
    app: AppHandle,
    controller: State<'_, DockController>,
    pinned: bool,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.set_pinned(&app, pinned))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_set_edge(
    app: AppHandle,
    controller: State<'_, DockController>,
    edge: DockEdge,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.set_edge(&app, edge))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_set_theme(
    app: AppHandle,
    controller: State<'_, DockController>,
    theme: DockTheme,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.set_theme(&app, theme))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_set_palette(
    app: AppHandle,
    controller: State<'_, DockController>,
    palette_id: String,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.set_palette(&app, palette_id))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_set_enabled_modules(
    app: AppHandle,
    controller: State<'_, DockController>,
    registry: State<'_, ModuleRegistry>,
    enabled_modules: Vec<String>,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    let registry = registry.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let normalized = registry.normalize_enabled_ids(&enabled_modules);
        let snapshot = controller.set_enabled_modules(&app, normalized)?;
        registry.sync_enabled(&snapshot.enabled_modules);
        Ok(snapshot)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub fn dock_set_drag_active(app: AppHandle, controller: State<'_, DockController>, active: bool) {
    controller.set_drag_active(&app, active);
}

#[tauri::command]
pub fn dock_begin_drag(app: AppHandle, controller: State<'_, DockController>) {
    controller.begin_window_drag(&app);
}

#[tauri::command]
pub fn dock_begin_resize(
    app: AppHandle,
    controller: State<'_, DockController>,
    direction: ResizeDirection,
) {
    controller.begin_resize(&app, direction);
}

#[tauri::command]
pub fn dock_update_resize(app: AppHandle, controller: State<'_, DockController>) {
    controller.update_resize(&app);
}

#[tauri::command]
pub async fn dock_end_resize(
    app: AppHandle,
    controller: State<'_, DockController>,
) -> AppResult<()> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        controller.end_resize(&app);
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub fn dock_set_focusable(app: AppHandle, focusable: bool) {
    DockController::set_focusable(&app, focusable);
}

#[tauri::command]
pub async fn dock_save_background(
    app: AppHandle,
    controller: State<'_, DockController>,
    theme: DockTheme,
    extension: String,
    base64_data: String,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        controller.save_background_image(&app, theme, &extension, &base64_data)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_clear_background(
    app: AppHandle,
    controller: State<'_, DockController>,
    theme: DockTheme,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.clear_background_image(&app, theme))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_set_bg_opacity(
    app: AppHandle,
    controller: State<'_, DockController>,
    opacity: f64,
) -> AppResult<DockStateSnapshot> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.set_bg_opacity(&app, opacity))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_read_background(
    controller: State<'_, DockController>,
    theme: DockTheme,
) -> AppResult<Option<String>> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.read_background_data_url(theme))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn dock_get_autostart() -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(autostart::is_enabled)
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn dock_set_autostart(enabled: bool) -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(move || autostart::set_enabled(enabled))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))?
}
