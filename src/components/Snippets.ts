// Edit the text-expander snippets: a trigger (like ;sig) and what it becomes.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import { sanitizeSnippets } from '../lib/settings';
import { store, type Snippet } from '../lib/state';
import { closeButton, modal } from './Dialog';

export function openSnippets(app: WriteApp) {
  modal(
    (close) => {
      const rows = h('div', { class: 'sn-rows' });
      const addRow = (s: Snippet = { trigger: '', text: '' }, focus = false) => {
        const trigger = h('input', { class: 'field mono', type: 'text', value: s.trigger, placeholder: ';sig', 'aria-label': 'Trigger', spellcheck: 'false', maxlength: '24' });
        const text = h('textarea', { class: 'field', rows: '2', 'aria-label': 'Expands to', placeholder: 'Text to insert', spellcheck: 'false' });
        text.value = s.text;
        const row = h(
          'div',
          { class: 'sn-row' },
          trigger,
          text,
          h('button', { type: 'button', class: 'ib', 'aria-label': 'Delete snippet', title: 'Delete', html: svg('trash'), onclick: () => row.remove() }),
        );
        rows.append(row);
        if (focus) trigger.focus();
      };
      for (const s of store.get().snippets) addRow(s);
      if (!store.get().snippets.length) addRow({ trigger: '', text: '' });

      const on = h('input', { type: 'checkbox', checked: store.get().snippetsOn, id: 'sn-on' });
      on.addEventListener('change', () => app.setExtra('snippetsOn', on.checked));

      const save = () => {
        const list = [...rows.querySelectorAll<HTMLElement>('.sn-row')].map((r) => ({
          trigger: r.querySelector<HTMLInputElement>('input')!.value,
          text: r.querySelector<HTMLTextAreaElement>('textarea')!.value,
        }));
        app.setSnippets(sanitizeSnippets(list));
        close();
      };

      return h(
        'div',
        { class: 'dialog snippets' },
        h('h2', {}, 'Snippets'),
        closeButton(close),
        h('p', {}, 'Type a trigger, then press Space or Tab, and it turns into the text. Use {date}, {time} or {datetime} for the current date and time.'),
        h('label', { class: 'toggle', for: 'sn-on' }, h('span', {}, 'Text expander', h('small', {}, 'Expand snippets as you type.')), on),
        h('div', { class: 'sn-head', 'aria-hidden': 'true' }, h('span', {}, 'Trigger'), h('span', {}, 'Expands to')),
        rows,
        h(
          'div',
          { class: 'actions' },
          h('button', { type: 'button', class: 'btn secondary sn-add', onclick: () => addRow(undefined, true) }, 'Add snippet'),
          h('span', { class: 'flex' }),
          h('button', { type: 'button', class: 'btn secondary', onclick: close }, 'Cancel'),
          h('button', { type: 'button', class: 'btn cta', onclick: save }, 'Save'),
        ),
      );
    },
    { label: 'Snippets', cls: 'snippets-dialog', onClose: () => app.editor.commands.focus() },
  );
}
