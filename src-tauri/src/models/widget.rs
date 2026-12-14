use serde::{Deserialize, Serialize};

/// Allowlisted desktop micro-widget identifiers (1:1 with frontend `WidgetId`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WidgetId {
    Clock,
    Todos,
    Launcher,
    Clipboard,
    Files,
}

impl WidgetId {
    pub const ALL: [Self; 5] = [
        Self::Clock,
        Self::Todos,
        Self::Launcher,
        Self::Clipboard,
        Self::Files,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Clock => "clock",
            Self::Todos => "todos",
            Self::Launcher => "launcher",
            Self::Clipboard => "clipboard",
            Self::Files => "files",
        }
    }

    pub const fn window_label(self) -> &'static str {
        match self {
            Self::Clock => "widget-clock",
            Self::Todos => "widget-todos",
            Self::Launcher => "widget-launcher",
            Self::Clipboard => "widget-clipboard",
            Self::Files => "widget-files",
        }
    }

    pub const fn title(self) -> &'static str {
        match self {
            Self::Clock => "DeskDock · 时钟问候",
            Self::Todos => "DeskDock · 待办与便签",
            Self::Launcher => "DeskDock · 快捷指令",
            Self::Clipboard => "DeskDock · 最近剪贴板",
            Self::Files => "DeskDock · 常用文件",
        }
    }

    /// Logical `(width, height)` tailored per micro-widget.
    pub const fn default_logical_size(self) -> (u32, u32) {
        match self {
            Self::Clock => (264, 148),
            Self::Todos => (304, 340),
            Self::Launcher => (304, 276),
            Self::Clipboard => (304, 320),
            Self::Files => (304, 296),
        }
    }

    pub const fn stagger_index(self) -> i32 {
        match self {
            Self::Clock => 0,
            Self::Todos => 1,
            Self::Launcher => 2,
            Self::Clipboard => 3,
            Self::Files => 4,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum WidgetLayer {
    /// Pinned behind normal application windows (`HWND_BOTTOM`), visible on the desktop.
    #[default]
    Desktop,
    /// Floating above all windows (`HWND_TOPMOST`).
    Topmost,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWidgetState {
    pub widget_id: WidgetId,
    pub open: bool,
    pub layer: WidgetLayer,
    pub opacity: f64,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: u32,
    pub height: u32,
}

impl DesktopWidgetState {
    pub fn default_for(widget_id: WidgetId) -> Self {
        let (width, height) = widget_id.default_logical_size();
        Self {
            widget_id,
            open: false,
            layer: WidgetLayer::Desktop,
            opacity: 0.18,
            x: None,
            y: None,
            width,
            height,
        }
    }
}
