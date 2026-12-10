// Version history: snapshots taken on save (kept in the app's data folder).
// Pick one on the left, read it on the right, restore it into the editor.
import { generateHTML, generateJSON } from '@tiptap/core';
import type { WriteApp } from '../app';
import { api, errText, type VersionInfo } from '../lib/backend';
import { escapeHtml, h, toast } from '../lib/dom';
import { keys } from '../lib/platform';
import { formatOf, store } from '../lib/state';
import { closeButton, modal } from './Dialog';

function when(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })}, ${time}`;
}

/** Renders a saved file as sanitized, schema-checked HTML for the preview. */
function previewHtml(app: WriteApp, contents: string, path: string): string {
  const exts = app.editor.extensionManager.extensions;
  const format = formatOf(path);
  let html: string;
  if (format === 'txt') {
    html = contents
      .replace(/\r\n?/g, '\n')
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  } else if (format === 'md') {
    const md = (app.editor.storage as unknown as { markdown: { parser: { parse(s: string): string } } }).markdown;
    html = md.parser.parse(contents);
  } else {
    const doc = new DOMParser().parseFromString(contents, 'text/html');
    html = doc.body.innerHTML;
  }
  // Round-trip through the editor's schema: drops scripts, handlers and unknown markup.
  const clean = generateHTML(generateJSON(html, exts), exts);
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  // Images are not loaded in the preview; show their description instead.
  tpl.content.querySelectorAll('img').forEach((img) => {
    const alt = img.getAttribute('alt') || 'Image';
    img.replaceWith(Object.assign(document.createElement('p'), { className: 'hist-img', textContent: `[${alt}]` }));
  });
  return tpl.innerHTML;
}

export async function openHistory(app: WriteApp) {
  const path = store.get().path;
  if (!path) {
    toast('Save the document to start its version history');
    return;
  }
  let versions: VersionInfo[];
  try {
    versions = await api.listVersions(path);
  } catch (e) {
    toast(errText(e));
    return;
  }
  if (!versions.length) {
    toast('No saved versions yet. A version is kept each time you save.');
    return;
  }

  let selected = 0;
  let contents: string | null = null;
  let restore: string | null = null;

  modal(
    (close) => {
      const list = h('div', { class: 'hist-list', role: 'listbox', 'aria-label': 'Saved versions', tabindex: '0' });
      const preview = h('div', { class: 'hist-preview scroll', tabindex: '0', 'aria-label': 'Version preview' });
      const body = h('div', { class: 'ProseMirror hist-doc' });
      preview.append(body);
      const restoreBtn = h('button', { type: 'button', class: 'btn cta', disabled: true }, 'Restore this version');

      const items = versions.map((v, i) =>
        h(
          'div',
          {
            class: 'hist-item',
            role: 'option',
            id: `ver-${v.id}`,
            'aria-selected': 'false',
            onclick: () => select(i),
          },
          h('span', { class: 't' }, i === 0 ? `${when(v.at)} · Latest` : when(v.at)),
          h('span', { class: 'm' }, `${v.words.toLocaleString()} ${v.words === 1 ? 'word' : 'words'}`),
        ),
      );
      list.append(...items);

      let token = 0;
      async function select(i: number) {
        selected = Math.max(0, Math.min(versions.length - 1, i));
        items.forEach((el, j) => el.setAttribute('aria-selected', String(j === selected)));
        list.setAttribute('aria-activedescendant', items[selected].id);
        items[selected].scrollIntoView({ block: 'nearest' });
        const mine = ++token;
        contents = null;
        restoreBtn.disabled = true;
        body.replaceChildren(h('p', { class: 'hist-empty' }, 'Loading…'));
        try {
          const text = await api.readVersion(path!, versions[selected].id);
          if (mine !== token) return;
          contents = text;
          body.innerHTML = previewHtml(app, text, path!);
          preview.scrollTop = 0;
          restoreBtn.disabled = false;
        } catch (e) {
          if (mine === token) body.replaceChildren(h('p', { class: 'hist-empty' }, errText(e)));
        }
      }

      list.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') void select(selected + 1);
        else if (e.key === 'ArrowUp') void select(selected - 1);
        else if (e.key === 'Home') void select(0);
        else if (e.key === 'End') void select(versions.length - 1);
        else if (e.key === 'Enter' && contents != null) restoreBtn.click();
        else return;
        e.preventDefault();
      });
      restoreBtn.addEventListener('click', () => {
        if (contents == null) return;
        restore = contents;
        close();
      });

      void select(0);
      setTimeout(() => list.focus());
      return h(
        'div',
        { class: 'dialog history' },
        h('h2', {}, 'Version history'),
        closeButton(close),
        h('div', { class: 'hist-body' }, list, preview),
        h(
          'div',
          { class: 'actions' },
          h('span', { class: 'hist-note' }, keys('Restoring is one edit: Ctrl+Z brings back the current text.')),
          h('button', { type: 'button', class: 'btn secondary', onclick: close }, 'Cancel'),
          restoreBtn,
        ),
      );
    },
    {
      label: 'Version history',
      onClose: () => {
        if (restore != null) app.restoreVersion(restore);
        else app.editor.commands.focus();
      },
    },
  );
}
