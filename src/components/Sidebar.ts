// The folder sidebar (only while a folder is open). From the top: the folder's
// name (a menu), a filter box, then sections styled like the outline — Pinned,
// Notes (the folder as a tree) and Tags (chips; picking one narrows Notes).
// Arrow keys move through the rows; the right edge drags to resize.
import type { WriteApp } from '../app';
import type { Note } from '../lib/backend';
import { h } from '../lib/dom';
import { fuzzy, highlighted } from '../lib/fuzzy';
import { svg } from '../lib/icons';
import { library } from '../lib/library';
import { notes, stem } from '../lib/notes';
import { isMac } from '../lib/platform';
import { fileName, store } from '../lib/state';
import { samePath } from '../lib/tabs';
import { openMenu } from './Menu';
import { promptText } from './Prompt';
import { libraryView, newCollection, newPageHere } from './Library';
import { emptyState, type EmptyKind } from '../lib/empty';
import { docBadge, docMeta } from '../lib/docmeta';
import { notePreview, previewsOn, setPreviews } from '../lib/notePreview';

interface Dir {
  name: string;
  path: string;
  dirs: Map<string, Dir>;
  files: Note[];
}

const WIDTH_KEY = 'write.sidebarWidth';
const TAGS_KEY = 'write.sidebarTags';
const MIN_W = 176;
const MAX_W = 420;
const DEFAULT_W = 240;

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
/** A note's name in lists: journal entries by their date. */
const titleOf = (n: Note) => (library.has(n.path) ? library.titleOf(n.path) : stem(n.path));
const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

