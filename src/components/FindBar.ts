// Ctrl+F find / Ctrl+H replace, docked at the top right of the document area.
import type { WriteApp } from '../app';
import { h, setPressed, toast } from '../lib/dom';
import { findFromCursor, findInfo, replaceAll, replaceCurrent, setFind, stepFind } from '../lib/extensions';
import { svg } from '../lib/icons';

export function FindBar(app: WriteApp) {
  const view = () => app.editor.view;
  const query = h('input', { class: 'bare', type: 'text', placeholder: 'Find', 'aria-label': 'Find', spellcheck: 'false' });
  const repl = h('input', { class: 'field', type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', spellcheck: 'false' });
  const count = h('span', { class: 'count', 'aria-live': 'polite' }, '');
  const caseBtn = h('button', {
    class: 'ib case',
    type: 'button',
    'aria-label': 'Match case',
    title: 'Match case',
    'aria-pressed': 'false',
    html: svg('caseSensitive'),
  });
  const iconBtn = (icon: Parameters<typeof svg>[0], label: string, run: () => void) =>
    h('button', { class: 'ib', type: 'button', 'aria-label': label, title: label, html: svg(icon), onclick: run });

  const el = h(
    'div',
    { class: 'pop findbar', role: 'search', 'aria-label': 'Find and replace', hidden: true },
    // Find field: the match count and "Match case" sit inside it, on the right.
    h('div', { class: 'field find-field' }, query, count, caseBtn),
    h(
      'div',
      { class: 'acts' },
      iconBtn('chevronUp', 'Previous match (Shift+Enter)', () => stepFind(view(), -1)),
      iconBtn('chevronDown', 'Next match (Enter)', () => stepFind(view(), 1)),
      iconBtn('x', 'Close (Esc)', () => close()),
    ),
    repl,
    h(
      'div',
      { class: 'acts' },
      h('button', { type: 'button', class: 'btn secondary', onclick: () => (replaceCurrent(view(), repl.value), render()) }, 'Replace'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn secondary',
          onclick: () => {
            const n = replaceAll(view(), repl.value);
            render();
            if (n) toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}`);
          },
        },
        'Replace all',
      ),
    ),
  );

  const render = () => {
    const { count: n, index } = findInfo(view());
    count.textContent = query.value ? (n ? `${index + 1} of ${n}` : 'No results') : '';
  };

  let cs = false;
  caseBtn.addEventListener('click', () => {
    cs = !cs;
    setPressed(caseBtn, cs);
    setFind(view(), { caseSensitive: cs });
    render();
  });
  query.addEventListener('input', () => {
    setFind(view(), { query: query.value, index: 0 });
    findFromCursor(view());
    render();
  });
  query.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepFind(view(), e.shiftKey ? -1 : 1);
      render();
    }
  });
  repl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      replaceCurrent(view(), repl.value);
      render();
    }
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  function open(replace: boolean) {
    el.hidden = false;
    const { from, to, empty } = app.editor.state.selection;
    if (!empty) {
      const text = app.editor.state.doc.textBetween(from, to, ' ');
      if (text && !text.includes('\n') && text.length < 200) {
        query.value = text;
        setFind(view(), { query: text });
      }
    } else if (query.value) {
      setFind(view(), { query: query.value });
    }
    render();
    const target = replace ? repl : query;
    target.focus();
    target.select();
  }

  /** Opens Find already filled in (used when jumping to a hit from "Find in folder"). */
  function openWith(q: string, matchCase: boolean) {
    cs = matchCase;
    setPressed(caseBtn, cs);
    setFind(view(), { caseSensitive: cs });
    query.value = q;
    app.editor.commands.setTextSelection(1);
    open(false);
    findFromCursor(view());
    render();
  }

  function close() {
    if (el.hidden) return;
    el.hidden = true;
    setFind(view(), { query: '' });
    const { match } = findInfo(view());
    if (match) app.editor.commands.setTextSelection(match);
    app.editor.commands.focus();
  }

  return { el, open, openWith, close, isOpen: () => !el.hidden, update: () => !el.hidden && render() };
}
