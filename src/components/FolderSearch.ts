// "Find in folder": search every note (.md, .txt, .html) in a folder you choose.
import type { WriteApp } from '../app';
import { api, errText, inTauri, type SearchHit, type SearchResult } from '../lib/backend';
import { debounce, h, setPressed } from '../lib/dom';
import { svg } from '../lib/icons';
import { fileName } from '../lib/state';
import { notes } from '../lib/notes';
import { closeButton, modal } from './Dialog';
import { emptyState } from '../lib/empty';

// Kept for the session: the picked folder stays searchable until Write quits.
let lastFolder: string | null = null;
let lastQuery = '';

function highlight(text: string, q: string, cs: boolean): (Node | string)[] {
  const hay = cs ? text : text.toLowerCase();
  const needle = cs ? q : q.toLowerCase();
  const out: (Node | string)[] = [];
  let at = 0;
  for (let i = hay.indexOf(needle); i !== -1 && needle; i = hay.indexOf(needle, at)) {
    if (i > at) out.push(text.slice(at, i));
    out.push(h('mark', {}, text.slice(i, i + needle.length)));
    at = i + needle.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** The part of a path below `root`, with forward slashes. */
function relative(path: string, root: string): string {
  const norm = (s: string) => s.replace(/\\/g, '/');
  const p = norm(path);
  const r = norm(root).replace(/\/$/, '') + '/';
  return p.toLowerCase().startsWith(r.toLowerCase()) ? p.slice(r.length) : p;
}

export function openFolderSearch(app: WriteApp) {
  // The folder open in the sidebar is the one to search, unless another was picked.
  if (!lastFolder && notes.folder) lastFolder = notes.folder;
  let opened: { path: string; query: string; cs: boolean } | null = null;
  modal(
    (close) => {
      let cs = false;
      let seq = 0;
      const folderLabel = h('span', { class: 'fs-folder', title: lastFolder ?? '' }, lastFolder ?? 'No folder chosen');
      const query = h('input', { class: 'field', type: 'text', placeholder: 'Find in every note in the folder', 'aria-label': 'Search text', value: lastQuery, spellcheck: 'false', autofocus: true });
      const caseBtn = h('button', { class: 'ib', type: 'button', 'aria-label': 'Match case', title: 'Match case', 'aria-pressed': 'false', html: svg('caseSensitive') });
      const status = h('div', { class: 'fs-status', 'aria-live': 'polite' });
      const results = h('div', { class: 'fs-results', role: 'list', 'aria-label': 'Results' });

      const open = (hit: SearchHit) => {
        opened = { path: hit.path, query: query.value.trim(), cs };
        close();
      };

      const render = (res: SearchResult, q: string) => {
        results.replaceChildren();
        const byFile = new Map<string, SearchHit[]>();
        for (const hit of res.hits) byFile.set(hit.path, [...(byFile.get(hit.path) ?? []), hit]);
        for (const [path, hits] of byFile) {
          const rel = relative(path, lastFolder ?? '');
          const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
          results.append(
            h(
              'section',
              { class: 'fs-file', role: 'listitem' },
              h('h3', {}, h('span', { class: 'n' }, fileName(path) ?? rel), dir ? h('span', { class: 'd' }, dir) : null, h('span', { class: 'c' }, String(hits.length))),
              hits.map((hit) =>
                h(
                  'button',
                  { type: 'button', class: 'fs-hit', onclick: () => open(hit) },
                  h('span', { class: 'ln' }, String(hit.line)),
                  h('span', { class: 'tx' }, highlight(hit.text, q, cs)),
                ),
              ),
            ),
          );
        }
        const n = res.hits.length;
        if (!n) results.replaceChildren(emptyState('search', 'Nothing found. Try fewer words, or turn off Match case.'));
        status.textContent = n
          ? `${n}${res.truncated ? '+' : ''} ${n === 1 ? 'match' : 'matches'} in ${res.files} ${res.files === 1 ? 'file' : 'files'}${res.truncated ? ' (showing the first ones)' : ''}`
          : `No matches in ${res.scanned} ${res.scanned === 1 ? 'file' : 'files'}`;
      };

      const run = async () => {
        const q = query.value.trim();
        lastQuery = query.value;
        const mine = ++seq;
        if (!lastFolder) {
          status.textContent = 'Choose a folder to search.';
          return;
        }
        if (!q) {
          results.replaceChildren();
          status.textContent = '';
          return;
        }
        status.textContent = 'Searching…';
        try {
          const res = await api.searchFolder(lastFolder, q, cs);
          if (mine === seq) render(res, q);
        } catch (e) {
          if (mine === seq) {
            results.replaceChildren();
            status.textContent = errText(e);
          }
        }
      };
      const later = debounce(() => void run(), 250);

      const choose = async () => {
        try {
          const f = await api.pickFolder(app.active.path);
          if (!f) return;
          lastFolder = f;
          folderLabel.textContent = f;
          folderLabel.title = f;
          await run();
        } catch (e) {
          status.textContent = inTauri ? errText(e) : 'Searching a folder works in the desktop app.';
        }
        query.focus();
      };

      query.addEventListener('input', later);
      query.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          later.cancel();
          void run();
        }
      });
      caseBtn.addEventListener('click', () => {
        cs = !cs;
        setPressed(caseBtn, cs);
        void run();
      });
      status.textContent = lastFolder ? '' : 'Choose a folder to search.';
      if (lastFolder && lastQuery) queueMicrotask(() => void run());

      return h(
        'div',
        { class: 'dialog folder-search' },
        h('h2', {}, 'Find in folder'),
        closeButton(close),
        h(
          'div',
          { class: 'fs-bar' },
          h('span', { class: 'fs-icon', html: svg('folderSearch') }),
          folderLabel,
          h('button', { type: 'button', class: 'btn secondary', onclick: () => void choose() }, lastFolder ? 'Change…' : 'Choose folder…'),
        ),
        h('div', { class: 'fs-query' }, h('div', { class: 'field find-field' }, query, caseBtn)),
        status,
        results,
      );
    },
    {
      label: 'Find in folder',
      cls: 'fs',
      onClose: () => {
        const target = opened;
        if (!target) return app.editor.commands.focus();
        void app
          .openPath(target.path)
          .then(() => app.hooks.openFindWith(target.query, target.cs))
          .catch(() => {});
      },
    },
  );
}
