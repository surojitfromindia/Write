// [[Wiki links]] and #tags in the editor. Both stay plain text in the document
// (so they round-trip through Markdown untouched); a plugin draws them:
//   • [[note]], [[folder/note]], [[note|shown text]], [[note#Heading]] look like links.
//     ⌘/Ctrl-click (or ⌘/Ctrl+Enter with the caret inside) opens the note; a link to a
//     note that isn't in the open folder is dashed, and following it offers to create it.
//   • #tag is drawn as a tag; ⌘/Ctrl-click shows the notes with that tag in the sidebar.
//   • Typing [[ lists the folder's notes; Enter or Tab completes the link.
import { Extension, Node as TNode } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { h } from './dom';
import { fuzzy, highlighted } from './fuzzy';
import { svg } from './icons';
import { notes, stem } from './notes';
import { isMac, keys } from './platform';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface LinkHost {
  /** The path of the document shown in this editor (to resolve links next to it). */
  pathOf(view: EditorView): string | null;
  openLink(target: string, view: EditorView): void;
  showTag(tag: string): void;
}
let host: LinkHost | null = null;
export function setLinkHost(h: LinkHost) {
  host = h;
}

const LINK = /\[\[([^[\]\n]+?)\]\]/g;
const TAG = /(^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}_\/-]*)/gu;

/** Cleans a matched tag the way the folder index does (no trailing - or /, needs a letter). */
function cleanTag(raw: string): string | null {
  const t = raw.replace(/[-/]+$/, '');
  return /\p{L}/u.test(t) ? t : null;
}

/**
 * Text node whose Markdown keeps [[links]] as written. The default serializer
 * escapes brackets, which would save [[note]] as \[\[note\]\].
 */
export const WikiText = TNode.create({
  name: 'text',
  group: 'inline',
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          const text = (node.text ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          let last = 0;
          for (const m of text.matchAll(LINK)) {
            if (m.index! > last) state.text(text.slice(last, m.index), true);
            state.text(m[0], false);
            last = m.index! + m[0].length;
          }
          if (last < text.length) state.text(text.slice(last), true);
        },
        parse: {},
      },
    };
  },
});

interface Found {
  kind: 'link' | 'tag';
  from: number;
  to: number;
  /** Link target or tag name. */
  value: string;
}

/** Links and tags in one text block (skipping code). `pos` is the block's position. */
function scanBlock(node: PMNode, pos: number): Found[] {
  if (node.type.spec.code) return [];
  let text = '';
  const map: number[] = [];
  node.forEach((child, offset) => {
    const isCode = child.isText && child.marks.some((m) => m.type.name === 'code');
    const t = child.isText && !isCode ? child.text! : '￼'.repeat(child.isText ? child.text!.length : 1);
    for (let k = 0; k < t.length; k++) map.push(pos + 1 + offset + k);
    text += t;
  });
  if (!text.includes('[[') && !text.includes('#')) return [];
  const out: Found[] = [];
  for (const m of text.matchAll(LINK)) {
    const target = m[1].split('|')[0].trim();
    if (!target || m[0].includes('￼')) continue;
    out.push({ kind: 'link', from: map[m.index!], to: map[m.index! + m[0].length - 1] + 1, value: m[1] });
  }
  for (const m of text.matchAll(TAG)) {
    const tag = cleanTag(m[2]);
    if (!tag) continue;
    const start = m.index! + m[1].length;
    if (out.some((f) => f.kind === 'link' && f.from <= map[start] && map[start] < f.to)) continue;
    out.push({ kind: 'tag', from: map[start], to: map[start + tag.length] + 1, value: tag });
  }
  return out;
}

function scanDoc(doc: PMNode): Found[] {
  const out: Found[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    out.push(...scanBlock(node, pos));
    return false;
  });
  return out;
}

/** The link or tag at `pos`, if any. */
function foundAt(state: EditorState, pos: number): Found | undefined {
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.isTextblock) return undefined;
  const start = $pos.start();
  return scanBlock($pos.parent, start - 1).find((f) => f.from <= pos && pos <= f.to);
}

const linkTarget = (value: string) => value.split('|')[0].trim();

