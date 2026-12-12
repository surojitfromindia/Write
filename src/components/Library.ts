// The library view of the sidebar (while the library is the open folder): a Today
// button, each journal with a month calendar and its latest entries, then notebooks
// and books with their pages and chapters. Nothing here asks for a file name.
import type { WriteApp } from '../app';
import type { Collection, CollectionKind, Note } from '../lib/backend';
import { h } from '../lib/dom';
import { svg } from '../lib/icons';
import { formatDate, isoDate, KIND_ICON, KIND_LABEL, library, parseDate } from '../lib/library';
import { notes, stem } from '../lib/notes';
import { samePath } from '../lib/tabs';
import { ask } from './Dialog';
import { openMenu, type MenuItem } from './Menu';
import { promptText } from './Prompt';
import { emptyState } from '../lib/empty';
import { docBadge } from '../lib/docmeta';
import { notePreview } from '../lib/notePreview';

const SHUT_KEY = 'write.libraryShut';
const RECENT_ENTRIES = 5;

const shut = new Set<string>(JSON.parse(localStorage.getItem(SHUT_KEY) ?? '[]') as string[]);
const saveShut = () => localStorage.setItem(SHUT_KEY, JSON.stringify([...shut]));
/** The month each journal's calendar shows: "2026-12". */
const months = new Map<string, string>();
const showAll = new Set<string>();

// ── Actions shared with the menus and the command palette ──

export async function newCollection(app: WriteApp, kind: CollectionKind) {
  const title = await promptText({
    title: `New ${KIND_LABEL[kind].toLowerCase()}`,
    label: 'Name',
    placeholder: kind === 'journal' ? 'Dream diary' : kind === 'notebook' ? 'Ideas' : 'My novel',
    confirm: 'Create',
  });
  if (!title?.trim()) return;
  const c = await library.create(kind, title.trim());
  if (!c) return;
  shut.delete(c.dir);
  saveShut();
  app.toggleSidebar(true);
  await library.newEntry(app, c);
}

/** A new page in the notebook or book the open document belongs to (or asks to make one). */
export async function newPageHere(app: WriteApp) {
  const c = library.collectionOf(app.active.path);
  if (c && c.kind !== 'journal') return library.newEntry(app, c);
  const target = [...library.byKind('notebook'), ...library.byKind('book')][0];
  if (target) return library.newEntry(app, target);
  return newCollection(app, 'notebook');
}

async function renameCollection(app: WriteApp, c: Collection) {
  const title = await promptText({ title: `Rename ${KIND_LABEL[c.kind].toLowerCase()}`, label: 'Name', value: c.title, confirm: 'Rename' });
  if (title?.trim() && title.trim() !== c.title) await library.rename(app, c, title.trim());
}

async function trashCollection(app: WriteApp, c: Collection) {
  const n = library.entries(c).length;
  const choice = await ask({
    title: `Move “${c.title}” to the trash?`,
    body: `${n ? `Its ${n} ${n === 1 ? 'entry goes' : 'entries go'}` : 'It goes'} to the .trash folder inside the library, where you can still get ${n === 1 ? 'it' : 'them'} back.`,
    buttons: [
      { id: 'cancel', label: 'Cancel' },
      { id: 'trash', label: 'Move to trash', primary: true },
    ],
  });
  if (choice === 'trash') await library.trash(app, c.dir, `“${c.title}”`);
}

// ── The view ──

export interface LibraryHost {
  /** Lets the sidebar mark the open document's row. */
  register(path: string, row: HTMLElement): void;
  rerender(): void;
}

