// The Share menu and the ⋮ "more actions" menu.
import type { WriteApp } from '../app';
import { api } from '../lib/backend';
import { fileName, store } from '../lib/state';
import { samePath } from '../lib/tabs';
import { openFolderSearch } from './FolderSearch';
import { openHistory } from './History';
import { openTemplates } from './Templates';
import { openMenu, type MenuItem } from './Menu';
import { notes } from '../lib/notes';
import { library } from '../lib/library';
import { newCollection, newPageHere } from './Library';

/** How a document is listed: library entries by title (journal entries by date). */
const docLabel = (p: string) => (library.has(p) ? library.titleOf(p) : fileName(p)!);
import { openQuickSwitcher } from './QuickSwitcher';

/** Pinned documents first, then the rest of the recent list (pinned ones left out). */
function pinnedAndRecent(app: WriteApp, recent: string[], skip: (p: string) => boolean, max: number): MenuItem[] {
  const items: MenuItem[] = [];
  const pins = notes.pins.filter((p) => !skip(p));
  if (pins.length) {
    items.push({ sep: true }, { head: 'Pinned' });
    for (const p of pins) items.push({ label: docLabel(p), title: p, icon: 'pin', run: () => void app.openPath(p).catch(() => {}) });
  }
  const rest = recent.filter((p) => !notes.isPinned(p) && !skip(p)).slice(0, max);
  if (rest.length) {
    items.push({ sep: true }, { head: 'Recent' });
    for (const p of rest) items.push({ label: docLabel(p), title: p, icon: 'history', run: () => void app.openPath(p).catch(() => {}) });
  }
  return items;
}


export function shareMenu(app: WriteApp, anchor: HTMLElement) {
  openMenu(
    anchor,
    [
      { label: 'Export as PDF', icon: 'fileText', kbd: 'Ctrl+Alt+P', run: () => app.exportPdf() },
      { label: 'Export as Word', icon: 'fileDown', run: () => void app.exportDocx() },
      { label: 'Copy as Markdown', icon: 'copy', run: () => void app.copyMarkdown() },
    ],
    { label: 'Share', align: 'end', minWidth: 220 },
  );
}

export async function moreMenu(app: WriteApp, anchor: HTMLElement) {
  const recent = await api.recentFiles().catch(() => [] as string[]);
  const path = store.get().path;
  const items: MenuItem[] = [];
  if (library.root) {
    const c = library.collectionOf(path);
    items.push(
      { head: 'Library' },
      { label: 'Today’s journal entry', icon: 'sunrise', kbd: 'Ctrl+J', run: () => void library.openToday(app) },
      {
        label: c && c.kind !== 'journal' ? (c.kind === 'book' ? `New chapter in ${c.title}` : `New page in ${c.title}`) : 'New page',
        icon: 'filePlus',
        kbd: 'Ctrl+Shift+J',
        run: () => void newPageHere(app),
      },
      { label: 'New notebook…', icon: 'notebook', run: () => void newCollection(app, 'notebook') },
      { label: 'New book…', icon: 'book', run: () => void newCollection(app, 'book') },
      ...(c?.kind === 'book' ? [{ label: `Compile “${c.title}”`, icon: 'fileDown', run: () => void library.compileBook(app, c) } as MenuItem] : []),
      ...(library.isHome() ? [] : [{ label: 'Back to library', icon: 'library', run: () => void notes.close().then(() => app.toggleSidebar(true)) } as MenuItem]),
      { label: 'Show library in folder', icon: 'folderOpen', run: () => library.reveal(library.has(path) ? path : null) },
      { sep: true },
    );
  }
  // Grouped, so the eye can jump to a section instead of reading 18 rows top to bottom.
  items.push(
    { head: 'File' },
    { label: 'Open…', icon: 'folderOpen', kbd: 'Ctrl+O', run: () => void app.open() },
    { label: 'Quick open…', icon: 'search', kbd: 'Ctrl+P', run: () => openQuickSwitcher(app) },
    {
      label: notes.folder ? (store.get().sidebar ? 'Hide sidebar' : 'Show sidebar') : 'Open folder…',
      icon: notes.folder ? 'panelLeft' : 'folder',
      kbd: notes.folder ? 'Ctrl+Shift+E' : 'Ctrl+Shift+O',
      run: () => (notes.folder ? app.toggleSidebar() : void app.openFolder()),
    },
    { label: 'New from template…', icon: 'template', run: () => openTemplates(app) },
    { label: 'Save', icon: 'save', kbd: 'Ctrl+S', run: () => void app.save() },
    { label: 'Save as…', icon: 'save', kbd: 'Ctrl+Shift+S', run: () => void app.saveAs() },
    { label: 'Print…', icon: 'printer', kbd: 'Ctrl+Alt+P', run: () => app.print() },
    { label: 'Version history…', icon: 'history', disabled: !path, run: () => void openHistory(app) },
    {
      label: notes.isPinned(path) ? 'Unpin from recent' : 'Pin to recent',
      icon: 'pin',
      disabled: !path,
      title: path ? undefined : 'Save the document first',
      run: () => notes.togglePin(path),
    },
  );
  items.push(...pinnedAndRecent(app, recent, () => false, 6));
  if (recent.length) {
    items.push({
      label: 'Clear recent files',
      icon: 'trash',
      run: () => void api.clearRecent(),
    });
  }
  items.push(
    { sep: true },
    { head: 'Window' },
    { label: 'New tab', icon: 'filePlus', kbd: 'Ctrl+T', run: () => void app.newTab() },
    { label: 'Close tab', icon: 'x', kbd: 'Ctrl+W', run: () => void app.closeTab() },
    { label: 'New window', icon: 'appWindow', kbd: 'Ctrl+Shift+N', run: () => void app.newWindow() },
    { label: app.split ? 'Close split view' : 'Split view', icon: 'columns', kbd: 'Ctrl+Alt+\\', run: () => void app.toggleSplit() },
    { sep: true },
    { head: 'Find & view' },
    { label: 'Find and replace', icon: 'search', kbd: 'Ctrl+H', run: () => app.hooks.openFind(true) },
    { label: 'Find in folder…', icon: 'folderSearch', kbd: 'Ctrl+Shift+F', run: () => openFolderSearch(app) },
    { label: 'Source view', icon: 'fileCode', kbd: 'Ctrl+Shift+M', run: () => app.hooks.toggleSource() },
    { sep: true },
    { label: 'All commands', icon: 'command', kbd: 'Ctrl+/', run: () => app.hooks.openPalette() },
    { label: 'Settings', icon: 'settings', kbd: 'Ctrl+,', run: () => app.hooks.openSettings() },
    { label: 'Help', icon: 'help', kbd: 'F1', run: () => app.hooks.openHelp() },
  );
  openMenu(anchor, items, { label: 'More actions', align: 'end', minWidth: 260 });
}

