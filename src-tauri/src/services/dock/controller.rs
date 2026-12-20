use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::error::AppResult;
use crate::infra::sync::lock_unpoisoned;
use crate::models::dock::{DockConfig, DockEdge, DockStateSnapshot, DockTheme, ResizeDirection};
use crate::platform::{self, MAIN_WINDOW_LABEL};
use crate::services::dock::geometry::{
    compute_geometry, compute_resized_rect, distance_to_rect, point_in_rect, resolve_magnetic_snap,
    DockGeometry, GeometryParams, ResizeLimits, WindowRect, WorkArea,
};
use crate::services::storage::StorageService;

pub const DOCK_STATE_EVENT: &str = "dock://state-changed";
const ACTIVE_POLL_INTERVAL: Duration = Duration::from_millis(28);
const FAR_CURSOR_POLL_INTERVAL: Duration = Duration::from_millis(90);
const PINNED_IDLE_WAIT: Duration = Duration::from_secs(2);
const ENV_REFRESH_INTERVAL: Duration = Duration::from_millis(600);
const ANIMATION_FRAME: Duration = Duration::from_millis(12);
const ANIMATION_STEPS: u32 = 10;
const MAX_FILE_DROP_LOCK: Duration = Duration::from_secs(30);
const NEAR_EDGE_DISTANCE_PX: i32 = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DockVisibility {
    Expanded,
    Collapsed,
}

impl DockVisibility {
    fn from_bool(expanded: bool) -> Self {
        if expanded {
            Self::Expanded
        } else {
            Self::Collapsed
        }
    }

