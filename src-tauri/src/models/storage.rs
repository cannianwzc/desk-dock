use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ModuleLoadStatus {
    Loaded,
    Empty,
    Corrupted,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleLoadResponse {
    pub status: ModuleLoadStatus,
    pub data: Option<Value>,
    pub backup_path: Option<String>,
}
