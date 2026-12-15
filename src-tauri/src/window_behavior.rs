use crate::commands::AppState;
use crate::config::load_config_sync;
use crate::error::{AppError, AppResult};
use crate::native::native_labels;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const TRAY_ID: &str = "skillpack-tray";

static EXITING: AtomicBool = AtomicBool::new(false);
static QUIT_CONFIRM_OPEN: AtomicBool = AtomicBool::new(false);
static TRAY_SYNC: Mutex<Option<(String, String)>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseAction {
    Quit,
    Minimize,
    Tray,
}

pub fn parse_close_action(value: &str) -> CloseAction {
    match value {
        "minimize" => CloseAction::Minimize,
        "tray" => CloseAction::Tray,
        _ => CloseAction::Quit,
    }
}

fn map_err(error: tauri::Error) -> AppError {
    AppError::environment(error.to_string())
}

fn log(app: &AppHandle, event: &str, data: Value) {
    if let Some(state) = app.try_state::<AppState>() {
        state.logger.log("info", event, data, None);
    }
}

fn active_install(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .map(|state| {
            state
                .install_cancels
                .lock()
                .map(|cancels| !cancels.is_empty())
                .unwrap_or(false)
        })
        .unwrap_or(false)
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn request_quit(app: &AppHandle) {
    if EXITING.swap(true, Ordering::SeqCst) {
        return;
    }
    log(app, "window.quit", json!({}));
    app.exit(0);
}

fn confirm_quit(app: &AppHandle) {
    if QUIT_CONFIRM_OPEN.swap(true, Ordering::SeqCst) {
        return;
    }
    let language = app
        .try_state::<AppState>()
        .and_then(|state| load_config_sync(&state.home).ok())
        .map(|config| config.language)
        .unwrap_or_else(|| "en".to_string());
    let labels = native_labels(&language);
    let handle = app.clone();
    app.dialog()
        .message(labels.close_confirm_body)
        .title(labels.close_confirm_title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            labels.close_confirm_button.to_string(),
            labels.cancel.to_string(),
        ))
        .show(move |confirmed| {
            QUIT_CONFIRM_OPEN.store(false, Ordering::SeqCst);
            if confirmed {
                request_quit(&handle);
            } else {
                log(&handle, "window.quitCancelled", json!({}));
            }
        });
}

pub fn quit_with_guard(app: &AppHandle) {
    if active_install(app) {
        confirm_quit(app);
    } else {
        request_quit(app);
    }
}

fn create_tray(app: &AppHandle, language: &str) -> AppResult<()> {
    let labels = native_labels(language);
    let open = MenuItem::with_id(app, "tray-open", labels.tray_open, true, None::<&str>)
        .map_err(map_err)?;
    let quit =
        MenuItem::with_id(app, "tray-quit", labels.quit, true, None::<&str>).map_err(map_err)?;
    let menu = Menu::with_items(app, &[&open, &quit]).map_err(map_err)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("skillpack")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-open" => {
                log(app, "window.trayOpen", json!({}));
                show_main_window(app);
            }
            "tray-quit" => quit_with_guard(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            let reopen = matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            );
            if reopen {
                let app = tray.app_handle();
                log(app, "window.trayOpen", json!({}));
                show_main_window(app);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .build(app)
        .map(|_| {
            log(app, "window.trayReady", json!({ "language": language }));
        })
        .map_err(map_err)
}

pub fn sync_tray(app: &AppHandle, behavior: &str, language: &str) -> AppResult<()> {
    let next = (behavior.to_string(), language.to_string());
    if let Ok(current) = TRAY_SYNC.lock() {
        if current.as_ref() == Some(&next) {
            return Ok(());
        }
    }
    let _ = app.remove_tray_by_id(TRAY_ID);
    if parse_close_action(behavior) == CloseAction::Tray {
        create_tray(app, language)?;
    }
    if let Ok(mut current) = TRAY_SYNC.lock() {
        *current = Some(next);
    }
    Ok(())
}

fn ensure_tray(app: &AppHandle, language: &str) -> AppResult<()> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }
    create_tray(app, language)
}

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if EXITING.load(Ordering::SeqCst) {
        return;
    }
    let app = window.app_handle();
    let (behavior, language) = app
        .try_state::<AppState>()
        .and_then(|state| load_config_sync(&state.home).ok())
        .map(|config| (config.close_behavior, config.language))
        .unwrap_or_else(|| ("quit".to_string(), "en".to_string()));
    match parse_close_action(&behavior) {
        CloseAction::Quit => {
            if active_install(app) {
                api.prevent_close();
                confirm_quit(app);
            } else {
                log(
                    app,
                    "window.close",
                    json!({ "action": "quit", "behavior": behavior }),
                );
            }
        }
        CloseAction::Minimize => {
            api.prevent_close();
            let _ = window.minimize();
            log(
                app,
                "window.close",
                json!({ "action": "minimize", "behavior": behavior }),
            );
        }
        CloseAction::Tray => {
            api.prevent_close();
            if ensure_tray(app, &language).is_ok() {
                let _ = window.hide();
                log(
                    app,
                    "window.close",
                    json!({ "action": "tray", "behavior": behavior }),
                );
            } else {
                let _ = window.minimize();
                log(
                    app,
                    "window.close",
                    json!({ "action": "minimizeFallback", "behavior": behavior }),
                );
            }
        }
    }
}
