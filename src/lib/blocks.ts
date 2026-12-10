// Extra block types: callouts, toggle sections, inline math, footnotes and a
// table of contents. Each round-trips through Markdown:
//   callout   > [!NOTE]            (GitHub alert syntax)
//   toggle    <details><summary>…  (HTML, as in GitHub Markdown)
//   math      $x^2$  and  $$ … $$  (the block form is a code block with language "math")
//   footnote  text[^1]  …  [^1]: note
//   contents  [TOC]
import { Extension, mergeAttributes, Node as TNode } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import { openMenu } from '../components/Menu';
import { promptText } from '../components/Prompt';
import { escapeHtml } from './dom';
import { svg, type IconName } from './icons';
import { onRenderRefresh, renderMath } from './render';
import { store } from './state';

export const CALLOUT_KINDS = [
  { id: 'note', label: 'Note', icon: 'info' },
  { id: 'tip', label: 'Tip', icon: 'lightbulb' },
  { id: 'important', label: 'Important', icon: 'messageSquareWarning' },
  { id: 'warning', label: 'Warning', icon: 'alert' },
  { id: 'caution', label: 'Caution', icon: 'octagon' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];
export type CalloutKind = (typeof CALLOUT_KINDS)[number]['id'];
const kindInfo = (id: string) => CALLOUT_KINDS.find((k) => k.id === id) ?? CALLOUT_KINDS[0];

// ── Markdown-it additions (math, footnotes) ─────────────────────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */
type MD = any;

/** `$$ … $$` on its own lines (or one line) becomes a code block with language "math". */
function mathBlockRule(state: any, startLine: number, endLine: number, silent: boolean): boolean {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (state.src.slice(pos, pos + 2) !== '$$') return false;
  const first = state.src.slice(pos + 2, max).trim();
  let next = startLine;
  let content = '';
  let found = false;
  if (first.length >= 2 && first.endsWith('$$')) {
    content = first.slice(0, -2).trim() + '\n';
    found = true;
  } else {
    if (first) content = first + '\n';
    while (++next < endLine) {
      pos = state.bMarks[next] + state.tShift[next];
      max = state.eMarks[next];
      const line = state.src.slice(pos, max);
      if (line.trim().endsWith('$$')) {
        const before = line.trim().slice(0, -2);
        if (before.trim()) content += before + '\n';
        found = true;
        break;
      }
      content += line + '\n';
    }
  }
  if (!found) return false;
  if (silent) return true;
  state.line = next + 1;
  const token = state.push('fence', 'code', 0);
  token.info = 'math';
  token.content = content;
  token.markup = '$$';
  token.map = [startLine, state.line];
  return true;
}

/** `$x^2$`: not `$ 5 and $6` (no space inside the dollars, no digit right after the closing one). */
function mathInlineRule(state: any, silent: boolean): boolean {
  const src: string = state.src;
  const start: number = state.pos;
  if (src.charCodeAt(start) !== 0x24 || src.charCodeAt(start + 1) === 0x24) return false;
  const nextCh = src[start + 1];
  if (nextCh === undefined || /\s/.test(nextCh)) return false;
  let end = start + 1;
  for (;;) {
    end = src.indexOf('$', end);
    if (end === -1) return false;
    if (src[end - 1] === '\\') end++;
    else break;
  }
  const tex = src.slice(start + 1, end);
  if (!tex || tex.includes('\n') || /\s$/.test(tex) || /[0-9]/.test(src[end + 1] ?? '')) return false;
  if (!silent) {
    const t = state.push('math_inline', '', 0);
    t.content = tex;
  }
  state.pos = end + 1;
  return true;
}

/** Pulls `[^id]: text` definitions out of the document and turns `[^id]` into a footnote element. */
function footnoteRule(state: any) {
  const defs = new Map<string, string>();
  const kept: any[] = [];
  const toks: any[] = state.tokens;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'paragraph_open' && t.level === 0 && toks[i + 1]?.type === 'inline' && toks[i + 2]?.type === 'paragraph_close') {
      const lines = String(toks[i + 1].content).split('\n');
      if (/^\[\^[^\]\s]+\]:/.test(lines[0])) {
        let id = '';
        for (const line of lines) {
          const m = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
          if (m) {
            id = m[1];
            defs.set(id, m[2]);
          } else if (id) defs.set(id, (defs.get(id) + ' ' + line.trim()).trim());
        }
        i += 2;
        continue;
      }
    }
    kept.push(t);
  }
  if (!defs.size) return;
  state.tokens = kept;
  const re = /\[\^([^\]\s]+)\]/g;
  for (const t of kept) {
    if (t.type !== 'inline' || !t.children) continue;
    const children: any[] = [];
    for (const c of t.children) {
      if (c.type !== 'text' || !c.content.includes('[^')) {
        children.push(c);
        continue;
      }
      let last = 0;
      for (const m of c.content.matchAll(re)) {
        if (!defs.has(m[1])) continue;
        if (m.index! > last) {
          const txt = new state.Token('text', '', 0);
          txt.content = c.content.slice(last, m.index);
          children.push(txt);
        }
        const ref = new state.Token('html_inline', '', 0);
        ref.content = `<sup data-footnote="${escapeHtml(defs.get(m[1])!)}"></sup>`;
        children.push(ref);
        last = m.index! + m[0].length;
      }
      if (last < c.content.length) {
        const txt = new state.Token('text', '', 0);
        txt.content = c.content.slice(last);
        children.push(txt);
      }
    }
    t.children = children;
  }
}

