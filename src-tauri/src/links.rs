//! Link cards: the title, description and icon of a web page pasted on its own line.
//! The page is fetched with the system's curl (built into macOS and Windows 10+), so Write
//! needs no HTTP stack of its own. Only http(s) addresses, a few seconds and a few hundred KB.

use std::process::{Command, Stdio};

use base64::Engine;
use serde::Serialize;

const PAGE_BYTES: &str = "1500000";
const ICON_BYTES: usize = 200_000;

fn check(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) || url.len() > 2048 || url.chars().any(|c| c.is_whitespace()) {
        return Err("Only web addresses can be previewed".into());
    }
    Ok(())
}

fn curl(url: &str, max_bytes: &str, extra: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("curl");
    cmd.args(["-sSL", "--compressed", "--max-time", "8", "--max-redirs", "5", "--max-filesize", max_bytes])
        .args(["--proto", "=http,https", "--proto-redir", "=http,https"])
        .args(["-A", "Mozilla/5.0 (compatible; Write link preview)"])
        .args(extra)
        .arg("--url")
        .arg(url)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashing up
    }
    let out = cmd.output().map_err(|e| format!("Couldn’t reach the page: {e}"))?;
    if !out.status.success() {
        return Err("Couldn’t reach the page".into());
    }
    Ok(out.stdout)
}

#[derive(Serialize)]
pub struct Page {
    /// The address after redirects (relative icon paths are resolved against it).
    url: String,
    html: String,
}

/// The start of a web page's HTML (its <head> is all a card needs).
#[tauri::command]
pub async fn fetch_page(url: String) -> Result<Page, String> {
    check(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut body = curl(&url, PAGE_BYTES, &["-w", "\n\u{1}%{url_effective}"])?;
        let tail = body.iter().rposition(|&b| b == 1).unwrap_or(body.len());
        let effective = String::from_utf8_lossy(&body[(tail + 1).min(body.len())..]).trim().to_string();
        body.truncate(tail.saturating_sub(1));
        body.truncate(300_000);
        Ok(Page {
            url: if effective.is_empty() { url } else { effective },
            html: String::from_utf8_lossy(&body).to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A small image (a site icon) as a data: URL, since the window only shows local images.
#[tauri::command]
pub async fn fetch_icon(url: String) -> Result<String, String> {
    check(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = curl(&url, &ICON_BYTES.to_string(), &[])?;
        if bytes.is_empty() || bytes.len() > ICON_BYTES {
            return Err("No icon".into());
        }
        let mime = match bytes.as_slice() {
            [0x89, b'P', b'N', b'G', ..] => "image/png",
            [0xFF, 0xD8, ..] => "image/jpeg",
            [b'G', b'I', b'F', ..] => "image/gif",
            [0, 0, 1, 0, ..] => "image/x-icon",
            [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
            b if String::from_utf8_lossy(&b[..b.len().min(400)]).contains("<svg") => "image/svg+xml",
            _ => return Err("Not an image".into()),
        };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens a web address in the default browser.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    check(&url)?;
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler").creation_flags(0x0800_0000);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    cmd.arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}
