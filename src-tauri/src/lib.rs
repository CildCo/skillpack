pub mod activity;
pub mod agent_probe;
pub mod agents;
pub mod archive;
pub mod commands;
pub mod components;
pub mod components_install;
pub mod config;
pub mod consistency;
pub mod content;
pub mod doctor;
pub mod error;
pub mod favorites;
pub mod fs_utils;
pub mod host_verify;
pub mod install;
pub mod installed;
pub mod lockfile;
pub mod logger;
pub mod manifest;
pub mod menu;
pub mod native;
pub mod operations;
pub mod path_safety;
pub mod process_lock;
pub mod progress;
pub mod registry;
pub mod registry_cache;
pub mod registry_install;
pub mod registry_manifest;
pub mod skill_content;
pub mod skill_source;
pub mod sources;
pub mod target_scanner;
pub mod targets;
pub mod types;
pub mod updates;
pub mod util;
pub mod window_behavior;

use commands::AppState;
use serde_json::json;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    if std::env::var("SKILLPACK_MULTI_INSTANCE").ok().as_deref() != Some("1") {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(state) = app.try_state::<AppState>() {
                state
                    .logger
                    .log("info", "app.secondInstance", json!({}), None);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::targets_detect,
            commands::targets_discover,
            commands::agents_probe,
            commands::agents_latest_versions,
            commands::skills_list,
            commands::skills_list_packages,
            commands::skills_inspect,
            commands::skills_add,
            commands::skills_remove,
            commands::skills_sync,
            commands::skills_update,
            commands::skills_audit,
            commands::skills_audit_installed,
            commands::skills_open_source,
            commands::skills_reveal_file,
            commands::skills_read_file,
            commands::skills_verify,
            commands::system_copy_text,
            commands::system_app_info,
            commands::app_update_check,
            commands::app_update_install,
            commands::system_open_log_folder,
            commands::system_log_renderer,
            commands::system_open_data_folder,
            commands::system_doctor,
            commands::system_diagnostics,
            commands::system_recent_activity,
            commands::system_check_consistency,
            commands::system_cleanup_cache,
            commands::system_open_external,
            commands::dialog_pick_folder,
            commands::shell_open_path,
            commands::config_get,
            commands::config_set,
            commands::config_reset,
            commands::config_export,
            commands::config_import,
            commands::registry_status,
            commands::registry_index,
            commands::registry_translations,
            commands::registry_refresh,
            commands::registry_check_update,
            commands::registry_meta,
            commands::registry_install,
            commands::registry_cancel_install,
            commands::registry_skill_content,
            commands::registry_component_preview,
            commands::registry_component_status,
            commands::registry_install_components,
            commands::registry_remove_components,
            commands::favorites_get,
            commands::favorites_set,
            commands::registry_clear_cache,
        ])
        .on_window_event(window_behavior::handle_window_event)
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();
            state.agent_probe.attach(handle.clone());
            let hidden_for_tests = std::env::var("SKILLPACK_E2E_HIDDEN").ok().as_deref() == Some("1")
                || std::env::args().any(|arg| arg == "--hidden");
            if !hidden_for_tests {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                }
            }
            let panic_home = state.home.clone();
            let default_hook = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                crate::logger::Logger::new(&panic_home).log(
                    "error",
                    "app.panic",
                    json!({}),
                    Some(&info.to_string()),
                );
                default_hook(info);
            }));
            let config = tauri::async_runtime::block_on(config::load_config(&state.home))
                .unwrap_or_default();
            let language = config.language.clone();
            let _ = menu::install_menu(&handle, &language);
            app.on_menu_event(menu::handle_menu_event);
            if let Err(error) =
                window_behavior::sync_tray(&handle, &config.close_behavior, &language)
            {
                state.logger.log(
                    "error",
                    "tray.init",
                    json!({}),
                    Some(&error.message),
                );
            }
            state.logger.log(
                "info",
                "app.start",
                json!({
                    "version": state.version,
                    "runtime": "tauri",
                    "home": state.home,
                }),
                None,
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running skillpack");
}
