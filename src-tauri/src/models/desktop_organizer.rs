use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DesktopEntrySource {
    User,
    Public,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopEntry {
    pub name: String,
    pub display_name: String,
    pub path: String,
    pub is_dir: bool,
    pub extension: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
    pub source: DesktopEntrySource,
    pub default_box_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopScanSnapshot {
    pub entries: Vec<DesktopEntry>,
    pub user_desktop_dir: Option<String>,
    pub public_desktop_dir: Option<String>,
    pub icons_visible: bool,
    pub scanned_at: u64,
}
