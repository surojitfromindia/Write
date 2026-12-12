// Hover previews for [[links]]: rest the pointer on a link for a moment to see the start of
// the note it points to (or the section, for [[note#heading]]), without leaving the page.
import type { EditorView } from '@tiptap/pm/view';
import type { WriteApp } from '../app';
import { api } from '../lib/backend';
import { h } from '../lib/dom';
import { notes, stem } from '../lib/notes';

const DELAY = 450;
const CHARS = 700;

/** The [[…]] text around document position `pos`, from its paragraph. */
function targetAt(view: EditorView, pos: number): string | null {
  const $pos = view.state.doc.resolve(pos);
  const text = $pos.parent.textBetween(0, $pos.parent.content.size, '\n', '￼');
  const at = $pos.parentOffset;
  for (const m of text.matchAll(/\[\[([^[\]\n]+?)\]\]/g)) {
    if (at >= m.index! && at <= m.index! + m[0].length) return m[1].split('|')[0].trim();
  }
  return null;
}

/** Markdown → a few plain blocks: headings, paragraphs and list items, without the markup. */
function previewBlocks(md: string, heading: string | null): HTMLElement[] {
  let lines = md.replace(/\r\n?/g, '\n').split('\n');
  if (heading) {
    const want = heading.trim().toLowerCase();
    const i = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim().toLowerCase() === want);
    if (i >= 0) lines = lines.slice(i);
  }
  const out: HTMLElement[] = [];
  let used = 0;
  let fence = false;
  let para: string[] = [];
  const clean = (s: string) =>
    s
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_m, a, b) => b || a)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]+/g, '')
      .replace(/^>\s?(\[![A-Z]+\]\s*)?/, '')
      .trim();
  const flush = () => {
    const t = clean(para.join(' '));
    para = [];
    if (!t) return;
    out.push(h('p', {}, t));
    used += t.length;
  };
  for (const raw of lines) {
    if (used > CHARS) break;
    const l = raw.trim();
    if (/^(```|~~~)/.test(l)) {
      fence = !fence;
      flush();
      continue;
    }
    if (fence) continue;
    if (!l) {
      flush();
      continue;
    }
    const hd = /^(#{1,6})\s+(.*)$/.exec(l);
    if (hd) {
      flush();
      out.push(h(hd[1].length === 1 ? 'h4' : 'h5', {}, clean(hd[2])));
      continue;
    }
    const li = /^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(l);
    if (li) {
      flush();
      const t = clean(li[1]);
      if (t) out.push(h('p', { class: 'li' }, t));
      used += t.length;
      continue;
    }
    if (/^(\||---|\*\*\*|\$\$|\[\^)/.test(l)) continue;
    para.push(l);
  }
  flush();
  if (used > CHARS && out.length) {
    const last = out[out.length - 1];
    if ((last.textContent ?? '').length > 160) last.textContent = (last.textContent ?? '').slice(0, 160).trimEnd() + '…';
  }
  return out;
}

export function WikiPreview(app: WriteApp) {
  let timer = 0;
  let hideTimer = 0;
  let pop: HTMLElement | null = null;
  let anchor: Element | null = null;
  let seq = 0;

  const hide = () => {
    clearTimeout(timer);
    pop?.remove();
    pop = null;
    anchor = null;
    seq++;
  };
  const hideSoon = () => {
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 180);
  };

  const show = async (el: Element) => {
    const pane = app.panes.find((p) => p.editor.view.dom.contains(el));
    if (!pane) return;
    const view = pane.editor.view;
    let pos: number;
    try {
      pos = view.posAtDOM(el, 0);
    } catch {
      return;
    }
    const target = targetAt(view, pos);
    if (!target) return;
    const [name, heading] = target.split('#');
    const note = notes.resolve(name, pane.active.path);
    const mine = ++seq;
    const box = h('div', { class: 'pop wiki-pop', role: 'tooltip' });
    const title = heading ? `${note ? stem(note.path) : name} › ${heading}` : note ? stem(note.path) : name.trim();
    box.append(h('div', { class: 'wp-title' }, title));
    if (!note) {
      box.append(h('p', { class: 'wp-empty' }, notes.folder ? 'No note with this name yet. Ctrl+click to create it.' : 'Open a folder to follow links between notes.'));
    } else {
      box.append(h('p', { class: 'wp-empty' }, 'Loading…'));
    }
    pop?.remove();
    pop = box;
    anchor = el;
    box.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    box.addEventListener('mouseleave', hideSoon);
    app.root.append(box);
    const placeBox = () => {
      const r = el.getBoundingClientRect();
      const below = r.bottom + 8 + box.offsetHeight < window.innerHeight - 8;
      box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8)) + 'px';
      box.style.top = (below ? r.bottom + 6 : Math.max(8, r.top - box.offsetHeight - 6)) + 'px';
      box.classList.toggle('up', !below);
    };
    placeBox();
    if (!note) return;
    try {
      const doc = await api.readDocument(note.path);
      if (mine !== seq) return;
      const blocks = previewBlocks(doc.contents, heading ?? null);
      // The note's own title line repeats the name shown above.
      if (!heading && blocks[0] && /^H[45]$/.test(blocks[0].tagName) && blocks[0].textContent?.trim().toLowerCase() === stem(note.path).toLowerCase()) blocks.shift();
      box.querySelector('.wp-empty')?.remove();
      const body = h('div', { class: 'wp-body' }, ...(blocks.length ? blocks : [h('p', { class: 'wp-empty' }, 'This note is empty.')]));
      const when = note.modified ? new Date(note.modified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      box.append(body, h('div', { class: 'wp-foot' }, note.rel, when ? ` · ${when}` : ''));
      placeBox();
    } catch {
      if (mine !== seq) return;
      const e = box.querySelector('.wp-empty');
      if (e) e.textContent = 'Couldn’t read this note.';
    }
  };

  app.root.addEventListener('mouseover', (e) => {
    const el = (e.target as HTMLElement).closest?.('.ProseMirror .wikilink');
    if (!el) return;
    clearTimeout(hideTimer);
    if (el === anchor || (anchor && pop && sameLink(el, anchor))) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void show(el), DELAY);
  });
  app.root.addEventListener('mouseout', (e) => {
    const from = (e.target as HTMLElement).closest?.('.ProseMirror .wikilink');
    if (!from) return;
    const to = e.relatedTarget as Node | null;
    if (to && (pop?.contains(to) || (to as HTMLElement).closest?.('.ProseMirror .wikilink'))) return;
    clearTimeout(timer);
    hideSoon();
  });
  // Typing, scrolling or clicking puts it away.
  window.addEventListener('keydown', hide, true);
  window.addEventListener('mousedown', (e) => {
    if (!pop?.contains(e.target as Node)) hide();
  }, true);
  app.onScroll(hide);
  return { hide };
}

/** Two spans of the same [[link]] (the brackets are separate spans). */
function sameLink(a: Element, b: Element): boolean {
  let n: Element | null = a;
  while (n && n.classList.contains('wikilink')) {
    if (n === b) return true;
    n = n.previousElementSibling;
  }
  n = a;
  while (n && n.classList.contains('wikilink')) {
    if (n === b) return true;
    n = n.nextElementSibling;
  }
  return false;
}
