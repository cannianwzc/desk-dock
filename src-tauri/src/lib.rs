use std::sync::Arc;

use tauri::{Manager, RunEvent};

use crate::infra::logging;
use crate::modules::{
    BackendModule, HomeModule, ModuleContext, ModuleRegistry, QuickLauncherModule,
    QuickNotesModule, ShelfModule,
};
use crate::platform::ForegroundWindowTracker;
use crate::services::clipboard::ClipboardService;
use crate::services::desktop_organizer::DesktopOrganizerService;
use crate::services::desktop_widgets::DesktopWidgetService;
use crate::services::dock::DockController;
use crate::services::icon_extract::IconCache;
use crate::services::plugin_store::{
    parse_plugin_request, PluginProtocolRequest, PluginStoreService,
};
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
    let desktop_organizer = DesktopOrganizerService::new();

    let registry = ModuleRegistry::new(vec![
        Arc::new(HomeModule) as Arc<dyn BackendModule>,
        Arc::new(desktop_organizer.clone()) as Arc<dyn BackendModule>,
        Arc::new(ShelfModule) as Arc<dyn BackendModule>,
        Arc::new(clipboard.clone()) as Arc<dyn BackendModule>,
        Arc::new(QuickNotesModule) as Arc<dyn BackendModule>,
        Arc::new(QuickLauncherModule) as Arc<dyn BackendModule>,
    ]);

    let mut dock_config = storage.load_dock_config()?;
    if dock_config.config_version < 2 {
        if !dock_config
            .enabled_modules
            .iter()
            .any(|id| id == "desktop-organizer")
        {
            let insert_idx = dock_config
                .enabled_modules
                .iter()
                .position(|id| id == "home")
                .map_or(0, |idx| idx + 1);
            dock_config
                .enabled_modules
                .insert(insert_idx, "desktop-organizer".to_string());
        }
        dock_config.config_version = 2;
        if let Err(err) = storage.save_dock_config(&dock_config) {
            tracing::warn!(error = %err, "Failed to persist migrated dock config v2");
        }
    }
    dock_config.enabled_modules = registry.normalize_enabled_ids(&dock_config.enabled_modules);

    let enabled_snapshot = dock_config.enabled_modules.clone();
    let initial_theme = dock_config.theme;
    let dock_controller = DockController::new(dock_config, storage.clone());
    let desktop_widgets = DesktopWidgetService::new(storage.clone());
    let plugin_store = PluginStoreService::new(storage.clone())?;

    app.manage(storage.clone());
    app.manage(IconCache::default());
    app.manage(clipboard);
    app.manage(desktop_organizer);
    app.manage(registry.clone());
    app.manage(dock_controller.clone());
    app.manage(desktop_widgets.clone());
    app.manage(plugin_store);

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

fn handle_plugin_protocol(
    app: &tauri::AppHandle,
    uri: &tauri::http::Uri,
) -> tauri::http::Response<Vec<u8>> {
    let build_error = |status: u16, msg: &str| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("Cache-Control", "no-store")
            .body(msg.as_bytes().to_vec())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
    };

    let Some(parsed) = parse_plugin_request(uri) else {
        return build_error(400, "Invalid plugin sandbox URL");
    };
    let Some(store) = app.try_state::<PluginStoreService>() else {
        return build_error(503, "Plugin store unavailable");
    };

    match parsed {
        PluginProtocolRequest::EntryHtml { plugin_id, token } => {
            match store.render_sandboxed_html(&plugin_id, &token) {
                Ok(html_bytes) => {
                    tracing::info!(
                        plugin_id,
                        bytes = html_bytes.len(),
                        "Serving sandboxed plugin HTML"
                    );
                    let origin_prefix = format!("http://deskdock-plugin.localhost/{plugin_id}/");
                    let csp = format!(
                        "default-src 'none'; script-src 'unsafe-inline' {origin_prefix}; style-src 'unsafe-inline' {origin_prefix}; img-src {origin_prefix} data: blob:; font-src {origin_prefix} data:; media-src {origin_prefix} data: blob:; connect-src {origin_prefix};"
                    );
                    tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "text/html; charset=utf-8")
                        .header("Cache-Control", "no-store")
                        .header("Content-Security-Policy", csp)
                        .body(html_bytes)
                        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
                }
                Err(err) => {
                    tracing::warn!(plugin_id, error = ?err, "Blocked or missing plugin sandbox request");
                    build_error(403, &err.user_message())
                }
            }
        }
        PluginProtocolRequest::Asset {
            plugin_id,
            relative_path,
        } => match store.render_sandboxed_asset(&plugin_id, &relative_path) {
            Ok((bytes, content_type)) => tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", content_type)
                .header("Access-Control-Allow-Origin", "*")
                .header("Cache-Control", "no-store")
                .body(bytes)
                .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
            Err(err) => {
                tracing::warn!(
                    plugin_id,
                    relative_path,
                    error = ?err,
                    "Blocked or missing plugin asset request"
                );
                build_error(404, &err.user_message())
            }
        },
    }
}

/// Handles lightweight non-GUI CLI helper modes (such as the crash-safe desktop icon restore
/// watchdog) before initializing Tauri or `WebView2`.
pub fn try_run_cli_helper() -> bool {
    services::desktop_organizer::try_run_watchdog_from_args()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .register_uri_scheme_protocol("deskdock-plugin", |ctx, request| {
            handle_plugin_protocol(ctx.app_handle(), request.uri())
        })
        .setup(setup_app)
        .invoke_handler(tauri::generate_handler![
            commands::dock::dock_get_state,
            commands::dock::dock_set_expanded,
            commands::dock::dock_set_pinned,
            commands::dock::dock_set_edge,
            commands::dock::dock_set_theme,
            commands::dock::dock_set_palette,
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
            commands::widgets::widget_set_collapsed,
            commands::widgets::widget_begin_drag,
            commands::widgets::widget_begin_resize,
            commands::widgets::widget_update_resize,
            commands::widgets::widget_end_resize,
            commands::widgets::widget_persist_bounds,
            commands::widgets::widget_set_focusable,
            commands::widgets::widget_open_in_main,
            commands::desktop_organizer::desktop_organizer_scan,
            commands::desktop_organizer::desktop_icons_get_visible,
            commands::desktop_organizer::desktop_icons_set_visible,
            commands::desktop_organizer::desktop_icons_set_restore_on_exit,
            commands::desktop_organizer::desktop_boxes_open_grid,
            commands::desktop_organizer::desktop_boxes_close_all,
            commands::desktop_organizer::desktop_box_remove,
            commands::plugins::store_get_config,
            commands::plugins::store_set_url,
            commands::plugins::store_fetch_catalog,
            commands::plugins::store_submit_feedback,
            commands::plugins::plugin_list_installed,
            commands::plugins::plugin_install,
            commands::plugins::plugin_set_enabled,
            commands::plugins::plugin_uninstall,
            commands::plugins::plugin_http_post,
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
