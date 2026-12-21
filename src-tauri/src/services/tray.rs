use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::error::AppResult;
use crate::models::dock::DockEdge;
use crate::services::desktop_organizer::DesktopOrganizerService;
use crate::services::desktop_widgets::DesktopWidgetService;
use crate::services::dock::DockController;

const MENU_TOGGLE: &str = "tray_toggle";
const MENU_PIN: &str = "tray_pin";
const MENU_EDGE_LEFT: &str = "tray_edge_left";
const MENU_EDGE_TOP: &str = "tray_edge_top";
const MENU_EDGE_RIGHT: &str = "tray_edge_right";
const MENU_TOGGLE_DESKTOP_ICONS: &str = "tray_toggle_desktop_icons";
const MENU_CLOSE_WIDGETS: &str = "tray_close_widgets";
const MENU_QUIT: &str = "tray_quit";

pub fn setup_tray(app: &AppHandle) -> AppResult<()> {
    let toggle_item = MenuItem::with_id(app, MENU_TOGGLE, "展开 / 收起侧边栏", true, None::<&str>)?;
    let pin_item = MenuItem::with_id(app, MENU_PIN, "切换固定状态", true, None::<&str>)?;
    let left_item = MenuItem::with_id(app, MENU_EDGE_LEFT, "吸附到屏幕左侧", true, None::<&str>)?;
    let top_item = MenuItem::with_id(app, MENU_EDGE_TOP, "吸附到屏幕顶部", true, None::<&str>)?;
    let right_item = MenuItem::with_id(app, MENU_EDGE_RIGHT, "吸附到屏幕右侧", true, None::<&str>)?;
    let toggle_icons_item = MenuItem::with_id(
        app,
        MENU_TOGGLE_DESKTOP_ICONS,
        "显示 / 隐藏原生桌面图标",
        true,
        None::<&str>,
    )?;
    let close_widgets_item = MenuItem::with_id(
        app,
        MENU_CLOSE_WIDGETS,
        "收回全部桌面小组件",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "退出 DeskDock", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &pin_item,
            &left_item,
            &top_item,
            &right_item,
            &toggle_icons_item,
            &close_widgets_item,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("DeskDock - 贴边轻量工作台")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id.as_ref().to_string();
            if id == MENU_QUIT {
                app.exit(0);
                return;
            }
            let app_clone = app.clone();
            let controller = app.state::<DockController>().inner().clone();
            let widgets = app.state::<DesktopWidgetService>().inner().clone();
            let organizer = app.state::<DesktopOrganizerService>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || match id.as_str() {
                MENU_TOGGLE => controller.toggle_expanded(&app_clone),
                MENU_PIN => {
                    if let Err(err) = controller.toggle_pinned(&app_clone) {
                        tracing::warn!(error = %err, "Tray toggle_pinned failed");
                    }
                }
                MENU_EDGE_LEFT => {
                    if let Err(err) = controller.set_edge(&app_clone, DockEdge::Left) {
                        tracing::warn!(error = %err, "Tray set_edge(Left) failed");
                    }
                }
                MENU_EDGE_TOP => {
                    if let Err(err) = controller.set_edge(&app_clone, DockEdge::Top) {
                        tracing::warn!(error = %err, "Tray set_edge(Top) failed");
                    }
                }
                MENU_EDGE_RIGHT => {
                    if let Err(err) = controller.set_edge(&app_clone, DockEdge::Right) {
                        tracing::warn!(error = %err, "Tray set_edge(Right) failed");
                    }
                }
                MENU_TOGGLE_DESKTOP_ICONS => {
                    if let Err(err) = organizer.toggle_icons_visible(&app_clone) {
                        tracing::warn!(error = %err, "Tray toggle_icons_visible failed");
                    }
                }
                MENU_CLOSE_WIDGETS => widgets.close_all_widgets(&app_clone),
                _ => {}
            });
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app_clone = tray.app_handle().clone();
                let controller = app_clone.state::<DockController>().inner().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    controller.toggle_expanded(&app_clone);
                });
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}
