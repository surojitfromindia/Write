//! Document IO. The front end never gets a general file-system API: it may only
//! read and write files the user picked in a native dialog, opened from the
//! recent list, or launched the app with. Everything else is refused.

use std::{
    collections::HashSet,
    fs,
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(crate) const DOC_EXTS: &[&str] = &["md", "markdown", "txt", "html", "htm"];
const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];
const MAX_DOC_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Default)]
pub struct Allowed(Mutex<HashSet<String>>);

pub(crate) fn key(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").to_lowercase()
}

fn has_parent_refs(p: &Path) -> bool {
    p.components().any(|c| matches!(c, Component::ParentDir))
}

pub(crate) fn ext_of(p: &Path) -> String {
    p.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

pub fn allow(app: &AppHandle, p: &Path) {
    if let Some(a) = app.try_state::<Allowed>() {
        a.0.lock().unwrap().insert(key(p));
    }
}

pub(crate) fn check(allowed: &State<Allowed>, p: &Path) -> Result<(), String> {
    if !p.is_absolute() || has_parent_refs(p) {
        return Err("Path is not allowed".into());
    }
    if allowed.0.lock().unwrap().contains(&key(p)) {
        Ok(())
    } else {
        Err("This file was not opened through Write".into())
    }
}

/// First command-line argument that names an existing document ("Open with", file association).
pub fn file_from_args<'a>(args: impl Iterator<Item = &'a String>) -> Option<PathBuf> {
    args.filter(|a| !a.starts_with('-'))
        .map(PathBuf::from)
        .find(|p| p.is_file() && DOC_EXTS.contains(&ext_of(p).as_str()))
        .map(|p| fs::canonicalize(&p).map(strip_unc).unwrap_or(p))
}

fn strip_unc(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => p,
    }
}

#[derive(Serialize)]
pub struct Doc {
    path: String,
    contents: String,
}

fn read_doc(app: &AppHandle, p: &Path) -> Result<Doc, String> {
    if !DOC_EXTS.contains(&ext_of(p).as_str()) {
        return Err("Write can open .md, .txt and .html files".into());
    }
    let meta = fs::metadata(p).map_err(|e| e.to_string())?;
    if meta.len() > MAX_DOC_BYTES {
        return Err("This file is too large to open".into());
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    let contents = String::from_utf8_lossy(&bytes)
        .trim_start_matches('\u{feff}')
        .to_string();
    let path = p.to_string_lossy().to_string();
    crate::recent::push(app, &path);
    Ok(Doc { path, contents })
}

#[tauri::command]
pub fn initial_file(app: AppHandle) -> Option<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // On macOS a file opened from Finder arrives as an event before the UI asks.
    let held = app.try_state::<Pending>().and_then(|s| {
        let mut s = s.0.lock().unwrap();
        s.ready = true;
        s.path.take()
    });
    let p = file_from_args(args.iter()).or(held)?;
    allow(&app, &p);
    Some(p.to_string_lossy().to_string())
}

/// A file macOS asked Write to open before the first window was ready for it.
#[derive(Default)]
pub struct Pending(pub Mutex<PendingState>);

#[derive(Default)]
pub struct PendingState {
    ready: bool,
    path: Option<PathBuf>,
}

/// Keeps `path` for `initial_file` if the UI hasn't started yet (returns true);
/// returns false once it has, so the caller routes the file to a window instead.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn hold_until_ready(app: &AppHandle, path: &Path) -> bool {
    let Some(state) = app.try_state::<Pending>() else { return false };
    let mut s = state.0.lock().unwrap();
    if s.ready {
        return false;
    }
    allow(app, path);
    s.path = Some(path.to_path_buf());
    true
}

