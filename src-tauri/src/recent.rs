use std::fs;

use tauri::AppHandle;

const MAX_RECENT: usize = 10;

fn file(app: &AppHandle) -> std::path::PathBuf {
    crate::data_dir(app).join("recent.json")
}

pub fn load(app: &AppHandle) -> Vec<String> {
    fs::read_to_string(file(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

fn store(app: &AppHandle, list: &[String]) {
    if let Ok(json) = serde_json::to_string_pretty(list) {
        let _ = fs::write(file(app), json);
    }
}

/// Moves `path` to the top of the recent list.
pub fn push(app: &AppHandle, path: &str) {
    let mut list = load(app);
    list.retain(|p| !p.eq_ignore_ascii_case(path));
    list.insert(0, path.to_string());
    list.truncate(MAX_RECENT);
    store(app, &list);
}

/// Recent files that still exist on disk, most recent first.
#[tauri::command]
pub fn recent_files(app: AppHandle) -> Vec<String> {
    load(&app)
        .into_iter()
        .filter(|p| std::path::Path::new(p).is_file())
        .collect()
}

#[tauri::command]
pub fn clear_recent(app: AppHandle) {
    store(&app, &[]);
}

// ── Pinned documents: kept at the top of the recent list ──────────────────────
const MAX_PINNED: usize = 12;

fn pins_file(app: &AppHandle) -> std::path::PathBuf {
    crate::data_dir(app).join("pinned.json")
}

pub fn load_pinned(app: &AppHandle) -> Vec<String> {
    fs::read_to_string(pins_file(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

/// Pinned files that still exist on disk, in the order they were pinned.
#[tauri::command]
pub fn pinned_files(app: AppHandle) -> Vec<String> {
    load_pinned(&app)
        .into_iter()
        .filter(|p| std::path::Path::new(p).is_file())
        .collect()
}

/// Pins or unpins a file Write already has open. Returns the new list.
#[tauri::command]
pub fn set_pinned(
    app: AppHandle,
    allowed: tauri::State<crate::files::Allowed>,
    path: String,
    pinned: bool,
) -> Result<Vec<String>, String> {
    let mut list = load_pinned(&app);
    list.retain(|p| !p.eq_ignore_ascii_case(&path));
    if pinned {
        crate::files::check(&allowed, std::path::Path::new(&path))?;
        if list.len() >= MAX_PINNED {
            return Err(format!("You can pin up to {MAX_PINNED} documents"));
        }
        list.push(path);
    }
    let json = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    fs::write(pins_file(&app), json).map_err(|e| e.to_string())?;
    Ok(list.into_iter().filter(|p| std::path::Path::new(p).is_file()).collect())
}
