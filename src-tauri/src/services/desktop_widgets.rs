use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::error::{AppError, AppResult};
use crate::infra::sync::lock_unpoisoned;
use crate::models::dock::{DockTheme, ResizeDirection};
use crate::models::widget::{DesktopWidgetState, WidgetId, WidgetLayer};
use crate::platform;
use crate::services::dock::geometry::{compute_resized_rect, ResizeLimits, WindowRect, WorkArea};
use crate::services::plugin_store::PluginStoreService;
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

const MIN_WIDGET_W: u32 = 200;
const MAX_WIDGET_W: u32 = 720;
const MIN_WIDGET_H: u32 = 110;
const MAX_WIDGET_H: u32 = 760;
const COLLAPSED_WIDGET_H: u32 = 36;

fn clamp_opacity(val: f64) -> f64 {
    if val.is_finite() {
        val.clamp(0.04, 0.96)
    } else {
        0.18
    }
}

fn compute_initial_physical_rect(state: &DesktopWidgetState, scale: f64) -> WindowRect {
    let work = platform::get_primary_work_area();
    let work_w = work.right - work.left;
    let work_h = work.bottom - work.top;
    let effective_logical_h = if state.collapsed {
        COLLAPSED_WIDGET_H
    } else {
        state.height
    };
    let phys_w = ((f64::from(state.width) * scale).round() as i32)
        .max(160)
        .min((work_w - 32).max(160));
    let min_phys_h = if state.collapsed { 32 } else { 110 };
    let phys_h = ((f64::from(effective_logical_h) * scale).round() as i32)
        .max(min_phys_h)
        .min((work_h - 32).max(min_phys_h));

    let margin = (24.0 * scale).round() as i32;
    let step = (34.0 * scale).round() as i32;
    let idx = state.widget_id.stagger_index();

    let default_x = if state.widget_id.box_id().is_some() {
        let col = idx % 2;
        work.left + margin + col * (phys_w + (16.0 * scale).round() as i32)
    } else {
        work.right - phys_w - margin - idx * step
    };
    let default_y = if state.widget_id.box_id().is_some() {
        let row = idx / 2;
        work.top + margin + row * (phys_h + (16.0 * scale).round() as i32)
    } else {
        work.top + margin + idx * step
    };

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

#[derive(Debug, Clone)]
struct ActiveWidgetResize {
    widget_id: WidgetId,
    dir: ResizeDirection,
    start_cursor: (i32, i32),
    start_rect: WindowRect,
    work: WorkArea,
    scale: f64,
    last_rect: WindowRect,
}

#[derive(Clone)]
pub struct DesktopWidgetService {
    storage: StorageService,
    states: Arc<Mutex<HashMap<WidgetId, DesktopWidgetState>>>,
    active_resize: Arc<Mutex<Option<ActiveWidgetResize>>>,
    shutting_down: Arc<AtomicBool>,
    move_seq: Arc<AtomicU64>,
    move_persist_pending: Arc<AtomicBool>,
    guard_started: Arc<AtomicBool>,
    guard_thread_id: Arc<AtomicU32>,
}

impl DesktopWidgetService {
    pub fn new(storage: StorageService) -> Self {
        let builtins = WidgetId::all_builtins();
        let mut map = HashMap::with_capacity(builtins.len());
        for id in builtins {
            map.insert(id.clone(), DesktopWidgetState::default_for(id));
        }

        if let Ok(Some(saved)) =
            storage.load_module_typed::<PersistedWidgetsFile>(WIDGETS_STORAGE_ID)
        {
            for mut item in saved.widgets {
                let (dw, dh) = item.widget_id.default_logical_size();
                if saved.version < 2 && item.layer == WidgetLayer::Desktop && item.opacity > 0.85 {
                    item.opacity = 0.18;
                }
                item.opacity = clamp_opacity(item.opacity);
                item.width = if item.width == 0 {
                    dw
                } else {
                    item.width.clamp(MIN_WIDGET_W, MAX_WIDGET_W)
                };
                item.height = if item.height == 0 {
                    dh
                } else {
                    item.height.clamp(MIN_WIDGET_H, MAX_WIDGET_H)
                };
                map.insert(item.widget_id.clone(), item);
            }
        }

        Self {
            storage,
            states: Arc::new(Mutex::new(map)),
            active_resize: Arc::new(Mutex::new(None)),
            shutting_down: Arc::new(AtomicBool::new(false)),
            move_seq: Arc::new(AtomicU64::new(0)),
            move_persist_pending: Arc::new(AtomicBool::new(false)),
            guard_started: Arc::new(AtomicBool::new(false)),
            guard_thread_id: Arc::new(AtomicU32::new(0)),
        }
    }

    pub fn list_states(&self) -> Vec<DesktopWidgetState> {
        let guard = lock_unpoisoned(&self.states, "widgets_list");
        let mut result = Vec::with_capacity(guard.len());
        for id in WidgetId::all_builtins() {
            if let Some(st) = guard.get(&id) {
                result.push(st.clone());
            }
        }
        let mut box_states: Vec<DesktopWidgetState> = guard
            .values()
            .filter(|st| st.widget_id.box_id().is_some())
            .cloned()
            .collect();
        box_states.sort_by_key(|a| a.widget_id.id_string());
        result.extend(box_states);
        let mut plugin_states: Vec<DesktopWidgetState> = guard
            .values()
            .filter(|st| st.widget_id.plugin_id().is_some())
            .cloned()
            .collect();
        plugin_states.sort_by_key(|a| a.widget_id.id_string());
        result.extend(plugin_states);
        result
    }

    fn persist_and_emit(&self, app: &AppHandle) {
        let snapshot = self.list_states();
        let payload = PersistedWidgetsFile {
            version: 2,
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
            guard
                .values()
                .filter(|s| s.open)
                .map(|s| (s.widget_id.clone(), s.layer))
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
                    if let Err(err) = service.open_widget(&app, &id, Some(layer), theme) {
                        tracing::warn!(
                            widget = %id.id_string(),
                            error = %err,
                            "Failed to restore desktop widget"
                        );
                    }
                }
            });
    }

    fn resolve_widget_title(app: &AppHandle, widget_id: &WidgetId) -> AppResult<String> {
        let Some(plugin_id) = widget_id.plugin_id() else {
            return Ok(widget_id.default_title());
        };
        let Some(store) = app.try_state::<PluginStoreService>() else {
            return Err(AppError::Message("插件服务尚未就绪".to_string()));
        };
        let installed = store.list_installed()?;
        let Some(record) = installed.into_iter().find(|p| p.id == plugin_id) else {
            return Err(AppError::Validation(format!(
                "扩展模块「{plugin_id}」未安装或已卸载"
            )));
        };
        if !record.enabled {
            return Err(AppError::Validation(format!(
                "扩展模块「{}」已停止，请先启用后再固定到桌面",
                record.manifest.name
            )));
        }
        Ok(format!("DeskDock · {}", record.manifest.name))
    }

    pub fn open_widget(
        &self,
        app: &AppHandle,
        widget_id: &WidgetId,
        requested_layer: Option<WidgetLayer>,
        theme: DockTheme,
    ) -> AppResult<DesktopWidgetState> {
        let window_title = Self::resolve_widget_title(app, widget_id)?;
        let label = widget_id.window_label();
        let state = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_open");
            let entry = guard
                .entry(widget_id.clone())
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id.clone()));
            if let Some(layer) = requested_layer {
                entry.layer = layer;
            }
            entry.open = true;
            entry.clone()
        };

        if let Some(existing) = app.get_webview_window(&label) {
            let topmost = state.layer == WidgetLayer::Topmost;
            let _ = existing.set_always_on_top(topmost);
            let _ = platform::apply_widget_window_appearance(&existing, theme, !topmost);
            platform::apply_widget_window_layer(&existing, topmost);
            let _ = existing.show();
            if !topmost {
                self.ensure_show_desktop_guard(app);
            }
            self.persist_and_emit(app);
            return Ok(state);
        }

        let url_path = format!("index.html?widget={}", widget_id.id_string());
        let topmost = state.layer == WidgetLayer::Topmost;
        let initial_logical_h = if state.collapsed {
            COLLAPSED_WIDGET_H
        } else {
            state.height
        };

        let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url_path.into()))
            .title(window_title)
            .inner_size(f64::from(state.width), f64::from(initial_logical_h))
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
        let _ = platform::apply_widget_window_appearance(&win, theme, !topmost);
        platform::set_window_bounds(&win, rect);
        platform::apply_widget_window_layer(&win, topmost);
        let _ = win.show();
        // Re-assert tool-window/no-activate style, transparent appearance, and desktop owner
        // on the main thread after show so tao's show/skip_taskbar hooks cannot clear them.
        let win_after = win.clone();
        let _ = app.run_on_main_thread(move || {
            platform::apply_tool_window_style(&win_after);
            let _ = platform::apply_widget_window_appearance(&win_after, theme, !topmost);
            platform::apply_widget_window_layer(&win_after, topmost);
        });
        if !topmost {
            self.ensure_show_desktop_guard(app);
        }

        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_open_pos");
            if let Some(entry) = guard.get_mut(widget_id) {
                entry.x = Some(rect.x);
                entry.y = Some(rect.y);
            }
        }

        self.attach_widget_window_events(app, &win, widget_id.clone());

        self.persist_and_emit(app);
        let updated = lock_unpoisoned(&self.states, "widgets_open_ret")
            .get(widget_id)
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
                    let widget_id_debounced = widget_id.clone();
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
                            svc_debounced.persist_bounds(&app_debounced, &widget_id_debounced);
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

    pub fn close_widget(&self, app: &AppHandle, widget_id: &WidgetId) {
        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_close");
            if let Some(entry) = guard.get_mut(widget_id) {
                entry.open = false;
            }
        }
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
        self.persist_and_emit(app);
    }

    pub fn remove_plugin_widget(&self, app: &AppHandle, plugin_id: &str) {
        let widget_id = WidgetId::Plugin(plugin_id.to_string());
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
        let removed = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_remove_plugin");
            guard.remove(&widget_id).is_some()
        };
        if removed {
            self.persist_and_emit(app);
        }
    }

    pub fn close_all_boxes(&self, app: &AppHandle) {
        let mut box_labels = Vec::new();
        let mut any_open = false;
        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_close_all_boxes");
            for entry in guard.values_mut() {
                if entry.widget_id.box_id().is_some() {
                    if entry.open {
                        entry.open = false;
                        any_open = true;
                    }
                    box_labels.push(entry.widget_id.window_label());
                }
            }
        }
        for label in box_labels {
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.close();
                any_open = true;
            }
        }
        for (label, win) in app.webview_windows() {
            if label.starts_with("widget-box-") {
                let _ = win.close();
                any_open = true;
            }
        }
        if any_open {
            self.persist_and_emit(app);
        }
    }

    pub fn remove_desktop_box(&self, app: &AppHandle, box_slug: &str) {
        let widget_id = WidgetId::DesktopBox(box_slug.to_string());
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
        let removed = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_remove_box");
            guard.remove(&widget_id).is_some()
        };
        if removed {
            self.persist_and_emit(app);
        }
    }

    /// Opens multiple virtual desktop boxes arranged in a clean, non-overlapping grid on the
    /// primary monitor work area. Existing user-dragged coordinates are preserved unless
    /// `reset_layout` is true.
    pub fn open_boxes_grid(
        &self,
        app: &AppHandle,
        box_slugs: &[String],
        requested_layer: Option<WidgetLayer>,
        reset_layout: bool,
        theme: DockTheme,
    ) -> AppResult<Vec<DesktopWidgetState>> {
        let valid_ids: Vec<WidgetId> = box_slugs
            .iter()
            .filter(|slug| crate::models::widget::is_valid_box_slug(slug))
            .map(|slug| WidgetId::DesktopBox(slug.clone()))
            .collect();
        if valid_ids.is_empty() {
            return Ok(Vec::new());
        }

        let scale = app
            .get_webview_window(platform::MAIN_WINDOW_LABEL)
            .and_then(|w| w.scale_factor().ok())
            .unwrap_or(1.0)
            .max(0.5);
        let work = platform::get_primary_work_area();
        let work_w = (work.right - work.left).max(400);
        let work_h = (work.bottom - work.top).max(300);

        let margin = (24.0 * scale).round() as i32;
        let gap = (16.0 * scale).round() as i32;
        let (default_w, default_h) =
            WidgetId::DesktopBox("apps".to_string()).default_logical_size();
        let box_w =
            ((f64::from(default_w) * scale).round() as i32).min((work_w - margin * 2).max(200));
        let box_h =
            ((f64::from(default_h) * scale).round() as i32).min((work_h - margin * 2).max(160));

        let max_cols = ((work_w - margin * 2 + gap) / (box_w + gap)).clamp(1, 3);
        let max_rows = ((work_h - margin * 2 + gap) / (box_h + gap)).clamp(1, 3);
        let cols = if valid_ids.len() as i32 <= max_rows {
            1
        } else {
            ((valid_ids.len() as i32 + max_rows - 1) / max_rows).clamp(1, max_cols)
        };

        {
            let mut guard = lock_unpoisoned(&self.states, "widgets_boxes_grid_layout");
            for (idx, widget_id) in valid_ids.iter().enumerate() {
                let entry = guard
                    .entry(widget_id.clone())
                    .or_insert_with(|| DesktopWidgetState::default_for(widget_id.clone()));
                if reset_layout || entry.x.is_none() || entry.y.is_none() {
                    let i = idx as i32;
                    let col = i / max_rows;
                    let row = i % max_rows;
                    let (gx, gy) = if col < cols {
                        (
                            work.left + margin + col * (box_w + gap),
                            work.top + margin + row * (box_h + gap),
                        )
                    } else {
                        let c = i % max_cols;
                        let r = (i / max_cols) % max_rows;
                        (
                            work.left + margin + c * (box_w + gap),
                            work.top + margin + r * (box_h + gap),
                        )
                    };
                    entry.x = Some(gx.clamp(work.left, (work.right - box_w).max(work.left)));
                    entry.y = Some(gy.clamp(work.top, (work.bottom - box_h).max(work.top)));
                    if reset_layout {
                        entry.width = default_w;
                        entry.height = default_h;
                        entry.collapsed = false;
                    }
                }
            }
        }

        let mut opened = Vec::with_capacity(valid_ids.len());
        for widget_id in valid_ids {
            let st = self.open_widget(app, &widget_id, requested_layer, theme)?;
            if reset_layout {
                let label = widget_id.window_label();
                if let Some(win) = app.get_webview_window(&label) {
                    let win_scale = win.scale_factor().unwrap_or(scale).max(0.5);
                    let rect = compute_initial_physical_rect(&st, win_scale);
                    platform::set_window_bounds(&win, rect);
                    platform::apply_widget_window_layer(&win, st.layer == WidgetLayer::Topmost);
                }
            }
            opened.push(st);
        }
        Ok(opened)
    }

    pub fn set_collapsed(
        &self,
        app: &AppHandle,
        widget_id: &WidgetId,
        collapsed: bool,
    ) -> DesktopWidgetState {
        let updated = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_set_collapsed");
            let entry = guard
                .entry(widget_id.clone())
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id.clone()));
            entry.collapsed = collapsed;
            entry.clone()
        };

        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
            let current = platform::get_window_rect(&win)
                .unwrap_or_else(|| compute_initial_physical_rect(&updated, scale));
            let target_h = if collapsed {
                (f64::from(COLLAPSED_WIDGET_H) * scale).round() as i32
            } else {
                (f64::from(updated.height) * scale).round() as i32
            };
            let work = platform::get_work_area_for_window(&win);
            let clamped_h = target_h.clamp(32, (work.bottom - work.top - 16).max(36));
            let max_y = (work.bottom - clamped_h).max(work.top);
            let next_rect = WindowRect {
                x: current.x,
                y: current.y.clamp(work.top, max_y),
                w: current.w,
                h: clamped_h,
            };
            let win_clone = win.clone();
            let topmost = updated.layer == WidgetLayer::Topmost;
            let _ = app.run_on_main_thread(move || {
                platform::set_window_bounds(&win_clone, next_rect);
                platform::apply_widget_window_layer(&win_clone, topmost);
            });
        }

        self.persist_and_emit(app);
        updated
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
        for (label, win) in app.webview_windows() {
            if label.starts_with("widget-") {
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
        widget_id: &WidgetId,
        layer: WidgetLayer,
        theme: DockTheme,
    ) -> DesktopWidgetState {
        let updated = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_set_layer");
            let entry = guard
                .entry(widget_id.clone())
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id.clone()));
            entry.layer = layer;
            entry.clone()
        };

        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let topmost = layer == WidgetLayer::Topmost;
            let _ = win.set_always_on_top(topmost);
            let win_clone = win.clone();
            let _ = app.run_on_main_thread(move || {
                let _ = platform::apply_widget_window_appearance(&win_clone, theme, !topmost);
                platform::apply_widget_window_layer(&win_clone, topmost);
            });
            if !topmost {
                self.ensure_show_desktop_guard(app);
            }
        }

        self.persist_and_emit(app);
        updated
    }

    pub fn set_opacity(
        &self,
        app: &AppHandle,
        widget_id: &WidgetId,
        opacity: f64,
    ) -> DesktopWidgetState {
        let clamped = clamp_opacity(opacity);
        let updated = {
            let mut guard = lock_unpoisoned(&self.states, "widgets_set_opacity");
            let entry = guard
                .entry(widget_id.clone())
                .or_insert_with(|| DesktopWidgetState::default_for(widget_id.clone()));
            entry.opacity = clamped;
            entry.clone()
        };
        self.persist_and_emit(app);
        updated
    }

    pub fn begin_drag(app: &AppHandle, widget_id: &WidgetId) {
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.start_dragging();
        }
    }

    pub fn begin_resize(&self, app: &AppHandle, widget_id: &WidgetId, dir: ResizeDirection) {
        let label = widget_id.window_label();
        let Some(win) = app.get_webview_window(&label) else {
            return;
        };
        let (Some(start_cursor), Some(start_rect)) =
            (platform::get_cursor_pos(), platform::get_window_rect(&win))
        else {
            return;
        };
        let work = platform::get_work_area_for_window(&win);
        let scale = win.scale_factor().unwrap_or(1.0);
        *lock_unpoisoned(&self.active_resize, "widget_resize_begin") = Some(ActiveWidgetResize {
            widget_id: widget_id.clone(),
            dir,
            start_cursor,
            start_rect,
            work,
            scale,
            last_rect: start_rect,
        });
    }

    pub fn update_resize(&self, app: &AppHandle, widget_id: &WidgetId) {
        let label = widget_id.window_label();
        let Some(win) = app.get_webview_window(&label) else {
            return;
        };
        let Some((cx, cy)) = platform::get_cursor_pos() else {
            return;
        };
        let next_rect = {
            let mut guard = lock_unpoisoned(&self.active_resize, "widget_resize_update");
            let Some(session) = guard.as_mut() else {
                return;
            };
            if &session.widget_id != widget_id {
                return;
            }
            let s = session.scale.max(0.5);
            let limits = ResizeLimits {
                min_w: (f64::from(MIN_WIDGET_W) * s).round() as i32,
                max_w: (f64::from(MAX_WIDGET_W) * s).round() as i32,
                min_h: (f64::from(MIN_WIDGET_H) * s).round() as i32,
                max_h: (f64::from(MAX_WIDGET_H) * s).round() as i32,
            };
            let dx = cx - session.start_cursor.0;
            let dy = cy - session.start_cursor.1;
            let computed = compute_resized_rect(
                session.start_rect,
                session.dir,
                dx,
                dy,
                limits,
                session.work,
            );
            if computed == session.last_rect {
                return;
            }
            session.last_rect = computed;
            computed
        };
        platform::set_window_bounds(&win, next_rect);
    }

    pub fn end_resize(&self, app: &AppHandle, widget_id: &WidgetId) {
        let session = {
            let mut guard = lock_unpoisoned(&self.active_resize, "widget_resize_end");
            if guard.as_ref().is_some_and(|s| &s.widget_id == widget_id) {
                guard.take()
            } else {
                None
            }
        };
        let Some(session) = session else {
            return;
        };
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            let final_rect = platform::get_window_rect(&win).unwrap_or(session.last_rect);
            let safe_scale = session.scale.max(0.5);
            let logical_w = ((f64::from(final_rect.w) / safe_scale).round() as u32)
                .clamp(MIN_WIDGET_W, MAX_WIDGET_W);
            let logical_h = ((f64::from(final_rect.h) / safe_scale).round() as u32)
                .clamp(MIN_WIDGET_H, MAX_WIDGET_H);
            let layer = {
                let mut guard = lock_unpoisoned(&self.states, "widget_resize_commit");
                if let Some(entry) = guard.get_mut(widget_id) {
                    entry.x = Some(final_rect.x);
                    entry.y = Some(final_rect.y);
                    entry.width = logical_w;
                    if !entry.collapsed {
                        entry.height = logical_h;
                    }
                    entry.layer
                } else {
                    WidgetLayer::Desktop
                }
            };
            platform::apply_widget_window_layer(&win, layer == WidgetLayer::Topmost);
        }
        self.persist_and_emit(app);
    }

    pub fn restore_all_desktop_widgets(&self, app: &AppHandle) {
        if self.shutting_down.load(Ordering::Acquire) {
            return;
        }
        let desktop_labels: Vec<String> = {
            let guard = lock_unpoisoned(&self.states, "widgets_restore_desktop");
            guard
                .values()
                .filter(|s| s.open && s.layer == WidgetLayer::Desktop)
                .map(|s| s.widget_id.window_label())
                .collect()
        };
        if desktop_labels.is_empty() {
            return;
        }
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            for label in desktop_labels {
                if let Some(win) = app_clone.get_webview_window(&label) {
                    platform::ensure_desktop_widget_visible(&win);
                }
            }
        });
    }

    #[cfg(windows)]
    fn ensure_show_desktop_guard(&self, app: &AppHandle) {
        if self.guard_started.swap(true, Ordering::AcqRel) {
            return;
        }
        set_guard_context(Some((app.clone(), self.clone())));
        let tid_slot = Arc::clone(&self.guard_thread_id);
        let shutting_down = Arc::clone(&self.shutting_down);
        let _ = thread::Builder::new()
            .name("deskdock-desktop-guard".to_string())
            .spawn(move || run_show_desktop_guard_loop(&tid_slot, &shutting_down));
    }

    #[cfg(not(windows))]
    fn ensure_show_desktop_guard(&self, _app: &AppHandle) {}

    pub fn persist_bounds(&self, app: &AppHandle, widget_id: &WidgetId) {
        let label = widget_id.window_label();
        if let Some(win) = app.get_webview_window(&label) {
            if let Some(rect) = platform::get_window_rect(&win) {
                let mut guard = lock_unpoisoned(&self.states, "widgets_persist_bounds");
                if let Some(entry) = guard.get_mut(widget_id) {
                    entry.x = Some(rect.x);
                    entry.y = Some(rect.y);
                }
            }
            let layer = lock_unpoisoned(&self.states, "widgets_layer_check")
                .get(widget_id)
                .map_or(WidgetLayer::Desktop, |s| s.layer);
            platform::apply_widget_window_layer(&win, layer == WidgetLayer::Topmost);
        }
        self.persist_and_emit(app);
    }

    pub fn set_focusable(&self, app: &AppHandle, widget_id: &WidgetId, focusable: bool) {
        let label = widget_id.window_label();
        platform::set_labeled_window_focusable_on_main_thread(app, &label, focusable);
        // When a desktop-layered widget finishes text input, re-assert HWND_BOTTOM so it never
        // remains floating above regular application windows.
        if !focusable {
            let layer = lock_unpoisoned(&self.states, "widgets_focus_layer")
                .get(widget_id)
                .map_or(WidgetLayer::Desktop, |s| s.layer);
            if layer == WidgetLayer::Desktop {
                let app_clone = app.clone();
                let target_label = label;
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
        #[cfg(windows)]
        {
            set_guard_context(None);
            let tid = self.guard_thread_id.swap(0, Ordering::AcqRel);
            if tid != 0 {
                unsafe {
                    let _ = windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                        tid,
                        windows_sys::Win32::UI::WindowsAndMessaging::WM_QUIT,
                        0,
                        0,
                    );
                }
            }
        }
        let ids: Vec<WidgetId> = {
            let guard = lock_unpoisoned(&self.states, "widgets_shutdown_ids");
            guard.keys().cloned().collect()
        };
        for id in ids {
            let label = id.window_label();
            if let Some(win) = app.get_webview_window(&label) {
                if let Some(rect) = platform::get_window_rect(&win) {
                    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
                    let mut guard = lock_unpoisoned(&self.states, "widgets_shutdown_pos");
                    if let Some(entry) = guard.get_mut(&id) {
                        entry.x = Some(rect.x);
                        entry.y = Some(rect.y);
                        entry.width = ((f64::from(rect.w) / scale).round() as u32)
                            .clamp(MIN_WIDGET_W, MAX_WIDGET_W);
                        if !entry.collapsed {
                            entry.height = ((f64::from(rect.h) / scale).round() as u32)
                                .clamp(MIN_WIDGET_H, MAX_WIDGET_H);
                        }
                    }
                }
                let _ = win.close();
            }
        }
        let snapshot = self.list_states();
        let payload = PersistedWidgetsFile {
            version: 2,
            widgets: snapshot,
        };
        if let Ok(val) = serde_json::to_value(&payload) {
            let _ = self.storage.save_module_data(WIDGETS_STORAGE_ID, &val);
        }
    }
}