/** Teaches the Markdown parser about math, footnotes, callouts and [TOC]. */
export const MarkdownExtras = Extension.create({
  name: 'writeMarkdownExtras',
  addStorage() {
    return {
      markdown: {
        parse: {
          setup(md: MD) {
            if (md.__writeExtras) return; // setup runs before every parse
            md.__writeExtras = true;
            md.block.ruler.before('fence', 'math_block', mathBlockRule, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
            md.inline.ruler.before('escape', 'math_inline', mathInlineRule);
            md.renderer.rules.math_inline = (tokens: any[], i: number) => `<span data-math="${escapeHtml(tokens[i].content)}"></span>`;
            md.core.ruler.after('inline', 'write_footnotes', footnoteRule);
          },
          updateDOM(root: HTMLElement) {
            // > [!NOTE] … → callout
            root.querySelectorAll('blockquote').forEach((bq) => {
              const p = bq.firstElementChild;
              if (p?.tagName !== 'P') return;
              const m = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|<br\s*\/?>)?/i.exec(p.innerHTML);
              if (!m) return;
              p.innerHTML = p.innerHTML.slice(m[0].length);
              if (!p.textContent?.trim() && !p.children.length) p.remove();
              const box = document.createElement('div');
              box.setAttribute('data-callout', m[1].toLowerCase());
              box.append(...bq.childNodes);
              if (!box.childNodes.length) box.append(document.createElement('p'));
              bq.replaceWith(box);
            });
            // [TOC] → table of contents
            root.querySelectorAll('p').forEach((p) => {
              if (!p.children.length && p.textContent?.trim().toLowerCase() === '[toc]') {
                const toc = document.createElement('div');
                toc.setAttribute('data-toc', '');
                p.replaceWith(toc);
              }
            });
          },
        },
      },
    };
  },
});

