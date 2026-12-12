// Pomodoro focus timer (opt-in extra): a countdown in the status bar.
// Focus → short break, and every fourth break is a long one. Clicking the
// countdown opens a small panel to start, pause, skip or reset. The timer
// lives in this window only and is not saved between launches.
import type { WriteApp } from '../app';
import { h, toast } from '../lib/dom';
import { openMenu, closeMenus } from './Menu';
import { svg } from '../lib/icons';
import { store } from '../lib/state';

export type Phase = 'work' | 'short' | 'long';
const ROUNDS = 4; // focus sessions before a long break

const PHASE_LABEL: Record<Phase, string> = { work: 'Focus', short: 'Short break', long: 'Long break' };

function minutesOf(p: Phase): number {
  const s = store.get();
  return p === 'work' ? s.pomoWork : p === 'short' ? s.pomoShort : s.pomoLong;
}

function fmt(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** A soft two-note chime; silent if audio is unavailable. */
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [660, 880].forEach((f, i) => {
      const t = ctx.currentTime + i * 0.22;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.65);
    });
    setTimeout(() => void ctx.close(), 1200);
  } catch {
    /* no audio */
  }
}

export interface PomodoroApi {
  el: HTMLElement;
  toggle(): void;
  reset(): void;
  skip(): void;
  open(): void;
  running(): boolean;
}

/** Set once the status bar builds the timer, so the command palette can reach it. */
export let pomodoro: PomodoroApi | null = null;

