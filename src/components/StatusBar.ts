// 26px status bar, kept short: words (and goal) and, on long documents, the page | timer, zoom, width, focus, theme.
// Everything else about the document (kind, last edited, reading time, reading level, language)
// sits in one popover behind the word count, together with the word goal.
import type { WriteApp } from '../app';
import { h, setPressed } from '../lib/dom';
import { analyze, proseOf, type Readability } from '../lib/readability';
import { keys } from '../lib/platform';
import { LOOK_ICON, svg } from '../lib/icons';
import { NEXT_LOOK, store } from '../lib/state';
import { dayKey, streak, wordsByDay } from '../lib/stats';

const DAY_MS = 86_400_000;
const WEEKS = 18;
const BAR_DAYS = 14;

/** Last two weeks as bars, today's in the accent. */
function dailyChart(log: Record<string, number>): SVGSVGElement {
  const W = 300;
  const H = 56;
  const gap = 4;
  const bw = (W - gap * (BAR_DAYS - 1)) / BAR_DAYS;
  const days = [...Array(BAR_DAYS)].map((_, i) => {
    const d = new Date(Date.now() - (BAR_DAYS - 1 - i) * DAY_MS);
    return { d, n: Math.max(0, log[dayKey(d)] ?? 0) };
  });
  const max = Math.max(1, ...days.map((x) => x.n));
  const ns = 'http://www.w3.org/2000/svg';
  const svgEl = document.createElementNS(ns, 'svg');
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.setAttribute('class', 'day-chart');
  svgEl.setAttribute('role', 'img');
  svgEl.setAttribute('aria-label', `Words written per day, last ${BAR_DAYS} days`);
  days.forEach((x, i) => {
    const hgt = x.n ? Math.max(3, (x.n / max) * (H - 2)) : 2;
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', (i * (bw + gap)).toFixed(1));
    r.setAttribute('y', (H - hgt).toFixed(1));
    r.setAttribute('width', bw.toFixed(1));
    r.setAttribute('height', hgt.toFixed(1));
    r.setAttribute('rx', '1.5');
    r.setAttribute('class', i === BAR_DAYS - 1 ? 'today' : x.n ? 'on' : 'off');
    const t = document.createElementNS(ns, 'title');
    t.textContent = `${x.d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${x.n.toLocaleString()} words`;
    r.append(t);
    svgEl.append(r);
  });
  return svgEl;
}

