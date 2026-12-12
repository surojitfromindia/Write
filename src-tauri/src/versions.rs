//! Version history: a snapshot of the document on save, kept in the app's data
//! folder (never next to the user's file). Saves within five minutes of the last
//! snapshot replace it, so autosave doesn't flood the history. The newest 50 stay.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::files::{check, ext_of, key, Allowed, DOC_EXTS};

const KEEP: usize = 50;
const MERGE_MS: u128 = 5 * 60 * 1000;

fn fnv64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

pub(crate) fn dir_for(app: &AppHandle, doc: &Path) -> PathBuf {
    crate::data_dir(app)
        .join("versions")
        .join(format!("{:016x}", fnv64(&key(doc))))
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Snapshots in `dir`, oldest first: (id in unix ms, file).
fn snapshots(dir: &Path) -> Vec<(u128, PathBuf)> {
    let mut out: Vec<(u128, PathBuf)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| DOC_EXTS.contains(&ext_of(p).as_str()))
        .filter_map(|p| {
            let id = p.file_stem()?.to_str()?.parse::<u128>().ok()?;
            Some((id, p))
        })
        .collect();
    out.sort_by_key(|(id, _)| *id);
    out
}

#[tauri::command]
pub fn snapshot_version(
    app: AppHandle,
    allowed: State<Allowed>,
    path: String,
    contents: String,
) -> Result<(), String> {
    let doc = PathBuf::from(&path);
    check(&allowed, &doc)?;
    let ext = ext_of(&doc);
    if !DOC_EXTS.contains(&ext.as_str()) {
        return Err("Unsupported file type".into());
    }
    let dir = dir_for(&app, &doc);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = fs::write(dir.join("path.txt"), &path);

    let now = now_ms();
    let mut list = snapshots(&dir);
    if let Some((id, newest)) = list.last() {
        if fs::read(newest).map(|b| b == contents.as_bytes()).unwrap_or(false) {
            return Ok(());
        }
        if now.saturating_sub(*id) < MERGE_MS {
            let _ = fs::remove_file(newest);
            list.pop();
        }
    }
    let file = dir.join(format!("{now}.{ext}"));
    let tmp = dir.join(format!("{now}.tmp"));
    fs::write(&tmp, contents.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
    list.push((now, file));
    let excess = list.len().saturating_sub(KEEP);
    for (_, p) in list.into_iter().take(excess) {
        let _ = fs::remove_file(p);
    }
    Ok(())
}

#[derive(Serialize)]
pub struct VersionInfo {
    id: String,
    at: u64,
    bytes: u64,
    words: usize,
}

/// Newest first.
#[tauri::command]
pub fn list_versions(
    app: AppHandle,
    allowed: State<Allowed>,
    path: String,
) -> Result<Vec<VersionInfo>, String> {
    let doc = PathBuf::from(&path);
    check(&allowed, &doc)?;
    let mut out: Vec<VersionInfo> = snapshots(&dir_for(&app, &doc))
        .into_iter()
        .map(|(id, p)| {
            let text = fs::read_to_string(&p).unwrap_or_default();
            VersionInfo {
                id: id.to_string(),
                at: u64::try_from(id).unwrap_or(0),
                bytes: text.len() as u64,
                // Count words, not Markdown syntax (#, |, ---, -).
                words: text
                    .split_whitespace()
                    .filter(|w| w.chars().any(char::is_alphanumeric))
                    .count(),
            }
        })
        .collect();
    out.reverse();
    Ok(out)
}

#[tauri::command]
pub fn read_version(
    app: AppHandle,
    allowed: State<Allowed>,
    path: String,
    id: String,
) -> Result<String, String> {
    let doc = PathBuf::from(&path);
    check(&allowed, &doc)?;
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Unknown version".into());
    }
    let id: u128 = id.parse().map_err(|_| "Unknown version")?;
    let (_, file) = snapshots(&dir_for(&app, &doc))
        .into_iter()
        .find(|(v, _)| *v == id)
        .ok_or("This version is no longer available")?;
    fs::read_to_string(file).map_err(|e| e.to_string())
}
