use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::error::{AppError, AppResult};
use crate::infra::sync::lock_unpoisoned;
use crate::models::dock::DockTheme;
use crate::models::widget::{DesktopWidgetState, WidgetId, WidgetLayer};
use crate::platform;
use crate::services::dock::geometry::WindowRect;
use crate::services::storage::StorageService;

pub const WIDGETS_CHANGED_EVENT: &str = "widgets://changed";
pub const DOCK_NAVIGATE_MODULE_EVENT: &str = "dock://navigate-module";
const WIDGETS_STORAGE_ID: &str = "desktop-widgets";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedWidgetsFile {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    widgets: Vec<DesktopWidgetState>,
}

const fn default_version() -> u32 {
    1
}

fn clamp_opacity(val: f64) -> f64 {
    if val.is_finite() {
        val.clamp(0.35, 1.0)
    } else {
        0.92
    }
}

fn compute_initial_physical_rect(state: &DesktopWidgetState, scale: f64) -> WindowRect {
    let work = platform::get_primary_work_area();
    let work_w = work.right - work.left;
    let work_h = work.bottom - work.top;
    let phys_w = ((f64::from(state.width) * scale).round() as i32)
        .max(160)
        .min((work_w - 32).max(160));
    let phys_h = ((f64::from(state.height) * scale).round() as i32)
        .max(110)
        .min((work_h - 32).max(110));

    let margin = (24.0 * scale).round() as i32;
    let step = (34.0 * scale).round() as i32;
    let idx = state.widget_id.stagger_index();

    let default_x = work.right - phys_w - margin - idx * step;
    let default_y = work.top + margin + idx * step;

    let min_x = work.left;
    let max_x = (work.right - phys_w).max(min_x);
    let min_y = work.top;
    let max_y = (work.bottom - phys_h).max(min_y);

    let x = state.x.unwrap_or(default_x).clamp(min_x, max_x);
    let y = state.y.unwrap_or(default_y).clamp(min_y, max_y);

    WindowRect {
        x,
        y,
        w: phys_w,
        h: phys_h,
    }
}

#[derive(Clone)]
pub struct DesktopWidgetService {
    storage: StorageService,
    states: Arc<Mutex<HashMap<WidgetId, DesktopWidgetState>>>,
    shutting_down: Arc<AtomicBool>,
    move_seq: Arc<AtomicU64>,
    move_persist_pending: Arc<AtomicBool>,
}