// ── Callout ────────────────────────────────────────────────────────────────
export const Callout = TNode.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'note',
        parseHTML: (el) => kindInfo(el.getAttribute('data-callout') ?? '').id,
        renderHTML: (a) => ({ 'data-callout': a.kind }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ class: 'callout' }, HTMLAttributes), 0];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement('div');
      dom.className = 'callout';
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'callout-head';
      head.contentEditable = 'false';
      head.tabIndex = -1;
      head.setAttribute('aria-haspopup', 'menu');
      const body = document.createElement('div');
      body.className = 'callout-body';
      dom.append(head, body);
      const paint = () => {
        const k = kindInfo(cur.attrs.kind);
        dom.setAttribute('data-callout', k.id);
        head.innerHTML = svg(k.icon) + `<span>${k.label}</span>`;
        head.title = 'Change callout type';
      };
      paint();
      head.addEventListener('mousedown', (e) => e.preventDefault());
      head.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos == null) return;
        openMenu(
          head,
          CALLOUT_KINDS.map((k) => ({
            label: k.label,
            icon: k.icon,
            selected: k.id === cur.attrs.kind,
            run: () => {
              const at = getPos();
              if (at == null) return;
              editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...cur.attrs, kind: k.id }));
              editor.commands.focus();
            },
          })),
          { label: 'Callout type', minWidth: 180 },
        );
      });
      return {
        dom,
        contentDOM: body,
        update: (n) => {
          if (n.type !== cur.type) return false;
          cur = n;
          paint();
          return true;
        },
        stopEvent: (e) => head.contains(e.target as Node),
        ignoreMutation: (m) => head.contains(m.target as Node),
      };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          state.wrapBlock('> ', null, node, () => {
            state.write(`[!${String(node.attrs.kind).toUpperCase()}]\n`);
            state.renderContent(node);
          });
        },
        parse: {},
      },
    };
  },
});

// ── Toggle section ─────────────────────────────────────────────────────────
export const DetailsSummary = TNode.create({
  name: 'detailsSummary',
  content: 'text*',
  marks: '',
  defining: true,
  parseHTML() {
    return [{ tag: 'summary' }];
  },
  renderHTML() {
    return ['summary', 0];
  },
  addKeyboardShortcuts() {
    return {
      // Enter in a toggle's title moves into its body instead of splitting the title.
      Enter: ({ editor }) => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.name !== 'detailsSummary') return false;
        const next = TextSelection.near(state.doc.resolve($from.after()), 1);
        view.dispatch(state.tr.setSelection(next).scrollIntoView());
        return true;
      },
    };
  },
  addStorage() {
    return { markdown: { serialize() {}, parse: {} } };
  },
});

export const Details = TNode.create({
  name: 'details',
  group: 'block',
  content: 'detailsSummary block+',
  defining: true,
  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.hasAttribute('open'),
        renderHTML: (a) => (a.open ? { open: '' } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'details' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['details', HTMLAttributes, 0];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement('div');
      dom.className = 'details';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'd-toggle';
      toggle.contentEditable = 'false';
      toggle.tabIndex = -1;
      toggle.innerHTML = svg('chevronRight');
      const body = document.createElement('div');
      body.className = 'd-body';
      dom.append(toggle, body);
      const paint = () => {
        const open = !!cur.attrs.open;
        dom.classList.toggle('open', open);
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Collapse section' : 'Expand section');
        toggle.title = open ? 'Collapse' : 'Expand';
      };
      paint();
      toggle.addEventListener('mousedown', (e) => e.preventDefault());
      toggle.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos == null) return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, open: !cur.attrs.open }));
      });
      return {
        dom,
        contentDOM: body,
        update: (n) => {
          if (n.type !== cur.type) return false;
          cur = n;
          paint();
          return true;
        },
        stopEvent: (e) => toggle.contains(e.target as Node),
        ignoreMutation: (m) => toggle.contains(m.target as Node),
      };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          const title = escapeHtml(node.child(0).textContent);
          state.write(`<details${node.attrs.open ? ' open' : ''}>\n<summary>${title}</summary>`);
          state.closeBlock(node);
          node.forEach((child, _o, i) => {
            if (i > 0) state.render(child, node, i);
          });
          state.write('</details>');
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

