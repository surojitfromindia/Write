mod files;
mod library;
mod links;
mod notes;
mod recent;
mod search;
mod session;
mod versions;
mod window_state;
mod windows;

use tauri::{Emitter, Manager};

/// `%APPDATA%\Write` — recovery drafts, recent files and window state live here.
pub fn data_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    let base = app
        .path()
        .data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("Write");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// The theme the window shows: light, paper, dark or ink.
#[derive(Clone, Copy)]
enum Look {
    Light,
    Paper,
    Dark,
    Ink,
}

impl Look {
    fn from_name(name: &str) -> Option<Look> {
        match name {
            "light" => Some(Look::Light),
            "paper" => Some(Look::Paper),
            "dark" => Some(Look::Dark),
            "ink" => Some(Look::Ink),
            _ => None,
        }
    }
    /// `--surface`: the colour the window shows before the UI has painted.
    fn surface(self) -> tauri::window::Color {
        match self {
            Look::Light => tauri::window::Color(0xff, 0xff, 0xff, 0xff),
            Look::Paper => tauri::window::Color(0xf5, 0xf3, 0xed, 0xff),
            Look::Dark => tauri::window::Color(0x17, 0x1a, 0x22, 0xff),
            Look::Ink => tauri::window::Color(0x20, 0x28, 0x27, 0xff),
        }
    }
    /// `--line2` as a COLORREF (0x00BBGGRR), for the native window border.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn border(self) -> u32 {
        match self {
            Look::Light => 0x00d8_cbc5, // #c5cbd8
            Look::Paper => 0x00b5_c0c3, // #c3c0b5
            Look::Dark => 0x004a_3b36,  // #363b4a
            Look::Ink => 0x0048_493d,   // #3d4948
        }
    }
}

/// The saved theme setting (written by the front end through tauri-plugin-store),
/// falling back to the Windows theme when it is "system" or not set yet.
fn saved_look(app: &tauri::AppHandle, w: &tauri::WebviewWindow) -> Look {
    app.path()
        .app_data_dir()
        .ok()
        .and_then(|d| std::fs::read_to_string(d.join("settings.json")).ok())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v["settings"]["theme"].as_str().and_then(Look::from_name))
        .unwrap_or(match w.theme() {
            Ok(tauri::Theme::Dark) => Look::Dark,
            _ => Look::Light,
        })
}

/// Windows 11 rounds the corners of a frameless window with a shadow and draws
/// a 1px border along that curve. Colour it with the theme's `--line2` so it
/// is the window's only border (the front end then drops its square CSS one).
/// Returns false where the attribute is unsupported (Windows 10), in which case
/// the CSS border stays.
#[cfg(windows)]
fn set_native_border(w: &tauri::WebviewWindow, look: Look) -> bool {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};
    let color = look.border();
    let Ok(hwnd) = w.hwnd() else { return false };
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_BORDER_COLOR as u32,
            &color as *const u32 as *const _,
            std::mem::size_of::<u32>() as u32,
        )
    };
    hr >= 0
}

/// macOS draws its own window edge, so the CSS border is never needed.
#[cfg(target_os = "macos")]
fn set_native_border(_w: &tauri::WebviewWindow, _look: Look) -> bool {
    true
}

#[cfg(not(any(windows, target_os = "macos")))]
fn set_native_border(_w: &tauri::WebviewWindow, _look: Look) -> bool {
    false
}

/// The macOS menu bar. A Mac app needs an Edit menu for ⌘X/⌘C/⌘V to reach the
/// editor. Undo/redo are left out so ⌘Z goes to the editor's own history, and
/// "Close Window" is ⇧⌘W so ⌘W stays "close tab", as in a browser.
#[cfg(target_os = "macos")]
fn mac_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let write = SubmenuBuilder::new(app, "Write")
        .about(Some(AboutMetadata::default()))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let close = MenuItemBuilder::with_id("close-window", "Close Window")
        .accelerator("Shift+CmdOrCtrl+W")
        .build(app)?;
    let view = SubmenuBuilder::new(app, "View")
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize() // "Zoom"
        .separator()
        .item(&close)
        .separator()
        .bring_all_to_front()
        .build()?;
    // Lets macOS list the open windows at the bottom of this menu.
    let _ = window.set_as_windows_menu_for_nsapp();
    MenuBuilder::new(app).items(&[&write, &edit, &view, &window]).build()
}

