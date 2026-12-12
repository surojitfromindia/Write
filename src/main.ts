import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/source-serif-4/opsz-italic.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/editor.css';
import './styles/dock.css';
import './styles/features.css';
import './styles/print.css';

import { WriteApp } from './app';
import { openPalette } from './components/CommandPalette';
import { openFolderSearch } from './components/FolderSearch';
import { openQuickSwitcher } from './components/QuickSwitcher';
import { Sidebar } from './components/Sidebar';
import { notes } from './lib/notes';
import { library } from './lib/library';
import { newPageHere } from './components/Library';
import { refreshLinks, setLinkHost } from './lib/wikilinks';
import { SourceMode } from './components/SourceMode';
import { setSlashHost } from './lib/slash';
import { isModalOpen } from './components/Dialog';
import type { Editor } from '@tiptap/core';
import { createEditor } from './components/Editor';
import { Panes } from './components/Panes';
import { FindBar } from './components/FindBar';
import { closeMenus, isMenuOpen } from './components/Menu';
import { Outline } from './components/Outline';
import { SectionJumper } from './components/SectionJumper';
import { SelectionMenu } from './components/SelectionMenu';
import { openSettings } from './components/Settings';
import { openHelp } from './components/Help';
import { StatusBar } from './components/StatusBar';
import { Pomodoro } from './components/Pomodoro';
import { TitleBar } from './components/TitleBar';
import { TableTools } from './components/TableTools';
import { Toolbar } from './components/Toolbar';
import { WritingAids } from './components/WritingAids';
import { WikiPreview } from './components/WikiPreview';
import { inTauri } from './lib/backend';
import { h } from './lib/dom';
import { bootSettings } from './lib/settings';
import { baseline, recordWords } from './lib/stats';
import { store } from './lib/state';
import { isMac } from './lib/platform';
import { win } from './lib/win';

// Optional heading font: drop CircularStd-*.woff2 files into src/fonts/.
const circular = import.meta.glob('./fonts/CircularStd-*.woff2', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
for (const [file, url] of Object.entries(circular)) {
  const name = file.split('/').pop()!.replace(/\.woff2$/, '');
  const weight = /black/i.test(name) ? 900 : /bold/i.test(name) ? 700 : /medium/i.test(name) ? 500 : 400;
  const style = /italic/i.test(name) ? 'italic' : 'normal';
  const face = new FontFace('Circular Std', `url(${url}) format('woff2')`, { weight: String(weight), style, display: 'swap' });
  document.fonts.add(face);
}

// ── Build the window ──────────────────────────────────────────────────────
// `mac`: the system draws the window buttons (top left) — see the .mac rules in app.css.
const root = h('div', { class: isMac ? 'ed b-ink mac' : 'ed b-ink' });
document.getElementById('app')!.append(root);

const app = new WriteApp(root);
app.applySettings(bootSettings()); // theme/accent before first paint

// Each pane has its own editor. Their events drive the chrome only while that
// pane is focused (app.editor is always the focused pane's editor).
let wired = false;
function makeEditor(mount: HTMLElement): Editor {
  const ed = createEditor(mount, (files) => files.forEach((f) => void app.insertImageFile(f)));
  const mine = () => wired && ed === app.editor;
  ed.on('transaction', ({ transaction }) => {
    if (!mine()) return;
    toolbar.update();
    selMenu.update();
    tableTools.update();
    status.updateSelection();
    aids.onTransaction(ed, transaction);
    aids.updateCaret();
    if (store.get().focus) jumper.refresh();
    if (transaction.docChanged) {
      // Opening or restoring a document is not writing.
      if (transaction.getMeta('addToHistory') === false) baseline(app.active, ed.storage.characterCount.words());
      else recordWords(app.active, ed.storage.characterCount.words());
      outline.update();
      status.update();
      find.update();
    }
  });
  ed.on('update', () => {
    if (!mine()) return;
    outline.update();
    jumper.update();
    status.update();
  });
  ed.on('blur', () => {
    if (!mine()) return;
    selMenu.onBlur();
    aids.updateCaret();
    setTimeout(() => tableTools.update());
  });
  ed.on('focus', () => {
    if (mine()) {
      selMenu.update();
      aids.updateCaret();
    }
  });
  return ed;
}

const titleBar = TitleBar(app);
const panes = Panes(app, titleBar.slot, makeEditor);
app.init(panes.create());

const toolbar = Toolbar(app);
const outline = Outline(app);
const meta = h('span', { class: 'meta' });
const status = StatusBar(app, meta);
status.el.querySelector('.sb-right')?.prepend(Pomodoro(app).el);
const sidebar = Sidebar(app);
const body = h('div', { class: 'body' }, sidebar.el, outline.el, panes.el);
// The dock floats over the writing area (both panes in split view), not the side panels.
panes.el.append(toolbar.el);
root.append(titleBar.el, body, status.el);

// Calm while typing: the dock fades out while you write and comes back
// as soon as you move the pointer, or when one of its controls has keyboard focus.
const wake = () => root.classList.remove('typing');
root.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (!t?.closest('.ProseMirror') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length !== 1 && e.key !== 'Enter' && e.key !== 'Backspace') return;
  root.classList.add('typing');
});
let lastX = -1;
let lastY = -1;
window.addEventListener('pointermove', (e) => {
  // Ignore the synthetic move some webviews send while the text scrolls under a still pointer.
  if (Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) < 4) return;
  lastX = e.clientX;
  lastY = e.clientY;
  wake();
});
window.addEventListener('blur', wake);

