use serde::{Deserialize, Serialize};
use serde_json::Value;

#[cfg(debug_assertions)]
pub const DEFAULT_STORE_URL: &str = "http://127.0.0.1:8787";
#[cfg(not(debug_assertions))]
pub const DEFAULT_STORE_URL: &str = "https://deskdock.sixuw.cn";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreConfig {
    pub store_url: String,
}

impl Default for StoreConfig {
    fn default() -> Self {
        Self {
            store_url: DEFAULT_STORE_URL.to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub category: String,
    #[serde(default = "default_icon_name")]
    pub icon_name: String,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default)]
    pub accent_gradient: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub settings_schema: Value,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub theme: Value,
}

fn default_icon_name() -> String {
    "puzzle".to_string()
}

fn default_accent_color() -> String {
    "#0A84FF".to_string()
}

const fn default_api_version() -> u32 {
    1
}

fn default_announcement_tag() -> String {
    "公告".to_string()
}

fn default_announcement_action_type() -> String {
    "none".to_string()
}

fn default_announcement_accent() -> String {
    "rose".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreAnnouncement {
    pub id: String,
    #[serde(default = "default_announcement_tag")]
    pub tag: String,
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default = "default_announcement_action_type")]
    pub action_type: String,
    #[serde(default)]
    pub action_value: String,
    #[serde(default)]
    pub action_label: String,
    #[serde(default = "default_announcement_accent")]
    pub accent: String,
    #[serde(default)]
    pub priority: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreModuleSummary {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub category: String,
    #[serde(default = "default_icon_name")]
    pub icon_name: String,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default)]
    pub accent_gradient: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub settings_schema: Value,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub theme: Value,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub file_count: u32,
    #[serde(default)]
    pub sha256: String,
    #[serde(default, alias = "publishedAt")]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreCatalogResponse {
    pub store_name: String,
    #[serde(default = "default_api_version", alias = "version")]
    pub api_version: u32,
    #[serde(default)]
    pub announcements: Vec<StoreAnnouncement>,
    pub modules: Vec<StoreModuleSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackSubmitRequest {
    pub category: String,
    pub content: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default)]
    pub include_env: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackSubmitResponse {
    pub id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPackageResponse {
    #[serde(default)]
    pub format: String,
    pub manifest: PluginManifest,
    #[serde(default)]
    pub entry_html: String,
    #[serde(default)]
    pub zip_base64: String,
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub file_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPluginRecord {
    pub id: String,
    pub manifest: PluginManifest,
    pub enabled: bool,
    pub installed_at: u64,
    pub sha256: String,
    pub size_bytes: u64,
    pub source_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginHttpResponse {
    pub status: u16,
    pub body: String,
}
