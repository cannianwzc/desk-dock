use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{AppError, AppResult};
use crate::infra::fs_atomic::{write_bytes_atomic, WriteDurability};
use crate::infra::sync::lock_unpoisoned;
use crate::models::plugin::{
    FeedbackSubmitRequest, FeedbackSubmitResponse, InstalledPluginRecord, PluginHttpResponse,
    PluginManifest, PluginPackageResponse, StoreCatalogResponse, StoreConfig,
};
use crate::models::widget::WidgetId;
use crate::services::desktop_widgets::DesktopWidgetService;
use crate::services::plugin_zip::{extract_plugin_zip, sanitize_plugin_relative_path};
use crate::services::storage::StorageService;

const STORE_CONFIG_FILE: &str = "store_config.json";
const INSTALLED_PLUGINS_FILE: &str = "installed_plugins.json";
const PLUGINS_DIR: &str = "plugins";
const PLUGINS_CHANGED_EVENT: &str = "plugins://changed";

const MAX_CATALOG_BYTES: usize = 2 * 1024 * 1024;
const MAX_PACKAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_PLUGIN_HTML_BYTES: usize = 1_500_000;
const MAX_HTTP_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_FEEDBACK_RESPONSE_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone)]
pub struct PluginStoreService {
    base_dir: PathBuf,
    plugins_dir: PathBuf,
    storage: StorageService,
    state_lock: Arc<Mutex<()>>,
}

impl PluginStoreService {
    pub fn new(storage: StorageService) -> AppResult<Self> {
        let base_dir = storage.base_dir().to_path_buf();
        let plugins_dir = base_dir.join(PLUGINS_DIR);
        fs::create_dir_all(&plugins_dir)?;
        Ok(Self {
            base_dir,
            plugins_dir,
            storage,
            state_lock: Arc::new(Mutex::new(())),
        })
    }

    pub fn get_config(&self) -> AppResult<StoreConfig> {
        let path = self.base_dir.join(STORE_CONFIG_FILE);
        if !path.exists() {
            return Ok(StoreConfig::default());
        }
        let raw = fs::read_to_string(&path)?;
        Ok(serde_json::from_str::<StoreConfig>(&raw).unwrap_or_default())
    }

    pub fn set_store_url(&self, raw_url: &str) -> AppResult<StoreConfig> {
        let normalized = normalize_store_url(raw_url)?;
        let config = StoreConfig {
            store_url: normalized,
        };
        let _guard = lock_unpoisoned(&self.state_lock, "store_config_write");
        let bytes = serde_json::to_vec_pretty(&config)?;
        write_bytes_atomic(
            &self.base_dir.join(STORE_CONFIG_FILE),
            &bytes,
            WriteDurability::Normal,
        )?;
        Ok(config)
    }

    pub fn list_installed(&self) -> AppResult<Vec<InstalledPluginRecord>> {
        let _guard = lock_unpoisoned(&self.state_lock, "plugins_list_read");
        self.read_installed_unlocked()
    }

    pub fn fetch_catalog(&self) -> AppResult<StoreCatalogResponse> {
        let config = self.get_config()?;
        let endpoint = format!("{}/api/modules", config.store_url);
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout_read(Duration::from_secs(10))
            .build();
        let response = agent.get(&endpoint).call().map_err(|err| {
            AppError::Message(format!(
                "无法连接模块商店服务（{}）：{}",
                config.store_url,
                summarize_ureq_error(&err)
            ))
        })?;

        let raw = read_limited_string(response.into_reader(), MAX_CATALOG_BYTES)?;
        let catalog: StoreCatalogResponse = serde_json::from_str(&raw)
            .map_err(|err| AppError::Validation(format!("商店目录数据格式异常: {err}")))?;
        Ok(catalog)
    }

