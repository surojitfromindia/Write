// Settings: two tabs. General = appearance, writing and saving; Extras = opt-in features.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg, type IconName } from '../lib/icons';
import { store, type Accent, type CaretStyle, type DocFont, type PageWidth, type Theme } from '../lib/state';
import { closeButton, modal } from './Dialog';
import { openSnippets } from './Snippets';

// Swatch colours come from CSS (--sw-*), so each dot shows the accent as the current look draws it.
const ACCENTS: { id: Accent; label: string }[] = [
  { id: 'ink', label: 'Mono' },
  { id: 'main', label: 'Blue' },
  { id: 'rose', label: 'Coral' },
  { id: 'teal', label: 'Sage' },
  { id: 'orchid', label: 'Violet' },
];

// Mini previews of each look: desk, sheet and text colours, mirrored from tokens.css.
const THEMES: { id: Theme; label: string; icon: IconName }[] = [
  { id: 'system', label: 'System', icon: 'monitor' },
  { id: 'light', label: 'Cloud', icon: 'sun' },
  { id: 'paper', label: 'Sand', icon: 'bookOpen' },
  { id: 'dark', label: 'Graphite', icon: 'moon' },
  { id: 'ink', label: 'Midnight', icon: 'pen' },
];

let uid = 0;

function segmented<T extends string>(
  legend: string,
  options: { id: T; label: string; icon?: IconName; style?: string }[],
  value: T,
  onChange: (v: T) => void,
) {
  const name = `seg-${++uid}`;
  return h(
    'fieldset',
    {},
    h('legend', {}, legend),
    h(
      'div',
      { class: 'seg' },
      options.map((o) => {
        const input = h('input', { type: 'radio', name, value: o.id, checked: o.id === value });
        input.addEventListener('change', () => input.checked && onChange(o.id));
        return h(
          'label',
          {},
          input,
          h('span', { class: 'seg-opt', style: o.style }, o.icon ? h('span', { class: 'seg-icon', html: svg(o.icon) }) : null, h('span', { class: 'seg-label' }, o.label)),
        );
      }),
    ),
  );
}

function themePicker(value: Theme, onChange: (t: Theme) => void) {
  const name = `theme-${++uid}`;
  return h(
    'fieldset',
    {},
    h('legend', {}, 'Theme'),
    h(
      'div',
      { class: 'themes' },
      THEMES.map((t) => {
        const input = h('input', { type: 'radio', name, value: t.id, checked: t.id === value });
        input.addEventListener('change', () => input.checked && onChange(t.id));
        return h(
          'label',
          { class: 'theme-opt' },
          input,
          h(
            'span',
            { class: `theme-thumb tt-${t.id}`, 'aria-hidden': 'true' },
            h('span', { class: 'tt-sheet' }, h('span', { class: 'tt-line' }), h('span', { class: 'tt-line short' })),
          ),
          h('span', { class: 'theme-name' }, h('span', { class: 'seg-icon', html: svg(t.icon) }), t.label),
        );
      }),
    ),
  );
}

/** Accessible tabs: arrow keys move between them, only the active one is in the tab order. */
function tabs(items: { id: string; label: string; panel: HTMLElement }[]) {
  const base = `stab-${++uid}`;
  const buttons: HTMLButtonElement[] = [];
  const select = (i: number, focus = false) => {
    items.forEach((it, j) => {
      const on = i === j;
      buttons[j].setAttribute('aria-selected', on ? 'true' : 'false');
      buttons[j].tabIndex = on ? 0 : -1;
      it.panel.hidden = !on;
    });
    if (focus) buttons[i].focus();
  };
  items.forEach((it, i) => {
    const b = h('button', { type: 'button', role: 'tab', id: `${base}-${it.id}`, 'aria-controls': `${base}-${it.id}-panel` }, it.label);
    b.addEventListener('click', () => select(i));
    b.addEventListener('keydown', (e) => {
      const n = items.length;
      const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (next < 0) return;
      e.preventDefault();
      select(next, true);
    });
    buttons.push(b);
    it.panel.id = `${base}-${it.id}-panel`;
    it.panel.setAttribute('role', 'tabpanel');
    it.panel.setAttribute('aria-labelledby', b.id);
    it.panel.classList.add('settings-panel');
  });
  select(0);
  return {
    bar: h('div', { class: 'settings-tabs', role: 'tablist', 'aria-label': 'Settings sections' }, buttons),
    panels: h('div', { class: 'settings-panels' }, items.map((it) => it.panel)),
  };
}

