// The app controller: owns the editor, the open tabs and their lifecycle
// (open, save, autosave, recovery, close) and view state (theme, accent, focus, zoom).
import type { Editor, JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { emit, listen } from '@tauri-apps/api/event';
import { api, bytesToBase64, errText, inTauri, type SessionLayout } from './lib/backend';
import { debounce, toast } from './lib/dom';
import { keys } from './lib/platform';
import { setImageResolver } from './lib/extensions';
import { docMeta } from './lib/docmeta';
import { freshState, getMarkdown, load, serializeDoc } from './lib/formats';
import { headings, goToSection } from './lib/headings';
import { LOCK_BYPASS } from './lib/lock';
import { library, safeName } from './lib/library';
import { notes, stem } from './lib/notes';
import { WELCOME_MD } from './lib/sample';
import { getFlag, loadSettings, saveSettings, setFlag } from './lib/settings';
import { fileName, formatOf, NEXT_LOOK, store, type Accent, type CaretStyle, type DocFont, type Format, type Grammar, type Look, type PageWidth, type Settings, type Snippet, type Theme, type CustomTag } from './lib/state';
import { makeTab, samePath, type Tab } from './lib/tabs';
import { win } from './lib/win';
import { ask } from './components/Dialog';
import { closeMenus } from './components/Menu';

const AUTOSAVE_MS = 1500;
const RECOVERY_MS = 1000;
/** A page is renamed after its title once typing has paused this long. */
const RENAME_MS = 2500;
const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
};

interface Recovery {
  path: string | null;
  format: Format;
  title: string;
  json: JSONContent;
  at: number;
}

/** The tab fields mirrored into `store` while the tab is active. */
type TabMeta = Partial<Pick<Tab, 'path' | 'format' | 'title' | 'dirty' | 'saving' | 'lastEdited'>>;

export interface Hooks {
  openFind(replace: boolean): void;
  /** Opens Find with `query` already entered. */
  openFindWith(query: string, matchCase: boolean): void;
  toggleSource(): void;
  openPalette(): void;
  openSettings(): void;
  openHelp(): void;
  openLink(): void;
  openComment(): void;
  hideSelectionMenu(): void;
  openSwitcher(): void;
  openGoal(): void;
  caretChanged(): void;
  /** After the active tab or the focused pane changed: refresh everything that shows the document. */
  tabSwitched(): void;
  openFolderSearch(): void;
  /** Shows the sidebar's list of notes with a tag. */
  showTag(tag: string): void;
  /** Builds the DOM and editor for a second pane. */
  createPane(): PaneParts;
  /** After the split was turned on/off, panes changed or the divider moved. */
  layoutChanged(): void;
}

export interface PaneParts {
  editor: Editor;
  area: HTMLElement;
  paper: HTMLElement;
}

/** One side of the split view: its own editor, document area and tabs. */
export interface Pane extends PaneParts {
  id: number;
  tabs: Tab[];
  active: Tab;
}

let nextPaneId = 1;

export class WriteApp {
  hooks!: Hooks;
  /** One pane, or two side by side in split view. */
  panes: Pane[] = [];
  focused!: Pane;
  split = false;
  /** Width of the first pane in split view, in percent. */
  ratio = 50;
  private loading = false;
  private closing = false;
  private mq = window.matchMedia('(prefers-color-scheme: dark)');
  private tabListeners = new Set<() => void>();
  private scrollFns: (() => void)[] = [];
  private beforeSwitch: ((pane: Pane) => void)[] = [];

  constructor(public root: HTMLElement) {}

  // The focused pane's editor, tabs and document area. Components use these,
  // so they always follow the pane the user is working in.
  get editor(): Editor {
    return this.focused.editor;
  }
  get tabs(): Tab[] {
    return this.focused.tabs;
  }
  set tabs(v: Tab[]) {
    this.focused.tabs = v;
  }
  get active(): Tab {
    return this.focused.active;
  }
  set active(v: Tab) {
    this.focused.active = v;
  }
  get docArea(): HTMLElement {
    return this.focused.area;
  }
  get paper(): HTMLElement {
    return this.focused.paper;
  }
  /** Every open tab, in both panes. */
  allTabs(): Tab[] {
    return this.panes.flatMap((p) => p.tabs);
  }
  paneOf(tab: Tab): Pane | undefined {
    return this.panes.find((p) => p.tabs.includes(tab));
  }
  /** Runs `fn` when any pane's document area scrolls. */
  onScroll(fn: () => void) {
    this.scrollFns.push(fn);
    for (const p of this.panes) p.area.addEventListener('scroll', fn, { passive: true });
  }

  /** Sets up the first pane; call before building the other components. */
  init(first: PaneParts) {
    this.focused = this.addPane(first);
    setImageResolver((src) => this.resolveImage(src));
  }

  attach(hooks: Hooks) {
    this.hooks = hooks;
    this.mq.addEventListener('change', () => this.applyView());
    store.on((_s, changed) => {
      if (changed.has('title') || changed.has('path')) win.setTitle(`${store.get().title} — Write`);
    });
  }

  /** Runs just before a pane shows a different tab (so pending edits land in the right document). */
  onBeforeTabChange(fn: (pane: Pane) => void) {
    this.beforeSwitch.push(fn);
  }

  /** Called when tabs are added, removed, reordered, switched, or change name/state. */
  onTabs(fn: () => void) {
    this.tabListeners.add(fn);
    return () => this.tabListeners.delete(fn);
  }
  private emitTabs() {
    for (const fn of this.tabListeners) fn();
    this.saveSession();
    this.reportOpenPaths();
  }

  /** Tells the backend which files this window has open (see openElsewhere). */
  private lastReported = '';
  private reportOpenPaths() {
    const paths = this.allTabs().filter((t) => t.path).map((t) => t.path!);
    const key = paths.join('|');
    if (key === this.lastReported) return;
    this.lastReported = key;
    void api.setOpenPaths(paths).catch(() => {});
  }

  /** A file is edited in one window only: if another has it, switch there instead. */
  private async openElsewhere(path: string): Promise<boolean> {
    if (!inTauri || this.allTabs().some((t) => samePath(t.path, path))) return false;
    return api.focusOpenPath(path).catch(() => false);
  }