impl DesktopWidgetService {
    pub fn new(storage: StorageService) -> Self {
        let mut map = HashMap::with_capacity(WidgetId::ALL.len());
        for id in WidgetId::ALL {
            map.insert(id, DesktopWidgetState::default_for(id));
        }

        if let Ok(Some(saved)) =
            storage.load_module_typed::<PersistedWidgetsFile>(WIDGETS_STORAGE_ID)
        {
            for mut item in saved.widgets {
                let (dw, dh) = item.widget_id.default_logical_size();
                item.opacity = clamp_opacity(item.opacity);
                item.width = if item.width == 0 {
                    dw
                } else {
                    item.width.clamp(220, 480)
                };
                item.height = if item.height == 0 {
                    dh
                } else {
                    item.height.clamp(120, 520)
                };
                map.insert(item.widget_id, item);
            }
        }

        Self {
            storage,
            states: Arc::new(Mutex::new(map)),
            shutting_down: Arc::new(AtomicBool::new(false)),
            move_seq: Arc::new(AtomicU64::new(0)),
            move_persist_pending: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn list_states(&self) -> Vec<DesktopWidgetState> {
        let guard = lock_unpoisoned(&self.states, "widgets_list");
        WidgetId::ALL
            .iter()
            .filter_map(|id| guard.get(id).cloned())
            .collect()
    }

    fn persist_and_emit(&self, app: &AppHandle) {
        let snapshot = self.list_states();
        let payload = PersistedWidgetsFile {
            version: 1,
            widgets: snapshot.clone(),
        };
        if let Ok(val) = serde_json::to_value(&payload) {
            if let Err(err) = self.storage.save_module_data(WIDGETS_STORAGE_ID, &val) {
                tracing::warn!(error = %err, "Failed to persist desktop widgets state");
            }
        }
        let _ = app.emit(WIDGETS_CHANGED_EVENT, snapshot);
    }

    pub fn restore_open_widgets_async(&self, app: AppHandle, theme: DockTheme) {
        let to_open: Vec<(WidgetId, WidgetLayer)> = {
            let guard = lock_unpoisoned(&self.states, "widgets_restore");
            WidgetId::ALL
                .iter()
                .filter_map(|id| guard.get(id))
                .filter(|s| s.open)
                .map(|s| (s.widget_id, s.layer))
                .collect()
        };
        if to_open.is_empty() {
            return;
        }
        let service = self.clone();
        let _ = thread::Builder::new()
            .name("deskdock-widget-restore".to_string())
            .spawn(move || {
                // Delay briefly so main sidebar finishes cold boot first.
                thread::sleep(Duration::from_millis(450));
                for (id, layer) in to_open {
                    if service.shutting_down.load(Ordering::Acquire) {
                        break;
                    }
                    if let Err(err) = service.open_widget(&app, id, Some(layer), theme) {
                        tracing::warn!(widget = id.as_str(), error = %err, "Failed to restore desktop widget");
                    }
                }
            });
    }

    pub fn open_widget(
        &self,
        app: &AppHandle,
        widget_id: WidgetId,
        requested_layer: Option<WidgetLayer>,
        theme: DockTheme,
    ) -> AppResult<DesktopWidgetState> {
        let label = widget_id.window_label();
        let state = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_open");
            let entry = guard
                .entry(widget_id)
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id));
            if let Some(layer) = requested_layer {
                entry.layer = layer;
            }
            entry.open = true;
            entry.clone()
        };

        if let Some(existing) = app.get_webview_window(label) {
            let topmost = state.layer == WidgetLayer::Topmost;
            let _ = existing.set_always_on_top(topmost);
            platform::apply_window_theme(&existing, theme);
            platform::apply_widget_window_layer(&existing, topmost);
            let _ = existing.show();
            self.persist_and_emit(app);
            return Ok(state);
        }

        let url_path = format!("index.html?widget={}", widget_id.as_str());
        let topmost = state.layer == WidgetLayer::Topmost;