function decorate(doc: PMNode, view: EditorView | null): DecorationSet {
  const from = view && host ? host.pathOf(view) : null;
  const decos: Decoration[] = [];
  const open = isMac ? '⌘-click' : 'Ctrl+click';
  for (const f of scanDoc(doc)) {
    if (f.kind === 'tag') {
      decos.push(Decoration.inline(f.from, f.to, { class: 'tag-chip', title: `${open} to see notes tagged #${f.value}` }));
      continue;
    }
    const target = linkTarget(f.value);
    const missing = !!notes.folder && !notes.resolve(target, from);
    decos.push(
      Decoration.inline(f.from, f.to, {
        class: missing ? 'wikilink missing' : 'wikilink',
        title: missing ? `${open} to create “${target.split('#')[0]}”` : `${open} to open ${target}`,
      }),
      Decoration.inline(f.from, f.from + 2, { class: 'wl-br' }),
      Decoration.inline(f.to - 2, f.to, { class: 'wl-br' }),
    );
    // [[note|shown text]]: dim the target part.
    const bar = f.value.indexOf('|');
    if (bar > 0) decos.push(Decoration.inline(f.from + 2, f.from + 3 + bar, { class: 'wl-br' }));
  }
  return DecorationSet.create(doc, decos);
}

// ── [[ autocomplete ────────────────────────────────────────────────────────
interface Suggest {
  active: boolean;
  /** Start of the query (just after "[["), and the caret. */
  from: number;
  to: number;
  query: string;
  dismissed: number;
}
const OFF: Suggest = { active: false, from: 0, to: 0, query: '', dismissed: -1 };

export const wikiKey = new PluginKey<{ deco: DecorationSet; suggest: Suggest }>('wikilinks');

