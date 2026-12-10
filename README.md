# Write

A calm, minimal rich text editor for Windows, built with Tauri 2 (Rust) and TipTap. It opens and saves Markdown, plain text and HTML. It exports to Word and PDF, and has a focus mode, an outline, autosave and crash recovery.

The UI follows **Quiet**, the design system described in [`design/QUIET.md`](design/QUIET.md): one quiet top bar, a floating formatting dock that fades while you type, and four themes (Cloud, Sand, Graphite and Midnight). The earlier design reference is still in [`design/Main.dc.html`](design/Main.dc.html).

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 20 or later | `node -v` |
| Rust | stable, 1.93 or later | `rustup default stable` |
| Microsoft C++ Build Tools | 2019 or later | Install the "Desktop development with C++" workload (MSVC and the Windows SDK). |
| WebView2 Runtime | evergreen | Already included in Windows 10 (21H2 and later) and Windows 11. The installer downloads it if it is missing. |

> **Note:** `src-tauri/.cargo/config.toml` makes Cargo pick dependency versions that build on your installed Rust. `Cargo.lock` pins Tauri 2.12, matching `@tauri-apps/api` ~2.12 in `package.json`. If you upgrade one side, upgrade the other to the same minor version.

## Develop

```powershell
npm install
npm run tauri dev
```

This starts Vite on `http://localhost:1420` and opens the app with hot reload. Running `npm run dev` alone serves the UI in a normal browser, which is handy for layout work. File dialogs and saving only work in the desktop app.

## Build

```powershell
npm install
npm run tauri build
```

The installers are written to:

- `src-tauri\target\release\bundle\nsis\Write_1.0.0_x64-setup.exe` (NSIS, per-user install)
- `src-tauri\target\release\bundle\msi\Write_1.0.0_x64_en-US.msi` (MSI)

The plain executable is at `src-tauri\target\release\write.exe`.

## Features