    pub fn submit_feedback(
        &self,
        payload: &FeedbackSubmitRequest,
    ) -> AppResult<FeedbackSubmitResponse> {
        let body_json = build_feedback_payload(payload)?;
        let config = self.get_config()?;
        let endpoint = format!("{}/api/feedback", config.store_url);
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout_read(Duration::from_secs(8))
            .build();

        let serialized = serde_json::to_string(&body_json)?;
        let response = match agent
            .post(&endpoint)
            .set("Content-Type", "application/json")
            .send_string(&serialized)
        {
            Ok(resp) => resp,
            Err(ureq::Error::Status(code, resp)) => {
                let err_body =
                    read_limited_string(resp.into_reader(), 16 * 1024).unwrap_or_default();
                if let Some(msg) = extract_server_error_message(&err_body) {
                    return Err(AppError::Message(msg));
                }
                return Err(AppError::Message(format!(
                    "提交反馈失败（HTTP 状态码 {code}）"
                )));
            }
            Err(err) => {
                return Err(AppError::Message(format!(
                    "无法连接反馈服务（{}）：{}",
                    config.store_url,
                    summarize_ureq_error(&err)
                )));
            }
        };

        let raw = read_limited_string(response.into_reader(), MAX_FEEDBACK_RESPONSE_BYTES)?;
        let result: FeedbackSubmitResponse = serde_json::from_str(&raw)
            .map_err(|err| AppError::Validation(format!("反馈响应格式异常: {err}")))?;
        tracing::info!(feedback_id = %result.id, "Submitted user feedback to DeskDock Hub");
        Ok(result)
    }

    pub fn install_plugin(
        &self,
        app: &AppHandle,
        plugin_id: &str,
    ) -> AppResult<InstalledPluginRecord> {
        validate_plugin_id(plugin_id)?;
        let config = self.get_config()?;
        let endpoint = format!("{}/api/modules/{plugin_id}/package", config.store_url);
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout_read(Duration::from_secs(15))
            .build();

        let response = agent.get(&endpoint).call().map_err(|err| {
            AppError::Message(format!(
                "下载模块「{plugin_id}」失败：{}",
                summarize_ureq_error(&err)
            ))
        })?;

        let raw = read_limited_string(response.into_reader(), MAX_PACKAGE_BYTES)?;
        let pkg: PluginPackageResponse = serde_json::from_str(&raw)
            .map_err(|err| AppError::Validation(format!("模块包格式异常: {err}")))?;

        if pkg.manifest.id != plugin_id {
            return Err(AppError::SecurityViolation(
                "模块包清单 ID 与请求目标不一致，已中止安装".to_string(),
            ));
        }
        validate_plugin_id(&pkg.manifest.id)?;

        let (actual_sha, installed_size_bytes) =
            self.write_plugin_package_files(plugin_id, &pkg)?;

        let record = InstalledPluginRecord {
            id: plugin_id.to_string(),
            manifest: pkg.manifest,
            enabled: true,
            installed_at: now_unix_ms(),
            sha256: actual_sha,
            size_bytes: installed_size_bytes,
            source_url: config.store_url,
        };

        let snapshot = {
            let _guard = lock_unpoisoned(&self.state_lock, "plugins_install_write");
            let mut items = self.read_installed_unlocked()?;
            if let Some(existing) = items.iter_mut().find(|item| item.id == plugin_id) {
                *existing = record.clone();
            } else {
                items.push(record.clone());
            }
            self.write_installed_unlocked(&items)?;
            items
        };

        let _ = app.emit(PLUGINS_CHANGED_EVENT, &snapshot);
        tracing::info!(
            plugin_id,
            version = %record.manifest.version,
            size_bytes = record.size_bytes,
            "Installed DeskDock store plugin"
        );
        Ok(record)
    }

