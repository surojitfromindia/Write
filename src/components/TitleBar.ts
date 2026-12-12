// 40px custom title bar: logo, the open document's name centred (opens the switcher), +,
// an empty drag area, the active tab's save state, and window controls.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg, WC } from '../lib/icons';
import { isMac } from '../lib/platform';
import { library } from '../lib/library';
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
  // Centred document title: the open document's name, an unsaved dot and how many
  // documents are open. Clicking it opens the switcher (open tabs, recent files).
  const docCrumb = h('span', { class: 'crumb' });
  const docName = h('span', { class: 'name' });
  const docCount = h('span', { class: 'count', 'aria-hidden': 'true' });
  const menuBtn: HTMLButtonElement = h(
    'button',
    {
      class: 'doc-title',
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: () => void recentMenu(app, menuBtn),
    },
    docCrumb,
    docName,
    docCount,
    h('span', { class: 'chev', 'aria-hidden': 'true', html: svg('chevronDown') }),
  );
  const renderTitle = () => {
    const t = app.active;
    const n = app.tabs.length;
    docName.textContent = t.title;
    // Library documents: "Journal › Thu, 10 Dec 2026", "My novel › The storm".
    const c = library.collectionOf(t.path);
    docCrumb.textContent = c ? c.title : '';
    docCrumb.hidden = !c;
    menuBtn.classList.toggle('dirty', t.dirty && !library.has(t.path));
    docCount.textContent = n > 1 ? String(n) : '';
    docCount.hidden = n < 2;
    const label = `${t.title}${t.dirty ? ', unsaved' : ''}. ${n} open ${n === 1 ? 'document' : 'documents'}. Switch document`;
    menuBtn.setAttribute('aria-label', label);
    menuBtn.title = `${t.path ?? t.title} — switch document (Ctrl+R)`;
  };
  app.onTabs(renderTitle);
  library.on(renderTitle);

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
    h('div', { class: 'doc-switch' }, menuBtn, addBtn),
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
  // The dot beside the title already says "unsaved", so this label only speaks up while
  // a save is under way and for a moment after it lands; the rest of the time it is empty.
  let shown = '';
  let fade = 0;
  const renderState = () => {
    const s = store.get();
    // Library documents save themselves, so they are never "Unsaved", only about to save.
    const state = s.saving || (s.dirty && library.has(s.path)) ? 'saving' : s.dirty ? 'unsaved' : 'saved';
    if (state !== shown) {
      const justSaved = state === 'saved' && shown === 'saving';
      shown = state;
      clearTimeout(fade);
      saveState.classList.remove('gone');
      if (state === 'saving') {
        stateIcon.innerHTML = svg('cloudUpload');
        stateText.textContent = 'Saving…';
        saveState.hidden = false;
      } else if (justSaved) {
        stateIcon.innerHTML = svg('cloudCheck');
        stateText.textContent = 'Saved';
        saveState.hidden = false;
        fade = window.setTimeout(() => saveState.classList.add('gone'), 1600);
      } else {
        // Unsaved shows as the dot; a document opened already saved needs no label.
        saveState.hidden = true;
        stateText.textContent = '';
      }
    }
    const max = s.maximized;
    maxBtn.innerHTML = max ? WC.restore : WC.max;
    maxBtn.setAttribute('aria-label', max ? 'Restore down' : 'Maximize');
    maxBtn.title = max ? 'Restore down' : 'Maximize';
  };
  store.on((_s, c) => {
    if (c.has('saving') || c.has('dirty') || c.has('maximized') || c.has('path')) renderState();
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

  queueMicrotask(renderTitle);
  return { el, slot, openSwitcher: () => void recentMenu(app, menuBtn) };
}