export function Sidebar(app: WriteApp) {
  const collapsed = new Set<string>();
  const rows = new Map<string, HTMLElement>();
  let query = '';
  let tagsOpen = localStorage.getItem(TAGS_KEY) !== '0';

  const ib = (icon: Parameters<typeof svg>[0], label: string, onclick: (e: MouseEvent) => void, kbd?: string) =>
    h('button', {
      class: 'ib sb-btn',
      type: 'button',
      'aria-label': label,
      title: kbd ? `${label} (${kbd})` : label,
      html: svg(icon),
      onclick,
    });

  // ── Header: folder switcher + actions ──
  const name = h('span', { class: 'n' });
  const folderIcon = h('span', { class: 'i', html: svg('folder') });
  const folderBtn: HTMLButtonElement = h(
    'button',
    { type: 'button', class: 'sb-folder', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => folderMenu() },
    folderIcon,
    name,
    h('span', { class: 'v', html: svg('chevronDown') }),
  );
  const head = h(
    'div',
    { class: 'sb-head' },
    folderBtn,
    ib('filePlus', 'New', (e) => (library.isHome() ? newMenu(e.currentTarget as HTMLElement) : void newNote(''))),
    ib('panelLeft', 'Hide sidebar', () => app.toggleSidebar(false), isMac ? '⇧⌘E' : 'Ctrl+Shift+E'),
  );

  // ── Filter ──
  const input: HTMLInputElement = h('input', {
    class: 'bare',
    type: 'text',
    placeholder: 'Filter notes',
    'aria-label': 'Filter notes by name',
    spellcheck: false,
    autocomplete: 'off',
    oninput: () => {
      query = input.value.trim();
      clearBtn.hidden = !input.value;
      render();
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusRow(0);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        (list.querySelector('.sb-file') as HTMLElement | null)?.click();
      } else if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        e.stopPropagation();
        clearFilter();
      }
    },
  });
  const clearBtn = h('button', {
    type: 'button',
    class: 'sb-clear',
    'aria-label': 'Clear filter',
    hidden: true,
    html: svg('x'),
    onclick: () => {
      clearFilter();
      input.focus();
    },
  });
  const filterBox = h('div', { class: 'sb-search' }, h('span', { class: 'i', html: svg('search') }), input, clearBtn);
  const clearFilter = () => {
    input.value = '';
    query = '';
    clearBtn.hidden = true;
    render();
  };

  const list = h('nav', { class: 'sb-list scroll', 'aria-label': 'Notes in the folder', onkeydown: (e: KeyboardEvent) => onListKey(e) });
  const grip = h('div', {
    class: 'sb-grip',
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': 'Resize sidebar',
    title: 'Drag to resize · double-click to reset',
  });

  const el = h('aside', { class: 'sidebar', 'aria-label': 'Folder' }, head, filterBox, list, grip);

  // ── Width ──
  const setWidth = (px: number, save = true) => {
    const w = Math.round(Math.min(MAX_W, Math.max(MIN_W, px)));
    el.style.width = `${w}px`;
    if (save) localStorage.setItem(WIDTH_KEY, String(w));
  };
  setWidth(Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_W, false);
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = el.getBoundingClientRect().width;
    const rtl = getComputedStyle(el).direction === 'rtl';
    el.classList.add('resizing');
    const move = (m: PointerEvent) => setWidth(w0 + (rtl ? x0 - m.clientX : m.clientX - x0));
    const up = () => {
      el.classList.remove('resizing');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => setWidth(DEFAULT_W));

  // ── Rows ──
  const open = (n: Note) => void app.openPath(n.path).catch(() => {});

  const fileMenu = (n: Note, anchor: HTMLElement) => {
    const pinned = notes.isPinned(n.path);
    openMenu(
      anchor,
      [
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
        {
          label: 'Copy link',
          icon: 'link',
          run: () => void navigator.clipboard.writeText(`[[${stem(n.path)}]]`).catch(() => {}),
        },
      ],
      { label: fileName(n.path) ?? 'Note', minWidth: 200 },
    );
  };

  const dirMenu = (d: Dir, anchor: HTMLElement) => {
    const shut = collapsed.has(d.path);
    openMenu(
      anchor,
      [
        { label: 'New note here…', icon: 'filePlus', run: () => void newNote(d.path) },
        { label: shut ? 'Expand' : 'Collapse', icon: 'chevronRight', run: () => toggleDir(d.path) },
        { label: 'Collapse all', icon: 'listTree', run: () => collapseAll() },
      ],
      { label: d.name, minWidth: 200 },
    );
  };

  /** One note. `hit` highlights the matched letters; `showDir` adds its folder. */
  const fileRow = (n: Note, depth: number, opts: { showDir?: boolean; hit?: number[]; key?: boolean } = {}) => {
    const dir = dirOf(n.rel);
    const title = titleOf(n);
    const prev = opts.hit ? null : notePreview(n);
    const badge = docBadge(n.path);
    const row: HTMLElement = h(
      'button',
      {
        type: 'button',
        class: 'sb-row sb-file' + (prev ? ' with-prev' : ''),
        style: `--depth:${depth}`,
        title: n.rel,
        onclick: () => open(n),
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          fileMenu(n, row);
        },
      },
      badge ? h('span', { class: 'i' }, badge) : h('span', { class: 'i', html: svg('fileText') }),
      h('span', { class: 'n' }, ...(opts.hit ? highlighted(title, opts.hit) : [title])),
      opts.showDir && dir ? h('span', { class: 'd' }, dir) : null,
      !opts.showDir && notes.isPinned(n.path) ? h('span', { class: 'pin', title: 'Pinned', html: svg('pin') }) : null,
      prev,
    );
    if (opts.key !== false) rows.set(n.path.toLowerCase(), row);
    return row;
  };

  const section = (label: string, count: string | null, ...kids: (Node | null)[]) =>
    h(
      'section',
      { class: 'sb-sec', 'aria-label': label },
      h('div', { class: 'sb-sec-h' }, h('span', { class: 'overline' }, label), count === null ? null : h('span', { class: 'count' }, count)),
      ...kids,
    );

  const tree = (from: Note[]): Dir => {
    const root: Dir = { name: '', path: '', dirs: new Map(), files: [] };
    for (const n of from) {
      let d = root;
      for (const p of n.rel.split('/').slice(0, -1)) {
        const path = d.path ? `${d.path}/${p}` : p;
        if (!d.dirs.has(p)) d.dirs.set(p, { name: p, path, dirs: new Map(), files: [] });
        d = d.dirs.get(p)!;
      }
      d.files.push(n);
    }
    return root;
  };
  const size = (d: Dir): number => d.files.length + [...d.dirs.values()].reduce((s, x) => s + size(x), 0);

  const toggleDir = (path: string) => {
    if (!collapsed.delete(path)) collapsed.add(path);
    render();
    (list.querySelector(`.sb-dir[data-path="${CSS.escape(path)}"]`) as HTMLElement | null)?.focus();
  };
  const collapseAll = () => {
    const walk = (d: Dir) => d.dirs.forEach((x) => (collapsed.add(x.path), walk(x)));
    walk(tree(notes.notes));
    render();
  };

  const renderDir = (d: Dir, depth: number, into: HTMLElement) => {
    for (const sub of [...d.dirs.values()].sort((a, b) => byName(a.name, b.name))) {
      const shut = collapsed.has(sub.path);
      const head: HTMLElement = h(
        'button',
        {
          type: 'button',
          class: 'sb-row sb-dir',
          style: `--depth:${depth}`,
          'data-path': sub.path,
          'aria-expanded': String(!shut),
          title: sub.path,
          onclick: () => toggleDir(sub.path),
          oncontextmenu: (e: MouseEvent) => {
            e.preventDefault();
            dirMenu(sub, head);
          },
        },
        h('span', { class: 'chev', html: svg('chevronRight') }),
        h('span', { class: 'i', html: svg(shut ? 'folder' : 'folderOpen') }),
        h('span', { class: 'n' }, sub.name),
        shut ? h('span', { class: 'c' }, String(size(sub))) : null,
      );
      into.append(head);
      if (!shut) {
        const kids = h('div', { class: 'sb-kids', role: 'group', style: `--depth:${depth}` });
        renderDir(sub, depth + 1, kids);
        into.append(kids);
      }
    }
    for (const n of [...d.files].sort((a, b) => byName(stem(a.path), stem(b.path)))) into.append(fileRow(n, depth));
  };

  const empty = (text: string, kind: EmptyKind = 'folder') => emptyState(kind, text, 'sb-empty-state');

  const render = () => {
    app.root.classList.toggle('has-folder', !!notes.folder);
    rows.clear();
    if (!notes.folder) {
      list.replaceChildren();
      return;
    }
    const home = library.isHome();
    name.textContent = home ? 'Library' : (fileName(notes.folder.replace(/[\\/]+$/, '')) ?? notes.folder);
    folderIcon.innerHTML = svg(home ? 'library' : 'folder');
    folderBtn.title = notes.folder;
    input.placeholder = home ? 'Filter the library' : 'Filter notes';
    el.classList.toggle('is-library', home);
    const out: Node[] = [];

    if (query) {
      // Flat, ranked matches on the note's name (or its path once a / is typed).
      const byPath = query.includes('/');
      const hits = notes.notes
        .map((n) => {
          const m = fuzzy(byPath ? n.rel : titleOf(n), query);
          return m && { n, at: byPath ? undefined : m.at, score: m.score };
        })
        .filter((x): x is NonNullable<typeof x> => !!x)
        .sort((a, b) => b.score - a.score || b.n.modified - a.n.modified)
        .slice(0, 200);
      out.push(
        section(
          'Matches',
          String(hits.length),
          ...(hits.length ? hits.map((x) => fileRow(x.n, 0, { showDir: true, hit: x.at })) : [empty(`No note matches “${query}”.`, 'search')]),
        ),
      );
    } else {
      // Pinned notes from this folder.
      const pinned = notes.pins.map((p) => notes.noteAt(p)).filter((n): n is Note => !!n);
      if (pinned.length && !notes.tag) {
        out.push(section('Pinned', null, ...pinned.map((n) => fileRow(n, 0, { showDir: true, key: false }))));
      }

      if (notes.tag) {
        const tagged = notes.withTag(notes.tag).sort((a, b) => b.modified - a.modified);
        const chip = h(
          'button',
          { type: 'button', class: 'sb-chip on', title: 'Show all notes', onclick: () => notes.setTag(null) },
          h('span', { class: 't' }, '#' + notes.tag),
          h('span', { class: 'x', html: svg('x') }),
        );
        out.push(
          section(
            'Tagged',
            String(tagged.length),
            h('div', { class: 'sb-chips' }, chip),
            ...(tagged.length ? tagged.map((n) => fileRow(n, 0, { showDir: true })) : [empty(`No notes tagged #${notes.tag}.`, 'tag')]),
          ),
        );
      } else if (home) {
        out.push(...libraryView(app, { register: (p, row) => rows.set(p.toLowerCase(), row), rerender: () => render() }));
      } else {
        const n = notes.notes.length;
        const body = h('div', { class: 'sb-tree' });
        if (!n) body.append(empty(notes.loading ? 'Reading the folder…' : 'No notes here yet.'));
        renderDir(tree(notes.notes), 0, body);
        out.push(section('Notes', n ? `${n}${notes.truncated ? '+' : ''}` : null, body));
      }

      // Tags as chips, under a header that folds them away.
      const tags = notes.tags();
      if (tags.length) {
        const toggle = h(
          'button',
          {
            type: 'button',
            class: 'sb-sec-h sb-fold',
            'aria-expanded': String(tagsOpen),
            onclick: () => {
              tagsOpen = !tagsOpen;
              localStorage.setItem(TAGS_KEY, tagsOpen ? '1' : '0');
              render();
              (list.querySelector('.sb-fold') as HTMLElement | null)?.focus();
            },
          },
          h('span', { class: 'overline' }, 'Tags'),
          h('span', { class: 'chev', html: svg('chevronRight') }),
          h('span', { class: 'count' }, String(tags.length)),
        );
        const chips = tagsOpen
          ? h(
              'div',
              { class: 'sb-chips' },
              ...tags.map((t) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'sb-chip' + (notes.tag === t.tag ? ' on' : ''),
                    'aria-pressed': String(notes.tag === t.tag),
                    title: `${t.notes.length} ${t.notes.length === 1 ? 'note' : 'notes'}`,
                    onclick: () => notes.setTag(notes.tag === t.tag ? null : t.tag),
                  },
                  h('span', { class: 't' }, '#' + t.label),
                  h('span', { class: 'c' }, String(t.notes.length)),
                ),
              ),
            )
          : null;
        out.push(h('section', { class: 'sb-sec sb-tags', 'aria-label': 'Tags' }, toggle, chips));
      }
    }

    list.replaceChildren(...out);
    highlight();
  };

  /** Marks the open document's row and unfolds the folders above it. */
  let lastActive = '';
  const highlight = () => {
    const path = app.active?.path ?? '';
    for (const [p, row] of rows) {
      const on = samePath(p, path);
      row.classList.toggle('active', on);
      if (on) row.setAttribute('aria-current', 'page');
      else row.removeAttribute('aria-current');
    }
    const key = path.toLowerCase();
    if (key && key !== lastActive) {
      lastActive = key;
      const note = notes.noteAt(path);
      if (note && !query && !notes.tag) {
        const parts = dirOf(note.rel).split('/').filter(Boolean);
        let opened = false;
        for (let i = 1; i <= parts.length; i++) opened = collapsed.delete(parts.slice(0, i).join('/')) || opened;
        if (opened) return render();
      }
      rows.get(key)?.scrollIntoView({ block: 'nearest' });
    }
  };

  // ── Keyboard: ↑/↓ move, ←/→ fold, Home/End ──
  const focusable = () => [...list.querySelectorAll<HTMLElement>('.sb-row, .sb-fold, .sb-chip')];
  const focusRow = (i: number) => {
    const all = focusable();
    all[Math.max(0, Math.min(all.length - 1, i))]?.focus();
  };
  const onListKey = (e: KeyboardEvent) => {
    const all = focusable();
    const cur = document.activeElement as HTMLElement;
    const i = all.indexOf(cur);
    if (i < 0) return;
    const dirPath = cur.dataset.path;
    switch (e.key) {
      case 'ArrowDown':
        focusRow(i + 1);
        break;
      case 'ArrowUp':
        if (i === 0) input.focus();
        else focusRow(i - 1);
        break;
      case 'Home':
        focusRow(0);
        break;
      case 'End':
        focusRow(all.length - 1);
        break;
      case 'ArrowRight':
        if (dirPath === undefined) return;
        if (collapsed.has(dirPath)) toggleDir(dirPath);
        else focusRow(i + 1);
        break;
      case 'ArrowLeft': {
        if (dirPath !== undefined && !collapsed.has(dirPath)) {
          toggleDir(dirPath);
          break;
        }
        // Up to the folder that holds this row.
        const parent = cur.parentElement?.closest('.sb-kids')?.previousElementSibling as HTMLElement | null | undefined;
        if (!parent?.classList.contains('sb-dir')) return;
        parent.focus();
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  // ── Actions ──
  async function newNote(dir: string) {
    const name = await promptText({
      title: dir ? `New note in ${dir}` : 'New note',
      label: 'Name',
      placeholder: 'Meeting notes',
      confirm: 'Create',
    });
    const clean = name?.trim();
    if (!clean) return;
    // A folder picked from the tree wins; otherwise the note goes next to the open one.
    const path = await notes.create(dir ? `${dir}/${clean}` : clean, dir ? null : app.active.path);
    if (path) await app.openPath(path).catch(() => {});
  }

  function newMenu(anchor: HTMLElement) {
    const c = library.collectionOf(app.active.path);
    openMenu(
      anchor,
      [
        { label: 'Today’s journal entry', icon: 'sunrise', kbd: 'Ctrl+J', run: () => void library.openToday(app) },
        ...(c && c.kind !== 'journal' ? [{ label: c.kind === 'book' ? `New chapter in ${c.title}` : `New page in ${c.title}`, icon: 'filePlus', kbd: 'Ctrl+Shift+J', run: () => void newPageHere(app) }] : []),
        { sep: true },
        { label: 'New notebook…', icon: 'notebook', run: () => void newCollection(app, 'notebook') },
        { label: 'New book…', icon: 'book', run: () => void newCollection(app, 'book') },
        { label: 'New journal…', icon: 'calendar', run: () => void newCollection(app, 'journal') },
      ],
      { label: 'New', minWidth: 240 },
    );
  }

  function folderMenu() {
    if (library.isHome()) {
      openMenu(
        folderBtn,
        [
          { label: 'Today’s journal entry', icon: 'sunrise', kbd: 'Ctrl+J', run: () => void library.openToday(app) },
          { label: 'New notebook…', icon: 'notebook', run: () => void newCollection(app, 'notebook') },
          { label: 'New book…', icon: 'book', run: () => void newCollection(app, 'book') },
          { label: 'New journal…', icon: 'calendar', run: () => void newCollection(app, 'journal') },
          { sep: true },
          { label: 'Find in library…', icon: 'folderSearch', kbd: 'Ctrl+Shift+F', run: () => app.hooks.openFolderSearch() },
          { label: 'Show library in folder', icon: 'folderOpen', run: () => library.reveal() },
          { label: 'Reload', icon: 'refresh', run: () => void library.refresh().then(() => notes.refresh()) },
          { label: previewsOn() ? 'Hide note previews' : 'Show note previews', icon: 'fileText', run: () => (setPreviews(!previewsOn()), render()) },
          { sep: true },
          { label: 'Open a folder…', icon: 'folder', kbd: 'Ctrl+Shift+O', run: () => void app.openFolder() },
          { label: 'Hide sidebar', icon: 'panelLeft', kbd: 'Ctrl+Shift+E', run: () => app.toggleSidebar(false) },
        ],
        { label: 'Library actions', minWidth: 240 },
      );
      return;
    }
    openMenu(
      folderBtn,
      [
        { label: 'New note…', icon: 'filePlus', run: () => void newNote('') },
        { label: 'Find in folder…', icon: 'folderSearch', kbd: 'Ctrl+Shift+F', run: () => app.hooks.openFolderSearch() },
        { label: 'Reload folder', icon: 'refresh', run: () => void notes.refresh() },
        { label: 'Collapse all folders', icon: 'listTree', run: () => collapseAll() },
        { label: previewsOn() ? 'Hide note previews' : 'Show note previews', icon: 'fileText', run: () => (setPreviews(!previewsOn()), render()) },
        { sep: true },
        { label: 'Open another folder…', icon: 'folderOpen', kbd: 'Ctrl+Shift+O', run: () => void app.openFolder() },
        { label: 'Hide sidebar', icon: 'panelLeft', kbd: 'Ctrl+Shift+E', run: () => app.toggleSidebar(false) },
        library.root
          ? { label: 'Back to library', icon: 'library', run: () => void notes.close() }
          : { label: 'Close folder', icon: 'x', run: () => void notes.close() },
      ],
      { label: 'Folder actions', minWidth: 240 },
    );
  }

  notes.on(render);
  library.on(render);
  docMeta.on(render);
  app.onTabs(highlight);
  store.on((_s, c) => {
    if (c.has('path')) highlight();
  });
  render();
  return { el, render, focusFilter: () => input.focus() };
}