    fn write_plugin_package_files(
        &self,
        plugin_id: &str,
        pkg: &PluginPackageResponse,
    ) -> AppResult<(String, u64)> {
        let expected_sha = pkg.sha256.trim().to_ascii_lowercase();
        let plugin_dir = self.plugins_dir.join(plugin_id);

        if !pkg.zip_base64.is_empty() || pkg.format.eq_ignore_ascii_case("zip") {
            let zip_bytes = base64::engine::general_purpose::STANDARD
                .decode(pkg.zip_base64.trim())
                .map_err(|err| AppError::Validation(format!("模块 ZIP 数据解码失败: {err}")))?;
            if zip_bytes.is_empty() {
                return Err(AppError::Validation("模块 ZIP 压缩包内容为空".to_string()));
            }
            let actual_sha = sha256_hex(&zip_bytes);
            if expected_sha.len() != 64 || actual_sha != expected_sha {
                return Err(AppError::SecurityViolation(
                    "模块 ZIP 包 SHA-256 完整性校验未通过，已拒绝安装".to_string(),
                ));
            }

            let extracted = extract_plugin_zip(&zip_bytes)?;
            if !extracted.iter().any(|f| f.relative_path == "index.html") {
                return Err(AppError::Validation(
                    "模块 ZIP 包缺少根目录入口文件 index.html".to_string(),
                ));
            }
            let manifest_file = extracted
                .iter()
                .find(|f| f.relative_path == "manifest.json")
                .ok_or_else(|| {
                    AppError::Validation("模块 ZIP 包缺少根目录 manifest.json".to_string())
                })?;
            let embedded_manifest: PluginManifest = serde_json::from_slice(&manifest_file.bytes)
                .map_err(|err| {
                    AppError::Validation(format!("ZIP 内 manifest.json 解析失败: {err}"))
                })?;
            if embedded_manifest.id != plugin_id {
                return Err(AppError::SecurityViolation(
                    "ZIP 包内 manifest.json 的 ID 与目标模块不一致".to_string(),
                ));
            }

            if plugin_dir.exists() {
                fs::remove_dir_all(&plugin_dir)?;
            }
            fs::create_dir_all(&plugin_dir)?;

            for file in &extracted {
                let target = plugin_dir.join(&file.relative_path);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)?;
                }
                write_bytes_atomic(&target, &file.bytes, WriteDurability::Sync)?;
            }
            let manifest_bytes = serde_json::to_vec_pretty(&pkg.manifest)?;
            write_bytes_atomic(
                &plugin_dir.join("manifest.json"),
                &manifest_bytes,
                WriteDurability::Sync,
            )?;