    fn is_expanded(self) -> bool {
        matches!(self, Self::Expanded)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DragPhase {
    Idle,
    FileDrop(Instant),
    WindowMove(Instant),
    WindowResize(Instant),
}

#[derive(Debug, Clone, Copy)]
struct ActiveDockResize {
    dir: ResizeDirection,
    edge: DockEdge,
    start_cursor: (i32, i32),
    start_rect: WindowRect,
    work: WorkArea,
    scale: f64,
    last_rect: WindowRect,
}

/// Pure `Copy` snapshot extracted once per monitor tick — zero heap allocations.
#[derive(Debug, Clone, Copy)]
struct MonitorTickState {
    geom_params: GeometryParams,
    pinned: bool,
    auto_hide_delay_ms: u64,
    hover_expand_delay_ms: u64,
    desired: DockVisibility,
    rendered: DockVisibility,
    drag_phase: DragPhase,
    state_version: u64,
    layout_version: u64,
    applied_layout_version: u64,
    startup_grace_until: Instant,
}

#[derive(Debug)]
struct DockInner {
    config: DockConfig,
    desired: DockVisibility,
    rendered: DockVisibility,
    drag_phase: DragPhase,
    native_backdrop: bool,
    has_light_bg: bool,
    has_dark_bg: bool,
    state_version: u64,
    layout_version: u64,
    applied_layout_version: u64,
    bg_revision: u64,
    startup_grace_until: Instant,
}

#[derive(Clone)]
pub struct DockController {
    inner: Arc<Mutex<DockInner>>,
    wake: Arc<Condvar>,
    /// Serializes all config clone → persist → commit operations to eliminate TOCTOU lost updates.
    config_lock: Arc<Mutex<()>>,
    active_resize: Arc<Mutex<Option<ActiveDockResize>>>,
    storage: StorageService,
    started: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
    worker_handle: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl DockController {
    pub fn new(config: DockConfig, storage: StorageService) -> Self {
        let has_light_bg = config
            .light_bg_path
            .as_deref()
            .is_some_and(|p| storage.theme_background_exists(p));
        let has_dark_bg = config
            .dark_bg_path
            .as_deref()
            .is_some_and(|p| storage.theme_background_exists(p));

        let inner = DockInner {
            config,
            desired: DockVisibility::Expanded,
            rendered: DockVisibility::Expanded,
            drag_phase: DragPhase::Idle,
            native_backdrop: false,
            has_light_bg,
            has_dark_bg,
            state_version: 1,
            layout_version: 1,
            applied_layout_version: 0,
            bg_revision: 1,
            startup_grace_until: Instant::now() + Duration::from_secs(3),
        };
        Self {
            inner: Arc::new(Mutex::new(inner)),
            wake: Arc::new(Condvar::new()),
            config_lock: Arc::new(Mutex::new(())),
            active_resize: Arc::new(Mutex::new(None)),
            storage,
            started: Arc::new(AtomicBool::new(false)),
            shutdown: Arc::new(AtomicBool::new(false)),
            worker_handle: Arc::new(Mutex::new(None)),
        }
    }

    pub fn snapshot(&self) -> DockStateSnapshot {
        let guard = lock_unpoisoned(&self.inner, "dock_inner");
        Self::snapshot_from_inner(&guard)
    }

    fn update_config<F, G>(
        &self,
        app: &AppHandle,
        mutate_cfg: F,
        commit_inner: G,
    ) -> AppResult<DockStateSnapshot>
    where
        F: FnOnce(&mut DockConfig),
        G: FnOnce(&mut DockInner),
    {
        let _cfg_guard = lock_unpoisoned(&self.config_lock, "dock_config_mutation");
        let mut candidate = {
            let guard = lock_unpoisoned(&self.inner, "dock_inner");
            guard.config.clone()
        };
        mutate_cfg(&mut candidate);
        self.storage.save_dock_config(&candidate)?;

        let snapshot = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            guard.config = candidate;
            commit_inner(&mut guard);
            guard.state_version += 1;
            let snap = Self::snapshot_from_inner(&guard);
            self.wake.notify_one();
            snap
        };
        Self::emit_state(app, &snapshot);
        Ok(snapshot)
    }

    pub fn set_expanded(&self, app: &AppHandle, expanded: bool) -> DockStateSnapshot {
        let (changed, snapshot) = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            if !expanded && guard.config.pinned {
                return Self::snapshot_from_inner(&guard);
            }
            let next = DockVisibility::from_bool(expanded);
            let changed = guard.desired != next;
            guard.desired = next;
            if changed {
                guard.state_version += 1;
                self.wake.notify_one();
            }
            (changed, Self::snapshot_from_inner(&guard))
        };
        if !expanded {
            Self::set_focusable(app, false);
        }
        if changed {
            Self::emit_state(app, &snapshot);
        }
        snapshot
    }

    pub fn set_focusable(app: &AppHandle, focusable: bool) {
        platform::set_window_focusable_on_main_thread(app, focusable);
    }

    pub fn toggle_expanded(&self, app: &AppHandle) {
        let _cfg_guard = lock_unpoisoned(&self.config_lock, "dock_toggle_expanded");
        let (needs_unpin, next_expanded) = {
            let guard = lock_unpoisoned(&self.inner, "dock_inner");
            let currently_expanded = guard.desired.is_expanded();
            (
                currently_expanded && guard.config.pinned,
                !currently_expanded,
            )
        };

        if needs_unpin {
            let mut candidate = {
                let guard = lock_unpoisoned(&self.inner, "dock_inner");
                guard.config.clone()
            };
            candidate.pinned = false;
            if let Err(err) = self.storage.save_dock_config(&candidate) {
                tracing::warn!(error = %err, "Failed to persist unpin during toggle_expanded");
            }
        }

        let snapshot = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            if needs_unpin {
                guard.config.pinned = false;
            }
            guard.desired = DockVisibility::from_bool(next_expanded);
            guard.state_version += 1;
            self.wake.notify_one();
            Self::snapshot_from_inner(&guard)
        };
        if !next_expanded {
            Self::set_focusable(app, false);
        }
        Self::emit_state(app, &snapshot);
    }

    pub fn toggle_pinned(&self, app: &AppHandle) -> AppResult<DockStateSnapshot> {
        self.update_config(
            app,
            |cfg| cfg.pinned = !cfg.pinned,
            |inner| {
                if inner.config.pinned {
                    inner.desired = DockVisibility::Expanded;
                }
            },
        )
    }

    pub fn set_pinned(&self, app: &AppHandle, pinned: bool) -> AppResult<DockStateSnapshot> {
        self.update_config(
            app,
            |cfg| cfg.pinned = pinned,
            |inner| {
                if pinned {
                    inner.desired = DockVisibility::Expanded;
                }
            },
        )
    }

