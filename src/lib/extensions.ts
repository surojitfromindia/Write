import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import Strike from '@tiptap/extension-strike';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { store } from './state';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
    comment: {
      setComment: (text: string) => ReturnType;
      unsetComment: () => ReturnType;
    };
  }
}

/** Font size as a textStyle attribute (round-trips through Markdown as inline HTML). */
export const FontSize = Extension.create({
  name: 'fontSize',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.fontSize || null,
            renderHTML: (attrs) => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {}),
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setFontSize:
        (size) =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

/** A comment is a mark carrying its text; shown as a tinted underline with a tooltip. */
export const Comment = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-comment') ?? '',
        renderHTML: (a) => ({ 'data-comment': a.text, title: a.text }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-comment]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      setComment:
        (text) =>
        ({ commands }) =>
          commands.setMark(this.name, { text }),
      unsetComment:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

/** Strikethrough on Ctrl+Shift+X — Ctrl+Shift+S belongs to "Save as". */
export const StrikeX = Strike.extend({
  addKeyboardShortcuts() {
    return { 'Mod-Shift-x': () => this.editor.commands.toggleStrike() };
  },
});

// ── Images stored next to the document ─────────────────────────────────────
type Resolver = (src: string) => Promise<string>;
let resolveImage: Resolver = async (src) => src;
export function setImageResolver(fn: Resolver) {
  resolveImage = fn;
}

export const LocalImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.style.display = 'block';
      const img = document.createElement('img');
      dom.append(img);
      let current = '';
      const render = (n: PMNode) => {
        img.alt = n.attrs.alt ?? '';
        if (n.attrs.title) img.title = n.attrs.title;
        const src: string = n.attrs.src ?? '';
        if (src === current) return;
        current = src;
        img.removeAttribute('src');
        img.className = '';
        resolveImage(src)
          .then((url) => {
            if (current === src) img.src = url;
          })
          .catch(() => {
            img.alt = (n.attrs.alt || src) + ' (image not found)';
            img.className = 'img-missing';
          });
      };
      render(node);
      return {
        dom,
        update: (n) => {
          if (n.type !== node.type) return false;
          render(n);
          return true;
        },
      };
    };
  },
}).configure({ inline: false, allowBase64: true });

// ── Find & replace ─────────────────────────────────────────────────────────
interface Match {
  from: number;
  to: number;
}
interface FindState {
  query: string;
  caseSensitive: boolean;
  matches: Match[];
  index: number;
  deco: DecorationSet;
}
interface FindMeta {
  query?: string;
  caseSensitive?: boolean;
  index?: number;
}

export const findKey = new PluginKey<FindState>('find');

function search(doc: PMNode, query: string, cs: boolean): Match[] {
  const out: Match[] = [];
  if (!query) return out;
  const q = cs ? query : query.toLowerCase();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const map: number[] = [];
    node.forEach((child, offset) => {
      const t = child.isText ? child.text! : '￼';
      for (let k = 0; k < t.length; k++) map.push(pos + 1 + offset + k);
      text += t;
    });
    const hay = cs ? text : text.toLowerCase();
    let i = hay.indexOf(q);
    while (i !== -1) {
      out.push({ from: map[i], to: map[i + q.length - 1] + 1 });
      i = hay.indexOf(q, i + q.length);
    }
    return false;
  });
  return out;
}

function decorate(doc: PMNode, matches: Match[], index: number) {
  return DecorationSet.create(
    doc,
    matches.map((m, i) =>
      Decoration.inline(m.from, m.to, { class: i === index ? 'find-hit current' : 'find-hit' }),
    ),
  );
}

export const Find = Extension.create({
  name: 'find',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => ({ query: '', caseSensitive: false, matches: [], index: 0, deco: DecorationSet.empty }),
          apply(tr: Transaction, prev: FindState, _old: EditorState, state: EditorState) {
            const meta = tr.getMeta(findKey) as FindMeta | undefined;
            if (!meta && !tr.docChanged) return prev;
            const query = meta?.query ?? prev.query;
            const caseSensitive = meta?.caseSensitive ?? prev.caseSensitive;
            const matches = search(state.doc, query, caseSensitive);
            let index = meta?.index ?? prev.index;
            if (index >= matches.length) index = matches.length ? 0 : 0;
            if (index < 0) index = Math.max(0, matches.length - 1);
            return { query, caseSensitive, matches, index, deco: decorate(state.doc, matches, index) };
          },
        },
        props: {
          decorations(state) {
            return findKey.getState(state)?.deco;
          },
        },
      }),
    ];
  },
});

export function findInfo(view: EditorView) {
  const s = findKey.getState(view.state)!;
  return { count: s.matches.length, index: s.index, match: s.matches[s.index] as Match | undefined };
}

export function setFind(view: EditorView, meta: FindMeta) {
  view.dispatch(view.state.tr.setMeta(findKey, meta));
}

export function revealMatch(view: EditorView) {
  const { match } = findInfo(view);
  if (!match) return;
  const { node } = view.domAtPos(match.from);
  const el = (node.nodeType === 1 ? node : node.parentElement) as HTMLElement | null;
  el?.scrollIntoView({ block: 'center', behavior: 'auto' });
}

export function stepFind(view: EditorView, dir: 1 | -1) {
  const { count, index } = findInfo(view);
  if (!count) return;
  setFind(view, { index: (index + dir + count) % count });
  revealMatch(view);
}

/** Moves to the first match at or after the cursor (used while typing). */
export function findFromCursor(view: EditorView) {
  const s = findKey.getState(view.state)!;
  if (!s.matches.length) return;
  const head = view.state.selection.from;
  const i = s.matches.findIndex((m) => m.from >= head);
  setFind(view, { index: i === -1 ? 0 : i });
  revealMatch(view);
}

export function replaceCurrent(view: EditorView, text: string) {
  const { match, index } = findInfo(view);
  if (!match) return;
  const tr = view.state.tr.insertText(text, match.from, match.to);
  tr.setMeta(findKey, { index });
  view.dispatch(tr);
  revealMatch(view);
}

/** Matches in locked paragraphs are skipped. */
export function replaceAll(view: EditorView, text: string): number {
  const s = findKey.getState(view.state)!;
  const doc = view.state.doc;
  const open = s.matches.filter((m) => !doc.resolve(m.from).parent.attrs.locked);
  if (!open.length) return 0;
  const tr = view.state.tr;
  for (let i = open.length - 1; i >= 0; i--) tr.insertText(text, open[i].from, open[i].to);
  view.dispatch(tr);
  return open.length;
}

/** Focus mode: fades every text block except the one holding the cursor. */
export const FocusDim = Extension.create({
  name: 'focusDim',
  addProseMirrorPlugins() {
    const key = new PluginKey('focusDim');
    const active = () => store.get().focus && store.get().dimOthers;
    return [
      new Plugin({
        key,
        view: (view) => {
          // Re-run `decorations` when focus mode or the setting flips.
          const off = store.on((_s, c) => {
            if (c.has('focus') || c.has('dimOthers')) view.dispatch(view.state.tr.setMeta(key, true));
          });
          return { destroy: off };
        },
        props: {
          decorations: (state) => {
            if (!active()) return null;
            const { $from } = state.selection;
            let current = -1;
            for (let d = $from.depth; d > 0; d--) {
              if ($from.node(d).isTextblock) {
                current = $from.before(d);
                break;
              }
            }
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock) return true;
              if (pos !== current) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'dim-block' }));
              return false;
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});
