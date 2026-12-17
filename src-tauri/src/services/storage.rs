use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::Engine;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::infra::fs_atomic::{
    backup_corrupt_file, confine_file_in_canonical_dir, write_bytes_atomic, WriteDurability,
};
use crate::infra::sync::lock_unpoisoned;
use crate::models::dock::{DockConfig, DockTheme};
use crate::models::storage::{ModuleLoadResponse, ModuleLoadStatus};

const DOCK_CONFIG_FILE: &str = "dock_config.json";
const MODULES_DIR: &str = "modules";
const THEMES_DIR: &str = "themes";
const MAX_BG_IMAGE_BYTES: usize = 12 * 1024 * 1024;
const MAX_BG_BASE64_BYTES: usize = (MAX_BG_IMAGE_BYTES * 4) / 3 + 16;
const MAX_MODULE_JSON_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct StorageService {
    base_dir: PathBuf,
    modules_dir: PathBuf,
    canon_themes_dir: PathBuf,
    locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
}

impl StorageService {
    pub fn from_app(app: &AppHandle) -> AppResult<Self> {
        let base_dir = app.path().app_data_dir()?;
        let modules_dir = base_dir.join(MODULES_DIR);
        let themes_dir = base_dir.join(THEMES_DIR);
        fs::create_dir_all(&modules_dir)?;
        fs::create_dir_all(&themes_dir)?;
        let canon_themes_dir = fs::canonicalize(&themes_dir).unwrap_or(themes_dir);
        Ok(Self {
            base_dir,
            modules_dir,
            canon_themes_dir,
            locks: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn base_dir(&self) -> &Path {
        &self.base_dir
    }

    fn key_lock(&self, key: &str) -> Arc<Mutex<()>> {
        let mut map = lock_unpoisoned(&self.locks, "storage_key_locks");
        if let Some(existing) = map.get(key) {
            return existing.clone();
        }
        let created = Arc::new(Mutex::new(()));
        map.insert(key.to_string(), created.clone());
        created
    }

    pub fn load_dock_config(&self) -> AppResult<DockConfig> {
        read_json_or_default(&self.base_dir.join(DOCK_CONFIG_FILE))
    }

    pub fn save_dock_config(&self, config: &DockConfig) -> AppResult<()> {
        let lock = self.key_lock("__dock_config__");
        let _guard = lock_unpoisoned(&lock, "dock_config_write");
        write_json_pretty_atomic(
            &self.base_dir.join(DOCK_CONFIG_FILE),
            config,
            WriteDurability::Normal,
        )
    }

    pub fn save_theme_background(
        &self,
        theme: DockTheme,
        raw_ext: &str,
        base64_data: &str,
    ) -> AppResult<String> {
        let _requested_ext = sanitize_image_ext(raw_ext)?;
        let trimmed = base64_data.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_BG_BASE64_BYTES {
            return Err(AppError::PayloadTooLarge(
                "背景图片大小需在 12MB 以内".to_string(),
            ));
        }

        let decoded = base64::engine::general_purpose::STANDARD
            .decode(trimmed)
            .map_err(|e| AppError::Validation(format!("图片数据解析失败: {e}")))?;

        if decoded.is_empty() || decoded.len() > MAX_BG_IMAGE_BYTES {
            return Err(AppError::PayloadTooLarge(
                "背景图片大小需在 12MB 以内".to_string(),
            ));
        }

        let detected_ext = detect_image_magic_ext(&decoded)?;
        let stem = theme_stem(theme);
        let lock = self.key_lock(stem);
        let _guard = lock_unpoisoned(&lock, "theme_bg_write");

        let target = self
            .base_dir
            .join(THEMES_DIR)
            .join(format!("{stem}.{detected_ext}"));
        write_bytes_atomic(&target, &decoded, WriteDurability::Sync)?;
        Ok(target.to_string_lossy().to_string())
    }

    pub fn cleanup_stale_theme_backgrounds(&self, theme: DockTheme, keep_path: &str) {
        let themes_dir = self.base_dir.join(THEMES_DIR);
        let keep_canon = fs::canonicalize(Path::new(keep_path)).ok();
        let stem = theme_stem(theme);
        let lock = self.key_lock(stem);
        let _guard = lock_unpoisoned(&lock, "theme_bg_cleanup");

        for old_ext in ["png", "jpg", "jpeg", "webp"] {
            let candidate = themes_dir.join(format!("{stem}.{old_ext}"));
            if !candidate.exists() {
                continue;
            }
            if let Ok(canon) = fs::canonicalize(&candidate) {
                if keep_canon.as_ref() == Some(&canon) {
                    continue;
                }
                if let Err(err) = fs::remove_file(&canon) {
                    tracing::warn!(path = %canon.display(), error = %err, "Failed to remove stale background");
                }
            }
        }
    }

    pub fn delete_theme_background(&self, path: &str) {
        let lock = self.key_lock("__theme_delete__");
        let _guard = lock_unpoisoned(&lock, "theme_bg_delete");
        if let Some(canon_target) = self.confine_theme_path(path) {
            if let Err(err) = fs::remove_file(&canon_target) {
                tracing::warn!(path = %canon_target.display(), error = %err, "Failed to delete theme background");
            }
        }
    }

    pub fn theme_background_exists(&self, path: &str) -> bool {
        self.confine_theme_path(path).is_some()
    }

    pub fn read_theme_background_data_url(&self, path: &str) -> AppResult<Option<String>> {
        let Some(canon_target) = self.confine_theme_path(path) else {
            return Ok(None);
        };
        let meta = fs::metadata(&canon_target)?;
        if !meta.is_file() || meta.len() == 0 {
            return Ok(None);
        }
        if meta.len() > MAX_BG_IMAGE_BYTES as u64 {
            return Err(AppError::PayloadTooLarge(
                "背景图片体积超出 12MB 限制".to_string(),
            ));
        }
        let bytes = fs::read(&canon_target)?;
        if bytes.is_empty() || bytes.len() > MAX_BG_IMAGE_BYTES {
            return Ok(None);
        }
        let Ok(detected_ext) = detect_image_magic_ext(&bytes) else {
            tracing::warn!(path = %canon_target.display(), "Theme background failed magic byte check");
            return Ok(None);
        };
        let mime = match detected_ext {
            "png" => "image/png",
            "webp" => "image/webp",
            _ => "image/jpeg",
        };

        // Single-pass base64 append avoids allocating a redundant second multi-MB String.
        let prefix = format!("data:{mime};base64,");
        let mut out = String::with_capacity(prefix.len() + bytes.len().div_ceil(3) * 4);
        out.push_str(&prefix);
        base64::engine::general_purpose::STANDARD.encode_string(&bytes, &mut out);
        Ok(Some(out))
    }

    fn confine_theme_path(&self, raw_path: &str) -> Option<PathBuf> {
        confine_file_in_canonical_dir(&self.canon_themes_dir, raw_path)
    }

    pub fn migrate_legacy_json_if_missing(
        &self,
        module_id: &str,
        legacy_filename: &str,
    ) -> AppResult<()> {
        let target = self.module_file_path(module_id)?;
        if target.exists() {
            return Ok(());
        }
        let legacy = self.base_dir.join(legacy_filename);
        if !legacy.exists() {
            return Ok(());
        }
        let bytes = fs::read(&legacy)?;
        if bytes.len() <= MAX_MODULE_JSON_BYTES && serde_json::from_slice::<Value>(&bytes).is_ok() {
            let lock = self.key_lock(module_id);
            let _guard = lock_unpoisoned(&lock, "legacy_migrate");
            if !target.exists() {
                write_bytes_atomic(&target, &bytes, WriteDurability::Normal)?;
                tracing::info!(module_id, legacy_filename, "Migrated legacy module data");
            }
        }
        Ok(())
    }

    pub fn load_module_data(&self, module_id: &str) -> AppResult<ModuleLoadResponse> {
        let target = self.module_file_path(module_id)?;
        if !target.exists() {
            return Ok(ModuleLoadResponse {
                status: ModuleLoadStatus::Empty,
                data: None,
                backup_path: None,
            });
        }

        let meta = fs::metadata(&target)?;
        if meta.len() > MAX_MODULE_JSON_BYTES as u64 {
            return Err(AppError::PayloadTooLarge(format!(
                "模块「{module_id}」数据文件超过 8MB 安全上限，已阻止加载以防数据被清空"
            )));
        }

        let raw = fs::read_to_string(&target)?;
        match serde_json::from_str::<Value>(&raw) {
            Ok(parsed) => Ok(ModuleLoadResponse {
                status: ModuleLoadStatus::Loaded,
                data: Some(parsed),
                backup_path: None,
            }),
            Err(err) => {
                tracing::error!(
                    module_id,
                    path = %target.display(),
                    error = %err,
                    "Corrupted module JSON detected"
                );
                let backup_path = backup_corrupt_file(&target);
                Ok(ModuleLoadResponse {
                    status: ModuleLoadStatus::Corrupted,
                    data: None,
                    backup_path,
                })
            }
        }
    }

    /// Reads a typed minimal view of module JSON directly (avoids allocating full `serde_json::Value`
    /// trees during startup tasks such as clipboard orphan reconciliation).
    pub fn load_module_typed<T: DeserializeOwned>(&self, module_id: &str) -> AppResult<Option<T>> {
        let target = self.module_file_path(module_id)?;
        if !target.exists() {
            return Ok(None);
        }
        let meta = fs::metadata(&target)?;
        if meta.len() > MAX_MODULE_JSON_BYTES as u64 {
            return Err(AppError::PayloadTooLarge(format!(
                "模块「{module_id}」数据文件超过 8MB 安全上限"
            )));
        }
        let bytes = fs::read(&target)?;
        let parsed = serde_json::from_slice::<T>(&bytes)?;
        Ok(Some(parsed))
    }

    pub fn save_module_data(&self, module_id: &str, data: &Value) -> AppResult<()> {
        let target = self.module_file_path(module_id)?;
        // Compact JSON saves 25-35% disk size and 1.5-2x serialization CPU vs pretty-printing.
        let serialized = serde_json::to_vec(data)?;
        if serialized.len() > MAX_MODULE_JSON_BYTES {
            return Err(AppError::PayloadTooLarge(
                "模块数据超出最大存储限制（8MB）".to_string(),
            ));
        }
        let lock = self.key_lock(module_id);
        let _guard = lock_unpoisoned(&lock, "module_json_write");
        write_bytes_atomic(&target, &serialized, WriteDurability::Normal)
    }

    pub fn delete_module_data(&self, module_id: &str) -> AppResult<()> {
        let target = self.module_file_path(module_id)?;
        let lock = self.key_lock(module_id);
        let _guard = lock_unpoisoned(&lock, "module_json_delete");
        if target.exists() {
            fs::remove_file(&target)?;
        }
        Ok(())
    }

    fn module_file_path(&self, module_id: &str) -> AppResult<PathBuf> {
        validate_module_id(module_id)?;
        Ok(self.modules_dir.join(format!("{module_id}.json")))
    }
}

const fn theme_stem(theme: DockTheme) -> &'static str {
    match theme {
        DockTheme::Light => "bg_light",
        DockTheme::Dark => "bg_dark",
    }
}

fn sanitize_image_ext(raw: &str) -> AppResult<&'static str> {
    match raw.trim().trim_start_matches('.').to_lowercase().as_str() {
        "png" => Ok("png"),
        "jpg" | "jpeg" => Ok("jpg"),
        "webp" => Ok("webp"),
        _ => Err(AppError::Validation(
            "仅支持 PNG / JPG / WEBP 图片格式".to_string(),
        )),
    }
}

fn detect_image_magic_ext(bytes: &[u8]) -> AppResult<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok("png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Ok("jpg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Ok("webp");
    }
    Err(AppError::Validation(
        "图片内容格式校验失败（仅支持有效 PNG / JPG / WEBP）".to_string(),
    ))
}