export function openSettings(app: WriteApp) {
  const s = store.get();
  modal(
    (close) => {
      const name = `accent-${++uid}`;
      const toggle = (checked: boolean, fn: (v: boolean) => void) => {
        const el = h('input', { type: 'checkbox', checked, id: `opt-${++uid}` });
        el.addEventListener('change', () => fn(el.checked));
        return el;
      };
      const autosave = toggle(s.autosave, (v) => app.setAutosave(v));
      const spell = toggle(s.spellcheck, (v) => app.setSpellcheck(v));
      const typewriter = toggle(s.typewriter, (v) => app.setTypewriter(v));
      const dim = toggle(s.dimOthers, (v) => app.setDimOthers(v));
      const slash = toggle(s.slashMenu, (v) => app.setExtra('slashMenu', v));
      const live = toggle(s.liveBlocks, (v) => app.setExtra('liveBlocks', v));
      const repeats = toggle(s.repeatedWords, (v) => app.setExtra('repeatedWords', v));
      const reading = toggle(s.readability, (v) => app.setExtra('readability', v));
      const expander = toggle(s.snippetsOn, (v) => app.setExtra('snippetsOn', v));
      const pomo = toggle(s.pomodoro, (v) => app.setExtra('pomodoro', v));
      const minutes = (key: 'pomoWork' | 'pomoShort' | 'pomoLong', label: string) => {
        const input = h('input', { type: 'number', class: 'field', min: '1', max: '180', step: '1', inputmode: 'numeric', value: String(s[key]), 'aria-label': `${label} length in minutes` });
        input.addEventListener('change', () => {
          app.setPomoLength(key, Number(input.value));
          input.value = String(store.get()[key]);
        });
        return h('label', { class: 'pomo-len' }, input, h('span', {}, label));
      };
      const row = (input: HTMLInputElement, title: string, hint: string, extra?: HTMLElement) =>
        h('label', { class: 'toggle', for: input.id }, h('span', {}, title, h('small', {}, hint), extra), input);
      const goal = h('input', {
        type: 'number',
        class: 'field goal-field',
        min: '0',
        step: '50',
        inputmode: 'numeric',
        placeholder: 'None',
        value: s.wordGoal ? String(s.wordGoal) : '',
        id: `goal-${uid}`,
      });
      goal.addEventListener('change', () => app.setWordGoal(Number(goal.value)));

      const general = h(
        'div',
        { class: 'settings-cols' },
        h(
          'section',
          { class: 'settings-col', 'aria-label': 'Appearance' },
          h('h3', {}, 'Appearance'),
          themePicker(s.theme, (t) => app.setTheme(t)),
          h(
            'fieldset',
            {},
            h('legend', {}, 'Accent'),
            h(
              'div',
              { class: 'swatches' },
              ACCENTS.map((a) => {
                const input = h('input', { type: 'radio', name, value: a.id, checked: a.id === s.accent });
                input.addEventListener('change', () => input.checked && app.setAccent(a.id));
                return h('label', {}, input, h('span', { class: 'dot', style: `background:var(--sw-${a.id})`, 'aria-hidden': 'true' }), a.label);
              }),
            ),
          ),
          segmented<DocFont>(
            'Document font',
            [
              { id: 'auto', label: 'Auto' },
              { id: 'sans', label: 'Sans', style: 'font-family:var(--ui-font)' },
              { id: 'serif', label: 'Serif', style: 'font-family:var(--serif-font)' },
            ],
            s.font,
            (f) => app.setFont(f),
          ),
          segmented<CaretStyle>(
            'Cursor',
            [
              { id: 'line', label: 'Line' },
              { id: 'underscore', label: 'Underscore' },
            ],
            s.caret,
            (c) => app.setCaret(c),
          ),
          segmented<PageWidth>(
            'Page width',
            [
              { id: 'page', label: 'Page', icon: 'fileText' },
              { id: 'full', label: 'Full width', icon: 'widthFull' },
            ],
            s.pageWidth,
            (w) => app.setPageWidth(w),
          ),
        ),
        h(
          'section',
          { class: 'settings-col', 'aria-label': 'Writing and saving' },
          h('h3', {}, 'Writing & saving'),
          h(
            'fieldset',
            {},
            h('legend', {}, 'Writing'),
            row(spell, 'Check spelling', 'Underlines misspelled words as you type.'),
            row(typewriter, 'Typewriter mode', 'Keeps the line you are writing near the middle of the window.'),
            row(dim, 'Dim other paragraphs', 'In focus mode, fades everything except the paragraph you are in.'),
            h(
              'label',
              { class: 'toggle', for: goal.id },
              h('span', {}, 'Word goal', h('small', {}, 'Shows progress in the status bar. Leave empty for none.')),
              goal,
            ),
          ),
          h('fieldset', {}, h('legend', {}, 'Saving'), row(autosave, 'Autosave', 'Saves to the open file 1.5 seconds after you stop typing.')),
        ),
      );

      const extras = h(
        'section',
        { class: 'settings-extras', 'aria-label': 'Extras' },
        h('p', { class: 'settings-note' }, 'Optional features, all off by default.'),
        h(
          'div',
          { class: 'extras-list' },
          row(slash, 'Slash menu', 'Type / at the start of a line to insert headings, tables, callouts and more.'),
          row(live, 'Live math and diagrams', 'Draws $formulas$ and Mermaid diagrams under their code blocks.'),
          row(repeats, 'Highlight repeated words', 'Underlines a word that repeats close by, like “the the”.'),
          row(reading, 'Reading level', 'Shows a Flesch score in the status bar.'),
          row(
            expander,
            'Text expander',
            'Type a trigger like ;date, then Space or Tab.',
            h('button', { type: 'button', class: 'linkish', onclick: (e: Event) => (e.preventDefault(), openSnippets(app)) }, 'Edit snippets…'),
          ),
          row(pomo, 'Focus timer (Pomodoro)', 'A countdown in the status bar: focus, then a break. Every fourth break is long.'),
          h('div', { class: 'pomo-lens', role: 'group', 'aria-label': 'Pomodoro lengths in minutes' }, minutes('pomoWork', 'min focus'), minutes('pomoShort', 'min short break'), minutes('pomoLong', 'min long break')),
        ),
      );

      const t = tabs([
        { id: 'general', label: 'General', panel: general },
        { id: 'extras', label: 'Extras', panel: extras },
      ]);

      return h(
        'div',
        { class: 'dialog' },
        h('h2', {}, 'Settings'),
        closeButton(close),
        t.bar,
        t.panels,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn cta', onclick: close }, 'Done')),
      );
    },
    { label: 'Settings', cls: 'settings', onClose: () => app.editor.commands.focus() },
  );
}
