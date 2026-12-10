// Locked paragraphs: a paragraph or heading that can't be edited or deleted
// until it is unlocked. A padlock sits in the right margin; click it (or press
// Ctrl+Alt+L with the caret in the paragraph) to unlock.
//
// Saved in Markdown as a trailing HTML comment, invisible in other viewers:
//   Some paragraph text. <!-- locked -->
//   ## A heading <!-- locked -->
// In .html files it is a `data-locked` attribute.
import { Extension } from '@tiptap/core';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { AddMarkStep, AttrStep, RemoveMarkStep, type Step } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { toast } from './dom';
import { svg } from './icons';
import { keys } from './platform';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    lock: {
      /** Locks the paragraphs in the selection, or unlocks them if all are locked. */
      toggleLock: () => ReturnType;
    };
  }
}

export const LOCKABLE = ['paragraph', 'heading'];
const MARKER = '<!-- locked -->';
const MARKER_RE = /^\s*locked\s*$/i;
/** Transactions carrying this meta may change locked paragraphs (loading a file, (un)locking). */
export const LOCK_BYPASS = 'lockBypass';

const lockKey = new PluginKey('lock');

/** Start and end of every locked block in `doc`. */
function lockedRanges(doc: PMNode): [number, number][] {
  const out: [number, number][] = [];
  doc.descendants((n, pos) => {
    if (n.attrs.locked && LOCKABLE.includes(n.type.name)) out.push([pos, pos + n.nodeSize]);
    return !n.isTextblock;
  });
  return out;
}

/** Does the change from..to (in the document the step applies to) touch the block start..end? */
function hits(from: number, to: number, start: number, end: number) {
  // Inserting right before or right after a locked block is fine; anything inside it is not.
  return from === to ? from > start && from < end : from < end && to > start;
}

/** The locked blocks a step would change (positions in the document before the step). */
function stepHits(step: Step, locked: [number, number][]): number[] {
  const out = new Set<number>();
  const check = (from: number, to: number) => {
    for (const [s, e] of locked) if (hits(from, to, s, e)) out.add(s);
  };
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) check(step.from, step.to);
  else if (step instanceof AttrStep) check(step.pos, step.pos + 1);
  else step.getMap().forEach((from, to) => check(from, to));
  return [...out];
}

/** The locked blocks `tr` would change, or [] if it leaves them all alone. */
function blockedBy(tr: Transaction): number[] {
  if (!tr.docChanged || tr.getMeta(LOCK_BYPASS) || tr.getMeta('history$')) return [];
  if (!lockedRanges(tr.before).length) return [];
  for (let i = 0; i < tr.steps.length; i++) {
    const found = stepHits(tr.steps[i], lockedRanges(tr.docs[i]));
    // Report positions in the original document (for the "nudge" on the padlock).
    if (found.length) return found.map((p) => tr.mapping.slice(0, i).invert().map(p));
  }
  return [];
}

/** The lockable blocks the selection is in (or spans). */
function blocksInSelection(state: EditorState): { pos: number; node: PMNode }[] {
  const { from, to } = state.selection;
  const out: { pos: number; node: PMNode }[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (LOCKABLE.includes(node.type.name)) out.push({ pos, node });
    return !node.isTextblock;
  });
  return out;
}

export function selectionLocked(state: EditorState): boolean {
  const blocks = blocksInSelection(state);
  return blocks.length > 0 && blocks.every((b) => b.node.attrs.locked);
}

export function canLock(state: EditorState): boolean {
  return blocksInSelection(state).length > 0;
}

let lastToast = 0;
/** Shakes the padlocks of the blocks that refused an edit, and says why (not more than every few seconds). */
function refuse(view: EditorView | null, positions: number[]) {
  if (!view) return;
  for (const pos of positions) {
    const el = view.nodeDOM(pos) as HTMLElement | null;
    if (!el?.classList) continue;
    el.classList.remove('lock-nudge');
    void el.offsetWidth; // restart the animation
    el.classList.add('lock-nudge');
    setTimeout(() => el.classList.remove('lock-nudge'), 500);
  }
  if (Date.now() - lastToast > 4000) {
    lastToast = Date.now();
    toast(keys('This paragraph is locked. Click its padlock or press Ctrl+Alt+L to unlock it.'));
  }
}

function padlock(view: EditorView, getPos: () => number | undefined) {
  const pin = document.createElement('span');
  pin.className = 'lock-pin';
  pin.contentEditable = 'false';
  pin.setAttribute('role', 'button');
  pin.setAttribute('aria-label', 'Locked paragraph. Click to unlock.');
  pin.title = 'Locked. Click to unlock.';
  pin.innerHTML = svg('lock', 2);
  pin.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  pin.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const at = getPos();
    if (at == null) return;
    const pos = at - 1; // the widget sits just inside the block
    const node = view.state.doc.nodeAt(pos);
    if (!node?.attrs.locked) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, locked: false }).setMeta(LOCK_BYPASS, true));
    toast('Paragraph unlocked');
  });
  return pin;
}