/// Hides the system's red/yellow/green buttons: Write draws its own, larger ones.
/// The window keeps its native frame, so full screen, Zoom and the Window menu still work.
#[cfg(target_os = "macos")]
pub fn hide_traffic_lights(w: &tauri::WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let Ok(ptr) = w.ns_window() else { return };
    // SAFETY: Tauri hands out the window's live NSWindow; this runs on the main thread.
    let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
    for b in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
        if let Some(btn) = ns.standardWindowButton(b) {
            btn.setHidden(true);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn hide_traffic_lights(_w: &tauri::WebviewWindow) {}

/// Sends a file opened from outside Write (Explorer, Finder, "Open with")
/// to the window that already has it, or else to the window used last.
fn route_file(app: &tauri::AppHandle, path: &std::path::Path) {
    files::allow(app, path);
    let p = path.to_string_lossy().to_string();
    let w = windows::holder(app, &p, None).or_else(|| windows::target(app));
    if let Some(w) = w {
        let _ = app.emit_to(w.label(), "open-file", p);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Called by the front end whenever the theme changes.
#[tauri::command]
fn set_window_border(window: tauri::WebviewWindow, theme: String) -> bool {
    Look::from_name(&theme).is_some_and(|look| set_native_border(&window, look))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(mac_menu).on_menu_event(|app, event| {
        if event.id().as_ref() == "close-window" {
            // Goes through the window's close request, so unsaved work is still asked about.
            if let Some(w) = app.webview_windows().values().find(|w| w.is_focused().unwrap_or(false)) {
                let _ = w.close();
            }
        }
    });
    builder
        // Must be registered first so a second launch hands its file to us and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = files::file_from_args(argv.iter().skip(1)) {
                route_file(app, &path);
            } else if let Some(w) = windows::target(app) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(files::Allowed::default())
        .manage(files::Pending::default())
        .manage(search::Folders::default())
        .manage(library::Library::default())
        .manage(window_state::Tracker::default())
        .setup(|app| {
            let handle = app.handle().clone();
            // Paths from the recent list may be reopened without a dialog.
            for p in recent::load(&handle)
                .into_iter()
                .chain(recent::load_pinned(&handle))
                .chain(session::paths(&handle))
            {
                files::allow(&handle, std::path::Path::new(&p));
            }
            // The folder open in the sidebar last time.
            notes::restore(&handle);
            if let Some(w) = app.get_webview_window("main") {
                window_state::restore(&handle, &w);
                // Show the window at once in the theme's surface colour, so it
                // appears before WebView2 has finished starting; the UI paints
                // into it a moment later without a white flash.
                let look = saved_look(&handle, &w);
                let _ = w.set_background_color(Some(look.surface()));
                set_native_border(&w, look);
                hide_traffic_lights(&w);
                let _ = w.show();
            }
            Ok(())
        })
        .manage(windows::LastFocused::default())
        .manage(windows::OpenPaths::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                if let Some(s) = window.try_state::<windows::LastFocused>() {
                    *s.0.lock().unwrap() = window.label().to_string();
                }
            }
            if let tauri::WindowEvent::Destroyed = event {
                windows::forget(window.app_handle(), window.label());
            }
            // macOS can bring the buttons back after a resize or full-screen change.
            if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)) {
                if let Some(w) = window.app_handle().get_webview_window(window.label()) {
                    hide_traffic_lights(&w);
                }
            }
            window_state::on_event(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            files::initial_file,
            files::open_dialog,
            files::read_document,
            files::save_document,
            files::pick_save_path,
            files::export_binary,
            files::pick_image,
            files::save_asset,
            files::read_asset,
            files::write_recovery,
            files::read_recovery,
            files::clear_recovery,
            search::pick_folder,
            search::search_folder,
            recent::recent_files,
            recent::clear_recent,
            recent::pinned_files,
            recent::set_pinned,
            notes::open_folder,
            notes::current_folder,
            notes::close_folder,
            notes::scan_folder,
            notes::create_note,
            links::fetch_page,
            links::fetch_icon,
            links::open_url,
            library::library_root,
            library::list_collections,
            library::create_collection,
            library::rename_collection,
            library::journal_path,
            library::new_entry_path,
            library::rename_entry,
            library::set_book_order,
            library::trash,
            library::reveal_in_library,
            library::allow_library_path,
            versions::snapshot_version,
            versions::list_versions,
            versions::read_version,
            session::get_session,
            session::set_session,
            windows::new_window,
            windows::set_open_paths,
            windows::focus_open_path,
            set_window_border,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Write")
        .run(|_app, _event| {
            // macOS hands over files opened from Finder (double-click, "Open With",
            // dropping on the Dock icon) as an event rather than as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                for path in paths.iter().filter_map(|p| files::file_from_args(std::iter::once(p))) {
                    // Before the first window has asked for its starting file,
                    // keep it for `initial_file`; afterwards, route it like Windows does.
                    if !files::hold_until_ready(_app, &path) {
                        route_file(_app, &path);
                    }
                }
            }
        });
}
