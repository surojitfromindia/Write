// The open folder and what Write knows about it: its notes, the [[links]] between
// them, their #tags, and the pinned documents. Shared by the sidebar, the quick
// switcher, backlinks and the editor's link highlighting.
import { emit, listen } from '@tauri-apps/api/event';
import { api, errText, inTauri, type Note } from './backend';
import { toast } from './dom';
import { fileName } from './state';
import { samePath } from './tabs';
import { win } from './win';

type Listener = () => void;

export const DOC_EXT = /\.(md|markdown|txt|html?)$/i;
export const stem = (path: string) => (fileName(path) ?? path).replace(DOC_EXT, '');
const norm = (s: string) => s.trim().replace(/\\/g, '/').replace(DOC_EXT, '').toLowerCase();
const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

export interface Backlink {
  note: Note;
  line: number;
  text: string;
}

class Notes {
  folder: string | null = null;
  /** The library: shown whenever no other folder is open. */
  home: string | null = null;
  notes: Note[] = [];
  truncated = false;
  loading = false;
  pins: string[] = [];
  /** A tag picked in the sidebar or the editor (lower case), or null. */
  tag: string | null = null;
  private ls = new Set<Listener>();
  private byStem = new Map<string, Note[]>();
  private byRel = new Map<string, Note>();
  private seq = 0;
  private timer = 0;

  on(fn: Listener) {
    this.ls.add(fn);
    return () => this.ls.delete(fn);
  }
  private changed() {
    for (const fn of this.ls) fn();
  }

  /** Loads the open folder and the pins; follows changes made in other windows. */
  async init(home: string | null = null) {
    this.home = home;
    const [folder, pins] = await Promise.all([api.currentFolder().catch(() => null), api.pinnedFiles().catch(() => [] as string[])]);
    this.pins = pins;
    if (folder ?? home) await this.setFolder(folder ?? home, false);
    else this.changed();
    if (!inTauri) return;
    listen<{ from: string; folder: string | null }>('folder-changed', (e) => {
      if (e.payload.from !== win.label) void this.setFolder(e.payload.folder ?? this.home, false);
    }).catch(() => {});
    listen<{ from: string; pins: string[] }>('pins-changed', (e) => {
      if (e.payload.from === win.label) return;
      this.pins = e.payload.pins;
      this.changed();
    }).catch(() => {});
    // Files may have changed in other apps while Write was in the background.
    window.addEventListener('focus', () => this.refreshSoon(300));
  }

  /** Opens the native folder picker. Returns true if a folder was opened. */
  async pick(near: string | null): Promise<boolean> {
    try {
      const f = await api.openFolder(near ?? this.folder);
      if (!f) return false;
      await this.setFolder(f, true);
      return true;
    } catch (e) {
      toast(inTauri ? errText(e) : 'Opening a folder works in the desktop app.');
      return false;
    }
  }

  async close() {
    await api.closeFolder().catch(() => {});
    await this.setFolder(this.home, false);
    if (inTauri) void emit('folder-changed', { from: win.label, folder: null }).catch(() => {});
  }

  private async setFolder(folder: string | null, announce: boolean) {
    this.folder = folder;
    this.notes = [];
    this.tag = null;
    this.index();
    if (announce && inTauri) void emit('folder-changed', { from: win.label, folder }).catch(() => {});
    if (folder) await this.refresh();
    else this.changed();
  }

  /** Re-reads the folder (after a save, a new note, or coming back to the window). */
  async refresh() {
    const folder = this.folder;
    if (!folder) return;
    const mine = ++this.seq;
    this.loading = true;
    this.changed();
    try {
      const res = await api.scanFolder(folder);
      if (mine !== this.seq || folder !== this.folder) return;
      this.notes = res.notes;
      this.truncated = res.truncated;
    } catch (e) {
      if (mine !== this.seq) return;
      this.notes = [];
      toast(`Couldn’t read ${fileName(folder)}: ${errText(e)}`);
    } finally {
      if (mine === this.seq) {
        this.loading = false;
        this.index();
        this.changed();
      }
    }
  }