/** Each day of the last few months as a square, darker for more words (Monday at the top). */
function heatmap(log: Record<string, number>): SVGSVGElement {
  const cell = 11;
  const gap = 3;
  const ns = 'http://www.w3.org/2000/svg';
  const today = new Date();
  const dow = (today.getDay() + 6) % 7; // Monday = 0
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dow - (WEEKS - 1) * 7);
  const counts = Object.values(log).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (f: number) => counts[Math.floor((counts.length - 1) * f)] ?? 1;
  const levels = [q(0.25), q(0.5), q(0.75)];
  const svgEl = document.createElementNS(ns, 'svg');
  svgEl.setAttribute('viewBox', `0 0 ${WEEKS * (cell + gap) - gap} ${7 * (cell + gap) - gap}`);
  svgEl.setAttribute('class', 'heatmap');
  svgEl.setAttribute('role', 'img');
  svgEl.setAttribute('aria-label', `Days you wrote, last ${WEEKS} weeks`);
  for (let w = 0; w < WEEKS; w++) {
    for (let d = 0; d < 7; d++) {
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      if (day > today) continue;
      const n = Math.max(0, log[dayKey(day)] ?? 0);
      const lv = !n ? 0 : n <= levels[0] ? 1 : n <= levels[1] ? 2 : n <= levels[2] ? 3 : 4;
      const r = document.createElementNS(ns, 'rect');
      r.setAttribute('x', String(w * (cell + gap)));
      r.setAttribute('y', String(d * (cell + gap)));
      r.setAttribute('width', String(cell));
      r.setAttribute('height', String(cell));
      r.setAttribute('rx', '2');
      r.setAttribute('class', `lv${lv}` + (dayKey(day) === dayKey() ? ' today' : ''));
      const t = document.createElementNS(ns, 'title');
      t.textContent = `${day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${n ? n.toLocaleString() + ' words' : 'no writing'}`;
      r.append(t);
      svgEl.append(r);
    }
  }
  return svgEl;
}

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
  let readMins = 0;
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
    h('div', { class: 'sb-left' }, words, page),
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
    const next = NEXT_LOOK[s.look];
    const tl = `Switch to ${next} theme`;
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
    // One page says nothing; the count only appears once there is somewhere to scroll to.
    page.hidden = store.get().pageWidth === 'full' || total < 2;
    pages = total;
  };
  let pages = 1;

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
      words.title = 'Document details and word goal';
      words.setAttribute('aria-label', `${label}. Document details and word goal`);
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
    words.setAttribute('aria-label', `${n} of ${goal} words, ${pct}% of goal. Document details and word goal`);
  };

  const live = h('span', { class: 'sr-only', 'aria-live': 'polite' });
  words.append(live);
  let partyTimer = 0;
  const celebrate = (goal: number) => {
    clearTimeout(partyTimer);
    words.classList.remove('celebrate');
    void words.offsetWidth;
    words.classList.add('celebrate');
    wordsText.textContent = 'Goal reached';
    live.textContent = `Word goal reached: ${goal.toLocaleString()} words`;
    partyTimer = window.setTimeout(() => {
      words.classList.remove('celebrate');
      renderGoal(Math.max(0, lastCount));
    }, 2800);
  };

  // ── Details popover: about this document, reading level (opt-in) and the word goal ──
  let goalPop: HTMLElement | null = null;
  let result: Readability | null = null;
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
  const row = (k: string, v: string, attrs: Record<string, string> = {}) => [h('dt', {}, k), h('dd', attrs, v)];
  function details(): HTMLElement[] {
    const s = store.get();
    const n = Math.max(0, lastCount);
    const out: HTMLElement[] = [
      h('div', { class: 'overline' }, 'This document'),
      h('p', { class: 'doc-meta' }, meta.textContent ?? ''),
      h(
        'dl',
        {},
        row('Words', n.toLocaleString()),
        row('Reading time', `${readMins} min`),
        ...(s.pageWidth === 'full' ? [] : [row('Pages', String(pages))]),
        row('Language', languageName(), { lang: navigator.language }),
      ),
    ];
    const log = wordsByDay();
    const today = Math.max(0, log[dayKey()] ?? 0);
    const days = streak(log);
    out.push(
      h('div', { class: 'overline' }, 'Writing'),
      h(
        'p',
        { class: 'streak' },
        days
          ? h('strong', {}, `${days}-day streak`)
          : h('strong', {}, today ? 'Streak starts today' : 'No streak yet'),
        h('span', {}, today ? ` · ${today.toLocaleString()} ${today === 1 ? 'word' : 'words'} today` : ' · write today to start one'),
      ),
      h('div', { class: 'chart-wrap' }, dailyChart(log)),
      h('div', { class: 'chart-axis', 'aria-hidden': 'true' }, h('span', {}, '2 weeks ago'), h('span', {}, 'Today')),
      h('div', { class: 'chart-wrap' }, heatmap(log)),
      h('div', { class: 'heat-key', 'aria-hidden': 'true' }, h('span', {}, `Last ${WEEKS} weeks`), h('span', { class: 'heat-scale' }, 'Less', ...[0, 1, 2, 3, 4].map((i) => h('i', { class: `lv${i}` })), 'More')),
    );
    if (s.readability) {
      result = analyze(proseOf(app.editor.state.doc));
      const r = result;
      out.push(
        h('div', { class: 'overline' }, 'Reading level'),
        r
          ? h(
              'dl',
              {},
              row('Flesch reading ease', `${Math.round(r.ease)} of 100 (${r.label.toLowerCase()})`),
              row('School grade', r.grade.toFixed(1)),
              row('Words per sentence', r.wordsPerSentence.toFixed(1)),
              row('Syllables per word', r.syllablesPerWord.toFixed(2)),
              row('Sentences of 25+ words', String(r.longSentences)),
            )
          : h('p', { class: 'hint' }, 'Write at least 20 words to see a reading level.'),
        h('p', { class: 'hint' }, 'Shorter sentences and shorter words read more easily. Code and formulas are left out.'),
      );
    }
    return out;
  }
  function openGoal(focusGoal = false) {
    if (goalPop) return closeGoal(true);
    const goal = store.get().wordGoal;
    const input = h('input', {
      class: 'field',
      type: 'number',
      min: '0',
      step: '50',
      inputmode: 'numeric',
      placeholder: 'None',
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
        class: 'goal-form',
        // Any whole number is fine; step only sets the arrow-key increment.
        novalidate: true,
        onsubmit: (e: Event) => {
          e.preventDefault();
          apply(Number(input.value));
        },
      },
      h('label', { class: 'overline' }, 'Word goal'),
      h(
        'div',
        { class: 'row' },
        input,
        goal ? h('button', { type: 'button', class: 'btn secondary', onclick: () => apply(0) }, 'Clear') : null,
        h('button', { type: 'submit', class: 'btn cta' }, 'Set'),
      ),
    );
    const box = h('div', { class: 'pop goal-pop doc-pop', role: 'dialog', 'aria-label': 'Document details', tabindex: '-1' }, ...details(), form);
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeGoal(true);
      }
    });
    app.root.append(box);
    const r = words.getBoundingClientRect();
    box.style.left = Math.max(8, r.left) + 'px';
    box.style.top = Math.max(8, r.top - box.offsetHeight - 6) + 'px';
    goalPop = box;
    words.setAttribute('aria-expanded', 'true');
    setTimeout(() => document.addEventListener('mousedown', outside, true));
    if (focusGoal) {
      input.focus();
      input.select();
    } else box.focus();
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
    // Celebrate once, when typing (not opening a file) crosses the goal: the ring fills,
    // glows and turns into a tick. Quiet on purpose; the live region tells screen readers.
    const crossed = s.wordGoal && lastPath === s.path && s.dirty && lastCount >= 0 && lastCount < s.wordGoal && n >= s.wordGoal;
    lastCount = n;
    lastPath = s.path;
    renderGoal(n);
    if (crossed) celebrate(s.wordGoal);
    readMins = n === 0 ? 0 : Math.max(1, Math.ceil(n / WPM));
    updatePages();
  };

  store.on((_s, c) => {
    if (c.has('zoom') || c.has('focus') || c.has('look') || c.has('pageWidth')) renderView();
    if (c.has('wordGoal')) renderGoal(Math.max(0, lastCount));
  });
  app.onScroll(() => requestAnimationFrame(updatePages));
  window.addEventListener('resize', () => requestAnimationFrame(updatePages));
  renderView();

  return { el, update: updateCounts, updateSelection, openGoal: () => openGoal(true) };
}
