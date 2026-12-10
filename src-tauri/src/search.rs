//! Find across a folder of notes. Only a folder the user picked in a native dialog can be
//! searched, and only .md/.txt/.html files inside it are read. Files with matches become
//! openable (the same rule as files picked in "Open").

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::Serialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::files::{allow, ext_of, key, DOC_EXTS};

const MAX_HITS: usize = 500;
const MAX_HITS_PER_FILE: usize = 25;
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_DEPTH: usize = 8;
const MAX_FILES: usize = 5000;

/// Folders the user has chosen to search.
#[derive(Default)]
pub struct Folders(pub(crate) Mutex<HashSet<String>>);

#[derive(Serialize)]
pub struct Hit {
    path: String,
    line: usize,
    text: String,
}

#[derive(Serialize, Default)]
pub struct SearchResult {
    hits: Vec<Hit>,
    /// Files that contain the text.
    files: usize,
    /// Files looked at.
    scanned: usize,
    truncated: bool,
}

/// Shows the native folder picker; the chosen folder may then be searched.
#[tauri::command]
pub async fn pick_folder(
    app: AppHandle,
    window: WebviewWindow,
    folders: State<'_, Folders>,
    start: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Choose a folder of notes to search");
    // Only where the dialog opens; picking is still up to the user.
    if let Some(dir) = start
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .and_then(|p| p.parent().map(Path::to_path_buf))
    {
        dialog = dialog.set_directory(dir);
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let p = picked.into_path().map_err(|e| e.to_string())?;
    folders.0.lock().unwrap().insert(key(&p));
    Ok(Some(p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn search_folder(
    app: AppHandle,
    folders: State<'_, Folders>,
    folder: String,
    query: String,
    case_sensitive: bool,
) -> Result<SearchResult, String> {
    let root = PathBuf::from(&folder);
    if !root.is_absolute() || !folders.0.lock().unwrap().contains(&key(&root)) {
        return Err("Choose the folder first".into());
    }
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(SearchResult::default());
    }
    let (result, files) = tauri::async_runtime::spawn_blocking(move || {
        let mut out = SearchResult::default();
        let mut files = Vec::new();
        let needle = if case_sensitive { query.clone() } else { query.to_lowercase() };
        walk(&root, 0, &needle, case_sensitive, &mut out, &mut files);
        (out, files)
    })
    .await
    .map_err(|e| e.to_string())?;
    for f in &files {
        allow(&app, f);
    }
    Ok(result)
}

fn walk(
    dir: &Path,
    depth: usize,
    needle: &str,
    cs: bool,
    out: &mut SearchResult,
    files: &mut Vec<PathBuf>,
) {
    if depth > MAX_DEPTH || out.truncated {
        return;
    }
    let Ok(read) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = read.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if out.truncated {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" || name == "target" {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() {
            walk(&path, depth + 1, needle, cs, out, files);
        } else if kind.is_file() && DOC_EXTS.contains(&ext_of(&path).as_str()) {
            if out.scanned >= MAX_FILES {
                out.truncated = true;
                return;
            }
            search_file(&path, needle, cs, out, files);
        }
    }
}

fn search_file(path: &Path, needle: &str, cs: bool, out: &mut SearchResult, files: &mut Vec<PathBuf>) {
    let Ok(meta) = fs::metadata(path) else { return };
    if meta.len() > MAX_FILE_BYTES {
        return;
    }
    let Ok(bytes) = fs::read(path) else { return };
    out.scanned += 1;
    let text = String::from_utf8_lossy(&bytes);
    let shown = path.to_string_lossy().to_string();
    let mut in_file = 0;
    for (i, line) in text.lines().enumerate() {
        let found = if cs {
            line.contains(needle)
        } else {
            line.to_lowercase().contains(needle)
        };
        if !found {
            continue;
        }
        if in_file == 0 {
            out.files += 1;
            files.push(path.to_path_buf());
        }
        in_file += 1;
        if out.hits.len() >= MAX_HITS {
            out.truncated = true;
            return;
        }
        out.hits.push(Hit {
            path: shown.clone(),
            line: i + 1,
            text: line.trim().chars().take(240).collect(),
        });
        if in_file >= MAX_HITS_PER_FILE {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_text_in_notes_only() {
        let root = std::env::temp_dir().join(format!("write-search-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("a.md"), "# Title\nHello World\nnothing\n").unwrap();
        fs::write(root.join("sub/b.txt"), "say hello again\nHELLO").unwrap();
        fs::write(root.join("c.rs"), "hello in code").unwrap(); // not a note
        fs::write(root.join(".hidden/d.md"), "hello hidden").unwrap(); // hidden folder

        let mut out = SearchResult::default();
        let mut files = Vec::new();
        walk(&root, 0, "hello", false, &mut out, &mut files);
        assert_eq!(out.files, 2);
        assert_eq!(out.hits.len(), 3);
        assert_eq!(out.hits[0].line, 2);
        assert!(!out.truncated);

        let mut out = SearchResult::default();
        walk(&root, 0, "Hello", true, &mut out, &mut Vec::new());
        assert_eq!(out.hits.len(), 1, "match case");
        let _ = fs::remove_dir_all(&root);
    }
}