const aids = WritingAids(app);
const selMenu = SelectionMenu(app);
const find = FindBar(app);
body.append(find.el);
const jumper = SectionJumper(app);
setSlashHost(app);
setLinkHost({
  pathOf: (view) => app.panes.find((p) => p.editor.view === view)?.active.path ?? null,
  openLink: (target, view) => void app.openWikiLink(target, app.panes.find((p) => p.editor.view === view)?.active.path ?? app.active.path),
  showTag: (tag) => app.showTag(tag),
});
const source = SourceMode(app);
const tableTools = TableTools(app);
root.append(selMenu.el, jumper.el, tableTools.el);

app.attach({
  openFind: (replace) => find.open(replace),
  openFindWith: (query, matchCase) => find.openWith(query, matchCase),
  toggleSource: () => source.toggle(),
  openPalette: () => openPalette(app),
  openSettings: () => openSettings(app),
  openHelp: () => openHelp(app),
  openLink: () => selMenu.openLink(),
  openComment: () => selMenu.openComment(),
  hideSelectionMenu: () => selMenu.hide(),
  openSwitcher: () => titleBar.openSwitcher(),
  tabSwitched: () => {
    baseline(app.active, app.editor.storage.characterCount.words());
    toolbar.update();
    selMenu.hide();
    outline.update();
    status.update();
    status.updateSelection();
    find.update();
    jumper.update();
    tableTools.update();
    source.refresh();
    renderMeta();
    refreshLinks(app.editor.view);
  },
  openFolderSearch: () => openFolderSearch(app),
  showTag: (tag) => notes.setTag(tag),
  openGoal: () => status.openGoal(),
  caretChanged: () => aids.updateCaret(),
  createPane: () => panes.create(),
  layoutChanged: () => panes.layout(),
});
panes.layout();
wired = true;
WikiPreview(app);

