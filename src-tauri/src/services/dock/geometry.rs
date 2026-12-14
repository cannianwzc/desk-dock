use crate::models::dock::{DockConfig, DockEdge, ResizeDirection};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkArea {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl WorkArea {
    pub const fn fallback() -> Self {
        Self {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Clone, Copy)]
pub struct DockGeometry {
    pub expanded: WindowRect,
    pub collapsed: WindowRect,
    pub hover_padding: i32,
    pub leave_buffer: i32,
}

/// Pure `Copy` scalar subset of `DockConfig` used by `compute_geometry` — zero heap allocations.
#[derive(Debug, Clone, Copy)]
pub struct GeometryParams {
    pub edge: DockEdge,
    pub anchor_ratio: f64,
    pub width_logical: u32,
    pub side_height_logical: Option<u32>,
    pub top_width_logical: u32,
    pub top_height_logical: u32,
    pub pill_thickness_logical: u32,
    pub pill_length_logical: u32,
}

impl From<&DockConfig> for GeometryParams {
    fn from(cfg: &DockConfig) -> Self {
        Self {
            edge: cfg.edge,
            anchor_ratio: cfg.anchor_ratio,
            width_logical: cfg.width_logical,
            side_height_logical: cfg.side_height_logical,
            top_width_logical: cfg.top_width_logical,
            top_height_logical: cfg.top_height_logical,
            pill_thickness_logical: cfg.pill_thickness_logical,
            pill_length_logical: cfg.pill_length_logical,
        }
    }
}

pub fn point_in_rect(x: i32, y: i32, rect: WindowRect, pad: i32) -> bool {
    x >= rect.x - pad
        && x <= rect.x + rect.w + pad
        && y >= rect.y - pad
        && y <= rect.y + rect.h + pad
}

/// Chebyshev distance from `(x, y)` to `rect` (0 if inside). Used for adaptive monitor polling.
pub fn distance_to_rect(x: i32, y: i32, rect: WindowRect) -> i32 {
    let dx = if x < rect.x {
        rect.x - x
    } else if x > rect.x + rect.w {
        x - (rect.x + rect.w)
    } else {
        0
    };
    let dy = if y < rect.y {
        rect.y - y
    } else if y > rect.y + rect.h {
        y - (rect.y + rect.h)
    } else {
        0
    };
    dx.max(dy)
}

/// Snaps symmetrically to the nearest of the three edges (Left, Right, Top) based on the
/// window's actual outer borders rather than biased center offsets.
pub fn resolve_magnetic_snap(
    drop_rect: Option<WindowRect>,
    cursor: Option<(i32, i32)>,
    work: WorkArea,
) -> (DockEdge, f64) {
    let work_w = f64::from((work.right - work.left).max(1));
    let work_h = f64::from((work.bottom - work.top).max(1));

    let (dist_left, dist_right, dist_top, center_x, center_y) = if let Some(r) = drop_rect {
        (
            (r.x - work.left).abs(),
            (work.right - (r.x + r.w)).abs(),
            (r.y - work.top).abs(),
            r.x + r.w / 2,
            r.y + r.h / 2,
        )
    } else if let Some((px, py)) = cursor {
        (
            (px - work.left).abs(),
            (work.right - px).abs(),
            (py - work.top).abs(),
            px,
            py,
        )
    } else {
        return (DockEdge::Right, 0.5);
    };

    let edge = if dist_top <= dist_left && dist_top <= dist_right {
        DockEdge::Top
    } else if dist_left <= dist_right {
        DockEdge::Left
    } else {
        DockEdge::Right
    };

    let ratio = match edge {
        DockEdge::Top => (f64::from(center_x - work.left) / work_w).clamp(0.08, 0.92),
        DockEdge::Left | DockEdge::Right => {
            (f64::from(center_y - work.top) / work_h).clamp(0.06, 0.94)
        }
    };

    (edge, ratio)
}

fn clamp_in_bounds(val: i32, min_val: i32, max_val: i32) -> i32 {
    let safe_max = max_val.max(min_val);
    val.clamp(min_val, safe_max)
}

fn compute_side_rects(
    params: GeometryParams,
    work: WorkArea,
    scale: f64,
    ratio: f64,
    edge_pad: i32,
    pill_thick: i32,
    pill_len: i32,
) -> (WindowRect, WindowRect) {
    let avail_w = (work.right - work.left).max(1);
    let avail_h = (work.bottom - work.top).max(1);
    let max_inner_w = (avail_w - 2 * edge_pad).max(1);
    let max_inner_h = (avail_h - 2 * edge_pad).max(1);

    let w = ((f64::from(params.width_logical) * scale).round() as i32).clamp(1, max_inner_w);
    let h = if let Some(custom_h) = params.side_height_logical {
        let min_custom = ((360.0 * scale).round() as i32).min(max_inner_h).max(1);
        ((f64::from(custom_h) * scale).round() as i32).clamp(min_custom, max_inner_h)
    } else {
        let min_h = ((460.0 * scale).round() as i32).min(max_inner_h);
        let max_h = ((720.0 * scale).round() as i32).min(max_inner_h).max(min_h);
        let preferred_h = avail_h - (36.0 * scale).round() as i32;
        clamp_in_bounds(preferred_h, min_h, max_h).clamp(1, max_inner_h)
    };

    let col_h = pill_len.min(max_inner_h).max(1);
    let center_y = work.top + (f64::from(avail_h) * ratio).round() as i32;

    let min_y = work.top + edge_pad;
    let exp_y = clamp_in_bounds(center_y - h / 2, min_y, work.bottom - h - edge_pad);
    let col_y = clamp_in_bounds(center_y - col_h / 2, min_y, work.bottom - col_h - edge_pad);

    let (exp_x, col_x) = if params.edge == DockEdge::Right {
        (
            (work.right - w).max(work.left),
            (work.right - pill_thick).max(work.left),
        )
    } else {
        (work.left, work.left)
    };

    (
        WindowRect {
            x: exp_x,
            y: exp_y,
            w,
            h,
        },
        WindowRect {
            x: col_x,
            y: col_y,
            w: pill_thick,
            h: col_h,
        },
    )
}

fn compute_top_rects(
    params: GeometryParams,
    work: WorkArea,
    scale: f64,
    ratio: f64,
    edge_pad: i32,
    pill_thick: i32,
    pill_len: i32,
) -> (WindowRect, WindowRect) {
    let avail_w = (work.right - work.left).max(1);
    let avail_h = (work.bottom - work.top).max(1);
    let max_inner_w = (avail_w - 2 * edge_pad).max(1);
    let max_inner_h = (avail_h - 2 * edge_pad).max(1);

    let max_w = (avail_w - (36.0 * scale).round() as i32)
        .max(320.min(max_inner_w))
        .min(max_inner_w)
        .max(1);
    let w = ((f64::from(params.top_width_logical) * scale).round() as i32).clamp(1, max_w);
    let max_top_h = (avail_h - (60.0 * scale).round() as i32)
        .max(240.min(max_inner_h))
        .min(max_inner_h)
        .max(1);
    let h = ((f64::from(params.top_height_logical) * scale).round() as i32).clamp(1, max_top_h);

    let col_w = pill_len.min(max_inner_w).max(1);
    let center_x = work.left + (f64::from(avail_w) * ratio).round() as i32;

    let min_x = work.left + edge_pad;
    let exp_x = clamp_in_bounds(center_x - w / 2, min_x, work.right - w - edge_pad);
    let col_x = clamp_in_bounds(center_x - col_w / 2, min_x, work.right - col_w - edge_pad);

    (
        WindowRect {
            x: exp_x,
            y: work.top,
            w,
            h,
        },
        WindowRect {
            x: col_x,
            y: work.top,
            w: col_w,
            h: pill_thick,
        },
    )
}

pub fn compute_geometry(params: GeometryParams, work: WorkArea, scale: f64) -> DockGeometry {
    let safe_scale = if scale.is_finite() && scale > 0.25 {
        scale
    } else {
        1.0
    };
    let avail_w = (work.right - work.left).max(1);
    let avail_h = (work.bottom - work.top).max(1);
    let ratio = if params.anchor_ratio.is_finite() {
        params.anchor_ratio.clamp(0.06, 0.94)
    } else {
        0.5
    };

    let edge_pad = ((8.0 * safe_scale).round() as i32)
        .min(avail_w / 4)
        .min(avail_h / 4)
        .max(0);
    let pill_thick = ((f64::from(params.pill_thickness_logical) * safe_scale).round() as i32)
        .max(8)
        .min(avail_w)
        .min(avail_h);
    let pill_len = ((f64::from(params.pill_length_logical) * safe_scale).round() as i32).max(48);

    let (expanded, collapsed) = match params.edge {
        DockEdge::Right | DockEdge::Left => compute_side_rects(
            params, work, safe_scale, ratio, edge_pad, pill_thick, pill_len,
        ),
        DockEdge::Top => compute_top_rects(
            params, work, safe_scale, ratio, edge_pad, pill_thick, pill_len,
        ),
    };

    DockGeometry {
        expanded,
        collapsed,
        hover_padding: (6.0 * safe_scale).round() as i32,
        leave_buffer: (22.0 * safe_scale).round() as i32,
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ResizeLimits {
    pub min_w: i32,
    pub max_w: i32,
    pub min_h: i32,
    pub max_h: i32,
}

/// Computes a new clamped physical `WindowRect` when dragging a border/corner by `(dx, dy)`
/// from `start_rect`, keeping the opposite edge anchored and staying inside `work`.
pub fn compute_resized_rect(
    start: WindowRect,
    dir: ResizeDirection,
    dx: i32,
    dy: i32,
    limits: ResizeLimits,
    work: WorkArea,
) -> WindowRect {
    let mut left = start.x;
    let mut top = start.y;
    let mut right = start.x + start.w;
    let mut bottom = start.y + start.h;

    let work_w = (work.right - work.left).max(1);
    let work_h = (work.bottom - work.top).max(1);
    let max_w = limits.max_w.min(work_w).max(1);
    let min_w = limits.min_w.min(max_w).max(1);
    let max_h = limits.max_h.min(work_h).max(1);
    let min_h = limits.min_h.min(max_h).max(1);

    let moves_west = matches!(
        dir,
        ResizeDirection::W | ResizeDirection::Nw | ResizeDirection::Sw
    );
    let moves_east = matches!(
        dir,
        ResizeDirection::E | ResizeDirection::Ne | ResizeDirection::Se
    );
    let moves_north = matches!(
        dir,
        ResizeDirection::N | ResizeDirection::Nw | ResizeDirection::Ne
    );
    let moves_south = matches!(
        dir,
        ResizeDirection::S | ResizeDirection::Sw | ResizeDirection::Se
    );

    if moves_west {
        let min_left = (right - max_w).max(work.left);
        let max_left = (right - min_w).max(min_left);
        left = (start.x + dx).clamp(min_left, max_left);
    } else if moves_east {
        let max_right = (left + max_w).min(work.right);
        let min_right = (left + min_w).min(max_right);
        right = (start.x + start.w + dx).clamp(min_right, max_right);
    }

    if moves_north {
        let min_top = (bottom - max_h).max(work.top);
        let max_top = (bottom - min_h).max(min_top);
        top = (start.y + dy).clamp(min_top, max_top);
    } else if moves_south {
        let max_bottom = (top + max_h).min(work.bottom);
        let min_bottom = (top + min_h).min(max_bottom);
        bottom = (start.y + start.h + dy).clamp(min_bottom, max_bottom);
    }

    WindowRect {
        x: left,
        y: top,
        w: (right - left).max(1),
        h: (bottom - top).max(1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snaps_to_nearest_edge_symmetrically() {
        let work = WorkArea::fallback();

        let (edge_top, ratio_top) = resolve_magnetic_snap(
            Some(WindowRect {
                x: 800,
                y: 12,
                w: 340,
                h: 600,
            }),
            None,
            work,
        );
        assert_eq!(edge_top, DockEdge::Top);
        assert!((ratio_top - 0.5).abs() < 0.05);

        let (edge_left, _) = resolve_magnetic_snap(
            Some(WindowRect {
                x: 20,
                y: 200,
                w: 340,
                h: 600,
            }),
            None,
            work,
        );
        assert_eq!(edge_left, DockEdge::Left);

        let (edge_right, _) = resolve_magnetic_snap(
            Some(WindowRect {
                x: 1560,
                y: 220,
                w: 340,
                h: 600,
            }),
            None,
            work,
        );
        assert_eq!(edge_right, DockEdge::Right);
    }

    #[test]
    fn collapsed_pill_stays_compact_and_in_bounds() {
        let work = WorkArea::fallback();
        let cfg = DockConfig {
            edge: DockEdge::Top,
            anchor_ratio: 0.99,
            ..DockConfig::default()
        };
        let geom = compute_geometry(GeometryParams::from(&cfg), work, 1.0);
        assert_eq!(geom.collapsed.h, 10);
        assert_eq!(geom.collapsed.w, 64);
        assert!(geom.collapsed.x + geom.collapsed.w <= work.right);
        assert!(geom.expanded.x + geom.expanded.w <= work.right);
    }

    #[test]
    fn never_panics_on_high_dpi_laptop_and_tiny_screens() {
        let cases = [
            (
                WorkArea {
                    left: 0,
                    top: 0,
                    right: 1366,
                    bottom: 696,
                },
                1.5,
            ),
            (
                WorkArea {
                    left: 0,
                    top: 0,
                    right: 1600,
                    bottom: 820,
                },
                2.0,
            ),
            (
                WorkArea {
                    left: 0,
                    top: 0,
                    right: 1920,
                    bottom: 990,
                },
                2.25,
            ),
            (
                WorkArea {
                    left: -1920,
                    top: 0,
                    right: 0,
                    bottom: 1040,
                },
                1.25,
            ),
            (
                WorkArea {
                    left: 0,
                    top: 0,
                    right: 300,
                    bottom: 300,
                },
                1.5,
            ),
        ];

        for (work, scale) in cases {
            for edge in [DockEdge::Left, DockEdge::Right, DockEdge::Top] {
                let cfg = DockConfig {
                    edge,
                    anchor_ratio: 0.5,
                    ..DockConfig::default()
                };
                let geom = compute_geometry(GeometryParams::from(&cfg), work, scale);
                assert!(geom.expanded.w >= 1 && geom.expanded.h >= 1);
                assert!(geom.expanded.x >= work.left);
                assert!(geom.expanded.y >= work.top);
                assert!(geom.expanded.x + geom.expanded.w <= work.right);
                assert!(geom.expanded.y + geom.expanded.h <= work.bottom);
                assert!(geom.collapsed.x >= work.left);
                assert!(geom.collapsed.y >= work.top);
                assert!(geom.collapsed.x + geom.collapsed.w <= work.right);
                assert!(geom.collapsed.y + geom.collapsed.h <= work.bottom);
            }
        }
    }

    #[test]
    fn compute_resized_rect_anchors_opposite_edge_and_clamps() {
        let work = WorkArea::fallback();
        let start = WindowRect {
            x: 1580,
            y: 160,
            w: 340,
            h: 640,
        };
        let limits = ResizeLimits {
            min_w: 260,
            max_w: 720,
            min_h: 360,
            max_h: 960,
        };
        // Pulling left border outward by 120px widens left while keeping right edge pinned at 1920.
        let wider = compute_resized_rect(start, ResizeDirection::W, -120, 0, limits, work);
        assert_eq!(wider.x + wider.w, 1920);
        assert_eq!(wider.w, 460);
        assert_eq!(wider.h, 640);

        // Pulling beyond max_w clamps cleanly without moving the anchored right edge.
        let clamped = compute_resized_rect(start, ResizeDirection::W, -1000, 0, limits, work);
        assert_eq!(clamped.x + clamped.w, 1920);
        assert_eq!(clamped.w, 720);

        // Pulling south-east corner grows both width and height while keeping top-left fixed.
        let widget_start = WindowRect {
            x: 200,
            y: 120,
            w: 280,
            h: 200,
        };
        let grown = compute_resized_rect(widget_start, ResizeDirection::Se, 80, 90, limits, work);
        assert_eq!(grown.x, 200);
        assert_eq!(grown.y, 120);
        assert_eq!(grown.w, 360);
        assert_eq!(grown.h, 360);
    }
}
