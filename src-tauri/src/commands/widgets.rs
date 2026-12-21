use tauri::{AppHandle, Emitter, State};

use crate::error::{AppError, AppResult};
use crate::models::dock::ResizeDirection;
use crate::models::widget::{DesktopWidgetState, WidgetId, WidgetLayer};
use crate::services::desktop_widgets::{DesktopWidgetService, DOCK_NAVIGATE_MODULE_EVENT};
use crate::services::dock::DockController;

#[tauri::command]
pub fn widget_list_states(widgets: State<'_, DesktopWidgetService>) -> Vec<DesktopWidgetState> {
    widgets.list_states()
}

#[tauri::command]
pub async fn widget_open(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    dock: State<'_, DockController>,
    widget_id: WidgetId,
    layer: Option<WidgetLayer>,
) -> AppResult<DesktopWidgetState> {
    let widgets = widgets.inner().clone();
    let theme = dock.snapshot().theme;
    tauri::async_runtime::spawn_blocking(move || {
        widgets.open_widget(&app, &widget_id, layer, theme)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn widget_close(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.close_widget(&app, &widget_id))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn widget_close_all(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.close_all_widgets(&app))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn widget_set_layer(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    dock: State<'_, DockController>,
    widget_id: WidgetId,
    layer: WidgetLayer,
) -> AppResult<DesktopWidgetState> {
    let widgets = widgets.inner().clone();
    let theme = dock.snapshot().theme;
    tauri::async_runtime::spawn_blocking(move || widgets.set_layer(&app, &widget_id, layer, theme))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn widget_set_opacity(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
    opacity: f64,
) -> AppResult<DesktopWidgetState> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.set_opacity(&app, &widget_id, opacity))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn widget_set_collapsed(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
    collapsed: bool,
) -> AppResult<DesktopWidgetState> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.set_collapsed(&app, &widget_id, collapsed))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub fn widget_begin_drag(app: AppHandle, widget_id: WidgetId) {
    DesktopWidgetService::begin_drag(&app, &widget_id);
}

#[tauri::command]
pub fn widget_begin_resize(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
    direction: ResizeDirection,
) {
    widgets.begin_resize(&app, &widget_id, direction);
}

#[tauri::command]
pub fn widget_update_resize(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
) {
    widgets.update_resize(&app, &widget_id);
}

#[tauri::command]
pub async fn widget_end_resize(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        widgets.end_resize(&app, &widget_id);
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn widget_persist_bounds(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        widgets.persist_bounds(&app, &widget_id);
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub fn widget_set_focusable(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    widget_id: WidgetId,
    focusable: bool,
) {
    widgets.set_focusable(&app, &widget_id, focusable);
}

#[tauri::command]
pub fn widget_open_in_main(app: AppHandle, dock: State<'_, DockController>, module_id: String) {
    dock.set_expanded(&app, true);
    let _ = app.emit(DOCK_NAVIGATE_MODULE_EVENT, module_id);
}
