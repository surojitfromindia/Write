//! The library: journals, notebooks and books that Write keeps for the user in a
//! visible folder (`~/Documents/Write`), so nobody has to pick file names or places.
//!
//! ```text
//! Write/
//!   Journal/            .collection.json {kind:"journal"}   2026/12/2026-12-10.md
//!   Journals/<name>/    more journals
//!   Notebooks/<name>/   .collection.json {kind:"notebook"}  <title>.md
//!   Books/<name>/       .collection.json {kind:"book", order:[...]}  <chapter>.md
//!   .trash/             deleted things are moved here, never removed
//! ```
//!
//! The library root is also registered as a notes folder, so scanning, links, tags
//! and folder search work on it unchanged. Every command here only touches paths
//! inside the root.

use std::{
    collections::HashSet,
    fs,
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::files::{allow, key};
use crate::search::Folders;

const META: &str = ".collection.json";
const KINDS: &[&str] = &["journal", "notebook", "book"];
const MAX_NAME: usize = 80;

#[derive(Default)]
pub struct Library {
    root: Mutex<Option<PathBuf>>,
    /// Paths handed out for new pages that have not been written yet.
    reserved: Mutex<HashSet<String>>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
struct Meta {
    kind: String,
    #[serde(default)]
    created: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    order: Vec<String>,
}

#[derive(Serialize)]
pub struct Collection {
    dir: String,
    kind: String,
    title: String,
    created: u64,
    /// Book chapters, by file name.
    order: Vec<String>,
}

#[derive(Serialize)]
pub struct EntryPath {
    path: String,
    exists: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn read_meta(dir: &Path) -> Option<Meta> {
    let m: Meta = serde_json::from_str(&fs::read_to_string(dir.join(META)).ok()?).ok()?;
    KINDS.contains(&m.kind.as_str()).then_some(m)
}

fn write_meta(dir: &Path, meta: &Meta) -> Result<(), String> {
    let json = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    fs::write(dir.join(META), json).map_err(|e| e.to_string())
}

/// Lets the user's own words become a file or folder name.
fn safe_name(title: &str) -> Result<String, String> {
    let cleaned: String = title
        .chars()
        .map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { ' ' } else { c })
        .collect();
    let mut name = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > MAX_NAME {
        name = name.chars().take(MAX_NAME).collect::<String>().trim_end().to_string();
    }
    let name = name.trim_end_matches(['.', ' ']).trim_start_matches('.').to_string();
    if name.is_empty() {
        return Err("Give it a name".into());
    }
    Ok(name)
}

/// `base`, or `base 2`, `base 3`… — the first name in `dir` that `free` accepts.
fn unique(dir: &Path, base: &str, ext: &str, free: impl Fn(&Path) -> bool) -> PathBuf {
    let make = |n: usize| {
        let stem = if n == 1 { base.to_string() } else { format!("{base} {n}") };
        dir.join(if ext.is_empty() { stem } else { format!("{stem}.{ext}") })
    };
    (1..).map(make).find(|p| free(p)).unwrap()
}

fn root(lib: &State<Library>) -> Result<PathBuf, String> {
    lib.root.lock().unwrap().clone().ok_or_else(|| "The library isn’t open yet".into())
}

/// `p` as a path strictly inside the library root.
fn inside(lib: &State<Library>, p: &str) -> Result<(PathBuf, PathBuf), String> {
    let root = root(lib)?;
    let p = PathBuf::from(p);
    if !p.is_absolute() || p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Path is not allowed".into());
    }
    let rk = key(&root);
    let pk = key(&p);
    if !pk.starts_with(&(rk.trim_end_matches('\\').to_string() + "\\")) {
        return Err("That isn’t in the library".into());
    }
    Ok((root, p))
}

/// A collection folder (one with a `.collection.json`) inside the library.
fn collection(lib: &State<Library>, dir: &str) -> Result<(PathBuf, Meta), String> {
    let (_, d) = inside(lib, dir)?;
    let meta = read_meta(&d).ok_or("That collection is no longer there")?;
    Ok((d, meta))
}

/// The collection a file belongs to: the nearest parent with a meta file.
fn owner(root: &Path, file: &Path) -> Option<(PathBuf, Meta)> {
    let mut dir = file.parent()?;
    while dir.starts_with(root) && dir != root {
        if let Some(m) = read_meta(dir) {
            return Some((dir.to_path_buf(), m));
        }
        dir = dir.parent()?;
    }
    None
}

fn make_collection(dir: &Path, kind: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    write_meta(dir, &Meta { kind: kind.into(), created: now_ms(), order: vec![] })
}

fn container(kind: &str) -> &'static str {
    match kind {
        "journal" => "Journals",
        "notebook" => "Notebooks",
        _ => "Books",
    }
}

