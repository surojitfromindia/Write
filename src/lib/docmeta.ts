// Per-document looks that are not part of the text: an icon (emoji), a colour dot and a
// cover banner. Kept by file path in this machine's storage (shared by every window), so
// the files themselves stay plain Markdown. Renames carry them along (see app.retarget).

export const DOC_COLOURS = [
  { id: 'red', label: 'Red', hex: '#d9534f' },
  { id: 'orange', label: 'Orange', hex: '#e8873a' },
  { id: 'yellow', label: 'Yellow', hex: '#d6b02c' },
  { id: 'green', label: 'Green', hex: '#4f9d5d' },
  { id: 'blue', label: 'Blue', hex: '#4a7fd4' },
  { id: 'purple', label: 'Purple', hex: '#9160c9' },
  { id: 'grey', label: 'Grey', hex: '#8a919e' },
] as const;
export type DocColour = (typeof DOC_COLOURS)[number]['id'];

/** Built-in covers: soft gradients that sit well in every look. */
export const COVERS = [
  { id: 'dawn', label: 'Dawn', css: 'linear-gradient(120deg,#f6d5c4 0%,#f3c6d3 45%,#cfd3f5 100%)' },
  { id: 'sea', label: 'Sea', css: 'linear-gradient(120deg,#cfe8e4 0%,#b9d7ea 55%,#c9c8ef 100%)' },
  { id: 'meadow', label: 'Meadow', css: 'linear-gradient(120deg,#e4ecc8 0%,#c6e0c4 50%,#b5d6cf 100%)' },
  { id: 'dusk', label: 'Dusk', css: 'linear-gradient(120deg,#3b3f6b 0%,#7a4f7d 55%,#c27a78 100%)' },
  { id: 'stone', label: 'Stone', css: 'linear-gradient(120deg,#e7e3da 0%,#d6d1c5 60%,#c4c0b6 100%)' },
  { id: 'night', label: 'Night', css: 'linear-gradient(120deg,#1d2433 0%,#2c3a4f 55%,#3f5566 100%)' },
] as const;

export interface DocMeta {
  icon?: string;
  colour?: DocColour;
  /** A built-in cover id, or an image path next to the document. */
  cover?: string;
  /** Vertical focus of an image cover, 0–100 (%). */
  coverY?: number;
}

const KEY = 'write.docmeta';
const norm = (p: string) => (p.startsWith(DRAFT) ? p : p.replace(/\\/g, '/').toLowerCase());
/** Unsaved documents are keyed by their tab and kept in memory until the first save. */
const DRAFT = 'draft:';
export const docKey = (t: { path: string | null; id: number }) => t.path ?? `${DRAFT}${t.id}`;

type Listener = () => void;

class DocMetaStore {
  private map: Record<string, DocMeta> = this.read();
  private drafts: Record<string, DocMeta> = {};
  private ls = new Set<Listener>();

  constructor() {
    // Another window changed something.
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY) return;
      this.map = this.read();
      this.emit();
    });
  }

  private read(): Record<string, DocMeta> {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }
  private write() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.map));
    } catch {
      /* storage full or disabled */
    }
    this.emit();
  }
  private emit() {
    for (const fn of this.ls) fn();
  }

  on(fn: Listener) {
    this.ls.add(fn);
    return () => this.ls.delete(fn);
  }

  private bucket(k: string) {
    return k.startsWith(DRAFT) ? this.drafts : this.map;
  }

  get(path: string | null | undefined): DocMeta {
    if (!path) return {};
    const k = norm(path);
    return this.bucket(k)[k] ?? {};
  }

  set(path: string, patch: Partial<DocMeta>) {
    const k = norm(path);
    const b = this.bucket(k);
    const next: DocMeta = { ...b[k], ...patch };
    for (const key of Object.keys(next) as (keyof DocMeta)[]) if (next[key] === undefined || next[key] === '') delete next[key];
    if (Object.keys(next).length) b[k] = next;
    else delete b[k];
    if (b === this.map) this.write();
    else this.emit();
  }

  /** A draft was saved for the first time: its icon, colour and cover go with it. */
  saved(draft: string, path: string) {
    const m = this.drafts[draft];
    if (!m) return;
    delete this.drafts[draft];
    // An image cover picked before saving is a data: URL; it stays as it is.
    this.map[norm(path)] = { ...m, ...this.map[norm(path)] };
    this.write();
  }

  /** A file (or a folder holding files) was renamed or moved. */
  move(from: string, to: string) {
    const f = norm(from).replace(/\/+$/, '');
    const t = norm(to).replace(/\/+$/, '');
    let changed = false;
    for (const k of Object.keys(this.map)) {
      if (k !== f && !k.startsWith(f + '/')) continue;
      this.map[t + k.slice(f.length)] = this.map[k];
      delete this.map[k];
      changed = true;
    }
    if (changed) this.write();
  }
}

export const docMeta = new DocMetaStore();

export const colourHex = (id: string | undefined) => DOC_COLOURS.find((c) => c.id === id)?.hex;

/** A small marker for lists and tabs: the icon, else a colour dot, else nothing. */
export function docBadge(path: string | null | undefined): HTMLElement | null {
  const m = docMeta.get(path);
  if (m.icon) {
    const s = document.createElement('span');
    s.className = 'doc-emoji';
    s.textContent = m.icon;
    s.setAttribute('aria-hidden', 'true');
    return s;
  }
  const hex = colourHex(m.colour);
  if (hex) {
    const s = document.createElement('span');
    s.className = 'doc-dot';
    s.style.background = hex;
    s.setAttribute('aria-hidden', 'true');
    return s;
  }
  return null;
}
