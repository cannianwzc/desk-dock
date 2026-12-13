use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedPath {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub extension: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
    pub exists: bool,
}