export function libraryView(app: WriteApp, host: LibraryHost): Node[] {
  const out: Node[] = [];
  const open = (n: Note) => void app.openPath(n.path).catch(() => {});

  const smallBtn = (icon: string, label: string, run: () => void) =>
    h('button', {
      type: 'button',
      class: 'ib lib-add',
      'aria-label': label,
      title: label,
      html: svg(icon),
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        run();
      },
    });

  const header = (label: string, ...actions: HTMLElement[]) =>
    h('div', { class: 'sb-sec-h lib-h' }, h('span', { class: 'overline' }, label), h('span', { class: 'lib-acts' }, ...actions));

  const entryMenu = (n: Note, anchor: HTMLElement, c: Collection) => {
    const pinned = notes.isPinned(n.path);
    const what = c.kind === 'journal' ? 'entry' : c.kind === 'book' ? 'chapter' : 'page';
    const items: MenuItem[] = [
      { label: 'Open', icon: 'fileText', run: () => open(n) },
      {
        label: 'Open in split view',
        icon: 'columns',
        run: () =>
          void app
            .openPath(n.path)
            .then(() => (app.paneOf(app.active) === app.panes[0] ? app.moveToOtherPane() : undefined))
            .catch(() => {}),
      },
      { label: pinned ? 'Unpin' : 'Pin', icon: 'pin', run: () => void notes.setPinned(n.path, !pinned) },
      { label: 'Copy link', icon: 'link', run: () => void navigator.clipboard.writeText(`[[${stem(n.path)}]]`).catch(() => {}) },
      { label: 'Show in folder', icon: 'folderOpen', run: () => library.reveal(n.path) },
      { sep: true },
      { label: `Move ${what} to trash`, icon: 'trash', run: () => void library.trash(app, n.path, `“${library.titleOf(n.path)}”`) },
    ];
    openMenu(anchor, items, { label: library.titleOf(n.path), minWidth: 220 });
  };

  const collectionMenu = (c: Collection, anchor: HTMLElement) => {
    const items: MenuItem[] = [
      c.kind === 'journal'
        ? { label: 'Today’s entry', icon: 'sunrise', run: () => void library.openToday(app, c) }
        : { label: c.kind === 'book' ? 'New chapter' : 'New page', icon: 'filePlus', run: () => void library.newEntry(app, c) },
      ...(c.kind === 'book' ? [{ label: 'Compile into one document', icon: 'fileDown', run: () => void library.compileBook(app, c) } as MenuItem] : []),
      { label: 'Rename…', icon: 'pen', run: () => void renameCollection(app, c) },
      { label: 'Show in folder', icon: 'folderOpen', run: () => library.reveal(c.dir) },
    ];
    // The default journal is where "Today" writes; it stays.
    if (c !== library.defaultJournal()) items.push({ sep: true }, { label: 'Move to trash…', icon: 'trash', run: () => void trashCollection(app, c) });
    openMenu(anchor, items, { label: c.title, minWidth: 220 });
  };

  const entryRow = (n: Note, c: Collection, depth: number, label: string, extra?: HTMLElement | null) => {
    // Journal rows are named by their date already; the preview adds the opening words and tags.
    const prev = notePreview(n, { date: c.kind !== 'journal' });
    const badge = docBadge(n.path);
    const row: HTMLElement = h(
      'button',
      {
        type: 'button',
        class: 'sb-row sb-file lib-entry' + (prev ? ' with-prev' : ''),
        style: `--depth:${depth}`,
        title: label,
        onclick: () => open(n),
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          entryMenu(n, row, c);
        },
      },
      badge ? h('span', { class: 'i' }, badge) : (extra ?? h('span', { class: 'i', html: svg('fileText') })),
      h('span', { class: 'n' }, label),
      notes.isPinned(n.path) ? h('span', { class: 'pin', title: 'Pinned', html: svg('pin') }) : null,
      prev,
    );
    host.register(n.path, row);
    return row;
  };

  /** A notebook or book row that folds its pages away. */
  const collectionRow = (c: Collection, count: number) => {
    const isShut = shut.has(c.dir);
    const toggle = () => {
      if (!shut.delete(c.dir)) shut.add(c.dir);
      saveShut();
      host.rerender();
    };
    const row: HTMLElement = h(
      'div',
      {
        class: 'sb-row sb-dir lib-coll',
        role: 'button',
        tabindex: '0',
        'aria-expanded': String(!isShut),
        title: c.title,
        onclick: toggle,
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ' || (e.key === 'ArrowRight' && isShut) || (e.key === 'ArrowLeft' && !isShut)) {
            e.preventDefault();
            e.stopPropagation();
            toggle();
          }
        },
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          collectionMenu(c, row);
        },
      },
      h('span', { class: 'chev', html: svg('chevronRight') }),
      h('span', { class: 'i', html: svg(KIND_ICON[c.kind]) }),
      h('span', { class: 'n' }, c.title),
      isShut && count ? h('span', { class: 'c' }, String(count)) : null,
      h(
        'span',
        { class: 'lib-acts' },
        smallBtn('plus', c.kind === 'book' ? `New chapter in ${c.title}` : `New page in ${c.title}`, () => void library.newEntry(app, c)),
        smallBtn('more', `${c.title} actions`, () => collectionMenu(c, row)),
      ),
    );
    return row;
  };

  // ── Today ──
  const today = isoDate();
  const journal = library.defaultJournal();
  if (journal) {
    const row: HTMLElement = h(
      'button',
      {
        type: 'button',
        class: 'lib-today',
        title: 'Open today’s journal entry (Ctrl+J)',
        onclick: () => void library.openToday(app),
      },
      h('span', { class: 'i', html: svg('sunrise') }),
      h('span', { class: 'n' }, 'Today'),
      h('span', { class: 'd' }, formatDate(today)),
    );
    out.push(row);
  }

  // ── Journals ──
  for (const c of library.byKind('journal')) {
    const entries = library.entries(c);
    const dates = new Set(entries.map((n) => stem(n.path)));
    const activeDate = library.collectionOf(app.active.path) === c ? library.entryDate(app.active.path) : null;
    const month = months.get(c.dir) ?? (activeDate ?? today).slice(0, 7);
    const first = parseDate(`${month}-01`)!;
    const step = (by: number) => {
      const d = new Date(first.getFullYear(), first.getMonth() + by, 1);
      months.set(c.dir, isoDate(d).slice(0, 7));
      host.rerender();
    };
    const navBtn = (icon: string, label: string, by: number) =>
      h('button', { type: 'button', class: 'ib lib-cal-nav', 'aria-label': label, title: label, html: svg(icon), onclick: () => step(by) });

    // Monday-first weeks.
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const cells: HTMLElement[] = [];
    for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'lib-day pad' }));
    for (let d = 1; d <= days; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const has = dates.has(iso);
      const future = iso > today;
      cells.push(
        h(
          'button',
          {
            type: 'button',
            class: ['lib-day', has && 'has', iso === today && 'today', iso === activeDate && 'on'].filter(Boolean).join(' '),
            disabled: future,
            'aria-label': `${formatDate(iso, true)}${has ? ', has an entry' : ''}`,
            'aria-current': iso === activeDate ? 'date' : undefined,
            title: formatDate(iso, true),
            onclick: () => void library.openDate(app, c, iso),
          },
          String(d),
        ),
      );
    }
    const monthName = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const cal = h(
      'div',
      { class: 'lib-cal' },
      h(
        'div',
        { class: 'lib-cal-h' },
        navBtn('chevronRight', 'Previous month', -1),
        h(
          'button',
          {
            type: 'button',
            class: 'lib-cal-m',
            title: 'Back to this month',
            onclick: () => {
              months.delete(c.dir);
              host.rerender();
            },
          },
          monthName,
        ),
        navBtn('chevronRight', 'Next month', 1),
      ),
      h('div', { class: 'lib-week', 'aria-hidden': 'true' }, ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => h('span', {}, x))),
      h('div', { class: 'lib-days' }, ...cells),
    );

    const list = showAll.has(c.dir) ? entries : entries.slice(0, RECENT_ENTRIES);
    const more =
      entries.length > RECENT_ENTRIES
        ? h(
            'button',
            {
              type: 'button',
              class: 'lib-more',
              onclick: () => {
                if (!showAll.delete(c.dir)) showAll.add(c.dir);
                host.rerender();
              },
            },
            showAll.has(c.dir) ? 'Show fewer' : `Show all ${entries.length}`,
          )
        : null;
    const head: HTMLElement = header(c.title, smallBtn('more', `${c.title} actions`, () => collectionMenu(c, head)));
    out.push(
      h(
        'section',
        { class: 'sb-sec lib-sec', 'aria-label': c.title },
        head,
        cal,
        ...list.map((n) => entryRow(n, c, 0, formatDate(stem(n.path)), h('span', { class: 'i', html: svg('calendar') }))),
        entries.length ? null : emptyState('entries', 'No entries yet. Pick a day, or start with today.', 'sb-empty-state'),
        more,
      ),
    );
  }

  // ── Notebooks and books ──
  for (const kind of ['notebook', 'book'] as const) {
    const list = library.byKind(kind);
    const plural = kind === 'notebook' ? 'Notebooks' : 'Books';
    const body: Node[] = [];
    for (const c of list) {
      const entries = library.entries(c);
      body.push(collectionRow(c, entries.length));
      if (shut.has(c.dir)) continue;
      const kids = h('div', { class: 'sb-kids lib-kids', role: 'group' });
      entries.forEach((n, i) => {
        const label = library.titleOf(n.path);
        if (kind === 'book') {
          const row = entryRow(n, c, 1, label, h('span', { class: 'lib-num' }, `${i + 1}`));
          makeDraggable(row, n, c, entries);
          kids.append(row);
        } else kids.append(entryRow(n, c, 1, label));
      });
      if (!entries.length) {
        kids.append(
          h(
            'button',
            { type: 'button', class: 'sb-row lib-start', style: '--depth:1', onclick: () => void library.newEntry(app, c) },
            h('span', { class: 'i', html: svg('plus') }),
            h('span', { class: 'n' }, kind === 'book' ? 'Write the first chapter' : 'Write the first page'),
          ),
        );
      }
      body.push(kids);
    }
    if (!list.length) {
      body.push(
        h(
          'button',
          { type: 'button', class: 'sb-row lib-start', onclick: () => void newCollection(app, kind) },
          h('span', { class: 'i', html: svg('plus') }),
          h('span', { class: 'n' }, kind === 'notebook' ? 'Start a notebook' : 'Start a book'),
        ),
      );
    }
    out.push(
      h(
        'section',
        { class: 'sb-sec lib-sec', 'aria-label': plural },
        header(plural, smallBtn('plus', `New ${KIND_LABEL[kind].toLowerCase()}`, () => void newCollection(app, kind))),
        ...body,
      ),
    );
  }

  return out;

  /** Book chapters: drag a row above or below another to reorder. */
  function makeDraggable(row: HTMLElement, n: Note, c: Collection, all: Note[]) {
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/x-write-chapter', n.path);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
      dragged = { path: n.path, dir: c.dir };
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      dragged = null;
    });
    row.addEventListener('dragover', (e) => {
      if (!dragged || dragged.dir !== c.dir || samePath(dragged.path, n.path)) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      row.classList.toggle('drop-before', !after);
      row.classList.toggle('drop-after', after);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
    row.addEventListener('drop', (e) => {
      const after = row.classList.contains('drop-after');
      row.classList.remove('drop-before', 'drop-after');
      if (!dragged || dragged.dir !== c.dir) return;
      e.preventDefault();
      const from = dragged.path;
      const paths = all.map((x) => x.path).filter((p) => !samePath(p, from));
      const at = paths.findIndex((p) => samePath(p, n.path));
      paths.splice(after ? at + 1 : at, 0, from);
      void library.reorder(c, paths);
    });
  }
}

let dragged: { path: string; dir: string } | null = null;