            return Ok((actual_sha, zip_bytes.len() as u64));
        }

        let html_bytes = pkg.entry_html.as_bytes();
        if html_bytes.is_empty() || html_bytes.len() > MAX_PLUGIN_HTML_BYTES {
            return Err(AppError::PayloadTooLarge(
                "模块代码体积异常或超出 1.5MB 安全限制".to_string(),
            ));
        }
        let actual_sha = sha256_hex(html_bytes);
        if expected_sha.len() != 64 || actual_sha != expected_sha {
            return Err(AppError::SecurityViolation(
                "模块包 SHA-256 完整性校验未通过，已拒绝安装".to_string(),
            ));
        }

        fs::create_dir_all(&plugin_dir)?;
        let manifest_bytes = serde_json::to_vec_pretty(&pkg.manifest)?;
        write_bytes_atomic(
            &plugin_dir.join("manifest.json"),
            &manifest_bytes,
            WriteDurability::Sync,
        )?;
        write_bytes_atomic(
            &plugin_dir.join("index.html"),
            html_bytes,
            WriteDurability::Sync,
        )?;
        Ok((actual_sha, html_bytes.len() as u64))
    }

    pub fn set_enabled(
        &self,
        app: &AppHandle,
        plugin_id: &str,
        enabled: bool,
    ) -> AppResult<Vec<InstalledPluginRecord>> {
        validate_plugin_id(plugin_id)?;
        let snapshot = {
            let _guard = lock_unpoisoned(&self.state_lock, "plugins_toggle_write");
            let mut items = self.read_installed_unlocked()?;
            let Some(target) = items.iter_mut().find(|item| item.id == plugin_id) else {
                return Err(AppError::Validation(format!(
                    "未找到已安装模块「{plugin_id}」"
                )));
            };
            target.enabled = enabled;
            self.write_installed_unlocked(&items)?;
            items
        };

        if !enabled {
            if let Some(widgets) = app.try_state::<DesktopWidgetService>() {
                widgets.close_widget(app, &WidgetId::Plugin(plugin_id.to_string()));
            }
        }

        let _ = app.emit(PLUGINS_CHANGED_EVENT, &snapshot);
        tracing::info!(plugin_id, enabled, "Updated plugin enabled state");
        Ok(snapshot)
    }

    pub fn uninstall_plugin(
        &self,
        app: &AppHandle,
        plugin_id: &str,
        clear_data: bool,
    ) -> AppResult<Vec<InstalledPluginRecord>> {
        validate_plugin_id(plugin_id)?;
        let snapshot = {
            let _guard = lock_unpoisoned(&self.state_lock, "plugins_uninstall_write");
            let mut items = self.read_installed_unlocked()?;
            items.retain(|item| item.id != plugin_id);
            self.write_installed_unlocked(&items)?;
            items
        };

        let plugin_dir = self.plugins_dir.join(plugin_id);
        if plugin_dir.exists() {
            fs::remove_dir_all(&plugin_dir)?;
        }

        if clear_data {
            let _ = self
                .storage
                .delete_module_data(&format!("plugin-{plugin_id}"));
            let _ = self
                .storage
                .delete_module_data(&format!("plugin-settings-{plugin_id}"));
        }

        if let Some(widgets) = app.try_state::<DesktopWidgetService>() {
            widgets.remove_plugin_widget(app, plugin_id);
        }

        let _ = app.emit(PLUGINS_CHANGED_EVENT, &snapshot);
        tracing::info!(plugin_id, clear_data, "Uninstalled DeskDock store plugin");
        Ok(snapshot)
    }

    pub fn render_sandboxed_html(&self, plugin_id: &str, token: &str) -> AppResult<Vec<u8>> {
        validate_plugin_id(plugin_id)?;
        validate_bridge_token(token)?;

        let installed = self.list_installed()?;
        let Some(record) = installed.into_iter().find(|item| item.id == plugin_id) else {
            return Err(AppError::PathNotFound(format!("模块 {plugin_id} 未安装")));
        };
        if !record.enabled {
            return Err(AppError::SecurityViolation(format!(
                "模块「{}」已停用，运行时已隔离",
                record.manifest.name
            )));
        }

        let entry_path = self.plugins_dir.join(plugin_id).join("index.html");
        if !entry_path.is_file() {
            return Err(AppError::PathNotFound(format!(
                "模块 {plugin_id} 入口文件缺失"
            )));
        }
        let html = fs::read_to_string(&entry_path)?;
        Ok(inject_sdk_bridge(&html, token).into_bytes())
    }

    pub fn render_sandboxed_asset(
        &self,
        plugin_id: &str,
        relative_path: &str,
    ) -> AppResult<(Vec<u8>, &'static str)> {
        validate_plugin_id(plugin_id)?;
        let Some(clean_rel) = sanitize_plugin_relative_path(relative_path)? else {
            return Err(AppError::SecurityViolation(
                "无效的插件资源路径".to_string(),
            ));
        };

        let installed = self.list_installed()?;
        let Some(record) = installed.into_iter().find(|item| item.id == plugin_id) else {
            return Err(AppError::PathNotFound(format!("模块 {plugin_id} 未安装")));
        };
        if !record.enabled {
            return Err(AppError::SecurityViolation(format!(
                "模块「{}」已停用，运行时已隔离",
                record.manifest.name
            )));
        }

        let plugin_root = self.plugins_dir.join(plugin_id);
        let asset_path = plugin_root.join(&clean_rel);
        if !asset_path.is_file() {
            return Err(AppError::PathNotFound(format!(
                "模块资源不存在: {clean_rel}"
            )));
        }

        let canonical_root = fs::canonicalize(&plugin_root)?;
        let canonical_asset = fs::canonicalize(&asset_path)?;
        if !canonical_asset.starts_with(&canonical_root) {
            return Err(AppError::SecurityViolation(
                "检测到越权插件资源读取，已拦截".to_string(),
            ));
        }

        let bytes = fs::read(&canonical_asset)?;
        Ok((bytes, mime_type_for_path(&clean_rel)))
    }

    pub fn http_post_for_plugin(
        &self,
        plugin_id: &str,
        url: &str,
        headers: &HashMap<String, String>,
        body: &str,
    ) -> AppResult<PluginHttpResponse> {
        validate_plugin_id(plugin_id)?;
        validate_plugin_http_url(url)?;

        let installed = self.list_installed()?;
        let Some(record) = installed.into_iter().find(|item| item.id == plugin_id) else {
            return Err(AppError::SecurityViolation(
                "模块未安装，拒绝网络请求".to_string(),
            ));
        };
        if !record.enabled {
            return Err(AppError::SecurityViolation(
                "模块已停用，拒绝网络请求".to_string(),
            ));
        }
        if !record.manifest.permissions.iter().any(|p| p == "network") {
            return Err(AppError::SecurityViolation(format!(
                "模块「{}」未声明 network 权限，已拦截外网请求",
                record.manifest.name
            )));
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(45))
            .build();

        let mut request = agent.post(url);
        for (k, v) in headers {
            let key_clean = k.trim();
            if key_clean.is_empty()
                || key_clean.contains('\r')
                || key_clean.contains('\n')
                || v.contains('\r')
                || v.contains('\n')
            {
                continue;
            }
            request = request.set(key_clean, v.trim());
        }

        match request.send_string(body) {
            Ok(resp) => {
                let status = resp.status();
                let text = read_limited_string(resp.into_reader(), MAX_HTTP_RESPONSE_BYTES)?;
                Ok(PluginHttpResponse { status, body: text })
            }
            Err(ureq::Error::Status(code, resp)) => {
                let text = read_limited_string(resp.into_reader(), MAX_HTTP_RESPONSE_BYTES)
                    .unwrap_or_default();
                Ok(PluginHttpResponse {
                    status: code,
                    body: text,
                })
            }
            Err(err) => Err(AppError::Message(format!(
                "请求外部接口失败：{}",
                summarize_ureq_error(&err)
            ))),
        }
    }

    fn read_installed_unlocked(&self) -> AppResult<Vec<InstalledPluginRecord>> {
        let path = self.base_dir.join(INSTALLED_PLUGINS_FILE);
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&path)?;
        let mut list = serde_json::from_str::<Vec<InstalledPluginRecord>>(&raw).unwrap_or_default();
        list.retain(|item| self.plugins_dir.join(&item.id).join("index.html").is_file());
        Ok(list)
    }

    fn write_installed_unlocked(&self, items: &[InstalledPluginRecord]) -> AppResult<()> {
        let bytes = serde_json::to_vec_pretty(items)?;
        write_bytes_atomic(
            &self.base_dir.join(INSTALLED_PLUGINS_FILE),
            &bytes,
            WriteDurability::Sync,
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PluginProtocolRequest {
    EntryHtml {
        plugin_id: String,
        token: String,
    },
    Asset {
        plugin_id: String,
        relative_path: String,
    },
}

pub fn parse_plugin_request(uri: &tauri::http::Uri) -> Option<PluginProtocolRequest> {
    let segments: Vec<&str> = uri
        .path()
        .split('/')
        .filter(|seg| !seg.is_empty())
        .collect();
    if segments.len() < 2 {
        return None;
    }
    let plugin_id = segments[0].to_string();
    let rel_path = segments[1..].join("/");
    if rel_path == "index.html" {
        let token = uri.query().and_then(|q| {
            q.split('&').find_map(|pair| {
                let (k, v) = pair.split_once('=')?;
                (k == "token" && !v.is_empty()).then(|| v.to_string())
            })
        })?;
        return Some(PluginProtocolRequest::EntryHtml { plugin_id, token });
    }
    Some(PluginProtocolRequest::Asset {
        plugin_id,
        relative_path: rel_path,
    })
}

fn mime_type_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("wasm") => "application/wasm",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

const SDK_BRIDGE_TEMPLATE: &str = r#"<script>
(function() {
  const TOKEN = "__DESKDOCK_TOKEN__";
  let seq = 1;
  const pending = new Map();
  const settingsListeners = new Set();
  let cachedSettings = {};
  let readyFired = false;

  function sendRaw(msg) {
    try {
      window.parent.postMessage(Object.assign({ __deskdockPlugin: true, token: TOKEN }, msg), "*");
    } catch (_) {}
  }

  function callHost(method, payload) {
    return new Promise((resolve, reject) => {
      const reqId = "r" + (seq++);
      const timer = setTimeout(() => {
        pending.delete(reqId);
        reject(new Error("Host bridge timeout: " + method));
      }, 50000);
      pending.set(reqId, { resolve, reject, timer });
      sendRaw({ type: "bridge:call", reqId, method, payload });
    });
  }

  function applyTheme(vars) {
    if (!vars || typeof vars !== "object") return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      if (typeof k === "string" && k.startsWith("--") && typeof v === "string") {
        root.style.setProperty(k, v);
      }
    }
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.__deskdockHost !== true || data.token !== TOKEN) return;
    if (data.type === "host:init") {
      applyTheme(data.themeVars);
      if (data.settings && typeof data.settings === "object") {
        cachedSettings = data.settings;
      }
      if (!readyFired) {
        readyFired = true;
        window.dispatchEvent(new CustomEvent("deskdock:ready"));
      }
      return;
    }
    if (data.type === "host:theme") {
      applyTheme(data.themeVars);
      return;
    }
    if (data.type === "host:settings") {
      cachedSettings = data.settings && typeof data.settings === "object" ? data.settings : {};
      settingsListeners.forEach((cb) => {
        try { cb(cachedSettings); } catch (_) {}
      });
      return;
    }
    if (data.type === "host:reply" && data.reqId) {
      const entry = pending.get(data.reqId);
      if (!entry) return;
      pending.delete(data.reqId);
      clearTimeout(entry.timer);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(data.error || "Host call failed"));
    }
  });

  window.addEventListener("pointerdown", () => sendRaw({ type: "bridge:focus" }), true);
  window.addEventListener("focusin", () => sendRaw({ type: "bridge:focus" }), true);

  window.DeskDockPlugin = Object.freeze({
    notify(message, kind) {
      return callHost("notify", { message: String(message || ""), kind: String(kind || "info") });
    },
    copyText(text) {
      return callHost("copyText", { text: String(text || "") });
    },
    loadData() {
      return callHost("loadData", {});
    },
    saveData(data) {
      return callHost("saveData", { data });
    },
    getSettings() {
      return callHost("getSettings", {}).then((res) => {
        if (res && typeof res === "object") cachedSettings = res;
        return cachedSettings;
      });
    },
    onSettingsChange(cb) {
      if (typeof cb === "function") settingsListeners.add(cb);
      return () => settingsListeners.delete(cb);
    },
    httpPost(url, headers, body) {
      return callHost("httpPost", {
        url: String(url || ""),
        headers: headers && typeof headers === "object" ? headers : {},
        body: typeof body === "string" ? body : JSON.stringify(body || {})
      });
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => sendRaw({ type: "bridge:hello" }), { once: true });
  } else {
    sendRaw({ type: "bridge:hello" });
  }
})();
</script>"#;

