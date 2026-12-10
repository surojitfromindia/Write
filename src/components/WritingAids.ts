// Optional writing aids: typewriter scrolling and the underscore cursor.
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import type { WriteApp } from '../app';
import { store } from '../lib/state';

/** Where the caret line rests, as a fraction of the window height. */
const REST = 0.42;

export function WritingAids(app: WriteApp) {
  const root = app.root;
  let pointerDown = false;

  // A mouse press means "I'm pointing", so don't scroll the page out from under it.
  window.addEventListener('mousedown', () => (pointerDown = true), true);
  window.addEventListener('mouseup', () => (pointerDown = false), true);

  /** Keeps the caret line near the middle of the focused pane. */
  function onTransaction(ed: Editor, tr: Transaction) {
    if (!store.get().typewriter || pointerDown) return;
    if (!tr.docChanged && !tr.selectionSet) return;
    if (!ed.isFocused || !ed.state.selection.empty) return;
    const area = app.docArea;
    const box = area.getBoundingClientRect();
    let caret: { top: number };
    try {
      caret = ed.view.coordsAtPos(ed.state.selection.head);
    } catch {
      return;
    }
    const delta = caret.top - (box.top + box.height * REST);
    if (Math.abs(delta) > 2) area.scrollTop += delta;
  }

  // ── Underscore cursor ──
  // WebKit has no caret-shape, so the native caret is hidden (CSS) and a bar is drawn under the character.
  const bar = document.createElement('div');
  bar.className = 'caret-bar';
  bar.hidden = true;
  root.append(bar);

  function updateCaret() {
    const ed = app.editor;
    const sel = ed.state.selection;
    if (store.get().caret !== 'underscore' || !ed.isFocused || !sel.empty) {
      bar.hidden = true;
      return;
    }
    let c: { left: number; top: number; bottom: number };
    let width = 0;
    try {
      c = ed.view.coordsAtPos(sel.head);
      if (sel.head < ed.state.doc.content.size) {
        const n = ed.view.coordsAtPos(sel.head + 1);
        // Only the next character on the same line gives a width.
        if (Math.abs(n.bottom - c.bottom) < 4 && n.left > c.left) width = n.left - c.left;
      }
    } catch {
      bar.hidden = true;
      return;
    }
    if (!width) width = (c.bottom - c.top) * 0.5; // end of line: about one letter
    width = Math.min(40, Math.max(4, width));
    const box = app.docArea.getBoundingClientRect();
    if (c.bottom < box.top || c.top > box.bottom) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.style.left = c.left + 'px';
    bar.style.top = c.bottom - 2 + 'px';
    bar.style.width = width + 'px';
    // Restart the blink so the bar is solid while you type or move.
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
  }
  app.onScroll(updateCaret);
  window.addEventListener('resize', updateCaret);
  store.on((_s, c) => {
    if (c.has('caret') || c.has('zoom') || c.has('focus') || c.has('pageWidth')) requestAnimationFrame(updateCaret);
  });

  return { onTransaction, updateCaret };
}
