use serde::{de, Deserialize, Deserializer, Serialize, Serializer};

use crate::services::plugin_store::validate_plugin_id;

pub const PLUGIN_WIDGET_PREFIX: &str = "plugin:";
pub const BOX_WIDGET_PREFIX: &str = "box:";

pub fn is_valid_box_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    if bytes.is_empty() || bytes.len() > 32 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

/// Allowlisted desktop micro-widget identifiers (1:1 with frontend `WidgetId`):
/// 6 built-in widgets, virtual desktop organizer boxes (`box:<slug>`),
/// plus dynamically installed store plugins (`plugin:<slug>`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum WidgetId {
    Clock,
    Todos,
    Notes,
    Launcher,
    Clipboard,
    Files,
    DesktopBox(String),
    Plugin(String),
}

impl WidgetId {
    pub fn all_builtins() -> [Self; 6] {
        [
            Self::Clock,
            Self::Todos,
            Self::Notes,
            Self::Launcher,
            Self::Clipboard,
            Self::Files,
        ]
    }

    pub fn id_string(&self) -> String {
        match self {
            Self::Clock => "clock".to_string(),
            Self::Todos => "todos".to_string(),
            Self::Notes => "notes".to_string(),
            Self::Launcher => "launcher".to_string(),
            Self::Clipboard => "clipboard".to_string(),
            Self::Files => "files".to_string(),
            Self::DesktopBox(slug) => format!("{BOX_WIDGET_PREFIX}{slug}"),
            Self::Plugin(slug) => format!("{PLUGIN_WIDGET_PREFIX}{slug}"),
        }
    }

    pub fn plugin_id(&self) -> Option<&str> {
        match self {
            Self::Plugin(slug) => Some(slug.as_str()),
            _ => None,
        }
    }

    pub fn box_id(&self) -> Option<&str> {
        match self {
            Self::DesktopBox(slug) => Some(slug.as_str()),
            _ => None,
        }
    }

    pub fn window_label(&self) -> String {
        match self {
            Self::Clock => "widget-clock".to_string(),
            Self::Todos => "widget-todos".to_string(),
            Self::Notes => "widget-notes".to_string(),
            Self::Launcher => "widget-launcher".to_string(),
            Self::Clipboard => "widget-clipboard".to_string(),
            Self::Files => "widget-files".to_string(),
            Self::DesktopBox(slug) => format!("widget-box-{slug}"),
            Self::Plugin(slug) => format!("widget-plugin-{slug}"),
        }
    }

    pub fn default_title(&self) -> String {
        match self {
            Self::Clock => "DeskDock · 时钟问候".to_string(),
            Self::Todos => "DeskDock · 待办清单".to_string(),
            Self::Notes => "DeskDock · 随手便签".to_string(),
            Self::Launcher => "DeskDock · 快捷指令".to_string(),
            Self::Clipboard => "DeskDock · 最近剪贴板".to_string(),
            Self::Files => "DeskDock · 常用文件".to_string(),
            Self::DesktopBox(slug) => match slug.as_str() {
                "apps" => "DeskDock · 常用软件".to_string(),
                "docs" => "DeskDock · 办公文档".to_string(),
                "media" => "DeskDock · 图片与媒体".to_string(),
                "archives" => "DeskDock · 压缩与安装包".to_string(),
                "folders" => "DeskDock · 文件夹".to_string(),
                "other" => "DeskDock · 其他文件".to_string(),
                _ => format!("DeskDock · {slug}"),
            },
            Self::Plugin(slug) => format!("DeskDock · {slug}"),
        }
    }

    /// Logical `(width, height)` tailored per micro-widget.
    pub const fn default_logical_size(&self) -> (u32, u32) {
        match self {
            Self::Clock => (264, 148),
            Self::Todos => (304, 340),
            Self::Notes | Self::Clipboard => (304, 320),
            Self::Launcher => (304, 276),
            Self::Files => (304, 296),
            Self::DesktopBox(_) => (312, 268),
            Self::Plugin(_) => (320, 360),
        }
    }

    pub fn stagger_index(&self) -> i32 {
        match self {
            Self::Clock => 0,
            Self::Todos => 1,
            Self::Notes => 2,
            Self::Launcher => 3,
            Self::Clipboard => 4,
            Self::Files => 5,
            Self::DesktopBox(slug) => {
                let sum: usize = slug.bytes().map(usize::from).sum();
                (sum % 6) as i32
            }
            Self::Plugin(slug) => {
                let sum: usize = slug.bytes().map(usize::from).sum();
                6 + (sum % 5) as i32
            }
        }
    }
}

impl Serialize for WidgetId {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.id_string())
    }
}

impl<'de> Deserialize<'de> for WidgetId {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        match raw.as_str() {
            "clock" => Ok(Self::Clock),
            "todos" => Ok(Self::Todos),
            "notes" => Ok(Self::Notes),
            "launcher" => Ok(Self::Launcher),
            "clipboard" => Ok(Self::Clipboard),
            "files" => Ok(Self::Files),
            other => {
                if let Some(slug) = other.strip_prefix(BOX_WIDGET_PREFIX) {
                    if !is_valid_box_slug(slug) {
                        return Err(de::Error::custom(format!(
                            "invalid desktop box widget id: {raw}"
                        )));
                    }
                    Ok(Self::DesktopBox(slug.to_string()))
                } else if let Some(slug) = other.strip_prefix(PLUGIN_WIDGET_PREFIX) {
                    validate_plugin_id(slug).map_err(|_| {
                        de::Error::custom(format!("invalid plugin widget id: {raw}"))
                    })?;
                    Ok(Self::Plugin(slug.to_string()))
                } else {
                    Err(de::Error::custom(format!("unknown widget id: {raw}")))
                }
            }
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
    #[serde(default)]
    pub collapsed: bool,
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
            collapsed: false,
        }
    }
}