/** Title-bar ⌄ menu: the open tabs, then recent files not already open, then Open… */
export async function recentMenu(app: WriteApp, anchor: HTMLElement) {
  const recent = await api.recentFiles().catch(() => [] as string[]);
  const items: MenuItem[] = [{ head: 'Open tabs' }];
  app.tabs.forEach((t, i) => {
    items.push({
      label: t.title + (t.dirty ? ' •' : ''),
      title: t.path ?? t.title,
      icon: t === app.active ? 'check' : 'fileText',
      kbd: i < 8 ? `Ctrl+${i + 1}` : undefined,
      selected: t === app.active,
      run: () => void app.activate(t).then(() => app.editor.commands.focus()),
      // Close without switching to it unless it has unsaved changes (then it asks first).
      // With tabs left, the list opens again so several can be closed in a row.
      remove: {
        label: `Close ${t.title}`,
        run: () =>
          void app.closeTab(t, t.dirty).then((closed) => {
            if (closed && app.tabs.length > 1) void recentMenu(app, anchor);
            else app.editor.commands.focus();
          }),
      },
    });
  });
  items.push(...pinnedAndRecent(app, recent, (p) => app.tabs.some((t) => samePath(t.path, p)), 8));
  const path = app.active.path;
  items.push(
    { sep: true },
    { label: 'Quick open…', icon: 'search', kbd: 'Ctrl+P', run: () => openQuickSwitcher(app) },
    ...(path ? [{ label: notes.isPinned(path) ? 'Unpin this document' : 'Pin this document', icon: 'pin' as const, run: () => notes.togglePin(path) }] : []),
    { label: 'New tab', icon: 'filePlus', kbd: 'Ctrl+T', run: () => void app.newTab() },
    { label: app.split ? 'Move tab to other pane' : 'Open tab in split view', icon: 'columns', run: () => void app.moveToOtherPane() },
    { label: 'Open…', icon: 'folderOpen', kbd: 'Ctrl+O', run: () => void app.open() },
  );
  if (recent.length) items.push({ label: 'Clear recent files', icon: 'trash', run: () => void api.clearRecent() });
  openMenu(anchor, items, { label: 'Open tabs and recent documents', minWidth: 300 });
}
