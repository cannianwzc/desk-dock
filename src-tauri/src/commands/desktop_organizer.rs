use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::models::desktop_organizer::DesktopScanSnapshot;
use crate::models::widget::{DesktopWidgetState, WidgetLayer};
use crate::services::desktop_organizer::DesktopOrganizerService;
use crate::services::desktop_widgets::DesktopWidgetService;
use crate::services::dock::DockController;

#[tauri::command]
pub async fn desktop_organizer_scan(include_public: bool) -> AppResult<DesktopScanSnapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        DesktopOrganizerService::scan_desktop(include_public)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn desktop_icons_get_visible() -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(DesktopOrganizerService::get_icons_visible)
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn desktop_icons_set_visible(
    app: AppHandle,
    organizer: State<'_, DesktopOrganizerService>,
    visible: bool,
    restore_on_exit: Option<bool>,
) -> AppResult<bool> {
    let organizer = organizer.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        organizer.set_icons_visible(&app, visible, restore_on_exit)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub fn desktop_icons_set_restore_on_exit(
    organizer: State<'_, DesktopOrganizerService>,
    enabled: bool,
) {
    organizer.set_restore_on_exit(enabled);
}

#[tauri::command]
pub async fn desktop_boxes_open_grid(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    dock: State<'_, DockController>,
    box_ids: Vec<String>,
    layer: Option<WidgetLayer>,
    reset_layout: Option<bool>,
) -> AppResult<Vec<DesktopWidgetState>> {
    let widgets = widgets.inner().clone();
    let theme = dock.snapshot().theme;
    let reset = reset_layout.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        widgets.open_boxes_grid(&app, &box_ids, layer, reset, theme)
    })
    .await
    .map_err(|e| AppError::TaskJoin(e.to_string()))?
}

#[tauri::command]
pub async fn desktop_boxes_close_all(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.close_all_boxes(&app))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}

#[tauri::command]
pub async fn desktop_box_remove(
    app: AppHandle,
    widgets: State<'_, DesktopWidgetService>,
    box_id: String,
) -> AppResult<()> {
    let widgets = widgets.inner().clone();
    tauri::async_runtime::spawn_blocking(move || widgets.remove_desktop_box(&app, &box_id))
        .await
        .map_err(|e| AppError::TaskJoin(e.to_string()))
}