fn inject_sdk_bridge(html: &str, token: &str) -> String {
    let sdk = SDK_BRIDGE_TEMPLATE.replace("__DESKDOCK_TOKEN__", token);
    if let Some(pos) = html.find("</head>") {
        let mut out = String::with_capacity(html.len() + sdk.len() + 1);
        out.push_str(&html[..pos]);
        out.push_str(&sdk);
        out.push_str(&html[pos..]);
        out
    } else {
        format!("{sdk}{html}")
    }
}

fn read_limited_string<R: Read>(reader: R, max_bytes: usize) -> AppResult<String> {
    let mut limited = reader.take((max_bytes + 1) as u64);
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(AppError::PayloadTooLarge(
            "服务端返回数据超过安全大小限制".to_string(),
        ));
    }
    String::from_utf8(buf)
        .map_err(|_| AppError::Validation("服务端响应不是有效 UTF-8 文本".to_string()))
}

fn summarize_ureq_error(err: &ureq::Error) -> String {
    match err {
        ureq::Error::Status(code, _) => format!("HTTP 状态码 {code}"),
        ureq::Error::Transport(transport) => transport.kind().to_string(),
    }
}

fn extract_server_error_message(body: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
    let msg = parsed.get("error")?.as_str()?.trim();
    (!msg.is_empty()).then(|| msg.to_string())
}

