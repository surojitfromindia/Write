# Tabs: implementation plan

**Status:** waiting for the user's go-ahead before any code is written.

## Approach
Write keeps a single TipTap editor. Each tab owns its own `EditorState`, and switching tabs calls `editor.view.updateState(tab.state)`.

Because the whole state moves with the tab, each tab automatically keeps its own:
- undo history
- selection
- find-and-replace matches
- syntax highlighting

`store` keeps its current shape and mirrors whichever tab is active. The title bar, status bar, outline, section jumper and find bar therefore need no changes.

## Decisions (please confirm or change)

1. **Ctrl+N always opens a new tab.** Opening a file reuses the active tab only when it is an empty, unchanged "Untitled" tab. This matches Notepad.

2. **A file that is already open is focused, not opened twice.** Paths are compared case-insensitively.

3. **Title bar order:** logo, tabs, `+`, `⌄`, empty drag space, save state, window controls.
   - Each tab shows its name, an unsaved dot, and × on hover or when active.
   - Tabs shrink from 14rem down to 7rem as more open. Beyond that, the strip scrolls sideways.
   - `⌄` opens a menu listing the open tabs, then recent files, then Open… This replaces the current switcher on the document name. Ctrl+R opens this menu.

4. **Keys:**
   - Ctrl+T: new tab
   - Ctrl+W: close tab
   - Ctrl+Tab / Ctrl+Shift+Tab: next / previous tab
   - Ctrl+1 to Ctrl+8: go to that tab
   - Ctrl+9: go to the last tab
   - Middle-click: close a tab

   None of these clash with existing shortcuts. Ctrl+Shift+W (full width) and Ctrl+Alt+1–3 (headings) are separate chords.

5. **Closing the window with unsaved tabs** shows one dialog listing them, with Save all, Don't save and Cancel. It doesn't ask once per tab.

6. **Session restore.** The open paths and the active tab are saved in the Tauri store under a `session` key, separate from settings. On launch:
   - Only the active tab's file is read.
   - The other tabs are placeholders that read their file the first time they're activated.
   - Untitled tabs come back through recovery, not session restore.
   - This keeps cold start under 500ms.

## Changes by file

**`src/lib/tabs.ts` (new)**
- A `Tab` holds: id, path, format, title, dirty, saving, lastEdited, `state: EditorState | null` (null means not loaded yet), scrollTop and imageCache.
- A `TabList` tracks the order and the active tab, and emits changes.

**`src/app.ts`** — the document lifecycle moves onto tabs:
- `loadContent`, `writeTo`, autosave, recovery, `confirmDiscard` and `imageCache` all act on a given tab, defaulting to the active one.
- `activate(tab)` does this in order:
  1. Store the current state and scroll position in the outgoing tab.
  2. Set `loading` to true.
  3. Call `updateState`, then restore the incoming tab's scroll position.
  4. Copy the tab's fields into `store`.
  5. Emit `update`.
  6. Close menus, the selection menu and the table tools.
- Autosave and recovery timers become per tab.
- A save that finishes after you've switched tabs only touches its own tab.
- Version snapshots already happen in `writeTo`. They'll use the tab's path.
- Every new state is created with `EditorState.create({ doc, plugins: editor.state.plugins })`. That gives each tab the same find and lowlight plugins (the same thing `resetHistory` already does).

**Recovery (`recovery.json`)**
- It becomes `{ v: 2, drafts: Recovery[] }`, holding one draft per unsaved tab.
- The old single-draft format is still read.
- After a crash, the restore prompt offers all drafts and reopens each one as a tab.

**`src/components/TabStrip.ts` (new)**
- It replaces the document name and switcher in `TitleBar.ts`.
- It's a `role=tablist` with roving tabindex: arrow keys move, Home/End go to the ends, Delete closes.
- Empty space stays `data-tauri-drag-region`.

**`src/main.ts`**
- Adds the new shortcuts.
- The single-instance `open-file` event opens a tab.

**`src/components/menus.ts` and `src/components/CommandPalette.ts`**
- Add New tab, Close tab, Next tab and Previous tab.
- The `⌄` menu replaces `recentMenu`.

**CSS**
- New `.tabs` rules covering hover, active and focus states.
- Active tab: `--paper` background with a `--brand` top accent.
- Contrast checked in Light, Paper and Dark.

## Risks
- **Async saves and image moves while switching tabs.** Every async path captures its tab and never reads "the active tab" after an `await`.
- **`onEdit` firing during a swap.** Guarded by the `loading` flag.
- **Node views (code language picker, images) rebuild on `updateState`.** Expected, and cheap.

## Verification (in write.exe)
- Open 3 files and one Untitled tab. Switch between them and confirm undo, find matches and scroll position are kept per tab.
- Opening a file that's already open focuses its tab.
- Autosave saves the right file while another tab is active.
- Close the window with 2 unsaved tabs: one dialog appears, and Save all, Don't save and Cancel each behave correctly.
- Kill the app with 2 unsaved tabs: on relaunch, both drafts come back as tabs.
- Restart: the session's tabs come back, only the active one is loaded, and cold start is still under 500ms.
- Keyboard: Ctrl+T, W, Tab, 1–9, arrow keys in the strip, and middle-click.
- Light, Paper and Dark. Screenshots go to the user.