// ── Table of contents ──────────────────────────────────────────────────────
export const Toc = TNode.create({
  name: 'toc',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: 'div[data-toc]' }];
  },
  renderHTML() {
    return ['div', { 'data-toc': '', class: 'toc' }];
  },
  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement('nav');
      dom.className = 'toc';
      dom.contentEditable = 'false';
      dom.setAttribute('aria-label', 'Table of contents');
      const render = () => {
        const items: { level: number; text: string; pos: number }[] = [];
        editor.state.doc.descendants((n, pos) => {
          if (n.type.name === 'heading' && n.textContent.trim()) items.push({ level: n.attrs.level, text: n.textContent.trim(), pos });
          return n.type.name !== 'heading';
        });
        dom.replaceChildren();
        const title = document.createElement('div');
        title.className = 'toc-title';
        title.textContent = 'Contents';
        dom.append(title);
        if (!items.length) {
          const p = document.createElement('div');
          p.className = 'toc-empty';
          p.textContent = 'Headings you add appear here.';
          dom.append(p);
          return;
        }
        const base = Math.min(...items.map((i) => i.level));
        for (const it of items) {
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'toc-item';
          a.style.paddingInlineStart = (it.level - base) * 1.25 + 'rem';
          a.textContent = it.text;
          a.addEventListener('click', (e) => {
            e.preventDefault();
            (editor.view.nodeDOM(it.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
          });
          dom.append(a);
        }
      };
      render();
      let sig = '';
      const onUpdate = () => {
        let now = '';
        editor.state.doc.descendants((n) => {
          if (n.type.name === 'heading') now += n.attrs.level + n.textContent + '\n';
          return n.type.name !== 'heading';
        });
        if (now !== sig) {
          sig = now;
          render();
        }
      };
      onUpdate();
      editor.on('update', onUpdate);
      return { dom, destroy: () => void editor.off('update', onUpdate), stopEvent: () => true, ignoreMutation: () => true };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          state.write('[TOC]');
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

// ── Inline math ────────────────────────────────────────────────────────────
export function editMath(editor: import('@tiptap/core').Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'mathInline') return;
  void promptText({
    title: 'Edit formula',
    label: 'TeX',
    value: node.attrs.tex,
    placeholder: 'e.g. x^2 + y^2 = z^2',
    mono: true,
    confirm: 'Save',
    preview: (el, v) => void renderMath(el, v, false),
  }).then((tex) => {
    if (tex === null) return editor.commands.focus();
    const now = editor.state.doc.nodeAt(pos);
    if (!now || now.type.name !== 'mathInline') return;
    const tr = editor.state.tr;
    if (tex.trim()) tr.setNodeMarkup(pos, undefined, { tex: tex.trim() });
    else tr.delete(pos, pos + 1);
    editor.view.dispatch(tr);
    editor.commands.focus();
  });
}

export const MathInline = TNode.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      tex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-math') ?? '',
        renderHTML: (a) => ({ 'data-math': a.tex }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-math]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes({ class: 'math-inline' }, HTMLAttributes), `$${node.attrs.tex}$`];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement('span');
      dom.className = 'math-inline';
      dom.contentEditable = 'false';
      dom.title = 'Double-click to edit';
      const paint = () => {
        dom.setAttribute('data-math', cur.attrs.tex);
        if (store.get().liveBlocks) void renderMath(dom, cur.attrs.tex, false);
        else {
          dom.classList.remove('render-error', 'is-empty');
          dom.textContent = `$${cur.attrs.tex}$`;
        }
      };
      paint();
      const off = onRenderRefresh(paint);
      dom.addEventListener('dblclick', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos != null) editMath(editor, pos);
      });
      return {
        dom,
        update: (n) => {
          if (n.type !== cur.type) return false;
          const changed = n.attrs.tex !== cur.attrs.tex;
          cur = n;
          if (changed) paint();
          return true;
        },
        destroy: off,
      };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          // Inline nodes use text(): write() would flush a pending block break into the buffered line.
          state.text(`$${node.attrs.tex}$`, false);
        },
        parse: {},
      },
    };
  },
});

