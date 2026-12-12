// Collapsible headings: an arrow beside each heading (shown on hover, kept while folded)
// hides everything up to the next heading of the same or a higher level. Folds are a view
// state only: they are not saved, and the caret landing inside a fold opens it.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

interface FoldState {
  /** Positions of folded top-level headings. */
  folded: number[];
  deco: DecorationSet;
}

export const foldKey = new PluginKey<FoldState>('fold');

/** For each folded heading, the range of top-level blocks it hides. */
function hiddenRanges(doc: PMNode, folded: number[]) {
  const out: { heading: number; from: number; to: number }[] = [];
  if (!folded.length) return out;
  const blocks: { pos: number; node: PMNode }[] = [];
  doc.forEach((node, pos) => blocks.push({ pos, node }));
  for (const at of folded) {
    const i = blocks.findIndex((b) => b.pos === at);
    if (i < 0 || blocks[i].node.type.name !== 'heading') continue;
    const level = blocks[i].node.attrs.level;
    let j = i + 1;
    while (j < blocks.length && !(blocks[j].node.type.name === 'heading' && blocks[j].node.attrs.level <= level)) j++;
    if (j > i + 1) out.push({ heading: at, from: blocks[i + 1].pos, to: blocks[j - 1].pos + blocks[j - 1].node.nodeSize });
  }
  return out;
}

function build(state: EditorState, folded: number[]): DecorationSet {
  const decos: Decoration[] = [];
  const ranges = hiddenRanges(state.doc, folded);
  state.doc.forEach((node, pos) => {
    if (node.type.name !== 'heading') return;
    const shut = folded.includes(pos);
    const range = ranges.find((r) => r.heading === pos);
    // Only headings with something under them get an arrow.
    let hasBody = !!range;
    if (!shut) {
      const next = state.doc.resolve(pos + node.nodeSize);
      const after = next.index(0) < state.doc.childCount ? state.doc.child(next.index(0)) : null;
      hasBody = !!after && !(after.type.name === 'heading' && after.attrs.level <= node.attrs.level);
    }
    if (!hasBody) return;
    decos.push(
      Decoration.widget(
        pos + 1,
        () => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'fold-toggle' + (shut ? ' shut' : '');
          b.contentEditable = 'false';
          b.tabIndex = -1;
          b.dataset.pos = String(pos);
          b.title = shut ? 'Show this section' : 'Fold this section';
          b.setAttribute('aria-label', b.title);
          b.setAttribute('aria-expanded', String(!shut));
          b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
          return b;
        },
        { side: -1, key: `fold-${pos}-${shut}`, ignoreSelection: true },
      ),
    );
    if (shut) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'folded' }));
  });
  for (const r of ranges) {
    state.doc.nodesBetween(r.from, r.to, (n, p) => {
      decos.push(Decoration.node(p, p + n.nodeSize, { class: 'fold-hidden' }));
      return false;
    });
  }
  return DecorationSet.create(state.doc, decos);
}

export const Fold = Extension.create({
  name: 'fold',
  addProseMirrorPlugins() {
    return [
      new Plugin<FoldState>({
        key: foldKey,
        state: {
          init: (_c, state) => ({ folded: [], deco: build(state, []) }),
          apply(tr, prev, _old, state) {
            const toggle = tr.getMeta(foldKey) as number | 'none' | undefined;
            let folded = prev.folded;
            if (tr.docChanged) {
              folded = folded
                .map((p) => tr.mapping.mapResult(p))
                .filter((r) => !r.deleted)
                .map((r) => r.pos)
                .filter((p) => state.doc.nodeAt(p)?.type.name === 'heading');
            }
            if (toggle === 'none') folded = [];
            else if (typeof toggle === 'number') folded = folded.includes(toggle) ? folded.filter((p) => p !== toggle) : [...folded, toggle];
            // The caret (a find result, a jump, arrow keys) never hides inside a fold.
            if (folded.length && (tr.selectionSet || tr.docChanged)) {
              const head = state.selection.head;
              const open = hiddenRanges(state.doc, folded).filter((r) => head > r.from && head < r.to).map((r) => r.heading);
              if (open.length) folded = folded.filter((p) => !open.includes(p));
            }
            if (folded === prev.folded && !tr.docChanged) return prev;
            return { folded, deco: build(state, folded) };
          },
        },
        props: {
          decorations: (state) => foldKey.getState(state)?.deco,
          handleDOMEvents: {
            mousedown: (view, e) => {
              const b = (e.target as HTMLElement).closest?.('.fold-toggle') as HTMLElement | null;
              if (!b) return false;
              e.preventDefault();
              view.dispatch(view.state.tr.setMeta(foldKey, Number(b.dataset.pos)));
              return true;
            },
          },
        },
      }),
    ];
  },
});