fn build_feedback_payload(payload: &FeedbackSubmitRequest) -> AppResult<serde_json::Value> {
    let category = payload.category.trim();
    if !matches!(category, "feature" | "bug" | "plugin" | "other") {
        return Err(AppError::Validation("不支持的反馈分类".to_string()));
    }

    let content = payload.content.trim();
    let content_len = content.chars().count();
    if !(4..=1200).contains(&content_len) {
        return Err(AppError::Validation(
            "反馈内容长度需在 4～1200 字之间".to_string(),
        ));
    }

    let contact = payload.contact.trim();
    if contact.chars().count() > 120 {
        return Err(AppError::Validation(
            "联系方式长度不能超过 120 字".to_string(),
        ));
    }

    let mut body = serde_json::json!({
        "category": category,
        "content": content,
        "contact": contact,
    });
    if payload.include_env {
        body["appVersion"] = serde_json::Value::String(env!("CARGO_PKG_VERSION").to_string());
        body["platform"] = serde_json::Value::String(std::env::consts::OS.to_string());
    }
    Ok(body)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub fn validate_plugin_id(plugin_id: &str) -> AppResult<()> {
    let reserved = matches!(
        plugin_id,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    );
    let bytes = plugin_id.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= 28
        && !reserved
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-');
    if !valid {
        return Err(AppError::Validation(format!("非法的模块 ID: {plugin_id}")));
    }
    Ok(())
}

fn validate_bridge_token(token: &str) -> AppResult<()> {
    let valid = !token.is_empty()
        && token.len() <= 64
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !valid {
        return Err(AppError::SecurityViolation(
            "无效的插件沙箱会话令牌".to_string(),
        ));
    }
    Ok(())
}

pub fn normalize_store_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty()
        || trimmed.len() > 256
        || trimmed.chars().any(char::is_whitespace)
        || trimmed.chars().any(char::is_control)
    {
        return Err(AppError::Validation("请输入有效的模块商店地址".to_string()));
    }
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .ok_or_else(|| {
            AppError::Validation("模块商店地址必须以 http:// 或 https:// 开头".to_string())
        })?;
    let host = rest.split('/').next().unwrap_or_default();
    if host.is_empty() {
        return Err(AppError::Validation("模块商店地址缺少主机名".to_string()));
    }
    Ok(trimmed.to_string())
}