// ── Footnote ───────────────────────────────────────────────────────────────
export function editFootnote(editor: import('@tiptap/core').Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'footnote') return;
  void promptText({ title: 'Edit footnote', label: 'Footnote text', value: node.attrs.text, multiline: true, confirm: 'Save' }).then((text) => {
    if (text === null) return editor.commands.focus();
    const now = editor.state.doc.nodeAt(pos);
    if (!now || now.type.name !== 'footnote') return;
    const tr = editor.state.tr;
    if (text.trim()) tr.setNodeMarkup(pos, undefined, { text: text.trim().replace(/\s*\n\s*/g, ' ') });
    else tr.delete(pos, pos + 1);
    editor.view.dispatch(tr);
    editor.commands.focus();
  });
}

export const Footnote = TNode.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-footnote') ?? '',
        renderHTML: (a) => ({ 'data-footnote': a.text }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'sup[data-footnote]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes({ class: 'footnote-ref' }, HTMLAttributes)];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let cur = node;
      const dom = document.createElement('sup');
      dom.className = 'footnote-ref';
      dom.contentEditable = 'false';
      const paint = () => {
        dom.setAttribute('data-footnote', cur.attrs.text);
        dom.title = cur.attrs.text + ' (double-click to edit)';
      };
      paint();
      dom.addEventListener('dblclick', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos != null) editFootnote(editor, pos);
      });
      return {
        dom,
        update: (n) => {
          if (n.type !== cur.type) return false;
          cur = n;
          paint();
          return true;
        },
      };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: any) {
          state.footnoteCount = (state.footnoteCount ?? 0) + 1;
          state.text(`[^${state.footnoteCount}]`, false);
        },
        parse: {},
      },
    };
  },
});

/** The footnote definitions to append after the document's Markdown (in reading order). */
export function footnoteDefinitions(doc: PMNode): string {
  const notes: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === 'footnote') notes.push(n.attrs.text);
    return true;
  });
  return notes.map((t, i) => `[^${i + 1}]: ${t.replace(/\s*\n\s*/g, ' ')}`).join('\n');
}

/** Inserts block nodes after the current block (or in place of an empty paragraph) and puts the caret in. */
export function insertBlocks(
  editor: import('@tiptap/core').Editor,
  nodes: import('@tiptap/core').JSONContent[],
  select: 'start' | 'first-text' = 'start',
) {
  const { state, view } = editor;
  const { $from } = state.selection;
  const emptyPara = $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;
  const depth = $from.depth;
  const from = emptyPara ? $from.before(depth) : $from.after(depth);
  const to = emptyPara ? $from.after(depth) : from;
  const made = nodes.map((n) => state.schema.nodeFromJSON(n));
  // An atom block at the very end of the document needs a paragraph after it to type in.
  if (made[made.length - 1].isAtom && to >= state.doc.content.size - 1 && depth === 1) made.push(state.schema.nodes.paragraph.create());
  const tr = state.tr.replaceWith(from, to, made);
  const first = made[0];
  let sel: Selection;
  if (first.isAtom) sel = NodeSelection.create(tr.doc, from);
  else if (first.isTextblock) sel = TextSelection.create(tr.doc, from + 1, select === 'first-text' ? from + 1 + first.content.size : from + 1);
  else if (select === 'first-text') {
    // Select the text of the first textblock inside the new node (e.g. a toggle's title).
    let start = from + 1;
    let size = 0;
    first.descendants((n, p) => {
      if (n.isTextblock && !size) {
        start = from + 1 + p + 1;
        size = n.content.size;
      }
      return !size;
    });
    sel = TextSelection.create(tr.doc, start, start + size);
  } else sel = TextSelection.near(tr.doc.resolve(from + 1));
  view.dispatch(tr.setSelection(sel).scrollIntoView());
  view.focus();
}
