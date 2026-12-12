// Ctrl/⌘+P quick switcher: fuzzy-search open tabs, pinned and recent documents,
// and every note in the open folder by name. Enter opens; Shift+Enter opens it in
// split view. With a folder open and no match, Enter creates a note of that name.
import type { WriteApp } from '../app';
import { api } from '../lib/backend';
import { h } from '../lib/dom';
import { emptyState } from '../lib/empty';
import { fuzzy, highlighted } from '../lib/fuzzy';
import { svg, type IconName } from '../lib/icons';
import { notes, stem } from '../lib/notes';
import { keys } from '../lib/platform';
import { samePath } from '../lib/tabs';
import { modal } from './Dialog';

interface Item {
  path: string;
  name: string;
  /** Folder shown after the name (inside the open folder, or the full folder). */
  where: string;
  kind: 'open' | 'pinned' | 'recent' | 'note';
  /** Earlier = more relevant when nothing is typed. */
  rank: number;
}

const KIND_ICON: Record<Item['kind'], IconName> = { open: 'fileText', pinned: 'pin', recent: 'history', note: 'fileText' };
const KIND_LABEL: Record<Item['kind'], string> = { open: 'Open', pinned: 'Pinned', recent: 'Recent', note: '' };

function where(path: string): string {
  const n = notes.noteAt(path);
  if (n) return n.rel.includes('/') ? n.rel.slice(0, n.rel.lastIndexOf('/')) : '';
  const dir = path.replace(/[\\/][^\\/]*$/, '');
  return dir.replace(/^\/Users\/[^/]+/, '~');
}

async function gather(app: WriteApp): Promise<Item[]> {
  const recent = await api.recentFiles().catch(() => [] as string[]);
  const items: Item[] = [];
  const add = (path: string, kind: Item['kind']) => {
    if (items.some((i) => samePath(i.path, path))) return;
    items.push({ path, name: stem(path), where: where(path), kind, rank: items.length });
  };
  // Open tabs (the one you are in goes last: you rarely switch to it).
  const open = app.allTabs().filter((t) => t.path && t !== app.active);
  for (const t of open) add(t.path!, 'open');
  for (const p of notes.pins) add(p, 'pinned');
  for (const p of recent) add(p, 'recent');
  for (const n of [...notes.notes].sort((a, b) => b.modified - a.modified)) add(n.path, 'note');
  if (app.active.path) add(app.active.path, 'open');
  return items;
}

export function openQuickSwitcher(app: WriteApp) {
  let all: Item[] = [];
  let shown: { item: Item; at: number[] }[] = [];
  let index = 0;
  let chosen: { item?: Item; create?: string; split: boolean } | null = null;

  modal(
    (close) => {
      const list = h('ul', { class: 'palette-list switcher-list', role: 'listbox', id: 'switcher-list', 'aria-label': 'Documents' });
      const input = h('input', {
        class: 'field',
        type: 'text',
        placeholder: notes.folder ? 'Find a document or note by name' : 'Find an open or recent document by name',
        'aria-label': 'Document name',
        role: 'combobox',
        'aria-expanded': 'true',
        'aria-controls': 'switcher-list',
        spellcheck: 'false',
        autofocus: true,
      });
      const hint = h('div', { class: 'switcher-hint' });

      const canCreate = () => !!notes.folder && input.value.trim().length > 0 && !/[<>:"|?*]/.test(input.value);

      const filter = () => {
        const q = input.value.trim();
        if (!q) {
          shown = all.slice(0, 60).map((item) => ({ item, at: [] }));
        } else {
          shown = all
            .map((item) => {
              const byName = fuzzy(item.name, q);
              // Typing a folder ("ideas/plan") also matches against the path inside the folder.
              const byPath = q.includes('/') ? fuzzy(`${item.where}/${item.name}`, q) : null;
              const score = Math.max(byName?.score ?? -Infinity, (byPath?.score ?? -Infinity) - 50);
              return { item, at: byName?.at ?? [], score };
            })
            .filter((x) => x.score > -Infinity)
            .sort((a, b) => b.score - a.score || a.item.rank - b.item.rank)
            .slice(0, 60);
        }
        index = 0;
        render();
      };

      const render = () => {
        list.replaceChildren();
        shown.forEach(({ item, at }, i) => {
          const badge = KIND_LABEL[item.kind];
          list.append(
            h(
              'li',
              {
                role: 'option',
                id: `qs-${i}`,
                title: item.path,
                onmousemove: () => {
                  if (index !== i) {
                    index = i;
                    sync();
                  }
                },
                onclick: (e: MouseEvent) => {
                  chosen = { item, split: e.shiftKey };
                  close();
                },
              },
              h('span', { html: svg(KIND_ICON[item.kind]), style: 'display:flex' }),
              h('span', { class: 'lbl' }, h('span', { class: 'qs-name' }, highlighted(item.name, at)), item.where ? h('span', { class: 'qs-where' }, item.where) : null),
              badge ? h('span', { class: 'qs-badge' }, badge) : null,
            ),
          );
        });
        if (canCreate() && !shown.some((s) => s.item.name.toLowerCase() === input.value.trim().toLowerCase())) {
          const i = shown.length;
          list.append(
            h(
              'li',
              {
                role: 'option',
                id: `qs-${i}`,
                class: 'qs-create',
                onmousemove: () => {
                  if (index !== i) {
                    index = i;
                    sync();
                  }
                },
                onclick: () => {
                  chosen = { create: input.value.trim(), split: false };
                  close();
                },
              },
              h('span', { html: svg('filePlus'), style: 'display:flex' }),
              h('span', { class: 'lbl' }, `Create note “${input.value.trim()}”`),
            ),
          );
        }
        if (!list.children.length) {
          list.append(
            h(
              'li',
              { class: 'none', role: 'option', 'aria-disabled': 'true' },
              emptyState(input.value.trim() ? 'search' : 'folder', input.value.trim() ? 'No matching documents' : notes.folder ? 'This folder has no notes yet' : 'Open a document or a folder to see it here'),
            ),
          );
        }
        hint.textContent = keys(`Enter to open · Shift+Enter in split view${notes.folder ? '' : ' · Ctrl+Shift+O to open a folder'}`);
        sync();
      };

      const sync = () => {
        [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
        input.setAttribute('aria-activedescendant', `qs-${index}`);
        (list.children[index] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
      };

      input.addEventListener('input', filter);
      input.addEventListener('keydown', (e) => {
        const n = list.querySelectorAll('li:not(.none)').length;
        if (e.key === 'ArrowDown') index = Math.min(n - 1, index + 1);
        else if (e.key === 'ArrowUp') index = Math.max(0, index - 1);
        else if (e.key === 'Enter') {
          const hit = shown[index];
          if (hit) chosen = { item: hit.item, split: e.shiftKey };
          else if (index === shown.length && canCreate()) chosen = { create: input.value.trim(), split: e.shiftKey };
          close();
        } else return;
        e.preventDefault();
        sync();
      });

      void gather(app).then((items) => {
        all = items;
        filter();
      });
      render();
      return h('div', { class: 'palette switcher' }, input, list, hint);
    },
    {
      label: 'Quick open',
      onClose: () => {
        const c = chosen;
        if (!c) return void app.editor.commands.focus();
        setTimeout(async () => {
          let path = c.item?.path ?? null;
          if (c.create) path = await notes.create(c.create, app.active.path);
          if (!path) return;
          try {
            await app.openPath(path);
            if (c.split && (!app.split || app.paneOf(app.active) === app.panes[0])) await app.moveToOtherPane();
          } catch {
            /* toast already shown */
          }
        });
      },
    },
  );
}
