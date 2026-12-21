use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum DockEdge {
    Left,
    #[default]
    Right,
    Top,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum DockTheme {
    Light,
    #[default]
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResizeDirection {
    N,
    S,
    E,
    W,
    Ne,
    Nw,
    Se,
    Sw,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DockConfig {
    pub config_version: u32,
    pub edge: DockEdge,
    pub theme: DockTheme,
    pub palette_id: String,
    pub pinned: bool,
    pub anchor_ratio: f64,
    pub width_logical: u32,
    pub side_height_logical: Option<u32>,
    pub top_width_logical: u32,
    pub top_height_logical: u32,
    pub pill_thickness_logical: u32,
    pub pill_length_logical: u32,
    pub auto_hide_delay_ms: u64,
    pub hover_expand_delay_ms: u64,
    pub light_bg_path: Option<String>,
    pub dark_bg_path: Option<String>,
    pub bg_opacity: f64,
    pub enabled_modules: Vec<String>,
}

impl Default for DockConfig {
    fn default() -> Self {
        Self {
            config_version: 2,
            edge: DockEdge::Right,
            theme: DockTheme::Dark,
            palette_id: "wine".to_string(),
            pinned: false,
            anchor_ratio: 0.5,
            width_logical: 340,
            side_height_logical: None,
            top_width_logical: 560,
            top_height_logical: 336,
            pill_thickness_logical: 10,
            pill_length_logical: 64,
            auto_hide_delay_ms: 420,
            hover_expand_delay_ms: 150,
            light_bg_path: None,
            dark_bg_path: None,
            bg_opacity: 0.42,
            enabled_modules: vec![
                "home".to_string(),
                "desktop-organizer".to_string(),
                "file-shelf".to_string(),
                "clipboard-history".to_string(),
                "quick-notes".to_string(),
                "quick-launcher".to_string(),
            ],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct DockStateSnapshot {
    pub state_version: u64,
    pub expanded: bool,
    pub pinned: bool,
    pub edge: DockEdge,
    pub theme: DockTheme,
    pub palette_id: String,
    pub native_backdrop: bool,
    pub has_light_bg: bool,
    pub has_dark_bg: bool,
    pub bg_opacity: f64,
    pub bg_revision: u64,
    pub enabled_modules: Vec<String>,
}
