use crate::error::{AppError, AppResult};
use crate::native::native_labels;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::menu::{IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

static CURRENT_LANGUAGE: Mutex<String> = Mutex::new(String::new());
static ZOOM_PERCENT: AtomicU64 = AtomicU64::new(100);

fn map_err(error: tauri::Error) -> AppError {
    AppError::environment(error.to_string())
}

fn saved_language() -> String {
    CURRENT_LANGUAGE
        .lock()
        .map(|value| value.clone())
        .unwrap_or_else(|_| "en".to_string())
}

pub fn install_menu(app: &AppHandle, language: &str) -> AppResult<()> {
    if let Ok(mut current) = CURRENT_LANGUAGE.lock() {
        *current = language.to_string();
    }
    let labels = native_labels(language);
    let is_dev = cfg!(debug_assertions);

    let settings_item =
        MenuItem::with_id(app, "settings", labels.settings, true, Some("CmdOrCtrl+,"))
            .map_err(map_err)?;
    let file_sep_1 = PredefinedMenuItem::separator(app).map_err(map_err)?;
    let close_window =
        PredefinedMenuItem::close_window(app, Some(labels.close_window)).map_err(map_err)?;
    let file_sep_2 = PredefinedMenuItem::separator(app).map_err(map_err)?;
    let quit = MenuItem::with_id(app, "quit", labels.quit, true, None::<&str>).map_err(map_err)?;
    let file_items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![
        &settings_item,
        &file_sep_1,
        &close_window,
        &file_sep_2,
        &quit,
    ];
    let file_menu =
        Submenu::with_items(app, labels.menu_file, true, &file_items).map_err(map_err)?;

    let undo = PredefinedMenuItem::undo(app, Some(labels.undo)).map_err(map_err)?;
    let redo = PredefinedMenuItem::redo(app, Some(labels.redo)).map_err(map_err)?;
    let edit_sep_1 = PredefinedMenuItem::separator(app).map_err(map_err)?;
    let cut = PredefinedMenuItem::cut(app, Some(labels.cut)).map_err(map_err)?;
    let copy = PredefinedMenuItem::copy(app, Some(labels.copy)).map_err(map_err)?;
    let paste = PredefinedMenuItem::paste(app, Some(labels.paste)).map_err(map_err)?;
    let edit_sep_2 = PredefinedMenuItem::separator(app).map_err(map_err)?;
    let select_all =
        PredefinedMenuItem::select_all(app, Some(labels.select_all)).map_err(map_err)?;
    let edit_items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![
        &undo,
        &redo,
        &edit_sep_1,
        &cut,
        &copy,
        &paste,
        &edit_sep_2,
        &select_all,
    ];
    let edit_menu =
        Submenu::with_items(app, labels.menu_edit, true, &edit_items).map_err(map_err)?;

    let reload_item = MenuItem::with_id(app, "reload", labels.reload, true, Some("CmdOrCtrl+R"))
        .map_err(map_err)?;
    let force_reload_item = MenuItem::with_id(
        app,
        "forceReload",
        labels.force_reload,
        true,
        Some("CmdOrCtrl+Shift+R"),
    )
    .map_err(map_err)?;
    let devtools_item = MenuItem::with_id(
        app,
        "toggleDevTools",
        labels.toggle_devtools,
        true,
        Some("CmdOrCtrl+Shift+I"),
    )
    .map_err(map_err)?;
    let zoom_reset_item = MenuItem::with_id(
        app,
        "zoomReset",
        labels.reset_zoom,
        true,
        Some("CmdOrCtrl+0"),
    )
    .map_err(map_err)?;
    let zoom_in_item =
        MenuItem::with_id(app, "zoomIn", labels.zoom_in, true, Some("CmdOrCtrl+Plus"))
            .map_err(map_err)?;
    let zoom_out_item =
        MenuItem::with_id(app, "zoomOut", labels.zoom_out, true, Some("CmdOrCtrl+-"))
            .map_err(map_err)?;
    let view_sep = PredefinedMenuItem::separator(app).map_err(map_err)?;
    let fullscreen =
        PredefinedMenuItem::fullscreen(app, Some(labels.toggle_fullscreen)).map_err(map_err)?;
    let mut view_items: Vec<&dyn IsMenuItem<tauri::Wry>> = Vec::new();
    if is_dev {
        view_items.push(&reload_item);
        view_items.push(&force_reload_item);
        view_items.push(&devtools_item);
        view_items.push(&view_sep);
    }
    view_items.push(&zoom_reset_item);
    view_items.push(&zoom_in_item);
    view_items.push(&zoom_out_item);
    view_items.push(&view_sep);
    view_items.push(&fullscreen);
    let view_menu =
        Submenu::with_items(app, labels.menu_view, true, &view_items).map_err(map_err)?;

    let minimize = PredefinedMenuItem::minimize(app, Some(labels.minimize)).map_err(map_err)?;
    let close = PredefinedMenuItem::close_window(app, Some(labels.close)).map_err(map_err)?;
    let window_items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![&minimize, &close];
    let window_menu =
        Submenu::with_items(app, labels.menu_window, true, &window_items).map_err(map_err)?;

    let about_item =
        MenuItem::with_id(app, "about", labels.about, true, None::<&str>).map_err(map_err)?;
    let help_items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![&about_item];
    let help_menu =
        Submenu::with_items(app, labels.menu_help, true, &help_items).map_err(map_err)?;

    let top_items: Vec<&dyn IsMenuItem<tauri::Wry>> =
        vec![&file_menu, &edit_menu, &view_menu, &window_menu, &help_menu];
    let menu = Menu::with_items(app, &top_items).map_err(map_err)?;
    app.set_menu(menu).map_err(map_err)?;
    Ok(())
}

fn show_about(app: &AppHandle) {
    let language = saved_language();
    let labels = native_labels(&language);
    let version = app.package_info().version.to_string();
    let detail = labels.about_detail.replace("{version}", &version);
    app.dialog()
        .message(detail)
        .title(labels.about_title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCustom(labels.about_ok.to_string()))
        .show(|_| {});
}

fn set_zoom(app: &AppHandle, percent: u64) {
    let clamped = percent.clamp(50, 300);
    ZOOM_PERCENT.store(clamped, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_zoom(clamped as f64 / 100.0);
    }
}

pub fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    let menu_id = event.id().as_ref().to_string();
    if let Some(state) = app.try_state::<crate::commands::AppState>() {
        state.logger.log(
            "info",
            "menu.action",
            serde_json::json!({ "id": menu_id }),
            None,
        );
    }
    match event.id().as_ref() {
        "settings" => {
            let _ = app.emit("open-settings", ());
        }
        "quit" => crate::window_behavior::quit_with_guard(app),
        "about" => show_about(app),
        "reload" | "forceReload" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.reload();
            }
        }
        "toggleDevTools" =>
        {
            #[cfg(debug_assertions)]
            if let Some(window) = app.get_webview_window("main") {
                window.open_devtools();
            }
        }
        "zoomReset" => set_zoom(app, 100),
        "zoomIn" => {
            let current = ZOOM_PERCENT.load(Ordering::SeqCst);
            set_zoom(app, current + 10);
        }
        "zoomOut" => {
            let current = ZOOM_PERCENT.load(Ordering::SeqCst);
            set_zoom(app, current.saturating_sub(10));
        }
        _ => {}
    }
}
