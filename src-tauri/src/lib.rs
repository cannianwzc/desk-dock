use std::sync::Arc;

use tauri::{Manager, RunEvent};

use crate::infra::logging;
use crate::modules::{
    BackendModule, HomeModule, ModuleContext, ModuleRegistry, QuickLauncherModule,
    QuickNotesModule, ShelfModule,
};
use crate::platform::ForegroundWindowTracker;
use crate::services::clipboard::ClipboardService;
use crate::services::desktop_widgets::DesktopWidgetService;
use crate::services::dock::DockController;
use crate::services::icon_extract::IconCache;
use crate::services::storage::StorageService;
use crate::services::tray;

mod commands;
mod error;
mod infra;
mod models;
mod modules;
mod platform;
mod services;

fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle();
    let storage = StorageService::from_app(handle)?;
    logging::init_logging(storage.base_dir());

    let foreground = ForegroundWindowTracker::default();
    let clipboard = ClipboardService::new(false, storage.base_dir(), foreground);

    let registry = ModuleRegistry::new(vec![
        Arc::new(HomeModule) as Arc<dyn BackendModule>,
        Arc::new(ShelfModule) as Arc<dyn BackendModule>,
        Arc::new(clipboard.clone()) as Arc<dyn BackendModule>,
        Arc::new(QuickNotesModule) as Arc<dyn BackendModule>,
        Arc::new(QuickLauncherModule) as Arc<dyn BackendModule>,
    ]);

    let mut dock_config = storage.load_dock_config()?;
    dock_config.enabled_modules = registry.normalize_enabled_ids(&dock_config.enabled_modules);

    let enabled_snapshot = dock_config.enabled_modules.clone();
    let initial_theme = dock_config.theme;
    let dock_controller = DockController::new(dock_config, storage.clone());
    let desktop_widgets = DesktopWidgetService::new(storage.clone());

    app.manage(storage.clone());
    app.manage(IconCache::default());
    app.manage(clipboard);
    app.manage(registry.clone());
    app.manage(dock_controller.clone());
    app.manage(desktop_widgets.clone());

    tray::setup_tray(handle)?;
    let module_ctx = ModuleContext {
        app: handle,
        storage: &storage,
    };
    registry.start_all(&module_ctx, &enabled_snapshot);
    dock_controller.start(handle.clone());
    desktop_widgets.restore_open_widgets_async(handle.clone(), initial_theme);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(setup_app)
        .invoke_handler(tauri::generate_handler![
            commands::dock::dock_get_state,
            commands::dock::dock_set_expanded,
            commands::dock::dock_set_pinned,
            commands::dock::dock_set_edge,
            commands::dock::dock_set_theme,
            commands::dock::dock_set_enabled_modules,
            commands::dock::dock_set_drag_active,
            commands::dock::dock_begin_drag,
            commands::dock::dock_begin_resize,
            commands::dock::dock_update_resize,
            commands::dock::dock_end_resize,
            commands::dock::dock_set_focusable,
            commands::dock::dock_save_background,
            commands::dock::dock_clear_background,
            commands::dock::dock_set_bg_opacity,
            commands::dock::dock_read_background,
            commands::dock::dock_get_autostart,
            commands::dock::dock_set_autostart,
            commands::shelf::shelf_inspect_paths,
            commands::shelf::shelf_check_paths_exist,
            commands::shelf::shelf_get_icons,
            commands::shelf::shelf_open_path,
            commands::shelf::shelf_open_external_url,
            commands::shelf::shelf_reveal_in_explorer,
            commands::storage::storage_load_module,
            commands::storage::storage_save_module,
            commands::clipboard::clipboard_read_text,
            commands::clipboard::clipboard_write_text,
            commands::clipboard::clipboard_paste_text,
            commands::clipboard::clipboard_write_image,
            commands::clipboard::clipboard_paste_image,
            commands::clipboard::clipboard_get_image_previews,
            commands::clipboard::clipboard_delete_image,
            commands::quick_action::system_run_quick_action,
            commands::widgets::widget_list_states,
            commands::widgets::widget_open,
            commands::widgets::widget_close,
            commands::widgets::widget_close_all,
            commands::widgets::widget_set_layer,
            commands::widgets::widget_set_opacity,
            commands::widgets::widget_begin_drag,
            commands::widgets::widget_begin_resize,
            commands::widgets::widget_update_resize,
            commands::widgets::widget_end_resize,
            commands::widgets::widget_persist_bounds,
            commands::widgets::widget_set_focusable,
            commands::widgets::widget_open_in_main,
        ])
        .build(tauri::generate_context!())
        .expect("error while building DeskDock application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            tracing::info!("DeskDock shutting down background workers gracefully");
            if let Some(widgets) = app_handle.try_state::<DesktopWidgetService>() {
                widgets.shutdown(app_handle);
            }
            if let Some(controller) = app_handle.try_state::<DockController>() {
                controller.shutdown();
            }
            if let Some(registry) = app_handle.try_state::<ModuleRegistry>() {
                registry.shutdown_all();
            }
            if matches!(event, RunEvent::Exit) {
                logging::flush_and_shutdown_logging();
            }
        }
    });
}
