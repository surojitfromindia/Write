// Source view: the raw Markdown (or text/HTML) of the document, next to the rich view.
// Editing either side updates the other.
import type { Pane, WriteApp } from '../app';
import { debounce, h } from '../lib/dom';
import { load, serialize } from '../lib/formats';
import { svg } from '../lib/icons';

interface View {
  main: HTMLElement;
  text: HTMLTextAreaElement;
  title: HTMLElement;
  /** The text last copied to or from the editor (to skip no-op syncs). */
  synced: string;
  /** True while this view is pushing its text into the editor. */
  pushing: boolean;
  pull: () => void;
  push: ReturnType<typeof debounce>;
}

const NAMES = { md: 'Markdown source', txt: 'Plain text source', html: 'HTML source' } as const;

export function SourceMode(app: WriteApp) {
  const views = new WeakMap<Pane, View>();

  const viewOf = (pane: Pane): View => {
    let v = views.get(pane);
    if (v) return v;
    const main = pane.area.parentElement!;
    const title = h('span', { class: 'overline' }, NAMES.md);
    const text = h('textarea', { class: 'source-text', spellcheck: 'false', wrap: 'soft', 'aria-label': 'Source', autocapitalize: 'off' });
    const panel = h(
      'aside',
      { class: 'source-panel', 'aria-label': 'Source' },
      h(
        'div',
        { class: 'source-head' },
        title,
        h('button', { type: 'button', class: 'ib', 'aria-label': 'Close source view', title: 'Close source view (Ctrl+Shift+M)', html: svg('x'), onclick: () => toggle(pane) }),
      ),
      text,
    );
    main.append(panel);
    const view: View = {
      main,
      text,
      title,
      synced: '',
      pushing: false,
      pull: () => {
        // Rich view → source (not while you are typing in the source).
        if (!main.classList.contains('has-source') || document.activeElement === text || view.pushing) return;
        const tab = pane.active;
        title.textContent = NAMES[tab.format];
        const next = serialize(pane.editor, tab.format, tab.title);
        if (next === view.synced) return;
        const top = text.scrollTop;
        text.value = view.synced = next;
        text.scrollTop = top;
      },
      push: debounce(() => apply(pane), 400),
    };
    views.set(pane, view);
    text.addEventListener('input', view.push);
    const pullSoon = debounce(view.pull, 150);
    pane.editor.on('update', pullSoon);
    return view;
  };

  /** Source → rich view. */
  function apply(pane: Pane) {
    const v = views.get(pane);
    if (!v || v.text.value === v.synced || !app.panes.includes(pane)) return;
    v.synced = v.text.value;
    v.pushing = true;
    try {
      load(pane.editor, v.text.value, pane.active.format, true);
      // Loading is silent; tell the app the document changed (marks it unsaved, refreshes the outline…).
      pane.editor.emit('update', { editor: pane.editor, transaction: pane.editor.state.tr });
    } finally {
      v.pushing = false;
    }
  }

  function toggle(pane: Pane = app.focused) {
    const v = viewOf(pane);
    const on = !v.main.classList.contains('has-source');
    if (!on) {
      v.push.cancel();
      apply(pane);
    }
    v.main.classList.toggle('has-source', on);
    if (on) {
      v.synced = '';
      v.pull();
      v.text.focus();
      v.text.setSelectionRange(0, 0);
      v.text.scrollTop = 0;
    } else pane.editor.commands.focus();
    for (const p of app.panes) refreshSoon(p);
  }

  const refreshSoon = (p: Pane) => requestAnimationFrame(() => views.get(p)?.pull());

  // Switching tabs: land pending source edits in the document they belong to first.
  app.onBeforeTabChange((pane) => {
    const v = views.get(pane);
    if (v?.main.classList.contains('has-source')) {
      v.push.cancel();
      apply(pane);
    }
  });

  return {
    toggle: () => toggle(app.focused),
    isOn: (pane: Pane = app.focused) => !!views.get(pane)?.main.classList.contains('has-source'),
    /** After the active tab changed: show the new document's source. */
    refresh: () => {
      for (const p of app.panes) {
        const v = views.get(p);
        if (v?.main.classList.contains('has-source')) {
          v.synced = '';
          v.pull();
        }
      }
    },
  };
}
