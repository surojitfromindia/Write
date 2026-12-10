// 26px status bar: draft/last edited, page, words (and goal), reading time, language | zoom | focus | theme.
import type { WriteApp } from '../app';
import { debounce, h, setPressed, toast } from '../lib/dom';
import { analyze, proseOf, type Readability } from '../lib/readability';
import { keys } from '../lib/platform';
import { LOOK_ICON, svg } from '../lib/icons';
import { LOOK_LABEL, NEXT_LOOK, store } from '../lib/state';

const PAGE_PX = 1123; // one A4 page at 96 dpi
const WPM = 200;

function languageName(): string {
  const tag = navigator.language || 'en-US';
  try {
    return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export function StatusBar(app: WriteApp, meta: HTMLElement) {
  const page = h('span', {}, 'Page 1 of 1');
  const ring = h('span', { class: 'goal-ring', 'aria-hidden': 'true' });
  const wordsText = h('span', {}, '0 words');
  const words: HTMLButtonElement = h(
    'button',
    { class: 'words', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => openGoal() },
    ring,
    wordsText,
  );
  const read = h('span', {}, '0 min read');
  const score: HTMLButtonElement = h('button', { class: 'score', type: 'button', hidden: true, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => openScore() });
  const lang = h('span', { lang: navigator.language }, languageName());
  const zoom = h('span', { class: 'zoom', 'aria-live': 'polite' }, '100%');

  const focusBtn = h('button', {
    class: 'ib small',
    type: 'button',
    html: svg('maximize'),
    onclick: () => app.toggleFocus(),
  });
  const widthBtn = h('button', { class: 'ib small', type: 'button', html: svg('widthFull'), onclick: () => app.togglePageWidth() });
  const themeBtn = h('button', { class: 'ib small', type: 'button', onclick: () => app.toggleTheme() });

  const el = h(
    'footer',
    { class: 'statusbar' },
    h('div', { class: 'sb-left' }, meta, page, words, read, score, lang),
    h(
      'div',
      { class: 'sb-right' },
      h('button', { class: 'ib', type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out (Ctrl+-)', html: svg('minus'), onclick: () => app.zoomBy(-10) }),
      zoom,
      h('button', { class: 'ib', type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in (Ctrl+=)', html: svg('plus'), onclick: () => app.zoomBy(10) }),
      h('span', { class: 'sep', 'aria-hidden': 'true' }),
      widthBtn,
      focusBtn,
      themeBtn,
    ),
  );
  zoom.addEventListener('dblclick', () => app.setZoom(100));
  zoom.title = keys('Double-click to reset (Ctrl+0)');

  const renderView = () => {
    const s = store.get();
    zoom.textContent = s.zoom + '%';
    setPressed(focusBtn, s.focus);
    const fl = s.focus ? 'Exit focus mode' : 'Focus mode';
    focusBtn.setAttribute('aria-label', fl);
    focusBtn.title = `${fl} (F11)`;
    const full = s.pageWidth === 'full';
    setPressed(widthBtn, full);
    const wl = full ? 'Page view' : 'Full width';
    widthBtn.setAttribute('aria-label', wl);
    widthBtn.title = keys(`${wl} (Ctrl+Shift+W)`);
    // Page numbers come from the sheet's height; without a sheet they mean nothing.
    page.hidden = full;
    const next = NEXT_LOOK[s.look];
    const tl = `Switch to ${LOOK_LABEL[next]} theme`;
    themeBtn.setAttribute('aria-label', tl);
    themeBtn.title = tl;
    themeBtn.innerHTML = svg(LOOK_ICON[next]);
    requestAnimationFrame(updatePages);
  };

  const updatePages = () => {
    const z = store.get().zoom / 100;
    const total = Math.max(1, Math.ceil(app.paper.offsetHeight / PAGE_PX));
    const area = app.docArea;
    const paperTop = app.paper.offsetTop * z;
    const y = area.scrollTop + area.clientHeight / 2 - paperTop;
    const cur = Math.min(total, Math.max(1, Math.floor(y / (PAGE_PX * z)) + 1));
    page.textContent = `Page ${cur} of ${total}`;
  };

  // ── Word goal ──────────────────────────────────────────────────────────
  let selWords = 0;
  let lastCount = -1;
  let lastPath: string | null | undefined;
  const R = 5;
  const C = 2 * Math.PI * R;
  const renderGoal = (n: number) => {
    const goal = store.get().wordGoal;
    const label = selWords ? `${selWords.toLocaleString()} of ${n.toLocaleString()} words` : `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;
    if (!goal) {
      ring.hidden = true;
      wordsText.textContent = label;
      words.title = 'Set a word goal';
      words.setAttribute('aria-label', `${label}. Set a word goal`);
      return;
    }
    const done = n >= goal;
    const frac = Math.min(1, n / goal);
    ring.hidden = false;
    ring.classList.toggle('done', done);
    ring.innerHTML = done
      ? svg('check')
      : `<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="${R}" class="track"/><circle cx="6" cy="6" r="${R}" class="fill" stroke-dasharray="${(frac * C).toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 6 6)"/></svg>`;
    wordsText.textContent = selWords ? label : `${n.toLocaleString()} / ${goal.toLocaleString()} words`;
    const pct = Math.round(frac * 100);
    words.title = done ? 'Word goal reached' : `${pct}% of your word goal`;
    words.setAttribute('aria-label', `${n} of ${goal} words, ${pct}% of goal. Change word goal`);
  };

  let goalPop: HTMLElement | null = null;
  const closeGoal = (refocus = false) => {
    if (!goalPop) return;
    goalPop.remove();
    goalPop = null;
    words.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', outside, true);
    if (refocus) words.focus();
  };
  const outside = (e: MouseEvent) => {
    if (goalPop && !goalPop.contains(e.target as Node) && !words.contains(e.target as Node)) closeGoal();
  };
  function openGoal() {
    if (goalPop) return closeGoal(true);
    const goal = store.get().wordGoal;
    const input = h('input', {
      class: 'field',
      type: 'number',
      min: '0',
      step: '50',
      inputmode: 'numeric',
      placeholder: 'e.g. 1000',
      value: goal ? String(goal) : '',
      'aria-label': 'Word goal',
    });
    const apply = (v: number) => {
      app.setWordGoal(v);
      closeGoal(true);
    };
    const form = h(
      'form',
      {
        class: 'pop goal-pop',
        role: 'dialog',
        // Any whole number is fine; step only sets the arrow-key increment.
        novalidate: true,
        'aria-label': 'Word goal',
        onsubmit: (e: Event) => {
          e.preventDefault();
          apply(Number(input.value));
        },
      },
      h('label', { class: 'overline' }, 'Word goal'),
      input,
      h(
        'div',
        { class: 'row' },
        goal ? h('button', { type: 'button', class: 'btn secondary', onclick: () => apply(0) }, 'Clear') : null,
        h('button', { type: 'submit', class: 'btn cta' }, 'Set'),
      ),
    );
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeGoal(true);
      }
    });
    app.root.append(form);
    const r = words.getBoundingClientRect();
    form.style.left = Math.max(8, r.left) + 'px';
    form.style.top = r.top - form.offsetHeight - 6 + 'px';
    goalPop = form;
    words.setAttribute('aria-expanded', 'true');
    setTimeout(() => document.addEventListener('mousedown', outside, true));
    input.focus();
    input.select();
  }

  // ── Reading level (opt-in) ──────────────────────────────────────────────
  let scorePop: HTMLElement | null = null;
  let result: Readability | null = null;
  const closeScore = (refocus = false) => {
    if (!scorePop) return;
    scorePop.remove();
    scorePop = null;
    score.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', scoreOutside, true);
    if (refocus) score.focus();
  };
  const scoreOutside = (e: MouseEvent) => {
    if (scorePop && !scorePop.contains(e.target as Node) && !score.contains(e.target as Node)) closeScore();
  };
  const renderScore = () => {
    if (!store.get().readability) {
      score.hidden = true;
      closeScore();
      return;
    }
    score.hidden = false;
    result = analyze(proseOf(app.editor.state.doc));
    score.textContent = result ? `Grade ${Math.round(result.grade)} · ${result.label}` : 'Reading level: not enough text';
    score.title = result ? 'Reading level: click for details' : 'Write at least 20 words to see a reading level';
    if (scorePop) fillScore(scorePop);
  };
  const scoreLater = debounce(renderScore, 500);
  function fillScore(box: HTMLElement) {
    const r = result;
    const row = (k: string, v: string) => [h('dt', {}, k), h('dd', {}, v)];
    box.replaceChildren(
      h('div', { class: 'overline' }, 'Reading level'),
      r
        ? h(
            'dl',
            {},
            row('Flesch reading ease', `${Math.round(r.ease)} of 100 (${r.label.toLowerCase()})`),
            row('School grade', r.grade.toFixed(1)),
            row('Words per sentence', r.wordsPerSentence.toFixed(1)),
            row('Syllables per word', r.syllablesPerWord.toFixed(2)),
            row('Sentences over 25 words', String(r.longSentences)),
          )
        : h('p', {}, 'Write at least 20 words to see a reading level.'),
      h('p', { class: 'hint' }, 'Shorter sentences and shorter words read more easily. Code and formulas are left out.'),
    );
  }
  function openScore() {
    if (scorePop) return closeScore(true);
    result = analyze(proseOf(app.editor.state.doc));
    const box = h('div', { class: 'pop goal-pop score-pop', role: 'dialog', 'aria-label': 'Reading level' });
    fillScore(box);
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeScore(true);
      }
    });
    app.root.append(box);
    const r = score.getBoundingClientRect();
    box.style.left = Math.max(8, r.left) + 'px';
    box.style.top = r.top - box.offsetHeight - 6 + 'px';
    scorePop = box;
    score.setAttribute('aria-expanded', 'true');
    setTimeout(() => document.addEventListener('mousedown', scoreOutside, true));
  }

  // Words in the selection ("12 of 172 words"); back to the total when nothing is selected.
  const updateSelection = () => {
    const { from, to, empty } = app.editor.state.selection;
    const n = empty ? 0 : (app.editor.state.doc.textBetween(from, to, ' ', ' ').match(/\S+/g)?.length ?? 0);
    if (n === selWords) return;
    selWords = n;
    renderGoal(Math.max(0, lastCount));
  };

  const updateCounts = () => {
    const n: number = app.editor.storage.characterCount.words();
    const s = store.get();
    // Celebrate once, when typing (not opening a file) crosses the goal.
    if (s.wordGoal && lastPath === s.path && s.dirty && lastCount >= 0 && lastCount < s.wordGoal && n >= s.wordGoal) {
      toast(`Word goal reached: ${s.wordGoal.toLocaleString()} words`);
    }
    lastCount = n;
    lastPath = s.path;
    renderGoal(n);
    const mins = n === 0 ? 0 : Math.max(1, Math.ceil(n / WPM));
    read.textContent = `${mins} min read`;
    updatePages();
    if (s.readability) scoreLater();
  };

  store.on((_s, c) => {
    if (c.has('zoom') || c.has('focus') || c.has('look') || c.has('pageWidth')) renderView();
    if (c.has('wordGoal')) renderGoal(Math.max(0, lastCount));
    if (c.has('readability')) renderScore();
  });
  app.onScroll(() => requestAnimationFrame(updatePages));
  window.addEventListener('resize', () => requestAnimationFrame(updatePages));
  renderView();
  renderScore();

  return { el, update: updateCounts, updateSelection, openGoal };
}