        let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url_path.into()))
            .title(widget_id.title())
            .inner_size(f64::from(state.width), f64::from(state.height))
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(topmost)
            .visible(false)
            .build()
            .map_err(|e| AppError::Message(format!("创建桌面小组件窗口失败: {e}")))?;

        let scale = win.scale_factor().unwrap_or(1.0);
        let rect = compute_initial_physical_rect(&state, scale);

        platform::apply_tool_window_style(&win);
        let _ = platform::apply_window_appearance(&win, theme);
        platform::set_window_bounds(&win, rect);
        platform::apply_widget_window_layer(&win, topmost);
        let _ = win.show();
        // Re-assert tool-window/no-activate style and Z-order on the main thread after show
        // so tao's show/skip_taskbar hooks cannot clear WS_EX_TOOLWINDOW or WS_EX_NOACTIVATE,
        // and HWND_BOTTOM sticks behind normal windows.
        let win_after = win.clone();
        let _ = app.run_on_main_thread(move || {
            platform::apply_tool_window_style(&win_after);
            platform::apply_widget_window_layer(&win_after, topmost);
        });

        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_open_pos");
            if let Some(entry) = guard.get_mut(&widget_id) {
                entry.x = Some(rect.x);
                entry.y = Some(rect.y);
            }
        }

        self.attach_widget_window_events(app, &win, widget_id);

        self.persist_and_emit(app);
        let updated = lock_unpoisoned(&self.states, "widgets_open_ret")
            .get(&widget_id)
            .cloned()
            .unwrap_or(state);
        Ok(updated)
    }

    fn attach_widget_window_events(
        &self,
        app: &AppHandle,
        win: &tauri::WebviewWindow,
        widget_id: WidgetId,
    ) {
        let svc_for_events = self.clone();
        let app_for_events = app.clone();
        win.on_window_event(move |event| match event {
            WindowEvent::Moved(pos) => {
                {
                    let mut guard = lock_unpoisoned(&svc_for_events.states, "widget_moved");
                    if let Some(entry) = guard.get_mut(&widget_id) {
                        entry.x = Some(pos.x);
                        entry.y = Some(pos.y);
                    }
                }
                // Single-flight coalesced debounce: 1 background waiter per drag gesture, 1 disk write on drop.
                svc_for_events.move_seq.fetch_add(1, Ordering::AcqRel);
                if !svc_for_events
                    .move_persist_pending
                    .swap(true, Ordering::AcqRel)
                {
                    let svc_debounced = svc_for_events.clone();
                    let app_debounced = app_for_events.clone();
                    tauri::async_runtime::spawn_blocking(move || loop {
                        let seen = svc_debounced.move_seq.load(Ordering::Acquire);
                        thread::sleep(Duration::from_millis(260));
                        if svc_debounced.shutting_down.load(Ordering::Acquire) {
                            svc_debounced
                                .move_persist_pending
                                .store(false, Ordering::Release);
                            return;
                        }
                        if svc_debounced.move_seq.load(Ordering::Acquire) == seen {
                            svc_debounced
                                .move_persist_pending
                                .store(false, Ordering::Release);
                            if svc_debounced.move_seq.load(Ordering::Acquire) != seen
                                && !svc_debounced
                                    .move_persist_pending
                                    .swap(true, Ordering::AcqRel)
                            {
                                continue;
                            }
                            svc_debounced.persist_bounds(&app_debounced, widget_id);
                            return;
                        }
                    });
                }
            }
            WindowEvent::Destroyed if !svc_for_events.shutting_down.load(Ordering::Acquire) => {
                {
                    let mut guard = lock_unpoisoned(&svc_for_events.states, "widget_destroyed");
                    if let Some(entry) = guard.get_mut(&widget_id) {
                        entry.open = false;
                    }
                }
                svc_for_events.persist_and_emit(&app_for_events);
            }
            _ => {}
        });
    }

    pub fn close_widget(&self, app: &AppHandle, widget_id: WidgetId) {
        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_close");
            if let Some(entry) = guard.get_mut(&widget_id) {
                entry.open = false;
            }
        }
        if let Some(win) = app.get_webview_window(widget_id.window_label()) {
            let _ = win.close();
        }
        self.persist_and_emit(app);
    }

    pub fn close_all_widgets(&self, app: &AppHandle) {
        let mut any_open = false;
        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_close_all");
            for entry in guard.values_mut() {
                if entry.open {
                    entry.open = false;
                    any_open = true;
                }
            }
        }
        for id in WidgetId::ALL {
            if let Some(win) = app.get_webview_window(id.window_label()) {
                let _ = win.close();
                any_open = true;
            }
        }
        if any_open {
            self.persist_and_emit(app);
        }
    }

    pub fn set_layer(
        &self,
        app: &AppHandle,
        widget_id: WidgetId,
        layer: WidgetLayer,
    ) -> DesktopWidgetState {
        let updated = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_set_layer");
            let entry = guard
                .entry(widget_id)
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id));
            entry.layer = layer;
            entry.clone()
        };

        if let Some(win) = app.get_webview_window(widget_id.window_label()) {
            let topmost = layer == WidgetLayer::Topmost;
            let _ = win.set_always_on_top(topmost);
            platform::apply_widget_window_layer(&win, topmost);
        }

        self.persist_and_emit(app);
        updated
    }

    pub fn set_opacity(
        &self,
        app: &AppHandle,
        widget_id: WidgetId,
        opacity: f64,
    ) -> DesktopWidgetState {
        let clamped = clamp_opacity(opacity);
        let updated = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_set_opacity");
            let entry = guard
                .entry(widget_id)
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id));
            entry.opacity = clamped;
            entry.clone()
        };
        self.persist_and_emit(app);
        updated
    }

    pub fn begin_drag(app: &AppHandle, widget_id: WidgetId) {
        if let Some(win) = app.get_webview_window(widget_id.window_label()) {
            let _ = win.start_dragging();
        }
    }

    pub fn persist_bounds(&self, app: &AppHandle, widget_id: WidgetId) {
        if let Some(win) = app.get_webview_window(widget_id.window_label()) {
            if let Some(rect) = platform::get_window_rect(&win) {
                let mut guard = lock_unpoisoned(&self.states, "widgets_persist_bounds");
                if let Some(entry) = guard.get_mut(&widget_id) {
                    entry.x = Some(rect.x);
                    entry.y = Some(rect.y);
                }
            }
            let layer = lock_unpoisoned(&self.states, "widgets_layer_check")
                .get(&widget_id)
                .map_or(WidgetLayer::Desktop, |s| s.layer);
            platform::apply_widget_window_layer(&win, layer == WidgetLayer::Topmost);
        }
        self.persist_and_emit(app);
    }

    pub fn set_focusable(&self, app: &AppHandle, widget_id: WidgetId, focusable: bool) {
        let label = widget_id.window_label();
        platform::set_labeled_window_focusable_on_main_thread(app, label, focusable);
        // When a desktop-layered widget finishes text input, re-assert HWND_BOTTOM so it never
        // remains floating above regular application windows.
        if !focusable {
            let layer = lock_unpoisoned(&self.states, "widgets_focus_layer")
                .get(&widget_id)
                .map_or(WidgetLayer::Desktop, |s| s.layer);
            if layer == WidgetLayer::Desktop {
                let app_clone = app.clone();
                let target_label = label.to_string();
                let _ = app.run_on_main_thread(move || {
                    if let Some(win) = app_clone.get_webview_window(&target_label) {
                        platform::apply_widget_window_layer(&win, false);
                    }
                });
            }
        }
    }

    pub fn sync_theme_to_open_widgets(app: &AppHandle, theme: DockTheme) {
        for (label, win) in app.webview_windows() {
            if label.starts_with("widget-") {
                platform::apply_window_theme(&win, theme);
            }
        }
    }

    pub fn shutdown(&self, app: &AppHandle) {
        self.shutting_down.store(true, Ordering::Release);
        for id in WidgetId::ALL {
            if let Some(win) = app.get_webview_window(id.window_label()) {
                if let Some(rect) = platform::get_window_rect(&win) {
                    let mut guard = lock_unpoisoned(&self.states, "widgets_shutdown_pos");
                    if let Some(entry) = guard.get_mut(&id) {
                        entry.x = Some(rect.x);
                        entry.y = Some(rect.y);
                    }
                }
                let _ = win.close();
            }
        }
        let snapshot = self.list_states();
        let payload = PersistedWidgetsFile {
            version: 1,
            widgets: snapshot,
        };
        if let Ok(val) = serde_json::to_value(&payload) {
            let _ = self.storage.save_module_data(WIDGETS_STORAGE_ID, &val);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widget_id_serialization_and_labels_are_strict() {
        let parsed: WidgetId = serde_json::from_str("\"todos\"").expect("todos should parse");
        assert_eq!(parsed.window_label(), "widget-todos");
        assert!(serde_json::from_str::<WidgetId>("\"../evil\"").is_err());
    }

    #[test]
    fn clamps_opacity_into_safe_visible_range() {
        assert!((clamp_opacity(0.1) - 0.35).abs() < f64::EPSILON);
        assert!((clamp_opacity(1.5) - 1.0).abs() < f64::EPSILON);
        assert!((clamp_opacity(f64::NAN) - 0.92).abs() < f64::EPSILON);
    }
}