    pub fn set_edge(&self, app: &AppHandle, edge: DockEdge) -> AppResult<DockStateSnapshot> {
        self.update_config(
            app,
            |cfg| {
                cfg.edge = edge;
                cfg.anchor_ratio = 0.5;
            },
            |inner| {
                inner.desired = DockVisibility::Expanded;
                inner.layout_version += 1;
                inner.startup_grace_until = Instant::now() + Duration::from_secs(2);
            },
        )
    }

    pub fn set_theme(&self, app: &AppHandle, theme: DockTheme) -> AppResult<DockStateSnapshot> {
        let snapshot = self.update_config(app, |cfg| cfg.theme = theme, |_| {})?;
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            platform::apply_window_theme(&window, theme);
        }
        crate::services::desktop_widgets::DesktopWidgetService::sync_theme_to_open_widgets(
            app, theme,
        );
        Ok(snapshot)
    }

    pub fn set_palette(&self, app: &AppHandle, id: String) -> AppResult<DockStateSnapshot> {
        if !matches!(id.as_str(), "wine" | "blue") {
            let plugin_id = id.strip_prefix("plugin:").unwrap_or_default();
            crate::services::plugin_store::validate_plugin_id(plugin_id)?;
        }
        self.update_config(app, |cfg| cfg.palette_id = id, |_| {})
    }

    pub fn set_enabled_modules(
        &self,
        app: &AppHandle,
        enabled_modules: Vec<String>,
    ) -> AppResult<DockStateSnapshot> {
        self.update_config(app, |cfg| cfg.enabled_modules = enabled_modules, |_| {})
    }

    pub fn save_background_image(
        &self,
        app: &AppHandle,
        theme: DockTheme,
        extension: &str,
        base64_data: &str,
    ) -> AppResult<DockStateSnapshot> {
        let saved_path = self
            .storage
            .save_theme_background(theme, extension, base64_data)?;

        let path_for_cfg = saved_path.clone();
        let snapshot = self.update_config(
            app,
            |cfg| match theme {
                DockTheme::Light => cfg.light_bg_path = Some(path_for_cfg),
                DockTheme::Dark => cfg.dark_bg_path = Some(path_for_cfg),
            },
            |inner| {
                match theme {
                    DockTheme::Light => inner.has_light_bg = true,
                    DockTheme::Dark => inner.has_dark_bg = true,
                }
                inner.bg_revision += 1;
            },
        )?;

        self.storage
            .cleanup_stale_theme_backgrounds(theme, &saved_path);
        Ok(snapshot)
    }

    pub fn clear_background_image(
        &self,
        app: &AppHandle,
        theme: DockTheme,
    ) -> AppResult<DockStateSnapshot> {
        let mut old_path = None;
        let snapshot = self.update_config(
            app,
            |cfg| {
                old_path = match theme {
                    DockTheme::Light => cfg.light_bg_path.take(),
                    DockTheme::Dark => cfg.dark_bg_path.take(),
                };
            },
            |inner| {
                match theme {
                    DockTheme::Light => inner.has_light_bg = false,
                    DockTheme::Dark => inner.has_dark_bg = false,
                }
                inner.bg_revision += 1;
            },
        )?;
        if let Some(path) = old_path {
            self.storage.delete_theme_background(&path);
        }
        Ok(snapshot)
    }

    pub fn set_bg_opacity(&self, app: &AppHandle, opacity: f64) -> AppResult<DockStateSnapshot> {
        let clamped = if opacity.is_finite() {
            opacity.clamp(0.1, 0.85)
        } else {
            0.42
        };
        self.update_config(app, |cfg| cfg.bg_opacity = clamped, |_| {})
    }

    pub fn read_background_data_url(&self, theme: DockTheme) -> AppResult<Option<String>> {
        let path = {
            let guard = lock_unpoisoned(&self.inner, "dock_inner");
            match theme {
                DockTheme::Light => guard.config.light_bg_path.clone(),
                DockTheme::Dark => guard.config.dark_bg_path.clone(),
            }
        };
        let Some(p) = path else {
            return Ok(None);
        };
        let loaded = self.storage.read_theme_background_data_url(&p)?;
        if loaded.is_none() {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            match theme {
                DockTheme::Light => guard.has_light_bg = false,
                DockTheme::Dark => guard.has_dark_bg = false,
            }
        }
        Ok(loaded)
    }

    pub fn set_drag_active(&self, app: &AppHandle, active: bool) {
        let maybe_snapshot = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            if matches!(guard.drag_phase, DragPhase::WindowMove(_)) {
                return;
            }
            guard.drag_phase = if active {
                DragPhase::FileDrop(Instant::now())
            } else {
                DragPhase::Idle
            };
            self.wake.notify_one();
            if active && !guard.desired.is_expanded() {
                guard.desired = DockVisibility::Expanded;
                guard.state_version += 1;
                Some(Self::snapshot_from_inner(&guard))
            } else {
                None
            }
        };
        if let Some(snapshot) = maybe_snapshot {
            Self::emit_state(app, &snapshot);
        }
    }

    pub fn begin_window_drag(&self, app: &AppHandle) {
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };
        if let Err(err) = window.start_dragging() {
            tracing::warn!(error = %err, "start_dragging failed; keeping dock in Idle phase");
            return;
        }
        let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
        guard.drag_phase = DragPhase::WindowMove(Instant::now());
        self.wake.notify_one();
    }

    pub fn begin_resize(&self, app: &AppHandle, dir: ResizeDirection) {
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };
        let (Some(start_cursor), Some(start_rect)) = (
            platform::get_cursor_pos(),
            platform::get_window_rect(&window),
        ) else {
            return;
        };
        let work = platform::get_work_area_for_window(&window);
        let scale = window.scale_factor().unwrap_or(1.0);
        let edge = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_resize_begin");
            if !guard.desired.is_expanded() {
                return;
            }
            guard.drag_phase = DragPhase::WindowResize(Instant::now());
            self.wake.notify_one();
            guard.config.edge
        };
        *lock_unpoisoned(&self.active_resize, "dock_active_resize_set") = Some(ActiveDockResize {
            dir,
            edge,
            start_cursor,
            start_rect,
            work,
            scale,
            last_rect: start_rect,
        });
    }

    pub fn update_resize(&self, app: &AppHandle) {
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };
        let Some((cx, cy)) = platform::get_cursor_pos() else {
            return;
        };
        let next_rect = {
            let mut guard = lock_unpoisoned(&self.active_resize, "dock_active_resize_upd");
            let Some(session) = guard.as_mut() else {
                return;
            };
            let s = session.scale.max(0.5);
            let limits = match session.edge {
                DockEdge::Top => ResizeLimits {
                    min_w: (380.0 * s).round() as i32,
                    max_w: (1400.0 * s).round() as i32,
                    min_h: (220.0 * s).round() as i32,
                    max_h: (860.0 * s).round() as i32,
                },
                DockEdge::Left | DockEdge::Right => ResizeLimits {
                    min_w: (260.0 * s).round() as i32,
                    max_w: (720.0 * s).round() as i32,
                    min_h: (360.0 * s).round() as i32,
                    max_h: (1400.0 * s).round() as i32,
                },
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
        platform::set_window_bounds(&window, next_rect);
    }

    pub fn end_resize(&self, app: &AppHandle) {
        let session = lock_unpoisoned(&self.active_resize, "dock_active_resize_take").take();
        let Some(session) = session else {
            let mut guard = lock_unpoisoned(&self.inner, "dock_resize_clear");
            if matches!(guard.drag_phase, DragPhase::WindowResize(_)) {
                guard.drag_phase = DragPhase::Idle;
                self.wake.notify_one();
            }
            return;
        };

        let final_rect = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .and_then(|w| platform::get_window_rect(&w))
            .unwrap_or(session.last_rect);
        let safe_scale = session.scale.max(0.5);
        let logical_w = (f64::from(final_rect.w) / safe_scale).round() as u32;
        let logical_h = (f64::from(final_rect.h) / safe_scale).round() as u32;
        let work_w = f64::from((session.work.right - session.work.left).max(1));
        let work_h = f64::from((session.work.bottom - session.work.top).max(1));

        let _ = self.update_config(
            app,
            |cfg| match session.edge {
                DockEdge::Top => {
                    cfg.top_width_logical = logical_w.clamp(380, 1400);
                    cfg.top_height_logical = logical_h.clamp(220, 860);
                    let center_x = final_rect.x + final_rect.w / 2;
                    cfg.anchor_ratio =
                        (f64::from(center_x - session.work.left) / work_w).clamp(0.08, 0.92);
                }
                DockEdge::Left | DockEdge::Right => {
                    cfg.width_logical = logical_w.clamp(260, 720);
                    cfg.side_height_logical = Some(logical_h.clamp(360, 1400));
                    let center_y = final_rect.y + final_rect.h / 2;
                    cfg.anchor_ratio =
                        (f64::from(center_y - session.work.top) / work_h).clamp(0.06, 0.94);
                }
            },
            |inner| {
                inner.drag_phase = DragPhase::Idle;
                inner.layout_version += 1;
            },
        );
    }

    pub fn start(&self, app: AppHandle) {
        if self.started.swap(true, Ordering::AcqRel) {
            return;
        }
        let (initial_theme, initial_params) = {
            let guard = lock_unpoisoned(&self.inner, "dock_inner");
            (guard.config.theme, GeometryParams::from(&guard.config))
        };

        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            platform::apply_tool_window_style(&window);
            let native_backdrop = platform::apply_window_appearance(&window, initial_theme);

            let scale = window.scale_factor().unwrap_or(1.0);
            let work = platform::get_work_area_for_window(&window);
            let geom = compute_geometry(initial_params, work, scale);
            platform::set_window_bounds(&window, geom.expanded);
            if let Err(err) = window.show() {
                tracing::warn!(error = %err, "Failed to show main window after docking");
            }
            let win_after = window.clone();
            let _ = app.run_on_main_thread(move || {
                platform::apply_tool_window_style(&win_after);
            });

            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            guard.native_backdrop = native_backdrop;
            guard.applied_layout_version = guard.layout_version;
        }

        let controller = self.clone();
        match thread::Builder::new()
            .name("deskdock-monitor".to_string())
            .spawn(move || controller.run_monitor_loop(&app))
        {
            Ok(handle) => {
                *lock_unpoisoned(&self.worker_handle, "dock_worker_handle") = Some(handle);
            }
            Err(err) => {
                self.started.store(false, Ordering::Release);
                tracing::error!(error = %err, "Failed to spawn dock monitor thread");
            }
        }
    }

    pub fn shutdown(&self) {
        self.shutdown.store(true, Ordering::Release);
        {
            let _guard = lock_unpoisoned(&self.inner, "dock_shutdown_wake");
            self.wake.notify_all();
        }
        let handle = lock_unpoisoned(&self.worker_handle, "dock_worker_shutdown").take();
        if let Some(h) = handle {
            let _ = h.join();
        }
    }

    fn read_monitor_tick_state(&self) -> MonitorTickState {
        let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
        if let DragPhase::FileDrop(since) = guard.drag_phase {
            if since.elapsed() >= MAX_FILE_DROP_LOCK && !platform::is_primary_mouse_down() {
                tracing::warn!("Expired stale FileDrop drag lock after 30s");
                guard.drag_phase = DragPhase::Idle;
            }
        }
        MonitorTickState {
            geom_params: GeometryParams::from(&guard.config),
            pinned: guard.config.pinned,
            auto_hide_delay_ms: guard.config.auto_hide_delay_ms,
            hover_expand_delay_ms: guard.config.hover_expand_delay_ms,
            desired: guard.desired,
            rendered: guard.rendered,
            drag_phase: guard.drag_phase,
            state_version: guard.state_version,
            layout_version: guard.layout_version,
            applied_layout_version: guard.applied_layout_version,
            startup_grace_until: guard.startup_grace_until,
        }
    }

    fn wait_interruptible(&self, duration: Duration, observed_version: u64) {
        let guard = lock_unpoisoned(&self.inner, "dock_wait");
        if self.shutdown.load(Ordering::Acquire) || guard.state_version != observed_version {
            return;
        }
        let _ = self.wake.wait_timeout(guard, duration);
    }

    fn resolve_cached_env(
        window: &WebviewWindow,
        force: bool,
        cached_env: &mut Option<(WorkArea, f64, Instant)>,
    ) -> (WorkArea, f64) {
        let expired = cached_env
            .as_ref()
            .map_or(true, |(_, _, ts)| ts.elapsed() >= ENV_REFRESH_INTERVAL);
        if force || expired {
            let work = platform::get_work_area_for_window(window);
            let scale = window.scale_factor().unwrap_or(1.0);
            *cached_env = Some((work, scale, Instant::now()));
            (work, scale)
        } else {
            let (work, scale, _) =
                cached_env.unwrap_or((WorkArea::fallback(), 1.0, Instant::now()));
            (work, scale)
        }
    }

    fn sync_window_geometry(
        &self,
        window: &WebviewWindow,
        tick: MonitorTickState,
        geom: super::geometry::DockGeometry,
        current_rect: &mut Option<WindowRect>,
    ) -> bool {
        let expected_target = if tick.desired.is_expanded() {
            geom.expanded
        } else {
            geom.collapsed
        };

        if tick.layout_version != tick.applied_layout_version || current_rect.is_none() {
            platform::set_window_bounds(window, expected_target);
            *current_rect = Some(expected_target);
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            guard.rendered = tick.desired;
            if guard.layout_version == tick.layout_version {
                guard.applied_layout_version = tick.layout_version;
            }
            return true;
        }

        if tick.desired != tick.rendered {
            let from = current_rect.unwrap_or(if tick.rendered.is_expanded() {
                geom.expanded
            } else {
                geom.collapsed
            });
            let completed = self.animate_rect_interruptible(
                window,
                from,
                expected_target,
                tick.desired,
                tick.layout_version,
            );
            if completed {
                *current_rect = Some(expected_target);
                let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
                if guard.desired == tick.desired && guard.layout_version == tick.layout_version {
                    guard.rendered = tick.desired;
                }
            } else {
                *current_rect = platform::get_window_rect(window);
            }
            return true;
        }

        if *current_rect != Some(expected_target) {
            platform::set_window_bounds(window, expected_target);
            *current_rect = Some(expected_target);
            return true;
        }

        false
    }

    fn run_monitor_loop(&self, app: &AppHandle) {
        let mut cached_window: Option<WebviewWindow> = None;
        let mut current_rect: Option<WindowRect> = None;
        let mut cached_env: Option<(WorkArea, f64, Instant)> = None;
        let mut hover_since: Option<Instant> = None;
        let mut leave_since: Option<Instant> = None;
        let mut last_state_version: u64 = 0;

        while !self.shutdown.load(Ordering::Acquire) {
            if cached_window.is_none() {
                cached_window = app.get_webview_window(MAIN_WINDOW_LABEL);
                if cached_window.is_none() {
                    thread::sleep(Duration::from_millis(100));
                    continue;
                }
            }
            let Some(window) = cached_window.as_ref() else {
                continue;
            };
            if window.hwnd().is_err() {
                break;
            }

            let tick = self.read_monitor_tick_state();
            if tick.state_version != last_state_version {
                last_state_version = tick.state_version;
                hover_since = None;
                leave_since = None;
            }

            if let DragPhase::WindowMove(started_at) = tick.drag_phase {
                if started_at.elapsed() >= Duration::from_millis(45)
                    && !platform::is_primary_mouse_down()
                {
                    let scale = window.scale_factor().unwrap_or(1.0);
                    current_rect = Some(self.finish_window_drag(
                        app,
                        window,
                        current_rect,
                        scale,
                        tick.desired,
                    ));
                    cached_env = None;
                } else {
                    thread::sleep(Duration::from_millis(20));
                }
                continue;
            }

            if let DragPhase::WindowResize(started_at) = tick.drag_phase {
                if started_at.elapsed() >= Duration::from_millis(120)
                    && !platform::is_primary_mouse_down()
                {
                    self.end_resize(app);
                    current_rect = platform::get_window_rect(window);
                    cached_env = None;
                } else {
                    thread::sleep(Duration::from_millis(20));
                }
                continue;
            }

            let force_env = tick.layout_version != tick.applied_layout_version;
            let (work, scale) = Self::resolve_cached_env(window, force_env, &mut cached_env);
            let geom = compute_geometry(tick.geom_params, work, scale);

            if self.sync_window_geometry(window, tick, geom, &mut current_rect) {
                continue;
            }

            // Pinned & expanded & idle: zero cursor polling, park on Condvar (instant wake on any event).
            if tick.pinned && tick.rendered.is_expanded() && tick.drag_phase == DragPhase::Idle {
                self.wait_interruptible(PINNED_IDLE_WAIT, tick.state_version);
                continue;
            }

            let wait_dur = self.evaluate_hover_and_wait(
                app,
                window,
                tick,
                geom,
                &mut hover_since,
                &mut leave_since,
            );
            if let Some(dur) = wait_dur {
                self.wait_interruptible(dur, tick.state_version);
            }
        }
    }

    fn evaluate_hover_and_wait(
        &self,
        app: &AppHandle,
        window: &WebviewWindow,
        tick: MonitorTickState,
        geom: DockGeometry,
        hover_since: &mut Option<Instant>,
        leave_since: &mut Option<Instant>,
    ) -> Option<Duration> {
        let Some((cx, cy)) = platform::get_cursor_pos() else {
            return Some(FAR_CURSOR_POLL_INTERVAL);
        };

        if !tick.rendered.is_expanded() {
            let hit_pill = point_in_rect(cx, cy, geom.collapsed, geom.hover_padding);
            if hit_pill {
                let since = *hover_since.get_or_insert_with(Instant::now);
                if since.elapsed() >= Duration::from_millis(tick.hover_expand_delay_ms) {
                    *hover_since = None;
                    let _ = self.set_expanded(app, true);
                    return None;
                }
                return Some(ACTIVE_POLL_INTERVAL);
            }
            *hover_since = None;
            let dist = distance_to_rect(cx, cy, geom.collapsed);
            return Some(if dist <= NEAR_EDGE_DISTANCE_PX {
                ACTIVE_POLL_INTERVAL
            } else {
                FAR_CURSOR_POLL_INTERVAL
            });
        }

        if !tick.pinned
            && tick.drag_phase == DragPhase::Idle
            && Instant::now() >= tick.startup_grace_until
        {
            let inside_panel = point_in_rect(cx, cy, geom.expanded, geom.leave_buffer)
                || platform::has_active_owned_popup(window);
            if inside_panel {
                *leave_since = None;
                return Some(FAR_CURSOR_POLL_INTERVAL);
            }
            let since = *leave_since.get_or_insert_with(Instant::now);
            if since.elapsed() >= Duration::from_millis(tick.auto_hide_delay_ms) {
                *leave_since = None;
                let _ = self.set_expanded(app, false);
                return None;
            }
            return Some(ACTIVE_POLL_INTERVAL);
        }

        Some(FAR_CURSOR_POLL_INTERVAL)
    }

    fn finish_window_drag(
        &self,
        app: &AppHandle,
        window: &WebviewWindow,
        current_rect: Option<WindowRect>,
        scale: f64,
        desired: DockVisibility,
    ) -> WindowRect {
        let drop_rect = platform::get_window_rect(window).or(current_rect);
        let cursor = platform::get_cursor_pos();
        let work = platform::get_work_area_for_window(window);
        let (new_edge, new_ratio) = resolve_magnetic_snap(drop_rect, cursor, work);

        let (next_params, observed_layout_version) = {
            let _cfg_guard = lock_unpoisoned(&self.config_lock, "dock_finish_drag_save");
            let (mut cfg, lv) = {
                let guard = lock_unpoisoned(&self.inner, "dock_inner");
                (guard.config.clone(), guard.layout_version)
            };
            cfg.edge = new_edge;
            cfg.anchor_ratio = new_ratio;
            if let Err(err) = self.storage.save_dock_config(&cfg) {
                tracing::warn!(error = %err, "Failed to persist snapped dock edge");
            }
            (GeometryParams::from(&cfg), lv)
        };

        let next_geom = compute_geometry(next_params, work, scale);
        let target = if desired.is_expanded() {
            next_geom.expanded
        } else {
            next_geom.collapsed
        };
        if let Some(from) = drop_rect {
            animate_rect_unconditional(window, from, target);
        } else {
            platform::set_window_bounds(window, target);
        }

        let snapshot = {
            let mut guard = lock_unpoisoned(&self.inner, "dock_inner");
            guard.config.edge = new_edge;
            guard.config.anchor_ratio = new_ratio;
            guard.rendered = desired;
            guard.drag_phase = DragPhase::Idle;
            guard.startup_grace_until = Instant::now() + Duration::from_millis(900);
            if guard.layout_version == observed_layout_version {
                guard.applied_layout_version = observed_layout_version;
            }
            guard.state_version += 1;
            Self::snapshot_from_inner(&guard)
        };
        Self::emit_state(app, &snapshot);
        target
    }

    fn animate_rect_interruptible(
        &self,
        window: &WebviewWindow,
        from: WindowRect,
        to: WindowRect,
        expected_desired: DockVisibility,
        expected_layout_version: u64,
    ) -> bool {
        if from == to {
            platform::set_window_bounds(window, to);
            return true;
        }

        for step in 1..=ANIMATION_STEPS {
            if self.shutdown.load(Ordering::Acquire) {
                return false;
            }
            if step > 1 {
                let guard = lock_unpoisoned(&self.inner, "dock_anim_check");
                if guard.desired != expected_desired
                    || guard.layout_version != expected_layout_version
                    || matches!(guard.drag_phase, DragPhase::WindowMove(_))
                {
                    return false;
                }
            }
            let progress = f64::from(step) / f64::from(ANIMATION_STEPS);
            let eased = 1.0 - (1.0 - progress).powi(3);
            let lerp = |a: i32, b: i32| a + (f64::from(b - a) * eased).round() as i32;

            platform::set_window_bounds(
                window,
                WindowRect {
                    x: lerp(from.x, to.x),
                    y: lerp(from.y, to.y),
                    w: lerp(from.w, to.w).max(6),
                    h: lerp(from.h, to.h).max(6),
                },
            );
            if step < ANIMATION_STEPS {
                thread::sleep(ANIMATION_FRAME);
            }
        }
        true
    }

    fn snapshot_from_inner(inner: &DockInner) -> DockStateSnapshot {
        DockStateSnapshot {
            state_version: inner.state_version,
            expanded: inner.desired.is_expanded(),
            pinned: inner.config.pinned,
            edge: inner.config.edge,
            theme: inner.config.theme,
            palette_id: inner.config.palette_id.clone(),
            native_backdrop: inner.native_backdrop,
            has_light_bg: inner.has_light_bg,
            has_dark_bg: inner.has_dark_bg,
            bg_opacity: inner.config.bg_opacity,
            bg_revision: inner.bg_revision,
            enabled_modules: inner.config.enabled_modules.clone(),
        }
    }

    fn emit_state(app: &AppHandle, snapshot: &DockStateSnapshot) {
        if let Err(err) = app.emit(DOCK_STATE_EVENT, snapshot) {
            tracing::warn!(
                error = %err,
                state_version = snapshot.state_version,
                "Failed to emit dock state event"
            );
        }
    }
}

fn animate_rect_unconditional(window: &WebviewWindow, from: WindowRect, to: WindowRect) {
    if from == to {
        platform::set_window_bounds(window, to);
        return;
    }
    for step in 1..=ANIMATION_STEPS {
        let progress = f64::from(step) / f64::from(ANIMATION_STEPS);
        let eased = 1.0 - (1.0 - progress).powi(3);
        let lerp = |a: i32, b: i32| a + (f64::from(b - a) * eased).round() as i32;

        platform::set_window_bounds(
            window,
            WindowRect {
                x: lerp(from.x, to.x),
                y: lerp(from.y, to.y),
                w: lerp(from.w, to.w).max(6),
                h: lerp(from.h, to.h).max(6),
            },
        );
        if step < ANIMATION_STEPS {
            thread::sleep(ANIMATION_FRAME);
        }
    }
}