#[tauri::command]
pub async fn open_dialog(app: AppHandle, window: WebviewWindow) -> Result<Option<Doc>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Open")
        .add_filter("Documents", DOC_EXTS)
        .add_filter("Markdown", &["md", "markdown"])
        .add_filter("Plain text", &["txt"])
        .add_filter("Web page", &["html", "htm"])
        .blocking_pick_file();
    let Some(fp) = picked else { return Ok(None) };
    let p = fp.into_path().map_err(|e| e.to_string())?;
    allow(&app, &p);
    read_doc(&app, &p).map(Some)
}

#[tauri::command]
pub fn read_document(app: AppHandle, allowed: State<Allowed>, path: String) -> Result<Doc, String> {
    let p = PathBuf::from(&path);
    check(&allowed, &p)?;
    read_doc(&app, &p)
}

#[tauri::command]
pub fn save_document(
    app: AppHandle,
    allowed: State<Allowed>,
    path: String,
    contents: String,
) -> Result<(), String> {
    let p = PathBuf::from(&path);
    check(&allowed, &p)?;
    if !DOC_EXTS.contains(&ext_of(&p).as_str()) {
        return Err("Unsupported file type".into());
    }
    // Write to a sibling temp file and rename, so a crash never leaves half a document.
    let tmp = p.with_extension(format!("{}.write-tmp", ext_of(&p)));
    fs::write(&tmp, contents.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    crate::recent::push(&app, &path);
    Ok(())
}

/// Shows the native "Save as" dialog and returns the chosen path (now writable).
#[tauri::command]
pub async fn pick_save_path(
    app: AppHandle,
    window: WebviewWindow,
    suggested: String,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Save as")
        .set_file_name(sanitize(&suggested, "md"))
        .add_filter("Markdown", &["md"])
        .add_filter("Plain text", &["txt"])
        .add_filter("Web page", &["html"])
        .blocking_save_file();
    let Some(fp) = picked else { return Ok(None) };
    let mut p = fp.into_path().map_err(|e| e.to_string())?;
    if !DOC_EXTS.contains(&ext_of(&p).as_str()) {
        p.set_extension("md");
    }
    allow(&app, &p);
    Ok(Some(p.to_string_lossy().to_string()))
}

/// Saves an exported binary (currently .docx) to a place the user picks.
#[tauri::command]
pub async fn export_binary(
    app: AppHandle,
    window: WebviewWindow,
    suggested: String,
    ext: String,
    data: String,
) -> Result<Option<String>, String> {
    let (label, ext) = match ext.as_str() {
        "docx" => ("Word document", "docx"),
        "html" => ("Web page", "html"),
        _ => return Err("Unsupported export format".into()),
    };
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export")
        .set_file_name(sanitize(&suggested, ext))
        .add_filter(label, &[ext])
        .blocking_save_file();
    let Some(fp) = picked else { return Ok(None) };
    let mut p = fp.into_path().map_err(|e| e.to_string())?;
    if ext_of(&p) != ext {
        p.set_extension(ext);
    }
    let bytes = B64.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    fs::write(&p, bytes).map_err(|e| e.to_string())?;
    Ok(Some(p.to_string_lossy().to_string()))
}

fn sanitize(name: &str, ext: &str) -> String {
    let base: String = name
        .chars()
        .map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .trim_end_matches('.')
        .chars()
        .take(80)
        .collect();
    let base = if base.is_empty() { "Untitled".to_string() } else { base };
    let stem = Path::new(&base)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or(base);
    format!("{stem}.{ext}")
}

#[derive(Serialize)]
pub struct Picked {
    ext: String,
    data: String,
}

#[tauri::command]
pub async fn pick_image(app: AppHandle, window: WebviewWindow) -> Result<Option<Picked>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Insert image")
        .add_filter("Images", IMAGE_EXTS)
        .blocking_pick_file();
    let Some(fp) = picked else { return Ok(None) };
    let p = fp.into_path().map_err(|e| e.to_string())?;
    let ext = ext_of(&p);
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("Unsupported image type".into());
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    Ok(Some(Picked { ext, data: B64.encode(bytes) }))
}

