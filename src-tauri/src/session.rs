//! The open tabs, so they come back on the next launch. Only files that Write was
//! already allowed to open are recorded, and they are re-allowed at startup.

use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::files::{check, Allowed};

#[derive(Serialize, Deserialize, Default)]
pub struct Session {
    paths: Vec<String>,
    active: usize,
    /// Split view (pane sizes and which tabs are in which pane). Indexes into
    /// `paths`, so it is dropped whenever a path is.
    #[serde(default)]
    layout: Option<serde_json::Value>,
}

fn file(app: &AppHandle) -> std::path::PathBuf {
    crate::data_dir(app).join("session.json")
}

pub fn load(app: &AppHandle) -> Session {
    fs::read_to_string(file(app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Paths to allow at startup (only ones that still exist).
pub fn paths(app: &AppHandle) -> Vec<String> {
    load(app)
        .paths
        .into_iter()
        .filter(|p| std::path::Path::new(p).is_file())
        .collect()
}

#[tauri::command]
pub fn get_session(app: AppHandle) -> Session {
    let s = load(&app);
    let before = s.paths.len();
    let paths: Vec<String> = s.paths.into_iter().filter(|p| std::path::Path::new(p).is_file()).collect();
    let active = s.active.min(paths.len().saturating_sub(1));
    let layout = if paths.len() == before { s.layout } else { None };
    Session { paths, active, layout }
}

#[tauri::command]
pub fn set_session(
    app: AppHandle,
    window: tauri::WebviewWindow,
    allowed: State<Allowed>,
    paths: Vec<String>,
    active: usize,
    layout: Option<serde_json::Value>,
) {
    // The main window's tabs are the session; extra windows are not restored.
    if window.label() != "main" {
        return;
    }
    let before = paths.len();
    let paths: Vec<String> = paths
        .into_iter()
        .filter(|p| check(&allowed, &PathBuf::from(p)).is_ok())
        .take(50)
        .collect();
    let layout = if paths.len() == before { layout.filter(|l| l.is_object()) } else { None };
    if let Ok(json) = serde_json::to_string(&Session { paths, active, layout }) {
        let _ = fs::write(file(&app), json);
    }
}