  refreshSoon(ms = 600) {
    if (!this.folder) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.refresh(), ms);
  }

  private index() {
    this.byStem.clear();
    this.byRel.clear();
    for (const n of this.notes) {
      const s = norm(stem(n.path));
      this.byStem.set(s, [...(this.byStem.get(s) ?? []), n]);
      this.byRel.set(norm(n.rel), n);
    }
  }

  /** The note in the folder, if `path` is one. */
  noteAt(path: string | null): Note | undefined {
    if (!path) return undefined;
    return this.notes.find((n) => samePath(n.path, path));
  }

  inFolder(path: string | null): boolean {
    if (!path || !this.folder) return false;
    const f = this.folder.replace(/[\\/]+$/, '').toLowerCase();
    const p = path.toLowerCase();
    return p.startsWith(f + '/') || p.startsWith(f + '\\');
  }

  /**
   * The note a [[target]] points to: a path inside the folder ("ideas/x"), or a
   * name — the one next to `from` wins, then the shortest path.
   */
  resolve(target: string, from: string | null): Note | undefined {
    const t = norm(target.split('|')[0].split('#')[0]);
    if (!t) return undefined;
    if (t.includes('/')) {
      const hit = this.byRel.get(t.replace(/^\.?\//, ''));
      if (hit) return hit;
    }
    const name = t.includes('/') ? t.slice(t.lastIndexOf('/') + 1) : t;
    const list = this.byStem.get(name);
    if (!list?.length) return undefined;
    if (list.length === 1) return list[0];
    const here = dirOf(this.noteAt(from)?.rel ?? '');
    return [...list].sort((a, b) => Number(dirOf(b.rel) === here) - Number(dirOf(a.rel) === here) || a.rel.length - b.rel.length)[0];
  }

  /** Notes with a [[link]] to `path`, one entry per linking line. */
  backlinks(path: string | null): Backlink[] {
    const me = this.noteAt(path);
    if (!me) return [];
    const out: Backlink[] = [];
    for (const n of this.notes) {
      if (n === me) continue;
      const seen = new Set<number>();
      for (const l of n.links) {
        if (seen.has(l.line) || this.resolve(l.target, n.path) !== me) continue;
        seen.add(l.line);
        out.push({ note: n, line: l.line, text: l.text });
      }
    }
    return out;
  }

  /** Every tag in the folder (lower case) with the notes that use it, most used first. */
  tags(): { tag: string; label: string; notes: Note[] }[] {
    const map = new Map<string, { tag: string; label: string; notes: Note[] }>();
    for (const n of this.notes) {
      for (const t of n.tags) {
        const k = t.toLowerCase();
        const e = map.get(k) ?? { tag: k, label: t, notes: [] };
        e.notes.push(n);
        map.set(k, e);
      }
    }
    return [...map.values()].sort((a, b) => b.notes.length - a.notes.length || a.tag.localeCompare(b.tag));
  }

  /** Notes with `tag`, or with a tag nested under it (#work matches #work/q3). */
  withTag(tag: string): Note[] {
    const t = tag.toLowerCase();
    return this.notes.filter((n) => n.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t + '/')));
  }

  setTag(tag: string | null) {
    this.tag = tag ? tag.toLowerCase() : null;
    this.changed();
  }

  /** Creates a note for a [[link]] target, next to `from` when that is in the folder. */
  async create(target: string, from: string | null): Promise<string | null> {
    if (!this.folder) return null;
    const clean = target.split('|')[0].split('#')[0].trim().replace(/\\/g, '/');
    const base = clean.includes('/') ? '' : dirOf(this.noteAt(from)?.rel ?? '');
    const rel = (base ? base + '/' : '') + clean;
    try {
      const path = await api.createNote(this.folder, rel, clean.split('/').pop() ?? clean);
      await this.refresh();
      return path;
    } catch (e) {
      toast(errText(e));
      return null;
    }
  }

  // ── Pins ──
  isPinned(path: string | null) {
    return !!path && this.pins.some((p) => samePath(p, path));
  }

  async setPinned(path: string, pinned: boolean) {
    try {
      this.pins = await api.setPinned(path, pinned);
      this.changed();
      if (inTauri) void emit('pins-changed', { from: win.label, pins: this.pins }).catch(() => {});
      toast(pinned ? `Pinned ${fileName(path)}` : `Unpinned ${fileName(path)}`);
    } catch (e) {
      toast(errText(e));
    }
  }

  togglePin(path: string | null) {
    if (!path) {
      toast('Save the document first to pin it');
      return;
    }
    void this.setPinned(path, !this.isPinned(path));
  }
}

export const notes = new Notes();