pub fn validate_plugin_http_url(raw: &str) -> AppResult<()> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 1024
        || trimmed.chars().any(char::is_whitespace)
        || trimmed.chars().any(char::is_control)
    {
        return Err(AppError::Validation("无效的目标请求地址".to_string()));
    }
    if let Some(rest) = trimmed.strip_prefix("https://") {
        let host = rest.split('/').next().unwrap_or_default();
        if !host.is_empty() {
            return Ok(());
        }
    }
    if let Some(rest) = trimmed.strip_prefix("http://") {
        let host = rest.split('/').next().unwrap_or_default();
        let is_local = host == "127.0.0.1"
            || host.starts_with("127.0.0.1:")
            || host == "localhost"
            || host.starts_with("localhost:")
            || host == "[::1]"
            || host.starts_with("[::1]:");
        if is_local {
            return Ok(());
        }
    }
    Err(AppError::SecurityViolation(
        "插件网络请求仅允许 HTTPS 接口或本机 localhost / 127.0.0.1".to_string(),
    ))
}

#[allow(dead_code)]
fn _assert_path_is_used(_: &Path) {}

#[cfg(test)]
mod tests {
    use super::{
        build_feedback_payload, inject_sdk_bridge, normalize_store_url, sha256_hex,
        validate_plugin_http_url, validate_plugin_id,
    };
    use crate::models::plugin::FeedbackSubmitRequest;