#[cfg(windows)]
static DESKTOP_GUARD_CTX: OnceLock<Mutex<Option<(AppHandle, DesktopWidgetService)>>> =
    OnceLock::new();

#[cfg(windows)]
fn set_guard_context(ctx: Option<(AppHandle, DesktopWidgetService)>) {
    let lock = DESKTOP_GUARD_CTX.get_or_init(|| Mutex::new(None));
    *lock_unpoisoned(lock, "desktop_guard_ctx") = ctx;
}

#[cfg(windows)]
unsafe extern "system" fn show_desktop_event_proc(
    _hook: windows_sys::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: windows_sys::Win32::Foundation::HWND,
    _id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZESTART,
    };

    let should_restore = if event == EVENT_SYSTEM_FOREGROUND {
        platform::is_desktop_shell_hwnd(hwnd)
    } else if event == EVENT_SYSTEM_MINIMIZESTART {
        !hwnd.is_null()
    } else {
        false
    };
    if !should_restore {
        return;
    }

    let Some(lock) = DESKTOP_GUARD_CTX.get() else {
        return;
    };
    let pair = lock_unpoisoned(lock, "desktop_guard_read").clone();
    let Some((app, svc)) = pair else {
        return;
    };

    if event == EVENT_SYSTEM_MINIMIZESTART {
        // Only act when one of our own desktop widget HWNDs is being minimized (e.g. Win+D).
        let is_own_widget = app.webview_windows().iter().any(|(label, win)| {
            label.starts_with("widget-") && win.hwnd().is_ok_and(|h| h.0 == hwnd)
        });
        if !is_own_widget {
            return;
        }
    }

    svc.restore_all_desktop_widgets(&app);
    // Re-assert once more after Windows' Show-Desktop transition settles (~120ms).
    tauri::async_runtime::spawn_blocking(move || {
        thread::sleep(Duration::from_millis(120));
        svc.restore_all_desktop_widgets(&app);
    });
}

