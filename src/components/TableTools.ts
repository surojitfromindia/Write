// While the caret is in a table: a small "Table" button on the table's top-right
// corner that opens the row/column actions.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import { openMenu, type MenuItem } from './Menu';

export function TableTools(app: WriteApp) {
  const ed = () => app.editor;
  const btn: HTMLButtonElement = h(
    'button',
    {
      class: 'pop table-tools',
      type: 'button',
      hidden: true,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': 'Table actions',
      title: 'Table actions',
      onclick: () => open(),
    },
    h('span', { html: svg('table'), style: 'display:flex' }),
    h('span', {}, 'Table'),
    h('span', { html: svg('chevronDown'), style: 'display:flex' }),
  );
  btn.addEventListener('mousedown', (e) => e.preventDefault());

  const run = (fn: (c: ReturnType<ReturnType<typeof ed>['chain']>) => unknown) => () => {
    fn(ed().chain().focus());
  };

  function open() {
    const c = ed().can();
    const items: MenuItem[] = [
      { label: 'Add row above', icon: 'plus', disabled: !c.addRowBefore(), run: run((x) => x.addRowBefore().run()) },
      { label: 'Add row below', icon: 'plus', disabled: !c.addRowAfter(), run: run((x) => x.addRowAfter().run()) },
      { label: 'Delete row', icon: 'minus', disabled: !c.deleteRow(), run: run((x) => x.deleteRow().run()) },
      { sep: true },
      { label: 'Add column left', icon: 'plus', disabled: !c.addColumnBefore(), run: run((x) => x.addColumnBefore().run()) },
      { label: 'Add column right', icon: 'plus', disabled: !c.addColumnAfter(), run: run((x) => x.addColumnAfter().run()) },
      { label: 'Delete column', icon: 'minus', disabled: !c.deleteColumn(), run: run((x) => x.deleteColumn().run()) },
      { sep: true },
      { label: 'Header row', icon: 'heading', selected: headerOn(), run: run((x) => x.toggleHeaderRow().run()) },
      { label: 'Delete table', icon: 'trash', run: run((x) => x.deleteTable().run()) },
    ];
    openMenu(btn, items, { label: 'Table actions', align: 'end', minWidth: 220 });
  }

  function headerOn() {
    const t = tableDom();
    return !!t?.querySelector('tr:first-child > th');
  }

  function tableDom(): HTMLTableElement | null {
    const { view, state } = ed();
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'table') {
        const dom = view.nodeDOM($from.before(d)) as HTMLElement | null;
        return (dom?.querySelector('table') ?? (dom?.tagName === 'TABLE' ? dom : null)) as HTMLTableElement | null;
      }
    }
    return null;
  }

  const update = () => {
    const t = ed().isFocused || btn.getAttribute('aria-expanded') === 'true' ? tableDom() : null;
    if (!t) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    const r = t.getBoundingClientRect();
    const area = app.docArea.getBoundingClientRect();
    const top = r.top - btn.offsetHeight - 4;
    btn.style.left = Math.round(r.right - btn.offsetWidth) + 'px';
    btn.style.top = Math.round(top) + 'px';
    btn.style.visibility = top > area.top && top < area.bottom ? 'visible' : 'hidden';
  };

  app.onScroll(() => requestAnimationFrame(update));
  window.addEventListener('resize', () => requestAnimationFrame(update));
  return { el: btn, update };
}
