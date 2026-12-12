// Edit the text expander: snippets (a trigger like ;sig and what it becomes) and
// custom tags (a name like {name} and the value it fills in snippets and templates).
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import { BUILTIN_TAGS, RESERVED_TAGS, TAG_NAME } from '../lib/placeholders';
import { sanitizeSnippets, sanitizeTags } from '../lib/settings';
import { store, type CustomTag, type Snippet } from '../lib/state';
import { closeButton, modal } from './Dialog';

export type SnippetsView = 'snippets' | 'tags';

export function openSnippets(app: WriteApp, view: SnippetsView = 'snippets') {
  modal(
    (close) => {
      const del = (row: HTMLElement, label: string) =>
        h('button', { type: 'button', class: 'ib', 'aria-label': label, title: 'Delete', html: svg('trash'), onclick: () => (row.remove(), validate(), renderChips()) });

      // ── Snippets ──
      const rows = h('div', { class: 'sn-rows' });
      // The snippet text box a chip writes into: the last one focused, else the first.
      let target: HTMLTextAreaElement | null = null;
      const addRow = (s: Snippet = { trigger: '', text: '' }, focus = false) => {
        const trigger = h('input', { class: 'field mono', type: 'text', value: s.trigger, placeholder: ';sig', 'aria-label': 'Trigger', spellcheck: 'false', maxlength: '24' });
        const text = h('textarea', { class: 'field', rows: '2', 'aria-label': 'Expands to', placeholder: 'Text to insert', spellcheck: 'false' });
        text.value = s.text;
        text.addEventListener('focus', () => (target = text));
        const row = h('div', { class: 'sn-row' }, trigger, text);
        row.append(del(row, 'Delete snippet'));
        rows.append(row);
        if (focus) trigger.focus();
      };
      for (const s of store.get().snippets) addRow(s);
      if (!store.get().snippets.length) addRow();

      // ── Custom tags ──
      const tagRows = h('div', { class: 'sn-rows' });
      const tagError = h('p', { class: 'sn-error', role: 'alert', hidden: true });
      const checkName = (input: HTMLInputElement) => {
        const name = input.value.trim().replace(/^\{+|\}+$/g, '');
        const key = name.toLowerCase();
        const dupes = [...tagRows.querySelectorAll<HTMLInputElement>('input')].filter((x) => x.value.trim().replace(/^\{+|\}+$/g, '').toLowerCase() === key);
        const msg = !name
          ? ''
          : !TAG_NAME.test(name)
            ? 'Use letters, digits, _ or - (no spaces).'
            : RESERVED_TAGS.has(key)
              ? `{${name}} is built in. Pick another name.`
              : dupes.length > 1
                ? `{${name}} is used twice.`
                : '';
        input.setAttribute('aria-invalid', String(!!msg));
        return msg;
      };
      const validate = () => {
        const msgs = [...tagRows.querySelectorAll<HTMLInputElement>('input')].map(checkName).filter(Boolean);
        tagError.textContent = msgs[0] ?? '';
        tagError.hidden = !msgs.length;
      };
      const addTag = (t: CustomTag = { name: '', value: '' }, focus = false) => {
        const name = h('input', { class: 'field mono', type: 'text', value: t.name, placeholder: 'name', 'aria-label': 'Tag name', spellcheck: 'false', maxlength: '34' });
        const value = h('textarea', { class: 'field', rows: '1', 'aria-label': 'Replaced with', placeholder: 'What {name} becomes', spellcheck: 'false' });
        value.value = t.value;
        name.addEventListener('input', () => (validate(), renderChips()));
        const row = h('div', { class: 'sn-row' }, h('div', { class: 'sn-tagname' }, h('span', { 'aria-hidden': 'true' }, '{'), name, h('span', { 'aria-hidden': 'true' }, '}')), value);
        row.append(del(row, 'Delete tag'));
        tagRows.append(row);
        if (focus) name.focus();
      };
      for (const t of store.get().customTags) addTag(t);
      if (!store.get().customTags.length) addTag();

      const readTags = () =>
        [...tagRows.querySelectorAll<HTMLElement>('.sn-row')].map((r) => ({
          name: r.querySelector<HTMLInputElement>('input')!.value,
          value: r.querySelector<HTMLTextAreaElement>('textarea')!.value,
        }));

      // Chips for every tag; clicking one types it into the snippet being edited.
      const chips = h('div', { class: 'sn-chips', role: 'group', 'aria-label': 'Insert a tag' });
      const chip = (name: string, hint: string, custom: boolean) =>
        h(
          'button',
          {
            type: 'button',
            class: 'sn-chip' + (custom ? ' custom' : ''),
            title: hint,
            // Keep focus (and the caret) in the snippet text box.
            onmousedown: (e: Event) => e.preventDefault(),
            onclick: () => {
              const box = target && target.isConnected ? target : rows.querySelector('textarea');
              if (!box) return;
              const tag = `{${name}}`;
              box.focus();
              box.setRangeText(tag, box.selectionStart, box.selectionEnd, 'end');
              target = box;
            },
          },
          `{${name}}`,
        );
      const renderChips = () => {
        const custom = sanitizeTags(readTags());
        chips.replaceChildren(...BUILTIN_TAGS.map((t) => chip(t.name, t.hint, false)), ...custom.map((t) => chip(t.name, t.value.slice(0, 80) || 'Empty', true)));
      };
      renderChips();

      // ── Switch between the two lists ──
      const panes = {
        snippets: h(
          'div',
          { class: 'sn-pane', id: 'sn-pane-snippets' },
          h('p', {}, 'Type a trigger, then press Space or Tab, and it turns into the text. Click a tag to add it where you are typing.'),
          chips,
          h('div', { class: 'sn-head', 'aria-hidden': 'true' }, h('span', {}, 'Trigger'), h('span', {}, 'Expands to')),
          rows,
          h('div', {}, h('button', { type: 'button', class: 'btn secondary sn-add', onclick: () => addRow(undefined, true) }, 'Add snippet')),
        ),
        tags: h(
          'div',
          { class: 'sn-pane', id: 'sn-pane-tags' },
          h(
            'p',
            {},
            'Your own replacement tags. Write {name} in a snippet, or {{name}} in a template, and it becomes the value. Values can use built-in tags like {date}.',
          ),
          h('div', { class: 'sn-head', 'aria-hidden': 'true' }, h('span', {}, 'Tag'), h('span', {}, 'Replaced with')),
          tagRows,
          tagError,
          h('div', {}, h('button', { type: 'button', class: 'btn secondary sn-add', onclick: () => addTag(undefined, true) }, 'Add tag')),
        ),
      };
      const radios = {} as Record<SnippetsView, HTMLInputElement>;
      const show = (v: SnippetsView) => {
        if (radios[v]) radios[v].checked = true;
        panes.snippets.hidden = v !== 'snippets';
        panes.tags.hidden = v !== 'tags';
        if (v === 'snippets') renderChips();
      };
      const opt = (v: SnippetsView, label: string) => {
        const input = (radios[v] = h('input', { type: 'radio', name: 'sn-view', value: v, checked: v === view }));
        input.addEventListener('change', () => show(v));
        return h('label', {}, input, h('span', { class: 'seg-opt' }, h('span', { class: 'seg-label' }, label)));
      };
      const on = h('input', { type: 'checkbox', checked: store.get().snippetsOn, id: 'sn-on' });
      on.addEventListener('change', () => app.setExtra('snippetsOn', on.checked));

      const save = () => {
        validate();
        if (!tagError.hidden) {
          show('tags');
          tagRows.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
          return;
        }
        const list = [...rows.querySelectorAll<HTMLElement>('.sn-row')].map((r) => ({
          trigger: r.querySelector<HTMLInputElement>('input')!.value,
          text: r.querySelector<HTMLTextAreaElement>('textarea')!.value,
        }));
        app.setSnippets(sanitizeSnippets(list), sanitizeTags(readTags()));
        close();
      };

      const viewSwitch = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Show' }, opt('snippets', 'Snippets'), opt('tags', 'Custom tags'));
      show(view);

      return h(
        'div',
        { class: 'dialog snippets' },
        h('h2', {}, 'Snippets'),
        closeButton(close),
        h('label', { class: 'toggle', for: 'sn-on' }, h('span', {}, 'Text expander', h('small', {}, 'Expand snippets as you type.')), on),
        viewSwitch,
        panes.snippets,
        panes.tags,
        h(
          'div',
          { class: 'actions' },
          h('span', { class: 'flex' }),
          h('button', { type: 'button', class: 'btn secondary', onclick: close }, 'Cancel'),
          h('button', { type: 'button', class: 'btn cta', onclick: save }, 'Save'),
        ),
      );
    },
    { label: 'Snippets', cls: 'snippets-dialog', onClose: () => app.editor.commands.focus() },
  );
}