- **Files:** New, Open, Save and Save as (Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S) through native dialogs. Supported formats are `.md` (the default, round-tripped through a Markdown serializer), `.txt` and `.html`.
- **Autosave:** saves to the open file 1.5 seconds after you stop typing. The title bar shows Saving… and then Saved. You can turn this off in Settings.
- **Crash recovery:** a draft is kept in `%APPDATA%\Write\recovery.json` while you have unsaved changes. Write offers to restore it at the next launch.
- **Recent files, "Open with" and single instance:** `.md` files are associated with Write on install. Opening a file while Write is running opens it in the existing window.
- **Export:** Share → Export as PDF (the Windows print dialog, using "Microsoft Print to PDF"), Export as Word (`.docx`) or Copy as Markdown.
- **Images:** pasted, dropped or inserted images are saved in an `assets\` folder next to the document. Until a new document is first saved, they stay embedded; they move to `assets\` when you save.
- **Formatting dock:** the everyday controls float at the bottom of the page (text style, bold, italic, underline, link, lists, find and share). Everything else is under its **+** menu. The dock fades while you type and comes back when you move the pointer.
- **Editing:** Markdown shortcuts (`#`, `-`, `1.`, `[]`, `>`, ` ``` `), a floating selection menu, links (Ctrl+K), comments, find and replace (Ctrl+F, Ctrl+H) and a command palette (Ctrl+/).
- **Locked paragraphs:** press Ctrl+Alt+L (or use *Lock paragraph* in the command palette) to lock the paragraph or heading the cursor is in, or every one in the selection. A padlock appears in the right margin. A locked paragraph can't be edited, deleted or merged until you click its padlock or press Ctrl+Alt+L again. Enter at its start or end still adds a new paragraph, and Replace all skips it. In Markdown the lock is saved as a trailing `<!-- locked -->` comment, which other apps don't show.
- **Folder sidebar** (optional): *Open folder…* (Ctrl+Shift+O, ⋮ menu or the command palette) shows the folder's `.md`, `.txt` and `.html` notes on the left: your **Pinned** notes, then the **Notes** tree, then the folder's **Tags** as chips (pick one to see the notes that use it; `#work` also matches `#work/q3`). Type in *Filter notes* to narrow the list by name (type a `/` to match folders too). Click a note to open it; right-click a note for split view, pin or *Copy link*, or a folder for *New note here*. Arrow keys move through the list, and ← / → fold folders. Click the folder's name for more actions, and drag the sidebar's edge to resize it. Ctrl+Shift+E hides or shows the sidebar, and the folder comes back at the next launch. Without a folder, nothing changes.
- **Quick switcher** (Ctrl+P): fuzzy-search open tabs, pinned and recent documents and, with a folder open, every note in it by name (type `work/plan` to match folders too). Enter opens, Shift+Enter opens in split view. With a folder open, a name that matches nothing can be created as a new note. The ⌄ recent list (Ctrl+R) is still there.
- **Wiki links:** type `[[` to pick a note from the open folder. `[[note]]`, `[[folder/note]]`, `[[note|shown text]]` and `[[note#Heading]]` work. Ctrl+click a link (⌘-click on macOS), or press Ctrl+Enter inside it, to open the note; a link to a note that doesn't exist yet is dashed, and following it offers to create it. **Backlinks** ("Linked from", under the outline) list the notes that link to the open one; click one to jump to the link. Links are saved as written, so other Markdown apps (Obsidian, Foam) read them too.
- **Pin and favorite:** *Pin to recent* (⋮ menu, ⌄ menu, palette or a sidebar note's right-click menu) keeps a document at the top of the recent lists and the quick switcher, under **Pinned**. Up to 12.
- **Tags:** `#tag` anywhere in a note (not in code, and not `# Heading`, `C#` or `page#anchor`). Ctrl+click a tag in the editor to list its notes in the sidebar.
- **View:** collapsible outline (Ctrl+\\), focus mode (F11, Esc to leave), zoom from 50 to 200% (Ctrl+=, Ctrl+-, Ctrl+0 or Ctrl+mouse wheel) and print (Ctrl+Alt+P, paper only).
- **Settings** (⋮ → Settings or Ctrl+,): theme (System, Cloud, Sand, Graphite or Midnight), accent (Mono, Blue, Coral, Sage or Violet), document font (Sans or Serif) and autosave. Settings are stored with `tauri-plugin-store`. Sand is a warm oat theme and Midnight a deep blue one; both use a serif by default. The theme button in the status bar cycles Cloud → Sand → Graphite → Midnight.

### Extras (opt-in)

The default editor stays clean. These are off until you switch them on in Settings → Extras, or use the command palette (Ctrl+/).

- **Slash menu:** type `/` at the start of a line (or after a space) to insert headings, lists, a table, an image, callouts, a toggle section, math, a diagram, a footnote, a table of contents, today's date or a template. Keep typing to filter; Enter or Tab inserts, Esc dismisses.
- **Block types** (always available from the palette; they save as plain Markdown):

  | Block | Markdown |
  | --- | --- |
  | Callout (note, tip, important, warning, caution) | `> [!NOTE]` followed by `> text` |
  | Toggle section | `<details><summary>Title</summary>` … `</details>` |
  | Divider | `---` |
  | Footnote | `text[^1]` and `[^1]: note` (double-click a footnote to edit it) |
  | Math | `$x^2$` inline, `$$ … $$` as a block (double-click inline math to edit it) |
  | Table of contents | `[TOC]` (updates as you edit) |

- **Live math and diagrams:** with this on, KaTeX draws math and Mermaid draws ` ```mermaid ` blocks under their source. Both libraries load only when a document uses them.
- **Source view** (Ctrl+Shift+M): the raw Markdown beside the rich view. Edit either side and the other follows.
- **Templates:** *New from template…* (palette, ⋮ menu or slash menu) offers meeting notes, journal, blog post, weekly plan, project brief and decision record.
- **Text expander:** type a trigger such as `;date`, then Space or Tab. Edit the list under *Edit snippets…*. `{date}`, `{time}` and `{datetime}` fill in the current date and time.
- **Writing aids:** *Highlight repeated words* underlines a word repeated nearby (a doubled word like "the the" is shaded). *Reading level* shows a Flesch score in the status bar; click it for details.
- **Focus timer (Pomodoro):** a countdown in the status bar (25 min focus, 5 min break, a 15 min long break after every fourth session; change the lengths in Settings → Extras). Click it to start, pause, skip or reset, or use the command palette. A chime and a message mark the end of each session; breaks start on their own, and the next focus session waits for you.
- **Find in folder** (Ctrl+Shift+F): searches every `.md`, `.txt` and `.html` file in a folder you choose, then opens the match you click on and highlights it. Write can only read a folder you picked in the native dialog.

### Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Bold, italic, underline | Ctrl+B, Ctrl+I, Ctrl+U |
| Strikethrough | Ctrl+Shift+X |
| Highlight | Ctrl+Shift+H |
| Normal text, Heading 1–3 | Ctrl+Alt+0 to Ctrl+Alt+3 |
| Bulleted, numbered, checklist | Ctrl+Shift+8, Ctrl+Shift+7, Ctrl+Shift+9 |
| Quote, code block | Ctrl+Shift+B, Ctrl+Alt+C |
| Add comment | Ctrl+Alt+M |
| Lock or unlock paragraph | Ctrl+Alt+L |
| Source view | Ctrl+Shift+M |
| Find in folder | Ctrl+Shift+F |
| Quick switcher | Ctrl+P |
| Open folder, show or hide sidebar | Ctrl+Shift+O, Ctrl+Shift+E |
| Follow a [[link]] or #tag | Ctrl+click, or Ctrl+Enter inside it |
| Print | Ctrl+Alt+P |
| All commands | Ctrl+/ |

## Fonts

- The UI and the Sans document font use the system font: SF Pro on macOS, Segoe UI Variable (falling back to Segoe UI) on Windows.
- The Serif option uses Source Serif 4 (SIL Open Font License), bundled from `@fontsource-variable/source-serif-4`. Nothing is loaded from the network.
- Headings use Circular Std if you provide it. Copy your licensed `CircularStd-*.woff2` files into `src\fonts\` (for example `CircularStd-Book.woff2` and `CircularStd-Bold.woff2`) and rebuild. Without them, headings use Segoe UI Variable Display.

## Project layout

```text
src-tauri/            Rust back end
  src/files.rs        document IO, images, recovery drafts (only files the user picked)
  src/recent.rs       recent and pinned files
  src/notes.rs        the open folder: its notes, [[links]] and #tags
  src/window_state.rs window size, position and maximised state
  capabilities/       locked-down Tauri permissions
src/                  TypeScript UI (Vite, no framework)
  app.ts              app controller: document lifecycle, autosave, theme, export
  components/         TitleBar, Toolbar, Outline, Editor, SelectionMenu, StatusBar,
                      Settings, FindBar, CommandPalette, Menu, Dialog
  lib/                state, settings store, Tauri bridge, TipTap extensions,
                      Markdown/HTML/text formats, Word export
  styles/             Quiet tokens (tokens.css) and components (quiet.css), app chrome,
                      document typography, print
design/               the design reference and its static renders
```

## Security

- The front end has no general file-system access. Rust commands only read and write files the user chose in a native dialog, opened from the recent or pinned list, found in a folder the user opened, or launched Write with. New notes can only be created inside the open folder. Images can only be read from or written to the document's own folder.
- The window can only use its own window controls and the settings store (`src-tauri/capabilities/default.json`).
- A strict Content Security Policy is in place: no remote scripts, styles, fonts, images or connections.

## Data locations

| What | Where |
| --- | --- |
| Settings | `%APPDATA%\com.write.editor\settings.json` |
| Recent files, pinned files, open folder, window state, recovery draft | `%APPDATA%\Write\` |