/// Moves the version history kept for `from` (and, for a folder, every file in it) to `to`.
fn move_versions(app: &AppHandle, from: &Path, to: &Path) {
    if to.is_dir() {
        let Ok(read) = fs::read_dir(to) else { return };
        for e in read.flatten() {
            let name = e.file_name();
            move_versions(app, &from.join(&name), &to.join(&name));
        }
        return;
    }
    let (a, b) = (crate::versions::dir_for(app, from), crate::versions::dir_for(app, to));
    if a.is_dir() && !b.exists() {
        let _ = fs::rename(a, b);
    }
}

/// Makes every document under `p` openable (after a rename of a folder).
fn allow_all(app: &AppHandle, p: &Path) {
    if p.is_dir() {
        for e in fs::read_dir(p).into_iter().flatten().flatten() {
            allow_all(app, &e.path());
        }
    } else {
        allow(app, p);
    }
}

fn s(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

// ── Commands ─────────────────────────────────────────────────────────────

/// Finds (or makes) the library folder, with a default journal, and opens it as a notes folder.
#[tauri::command]
pub fn library_root(app: AppHandle, lib: State<Library>, folders: State<Folders>) -> Result<String, String> {
    let preferred = app.path().document_dir().ok().map(|d| d.join("Write"));
    let fallback = crate::data_dir(&app).join("Library");
    let root = preferred
        .into_iter()
        .chain(std::iter::once(fallback))
        .find(|d| fs::create_dir_all(d).is_ok() && d.is_dir())
        .ok_or("Couldn’t make the library folder")?;
    let has_journal = fs::read_dir(&root)
        .into_iter()
        .flatten()
        .flatten()
        .any(|e| read_meta(&e.path()).is_some_and(|m| m.kind == "journal"));
    if !has_journal {
        make_collection(&root.join("Journal"), "journal")?;
    }
    folders.0.lock().unwrap().insert(key(&root));
    *lib.root.lock().unwrap() = Some(root.clone());
    Ok(s(&root))
}

/// Every journal, notebook and book in the library.
#[tauri::command]
pub fn list_collections(lib: State<Library>) -> Result<Vec<Collection>, String> {
    let root = root(&lib)?;
    let mut dirs: Vec<PathBuf> = vec![];
    let mut push_children = |d: &Path| {
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() && !e.file_name().to_string_lossy().starts_with('.') {
                dirs.push(p);
            }
        }
    };
    push_children(&root);
    for c in ["Journals", "Notebooks", "Books"] {
        push_children(&root.join(c));
    }
    let mut out: Vec<Collection> = dirs
        .into_iter()
        .filter_map(|d| {
            let m = read_meta(&d)?;
            Some(Collection {
                title: d.file_name()?.to_string_lossy().to_string(),
                dir: s(&d),
                kind: m.kind,
                created: m.created,
                order: m.order,
            })
        })
        .collect();
    out.sort_by(|a, b| a.created.cmp(&b.created).then(a.title.to_lowercase().cmp(&b.title.to_lowercase())));
    Ok(out)
}

#[tauri::command]
pub fn create_collection(lib: State<Library>, kind: String, title: String) -> Result<String, String> {
    if !KINDS.contains(&kind.as_str()) {
        return Err("Unknown kind of collection".into());
    }
    let root = root(&lib)?;
    let parent = root.join(container(&kind));
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let dir = unique(&parent, &safe_name(&title)?, "", |p| !p.exists());
    make_collection(&dir, &kind)?;
    Ok(s(&dir))
}

/// Renames a collection's folder; returns its new path.
#[tauri::command]
pub fn rename_collection(app: AppHandle, lib: State<Library>, dir: String, title: String) -> Result<String, String> {
    let (d, _) = collection(&lib, &dir)?;
    let name = safe_name(&title)?;
    let parent = d.parent().ok_or("Can’t rename that")?;
    // The folder's own name counts as free, so a change of letter case works too.
    let to = unique(parent, &name, "", |p| key(p) == key(&d) || !p.exists());
    if to == d {
        return Ok(dir);
    }
    fs::rename(&d, &to).map_err(|e| e.to_string())?;
    move_versions(&app, &d, &to);
    allow_all(&app, &to);
    Ok(s(&to))
}

/// Where a journal's entry for `date` (YYYY-MM-DD) lives. Nothing is written until the first save.
#[tauri::command]
pub fn journal_path(app: AppHandle, lib: State<Library>, dir: String, date: String) -> Result<EntryPath, String> {
    let (d, meta) = collection(&lib, &dir)?;
    if meta.kind != "journal" {
        return Err("That isn’t a journal".into());
    }
    let ok = date.len() == 10
        && date.char_indices().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
    if !ok {
        return Err("Bad date".into());
    }
    let month = d.join(&date[..4]).join(&date[5..7]);
    fs::create_dir_all(&month).map_err(|e| e.to_string())?;
    let p = month.join(format!("{date}.md"));
    allow(&app, &p);
    Ok(EntryPath { exists: p.is_file(), path: s(&p) })
}