/** Puts the comment marker back on the block it belongs to after Markdown → HTML. */
function applyMarkers(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const found: Comment[] = [];
  while (walker.nextNode()) if (MARKER_RE.test((walker.currentNode as Comment).data)) found.push(walker.currentNode as Comment);
  for (const c of found) {
    const parent = c.parentElement;
    if (!parent) continue;
    if (/^(P|H[1-6])$/.test(parent.tagName)) {
      parent.setAttribute('data-locked', '');
      // Drop the space before the marker too.
      const prev = c.previousSibling;
      if (prev?.nodeType === Node.TEXT_NODE) prev.textContent = prev.textContent!.replace(/[ \t]+$/, '');
      c.remove();
    } else if (parent.tagName === 'LI') {
      // A tight list item: its text sits right in the <li>. Wrap the inline run around the marker in a <p>,
      // keeping the list tight (tiptap-markdown calls a list with a <p> in it loose).
      const list = parent.parentElement;
      if (list && !list.hasAttribute('data-tight') && !list.querySelector('p')) list.setAttribute('data-tight', 'true');
      const p = document.createElement('p');
      p.setAttribute('data-locked', '');
      const isBlock = (n: ChildNode) => n.nodeType === Node.ELEMENT_NODE && /^(P|UL|OL|DIV|BLOCKQUOTE|PRE|H[1-6]|TABLE|LABEL)$/.test((n as Element).tagName);
      let first: ChildNode = c;
      while (first.previousSibling && !isBlock(first.previousSibling)) first = first.previousSibling;
      parent.insertBefore(p, first);
      while (p.nextSibling && p.nextSibling !== c) p.append(p.nextSibling);
      if (p.lastChild?.nodeType === Node.TEXT_NODE) p.lastChild.textContent = p.lastChild.textContent!.replace(/[ \t]+$/, '');
      c.remove();
    } else {
      // On a line of its own: an empty locked paragraph.
      const p = document.createElement('p');
      p.setAttribute('data-locked', '');
      c.replaceWith(p);
    }
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const serializeWithMarker = (inner: (state: any, node: PMNode) => void) => (state: any, node: PMNode) => {
  inner(state, node);
  if (node.attrs.locked) state.write((node.content.size ? ' ' : '') + MARKER);
  state.closeBlock(node);
};

/** Markdown for paragraphs and headings, with the lock marker. */
const lockedMarkdown: Record<string, { serialize: (state: any, node: PMNode) => void; parse: object }> = {
  paragraph: {
    serialize: serializeWithMarker((state, node) => state.renderInline(node)),
    parse: {},
  },
  heading: {
    serialize: serializeWithMarker((state, node) => {
      state.write(state.repeat('#', node.attrs.level) + ' ');
      state.renderInline(node, false);
    }),
    parse: {},
  },
};

export const Lock = Extension.create({
  name: 'lock',
  // Before the default Enter/Backspace handling.
  priority: 1000,

  onBeforeCreate() {
    // tiptap-markdown reads each node's serializer from its extension's storage.
    for (const ext of this.editor.extensionManager.extensions) {
      const spec = lockedMarkdown[ext.name];
      if (!spec) continue;
      const storage = ((ext as any).storage ??= {});
      storage.markdown = { ...storage.markdown, ...spec };
    }
  },

  addGlobalAttributes() {
    return [
      {
        types: LOCKABLE,
        attributes: {
          locked: {
            default: false,
            keepOnSplit: false,
            parseHTML: (el) => el.hasAttribute('data-locked'),
            renderHTML: (a) => (a.locked ? { 'data-locked': '' } : {}),
          },
        },
      },
    ];
  },

  addStorage() {
    return {
      markdown: {
        parse: {
          updateDOM: applyMarkers,
        },
      },
    };
  },

  addCommands() {
    return {
      toggleLock:
        () =>
        ({ state, tr, dispatch }) => {
          const blocks = blocksInSelection(state);
          if (!blocks.length) return false;
          const lock = !blocks.every((b) => b.node.attrs.locked);
          if (dispatch) {
            for (const { pos, node } of blocks) tr.setNodeMarkup(pos, undefined, { ...node.attrs, locked: lock });
            tr.setMeta(LOCK_BYPASS, true);
            toast(lock ? (blocks.length > 1 ? `${blocks.length} paragraphs locked` : 'Paragraph locked') : blocks.length > 1 ? `${blocks.length} paragraphs unlocked` : 'Paragraph unlocked');
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    const editor = this.editor;
    return {
      'Mod-Alt-l': () => editor.commands.toggleLock(),
      // Enter at the start or end of a locked block opens a new paragraph before or after it.
      Enter: () => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        const block = $from.parent;
        if (!block.attrs.locked) return false;
        const atEnd = $from.parentOffset === block.content.size;
        const atStart = $from.parentOffset === 0 && !atEnd;
        if (!empty || (!atEnd && !atStart)) {
          refuse(view, [$from.before()]);
          return true;
        }
        const d = $from.depth;
        const container = d > 1 ? $from.node(d - 1) : null;
        const inItem = container && /^(listItem|taskItem)$/.test(container.type.name) && $from.index(d - 1) === 0;
        const para = state.schema.nodes.paragraph.create();
        const tr = state.tr;
        if (inItem && atEnd) {
          const item = container!.type.create(container!.type.name === 'taskItem' ? { checked: false } : null, para);
          const at = $from.after(d - 1);
          tr.insert(at, item).setSelection(TextSelection.create(tr.doc, at + 2));
        } else {
          const at = atEnd ? $from.after() : $from.before();
          tr.insert(at, para).setSelection(TextSelection.create(tr.doc, at + 1));
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Backspace in an empty paragraph right after a locked one removes the empty paragraph.
      Backspace: () => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock) return false;
        const d = $from.depth;
        const i = $from.index(d - 1);
        if (i === 0) return false;
        const prev = $from.node(d - 1).child(i - 1);
        if (!prev.attrs.locked) return false;
        if ($from.parent.content.size) {
          refuse(view, [$from.before() - prev.nodeSize]);
          return true;
        }
        const tr = state.tr.delete($from.before(), $from.after());
        tr.setSelection(TextSelection.create(tr.doc, $from.before() - 1));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Delete at the end of a paragraph just before a locked one: same, the other way.
      Delete: () => {
        const { state, view } = editor;
        const { $from, empty } = state.selection;
        if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size) return false;
        const d = $from.depth;
        const parent = $from.node(d - 1);
        const i = $from.index(d - 1);
        if (i + 1 >= parent.childCount) return false;
        const next = parent.child(i + 1);
        if (!next.attrs.locked && !$from.parent.attrs.locked) return false;
        if ($from.parent.attrs.locked && !next.attrs.locked && next.isTextblock && !next.content.size) {
          view.dispatch(state.tr.delete($from.after(), $from.after() + next.nodeSize));
          return true;
        }
        if (!$from.parent.content.size && !$from.parent.attrs.locked) {
          const tr = state.tr.delete($from.before(), $from.after());
          tr.setSelection(TextSelection.create(tr.doc, $from.before() + 1));
          view.dispatch(tr);
          return true;
        }
        refuse(view, [next.attrs.locked ? $from.after() : $from.before()]);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    let current: EditorView | null = null;
    return [
      new Plugin({
        key: lockKey,
        view: (view) => {
          current = view;
          return { destroy: () => void (current = null) };
        },
        filterTransaction: (tr) => {
          const blocked = blockedBy(tr);
          if (!blocked.length) return true;
          queueMicrotask(() => refuse(current, blocked));
          return false;
        },
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            for (const [start] of lockedRanges(state.doc)) {
              decos.push(Decoration.widget(start + 1, padlock, { side: -1, key: `lock-${start}`, ignoreSelection: true, stopEvent: () => true }));
            }
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
          // A copy of a locked paragraph pastes unlocked.
          transformPasted(slice) {
            let found = false;
            slice.content.descendants((n) => {
              if (n.attrs.locked) found = true;
              return !found;
            });
            if (!found) return slice;
            const strip = (f: Fragment): Fragment => {
              const out: PMNode[] = [];
              f.forEach((n) => {
                if (n.isText) out.push(n);
                else if (n.attrs.locked) out.push(n.type.create({ ...n.attrs, locked: false }, n.content, n.marks));
                else out.push(n.copy(strip(n.content)));
              });
              return Fragment.fromArray(out);
            };
            return new Slice(strip(slice.content), slice.openStart, slice.openEnd);
          },
          // Typing straight into a locked block (native input the keymap doesn't see).
          handleDOMEvents: {
            beforeinput(view, event) {
              const e = event as InputEvent;
              if (!/^(insert|delete)/.test(e.inputType)) return false;
              const { from, to } = view.state.selection;
              const hit = lockedRanges(view.state.doc).filter(([s, en]) => hits(from, to, s, en));
              if (!hit.length) return false;
              e.preventDefault();
              refuse(view, hit.map(([s]) => s));
              return true;
            },
          },
        },
      }),
    ];
  },
});