fn read_json_or_default<T>(target: &Path) -> AppResult<T>
where
    T: DeserializeOwned + Default,
{
    if !target.exists() {
        return Ok(T::default());
    }
    let raw = fs::read_to_string(target)?;
    match serde_json::from_str::<T>(&raw) {
        Ok(parsed) => Ok(parsed),
        Err(err) => {
            tracing::error!(path = %target.display(), error = %err, "Corrupted dock config JSON, backing up and resetting to default");
            let _ = backup_corrupt_file(target);
            Ok(T::default())
        }
    }
}

fn write_json_pretty_atomic<T: Serialize>(
    target: &Path,
    value: &T,
    durability: WriteDurability,
) -> AppResult<()> {
    let serialized = serde_json::to_string_pretty(value)?;
    write_bytes_atomic(target, serialized.as_bytes(), durability)
}

fn is_windows_reserved_device_name(name: &str) -> bool {
    matches!(
        name,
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
    )
}

fn validate_module_id(module_id: &str) -> AppResult<()> {
    let valid = !module_id.is_empty()
        && module_id.len() <= 48
        && !is_windows_reserved_device_name(module_id)
        && module_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if !valid {
        return Err(AppError::Validation(format!(
            "非法的模块标识符: {module_id}"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{detect_image_magic_ext, sanitize_image_ext, validate_module_id};

    #[test]
    fn accepts_valid_module_slugs() {
        assert!(validate_module_id("file-shelf").is_ok());
        assert!(validate_module_id("clipboard_v2").is_ok());
    }

    #[test]
    fn rejects_path_traversal_reserved_and_invalid_ids() {
        assert!(validate_module_id("").is_err());
        assert!(validate_module_id("../dock_config").is_err());
        assert!(validate_module_id("foo/bar").is_err());
        assert!(validate_module_id("UpperCase").is_err());
        assert!(validate_module_id("con").is_err());
        assert!(validate_module_id("nul").is_err());
        assert!(validate_module_id("com1").is_err());
        assert!(validate_module_id("lpt9").is_err());
    }

    #[test]
    fn validates_background_image_extensions_and_magic_bytes() {
        assert_eq!(sanitize_image_ext(".PNG").unwrap(), "png");
        assert_eq!(sanitize_image_ext("jpeg").unwrap(), "jpg");
        assert_eq!(sanitize_image_ext("webp").unwrap(), "webp");
        assert!(sanitize_image_ext("svg").is_err());

        assert_eq!(
            detect_image_magic_ext(b"\x89PNG\r\n\x1a\n0000").unwrap(),
            "png"
        );
        assert_eq!(
            detect_image_magic_ext(&[0xFF, 0xD8, 0xFF, 0xE0]).unwrap(),
            "jpg"
        );
        assert_eq!(detect_image_magic_ext(b"RIFF1234WEBP").unwrap(), "webp");
        assert!(detect_image_magic_ext(b"<svg xmlns='http://w3.org'></svg>").is_err());
    }
}
