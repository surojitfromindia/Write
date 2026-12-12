// The library: journals, notebooks and books that Write keeps in a folder of its own
// (~/Documents/Write), so the user never picks file names or places. The library root is
// also the notes folder (see notes.ts), so its scan gives us every entry; this module
// adds the collections on top and the actions that make entries without file dialogs.
import type { JSONContent } from '@tiptap/core';
import { emit, listen } from '@tauri-apps/api/event';
import type { WriteApp } from '../app';
import { api, errText, inTauri, type Collection, type CollectionKind, type Note } from './backend';
import { toast } from './dom';
import { notes, stem } from './notes';
import { samePath } from './tabs';
import { win } from './win';

type Listener = () => void;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const lower = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const under = (path: string, dir: string) => lower(path).startsWith(lower(dir) + '/');

export const KIND_LABEL: Record<CollectionKind, string> = { journal: 'Journal', notebook: 'Notebook', book: 'Book' };
export const KIND_ICON: Record<CollectionKind, string> = { journal: 'calendar', notebook: 'notebook', book: 'book' };

/** "2026-12-10" for a local date. */
export function isoDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function parseDate(iso: string): Date | null {
  const m = DATE_RE.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
/** "Thu, 10 Dec 2026" (short) or "Thursday, 10 December 2026" (long). */
export function formatDate(iso: string, long = false): string {
  const d = parseDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString(undefined, long
    ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** The name a page's file should have: Rust's safe_name, so the two agree. */
export function safeName(title: string): string {
  let s = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
  if (s.length > 80) s = s.slice(0, 80).trimEnd();
  return s.replace(/[. ]+$/, '').replace(/^\.+/, '');
}

class Library {
  root: string | null = null;
  collections: Collection[] = [];
  private ls = new Set<Listener>();

  on(fn: Listener) {
    this.ls.add(fn);
    return () => this.ls.delete(fn);
  }
  private changed() {
    for (const fn of this.ls) fn();
  }

  /** Finds or makes the library folder. Call before notes.init(). */
  async init() {
    if (!inTauri) return;
    try {
      this.root = await api.libraryRoot();
      await this.refresh();
    } catch (e) {
      toast(`Couldn’t open the library: ${errText(e)}`);
    }
    listen<{ from: string }>('library-changed', (e) => {
      if (e.payload.from !== win.label) void this.refresh();
    }).catch(() => {});
  }

  async refresh() {
    if (!this.root) return;
    this.collections = await api.listCollections().catch(() => this.collections);
    this.changed();
  }

  /** After a change on disk: this window and the others re-read the library. */
  private async touched() {
    await this.refresh();
    await notes.refresh();
    if (inTauri) void emit('library-changed', { from: win.label }).catch(() => {});
  }

  /** True while the sidebar shows the library (rather than some other folder). */
  isHome(): boolean {
    return !!this.root && !!notes.folder && lower(notes.folder) === lower(this.root);
  }

  has(path: string | null): boolean {
    return !!path && !!this.root && under(path, this.root);
  }

  collectionOf(path: string | null): Collection | undefined {
    if (!path) return undefined;
    return this.collections.filter((c) => under(path, c.dir)).sort((a, b) => b.dir.length - a.dir.length)[0];
  }

  byKind(kind: CollectionKind): Collection[] {
    return this.collections.filter((c) => c.kind === kind);
  }

  /** The journal "Today" writes in: the first one made (the default "Journal"). */
  defaultJournal(): Collection | undefined {
    return this.byKind('journal')[0];
  }

  /** "2026-12-10" if `path` is a journal entry. */
  entryDate(path: string | null): string | null {
    if (!path || this.collectionOf(path)?.kind !== 'journal') return null;
    const s = stem(path);
    return DATE_RE.test(s) ? s : null;
  }

  /** The collection's documents: journal newest first, notebook by last change, book in chapter order. */
  entries(c: Collection): Note[] {
    const mine = notes.notes.filter((n) => this.collectionOf(n.path) === c);
    if (c.kind === 'journal') return mine.filter((n) => this.entryDate(n.path)).sort((a, b) => stem(b.path).localeCompare(stem(a.path)));
    if (c.kind === 'notebook') return mine.sort((a, b) => b.modified - a.modified);
    const rank = (n: Note) => {
      const i = c.order.findIndex((x) => x.toLowerCase() === (n.path.split(/[\\/]/).pop() ?? '').toLowerCase());
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    return mine.sort((a, b) => rank(a) - rank(b) || a.modified - b.modified);
  }

  /** Days in a journal that have an entry. */
  dates(c: Collection): Set<string> {
    return new Set(this.entries(c).map((n) => stem(n.path)));
  }

  /** What a library document is called in the sidebar and title bar. */
  titleOf(path: string): string {
    const d = this.entryDate(path);
    if (d) return formatDate(d);
    return stem(path);
  }

  // ── Opening and making entries ──

  async openDate(app: WriteApp, c: Collection | undefined, date: string) {
    if (!c) return void toast('There’s no journal yet');
    try {
      const { path, exists } = await api.journalPath(c.dir, date);
      if (exists) return void (await app.openPath(path));
      const doc: JSONContent = {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: formatDate(date, true) }] },
          { type: 'paragraph' },
        ],
      };
      await app.openFresh(path, doc, 'end');
    } catch (e) {
      toast(errText(e));
    }
  }

  openToday(app: WriteApp, c = this.defaultJournal()) {
    return this.openDate(app, c, isoDate());
  }

  /** A new page (notebook) or chapter (book): opens with an empty title to type. */
  async newEntry(app: WriteApp, c: Collection) {
    if (c.kind === 'journal') return this.openToday(app, c);
    try {
      const path = await api.newEntryPath(c.dir);
      if (c.kind === 'book') {
        const order = [...this.entries(c).map((n) => n.path.split(/[\\/]/).pop()!), path.split(/[\\/]/).pop()!];
        await api.setBookOrder(c.dir, order);
        c.order = order;
      }
      await app.openFresh(path, { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 } }] }, 'start');
    } catch (e) {
      toast(errText(e));
    }
  }

  async create(kind: CollectionKind, title: string): Promise<Collection | undefined> {
    try {
      const dir = await api.createCollection(kind, title);
      await this.touched();
      return this.collections.find((c) => samePath(c.dir, dir));
    } catch (e) {
      toast(errText(e));
      return undefined;
    }
  }

  async rename(app: WriteApp, c: Collection, title: string) {
    try {
      const to = await api.renameCollection(c.dir, title);
      if (!samePath(to, c.dir)) app.retarget(c.dir, to);
      await this.touched();
    } catch (e) {
      toast(errText(e));
    }
  }

  /** Moves a page or a whole collection to the library's trash, closing its tabs. */
  async trash(app: WriteApp, path: string, what: string) {
    for (const t of app.allTabs().filter((t) => samePath(t.path, path) || (t.path && under(t.path, path)))) {
      await app.closeTab(t, false);
    }
    try {
      await api.trash(path);
      await this.touched();
      toast(`Moved ${what} to the library’s trash`);
    } catch (e) {
      toast(errText(e));
    }
  }

  /** Book chapters in a new order (file paths). */
  async reorder(c: Collection, paths: string[]) {
    const order = paths.map((p) => p.split(/[\\/]/).pop()!);
    c.order = order;
    this.changed();
    try {
      await api.setBookOrder(c.dir, order);
      if (inTauri) void emit('library-changed', { from: win.label }).catch(() => {});
    } catch (e) {
      toast(errText(e));
      await this.refresh();
    }
  }

  /** Every chapter of a book, one after the other, in a new untitled tab (to export or print). */
  async compileBook(app: WriteApp, c: Collection) {
    const chapters = this.entries(c);
    if (!chapters.length) return void toast(`${c.title} has no chapters yet`);
    // Unsaved edits count: save open chapters first.
    for (const t of app.allTabs().filter((t) => t.dirty && chapters.some((n) => samePath(n.path, t.path)))) await app.save(t);
    try {
      const parts = await Promise.all(chapters.map((n) => api.readDocument(n.path).then((d) => d.contents.trim())));
      await app.useTemplate(parts.filter(Boolean).join('\n\n'), true);
      toast(`${c.title}: ${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'} in one document. Export it from the ⋮ menu.`);
    } catch (e) {
      toast(errText(e));
    }
  }

  reveal(path: string | null = null) {
    api.revealInLibrary(path).catch((e) => toast(errText(e)));
  }
}

export const library = new Library();