  // ── Settings & view ─────────────────────────────────────────────────────
  applySettings(s: Settings) {
    store.set({ ...s });
    this.applyView();
  }

  async loadPersistedSettings() {
    this.applySettings(await loadSettings());
  }

  private persist() {
    const s = store.get();
    const settings: Settings = {
      theme: s.theme,
      accent: s.accent,
      font: s.font,
      autosave: s.autosave,
      outline: s.outline,
      zoom: s.zoom,
      spellcheck: s.spellcheck,
      wordGoal: s.wordGoal,
      pageWidth: s.pageWidth,
      caret: s.caret,
      typewriter: s.typewriter,
      dimOthers: s.dimOthers,
      sidebar: s.sidebar,
      slashMenu: s.slashMenu,
      liveBlocks: s.liveBlocks,
      repeatedWords: s.repeatedWords,
      readability: s.readability,
      snippetsOn: s.snippetsOn,
      snippets: s.snippets,
      customTags: s.customTags,
      pomodoro: s.pomodoro,
      pomoWork: s.pomoWork,
      pomoShort: s.pomoShort,
      pomoLong: s.pomoLong,
      progressBar: s.progressBar,
      grammar: s.grammar,
      lineGlow: s.lineGlow,
    };
    saveSettings(settings);
    // Other windows follow theme, accent, zoom… changes.
    if (inTauri) void emit('settings-changed', { from: win.label, settings }).catch(() => {});
  }

  async newWindow() {
    try {
      await api.newWindow();
    } catch (e) {
      toast(`Couldn’t open a new window: ${errText(e)}`);
    }
  }

  applyView() {
    const s = store.get();
    const look: Look = s.theme === 'system' ? (this.mq.matches ? 'dark' : 'light') : s.theme;
    store.set({ look });
    const c = this.root.classList;
    c.remove('b-ink', 'b-main', 'b-rose', 'b-teal', 'b-orchid');
    c.add('b-' + s.accent);
    c.toggle('dark', look === 'dark' || look === 'ink');
    c.toggle('theme-paper', look === 'paper');
    c.toggle('theme-ink', look === 'ink');
    c.toggle('serif', s.font === 'serif');
    c.toggle('sans', s.font === 'sans');
    c.toggle('focus', s.focus);
    c.toggle('full-width', s.pageWidth === 'full');
    c.toggle('no-outline', !s.outline);
    c.toggle('typewriter', s.typewriter);
    c.toggle('no-sidebar', !s.sidebar);
    c.toggle('caret-under', s.caret === 'underscore');
    document.body.classList.toggle('dark-boot', look === 'dark');
    document.body.classList.toggle('paper-boot', look === 'paper');
    document.body.classList.toggle('ink-boot', look === 'ink');
    this.syncWindowBorder(look);
    for (const p of this.panes) p.paper.style.zoom = String(s.zoom / 100);
    this.syncSpellcheck();
  }

  private syncSpellcheck() {
    // WebView2 underlines misspellings in elements with spellcheck=true.
    for (const p of this.panes) p.editor.view.dom.setAttribute('spellcheck', String(store.get().spellcheck));
  }

  // Windows 11 draws the rounded window border (coloured to match the theme);
  // the square CSS border is only kept where it can't (Windows 10, browser).
  private borderLook: Look | null = null;
  private syncWindowBorder(look: Look) {
    if (look === this.borderLook) return;
    // Assume the native border on first paint in the app to avoid a doubled edge.
    if (this.borderLook === null && inTauri) this.root.classList.add('native-border');
    this.borderLook = look;
    void api.setWindowBorder(look).then((ok) => this.root.classList.toggle('native-border', ok));
  }

  setTheme(theme: Theme) {
    store.set({ theme });
    this.applyView();
    this.persist();
  }
  toggleTheme() {
    this.setTheme(NEXT_LOOK[store.get().look]);
  }
  setAccent(accent: Accent) {
    store.set({ accent });
    this.applyView();
    this.persist();
  }
  setFont(font: DocFont) {
    store.set({ font });
    this.applyView();
    this.persist();
  }
  setPageWidth(pageWidth: PageWidth) {
    // Keep the reading position across the reflow.
    const ratio = this.docArea.scrollTop / Math.max(1, this.docArea.scrollHeight);
    store.set({ pageWidth });
    this.applyView();
    this.docArea.scrollTop = ratio * this.docArea.scrollHeight;
    this.persist();
  }
  togglePageWidth() {
    this.setPageWidth(store.get().pageWidth === 'full' ? 'page' : 'full');
  }
  setSpellcheck(spellcheck: boolean) {
    store.set({ spellcheck });
    this.syncSpellcheck();
    this.persist();
  }
  setCaret(caret: CaretStyle) {
    store.set({ caret });
    this.applyView();
    this.persist();
    this.hooks.caretChanged();
  }
  setTypewriter(typewriter: boolean) {
    store.set({ typewriter });
    this.applyView();
    this.persist();
  }
  setDimOthers(dimOthers: boolean) {
    store.set({ dimOthers });
    this.persist();
  }
  /** One of the opt-in extras (slash menu, live blocks, repeated words, readability, snippets). */
  setExtra(key: 'slashMenu' | 'liveBlocks' | 'repeatedWords' | 'readability' | 'snippetsOn' | 'pomodoro' | 'progressBar' | 'lineGlow', on: boolean) {
    store.set({ [key]: on });
    this.persist();
  }
  setGrammar(grammar: Grammar) {
    store.set({ grammar });
    this.persist();
  }
  /** Pomodoro lengths in minutes (1–180). */
  setPomoLength(key: 'pomoWork' | 'pomoShort' | 'pomoLong', minutes: number) {
    const d = { pomoWork: 25, pomoShort: 5, pomoLong: 15 }[key];
    store.set({ [key]: Math.min(180, Math.max(1, Math.round(minutes) || d)) });
    this.persist();
  }
  setSnippets(snippets: Snippet[], customTags?: CustomTag[]) {
    store.set(customTags ? { snippets, customTags } : { snippets });
    this.persist();
  }
  setWordGoal(n: number) {
    store.set({ wordGoal: Math.min(1_000_000, Math.max(0, Math.round(n) || 0)) });
    this.persist();
  }
  setAutosave(autosave: boolean) {
    store.set({ autosave });
    this.persist();
    if (autosave) this.allTabs().filter((t) => t.dirty).forEach((t) => this.scheduleAutosave(t));
  }
  toggleOutline(force?: boolean) {
    if (store.get().focus) this.toggleFocus(false);
    store.set({ outline: force ?? !store.get().outline });
    this.applyView();
    this.persist();
  }
  // ── Folder, links and tags ──────────────────────────────────────────────
  /** Opens a folder in the sidebar (native picker). */
  async openFolder() {
    if (await notes.pick(this.active.path)) this.toggleSidebar(true);
  }