/// Writes an image into `assets/` next to the document; returns the relative path.
#[tauri::command]
pub fn save_asset(
    allowed: State<Allowed>,
    doc_path: String,
    ext: String,
    data: String,
) -> Result<String, String> {
    let doc = PathBuf::from(&doc_path);
    check(&allowed, &doc)?;
    let ext = ext.to_lowercase();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("Unsupported image type".into());
    }
    let dir = doc.parent().ok_or("Document has no folder")?.join("assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("image-{stamp}.{ext}");
    let bytes = B64.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(format!("assets/{name}"))
}

/// Reads an image referenced relative to the document, as a data URL.
#[tauri::command]
pub fn read_asset(allowed: State<Allowed>, doc_path: String, rel: String) -> Result<String, String> {
    let doc = PathBuf::from(&doc_path);
    check(&allowed, &doc)?;
    let rel_path = PathBuf::from(rel.replace('/', "\\"));
    if rel_path.is_absolute() || has_parent_refs(&rel_path) {
        return Err("Images must sit next to the document".into());
    }
    let p = doc.parent().ok_or("Document has no folder")?.join(rel_path);
    let ext = ext_of(&p);
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => return Err("Unsupported image type".into()),
    };
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    Ok(format!("data:{mime};base64,{}", B64.encode(bytes)))
}

/// Each window keeps its own drafts: `recovery.json` for main, `recovery-doc-2.json`…
fn recovery_file(app: &AppHandle, label: &str) -> PathBuf {
    if label == "main" {
        crate::data_dir(app).join("recovery.json")
    } else {
        let safe: String = label.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
        crate::data_dir(app).join(format!("recovery-{safe}.json"))
    }
}

#[tauri::command]
pub fn write_recovery(app: AppHandle, window: WebviewWindow, data: String) -> Result<(), String> {
    let f = recovery_file(&app, window.label());
    let tmp = f.with_extension("json.tmp");
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

/// Drafts from one recovery file: `{ v: 2, drafts: [...] }`, or a single old-style draft.
fn drafts_in(text: &str) -> Vec<serde_json::Value> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return vec![] };
    match v.get("drafts").and_then(|d| d.as_array()) {
        Some(list) => list.clone(),
        None if v.get("json").is_some() => vec![v],
        None => vec![],
    }
}

/// The main window collects every window's drafts (they all closed together);
/// other windows start empty.
#[tauri::command]
pub fn read_recovery(app: AppHandle, window: WebviewWindow) -> Option<String> {
    if window.label() != "main" {
        return None;
    }
    let dir = crate::data_dir(&app);
    let mut drafts = Vec::new();
    let mut others = Vec::new();
    for entry in fs::read_dir(&dir).ok()?.flatten() {
        let p = entry.path();
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let is_main = name == "recovery.json";
        if !(is_main || (name.starts_with("recovery-") && name.ends_with(".json"))) {
            continue;
        }
        if let Ok(text) = fs::read_to_string(&p) {
            drafts.extend(drafts_in(&text));
        }
        if !is_main {
            others.push(p);
        }
    }
    if drafts.is_empty() {
        return None;
    }
    // A recovered draft may point at a file; let it be saved again without a dialog.
    for d in &drafts {
        if let Some(p) = d.get("path").and_then(|p| p.as_str()) {
            let path = Path::new(p);
            if path.is_absolute() && DOC_EXTS.contains(&ext_of(path).as_str()) {
                allow(&app, path);
            }
        }
    }
    let merged = serde_json::json!({ "v": 2, "drafts": drafts }).to_string();
    // Main now owns these drafts: keep them in its own file, drop the others.
    let _ = fs::write(recovery_file(&app, "main"), &merged);
    for p in others {
        let _ = fs::remove_file(p);
    }
    Some(merged)
}

#[tauri::command]
pub fn clear_recovery(app: AppHandle, window: WebviewWindow) {
    let _ = fs::remove_file(recovery_file(&app, window.label()));
}