    #[test]
    fn validates_plugin_ids() {
        assert!(validate_plugin_id("pomodoro").is_ok());
        assert!(validate_plugin_id("ai-assistant").is_ok());
        assert!(validate_plugin_id("dev-tools").is_ok());
        assert!(validate_plugin_id("").is_err());
        assert!(validate_plugin_id("../escape").is_err());
        assert!(validate_plugin_id("Upper").is_err());
        assert!(validate_plugin_id("con").is_err());
        assert!(validate_plugin_id("-leading-dash").is_err());
        assert!(validate_plugin_id("a-very-long-plugin-identifier-exceeding-limit").is_err());
    }

    #[test]
    fn validates_store_urls() {
        assert_eq!(
            normalize_store_url(" http://127.0.0.1:8787/ ").unwrap(),
            "http://127.0.0.1:8787"
        );
        assert_eq!(
            normalize_store_url("https://store.deskdock.dev/v1///").unwrap(),
            "https://store.deskdock.dev/v1"
        );
        assert!(normalize_store_url("file:///C:/store").is_err());
        assert!(normalize_store_url("http://").is_err());
        assert!(normalize_store_url("http://bad host").is_err());
    }

    #[test]
    fn validates_plugin_network_urls() {
        assert!(validate_plugin_http_url("https://api.openai.com/v1/chat/completions").is_ok());
        assert!(validate_plugin_http_url("http://127.0.0.1:11434/v1/chat/completions").is_ok());
        assert!(validate_plugin_http_url("http://localhost:11434/v1/chat/completions").is_ok());
        assert!(validate_plugin_http_url("http://api.example.com/v1").is_err());
        assert!(validate_plugin_http_url("http://localhost.evil.com/steal").is_err());
        assert!(validate_plugin_http_url("file:///C:/Windows/win.ini").is_err());
    }

    #[test]
    fn computes_sha256_correctly() {
        assert_eq!(
            sha256_hex(b"hello"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
    }

    #[test]
    fn injects_sdk_before_closing_head() {
        let html = "<!doctype html><html><head><title>T</title></head><body>ok</body></html>";
        let injected = inject_sdk_bridge(html, "tok_123");
        assert!(injected.contains("const TOKEN = \"tok_123\""));
        assert!(injected.find("DeskDockPlugin").unwrap() < injected.find("</head>").unwrap());
    }

    #[test]
    fn validates_feedback_payload_and_privacy_toggle() {
        let with_env = build_feedback_payload(&FeedbackSubmitRequest {
            category: "feature".to_string(),
            content: "希望能增加自定义快捷键".to_string(),
            contact: "qq:12345".to_string(),
            include_env: true,
        })
        .unwrap();
        assert_eq!(with_env["category"], "feature");
        assert!(with_env.get("appVersion").is_some());
        assert!(with_env.get("platform").is_some());

        let without_env = build_feedback_payload(&FeedbackSubmitRequest {
            category: "bug".to_string(),
            content: "点击后窗口闪烁".to_string(),
            contact: String::new(),
            include_env: false,
        })
        .unwrap();
        assert!(without_env.get("appVersion").is_none());
        assert!(without_env.get("platform").is_none());

        assert!(build_feedback_payload(&FeedbackSubmitRequest {
            category: "feature".to_string(),
            content: "太短".to_string(),
            contact: String::new(),
            include_env: false,
        })
        .is_err());

        assert!(build_feedback_payload(&FeedbackSubmitRequest {
            category: "unknown".to_string(),
            content: "这是一条有效长度的反馈".to_string(),
            contact: String::new(),
            include_env: false,
        })
        .is_err());
    }
}
