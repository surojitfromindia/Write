// Highlights words that repeat close together ("the the", or the same word twice in a few lines).
// Off unless "Highlight repeated words" is on in Settings.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { store } from './state';

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
/** Same word within this many words counts as a repeat. */
const WINDOW = 24;
const MIN_LEN = 5;
const COMMON = new Set(
  'about above after again against because before being below between could doing during further having itself might other ought should their theirs themselves there these those through under until where which while would your yours yourself'.split(' '),
);

interface Hit {
  from: number;
  to: number;
  /** Immediately repeated ("the the"): stronger style. */
  dup: boolean;
}

const cache = new WeakMap<PMNode, Hit[]>();

/** Repeats inside one text block, as offsets from the block's content start. */
function scan(block: PMNode): Hit[] {
  const cached = cache.get(block);
  if (cached) return cached;
  let text = '';
  const map: number[] = [];
  block.forEach((child, offset) => {
    const t = child.isText ? child.text! : '￼';
    for (let k = 0; k < t.length; k++) map.push(offset + k);
    text += t;
  });
  const hits: Hit[] = [];
  const recent: { word: string; index: number }[] = [];
  let n = 0;
  let prev = '';
  for (const m of text.matchAll(WORD)) {
    const raw = m[0];
    const word = raw.toLowerCase().replace(/^['’-]+|['’-]+$/g, '');
    const from = map[m.index!];
    const to = map[m.index! + raw.length - 1] + 1;
    const dup = word === prev && word.length > 1;
    const near = !dup && word.length >= MIN_LEN && !COMMON.has(word) && recent.some((r) => r.word === word && n - r.index <= WINDOW);
    if (dup || near) hits.push({ from, to, dup });
    recent.push({ word, index: n });
    if (recent.length > WINDOW + 1) recent.shift();
    prev = word;
    n++;
  }
  cache.set(block, hits);
  return hits;
}

function build(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    for (const h of scan(node)) decos.push(Decoration.inline(pos + 1 + h.from, pos + 1 + h.to, { class: h.dup ? 'repeat-hit dup' : 'repeat-hit', title: h.dup ? 'Repeated word' : 'Repeated nearby' }));
    return false;
  });
  return DecorationSet.create(doc, decos);
}

interface RepeatState {
  on: boolean;
  set: DecorationSet;
}

export const repeatedKey = new PluginKey<RepeatState>('repeatedWords');

export const RepeatedWords = Extension.create({
  name: 'repeatedWords',
  addProseMirrorPlugins() {
    return [
      new Plugin<RepeatState>({
        key: repeatedKey,
        state: {
          init: (_c, state) => (store.get().repeatedWords ? { on: true, set: build(state.doc) } : { on: false, set: DecorationSet.empty }),
          apply(tr, prev, _old, state) {
            const on = store.get().repeatedWords;
            if (!on) return prev.on ? { on: false, set: DecorationSet.empty } : prev;
            if (!prev.on || tr.docChanged) return { on: true, set: build(state.doc) };
            return prev;
          },
        },
        props: {
          decorations: (state) => repeatedKey.getState(state)?.set,
        },
        view: (view) => {
          // Turning the setting on or off redraws at once.
          const off = store.on((_s, c) => {
            if (c.has('repeatedWords')) view.dispatch(view.state.tr.setMeta(repeatedKey, true));
          });
          return { destroy: off };
        },
      }),
    ];
  },
});
