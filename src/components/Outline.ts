// 240px outline: H1s at the top level, H2/H3 hanging off a 1px guide line.
import type { WriteApp } from '../app';
import { debounce, h } from '../lib/dom';
import { activeSection, goToSection, headings as collectHeadings, type Section as Heading } from '../lib/headings';
import { notes, stem, type Backlink } from '../lib/notes';
import { emptyState } from '../lib/empty';

/** Counts launches (once per window); the shortcut hints show for the first few only. */
const HINT_LAUNCHES = 5;
function showHints(): boolean {
  try {
    const n = Number(localStorage.getItem('write.launches') ?? '0') + 1;
    localStorage.setItem('write.launches', String(n));
    return n <= HINT_LAUNCHES;
  } catch {
    return false;
  }
}

/** Words under each heading, down to the next heading of the same or a higher level. */
function sectionWords(app: WriteApp, list: Heading[]): number[] {
  const blocks: { pos: number; level: number; words: number }[] = [];
  app.editor.state.doc.forEach((node, pos) => {
    const level = node.type.name === 'heading' ? node.attrs.level : 0;
    const words = level ? 0 : (node.textBetween(0, node.content.size, ' ', ' ').match(/\S+/g)?.length ?? 0);
    blocks.push({ pos, level, words });
  });
  return list.map((hd) => {
    const i = blocks.findIndex((b) => b.pos === hd.pos);
    let n = 0;
    for (let j = i + 1; j < blocks.length && !(blocks[j].level && blocks[j].level <= hd.level); j++) n += blocks[j].words;
    return n;
  });
}
const short = (n: number) => (n < 1000 ? String(n) : (n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '') + 'k');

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
    // A nudge for new users only: gone after the first few launches.
    showHints()
      ? h(
          'div',
          { class: 'hints' },
          h('span', {}, 'All commands', h('kbd', {}, 'Ctrl+/')),
          h('span', {}, 'Focus mode', h('kbd', {}, 'F11')),
        )
      : null,
  );

  let headings: Heading[] = [];
  let links: HTMLAnchorElement[] = [];
  let sig = '\u0000'; // never a real signature, so the first render (even an empty one) runs

  const collect = () => collectHeadings(app);
  const go = (hd: Heading) => goToSection(app, hd);

  const render = () => {
    const next = collect();
    const counts = sectionWords(app, next);
    const nextSig = next.map((x, i) => `${x.level}:${x.pos}:${x.text}:${counts[i]}`).join('|');
    if (nextSig === sig) return;
    sig = nextSig;
    headings = next;
    count.textContent = String(headings.length);
    nav.replaceChildren();
    links = [];
    if (!headings.length) {
      nav.append(emptyState('outline', 'Headings you add appear here.'));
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
      const wc = h('span', { class: 'wc', title: `${counts[i].toLocaleString()} words in this section` }, counts[i] ? short(counts[i]) : '');
      a.title = `${hd.text} · ${counts[i].toLocaleString()} ${counts[i] === 1 ? 'word' : 'words'}`;
      if (hd.level === 1) {
        a.append(h('span', { class: 't' }, hd.text), wc);
        nav.append(a);
        group = null;
      } else {
        a.append(h('span', { class: 'tick', 'aria-hidden': 'true' }), h('span', { class: 't' }, hd.text), wc);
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
      linkList.append(emptyState('links', notes.loading ? 'Reading the folder…' : `No notes link here yet. Type [[${stem(me!)}]] in another note.`));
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
      if (!sig || sig === '\u0000') render();
      else refresh();
      renderLinks();
    },
    highlight,
  };
}
