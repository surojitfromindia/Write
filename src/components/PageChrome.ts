// What sits around one pane's page rather than in the text:
//  · a reading-progress line along the top,
//  · marks on the scroll bar for headings, find results and comments,
//  · the current section's title, pinned at the top once its heading scrolls away,
//  · a soft band behind the line you are typing on (optional),
//  · the document's cover banner and icon above the title.
import type { Editor } from '@tiptap/core';
import type { WriteApp } from '../app';
import { api, errText } from '../lib/backend';
import { COVERS, DOC_COLOURS, docKey, docMeta, type DocMeta } from '../lib/docmeta';
import { debounce, h, toast } from '../lib/dom';
import { findKey, resolveImageSrc } from '../lib/extensions';
import { svg } from '../lib/icons';
import { store } from '../lib/state';
import { openMenu } from './Menu';

const EMOJI = (
  '📝 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🏷️ 📌 📎 ✏️ 🖋️ 🖊️ 💡 ✨ ⭐ 🌟 🔥 💭 💬 🗒️ 📅 🗓️ ⏰ ✅ ☑️ 🎯 🚀 ' +
  '🏁 🧭 🗺️ 🌍 🏠 🏡 🌱 🌿 🍀 🌸 🌻 🌙 ☀️ 🌧️ ❄️ 🌊 ⛰️ 🍎 🍋 ☕ 🍵 🍰 🎨 🎵 🎬 📷 🎮 🧩 🧪 🔬 💻 ⌨️ 🖥️ 📱 ' +
  '🔧 🛠️ ⚙️ 🔒 🔑 💼 📈 📊 💰 🧾 ✈️ 🚲 🏃 🧘 ❤️ 💛 💚 💙 💜 🖤 🤍 😀 🙂 😌 🤔 😎 🥳 🐱 🐶 🦊 🐝 🦋'
).split(' ');

