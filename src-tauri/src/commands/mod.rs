// Tauri #[tauri::command] handlers require owned AppHandle, State<'_, T>, and deserialized args.
#![allow(clippy::needless_pass_by_value)]

pub mod clipboard;
pub mod desktop_organizer;
pub mod dock;
pub mod plugins;
pub mod quick_action;
pub mod shelf;
pub mod storage;
pub mod widgets;
