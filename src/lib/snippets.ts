// Text expander: type a trigger (like ;date) and press Space or Tab to replace it.
// The text can use replacement tags: built-ins like {date} and {cursor}, and the
// user's own ({name}). Off unless "Text expander" is on in Settings.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { CURSOR, fillTags } from './placeholders';
import { store } from './state';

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
  const build = (part: string): PMNode[] =>
    part.split('\n').flatMap((line, i) => [...(i ? [schema.nodes.hardBreak.create()] : []), ...(line ? [schema.text(line)] : [])]);
  const filled = fillTags(text);
  const at = filled.indexOf(CURSOR);
  const before = build(at < 0 ? filled : filled.slice(0, at));
  const after = at < 0 ? [] : build(filled.slice(at + 1));
  if (tail) after.push(schema.text(tail));
  const tr = view.state.tr.replaceWith(from, to, [...before, ...after]);
  // {cursor} puts the caret there instead of after the text.
  if (at >= 0) tr.setSelection(TextSelection.create(tr.doc, from + before.reduce((n, x) => n + x.nodeSize, 0)));
  view.dispatch(tr.scrollIntoView());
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