export function PageChrome(app: WriteApp, main: HTMLElement, area: HTMLElement, paper: HTMLElement, editor: Editor) {
  const pane = () => app.panes.find((p) => p.area === area);
  const pathOf = () => {
    const t = pane()?.active;
    return t ? docKey(t) : null;
  };
  main.classList.add('has-chrome');

  // ── Reading progress ──
  const progress = h('div', { class: 'read-progress', 'aria-hidden': 'true' }, h('span', {}));
  // ── Scroll-bar marks ──
  const marks = h('div', { class: 'scroll-marks', 'aria-hidden': 'true' });
  // ── Sticky section title ──
  const sticky = h('button', { type: 'button', class: 'sticky-head', hidden: true, tabindex: '-1' });
  let stickyPos = -1;
  sticky.addEventListener('click', () => {
    const dom = editor.view.nodeDOM(stickyPos) as HTMLElement | null;
    if (!dom) return;
    area.scrollTop += dom.getBoundingClientRect().top - area.getBoundingClientRect().top - 24;
  });
  main.append(progress, marks, sticky);

  // ── Line highlight ──
  const glow = h('div', { class: 'line-glow', hidden: true, 'aria-hidden': 'true' });
  area.prepend(glow);

  const scrollable = () => area.scrollHeight > area.clientHeight + 24;

  const place = () => {
    // Lines up with the document area (the source view may sit beside it).
    const left = area.offsetLeft;
    progress.style.left = marks.style.left = left + 'px';
    progress.style.width = area.clientWidth + 'px';
    marks.style.left = left + area.offsetWidth - 9 + 'px';
    marks.style.height = area.clientHeight + 'px';
    // The band spans the page; its text lines up with the text column.
    const col = editor.view.dom.getBoundingClientRect();
    const a = area.getBoundingClientRect();
    sticky.style.left = left + 'px';
    sticky.style.width = area.clientWidth + 'px';
    sticky.style.paddingInlineStart = Math.max(0, col.left - a.left) + 'px';
    sticky.style.paddingInlineEnd = Math.max(0, a.left + area.clientWidth - col.right) + 'px';
  };

  const updateProgress = () => {
    const on = store.get().progressBar && scrollable();
    progress.hidden = !on;
    if (!on) return;
    const frac = area.scrollTop / Math.max(1, area.scrollHeight - area.clientHeight);
    (progress.firstChild as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0, frac)).toFixed(4)})`;
  };

  const updateSticky = () => {
    const top = area.getBoundingClientRect().top;
    let found: { text: string; pos: number } | null = null;
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name !== 'heading') return;
      const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
      if (dom && dom.getBoundingClientRect().bottom < top + 4) found = { text: node.textContent.trim(), pos };
    });
    const f = found as { text: string; pos: number } | null;
    sticky.hidden = !f || !f.text;
    if (!f) return;
    stickyPos = f.pos;
    if (sticky.textContent !== f.text) {
      sticky.textContent = f.text;
      sticky.title = `Back to “${f.text}”`;
    }
  };

  const updateMarks = () => {
    marks.replaceChildren();
    if (!scrollable()) return;
    const a = area.getBoundingClientRect();
    const track = area.clientHeight - 8;
    const add = (el: Element, cls: string) => {
      const r = el.getBoundingClientRect();
      const y = ((r.top - a.top + area.scrollTop) / area.scrollHeight) * track + 4;
      marks.append(h('span', { class: cls, style: `top:${y.toFixed(1)}px` }));
    };
    const root = editor.view.dom;
    root.querySelectorAll(':scope > h1, :scope > h2, :scope > h3').forEach((el) => add(el, 'mk-h ' + el.tagName.toLowerCase()));
    root.querySelectorAll('span[data-comment]').forEach((el) => add(el, 'mk-c'));
    root.querySelectorAll('.find-hit').forEach((el) => add(el, el.classList.contains('current') ? 'mk-f current' : 'mk-f'));
  };
  const marksSoon = debounce(updateMarks, 200);

  const updateGlow = () => {
    const sel = editor.state.selection;
    if (!store.get().lineGlow || !editor.isFocused || !sel.empty) {
      glow.hidden = true;
      return;
    }
    let c: { top: number; bottom: number };
    try {
      c = editor.view.coordsAtPos(sel.head);
    } catch {
      glow.hidden = true;
      return;
    }
    const a = area.getBoundingClientRect();
    // The text column, with a little room either side.
    const col = editor.view.dom.getBoundingClientRect();
    const pad = 12;
    glow.hidden = false;
    glow.style.top = c.top - a.top + area.scrollTop - 3 + 'px';
    glow.style.height = c.bottom - c.top + 6 + 'px';
    glow.style.left = col.left - a.left + area.scrollLeft - pad + 'px';
    glow.style.width = col.width + pad * 2 + 'px';
  };

  const onScroll = () => {
    updateProgress();
    updateSticky();
  };
  area.addEventListener('scroll', () => requestAnimationFrame(onScroll), { passive: true });
  /** The cover runs from the very top of the page area, edge to edge (the head is inside the zoomed sheet). */
  const placeCover = () => {
    if (!head.classList.contains('has-cover')) return;
    const z = store.get().zoom / 100 || 1;
    const a = area.getBoundingClientRect();
    const hr = head.getBoundingClientRect();
    head.style.setProperty('--cv-top', `${(a.top - area.scrollTop - hr.top) / z}px`);
    head.style.setProperty('--cv-left', `${(a.left - hr.left) / z}px`);
    head.style.setProperty('--cv-w', `${area.clientWidth / z}px`);
  };
  const all = () => {
    place();
    placeCover();
    updateProgress();
    updateSticky();
    updateMarks();
    updateGlow();
  };
  window.addEventListener('resize', () => requestAnimationFrame(all));
  new ResizeObserver(() => requestAnimationFrame(all)).observe(area);
  editor.on('transaction', ({ transaction }) => {
    updateGlow();
    if (transaction.docChanged || transaction.getMeta(findKey)) {
      requestAnimationFrame(() => {
        updateProgress();
        updateSticky();
      });
      marksSoon();
    }
  });
  // Find results arrive as decoration changes, not edits.
  new MutationObserver(marksSoon).observe(editor.view.dom, { subtree: true, attributes: true, attributeFilter: ['class'] });
  editor.on('focus', updateGlow);
  editor.on('blur', updateGlow);
  store.on((_s, c) => {
    if (c.has('progressBar') || c.has('lineGlow') || c.has('zoom') || c.has('pageWidth') || c.has('focus') || c.has('look')) requestAnimationFrame(all);
  });

  // ── Cover and icon ──
  const head = h('div', { class: 'doc-head', contenteditable: 'false' });
  paper.prepend(head);

  const iconPicker = (anchor: HTMLElement) => {
    const path = pathOf();
    if (!path) return;
    document.querySelector('.icon-pop')?.remove();
    const cur = docMeta.get(path);
    const close = () => {
      pop.remove();
      document.removeEventListener('mousedown', outside, true);
    };
    const outside = (e: MouseEvent) => {
      if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
    };
    const pick = (patch: Partial<DocMeta>) => {
      docMeta.set(path, patch);
      close();
      editor.commands.focus();
    };
    const pop = h(
      'div',
      { class: 'pop icon-pop', role: 'dialog', 'aria-label': 'Icon and colour', tabindex: '-1' },
      h('div', { class: 'overline' }, 'Icon'),
      h(
        'div',
        { class: 'emoji-grid' },
        EMOJI.map((e) => h('button', { type: 'button', class: e === cur.icon ? 'on' : '', 'aria-label': e, onclick: () => pick({ icon: e }) }, e)),
      ),
      h('div', { class: 'overline' }, 'Colour', h('span', { class: 'hint' }, 'for tabs and lists, if no icon')),
      h(
        'div',
        { class: 'colour-row' },
        DOC_COLOURS.map((c) =>
          h('button', {
            type: 'button',
            class: 'colour-dot' + (c.id === cur.colour ? ' on' : ''),
            style: `background:${c.hex}`,
            title: c.label,
            'aria-label': c.label,
            onclick: () => pick({ colour: cur.colour === c.id ? undefined : c.id }),
          }),
        ),
      ),
      cur.icon || cur.colour
        ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn secondary', onclick: () => pick({ icon: undefined, colour: undefined }) }, 'Remove icon and colour'))
        : null,
    );
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        anchor.focus();
      }
    });
    app.root.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8) + 'px';
    setTimeout(() => document.addEventListener('mousedown', outside, true));
    pop.focus();
  };

  const coverMenu = (anchor: HTMLElement) => {
    const path = pathOf();
    if (!path) return;
    const cur = docMeta.get(path).cover;
    openMenu(
      anchor,
      [
        { head: 'Cover' },
        ...COVERS.map((c) => ({ label: c.label, selected: cur === c.id, cls: `cover-mi cv-${c.id}`, run: () => docMeta.set(path, { cover: c.id }) })),
        { sep: true },
        {
          label: 'Image from a file…',
          icon: 'image',
          run: async () => {
            try {
              const picked = await api.pickImage();
              if (!picked) return;
              // Saved next to the document like other images; a draft keeps it inline until then.
              const real = pane()?.active.path;
              const cover = real ? await api.saveAsset(real, picked.ext, picked.data) : `data:image/${picked.ext === 'jpg' ? 'jpeg' : picked.ext};base64,${picked.data}`;
              docMeta.set(path, { cover });
            } catch (e) {
              toast(errText(e));
            }
          },
        },
        ...(cur ? [{ label: 'Remove cover', icon: 'trash' as const, run: () => docMeta.set(path, { cover: undefined }) }] : []),
      ],
      { label: 'Cover', minWidth: 200 },
    );
  };

  const btn = (icon: Parameters<typeof svg>[0], label: string, run: (b: HTMLElement) => void) => {
    const b: HTMLButtonElement = h('button', { type: 'button', class: 'dh-btn', onclick: () => run(b) }, h('span', { html: svg(icon), style: 'display:flex' }), label);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  };

  let renderedFor = '';
  const renderHead = () => {
    const path = pathOf();
    const m = docMeta.get(path);
    const sig = JSON.stringify([path, m]);
    if (sig === renderedFor) return;
    renderedFor = sig;
    head.replaceChildren();
    head.classList.toggle('has-cover', !!m.cover);
    head.classList.toggle('has-icon', !!m.icon);
    if (m.cover) {
      const cover = h('div', { class: 'doc-cover' });
      const builtin = COVERS.find((c) => c.id === m.cover);
      if (builtin) cover.style.backgroundImage = builtin.css;
      else
        void resolveImageSrc(m.cover)
          .then((url) => (cover.style.backgroundImage = `url("${url}")`))
          .catch(() => cover.classList.add('missing'));
      const change = btn('image', 'Change cover', (b) => coverMenu(b));
      cover.append(h('div', { class: 'cover-acts' }, change));
      head.append(cover);
    }
    if (m.icon) {
      const icon: HTMLButtonElement = h('button', { type: 'button', class: 'doc-icon', title: 'Change icon', 'aria-label': `Icon ${m.icon}. Change icon`, onclick: () => iconPicker(icon) }, m.icon);
      icon.addEventListener('mousedown', (e) => e.preventDefault());
      head.append(icon);
    }
    const acts = h('div', { class: 'dh-acts' });
    if (!m.icon) acts.append(btn('pen', m.colour ? 'Icon and colour' : 'Add icon', (b) => iconPicker(b)));
    if (!m.cover) acts.append(btn('image', 'Add cover', (b) => coverMenu(b)));
    if (acts.childElementCount) head.append(acts);
  };
  docMeta.on(() => {
    renderHead();
    placeCover();
  });
  app.onTabs(() => {
    renderHead();
    requestAnimationFrame(all);
  });

  requestAnimationFrame(() => {
    renderHead();
    all();
  });
  return { refresh: () => requestAnimationFrame(all) };
}
