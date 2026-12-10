// Floating menu 8px above a non-empty text selection, plus the small link and
// comment forms it opens. Hides on Esc, click-away or typing.
import { TextSelection } from '@tiptap/pm/state';
import type { WriteApp } from '../app';
import { h, setPressed } from '../lib/dom';
import { svg, type IconName } from '../lib/icons';
import { isMenuOpen, openMenu, type MenuItem } from './Menu';
import { BLOCKS, currentBlock } from './Toolbar';

const GAP = 8;

function selectionRect(app: WriteApp) {
  const { view, state } = app.editor;
  const { from, to } = state.selection;
  const a = view.coordsAtPos(from);
  const b = view.coordsAtPos(to, -1);
  if (Math.abs(a.top - b.top) < 4) {
    return { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
  }
  const p = app.paper.getBoundingClientRect();
  return { left: p.left + 72, right: p.right - 72, top: a.top, bottom: b.bottom };
}

/** Places `el` centred above (or below) the selection, clamped inside the paper. */
function place(app: WriteApp, el: HTMLElement, below = false) {
  const r = selectionRect(app);
  const paper = app.paper.getBoundingClientRect();
  const area = app.docArea.getBoundingClientRect();
  const w = el.offsetWidth;
  const hgt = el.offsetHeight;
  let left = (r.left + r.right) / 2 - w / 2;
  left = Math.max(paper.left + 4, Math.min(left, paper.right - w - 4));
  left = Math.max(area.left + 4, Math.min(left, area.right - w - 4));
  let top = below ? r.bottom + GAP : r.top - GAP - hgt;
  if (!below && top < area.top + 4) top = r.bottom + GAP;
  if (top + hgt > area.bottom - 4) top = Math.max(area.top + 4, r.top - GAP - hgt);
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
  const visible = r.bottom > area.top && r.top < area.bottom;
  el.style.visibility = visible ? 'visible' : 'hidden';
}

export function SelectionMenu(app: WriteApp) {
  const ed = () => app.editor;
  const marks: [HTMLButtonElement, string][] = [];
  const btn = (icon: IconName, label: string, kbd: string, mark: string | null, run: () => void) => {
    const b = h('button', {
      class: 'ib',
      type: 'button',
      'aria-label': label,
      title: `${label} (${kbd})`,
      html: svg(icon),
      onclick: run,
    });
    if (mark) {
      b.setAttribute('aria-pressed', 'false');
      marks.push([b, mark]);
    }
    return b;
  };

  // Text style (Normal text / Heading 1–3 / Quote / Code) dropdown.
  const blockLabel = h('span', { class: 'dd-label' }, 'Normal text');
  const blockBtn = h(
    'button',
    { class: 'ib dd block', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': 'Text style', title: 'Text style' },
    blockLabel,
    h('span', { html: svg('chevronDown'), style: 'display:flex' }),
  );
  blockBtn.addEventListener('click', () => {
    const cur = currentBlock(ed());
    const items: MenuItem[] = BLOCKS.map((b) => ({
      label: b.label,
      cls: b.cls,
      kbd: b.kbd,
      selected: b.kind === cur,
      run: () => app.setBlock(b.kind),
    }));
    openMenu(blockBtn, items, { label: 'Text style', role: 'listbox', minWidth: 240 });
  });
  // When the dropdown closes (Esc) focus comes back here: hand it to the editor.
  blockBtn.addEventListener('focus', () => {
    if (!isMenuOpen()) ed().commands.focus();
  });
  const syncBlock = () => {
    blockLabel.textContent = BLOCKS.find((b) => b.kind === currentBlock(ed()))?.label ?? 'Normal text';
  };

  const el = h(
    'div',
    { class: 'pop selmenu', role: 'toolbar', 'aria-label': 'Selection formatting', hidden: true },
    blockBtn,
    h('span', { class: 'sep', 'aria-hidden': 'true' }),
    btn('bold', 'Bold', 'Ctrl+B', 'bold', () => ed().chain().focus().toggleBold().run()),
    btn('italic', 'Italic', 'Ctrl+I', 'italic', () => ed().chain().focus().toggleItalic().run()),
    btn('underline', 'Underline', 'Ctrl+U', 'underline', () => ed().chain().focus().toggleUnderline().run()),
    btn('highlight', 'Highlight', 'Ctrl+Shift+H', 'highlight', () => ed().chain().focus().toggleHighlight().run()),
    btn('link', 'Insert link', 'Ctrl+K', 'link', () => openLink()),
    h('span', { class: 'sep', 'aria-hidden': 'true' }),
    btn('comment', 'Add comment', 'Ctrl+Alt+M', 'comment', () => openComment()),
  );
  el.addEventListener('mousedown', (e) => e.preventDefault());

  // Esc dismisses the menu for the current selection only. (Typing replaces the
  // selection, which empties it, so the menu hides on typing by itself.)
  let dismissed: string | null = null;
  const selKey = () => {
    const s = ed().state.selection;
    return `${s.from}:${s.to}`;
  };
  let pointerDown = false;
  let form: { el: HTMLElement; close: () => void } | null = null;

  const hide = () => {
    el.hidden = true;
  };

  const eligible = () => {
    const e = ed();
    const sel = e.state.selection;
    return (
      e.isFocused &&
      sel instanceof TextSelection &&
      !sel.empty &&
      e.state.doc.textBetween(sel.from, sel.to, ' ').trim().length > 0 &&
      !e.isActive('codeBlock') &&
      !app.root.classList.contains('printing')
    );
  };

  const update = () => {
    if (dismissed && dismissed !== selKey()) dismissed = null;
    if (form || dismissed || pointerDown || !eligible()) return hide();
    for (const [b, m] of marks) setPressed(b, ed().isActive(m));
    syncBlock();
    el.hidden = false;
    place(app, el);
  };

  const reposition = () => {
    if (!el.hidden) place(app, el);
    if (form) place(app, form.el, true);
  };

  // ── Inline forms ──
  function openForm(opts: {
    label: string;
    placeholder: string;
    value: string;
    submit: string;
    onSubmit: (v: string) => void;
    onRemove?: () => void;
  }) {
    closeForm();
    hide();
    const input = h('input', { class: 'field', type: 'text', 'aria-label': opts.label, placeholder: opts.placeholder, value: opts.value, style: 'width:16rem' });
    const box = h(
      'form',
      { class: 'pop inline-form', role: 'dialog', 'aria-label': opts.label },
      input,
      h('button', { type: 'submit', class: 'btn cta' }, opts.submit),
      opts.onRemove
        ? h('button', { type: 'button', class: 'btn', onclick: () => (opts.onRemove!(), closeForm(true)) }, 'Remove')
        : null,
    );
    box.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) opts.onSubmit(v);
      closeForm(true);
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeForm(true);
      }
    });
    app.root.append(box);
    form = {
      el: box,
      close: () => box.remove(),
    };
    place(app, box, true);
    input.focus();
    input.select();
    setTimeout(() => document.addEventListener('mousedown', outside, true));
  }

  function outside(e: MouseEvent) {
    if (form && !form.el.contains(e.target as Node)) closeForm(false);
  }

  function closeForm(refocus = false) {
    if (!form) return;
    form.close();
    form = null;
    document.removeEventListener('mousedown', outside, true);
    if (refocus) ed().commands.focus();
  }

  function normaliseUrl(v: string) {
    if (/^(https?:|mailto:)/i.test(v)) return v;
    if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(v)) return 'mailto:' + v;
    return 'https://' + v.replace(/^\/+/, '');
  }

  function openLink() {
    const e = ed();
    if (e.isActive('link')) e.chain().extendMarkRange('link').run();
    const href: string = e.getAttributes('link').href ?? '';
    openForm({
      label: 'Link address',
      placeholder: 'Paste or type a link',
      value: href,
      submit: 'Apply',
      onSubmit: (v) => {
        const url = normaliseUrl(v);
        const c = ed().chain().focus();
        if (ed().state.selection.empty && !ed().isActive('link')) {
          c.insertContent({ type: 'text', text: v, marks: [{ type: 'link', attrs: { href: url } }] }).run();
        } else {
          c.extendMarkRange('link').setLink({ href: url }).run();
        }
      },
      onRemove: href ? () => ed().chain().focus().extendMarkRange('link').unsetLink().run() : undefined,
    });
  }

  function openComment() {
    const e = ed();
    if (e.state.selection.empty && !e.isActive('comment')) return;
    if (e.isActive('comment')) e.chain().extendMarkRange('comment').run();
    const text: string = e.getAttributes('comment').text ?? '';
    openForm({
      label: 'Comment',
      placeholder: 'Add a comment',
      value: text,
      submit: text ? 'Update' : 'Add',
      onSubmit: (v) => ed().chain().focus().extendMarkRange('comment').setComment(v).run(),
      onRemove: text ? () => ed().chain().focus().extendMarkRange('comment').unsetComment().run() : undefined,
    });
  }

  // ── Wiring ──
  const dom = () => ed().view.dom;
  queueMicrotask(() => {
    dom().addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      pointerDown = true;
      hide();
    });
    dom().addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.hidden) {
        e.preventDefault();
        e.stopPropagation();
        dismissed = selKey();
        hide();
      }
    });
  });
  document.addEventListener('mouseup', () => {
    if (!pointerDown) return;
    pointerDown = false;
    requestAnimationFrame(update);
  });
  app.onScroll(reposition);
  window.addEventListener('resize', reposition);

  return {
    el,
    update,
    hide: () => {
      hide();
      closeForm();
    },
    // Stay up while the text style dropdown (which takes focus) is open.
    onBlur: () => setTimeout(() => !ed().isFocused && blockBtn.getAttribute('aria-expanded') !== 'true' && hide(), 0),
    openLink,
    openComment,
  };
}
