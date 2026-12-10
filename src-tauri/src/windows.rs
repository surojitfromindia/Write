//! Extra windows ("New window"): `doc-2`, `doc-3`… running the same front end.
//! Windows Snap puts two side by side. Also tracks the last focused window, so a
//! file opened from Explorer goes to the window the user was working in.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Default)]
pub struct LastFocused(pub Mutex<String>);

/// The window that should receive a file opened from outside.
pub fn target(app: &AppHandle) -> Option<WebviewWindow> {
    let last = app.try_state::<LastFocused>().map(|s| s.0.lock().unwrap().clone());
    last.and_then(|l| app.get_webview_window(&l))
        .or_else(|| app.get_webview_window("main"))
        .or_else(|| app.webview_windows().into_values().next())
}

#[tauri::command]
pub async fn new_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let n = (2..).find(|n| app.get_webview_window(&format!("doc-{n}")).is_none()).unwrap_or(2);
    let label = format!("doc-{n}");
    let b = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title("Write")
        .inner_size(1100.0, 760.0)
        .min_inner_size(760.0, 520.0);
    // Windows: Write draws its own title bar and buttons. macOS: keep the
    // native frame (full screen, Zoom) but hide its red/yellow/green buttons;
    // Write draws larger ones in its title bar.
    #[cfg(not(target_os = "macos"))]
    let b = b.decorations(false);
    #[cfg(target_os = "macos")]
    let b = b
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 16.0));
    let w = b
        .shadow(true)
        .resizable(true)
        .visible(false) // the front end shows it on its first frame
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(false)
        .build()
        .map_err(|e| e.to_string())?;

    // Cascade from the window it was opened from (unless that one is maximised).
    let maximized = window.is_maximized().unwrap_or(false);
    match (window.outer_position(), window.inner_size()) {
        (Ok(pos), Ok(size)) if !maximized => {
            let step = (32.0 * window.scale_factor().unwrap_or(1.0)) as i32;
            let _ = w.set_size(size);
            let _ = w.set_position(tauri::PhysicalPosition::new(pos.x + step, pos.y + step));
        }
        _ => {
            let _ = w.center();
        }
    }
    let look = crate::saved_look(&app, &w);
    let _ = w.set_background_color(Some(look.surface()));
    crate::set_native_border(&w, look);
    crate::hide_traffic_lights(&w);
    Ok(())
}

/// Which files each window has open (lowercased), so one file is only ever
/// edited in one window: two windows saving it would overwrite each other.
#[derive(Default)]
pub struct OpenPaths(pub Mutex<HashMap<String, Vec<String>>>);

fn norm(p: &str) -> String {
    p.to_lowercase()
}

/// The window (other than `except`) that has `path` open.
pub fn holder(app: &AppHandle, path: &str, except: Option<&str>) -> Option<WebviewWindow> {
    let key = norm(path);
    let state = app.try_state::<OpenPaths>()?;
    let label = state
        .0
        .lock()
        .unwrap()
        .iter()
        .find(|(label, paths)| Some(label.as_str()) != except && paths.contains(&key))
        .map(|(label, _)| label.clone())?;
    app.get_webview_window(&label)
}

pub fn forget(app: &AppHandle, label: &str) {
    if let Some(s) = app.try_state::<OpenPaths>() {
        s.0.lock().unwrap().remove(label);
    }
}

/// The front end reports its tabs' files whenever they change.
#[tauri::command]
pub fn set_open_paths(window: WebviewWindow, state: State<OpenPaths>, paths: Vec<String>) {
    let list = paths.iter().map(|p| norm(p)).collect();
    state.0.lock().unwrap().insert(window.label().to_string(), list);
}

/// If another window has `path` open, brings that window forward on that tab
/// and returns true; the caller then does not open the file itself.
#[tauri::command]
pub fn focus_open_path(app: AppHandle, window: WebviewWindow, path: String) -> bool {
    let Some(w) = holder(&app, &path, Some(window.label())) else { return false };
    let _ = app.emit_to(w.label(), "open-file", path);
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    true
}
