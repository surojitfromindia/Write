//! An open folder of notes: the sidebar's file list, [[wiki links]], backlinks and #tags.
//! Only a folder the user picked in the native dialog can be opened. It is remembered
//! (like the recent list) so it comes back on the next launch. The .md/.txt/.html files
//! inside it become openable; nothing else in it is read.

use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::files::{allow, ext_of, key, DOC_EXTS};
use crate::search::Folders;

const MAX_DEPTH: usize = 8;
const MAX_FILES: usize = 5000;
/// Larger files are listed but not read for links and tags.
const MAX_INDEX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINKS_PER_FILE: usize = 500;
const MAX_TAGS_PER_FILE: usize = 200;

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    folder: Option<String>,
}

fn file(app: &AppHandle) -> PathBuf {
    crate::data_dir(app).join("folder.json")
}

fn load(app: &AppHandle) -> Option<String> {
    fs::read_to_string(file(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Saved>(&s).ok())
        .and_then(|s| s.folder)
        .filter(|f| Path::new(f).is_absolute() && Path::new(f).is_dir())
}

fn store(app: &AppHandle, folder: Option<&str>) {
    let saved = Saved { folder: folder.map(str::to_string) };
    if let Ok(json) = serde_json::to_string_pretty(&saved) {
        let _ = fs::write(file(app), json);
    }
}

/// At startup: the folder opened last time may be listed again without a dialog.
pub fn restore(app: &AppHandle) {
    if let (Some(f), Some(folders)) = (load(app), app.try_state::<Folders>()) {
        folders.0.lock().unwrap().insert(key(Path::new(&f)));
    }
}

fn check_folder(folders: &State<Folders>, folder: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(folder);
    if !root.is_absolute() || !folders.0.lock().unwrap().contains(&key(&root)) {
        return Err("Open the folder first".into());
    }
    if !root.is_dir() {
        return Err("The folder is no longer there".into());
    }
    Ok(root)
}

/// Shows the native folder picker and remembers the folder as the open one.
#[tauri::command]
pub async fn open_folder(
    app: AppHandle,
    window: WebviewWindow,
    folders: State<'_, Folders>,
    start: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_parent(&window).set_title("Open folder");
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
    let s = p.to_string_lossy().to_string();
    store(&app, Some(&s));
    Ok(Some(s))
}

/// The folder that is open, if any (and it still exists).
#[tauri::command]
pub fn current_folder(app: AppHandle, folders: State<Folders>) -> Option<String> {
    load(&app).filter(|f| folders.0.lock().unwrap().contains(&key(Path::new(f))))
}

#[tauri::command]
pub fn close_folder(app: AppHandle) {
    store(&app, None);
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Link {
    /// What is inside [[…]] before any `|alias` or `#heading`.
    target: String,
    line: usize,
    /// The line, trimmed, for the backlinks list.
    text: String,
}

#[derive(Serialize)]
pub struct Note {
    path: String,
    /// Path inside the folder, with `/` separators.
    rel: String,
    /// Unix time in ms.
    modified: u64,
    links: Vec<Link>,
    tags: Vec<String>,
    /// The first words of the note's text, for the sidebar's previews.
    excerpt: String,
}

#[derive(Serialize, Default)]
pub struct FolderIndex {
    notes: Vec<Note>,
    truncated: bool,
}

/// Lists every note in the folder with the links and tags it contains.
#[tauri::command]
pub async fn scan_folder(
    app: AppHandle,
    folders: State<'_, Folders>,
    folder: String,
) -> Result<FolderIndex, String> {
    let root = check_folder(&folders, &folder)?;
    let index = tauri::async_runtime::spawn_blocking(move || {
        let mut out = FolderIndex::default();
        walk(&root, &root, 0, &mut out);
        out
    })
    .await
    .map_err(|e| e.to_string())?;
    for n in &index.notes {
        allow(&app, Path::new(&n.path));
    }
    Ok(index)
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut FolderIndex) {
    if depth > MAX_DEPTH || out.truncated {
        return;
    }
    let Ok(read) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = read.flatten().collect();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    for entry in entries {
        if out.truncated {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" || name == "target" || name == "assets" {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() {
            walk(root, &path, depth + 1, out);
        } else if kind.is_file() && DOC_EXTS.contains(&ext_of(&path).as_str()) {
            if out.notes.len() >= MAX_FILES {
                out.truncated = true;
                return;
            }
            out.notes.push(index_file(root, &path));
        }
    }
}

fn index_file(root: &Path, path: &Path) -> Note {
    let meta = fs::metadata(path).ok();
    let modified = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let rel = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    let text = match meta {
        Some(m) if m.len() <= MAX_INDEX_BYTES => fs::read(path).map(|b| String::from_utf8_lossy(&b).to_string()).ok(),
        _ => None,
    };
    let (links, tags) = text.as_deref().map(scan_text).unwrap_or_default();
    let excerpt = text.as_deref().map(|t| excerpt_of(t, ext_of(path) == "html" || ext_of(path) == "htm")).unwrap_or_default();
    Note { path: path.to_string_lossy().to_string(), rel, modified, links, tags, excerpt }
}

/// Finds [[links]] and #tags, outside fenced code blocks and `inline code`.
fn scan_text(text: &str) -> (Vec<Link>, Vec<String>) {
    let mut links = Vec::new();
    let mut tags: Vec<String> = Vec::new();
    let mut fence: Option<&str> = None;
    for (i, raw) in text.lines().enumerate() {
        let t = raw.trim_start();
        if let Some(f) = fence {
            if t.starts_with(f) {
                fence = None;
            }
            continue;
        }
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = Some(&t[..3]);
            continue;
        }
        // Older saves escaped the brackets: \[\[note\]\].
        let line = raw.replace("\\[", "[").replace("\\]", "]");
        let prose = without_code_spans(&line);
        if links.len() < MAX_LINKS_PER_FILE {
            for target in wiki_targets(&prose) {
                links.push(Link {
                    target,
                    line: i + 1,
                    text: line.trim().chars().take(200).collect(),
                });
            }
        }
        if tags.len() < MAX_TAGS_PER_FILE {
            for tag in line_tags(&prose) {
                if !tags.iter().any(|x| x.eq_ignore_ascii_case(&tag)) {
                    tags.push(tag);
                }
            }
        }
    }
    (links, tags)
}

const EXCERPT_CHARS: usize = 180;

/// The opening prose of a note, without its title line and Markdown punctuation.
fn excerpt_of(text: &str, html: bool) -> String {
    let plain;
    let text = if html {
        // Tags out, roughly: good enough for a two-line preview.
        let mut out = String::with_capacity(text.len().min(20_000));
        let mut inside = false;
        for c in text.chars().take(20_000) {
            match c {
                '<' => inside = true,
                '>' => {
                    inside = false;
                    out.push('\n');
                }
                _ if !inside => out.push(c),
                _ => {}
            }
        }
        plain = out;
        plain.as_str()
    } else {
        text
    };
    let mut out = String::new();
    let mut fence = false;
    let mut first = true;
    for raw in text.lines() {
        let t = raw.trim();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence || t.is_empty() || t == "---" || t == "***" || t.starts_with("[^") || t.eq_ignore_ascii_case("[toc]") || t.starts_with("$$") || t.starts_with('|') {
            continue;
        }
        // The first line is the title the row already shows.
        if first {
            first = false;
            if !html || t.len() < 120 {
                continue;
            }
        }
        if t.starts_with('#') && t.trim_start_matches('#').starts_with(' ') {
            continue;
        }
        let t = t
            .trim_start_matches(|c: char| c == '>' || c == ' ')
            .trim_start_matches("[!NOTE]").trim_start_matches("[!TIP]").trim_start_matches("[!IMPORTANT]").trim_start_matches("[!WARNING]").trim_start_matches("[!CAUTION]")
            .trim_start_matches("- [ ] ").trim_start_matches("- [x] ")
            .trim_start_matches("- ").trim_start_matches("* ").trim_start_matches("+ ");
        let t = t.trim_start_matches(|c: char| c.is_ascii_digit()).trim_start_matches(". ");
        if t.starts_with("![") {
            continue;
        }
        let mut clean = String::with_capacity(t.len());
        let mut chars = t.chars().peekable();
        while let Some(c) = chars.next() {
            match c {
                '*' | '_' | '`' | '~' | '=' | '[' => {}
                ']' => {
                    // [text](url): keep the text, drop the url.
                    if chars.peek() == Some(&'(') {
                        for d in chars.by_ref() {
                            if d == ')' {
                                break;
                            }
                        }
                    }
                }
                _ => clean.push(c),
            }
        }
        let clean = clean.trim();
        if clean.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(clean);
        if out.chars().count() >= EXCERPT_CHARS {
            break;
        }
    }
    let mut cut: String = out.chars().take(EXCERPT_CHARS).collect();
    if out.chars().count() > EXCERPT_CHARS {
        cut = cut.trim_end().to_string() + "…";
    }
    cut
}

/// The line with `code spans` blanked out.
fn without_code_spans(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut inside = false;
    for c in line.chars() {
        if c == '`' {
            inside = !inside;
            out.push(' ');
        } else {
            out.push(if inside { ' ' } else { c });
        }
    }
    out
}

/// Targets of the [[links]] in a line: `[[a|b]]` → "a", `[[a#h]]` → "a".
pub(crate) fn wiki_targets(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = line;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        if inner.contains('[') {
            // "[[[x]]" — start again from the innermost bracket.
            rest = &rest[start + 1..];
            continue;
        }
        let target = inner.split('|').next().unwrap_or("").split('#').next().unwrap_or("").trim();
        if !target.is_empty() && !inner.contains(']') {
            out.push(target.to_string());
        }
        rest = &after[end + 2..];
    }
    out
}