#[cfg(windows)]
fn run_show_desktop_guard_loop(tid_slot: &AtomicU32, shutting_down: &AtomicBool) {
    use std::mem::zeroed;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, TranslateMessage, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MINIMIZESTART, MSG, WINEVENT_OUTOFCONTEXT,
    };

    let tid = unsafe { GetCurrentThreadId() };
    tid_slot.store(tid, Ordering::Release);
    if shutting_down.load(Ordering::Acquire) {
        return;
    }

    unsafe {
        let fg_hook = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            std::ptr::null_mut(),
            Some(show_desktop_event_proc),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        );
        let min_hook = SetWinEventHook(
            EVENT_SYSTEM_MINIMIZESTART,
            EVENT_SYSTEM_MINIMIZESTART,
            std::ptr::null_mut(),
            Some(show_desktop_event_proc),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        );

        let mut msg: MSG = zeroed();
        while !shutting_down.load(Ordering::Acquire)
            && GetMessageW(&raw mut msg, std::ptr::null_mut(), 0, 0) > 0
        {
            TranslateMessage(&raw const msg);
            DispatchMessageW(&raw const msg);
        }

        if !fg_hook.is_null() {
            let _ = UnhookWinEvent(fg_hook);
        }
        if !min_hook.is_null() {
            let _ = UnhookWinEvent(min_hook);
        }
    }
    tid_slot.store(0, Ordering::Release);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widget_id_serialization_and_labels_are_strict() {
        let parsed: WidgetId = serde_json::from_str("\"todos\"").expect("todos should parse");
        assert_eq!(parsed.window_label(), "widget-todos");

        let plugin: WidgetId =
            serde_json::from_str("\"plugin:pomodoro\"").expect("plugin widget should parse");
        assert_eq!(plugin.window_label(), "widget-plugin-pomodoro");
        assert_eq!(plugin.plugin_id(), Some("pomodoro"));
        assert_eq!(
            serde_json::to_string(&plugin).expect("should serialize"),
            "\"plugin:pomodoro\""
        );

        let desktop_box: WidgetId =
            serde_json::from_str("\"box:apps\"").expect("desktop box widget should parse");
        assert_eq!(desktop_box.window_label(), "widget-box-apps");
        assert_eq!(desktop_box.box_id(), Some("apps"));
        assert_eq!(
            serde_json::to_string(&desktop_box).expect("should serialize"),
            "\"box:apps\""
        );

        assert!(serde_json::from_str::<WidgetId>("\"../evil\"").is_err());
        assert!(serde_json::from_str::<WidgetId>("\"box:../evil\"").is_err());
        assert!(serde_json::from_str::<WidgetId>("\"box:Upper\"").is_err());
        assert!(serde_json::from_str::<WidgetId>("\"plugin:../evil\"").is_err());
        assert!(serde_json::from_str::<WidgetId>("\"plugin:Upper\"").is_err());
    }

    #[test]
    fn clamps_opacity_into_safe_visible_range() {
        assert!((clamp_opacity(0.01) - 0.04).abs() < f64::EPSILON);
        assert!((clamp_opacity(1.5) - 0.96).abs() < f64::EPSILON);
        assert!((clamp_opacity(f64::NAN) - 0.18).abs() < f64::EPSILON);
    }
}