export function Pomodoro(app: WriteApp): PomodoroApi {
  let phase: Phase = 'work';
  let done = 0; // focus sessions finished in this cycle
  let endAt = 0; // when running: the time the phase ends
  let left = minutesOf('work') * 60_000; // when paused: what is left
  let timer: number | undefined;

  const isRunning = () => timer !== undefined;
  const remaining = () => (isRunning() ? endAt - Date.now() : left);

  const icon = h('span', { class: 'pomo-icon', html: svg('timer') });
  const time = h('span', { class: 'pomo-time' });
  const btn: HTMLButtonElement = h(
    'button',
    { class: 'pomo', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => openPanel() },
    icon,
    time,
  );

  // ── Panel ──────────────────────────────────────────────────────────────
  let pop: HTMLElement | null = null;
  const pLabel = h('span');
  const pTitle: HTMLButtonElement = h(
    'button',
    { type: 'button', class: 'pomo-phase-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', title: 'Change phase', onclick: () => phaseMenu() },
    pLabel,
    h('span', { class: 'pomo-chev', html: svg('chevronDown') }),
  );
  const pTime = h('div', { class: 'pomo-big', 'aria-live': 'off' });
  const pDots = h('div', { class: 'pomo-dots', 'aria-hidden': 'true' });
  const pRound = h('div', { class: 'pomo-round' });
  const playBtn: HTMLButtonElement = h('button', { type: 'button', class: 'btn cta', onclick: () => toggle() });
  const skipBtn = h('button', { type: 'button', class: 'ib', 'aria-label': 'Skip to next phase', title: 'Skip to next phase', html: svg('skipForward'), onclick: () => skip() });
  const resetBtn = h('button', { type: 'button', class: 'ib', 'aria-label': 'Reset timer', title: 'Reset timer', html: svg('refresh'), onclick: () => reset() });
  const phaseMenu = () =>
    openMenu(
      pTitle,
      (['work', 'short', 'long'] as Phase[]).map((p) => ({
        label: `${PHASE_LABEL[p]} · ${minutesOf(p)} min`,
        selected: p === phase,
        run: () => setPhase(p),
      })),
      { label: 'Phase', role: 'listbox', minWidth: 180 },
    );

  const close = (refocus = false) => {
    if (!pop) return;
    closeMenus();
    pop.remove();
    pop = null;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', outside, true);
    if (refocus) btn.focus();
  };
  const outside = (e: MouseEvent) => {
    const t = e.target as Element;
    if (pop && !pop.contains(t) && !btn.contains(t) && !t.closest?.('.menu')) close();
  };
  function openPanel() {
    if (pop) return close(true);
    const box = h(
      'div',
      { class: 'pop pomo-pop', role: 'dialog', 'aria-label': 'Focus timer' },
      h('div', { class: 'pomo-face' }, pTitle, pTime, pDots, pRound),
      h('div', { class: 'pomo-ctrls' }, resetBtn, playBtn, skipBtn),
    );
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    });
    app.root.append(box);
    pop = box;
    render();
    const r = btn.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, r.right - box.offsetWidth)) + 'px';
    box.style.top = r.top - box.offsetHeight - 6 + 'px';
    btn.setAttribute('aria-expanded', 'true');
    setTimeout(() => document.addEventListener('mousedown', outside, true));
    playBtn.focus();
  }

  // ── Rendering ──────────────────────────────────────────────────────────
  function render() {
    const ms = remaining();
    const t = fmt(ms);
    const run = isRunning();
    time.textContent = t;
    // Idle (a fresh focus session, not started): just the icon. The time shows once it matters.
    const idle = !run && phase === 'work' && done === 0 && ms >= minutesOf('work') * 60_000;
    time.hidden = idle;
    btn.classList.toggle('idle', idle);
    btn.classList.toggle('running', run);
    btn.classList.toggle('break', phase !== 'work');
    const state = run ? 'running' : 'paused';
    btn.title = `${PHASE_LABEL[phase]}: ${t} left (${state}). Click for the timer`;
    btn.setAttribute('aria-label', `Focus timer. ${PHASE_LABEL[phase]}, ${t} left, ${state}`);
    if (!pop) return;
    pLabel.textContent = PHASE_LABEL[phase];
    pTitle.setAttribute('aria-label', `Phase: ${PHASE_LABEL[phase]}. Change phase`);
    pTime.textContent = t;
    pRound.textContent = `Session ${Math.min(done + (phase === 'work' ? 1 : 0), ROUNDS) || ROUNDS} of ${ROUNDS}`;
    pDots.replaceChildren(...Array.from({ length: ROUNDS }, (_, i) => h('span', { class: i < done ? 'on' : '' })));
    playBtn.replaceChildren(h('span', { class: 'seg-icon', html: svg(run ? 'pause' : 'play') }), run ? 'Pause' : ms < minutesOf(phase) * 60_000 ? 'Resume' : 'Start');
  }

  // ── Timer ──────────────────────────────────────────────────────────────
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  function start() {
    if (isRunning()) return;
    endAt = Date.now() + left;
    timer = window.setInterval(tick, 250);
    render();
  }
  function pause() {
    if (!isRunning()) return;
    left = Math.max(0, endAt - Date.now());
    stop();
    render();
  }
  function toggle() {
    isRunning() ? pause() : start();
  }
  function setPhase(p: Phase, autostart = false) {
    stop();
    phase = p;
    left = minutesOf(p) * 60_000;
    if (autostart) start();
    else render();
  }
  function next(): Phase {
    if (phase !== 'work') return 'work';
    return done >= ROUNDS ? 'long' : 'short';
  }
  function finish(auto: boolean) {
    if (phase === 'work') done++;
    else if (phase === 'long') done = 0;
    const n = next();
    if (auto) {
      chime();
      toast(phase === 'work' ? `Focus session done. Time for a ${n === 'long' ? 'long' : 'short'} break.` : 'Break over. Back to writing.');
    }
    // Breaks start on their own; a new focus session waits for you.
    setPhase(n, auto && n !== 'work');
  }
  function tick() {
    if (endAt - Date.now() <= 0) finish(true);
    else render();
  }
  function skip() {
    finish(false);
  }
  function reset() {
    stop();
    done = 0;
    setPhase('work');
  }

  // Show or hide with the setting; pick up new lengths when the timer is idle.
  const sync = () => {
    const on = store.get().pomodoro;
    btn.hidden = !on;
    if (!on) {
      close();
      reset();
    }
  };
  store.on((_s, c) => {
    if (c.has('pomodoro')) sync();
    if ((c.has('pomoWork') || c.has('pomoShort') || c.has('pomoLong')) && !isRunning()) {
      left = minutesOf(phase) * 60_000;
      render();
    }
  });
  sync();
  render();

  pomodoro = { el: btn, toggle, reset, skip, open: () => (pop ? undefined : openPanel()), running: isRunning };
  return pomodoro;
}
