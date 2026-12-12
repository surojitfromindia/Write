// Link cards: a web address pasted on an empty line becomes a card with the page's icon,
// title, description and site. In Markdown a card is the bare address in angle brackets on a
// line of its own (<https://…>), so the file stays readable anywhere; "Show as link" turns it
// back into ordinary linked text.
import { mergeAttributes, Node as TNode } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { openMenu } from '../components/Menu';
import { api, inTauri, openExternal } from './backend';
import { svg } from './icons';

export interface LinkMeta {
  title: string;
  description: string;
  site: string;
  icon: string;
}

const CACHE = 'write.linkmeta';
const CACHE_MAX = 300;
const URL_RE = /^https?:\/\/[^\s<>"]+$/i;

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

function readCache(): Record<string, LinkMeta & { at: number }> {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
function writeCache(url: string, meta: LinkMeta) {
  const c = readCache();
  c[url] = { ...meta, at: Date.now() };
  const keys = Object.keys(c).sort((a, b) => c[a].at - c[b].at);
  for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_MAX))) delete c[k];
  try {
    localStorage.setItem(CACHE, JSON.stringify(c));
  } catch {
    /* storage full: previews just load again next time */
  }
}

const inflight = new Map<string, Promise<LinkMeta>>();

/** The card details for `url`: cached, fetched (desktop app), or just the site name. */
export function linkMeta(url: string): Promise<LinkMeta> {
  const hit = readCache()[url];
  if (hit) return Promise.resolve(hit);
  const fallback: LinkMeta = { title: host(url), description: '', site: host(url), icon: '' };
  if (!inTauri) return Promise.resolve(fallback);
  let p = inflight.get(url);
  if (p) return p;
  p = (async () => {
    try {
      const page = await api.fetchPage(url);
      const doc = new DOMParser().parseFromString(page.html, 'text/html');
      const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content?.trim() ?? '';
      const title = meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]') || doc.title.trim() || host(url);
      const description = meta('meta[property="og:description"]') || meta('meta[name="description"]') || meta('meta[name="twitter:description"]');
      const site = meta('meta[property="og:site_name"]') || host(page.url);
      const icons = [...doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')];
      // Prefer a small PNG or SVG over a big touch icon.
      icons.sort((a, b) => score(b) - score(a));
      let iconHref = icons[0]?.getAttribute('href') ?? '/favicon.ico';
      try {
        iconHref = new URL(iconHref, page.url).href;
      } catch {
        iconHref = '';
      }
      let icon = '';
      if (iconHref) icon = await api.fetchIcon(iconHref).catch(() => '');
      const out: LinkMeta = { title: clip(title, 140), description: clip(description, 240), site: clip(site, 60), icon };
      writeCache(url, out);
      return out;
    } catch {
      return fallback;
    } finally {
      inflight.delete(url);
    }
  })();
  inflight.set(url, p);
  return p;
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
function score(l: HTMLLinkElement): number {
  const sizes = l.getAttribute('sizes') ?? '';
  const type = l.getAttribute('type') ?? l.getAttribute('href') ?? '';
  let s = 0;
  if (/svg/.test(type)) s += 3;
  if (/png/.test(type)) s += 2;
  if (/\b(32|48|64)x/.test(sizes)) s += 2;
  if (l.rel === 'apple-touch-icon') s -= 1;
  return s;
}

export const LinkCard = TNode.create({
  name: 'linkCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      href: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-link-card') || el.querySelector('a')?.getAttribute('href') || '',
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-link-card]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-link-card': node.attrs.href, class: 'link-card' }), ['a', { href: node.attrs.href }, node.attrs.href]];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { write(s: string): void; closeBlock(n: PMNode): void }, node: PMNode) {
          state.write(`<${node.attrs.href}>`);
          state.closeBlock(node);
        },
        parse: {
          // A paragraph holding nothing but an address shown as itself (<https://…>) is a card.
          updateDOM(root: HTMLElement) {
            root.querySelectorAll('p').forEach((p) => {
              if (p.childNodes.length !== 1) return;
              const a = p.firstChild as HTMLElement;
              if (a.nodeName !== 'A') return;
              const href = a.getAttribute('href') ?? '';
              if (!URL_RE.test(href) || a.textContent !== href) return;
              const card = document.createElement('div');
              card.setAttribute('data-link-card', href);
              p.replaceWith(card);
            });
          },
        },
      },
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let cur = node;
      const dom = document.createElement('div');
      dom.className = 'link-card';
      dom.contentEditable = 'false';
      const icon = document.createElement('span');
      icon.className = 'lc-icon';
      const body = document.createElement('span');
      body.className = 'lc-body';
      const title = document.createElement('span');
      title.className = 'lc-title';
      const desc = document.createElement('span');
      desc.className = 'lc-desc';
      const site = document.createElement('span');
      site.className = 'lc-site';
      body.append(title, desc, site);
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'ib lc-more';
      more.title = 'Card options';
      more.setAttribute('aria-label', 'Card options');
      more.innerHTML = svg('more');
      dom.append(icon, body, more);

      const paint = (href: string) => {
        dom.classList.add('loading');
        title.textContent = host(href);
        desc.textContent = '';
        site.textContent = host(href);
        icon.innerHTML = svg('link');
        void linkMeta(href).then((m) => {
          if (cur.attrs.href !== href) return;
          dom.classList.remove('loading');
          title.textContent = m.title;
          desc.textContent = m.description;
          desc.hidden = !m.description;
          site.textContent = m.site === host(href) ? host(href) : `${m.site} · ${host(href)}`;
          if (m.icon) {
            const img = document.createElement('img');
            img.src = m.icon;
            img.alt = '';
            img.onerror = () => (icon.innerHTML = svg('link'));
            icon.replaceChildren(img);
          }
        });
      };
      paint(node.attrs.href);

      const open = () => {
        openExternal(cur.attrs.href);
      };
      body.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey) open();
      });
      body.title = 'Ctrl+click to open';
      more.addEventListener('mousedown', (e) => e.preventDefault());
      more.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos == null) return;
        openMenu(
          more,
          [
            { label: 'Open link', icon: 'link', run: open },
            { label: 'Copy address', icon: 'copy', run: () => void navigator.clipboard?.writeText(cur.attrs.href) },
            {
              label: 'Show as link',
              icon: 'pilcrow',
              run: () => {
                const at = getPos();
                if (at == null) return;
                const { schema } = editor.state;
                const text = readCache()[cur.attrs.href]?.title || cur.attrs.href.replace(/^https?:\/\//i, '');
                const link = schema.marks.link.create({ href: cur.attrs.href });
                const para = schema.nodes.paragraph.create(null, schema.text(text, [link]));
                editor.view.dispatch(editor.state.tr.replaceWith(at, at + cur.nodeSize, para));
                editor.commands.focus();
              },
            },
            { sep: true },
            {
              label: 'Remove',
              icon: 'trash',
              run: () => {
                const at = getPos();
                if (at == null) return;
                editor.view.dispatch(editor.state.tr.delete(at, at + cur.nodeSize));
                editor.commands.focus();
              },
            },
          ],
          { label: 'Link card', align: 'end', minWidth: 180 },
        );
      });

      return {
        dom,
        update: (n) => {
          if (n.type !== node.type) return false;
          const changed = n.attrs.href !== cur.attrs.href;
          cur = n;
          if (changed) paint(n.attrs.href);
          return true;
        },
        stopEvent: (e) => more.contains(e.target as Node),
        ignoreMutation: () => true,
      };
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('linkCardPaste'),
        props: {
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain')?.trim() ?? '';
            if (!URL_RE.test(text) || event.clipboardData?.files.length) return false;
            const { $from, empty } = view.state.selection;
            // Only on an empty top-level paragraph: inside a sentence a pasted address stays a link.
            if (!empty || $from.depth !== 1 || $from.parent.type.name !== 'paragraph' || $from.parent.content.size) return false;
            const at = $from.before(1);
            const card = view.state.schema.nodes.linkCard.create({ href: text });
            const tr = view.state.tr.replaceWith(at, at + $from.parent.nodeSize, card);
            // A fresh line after the card, so writing carries on below it.
            const after = at + card.nodeSize;
            if (after >= tr.doc.content.size || tr.doc.resolve(after).nodeAfter?.type.name !== 'paragraph') {
              tr.insert(after, view.state.schema.nodes.paragraph.create());
            }
            tr.setSelection(TextSelection.create(tr.doc, after + 1));
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