// Status bar meta: "Draft · Last edited 2 minutes ago".
function relative(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
  const d = new Date(t);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'at ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return 'on ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
function renderMeta() {
  const s = store.get();
  const kind = !s.path ? 'Draft' : s.format === 'md' ? 'Markdown' : s.format === 'txt' ? 'Plain text' : 'Web page';
  meta.textContent = s.lastEdited ? `${kind} · Last edited ${relative(s.lastEdited)}` : kind;
}
store.on((_s, c) => {
  if (c.has('lastEdited') || c.has('path') || c.has('format')) renderMeta();
});
setInterval(renderMeta, 30_000);
renderMeta();

// ── Keyboard ──────────────────────────────────────────────────────────────
window.addEventListener(
  'keydown',
  (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (fn: () => void) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    if (e.key === 'F11') return run(() => app.toggleFocus());
    // macOS: F11 shows the desktop, so focus mode also answers to ⌃⌘F (the Mac full-screen keys).
    if (isMac && e.ctrlKey && e.metaKey && e.code === 'KeyF') return run(() => app.toggleFocus());
    // macOS: ⌘H hides the app, so Find and replace is ⌥⌘F (the usual Mac shortcut).
    if (isMac && e.metaKey && e.altKey && e.code === 'KeyF') return run(() => find.open(true));
    if (e.key === 'F6' && app.split && !isModalOpen()) return run(() => app.focusOtherPane());
    if (ctrl && e.altKey && !isModalOpen()) {
      if (e.code === 'Backslash') return run(() => void app.toggleSplit());
      if (e.code === 'KeyP' && !e.shiftKey) return run(() => app.print());
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const side = e.key === 'ArrowLeft' ? 0 : 1;
        if (e.shiftKey) {
          // Move the tab toward that side (opening the split if needed).
          const here = app.panes.indexOf(app.focused);
          if (!app.split ? side === 1 : here !== side) return run(() => void app.moveToOtherPane());
          return run(() => {});
        }
        if (app.split) return run(() => app.focusPaneAt(side));
      }
    }
    if (ctrl && !e.altKey && !e.shiftKey && k === 'r' && !isModalOpen()) return run(() => titleBar.openSwitcher());
    if (e.key === 'F5' || (ctrl && k === 'r') || (ctrl && e.shiftKey && k === 'i' && !import.meta.env.DEV)) return e.preventDefault();
    if (isModalOpen()) return; // dialogs handle their own keys
    if (e.key === 'F1' || (ctrl && !e.altKey && e.shiftKey && (e.key === '?' || e.key === '/' || e.code === 'Slash'))) return run(() => openHelp(app));
    if (ctrl && !e.altKey) {
      if (k === 'n' && !e.shiftKey) return run(() => void app.newDoc());
      if (k === 'j' && !e.shiftKey) return run(() => void library.openToday(app));
      if (k === 'j' && e.shiftKey) return run(() => void newPageHere(app));
      if (k === 'n' && e.shiftKey) return run(() => void app.newWindow());
      if (k === 't' && !e.shiftKey) return run(() => void app.newTab());
      if (k === 'w' && !e.shiftKey) return run(() => void app.closeTab());
      if (e.key === 'Tab') return run(() => void app.cycleTab(e.shiftKey ? -1 : 1));
      if (!e.shiftKey && /^[1-9]$/.test(e.key)) return run(() => void app.goToTab(Number(e.key)));
      if (k === 'o' && e.shiftKey) return run(() => void app.openFolder());
      if (k === 'o') return run(() => void app.open());
      if (k === 'e' && e.shiftKey) return run(() => app.toggleSidebar());
      if (k === 's' && e.shiftKey) return run(() => void app.saveAs());
      if (k === 'w' && e.shiftKey) return run(() => app.togglePageWidth());
      if (k === 's') return run(() => void app.save());
      if (k === 'p' && !e.shiftKey) return run(() => openQuickSwitcher(app));
      if (k === 'f' && e.shiftKey) return run(() => openFolderSearch(app));
      if (k === 'm' && e.shiftKey) return run(() => source.toggle());
      if (k === 'f') return run(() => find.open(false));
      if (k === 'h' && !e.shiftKey) return run(() => find.open(true));
      if (k === '/' || (e.shiftKey && k === 'p')) return run(() => openPalette(app));
      if (k === '\\') return run(() => app.toggleOutline());
      if (k === ',') return run(() => openSettings(app));
      if (k === 'k') return run(() => selMenu.openLink());
      if (k === '=' || k === '+') return run(() => app.zoomBy(10));
      if (k === '-' || k === '_') return run(() => app.zoomBy(-10));
      if (k === '0' && !e.shiftKey) return run(() => app.setZoom(100));
    }
    if (ctrl && e.altKey && k === 'm') return run(() => selMenu.openComment());
    if (store.get().focus && e.altKey && !ctrl && !e.shiftKey) {
      if (e.key === 'ArrowUp') return run(() => jumper.step(-1));
      if (e.key === 'ArrowDown') return run(() => jumper.step(1));
      if (k === 'o') return run(() => jumper.openList());
    }
    if (e.key === 'Escape' && !isMenuOpen() && !find.isOpen() && store.get().focus) {
      return run(() => app.toggleFocus(false));
    }
  },
  true,
);
// Ctrl+wheel zooms the paper (and stops WebView2's page zoom).
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    app.zoomBy(e.deltaY < 0 ? 10 : -10);
  },
  { passive: false },
);
// Native context menu only where it helps (spelling, cut/copy/paste).
window.addEventListener('contextmenu', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('.ProseMirror, input, textarea')) e.preventDefault();
});
window.addEventListener('blur', closeMenus);
window.addEventListener('beforeprint', () => selMenu.hide());

// ── Start ────────────────────────────────────────────────────────────────
// The chrome is already painted with the mirrored settings, so show the window
// on the first frame and fill in the document right after (cold start budget).
requestAnimationFrame(() => requestAnimationFrame(() => void win.show()));
// Holding ⌘/Ctrl turns [[links]] and #tags into click targets.
const modKey = (e: KeyboardEvent) => root.classList.toggle('mod-down', isMac ? e.metaKey : e.ctrlKey);
window.addEventListener('keydown', modKey);
window.addEventListener('keyup', modKey);
window.addEventListener('blur', () => root.classList.remove('mod-down'));

(async () => {
  await app.loadPersistedSettings();
  // The library first: it is the folder the sidebar shows when no other is open,
  // and today's journal entry is where a new session starts.
  await library.init();
  await notes.init(library.root);
  await app.start();
  if (!inTauri) document.title = `${store.get().title} — Write`;
  app.editor.commands.focus('start', { scrollIntoView: false });
})();
