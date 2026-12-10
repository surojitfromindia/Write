// The template picker: start a document from meeting notes, a journal page, a blog post…
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import { fillTemplate, TEMPLATES } from '../lib/templates';
import { closeButton, modal } from './Dialog';

export function openTemplates(app: WriteApp) {
  let chosen: (typeof TEMPLATES)[number] | null = null;
  modal(
    (close) => {
      const list = h('div', { class: 'tpl-list', role: 'listbox', 'aria-label': 'Templates' });
      let index = 0;
      const buttons = TEMPLATES.map((t, i) => {
        const b = h(
          'button',
          {
            type: 'button',
            class: 'tpl',
            role: 'option',
            'aria-selected': String(i === 0),
            autofocus: i === 0,
            onclick: () => {
              chosen = t;
              close();
            },
            onfocus: () => (index = i),
          },
          h('span', { class: 'tpl-icon', html: svg('template') }),
          h('span', { class: 'tpl-text' }, h('strong', {}, t.name), h('small', {}, t.blurb)),
        );
        return b;
      });
      list.append(...buttons);
      list.addEventListener('keydown', (e) => {
        const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        index = (index + dir + buttons.length) % buttons.length;
        buttons.forEach((b, i) => b.setAttribute('aria-selected', String(i === index)));
        buttons[index].focus();
      });
      return h(
        'div',
        { class: 'dialog templates' },
        h('h2', {}, 'Start from a template'),
        closeButton(close),
        h('p', {}, 'Opens in a new tab, or in this one if it is empty.'),
        list,
      );
    },
    {
      label: 'Templates',
      onClose: () => {
        if (chosen) void app.useTemplate(fillTemplate(chosen));
        else app.editor.commands.focus();
      },
    },
  );
}
