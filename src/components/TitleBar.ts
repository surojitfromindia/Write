// 40px custom title bar: logo, the tabs (one pane; split panes show their own), + and ⌄,
// an empty drag area, the active tab's save state, and window controls.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg, WC } from '../lib/icons';
import { isMac } from '../lib/platform';
import { store } from '../lib/state';
import { win } from '../lib/win';
import { moreMenu, recentMenu } from './menus';

export function TitleBar(app: WriteApp) {
  const stateIcon = h('span', { style: 'display:flex' });
  const stateText = h('span', {});
  const saveState = h('span', { class: 'save-state', role: 'status', 'aria-live': 'polite' }, stateIcon, stateText);

  // Holds the tab strip while the window has one pane (see Panes).
  const slot = h('div', { class: 'tab-slot' });
  const addBtn = h('button', {
    class: 'tb-btn',
    type: 'button',
    'aria-label': 'New tab',
    title: 'New tab (Ctrl+T)',
    html: svg('plus'),
    onclick: () => void app.newTab(),
  });
  const menuBtn: HTMLButtonElement = h('button', {
    class: 'tb-btn',
    type: 'button',
    'aria-label': 'Open tabs and recent documents',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    title: 'Open tabs and recent documents (Ctrl+R)',
    html: svg('chevronDown'),
    onclick: () => void recentMenu(app, menuBtn),
  });

  // ⋮ More: document actions (export, print, history, settings…).
  const moreBtn: HTMLButtonElement = h('button', {
    class: 'tb-btn more',
    type: 'button',
    'aria-label': 'More actions for this document',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    title: 'More actions',
    html: svg('more'),
    onclick: () => void moreMenu(app, moreBtn),
  });

  const maxBtn = h('button', {
    class: 'wc',
    type: 'button',
    'aria-label': 'Maximize',
    title: 'Maximize',
    html: WC.max,
    onclick: () => win.toggleMaximize(),
  });

  // macOS: our own red/yellow/green buttons (the system's are hidden in Rust), drawn
  // larger. Glyphs show on hover, as on the system ones. Green = full screen; Option = Zoom.
  const light = (cls: string, label: string, glyph: string, onclick: (e: MouseEvent) => void) =>
    h('button', { class: `tl ${cls}`, type: 'button', 'aria-label': label, title: label, tabindex: '-1', html: glyph, onclick });
  const lights = h(
    'div',
    { class: 'traffic' },
    light('tl-close', 'Close', '<svg viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg>', () => win.close()),
    light('tl-min', 'Minimize', '<svg viewBox="0 0 10 10"><path d="M2 5h6"/></svg>', () => win.minimize()),
    light(
      'tl-zoom',
      'Full screen (Option: Zoom)',
      '<svg viewBox="0 0 10 10"><path d="M2.5 2.5h3.5L2.5 6zM7.5 7.5H4L7.5 4z" fill="currentColor"/></svg>',
      (e) => (e.altKey ? win.toggleMaximize() : void win.toggleFullscreen()),
    ),
  );

  const el = h(
    'header',
    { class: 'titlebar', 'data-tauri-drag-region': true },
    isMac ? lights : null,
    h('span', { class: 'logo', 'aria-hidden': 'true', html: svg('pen', 2.25), 'data-tauri-drag-region': true }),
    slot,
    addBtn,
    menuBtn,
    h('span', { class: 'drag', 'data-tauri-drag-region': true }),
    saveState,
    moreBtn,
    h(
      'div',
      { class: 'wcs' },
      h('button', { class: 'wc', type: 'button', 'aria-label': 'Minimize', title: 'Minimize', html: WC.min, onclick: () => win.minimize() }),
      maxBtn,
      h('button', { class: 'wc x', type: 'button', 'aria-label': 'Close', title: 'Close', html: WC.close, onclick: () => win.close() }),
    ),
  );

  // ── Save state & maximize ──
  let shown = '';
  const renderState = () => {
    const s = store.get();
    const state = s.saving ? 'saving' : s.dirty ? 'unsaved' : 'saved';
    if (state !== shown) {
      shown = state;
      stateIcon.innerHTML = svg(state === 'saved' ? 'cloudCheck' : state === 'saving' ? 'cloudUpload' : 'cloud');
      stateText.textContent = state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Unsaved';
    }
    const max = s.maximized;
    maxBtn.innerHTML = max ? WC.restore : WC.max;
    maxBtn.setAttribute('aria-label', max ? 'Restore down' : 'Maximize');
    maxBtn.title = max ? 'Restore down' : 'Maximize';
  };
  store.on((_s, c) => {
    if (c.has('saving') || c.has('dirty') || c.has('maximized')) renderState();
  });
  renderState();

  const syncMax = async () => store.set({ maximized: await win.isMaximized() });
  win.onResized(() => void syncMax());
  void syncMax();

  // Full screen: our buttons stay (the system's are hidden), so you can always leave it.
  const zoomBtn = lights.querySelector<HTMLButtonElement>('.tl-zoom')!;
  const syncFull = async () => {
    const full = await win.isFullscreen();
    const label = full ? 'Exit Full Screen' : 'Full screen (Option: Zoom)';
    zoomBtn.title = label;
    zoomBtn.setAttribute('aria-label', label);
  };
  if (isMac) {
    win.onResized(() => void syncFull());
    void syncFull();
  }

  return { el, slot, openSwitcher: () => void recentMenu(app, menuBtn) };
}
