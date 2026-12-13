use std::collections::HashSet;
use std::sync::Arc;

use tauri::AppHandle;

use crate::error::AppResult;
use crate::services::storage::StorageService;

pub const FILE_SHELF_MODULE_ID: &str = "file-shelf";
pub const HOME_MODULE_ID: &str = "home";
pub const QUICK_NOTES_MODULE_ID: &str = "quick-notes";
pub const QUICK_LAUNCHER_MODULE_ID: &str = "quick-launcher";

pub struct ModuleContext<'a> {
    pub app: &'a AppHandle,
    pub storage: &'a StorageService,
}

/// Pluggable backend module lifecycle trait.
/// Any future module with background watchers, startup migrations, or local assets simply
/// implements `BackendModule` and registers into `ModuleRegistry` without coupling to `DockController`.
pub trait BackendModule: Send + Sync {
    fn id(&self) -> &'static str;

    fn is_core(&self) -> bool {
        false
    }

    fn default_enabled(&self) -> bool {
        true
    }

    fn on_start(&self, _ctx: &ModuleContext<'_>) -> AppResult<()> {
        Ok(())
    }

    fn on_enabled_changed(&self, _enabled: bool) {}

    fn on_shutdown(&self) {}
}

#[derive(Clone, Default)]
pub struct ModuleRegistry {
    modules: Arc<Vec<Arc<dyn BackendModule>>>,
}

impl ModuleRegistry {
    pub fn new(modules: Vec<Arc<dyn BackendModule>>) -> Self {
        Self {
            modules: Arc::new(modules),
        }
    }

    pub fn default_enabled_ids(&self) -> Vec<String> {
        self.modules
            .iter()
            .filter(|m| m.default_enabled() || m.is_core())
            .map(|m| m.id().to_string())
            .collect()
    }

    /// Deduplicates and ensures all core modules remain enabled.
    /// Keeps unknown IDs out if not registered, falling back to defaults if empty.
    pub fn normalize_enabled_ids(&self, requested: &[String]) -> Vec<String> {
        let registered: HashSet<&str> = self.modules.iter().map(|m| m.id()).collect();
        let mut seen = HashSet::new();
        let mut out = Vec::with_capacity(requested.len().max(self.modules.len()));

        for id in requested {
            if registered.contains(id.as_str()) && seen.insert(id.clone()) {
                out.push(id.clone());
            }
        }

        for module in self.modules.iter() {
            if module.is_core() && seen.insert(module.id().to_string()) {
                out.insert(0, module.id().to_string());
            }
        }

        if out.is_empty() {
            self.default_enabled_ids()
        } else {
            out
        }
    }

    pub fn start_all(&self, ctx: &ModuleContext<'_>, enabled_ids: &[String]) {
        let enabled: HashSet<&str> = enabled_ids.iter().map(String::as_str).collect();
        for module in self.modules.iter() {
            module.on_enabled_changed(enabled.contains(module.id()));
            if let Err(err) = module.on_start(ctx) {
                tracing::error!(module = module.id(), error = %err, "Backend module failed to start");
            }
        }
    }

    pub fn sync_enabled(&self, enabled_ids: &[String]) {
        let enabled: HashSet<&str> = enabled_ids.iter().map(String::as_str).collect();
        for module in self.modules.iter() {
            module.on_enabled_changed(enabled.contains(module.id()));
        }
    }

    pub fn shutdown_all(&self) {
        for module in self.modules.iter() {
            tracing::info!(module = module.id(), "Shutting down backend module");
            module.on_shutdown();
        }
    }
}

/// Core file-shelf backend module: handles one-time migration from legacy `shelf_data.json`
/// without polluting generic `StorageService`.
pub struct ShelfModule;

impl BackendModule for ShelfModule {
    fn id(&self) -> &'static str {
        FILE_SHELF_MODULE_ID
    }

    fn is_core(&self) -> bool {
        true
    }

    fn on_start(&self, ctx: &ModuleContext<'_>) -> AppResult<()> {
        ctx.storage
            .migrate_legacy_json_if_missing(FILE_SHELF_MODULE_ID, "shelf_data.json")
    }
}

/// Lightweight frontend-persisted module for quick todos and sticky notes (zero background threads).
pub struct QuickNotesModule;

impl BackendModule for QuickNotesModule {
    fn id(&self) -> &'static str {
        QUICK_NOTES_MODULE_ID
    }
}

/// Lightweight frontend-persisted module for safe quick-launch shortcuts (zero background threads).
pub struct QuickLauncherModule;

impl BackendModule for QuickLauncherModule {
    fn id(&self) -> &'static str {
        QUICK_LAUNCHER_MODULE_ID
    }
}

/// Customizable Bento dashboard home module (zero background threads).
pub struct HomeModule;

impl BackendModule for HomeModule {
    fn id(&self) -> &'static str {
        HOME_MODULE_ID
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct DummyMod {
        id: &'static str,
        core: bool,
    }

    impl BackendModule for DummyMod {
        fn id(&self) -> &'static str {
            self.id
        }

        fn is_core(&self) -> bool {
            self.core
        }
    }

    #[test]
    fn normalizes_enabled_ids_preserving_core_and_order() {
        let registry = ModuleRegistry::new(vec![
            Arc::new(DummyMod {
                id: "file-shelf",
                core: true,
            }),
            Arc::new(DummyMod {
                id: "clipboard-history",
                core: false,
            }),
            Arc::new(QuickNotesModule),
            Arc::new(QuickLauncherModule),
        ]);

        let out = registry.normalize_enabled_ids(&[
            "quick-launcher".to_string(),
            "quick-notes".to_string(),
            "clipboard-history".to_string(),
            "unknown".to_string(),
            "clipboard-history".to_string(),
        ]);
        assert_eq!(
            out,
            vec![
                "file-shelf",
                "quick-launcher",
                "quick-notes",
                "clipboard-history"
            ]
        );
        assert_eq!(
            registry.default_enabled_ids(),
            vec![
                "file-shelf",
                "clipboard-history",
                "quick-notes",
                "quick-launcher"
            ]
        );
    }
}