  /** Shows or hides the folder sidebar; with no folder open, offers to open one. */
  toggleSidebar(force?: boolean) {
    const show = force ?? (!notes.folder || !store.get().sidebar);
    if (show && !notes.folder) return void this.openFolder();
    if (store.get().focus && show) this.toggleFocus(false);
    store.set({ sidebar: show });
    this.applyView();
    this.persist();
  }

  /** Follows a [[link]]: opens the note (at its #heading), or offers to create it. */
  async openWikiLink(target: string, from: string | null = this.active.path) {
    const [name, heading] = target.split('#');
    if (!notes.folder) {
      toast(keys('Open a folder (Ctrl+Shift+O) to follow links between notes'));
      return;
    }
    let note = notes.resolve(name, from);
    if (!note && name.trim()) {
      if (notes.loading) await notes.refresh();
      note = notes.resolve(name, from);
    }
    let path = note?.path ?? null;
    if (!path) {
      if (!name.trim()) return;
      const choice = await ask({
        title: `Create “${name.trim()}”?`,
        body: `There’s no note called “${name.trim()}” in ${fileName(notes.folder.replace(/[\\/]+$/, ''))} yet.`,
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'create', label: 'Create note', primary: true },
        ],
      });
      if (choice !== 'create') return;
      path = await notes.create(name, from);
      if (!path) return;
    }
    try {
      await this.openPath(path);
    } catch {
      return;
    }
    if (heading?.trim()) {
      const want = heading.trim().toLowerCase();
      const hit = headings(this).find((x) => x.text.toLowerCase() === want);
      if (hit) requestAnimationFrame(() => goToSection(this, hit));
    }
  }

  showTag(tag: string) {
    if (!notes.folder) {
      toast(keys('Open a folder (Ctrl+Shift+O) to see every note with a tag'));
      return;
    }
    this.toggleSidebar(true);
    this.hooks.showTag(tag);
  }

  toggleFocus(force?: boolean) {
    const focus = force ?? !store.get().focus;
    store.set({ focus });
    this.applyView();
    this.hooks.hideSelectionMenu();
  }
  setZoom(z: number) {
    const zoom = Math.min(200, Math.max(50, Math.round(z / 10) * 10));
    // Keep the reading position while zooming.
    const ratio = this.docArea.scrollTop / Math.max(1, this.docArea.scrollHeight);
    store.set({ zoom });
    this.applyView();
    this.docArea.scrollTop = ratio * this.docArea.scrollHeight;
    this.persist();
  }
  zoomBy(step: number) {
    this.setZoom(store.get().zoom + step);
  }

  // ── Panes (split view) ──────────────────────────────────────────────────
  private addPane(parts: PaneParts): Pane {
    const tab = makeTab();
    const pane: Pane = { ...parts, id: nextPaneId++, tabs: [tab], active: tab };
    this.panes.push(pane);
    parts.editor.on('update', () => this.onEdit(pane));
    parts.editor.on('focus', () => this.focusPane(pane));
    parts.area.addEventListener('mousedown', () => this.focusPane(pane));
    for (const fn of this.scrollFns) parts.area.addEventListener('scroll', fn, { passive: true });
    parts.paper.style.zoom = String(store.get().zoom / 100);
    parts.editor.view.dom.setAttribute('spellcheck', String(store.get().spellcheck));
    return pane;
  }

  /** Makes `pane` the one the toolbar, outline, status bar and shortcuts act on. */
  focusPane(pane: Pane) {
    if (pane === this.focused || !this.panes.includes(pane)) return;
    closeMenus();
    this.hooks.hideSelectionMenu();
    this.focused = pane;
    const t = pane.active;
    store.set({ path: t.path, format: t.format, title: t.title, dirty: t.dirty, saving: t.saving, lastEdited: t.lastEdited });
    this.hooks.tabSwitched();
    this.emitTabs();
  }

  focusOtherPane() {
    const other = this.panes.find((p) => p !== this.focused);
    if (!other) return;
    this.focusPane(other);
    other.editor.commands.focus();
  }

  focusPaneAt(i: 0 | 1) {
    const p = this.panes[i];
    if (!p) return;
    this.focusPane(p);
    p.editor.commands.focus();
  }

  private secondPane(): Pane {
    return this.panes[1] ?? this.addPane(this.hooks.createPane());
  }

  /** Turns split view on (the current tab goes to the right) or off (tabs merge). */
  async toggleSplit() {
    if (this.split) await this.unsplit();
    else await this.moveToOtherPane();
  }

  /** Moves a tab to the other pane, opening the split view if needed. */
  async moveToOtherPane(tab: Tab = this.active) {
    const src = this.paneOf(tab);
    if (!src) return;
    if (!this.split) {
      const right = this.secondPane();
      this.split = true;
      this.hooks.layoutChanged();
      await this.moveTabTo(tab, right, true);
    } else {
      const dst = this.panes.find((p) => p !== src)!;
      await this.moveTabTo(tab, dst);
    }
    this.editor.commands.focus();
  }

  /**
   * Moves `tab` into `dst`. Each pane's editor has its own schema, so the
   * document is carried over as JSON (the tab's undo history starts afresh).
   */
  async moveTabTo(tab: Tab, dst: Pane, keepSource = false, index?: number) {
    const src = this.paneOf(tab);
    if (!src || src === dst) return;
    const live = src.active === tab;
    const state = live ? src.editor.state : tab.state;
    if (live) tab.scrollTop = src.area.scrollTop;
    const json = state ? state.doc.toJSON() : null;
    const head = state?.selection.head ?? 1;

    // Take it out of the source pane.
    const i = src.tabs.indexOf(tab);
    src.tabs.splice(i, 1);
    let closeSource = false;
    if (!src.tabs.length) {
      if (keepSource || !this.split) {
        const blank = makeTab();
        blank.state = freshState(src.editor);
        src.tabs.push(blank);
      } else closeSource = true;
    }
    if (!closeSource && live) await this.activate(src.tabs[Math.min(i, src.tabs.length - 1)]);

    // Put it in the destination, replacing an untouched blank tab there.
    if (dst.tabs.length === 1 && this.isBlank(dst.tabs[0]) && dst.tabs[0] !== tab) dst.tabs.splice(0, 1);
    dst.tabs.splice(index ?? dst.tabs.length, 0, tab);
    if (json) {
      const doc = dst.editor.schema.nodeFromJSON(json);
      const s = freshState(dst.editor, doc);
      tab.state = s.apply(s.tr.setSelection(TextSelection.near(doc.resolve(Math.min(head, doc.content.size)))));
    } else tab.state = tab.path ? null : freshState(dst.editor);
    await this.activate(tab);
    if (closeSource) this.removePane(src);
    else this.emitTabs();
  }

  /** Closes split view, moving the second pane's tabs into the first. */
  async unsplit() {
    if (!this.split) return;
    const keep = this.focused;
    const [a, b] = this.panes;
    const focusedTab = this.active;
    for (const t of [...b.tabs]) {
      if (this.isBlank(t)) continue;
      await this.moveTabTo(t, a, true);
    }
    if (this.panes.includes(b)) this.removePane(b);
    const back = this.paneOf(focusedTab) ? focusedTab : keep === a ? a.active : focusedTab;
    if (this.paneOf(back)) await this.activate(back);
    this.editor.commands.focus();
  }

  private removePane(p: Pane) {
    const i = this.panes.indexOf(p);
    if (i < 0 || this.panes.length < 2) return;
    for (const t of p.tabs) clearTimeout(t.autosaveTimer);
    this.panes.splice(i, 1);
    this.split = false;
    if (this.focused === p) {
      const other = this.panes[0];
      this.focused = other;
      const t = other.active;
      store.set({ path: t.path, format: t.format, title: t.title, dirty: t.dirty, saving: t.saving, lastEdited: t.lastEdited });
      this.hooks.tabSwitched();
    }
    this.hooks.layoutChanged();
    p.editor.destroy();
    this.emitTabs();
  }

  setRatio(r: number, save = true) {
    const next = Math.min(80, Math.max(20, Math.round(r)));
    if (next !== this.ratio) {
      this.ratio = next;
      this.hooks.layoutChanged();
    }
    if (save) this.saveSession();
  }

  // ── Tabs ────────────────────────────────────────────────────────────────
  private setTab(tab: Tab, patch: TabMeta) {
    Object.assign(tab, patch);
    if (tab === this.active) store.set(patch);
    this.emitTabs();
  }

  /** The tab's document, wherever it currently lives. */
  private docOf(tab: Tab): PMNode {
    const p = this.paneOf(tab);
    if (p && p.active === tab) return p.editor.state.doc;
    return (tab.state ?? freshState(this.editor)).doc;
  }

  private editorOf(tab: Tab): Editor {
    return (this.paneOf(tab) ?? this.focused).editor;
  }

  private applyTr(tab: Tab, tr: Transaction) {
    const p = this.paneOf(tab);
    if (p && p.active === tab) {
      this.loading = true;
      p.editor.view.dispatch(tr);
      this.loading = false;
    } else if (tab.state) {
      tab.state = tab.state.apply(tr);
    }
  }

  private trFor(tab: Tab): Transaction {
    const p = this.paneOf(tab);
    return p && p.active === tab ? p.editor.state.tr : (tab.state ?? freshState(this.editorOf(tab))).tr;
  }

  private isBlank(tab: Tab) {
    return !tab.path && !tab.dirty && this.docOf(tab).textContent.trim() === '' && this.docOf(tab).childCount <= 1;
  }

  /** Shows `tab` in the editor; reads a restored tab's file on first view. */
  async activate(tab: Tab) {
    const pane = this.paneOf(tab);
    if (pane) this.focusPane(pane);
    if (tab !== this.active) {
      for (const fn of this.beforeSwitch) fn(this.focused);
      const cur = this.active;
      if (this.tabs.includes(cur)) {
        cur.state = this.editor.state;
        cur.scrollTop = this.docArea.scrollTop;
      }
      closeMenus();
      this.hooks.hideSelectionMenu();
      this.active = tab;
      this.loading = true;
      try {
        this.editor.view.updateState(tab.state ?? freshState(this.editor));
      } finally {
        this.loading = false;
      }
      store.set({ path: tab.path, format: tab.format, title: tab.title, dirty: tab.dirty, saving: tab.saving, lastEdited: tab.lastEdited });
      this.syncSpellcheck();
      this.docArea.scrollTop = tab.scrollTop;
      this.hooks.tabSwitched();
      this.emitTabs();
    }
    if (!tab.state && tab.path) {
      tab.state = this.editor.state; // mark as loading, so we don't read it twice
      try {
        const doc = await api.readDocument(tab.path);
        if (this.active === tab) this.loadContent(tab, doc.contents, formatOf(doc.path), doc.path);
      } catch (e) {
        toast(`Couldn’t open ${fileName(tab.path)}: ${errText(e)}`);
        this.closeTab(tab, false);
      }
    }
  }

  private addTab(init: Partial<Tab> = {}, after: Tab | null = this.active): Tab {
    const tab = makeTab(init);
    const i = after ? this.tabs.indexOf(after) : -1;
    this.tabs.splice(i >= 0 ? i + 1 : this.tabs.length, 0, tab);
    return tab;
  }

  async newTab() {
    const tab = this.addTab();
    tab.state = freshState(this.editor);
    await this.activate(tab);
    this.editor.commands.focus('start');
  }

  /** Closes a tab (asking to save if needed). Returns false if cancelled. */
  async closeTab(tab: Tab = this.active, confirm = true): Promise<boolean> {
    if (confirm) {
      if (tab !== this.active) await this.activate(tab);
      if (!(await this.confirmDiscard(tab))) return false;
    }
    clearTimeout(tab.autosaveTimer);
    const pane = this.paneOf(tab);
    if (!pane) return true;
    const i = pane.tabs.indexOf(tab);
    pane.tabs.splice(i, 1);
    if (!pane.tabs.length && this.split) {
      // Closing the last tab in a pane closes the pane.
      this.removePane(pane);
    } else {
      if (!pane.tabs.length) {
        const blank = makeTab();
        blank.state = freshState(pane.editor);
        pane.tabs.push(blank);
      }
      if (tab === pane.active) await this.activate(pane.tabs[Math.min(i, pane.tabs.length - 1)]);
      else this.emitTabs();
    }
    this.recovery();
    this.editor.commands.focus();
    return true;
  }

  async cycleTab(dir: 1 | -1) {
    const i = this.tabs.indexOf(this.active);
    await this.activate(this.tabs[(i + dir + this.tabs.length) % this.tabs.length]);
    this.editor.commands.focus();
  }

  async goToTab(n: number) {
    const tab = n === 9 ? this.tabs[this.tabs.length - 1] : this.tabs[n - 1];
    if (tab) {
      await this.activate(tab);
      this.editor.commands.focus();
    }
  }

  /** Reorders a tab within its pane. */
  moveTab(tab: Tab, to: number) {
    const tabs = this.paneOf(tab)?.tabs;
    if (!tabs) return;
    tabs.splice(tabs.indexOf(tab), 1);
    tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, tab);
    this.emitTabs();
  }

  private saveSession = debounce(() => {
    if (win.label !== 'main') return; // the main window's tabs are the session
    const [a, b] = this.panes;
    const kept = (t: Tab) => !!t.path && !t.fresh;
    const list0 = a.tabs.filter(kept);
    const list1 = this.split && b ? b.tabs.filter(kept) : [];
    const all = [...list0, ...list1];
    const active = Math.max(0, all.indexOf(this.active));
    // The split comes back only if both panes have files in them.
    const layout: SessionLayout | null =
      list0.length && list1.length
        ? { split: true, ratio: this.ratio, second: list0.length, active0: Math.max(0, list0.indexOf(a.active)), active1: Math.max(0, list1.indexOf(b.active)), focused: this.panes.indexOf(this.focused) }
        : null;
    void api.setSession(all.map((t) => t.path!), active, layout).catch(() => {});
  }, 300);

  // ── Document helpers ────────────────────────────────────────────────────
  private deriveTitle(tab: Tab): string {
    if (library.has(tab.path)) {
      if (library.entryDate(tab.path)) return library.titleOf(tab.path!);
      return this.firstLine(tab) || (/^Untitled( \d+)?$/.test(stem(tab.path!)) ? 'Untitled' : stem(tab.path!));
    }
    const name = fileName(tab.path);
    if (name) return name.replace(/\.(md|markdown|txt|html?)$/i, '');
    const first = this.docOf(tab).firstChild;
    const text = first?.type.name === 'heading' ? first.textContent.trim() : '';
    return text || 'Untitled';
  }

  /** The text of a document's first block: a library page's title. */
  private firstLine(tab: Tab): string {
    const first = this.docOf(tab).firstChild;
    return (first?.textContent ?? '').trim().slice(0, 120);
  }

  private refreshTitle(tab: Tab) {
    const title = this.deriveTitle(tab);
    if (title !== tab.title) this.setTab(tab, { title });
  }

  /** Fills the active tab with a document (not an edit: no undo history, clean). */
  private loadContent(tab: Tab, contents: string | JSONContent, format: Format, path: string | null) {
    if (tab !== this.active) return;
    this.loading = true;
    try {
      tab.imageCache.clear();
      this.setTab(tab, { path, format });
      if (typeof contents === 'string') load(this.editor, contents, format);
      else this.editor.view.updateState(freshState(this.editor, this.editor.schema.nodeFromJSON(contents)));
      this.editor.commands.setTextSelection(1);
      // Let the outline, toolbar and status bar refresh (ignored by onEdit while loading).
      this.editor.emit('update', { editor: this.editor, transaction: this.editor.state.tr });
    } finally {
      this.loading = false;
    }
    tab.state = this.editor.state;
    clearTimeout(tab.autosaveTimer);
    this.setTab(tab, { dirty: false, saving: false, lastEdited: 0 });
    this.refreshTitle(tab);
    this.docArea.scrollTop = 0;
    this.hooks.tabSwitched();
  }

  private onEdit(pane: Pane) {
    if (this.loading) return;
    const tab = pane.active;
    this.setTab(tab, { dirty: true, lastEdited: Date.now() });
    this.refreshTitle(tab);
    this.scheduleAutosave(tab);
    this.recovery();
  }

  /** Library documents always save themselves; other files when autosave is on. */
  autosaves(tab: Tab): boolean {
    return !!tab.path && (store.get().autosave || library.has(tab.path));
  }

  private scheduleAutosave(tab: Tab = this.active) {
    clearTimeout(tab.autosaveTimer);
    if (!this.autosaves(tab)) return;
    tab.autosaveTimer = window.setTimeout(() => {
      if (this.autosaves(tab) && tab.dirty && !tab.saving && this.paneOf(tab)) void this.save(tab);
    }, AUTOSAVE_MS);
  }

  /** Notebook pages and book chapters are named after their first line, once typing pauses. */
  private scheduleRename(tab: Tab) {
    clearTimeout(tab.renameTimer);
    const c = library.collectionOf(tab.path);
    if (!c || c.kind === 'journal') return;
    tab.renameTimer = window.setTimeout(() => void this.renameAfterTitle(tab), RENAME_MS);
  }

  private async renameAfterTitle(tab: Tab) {
    const from = tab.path;
    if (!from || !this.paneOf(tab) || tab.fresh) return;
    if (tab.dirty || tab.saving) return this.scheduleRename(tab);
    const want = safeName(this.firstLine(tab));
    const have = stem(from).toLowerCase();
    // Already named after it, or "Title 2" because another page has that title.
    if (!want || have === want.toLowerCase() || (have.startsWith(want.toLowerCase() + ' ') && /^\d+$/.test(have.slice(want.length + 1)))) return;
    try {
      const to = await api.renameEntry(from, want);
      if (to === from) return;
      this.retarget(from, to);
      if (inTauri) void emit('library-renamed', { from: win.label, before: from, after: to }).catch(() => {});
      void library.refresh();
      notes.refreshSoon(100);
    } catch {
      // Not worth interrupting the writer; the file keeps its old name.
    }
  }

  /** A file or folder was renamed: tabs (and pins) inside it follow. */
  retarget(from: string, to: string) {
    const f = from.replace(/[\\/]+$/, '');
    for (const t of this.allTabs()) {
      if (!t.path) continue;
      let next: string | null = null;
      if (samePath(t.path, f)) next = to;
      else if (t.path.toLowerCase().startsWith(f.toLowerCase()) && /[\\/]/.test(t.path[f.length])) next = to + t.path.slice(f.length);
      if (!next) continue;
      if (notes.isPinned(t.path)) void api.setPinned(t.path, false).then(() => api.setPinned(next!, true)).then((p) => (notes.pins = p)).catch(() => {});
      this.setTab(t, { path: next });
      this.refreshTitle(t);
    }
    docMeta.move(from, to);
  }

  /** One recovery file holding a draft of every unsaved tab. */
  private recovery = debounce(() => {
    const drafts: Recovery[] = this.allTabs()
      .filter((t) => t.dirty)
      .map((t) => ({ path: t.path, format: t.format, title: t.title, json: this.docOf(t).toJSON(), at: t.lastEdited || Date.now() }));
    if (!drafts.length) api.clearRecovery().catch(() => {});
    else api.writeRecovery(JSON.stringify({ v: 2, drafts })).catch(() => {});
  }, RECOVERY_MS);

  private saveChoice(title: string) {
    return ask({
      title: `Save changes to “${title}”?`,
      body: 'If you don’t save, your changes will be lost.',
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'discard', label: 'Don’t save' },
        { id: 'save', label: 'Save', primary: true },
      ],
    });
  }

  /** Returns true when it is fine to close the tab. */
  async confirmDiscard(tab: Tab = this.active): Promise<boolean> {
    if (!tab.dirty) return true;
    if (this.autosaves(tab)) return this.save(tab);
    const choice = await this.saveChoice(tab.title);
    if (choice === 'save') return this.save(tab);
    return choice === 'discard';
  }

  /** Before the window closes: one prompt for every unsaved tab. */
  private async confirmCloseAll(): Promise<boolean> {
    // Tabs that autosave just get saved.
    for (const t of this.allTabs().filter((t) => t.dirty && this.autosaves(t))) await this.save(t);
    const dirty = this.allTabs().filter((t) => t.dirty);
    if (!dirty.length) return true;
    if (dirty.length === 1) {
      await this.activate(dirty[0]);
      return this.confirmDiscard(dirty[0]);
    }
    const names = dirty.map((t) => `“${t.title}”`);
    const choice = await ask({
      title: `Save changes to ${dirty.length} documents?`,
      body: `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''} have unsaved changes. If you don’t save, they will be lost.`,
      buttons: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'discard', label: 'Don’t save' },
        { id: 'save', label: 'Save all', primary: true },
      ],
    });
    if (choice === 'discard') return true;
    if (choice !== 'save') return false;
    for (const t of dirty) {
      if (!t.path) await this.activate(t);
      if (!(await this.save(t))) return false;
    }
    return true;
  }

  // ── Commands ────────────────────────────────────────────────────────────
  async newDoc() {
    await this.newTab();
  }

  async open() {
    try {
      const doc = await api.openDialog();
      if (doc) await this.openDoc(doc.path, doc.contents);
    } catch (e) {
      toast(errText(e));
    }
  }

  /** Opens a file in a tab: focuses it if already open, reuses a blank tab, else adds one. */
  async openPath(path: string) {
    const existing = this.allTabs().find((t) => samePath(t.path, path));
    if (existing) {
      await this.activate(existing);
      this.editor.commands.focus();
      return;
    }
    if (await this.openElsewhere(path)) return;
    try {
      const doc = await api.readDocument(path);
      await this.openDoc(doc.path, doc.contents);
    } catch (e) {
      toast(errText(e));
      throw e;
    }
  }

  private async openDoc(path: string, contents: string) {
    if (await this.openElsewhere(path)) return;
    const existing = this.allTabs().find((t) => samePath(t.path, path));
    if (existing && existing.dirty) {
      await this.activate(existing);
      return;
    }
    const tab = existing ?? (this.isBlank(this.active) ? this.active : this.addTab());
    tab.state = tab.state ?? freshState(this.editor);
    await this.activate(tab);
    this.loadContent(tab, contents, formatOf(path), path);
    this.editor.commands.focus('start');
  }

  /**
   * Opens a library entry that isn't on disk yet, filled with `doc`. It stays unwritten
   * (and out of the session) until the first edit saves it.
   */
  async openFresh(path: string, doc: JSONContent, caret: 'start' | 'end') {
    const existing = this.allTabs().find((t) => samePath(t.path, path));
    if (existing) {
      await this.activate(existing);
      this.editor.commands.focus();
      return;
    }
    const tab = this.isBlank(this.active) ? this.active : this.addTab();
    tab.state = tab.state ?? freshState(this.editor);
    tab.fresh = true;
    await this.activate(tab);
    this.loadContent(tab, doc, 'md', path);
    this.editor.commands.focus(caret);
  }

  async save(tab: Tab = this.active): Promise<boolean> {
    if (!tab.path) return this.saveAs(tab);
    return this.writeTo(tab, tab.path);
  }

  async saveAs(tab: Tab = this.active): Promise<boolean> {
    try {
      if (tab !== this.active) await this.activate(tab);
      const suggested = tab.path ? fileName(tab.path)! : tab.title;
      const path = await api.pickSavePath(suggested);
      if (!path) return false;
      if (await this.openElsewhere(path)) {
        toast(`${fileName(path)} is open in another window. Close it there first, or pick another name.`);
        return false;
      }
      const other = this.allTabs().find((t) => t !== tab && samePath(t.path, path));
      if (other) await this.closeTab(other, false);
      const wasDraft = !tab.path;
      this.setTab(tab, { path, format: formatOf(path) });
      if (wasDraft) docMeta.saved(`draft:${tab.id}`, path);
      tab.imageCache.clear();
      return await this.writeTo(tab, path);
    } catch (e) {
      toast(errText(e));
      return false;
    }
  }

  private async writeTo(tab: Tab, path: string): Promise<boolean> {
    clearTimeout(tab.autosaveTimer);
    this.setTab(tab, { saving: true });
    try {
      await this.moveInlineImagesToAssets(tab, path);
      const version = this.docOf(tab);
      const contents = serializeDoc(this.editorOf(tab), version, tab.format, tab.title);
      await api.saveDocument(path, contents);
      api.snapshotVersion(path, contents).catch(() => {});
      // Only clean if nothing changed while we were writing.
      const unchanged = this.docOf(tab).eq(version);
      if (tab.fresh) {
        tab.fresh = false;
        void library.refresh();
      }
      this.setTab(tab, { saving: false, dirty: !unchanged });
      this.scheduleRename(tab);
      this.refreshTitle(tab);
      // Links, backlinks and tags follow what was just saved.
      if (notes.inFolder(path)) notes.refreshSoon();
      this.recovery();
      if (!unchanged) this.scheduleAutosave(tab);
      return true;
    } catch (e) {
      this.setTab(tab, { saving: false });
      toast(`Couldn’t save ${tab.title}: ${errText(e)}`);
      return false;
    }
  }

  /** Pasted images live inline until the document has a folder; then they move to assets/. */
  private async moveInlineImagesToAssets(tab: Tab, path: string) {
    if (tab.format === 'txt') return;
    const found: { pos: number; src: string }[] = [];
    this.docOf(tab).descendants((node, pos) => {
      if (node.type.name === 'image' && String(node.attrs.src).startsWith('data:image/')) found.push({ pos, src: node.attrs.src });
    });
    if (!found.length) return;
    const moved: { pos: number; rel: string }[] = [];
    for (const { pos, src } of found) {
      const m = /^data:(image\/[\w+.-]+);base64,(.*)$/s.exec(src);
      const ext = m ? MIME_EXT[m[1]] : undefined;
      if (!m || !ext) continue;
      const rel = await api.saveAsset(path, ext, m[2]);
      tab.imageCache.set(rel, src);
      moved.push({ pos, rel });
    }
    // Build the transaction after the awaits, against the tab's current document.
    const tr = this.trFor(tab);
    for (const { pos, rel } of moved) {
      const node = tr.doc.nodeAt(pos);
      if (node?.type.name === 'image') tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: rel });
    }
    tr.setMeta('addToHistory', false);
    this.applyTr(tab, tr);
  }

  private async resolveImage(src: string): Promise<string> {
    if (/^(data|blob):/i.test(src)) return src;
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) throw new Error('Remote images are blocked');
    for (const t of this.allTabs()) {
      const hit = t.imageCache.get(src);
      if (hit) return hit;
    }
    const tab = this.active;
    const cached = tab.imageCache.get(src);
    if (cached) return cached;
    if (!tab.path) throw new Error('No folder');
    const url = await api.readAsset(tab.path, decodeURI(src));
    tab.imageCache.set(src, url);
    return url;
  }

  async insertImageFile(file: File) {
    const ext = MIME_EXT[file.type];
    if (!ext) return;
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    await this.insertImageData(ext, data, file.name.replace(/\.[^.]+$/, ''));
  }

  async insertImageData(ext: string, data: string, alt = '') {
    const mime = Object.entries(MIME_EXT).find(([, e]) => e === ext)?.[0] ?? 'image/png';
    const dataUrl = `data:${mime};base64,${data}`;
    let src = dataUrl;
    const path = store.get().path;
    if (path && store.get().format !== 'txt') {
      try {
        src = await api.saveAsset(path, ext, data);
        this.active.imageCache.set(src, dataUrl);
      } catch (e) {
        toast(errText(e));
      }
    }
    this.editor.chain().focus().setImage({ src, alt }).run();
  }

  async insertImage() {
    try {
      const picked = await api.pickImage();
      if (picked) await this.insertImageData(picked.ext, picked.data);
    } catch (e) {
      toast(errText(e));
    }
  }

  /** Puts a saved version in the editor, as an edit of the same file. */
  restoreVersion(contents: string) {
    // One undoable step (Ctrl+Z brings the current text back); onEdit marks it unsaved.
    load(this.editor, contents, store.get().format, true);
    this.editor.commands.setTextSelection(1);
    this.editor.commands.focus('start');
    this.docArea.scrollTop = 0;
    toast(keys('Version restored. Press Ctrl+Z to undo.'));
  }

  /** Starts a document from a template: in this tab if it is empty, else in a new one. */
  async useTemplate(markdown: string, newTab = false) {
    if (newTab || !this.isBlank(this.active)) await this.newTab();
    this.editor.chain().setMeta(LOCK_BYPASS, true).setContent(markdown, true).run();
    this.editor.commands.focus('start');
    this.docArea.scrollTop = 0;
  }

  insertTable() {
    this.editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }

  async exportDocx() {
    try {
      const { toDocx } = await import('./lib/docx');
      const s = store.get();
      const bytes = await toDocx(this.editor.getJSON(), {
        title: s.title,
        serif: s.font === 'serif' || (s.font === 'auto' && (s.look === 'paper' || s.look === 'ink')),
        resolve: (src) => this.resolveImage(src),
      });
      const saved = await api.exportBinary(s.title, 'docx', bytesToBase64(bytes));
      if (saved) toast(`Exported ${fileName(saved)}`);
    } catch (e) {
      toast(`Couldn’t export: ${errText(e)}`);
    }
  }

  exportPdf() {
    // The Windows print dialog offers "Microsoft Print to PDF".
    this.print();
  }

  print() {
    this.hooks.hideSelectionMenu();
    const prev = document.title;
    document.title = store.get().title;
    window.print();
    document.title = prev;
  }

  async copyMarkdown() {
    try {
      await navigator.clipboard.writeText(getMarkdown(this.editor));
      toast('Markdown copied');
    } catch {
      toast('Couldn’t copy to the clipboard');
    }
  }

  setBlock(kind: 'p' | 'h1' | 'h2' | 'h3' | 'quote' | 'code') {
    const c = this.editor.chain().focus();
    switch (kind) {
      case 'p':
        c.setParagraph().run();
        break;
      case 'h1':
      case 'h2':
      case 'h3':
        c.setHeading({ level: Number(kind[1]) as 1 | 2 | 3 }).run();
        break;
      case 'quote':
        if (!this.editor.isActive('blockquote')) c.setParagraph().setBlockquote().run();
        else c.run();
        break;
      case 'code':
        c.setCodeBlock().run();
        break;
    }
  }

  setFontSize(px: number | null) {
    const c = this.editor.chain().focus();
    (px ? c.setFontSize(px + 'px') : c.unsetFontSize()).run();
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────
  async start() {
    if (inTauri) {
      win.listen<string>('open-file', (p) => void this.openPath(p).catch(() => {}))?.catch(() => {});
      listen<{ from: string; before: string; after: string }>('library-renamed', (e) => {
        if (e.payload.from !== win.label) this.retarget(e.payload.before, e.payload.after);
      }).catch(() => {});
      listen<{ from: string; settings: Settings }>('settings-changed', (e) => {
        if (e.payload.from !== win.label) this.applySettings(e.payload.settings);
      }).catch(() => {});
      win.onCloseRequested(async (e) => {
        e.preventDefault();
        if (this.closing) return;
        if (await this.confirmCloseAll()) {
          this.closing = true;
          this.allTabs().forEach((t) => clearTimeout(t.autosaveTimer));
          this.recovery.cancel();
          this.saveSession.flush?.();
          await api.clearRecovery().catch(() => {});
          await win.destroy();
        }
      });
    }

    // A window opened with "New window" starts with one empty tab.
    if (win.label !== 'main') {
      this.active.state = this.editor.state;
      this.emitTabs();
      return;
    }

    // First documents: last session's tabs (only the active one is read now),
    // then an "Open with" file, then unsaved drafts; else the most recent file or welcome.
    const session = await api.getSession();
    const initial = await api.initialFile().catch(() => null);
    const rec = await api.readRecovery().catch(() => null);
    if (session.paths.length) {
      const tabs = session.paths.map((path) => makeTab({ path, format: formatOf(path), title: fileName(path)!.replace(/\.(md|markdown|txt|html?)$/i, '') }));
      const L = session.layout;
      if (L?.split && L.second > 0 && L.second < tabs.length) {
        // Last time the window was split: both panes come back.
        const a = this.focused;
        const b = this.secondPane();
        a.tabs = tabs.slice(0, L.second);
        b.tabs = tabs.slice(L.second);
        this.split = true;
        this.ratio = Math.min(80, Math.max(20, L.ratio || 50));
        this.hooks.layoutChanged();
        await this.activate(b.tabs[Math.min(L.active1, b.tabs.length - 1)]);
        await this.activate(a.tabs[Math.min(L.active0, a.tabs.length - 1)]);
        if (L.focused === 1) this.focusPane(b);
      } else {
        this.tabs = tabs;
        await this.activate(tabs[Math.min(session.active, tabs.length - 1)]);
      }
    }
    let opened = this.tabs.some((t) => t.path);
    if (initial) opened = await this.openPath(initial).then(() => true, () => opened);
    const welcomed = await getFlag('welcomed');
    if (!opened && !rec && welcomed && library.defaultJournal()) {
      // The library comes first: a new day's page in the journal.
      await library.openToday(this);
      opened = !!this.active.path;
    }
    if (!opened && !rec) {
      const recent = await api.recentFiles().catch(() => [] as string[]);
      if (recent[0]) opened = await this.openPath(recent[0]).then(() => true, () => false);
    }
    if (!opened && !rec) {
      this.active.state = this.editor.state;
      this.loadContent(this.active, welcomed ? '' : WELCOME_MD, 'md', null);
      if (!welcomed) {
        setFlag('welcomed', true);
        this.setTab(this.active, { lastEdited: Date.now() });
      }
    }
    // Drop the placeholder blank tab if real documents were opened.
    if (this.tabs.length > 1) for (const t of [...this.tabs]) if (t !== this.active && !t.path && this.isBlank(t)) this.tabs.splice(this.tabs.indexOf(t), 1);
    this.emitTabs();

    // The first run with the library: show it.
    if (library.root && !(await getFlag('libraryIntro'))) {
      setFlag('libraryIntro', true);
      this.toggleSidebar(true);
    }
    if (rec) await this.offerRecovery(rec);
  }

  private async offerRecovery(raw: string) {
    let drafts: Recovery[];
    try {
      const data = JSON.parse(raw);
      drafts = Array.isArray(data?.drafts) ? data.drafts : data?.json ? [data] : [];
    } catch {
      drafts = [];
    }
    if (!drafts.length) {
      api.clearRecovery().catch(() => {});
      return;
    }
    const latest = Math.max(...drafts.map((d) => d.at || 0));
    const time = new Date(latest).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const names = drafts.map((d) => `“${d.title || 'Untitled'}”`).join(', ');
    const choice = await ask({
      title: drafts.length === 1 ? 'Restore your unsaved changes?' : `Restore ${drafts.length} unsaved documents?`,
      body: `Write closed before ${names} ${drafts.length === 1 ? 'was' : 'were'} saved. Your ${drafts.length === 1 ? 'draft' : 'drafts'} from ${time} ${drafts.length === 1 ? 'is' : 'are'} still here.`,
      buttons: [
        { id: 'discard', label: 'Discard' },
        { id: 'restore', label: 'Restore', primary: true },
      ],
    });
    if (choice !== 'restore') {
      api.clearRecovery().catch(() => {});
      return;
    }
    for (const d of drafts) {
      // A new library entry may never have been written: let it be saved again.
      if (d.path && library.has(d.path)) await api.allowLibraryPath(d.path).catch(() => {});
      let tab = d.path ? this.allTabs().find((t) => samePath(t.path, d.path)) : undefined;
      if (!tab) tab = this.isBlank(this.active) ? this.active : this.addTab({}, this.tabs[this.tabs.length - 1]);
      tab.state = tab.state ?? freshState(this.editor);
      await this.activate(tab);
      this.loadContent(tab, d.json, d.format ?? 'md', d.path ?? null);
      this.setTab(tab, { dirty: true, lastEdited: d.at });
      this.refreshTitle(tab);
      this.scheduleAutosave(tab);
    }
    this.recovery();
  }
}
