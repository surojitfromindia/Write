# Split view: implementation plan

**Status:** planned only. This work starts after tabs ([tabs-plan.md](tabs-plan.md)) are done, and only once the user gives the go-ahead.

There are two phases:
- **Phase 1: New window.** Cheap to build, and Windows Snap puts two windows side by side for free.
- **Phase 2: In-app split panes.** Builds on the tab model.

## Phase 1: New window

### Command
"New window" opens an empty window. It's available from:
- the command palette,
- the ⋮ menu,
- the shortcut Ctrl+Shift+N.

### Rust
**New command `new_window`**
- Creates a window with `WebviewWindowBuilder`, labelled `doc-2`, `doc-3` and so on.
- Uses the same frontend, decorations off and the same minimum size.
- Cascades 32px down and right from the focused window.
- Paints the background colour and the native border colour for the current theme before showing the window, using the same `Look::surface()` path as the main window.

**Capabilities**
- `capabilities/default.json` changes from `"windows": ["main"]` to `["main", "doc-*"]`.
- The permission list stays as it is.

**`window_state.rs`**
- Only the main window's size and position are remembered.
- Extra windows cascade and are not persisted.

**Recovery**
- Each window writes its own `recovery-<label>.json`.
- On start, the main window reads every recovery file and offers all the drafts as tabs, then deletes them.

**Single instance (`open-file`)**
- `emit` changes to `emit_to` the focused window, falling back to `main`.

**Files**
- The `Allowed` list is already process-wide, so nothing changes here.

### Frontend
- **Recent files:** the list is shared through the backend, so it's already consistent across windows.
- **Settings:** a theme or accent change in one window is broadcast with `emit("settings-changed")`, and every window re-applies it.
- **Closing:**
  - Each window runs its own `confirmDiscard`.
  - Closing the last window quits.
  - Closing `main` while other windows are open closes only `main`. Session restore records the window that was focused last.
- **Later:** a "Move tab to new window" command, once tabs exist.

### Verify
- Open two windows and Snap them side by side.
- Edit and save in both.
- Change the theme in one and check the other follows.
- Close a window with unsaved changes.
- Kill the app and check the drafts from both windows come back.

## Phase 2: In-app split (two panes at most)

### Model
**`Pane`**
- Owns its own TipTap `Editor`, tab list, `docArea` and paper element.
- Two editors are needed because each pane needs its own view.

**`app.editor`**
- Becomes a getter for the focused pane's editor.

**App-level event bus**
- Components currently call `editor.on(...)` once at startup. These components are the toolbar, selection menu, find bar, outline, status bar, section jumper and table tools.
- They will subscribe to a bus that re-emits `transaction`, `update`, `focus` and `blur` from whichever editor is active.
- When focus moves to the other pane, the bus fires one `update` so every component refreshes.

**`EditorState` per tab**
- Each tab still keeps its own `EditorState`. A tab lives in exactly one pane at a time.

### Layout
- The `.body` area becomes: outline | pane | divider | pane.
  - The divider is a 1px rule with an 8px hit area, `role=separator`, `aria-orientation=vertical`, and `aria-valuenow` set to the split percentage.
  - Arrow keys move the divider in 5% steps.
  - Double-clicking the divider resets it to 50/50.
- Each pane has its own tab strip at the top. The title bar keeps the logo, the save state and the window controls.
- The focused pane gets a 2px `--brand` top border on its tab strip. The other pane's active tab is drawn with muted ink.
- Panes narrower than 48rem default to full width.

### Keys and actions
**Toggle the split**
- Ctrl+Alt+\ (Ctrl+\ already toggles the outline).

**Move focus between panes**
- F6 cycles focus between panes (the Windows convention).
- Ctrl+Alt+← / → also moves focus.
- Ctrl+K can't be used for this, because it already inserts a link.

**Move a tab between panes**
- Drag the tab onto the other pane, or use the "Move tab to other pane" command (Ctrl+Alt+Shift+← / →).

**Closing a pane**
- Closing the last tab in a pane closes that pane.

### Scope
- Phase 2 ships with a different document in each pane.
- If you open the same file in the other pane, Write focuses the tab that already has it.
- Showing one document in both panes at once needs mirrored steps (the prosemirror-collab approach). That's left for later.

### Persistence
- The session-restore data gains `split: { on, ratio, panes: [{ tabs, active }, …], focused }`.

### Verify
- Split the window and type in each pane. Check the toolbar state, word count, outline, find bar and section jumper all follow focus.
- Resize the divider with the mouse and with the keyboard.
- Move a tab across, by dragging and with the shortcut.
- Restart and check the split comes back.
- Check Light, Paper and Dark, and send screenshots.

## Risks
- **Two editors double the editor memory.** That's acceptable, and only applies while the split is open.
- **Every `app.editor` reference must go through the getter.** Any component that captured `app.editor` at construction (for example `SelectionMenu`'s `dom()` microtask) has to be audited and fixed.
- **Global keydown handlers must target the focused pane.**