/// `#tags` in a line: a `#` at the start or after a space, then letters, digits, `_`, `-` or `/`,
/// with at least one letter. `# Heading`, `C#` and `page#anchor` are not tags.
pub(crate) fn line_tags(line: &str) -> Vec<String> {
    let chars: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace() || chars[i - 1] == '(') {
            let mut j = i + 1;
            while j < chars.len() && (chars[j].is_alphanumeric() || matches!(chars[j], '_' | '-' | '/')) {
                j += 1;
            }
            let tag: String = chars[i + 1..j].iter().collect();
            let tag = tag.trim_end_matches(['-', '/']).to_string();
            if tag.chars().any(char::is_alphabetic) && tag.chars().next().is_some_and(|c| c.is_alphanumeric()) {
                out.push(tag);
            }
            i = j.max(i + 1);
        } else {
            i += 1;
        }
    }
    out
}

/// Creates an empty note inside the open folder (for a [[link]] to a note that doesn't exist yet).
#[tauri::command]
pub fn create_note(
    app: AppHandle,
    folders: State<Folders>,
    folder: String,
    rel: String,
    title: String,
) -> Result<String, String> {
    let root = check_folder(&folders, &folder)?;
    let rel_path = PathBuf::from(rel.trim());
    if rel_path.as_os_str().is_empty()
        || rel_path.is_absolute()
        || rel_path
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err("Choose a name inside the folder".into());
    }
    let mut p = root.join(&rel_path);
    if !DOC_EXTS.contains(&ext_of(&p).as_str()) {
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        p.set_file_name(format!("{name}.md"));
    }
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if name.chars().any(|c| r#"<>:"\|?*"#.contains(c) || c.is_control()) {
        return Err("A note’s name can’t contain < > : \" | ? or *".into());
    }
    if p.exists() {
        return Err(format!("{name} already exists"));
    }
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let title = title.trim();
    let body = if title.is_empty() || ext_of(&p) != "md" { String::new() } else { format!("# {title}\n") };
    fs::write(&p, body).map_err(|e| e.to_string())?;
    allow(&app, &p);
    Ok(p.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excerpts_skip_the_title_and_markup() {
        let e = excerpt_of("# Morning pages\n\nWoke **early** and read [a book](http://x.y).\n\n- [ ] call mum\n", false);
        assert_eq!(e, "Woke early and read a book. call mum");
        assert_eq!(excerpt_of("Just a title\n", false), "");
    }

    #[test]
    fn finds_wiki_links() {
        assert_eq!(wiki_targets("see [[Note]] and [[b/c|alias]], [[d#Part]]"), vec!["Note", "b/c", "d"]);
        assert_eq!(wiki_targets("[[]] [[ ]] [[open"), Vec::<String>::new());
        assert_eq!(wiki_targets("[[[x]]"), vec!["x"]);
    }

    #[test]
    fn finds_tags() {
        assert_eq!(line_tags("#idea and #work/project, (#q3) not C# or a#b or # Heading or #123"), vec!["idea", "work/project", "q3"]);
        assert_eq!(line_tags("#2026-plan"), vec!["2026-plan"]);
    }

    #[test]
    fn skips_code() {
        let (links, tags) = scan_text("[[a]] #one\n```\n[[b]] #two\n```\n`[[c]] #three` [[d]]\n\\[\\[e\\]\\]");
        let targets: Vec<_> = links.iter().map(|l| l.target.as_str()).collect();
        assert_eq!(targets, vec!["a", "d", "e"]);
        assert_eq!(links[1].line, 5);
        assert_eq!(tags, vec!["one"]);
    }
}
