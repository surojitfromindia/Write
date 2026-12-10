// 240px outline: H1s at the top level, H2/H3 hanging off a 1px guide line.
import type { WriteApp } from '../app';
import { debounce, h } from '../lib/dom';
import { activeSection, goToSection, headings as collectHeadings, type Section as Heading } from '../lib/headings';
import { notes, stem, type Backlink } from '../lib/notes';

export function Outline(app: WriteApp) {
  const count = h('span', { class: 'count' }, '0');
  const nav = h('nav', { class: 'outline-nav', 'aria-label': 'Document outline' });
  // Notes in the open folder that link here with [[…]].
  const linkCount = h('span', { class: 'count' }, '0');
  const linkList = h('div', { class: 'bl-list', role: 'list' });
  const backlinks = h(
    'section',
    { class: 'backlinks', 'aria-label': 'Linked from', hidden: true },
    h('div', { class: 'ol-head' }, h('span', { class: 'overline' }, 'Linked from'), linkCount),
    linkList,
  );
  const el = h(
    'aside',
    { class: 'outline', 'aria-label': 'Outline' },
    h('div', { class: 'ol-head' }, h('span', { class: 'overline' }, 'Outline'), count),
    nav,
    backlinks,
    h('div', { class: 'spacer' }),
    h(
      'div',
      { class: 'hints' },
      h('span', {}, 'Shortcuts'),
      h('span', {}, h('kbd', {}, 'Ctrl'), ' ', h('kbd', {}, '/'), ' all commands'),
      h('span', {}, h('kbd', {}, 'F11'), ' focus mode'),
    ),
  );

  let headings: Heading[] = [];
  let links: HTMLAnchorElement[] = [];
  let sig = '';

  const collect = () => collectHeadings(app);
  const go = (hd: Heading) => goToSection(app, hd);

  const render = () => {
    const next = collect();
    const nextSig = next.map((x) => `${x.level}:${x.pos}:${x.text}`).join('|');
    if (nextSig === sig) return;
    sig = nextSig;
    headings = next;
    count.textContent = String(headings.length);
    nav.replaceChildren();
    links = [];
    if (!headings.length) {
      nav.append(h('p', { class: 'empty' }, 'Headings you add appear here.'));
      return;
    }
    let group: HTMLElement | null = null;
    headings.forEach((hd, i) => {
      const a = h('a', {
        class: `ol h${hd.level}`,
        href: '#',
        title: hd.text,
        onclick: (e: Event) => {
          e.preventDefault();
          go(hd);
        },
      });
      links[i] = a;
      if (hd.level === 1) {
        a.textContent = hd.text;
        nav.append(a);
        group = null;
      } else {
        a.append(h('span', { class: 'tick', 'aria-hidden': 'true' }), h('span', { class: 't' }, hd.text));
        if (!group) {
          group = h('div', { class: 'group' });
          nav.append(group);
        }
        group.append(a);
      }
    });
    highlight();
  };

  /** The heading in view is the last one above the middle of the document area. */
  const highlight = () => {
    if (!headings.length) return;
    const active = activeSection(app, headings);
    links.forEach((a, i) => {
      a.classList.toggle('active', i === active);
      if (i === active) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
  };

  const refresh = debounce(render, 150);

  /** The [[…]] in a backlink's line that points here, to find it once the note opens. */
  const linkText = (b: Backlink, me: string) => {
    for (const m of b.text.matchAll(/\[\[([^[\]\n]+?)\]\]/g)) {
      if (notes.resolve(m[1].split('|')[0].split('#')[0], b.note.path)?.path === me) return m[0];
    }
    return `[[${stem(me)}`;
  };

  let linkSig = '';
  const renderLinks = () => {
    const me = app.active?.path ?? null;
    const inFolder = !!me && !!notes.noteAt(me);
    backlinks.hidden = !inFolder;
    if (!inFolder) {
      linkSig = '';
      return;
    }
    const list = notes.backlinks(me);
    const sig = me + '|' + list.map((b) => `${b.note.path}:${b.line}:${b.text}`).join('|');
    if (sig === linkSig) return;
    linkSig = sig;
    linkCount.textContent = String(list.length);
    linkList.replaceChildren();
    if (!list.length) {
      linkList.append(h('p', { class: 'empty' }, notes.loading ? 'Reading the folder…' : `No notes link here yet. Type [[${stem(me!)}]] in another note.`));
      return;
    }
    for (const b of list) {
      const query = linkText(b, me!);
      linkList.append(
        h(
          'button',
          {
            type: 'button',
            class: 'bl',
            role: 'listitem',
            title: `${b.note.rel}, line ${b.line}`,
            onclick: () =>
              void app
                .openPath(b.note.path)
                .then(() => app.hooks.openFindWith(query, false))
                .catch(() => {}),
          },
          h('span', { class: 'bl-name' }, stem(b.note.path)),
          h('span', { class: 'bl-text' }, b.text),
        ),
      );
    }
  };
  notes.on(renderLinks);
  app.onTabs(renderLinks);
  app.onScroll(() => requestAnimationFrame(highlight));
  window.addEventListener('resize', () => requestAnimationFrame(highlight));

  return {
    el,
    update: () => {
      if (!sig) render();
      else refresh();
      renderLinks();
    },
    highlight,
  };
}
