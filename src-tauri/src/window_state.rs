//! Remembers the main window's size, position and maximised state between runs.

use std::{fs, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Window, WindowEvent,
};

#[derive(Clone, Copy, Serialize, Deserialize, Debug)]
pub struct WinState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

#[derive(Default)]
pub struct Tracker(Mutex<Option<WinState>>);

fn file(app: &AppHandle) -> std::path::PathBuf {
    crate::data_dir(app).join("window.json")
}

pub fn restore(app: &AppHandle, w: &WebviewWindow) {
    let Some(state) = fs::read_to_string(file(app))
        .ok()
        .and_then(|s| serde_json::from_str::<WinState>(&s).ok())
    else {
        let _ = w.center();
        return;
    };

    // Only restore the position if the window's title bar lands on a monitor.
    let on_screen = w
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|m| {
            let p = m.position();
            let s = m.size();
            let (tx, ty) = (state.x + 60, state.y + 20);
            tx >= p.x && ty >= p.y && tx < p.x + s.width as i32 && ty < p.y + s.height as i32
        });

    let width = state.width.max(760);
    let height = state.height.max(520);
    let _ = w.set_size(PhysicalSize::new(width, height));
    if on_screen {
        let _ = w.set_position(PhysicalPosition::new(state.x, state.y));
    } else {
        let _ = w.center();
    }
    if state.maximized {
        let _ = w.maximize();
    }
    if let Some(t) = app.try_state::<Tracker>() {
        *t.0.lock().unwrap() = Some(state);
    }
}

fn record(window: &Window) {
    let Some(t) = window.try_state::<Tracker>() else { return };
    let mut guard = t.0.lock().unwrap();
    let maximized = window.is_maximized().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if minimized {
        return;
    }
    let mut next = guard.unwrap_or(WinState { x: 0, y: 0, width: 1280, height: 800, maximized });
    next.maximized = maximized;
    if !maximized {
        if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
            next.x = pos.x;
            next.y = pos.y;
            next.width = size.width;
            next.height = size.height;
        }
    }
    *guard = Some(next);
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => record(window),
        WindowEvent::Destroyed => {
            let app = window.app_handle();
            if let Some(t) = window.try_state::<Tracker>() {
                if let Some(state) = *t.0.lock().unwrap() {
                    if let Ok(json) = serde_json::to_string(&state) {
                        let _ = fs::write(file(app), json);
                    }
                }
            }
        }
        _ => {}
    }
}
