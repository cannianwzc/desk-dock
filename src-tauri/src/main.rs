#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if desk_dock_lib::try_run_cli_helper() {
        return;
    }
    desk_dock_lib::run();
}