/// A fresh "Untitled" path for a new page or chapter. Nothing is written until the first save.
#[tauri::command]
pub fn new_entry_path(app: AppHandle, lib: State<Library>, dir: String) -> Result<String, String> {
    let (d, _) = collection(&lib, &dir)?;
    let mut reserved = lib.reserved.lock().unwrap();
    let p = unique(&d, "Untitled", "md", |p| !p.exists() && !reserved.contains(&key(p)));
    reserved.insert(key(&p));
    allow(&app, &p);
    Ok(s(&p))
}

/// Renames a page or chapter after its title. Returns the new path (or the same one).
#[tauri::command]
pub fn rename_entry(app: AppHandle, lib: State<Library>, path: String, title: String) -> Result<String, String> {
    let (root, p) = inside(&lib, &path)?;
    if !p.is_file() {
        return Err("Save it first".into());
    }
    let name = safe_name(&title)?;
    let dir = p.parent().ok_or("Can’t rename that")?;
    // Its own name counts as free: "Pricing 2" titled "Pricing" stays put while "Pricing" exists.
    let to = unique(dir, &name, "md", |c| key(c) == key(&p) || !c.exists());
    if to == p {
        return Ok(path);
    }
    fs::rename(&p, &to).map_err(|e| e.to_string())?;
    lib.reserved.lock().unwrap().remove(&key(&p));
    move_versions(&app, &p, &to);
    allow(&app, &to);
    if let Some((cdir, mut meta)) = owner(&root, &to) {
        if meta.kind == "book" {
            let old = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let new = to.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            if let Some(slot) = meta.order.iter_mut().find(|x| **x == old) {
                *slot = new;
            } else {
                meta.order.push(new);
            }
            write_meta(&cdir, &meta)?;
        }
    }
    Ok(s(&to))
}

/// Sets the order of a book's chapters (file names).
#[tauri::command]
pub fn set_book_order(lib: State<Library>, dir: String, order: Vec<String>) -> Result<(), String> {
    let (d, mut meta) = collection(&lib, &dir)?;
    if meta.kind != "book" {
        return Err("That isn’t a book".into());
    }
    meta.order = order
        .into_iter()
        .filter(|n| !n.contains(['/', '\\']) && !n.starts_with('.'))
        .collect();
    write_meta(&d, &meta)
}

/// Moves a page or a whole collection into the library's `.trash` folder.
#[tauri::command]
pub fn trash(lib: State<Library>, path: String) -> Result<(), String> {
    let (root, p) = inside(&lib, &path)?;
    if !p.exists() {
        return Ok(());
    }
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).ok_or("Can’t delete that")?;
    let bin = root.join(".trash");
    fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    let book = if p.is_file() { owner(&root, &p) } else { None };
    fs::rename(&p, bin.join(format!("{}-{name}", now_ms()))).map_err(|e| e.to_string())?;
    if let Some((cdir, mut meta)) = book {
        if meta.kind == "book" {
            meta.order.retain(|x| *x != name);
            write_meta(&cdir, &meta)?;
        }
    }
    Ok(())
}

/// Lets a library document be saved again after a restart, before it was ever written
/// (a recovered draft of a new entry). Only Markdown files inside the library qualify.
#[tauri::command]
pub fn allow_library_path(app: AppHandle, lib: State<Library>, path: String) -> Result<(), String> {
    let (_, p) = inside(&lib, &path)?;
    if crate::files::ext_of(&p) != "md" || !p.parent().is_some_and(Path::is_dir) {
        return Err("Path is not allowed".into());
    }
    allow(&app, &p);
    Ok(())
}

/// Shows a library file or folder in Finder / Explorer.
#[tauri::command]
pub fn reveal_in_library(lib: State<Library>, path: Option<String>) -> Result<(), String> {
    let p = match path {
        Some(p) => inside(&lib, &p)?.1,
        None => root(&lib)?,
    };
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg("-R").arg(&p).spawn();
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(format!("/select,{}", p.display())).spawn();
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(p.parent().unwrap_or(&p)).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(safe_name("  My: novel / part*1 ").unwrap(), "My novel part 1");
        assert_eq!(safe_name("...hidden.").unwrap(), "hidden");
        assert!(safe_name(" / ").is_err());
        assert_eq!(safe_name(&"x".repeat(200)).unwrap().len(), MAX_NAME);
    }
}
