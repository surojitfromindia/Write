// Text expander: type a trigger (like ;date) and press Space or Tab to replace it.
// Off unless "Text expander" is on in Settings.
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { nowTime, today } from './insertables';
import { store } from './state';

/** Fills in {date}, {time} and {datetime}. */
export function expand(text: string): string {
  return text.replace(/\{(date|time|datetime)\}/g, (_m, k: string) => (k === 'date' ? today() : k === 'time' ? nowTime() : `${today()} ${nowTime()}`));
}

/** The snippet whose trigger ends right before `pos`, if the trigger starts a word. */
function snippetBefore(view: EditorView, pos: number) {
  const s = store.get();
  if (!s.snippetsOn || !s.snippets.length) return null;
  const $pos = view.state.doc.resolve(pos);
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return null;
  const before = $pos.parent.textBetween(0, $pos.parentOffset, undefined, '￼');
  const word = /\S+$/.exec(before)?.[0];
  if (!word) return null;
  const hit = s.snippets.find((x) => x.trigger === word);
  return hit ? { hit, from: pos - word.length } : null;
}

function insert(view: EditorView, from: number, to: number, text: string, tail: string) {
  const { schema } = view.state;
  const lines = expand(text).split('\n');
  const nodes = lines.flatMap((line, i) => [...(i ? [schema.nodes.hardBreak.create()] : []), ...(line ? [schema.text(line)] : [])]);
  if (tail) nodes.push(schema.text(tail));
  view.dispatch(view.state.tr.replaceWith(from, to, nodes).scrollIntoView());
}

export const Snippets = Extension.create({
  name: 'snippets',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, to, typed) {
            if (typed !== ' ' || from !== to) return false;
            const m = snippetBefore(view, from);
            if (!m) return false;
            insert(view, m.from, to, m.hit.text, ' ');
            return true;
          },
          handleKeyDown(view, e) {
            if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
            const sel = view.state.selection;
            if (!sel.empty) return false;
            const m = snippetBefore(view, sel.from);
            if (!m) return false;
            insert(view, m.from, sel.from, m.hit.text, '');
            e.preventDefault();
            return true;
          },
        },
      }),
    ];
  },
});
