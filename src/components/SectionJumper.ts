// Focus mode hides the outline; this floating pill steps between sections
// (headings, or paragraphs when there are none) and opens a mini outline.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { goToSection, sections, type Section } from '../lib/headings';
import { svg } from '../lib/icons';
import { store } from '../lib/state';
import { openMenu } from './Menu';

export function SectionJumper(app: WriteApp) {
  let list: Section[] = [];
  let active = -1;

  const prev = h('button', { class: 'ib', type: 'button', 'aria-label': 'Previous section', title: 'Previous section (Alt+↑)', html: svg('chevronUp'), onclick: () => step(-1) });
  const next = h('button', { class: 'ib', type: 'button', 'aria-label': 'Next section', title: 'Next section (Alt+↓)', html: svg('chevronDown'), onclick: () => step(1) });
  const label = h('span', { class: 'lbl' });
  const pos = h('span', { class: 'pos' });
  const current: HTMLButtonElement = h(
    'button',
    { class: 'cur', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'All sections (Alt+O)', onclick: () => openList() },
    label,
    pos,
  );
  const el = h('div', { class: 'jumper', role: 'toolbar', 'aria-label': 'Sections' }, prev, current, next);

  const refresh = () => {
    if (!store.get().focus) return;
    list = sections(app);
    // The section holding the caret (focus mode is about where you write, not what's scrolled).
    const head = app.editor.state.selection.from;
    active = list.length ? 0 : -1;
    list.forEach((sec, i) => {
      if (sec.pos < head) active = i;
    });
    el.classList.toggle('empty', !list.length);
    const s = list[active];
    label.textContent = s ? s.text : 'No sections yet';
    pos.textContent = list.length ? `${active + 1}/${list.length}` : '';
    prev.disabled = active <= 0;
    next.disabled = active < 0 || active >= list.length - 1;
  };

  function step(dir: 1 | -1) {
    refresh();
    const target = list[active + dir];
    if (!target) return;
    goToSection(app, target);
    requestAnimationFrame(refresh);
  }

  function openList() {
    refresh();
    if (!list.length) return;
    openMenu(
      current,
      list.map((s, i) => ({
        label: s.text,
        cls: `lvl${s.level}`,
        selected: i === active,
        run: () => {
          goToSection(app, s);
          requestAnimationFrame(refresh);
        },
      })),
      { label: 'Sections', minWidth: 260, role: 'listbox' },
    );
  }

  // Stay out of the way while typing; come back when the pointer moves or a key reaches it.
  const wake = () => el.classList.remove('idle');
  window.addEventListener('mousemove', wake, { passive: true });
  el.addEventListener('focusin', wake);
  store.on((_s, c) => {
    if (c.has('focus')) {
      wake();
      requestAnimationFrame(refresh);
    }
  });

  return {
    el,
    update: () => {
      if (store.get().focus) el.classList.add('idle');
      refresh();
    },
    refresh,
    step,
    openList,
  };
}
