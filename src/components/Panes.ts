// The document panes: one, or two side by side with a resizable divider.
// With one pane its tabs sit in the title bar; split, each pane shows its own.
import type { Editor } from '@tiptap/core';
import type { Pane, PaneParts, WriteApp } from '../app';
import { h } from '../lib/dom';
import { DocArea } from './Editor';
import { PageChrome } from './PageChrome';
import { dragging, TabStrip } from './TabStrip';

export function Panes(app: WriteApp, titleSlot: HTMLElement, makeEditor: (mount: HTMLElement) => Editor) {
  const el = h('div', { class: 'panes' });
  // Floating layers placed over the panes (the formatting dock) survive re-layouts.
  const floating = (x: Element) => x.classList.contains('dock');
  const floats = () => [...el.children].filter(floating);
  const divider: HTMLElement = h('div', {
    class: 'divider',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-label': 'Resize panes',
    'aria-valuemin': '20',
    'aria-valuemax': '80',
    title: 'Drag to resize, double-click to make equal',
  });
  const views = new Map<HTMLElement, { wrap: HTMLElement; head: HTMLElement; strip?: ReturnType<typeof TabStrip> }>();

  /** Builds a pane's DOM and editor (the app wraps it in a Pane). */
  const create = (): PaneParts => {
    const { area, paper, mount } = DocArea();
    const head = h('div', { class: 'pane-head' });
    // `pane-main` holds the document and, when switched on, the source view beside it.
    const main = h('div', { class: 'pane-main' }, area);
    const wrap = h('section', { class: 'pane' }, head, main);
    views.set(area, { wrap, head });
    // Dropping a tab from the other pane onto this document moves it here.
    wrap.addEventListener(
      'dragover',
      (e) => {
        const p = paneFor(area);
        if (dragging && p && app.paneOf(dragging) !== p) e.preventDefault();
      },
      true,
    );
    wrap.addEventListener(
      'drop',
      (e) => {
        const p = paneFor(area);
        if (!dragging || !p || app.paneOf(dragging) === p) return;
        e.preventDefault();
        e.stopPropagation();
        void app.moveTabTo(dragging, p);
      },
      true,
    );
    const editor = makeEditor(mount);
    PageChrome(app, main, area, paper, editor);
    return { editor, area, paper };
  };

  const paneFor = (area: HTMLElement) => app.panes.find((p) => p.area === area);

  const viewOf = (p: Pane) => {
    const v = views.get(p.area)!;
    if (!v.strip) v.strip = TabStrip(app, p);
    return v;
  };

  /** Puts panes, divider and tab strips where they belong. */
  const layout = () => {
    for (const [area, v] of views) {
      if (!paneFor(area)) {
        v.wrap.remove();
        views.delete(area);
      }
    }
    const [a, b] = app.panes;
    const va = viewOf(a);
    if (app.split && b) {
      const vb = viewOf(b);
      va.head.append(va.strip!.el);
      vb.head.append(vb.strip!.el);
      // Only re-insert when the order changes: moving the divider in the DOM
      // drops its pointer capture and would end a drag in progress.
      const c = [...el.children].filter((x) => !floating(x));
      if (c.length !== 3 || c[0] !== va.wrap || c[1] !== divider || c[2] !== vb.wrap) {
        el.replaceChildren(va.wrap, divider, vb.wrap, ...floats());
      }
      va.wrap.style.flex = `${app.ratio} 1 0`;
      vb.wrap.style.flex = `${100 - app.ratio} 1 0`;
      divider.setAttribute('aria-valuenow', String(app.ratio));
      divider.setAttribute('aria-valuetext', `Left pane ${app.ratio}%`);
    } else {
      titleSlot.append(va.strip!.el);
      const c = [...el.children].filter((x) => !floating(x));
      if (c.length !== 1 || c[0] !== va.wrap) el.replaceChildren(va.wrap, ...floats());
      va.wrap.style.flex = '';
    }
    app.root.classList.toggle('split', app.split);
    render();
  };

  const render = () => {
    for (const p of app.panes) {
      const v = viewOf(p);
      v.wrap.classList.toggle('focused', app.split && p === app.focused);
      v.strip!.render();
    }
  };

  // ── Divider: drag, arrow keys (5%), Home/End, double-click to reset ──
  divider.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
    divider.classList.add('dragging');
    app.root.classList.add('resizing');
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      app.setRatio(((ev.clientX - r.left) / r.width) * 100, false);
    };
    const up = () => {
      divider.classList.remove('dragging');
      app.root.classList.remove('resizing');
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('pointerup', up);
      divider.removeEventListener('pointercancel', up);
      divider.removeEventListener('lostpointercapture', up);
      app.setRatio(app.ratio); // saves the session once, at the end
    };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', up);
    divider.addEventListener('pointercancel', up);
    divider.addEventListener('lostpointercapture', up);
  });
  divider.addEventListener('dblclick', () => app.setRatio(50));
  divider.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (step) app.setRatio(app.ratio + step);
    else if (e.key === 'Home') app.setRatio(20);
    else if (e.key === 'End') app.setRatio(80);
    else if (e.key === 'Enter') app.setRatio(50);
    else return;
    e.preventDefault();
  });

  app.onTabs(render);
  return { el, create, layout };
}
