// A pane's tab list: tabs with an unsaved dot / close button, middle-click to close,
// drag to reorder or onto the other pane, arrow keys to move between tabs.
import type { Pane, WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import type { Tab } from '../lib/tabs';
import { docBadge, docKey, docMeta } from '../lib/docmeta';

/** The tab being dragged (shared by both panes' lists). */
export let dragging: Tab | null = null;

export function TabStrip(app: WriteApp, pane: Pane) {
  const list = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open documents' });
  const parts = new Map<number, { node: HTMLElement; name: HTMLElement; close: HTMLElement; badge: HTMLElement }>();
  const focusTab = (t: Tab) => void app.activate(t).then(() => app.editor.commands.focus());

  const tabEl = (t: Tab) => {
    const name = h('span', { class: 'name' });
    const badge = h('span', { class: 'tab-badge', 'aria-hidden': 'true' });
    const close = h('button', {
      class: 'x',
      type: 'button',
      tabindex: '-1',
      title: 'Close tab (Ctrl+W)',
      html: svg('x'),
      onclick: (e: Event) => {
        e.stopPropagation();
        void app.closeTab(t);
      },
    });
    const node: HTMLElement = h(
      'div',
      {
        class: 'tab',
        role: 'tab',
        draggable: 'true',
        onclick: () => focusTab(t),
        onauxclick: (e: MouseEvent) => {
          if (e.button === 1) {
            e.preventDefault();
            void app.closeTab(t);
          }
        },
        onmousedown: (e: MouseEvent) => {
          if (e.button === 1) e.preventDefault(); // no autoscroll on middle-click
        },
        ondragstart: (e: DragEvent) => {
          dragging = t;
          e.dataTransfer?.setData('text/x-write-tab', String(t.id));
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        },
        ondragover: (e: DragEvent) => {
          if (!dragging || dragging === t) return;
          e.preventDefault();
          // Within one pane, reorder live; across panes, wait for the drop.
          if (app.paneOf(dragging) !== pane) return;
          const r = node.getBoundingClientRect();
          const to = pane.tabs.indexOf(t) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
          const from = pane.tabs.indexOf(dragging);
          app.moveTab(dragging, from < to ? to - 1 : to);
        },
        ondrop: (e: DragEvent) => {
          if (!dragging || app.paneOf(dragging) === pane) return;
          e.preventDefault();
          e.stopPropagation();
          const r = node.getBoundingClientRect();
          const at = pane.tabs.indexOf(t) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
          const moving = dragging;
          dragging = null;
          void app.moveTabTo(moving, pane, false, at);
        },
        ondragend: () => {
          dragging = null;
        },
      },
      badge,
      name,
      close,
    );
    return { node, name, close, badge };
  };

  // Dropping on the empty part of the strip appends the tab to this pane.
  list.addEventListener('dragover', (e) => {
    if (dragging && app.paneOf(dragging) !== pane) e.preventDefault();
  });
  list.addEventListener('drop', (e) => {
    if (!dragging || app.paneOf(dragging) === pane) return;
    e.preventDefault();
    const moving = dragging;
    dragging = null;
    void app.moveTabTo(moving, pane);
  });

  const render = () => {
    const seen = new Set<number>();
    const focusedPane = app.focused === pane;
    pane.tabs.forEach((t, i) => {
      let p = parts.get(t.id);
      if (!p) {
        p = tabEl(t);
        parts.set(t.id, p);
      }
      seen.add(t.id);
      const active = t === pane.active;
      p.node.classList.toggle('active', active);
      p.node.classList.toggle('dim', active && !focusedPane);
      p.node.classList.toggle('dirty', t.dirty);
      p.node.setAttribute('aria-selected', String(active));
      p.node.tabIndex = active && focusedPane ? 0 : -1;
      p.node.title = t.path ?? t.title;
      p.name.textContent = t.title;
      const b = docBadge(docKey(t));
      p.badge.replaceChildren(...(b ? [b] : []));
      p.badge.hidden = !b;
      p.node.setAttribute('aria-label', `${t.title}${t.dirty ? ', unsaved' : ''}`);
      p.close.setAttribute('aria-label', `Close ${t.title}`);
      if (list.children[i] !== p.node) list.insertBefore(p.node, list.children[i] ?? null);
    });
    for (const [id, p] of parts) {
      if (!seen.has(id)) {
        p.node.remove();
        parts.delete(id);
      }
    }
    list.classList.toggle('single', pane.tabs.length === 1);
    parts.get(pane.active.id)?.node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  // Arrow keys move between tabs (roving focus); Enter/Space opens; Delete closes.
  list.addEventListener('keydown', (e) => {
    const i = pane.tabs.findIndex((t) => parts.get(t.id)?.node === document.activeElement);
    if (i < 0) return;
    const n = pane.tabs.length;
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % n;
    else if (e.key === 'ArrowLeft') j = (i - 1 + n) % n;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = n - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      focusTab(pane.tabs[i]);
      return;
    } else if (e.key === 'Delete') {
      e.preventDefault();
      void app.closeTab(pane.tabs[i]);
      return;
    } else return;
    e.preventDefault();
    const t = pane.tabs[j];
    void app.activate(t).then(() => parts.get(t.id)?.node.focus());
  });
  list.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) list.scrollLeft += e.deltaY;
    },
    { passive: true },
  );

  docMeta.on(render);
  return { el: list, render };
}