export const WikiLinks = Extension.create({
  name: 'wikiLinks',
  priority: 1000, // ahead of HardBreak's Mod-Enter
  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () => {
        const { state, view } = this.editor;
        const f = foundAt(state, state.selection.from);
        if (!f || !host) return false;
        if (f.kind === 'link') host.openLink(linkTarget(f.value), view);
        else host.showTag(f.value);
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    let menu: HTMLElement | null = null;
    let shown: { label: string; detail: string; insert: string; at: number[] }[] = [];
    let index = 0;
    let lastView: EditorView | null = null;

    const hide = () => {
      menu?.setAttribute('hidden', '');
      shown = [];
    };

    const choose = (view: EditorView, i: number) => {
      const st = wikiKey.getState(view.state)?.suggest;
      const item = shown[i];
      if (!st?.active || !item) return;
      const after = view.state.doc.textBetween(st.to, Math.min(st.to + 2, view.state.doc.content.size), undefined, '￼');
      const tail = after === ']]' ? '' : ']]';
      const tr = view.state.tr.insertText(item.insert + tail, st.from, st.to);
      view.dispatch(tr.setMeta(wikiKey, { dismiss: st.from }));
      hide();
    };

    const paint = () => {
      if (!menu) return;
      [...menu.querySelectorAll('li')].forEach((li, i) => {
        li.setAttribute('aria-selected', String(i === index));
        if (i === index) li.scrollIntoView({ block: 'nearest' });
      });
    };

    const render = (view: EditorView, st: Suggest) => {
      const q = st.query.trim();
      const from = host?.pathOf(view) ?? null;
      const counts = new Map<string, number>();
      for (const n of notes.notes) counts.set(stem(n.path).toLowerCase(), (counts.get(stem(n.path).toLowerCase()) ?? 0) + 1);
      shown = notes.notes
        .filter((n) => !from || n.path.toLowerCase() !== from.toLowerCase())
        .map((n) => {
          const name = stem(n.path);
          const hit = fuzzy(name, q);
          const insert = (counts.get(name.toLowerCase()) ?? 0) > 1 ? n.rel.replace(/\.(md|markdown|txt|html?)$/i, '') : name;
          return { hit, item: { label: name, detail: n.rel.includes('/') ? n.rel.slice(0, n.rel.lastIndexOf('/')) : '', insert, at: hit?.at ?? [] } };
        })
        .filter((x) => x.hit)
        .sort((a, b) => b.hit!.score - a.hit!.score || a.item.label.localeCompare(b.item.label))
        .slice(0, 30)
        .map((x) => x.item);
      if (!shown.length) return hide();
      if (!menu) {
        menu = h('div', { class: 'pop slash-menu link-menu', role: 'listbox', 'aria-label': 'Link to a note' });
        menu.addEventListener('mousedown', (e) => e.preventDefault());
        (view.dom.closest('.ed') ?? document.body).append(menu);
      }
      index = Math.min(index, shown.length - 1);
      const ul = h('ul', { class: 'slash-list' });
      shown.forEach((it, i) =>
        ul.append(
          h(
            'li',
            {
              role: 'option',
              onmousemove: () => {
                if (index !== i) {
                  index = i;
                  paint();
                }
              },
              onclick: () => choose(view, i),
            },
            h('span', { class: 'si', html: svg('fileText') }),
            h('span', { class: 'sl' }, highlighted(it.label, it.at)),
            h('span', { class: 'sh' }, it.detail),
          ),
        ),
      );
      menu.replaceChildren(ul, h('div', { class: 'link-hint' }, keys('Enter to link · Esc to close')));
      paint();
      let c: { left: number; bottom: number; top: number };
      try {
        c = view.coordsAtPos(st.from);
      } catch {
        return;
      }
      menu.removeAttribute('hidden');
      const w = menu.offsetWidth;
      const hgt = menu.offsetHeight;
      menu.style.left = Math.max(8, Math.min(c.left, window.innerWidth - w - 8)) + 'px';
      menu.style.top = (c.bottom + 6 + hgt > window.innerHeight - 8 ? Math.max(8, c.top - hgt - 6) : c.bottom + 6) + 'px';
    };

    const suggestFor = (state: EditorState, prev: Suggest, dismiss?: number): Suggest => {
      const dismissed = dismiss ?? prev.dismissed;
      const sel = state.selection;
      if (!notes.folder || !notes.notes.length || !sel.empty) return { ...OFF, dismissed };
      const $from = sel.$from;
      if (!$from.parent.isTextblock || $from.parent.type.spec.code) return { ...OFF, dismissed };
      const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 80), $from.parentOffset, undefined, '￼');
      const m = /\[\[([^[\]|#\n￼]{0,60})$/.exec(before);
      if (!m) return { ...OFF, dismissed: -1 };
      const from = sel.from - m[1].length;
      if (dismissed === from) return { ...OFF, dismissed };
      return { active: true, from, to: sel.from, query: m[1], dismissed };
    };

    return [
      new Plugin({
        key: wikiKey,
        state: {
          init: (_c, state) => ({ deco: decorate(state.doc, null), suggest: OFF }),
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(wikiKey) as { refresh?: boolean; dismiss?: number; view?: EditorView } | undefined;
            const deco = tr.docChanged || meta?.refresh ? decorate(state.doc, meta?.view ?? lastView) : prev.deco;
            const suggest = tr.docChanged || tr.selectionSet || meta ? suggestFor(state, prev.suggest, meta?.dismiss) : prev.suggest;
            return { deco, suggest };
          },
        },
        view(view) {
          lastView = view;
          // Redraw when the folder's notes change (a link may now resolve, or stop resolving).
          const off = notes.on(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(wikiKey, { refresh: true, view }).setMeta('addToHistory', false));
          });
          queueMicrotask(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(wikiKey, { refresh: true, view }).setMeta('addToHistory', false));
          });
          return {
            update(v) {
              lastView = v;
              const st = wikiKey.getState(v.state)?.suggest;
              if (!st?.active || !v.hasFocus()) return hide();
              render(v, st);
            },
            destroy() {
              off();
              menu?.remove();
              menu = null;
            },
          };
        },
        props: {
          decorations(state) {
            return wikiKey.getState(state)?.deco;
          },
          handleKeyDown(view, e) {
            const st = wikiKey.getState(view.state)?.suggest;
            if (!st?.active || !shown.length || !menu || menu.hidden) return false;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              index = (index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
              paint();
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              choose(view, index);
            } else if (e.key === 'Escape') {
              view.dispatch(view.state.tr.setMeta(wikiKey, { dismiss: st.from }));
              hide();
            } else return false;
            e.preventDefault();
            return true;
          },
          handleClick(view, pos, e) {
            if (!(isMac ? e.metaKey : e.ctrlKey) || !host) return false;
            const f = foundAt(view.state, pos);
            if (!f) return false;
            if (f.kind === 'link') host.openLink(linkTarget(f.value), view);
            else host.showTag(f.value);
            return true;
          },
          handleDOMEvents: {
            blur: () => {
              hide();
              return false;
            },
          },
        },
      }),
    ];
  },
});

/** Refreshes link highlighting in a view (after its tab changed). */
export function refreshLinks(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(wikiKey, { refresh: true, view }).setMeta('addToHistory', false));
}
