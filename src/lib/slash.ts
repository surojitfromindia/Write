// The slash menu: type "/" at the start of a line (or after a space) to insert blocks.
// Off unless "Slash menu" is on in Settings.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { WriteApp } from '../app';
import { h } from './dom';
import { svg } from './icons';
import { INSERTABLES, scoreInsertable, type Insertable } from './insertables';
import { store } from './state';

interface SlashState {
  active: boolean;
  from: number;
  to: number;
  query: string;
  /** Position of a slash the user dismissed with Esc (stays closed until a new slash). */
  dismissed: number;
}
const OFF: SlashState = { active: false, from: 0, to: 0, query: '', dismissed: -1 };
export const slashKey = new PluginKey<SlashState>('slash');

// The app that item commands run against (set once at start-up; keeps the app object out of extension options).
let host: WriteApp | null = null;
export function setSlashHost(app: WriteApp) {
  host = app;
}

export const Slash = Extension.create({
  name: 'slash',
  addProseMirrorPlugins() {
    const editor = this.editor;
    let shown: Insertable[] = [];
    let index = 0;
    let menu: HTMLElement | null = null;
    let lastView: EditorView | null = null;
    let sig = '';

    const hide = () => {
      menu?.setAttribute('hidden', '');
      shown = [];
      sig = '';
    };

    const choose = (view: EditorView, item: Insertable | undefined) => {
      const st = slashKey.getState(view.state);
      const app = host;
      if (!st?.active || !item || !app) return;
      view.dispatch(view.state.tr.delete(st.from, st.to));
      hide();
      void Promise.resolve(item.run(app, editor)).catch(() => {});
    };

    const place = (view: EditorView, st: SlashState) => {
      if (!menu) return;
      let c: { left: number; bottom: number; top: number };
      try {
        c = view.coordsAtPos(st.to);
      } catch {
        return;
      }
      menu.removeAttribute('hidden');
      const w = menu.offsetWidth;
      const hgt = menu.offsetHeight;
      const left = Math.max(8, Math.min(c.left, window.innerWidth - w - 8));
      const below = c.bottom + 6;
      menu.style.left = left + 'px';
      menu.style.top = (below + hgt > window.innerHeight - 8 ? Math.max(8, c.top - hgt - 6) : below) + 'px';
    };

    const paintSelection = () => {
      if (!menu) return;
      [...menu.querySelectorAll('li')].forEach((li, i) => {
        li.setAttribute('aria-selected', String(i === index));
        if (i === index) li.scrollIntoView({ block: 'nearest' });
      });
    };

    const render = (view: EditorView, st: SlashState) => {
      const q = st.query.toLowerCase();
      shown = INSERTABLES.map((it) => ({ it, s: scoreInsertable(it, q) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.it);
      if (!shown.length) return hide();
      if (!menu) {
        menu = h('div', { class: 'pop slash-menu', role: 'listbox', 'aria-label': 'Insert block' });
        menu.addEventListener('mousedown', (e) => e.preventDefault()); // keep the caret in the document
        (view.dom.closest('.ed') ?? document.body).append(menu);
      }
      const next = shown.map((s) => s.id).join();
      if (next !== sig) {
        sig = next;
        index = 0;
        const ul = h('ul', { class: 'slash-list' });
        shown.forEach((it, i) =>
          ul.append(
            h(
              'li',
              {
                role: 'option',
                onmousemove: () => {
                  if (index !== i) {
                    index = i;
                    paintSelection();
                  }
                },
                onclick: () => choose(view, it),
              },
              h('span', { class: 'si', html: svg(it.icon) }),
              h('span', { class: 'sl' }, it.label),
              h('span', { class: 'sh' }, it.hint),
            ),
          ),
        );
        menu.replaceChildren(ul);
      }
      paintSelection();
      place(view, st);
    };

    return [
      new Plugin<SlashState>({
        key: slashKey,
        state: {
          init: () => OFF,
          apply(tr, prev, _old, state) {
            const dismiss = tr.getMeta(slashKey) as { dismiss: number } | undefined;
            const dismissed = dismiss ? dismiss.dismiss : prev.dismissed;
            if (!store.get().slashMenu) return { ...OFF, dismissed };
            const sel = state.selection;
            if (!sel.empty) return { ...OFF, dismissed };
            const $from = sel.$from;
            if (!$from.parent.isTextblock || $from.parent.type.spec.code) return { ...OFF, dismissed };
            const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
            const m = /(?:^|\s)\/([\w-]{0,20})$/.exec(before);
            if (!m) return { ...OFF, dismissed: -1 };
            const from = sel.from - m[1].length - 1;
            if (dismissed === from) return { ...OFF, dismissed };
            return { active: true, from, to: sel.from, query: m[1], dismissed };
          },
        },
        view(view) {
          lastView = view;
          const onScroll = () => {
            const st = slashKey.getState(view.state);
            if (st?.active && menu && !menu.hidden) place(view, st);
          };
          window.addEventListener('scroll', onScroll, true);
          return {
            update(v) {
              lastView = v;
              const st = slashKey.getState(v.state);
              if (!st?.active) return hide();
              render(v, st);
            },
            destroy() {
              window.removeEventListener('scroll', onScroll, true);
              menu?.remove();
              menu = null;
            },
          };
        },
        props: {
          handleKeyDown(view, e) {
            const st = slashKey.getState(view.state);
            if (!st?.active || !shown.length || !menu || menu.hidden) return false;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              index = (index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
              paintSelection();
            } else if (e.key === 'Enter' || e.key === 'Tab') {
              choose(view, shown[index]);
            } else if (e.key === 'Escape') {
              view.dispatch(view.state.tr.setMeta(slashKey, { dismiss: st.from }));
              hide();
            } else return false;
            e.preventDefault();
            return true;
          },
          // Clicking elsewhere closes it.
          handleDOMEvents: {
            blur: () => {
              hide();
              return false;
            },
            focus: () => {
              if (lastView) {
                const st = slashKey.getState(lastView.state);
                if (st?.active) render(lastView, st);
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});
