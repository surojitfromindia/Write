// Dropdown menus (block style, font size, Share, ⋮ more). One open at a time.
import { h } from '../lib/dom';
import { svg, type IconName } from '../lib/icons';

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      kbd?: string;
      selected?: boolean;
      cls?: string;
      disabled?: boolean;
      title?: string;
      run?: () => void;
      /** Adds a × at the end of the row (also Delete/Backspace on it); the menu closes first. */
      remove?: { label: string; run: () => void };
    }
  | { sep: true }
  | { head: string };

let active: { close: (restore?: boolean) => void } | null = null;

export function closeMenus() {
  active?.close(false);
}

export function isMenuOpen() {
  return active !== null;
}

export function openMenu(
  anchor: HTMLElement,
  items: MenuItem[],
  opts: { align?: 'start' | 'end'; label: string; minWidth?: number; role?: 'menu' | 'listbox' } = { label: 'Menu' },
) {
  const wasOpenForAnchor = anchor.getAttribute('aria-expanded') === 'true';
  closeMenus();
  if (wasOpenForAnchor) return;

  const role = opts.role ?? 'menu';
  const itemRole = role === 'listbox' ? 'option' : 'menuitem';
  const menu = h('div', { class: 'pop menu', role, 'aria-label': opts.label, tabindex: '-1' });
  if (opts.minWidth) menu.style.minWidth = opts.minWidth + 'px';

  const buttons: HTMLButtonElement[] = [];
  for (const it of items) {
    if ('sep' in it) {
      menu.append(h('div', { class: 'msep', role: 'separator' }));
      continue;
    }
    if ('head' in it) {
      menu.append(h('div', { class: 'mhead', 'aria-hidden': 'true' }, it.head));
      continue;
    }
    const b = h(
      'button',
      {
        type: 'button',
        class: ['mi', it.cls, it.selected ? 'sel' : ''].filter(Boolean).join(' '),
        role: itemRole,
        tabindex: '-1',
        title: it.title,
        'aria-selected': role === 'listbox' ? String(!!it.selected) : undefined,
        'aria-disabled': it.disabled ? 'true' : undefined,
        onclick: () => {
          if (it.disabled) return;
          close(true);
          it.run?.();
        },
      },
      it.icon ? h('span', { html: svg(it.icon), style: 'display:flex' }) : null,
      h('span', { class: 'lbl' }, it.label),
      it.kbd ? h('span', { class: 'kb' }, it.kbd) : null,
      it.remove
        ? h('span', {
            class: 'mx',
            'aria-hidden': 'true',
            title: it.remove.label,
            html: svg('x'),
            onclick: (e: Event) => {
              e.stopPropagation();
              close(false);
              it.remove!.run();
            },
          })
        : null,
      role === 'listbox' ? h('span', { class: 'chk', html: it.selected ? svg('check') : '' }) : null,
    );
    if (it.remove) {
      const rm = it.remove;
      b.setAttribute('aria-description', `${rm.label}: Delete`);
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
        e.preventDefault();
        e.stopPropagation();
        close(false);
        rm.run();
      });
    }
    buttons.push(b);
    menu.append(b);
  }

  const root = anchor.closest('.ed') ?? document.body;
  root.append(menu);

  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = opts.align === 'end' ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  let top = r.bottom + 4;
  if (top + mh > window.innerHeight - 8) {
    const below = window.innerHeight - 8 - top;
    const above = r.top - 4 - 8;
    if (above > below) {
      top = Math.max(8, r.top - mh - 4);
      menu.classList.add('up'); // rises into place instead of dropping
    }
    // Whichever side it opens on, never run off the window: scroll instead.
    menu.style.maxHeight = Math.max(below, above, 120) + 'px';
  }
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  anchor.setAttribute('aria-expanded', 'true');

  const enabled = () => buttons.filter((b) => b.getAttribute('aria-disabled') !== 'true');
  const focusAt = (i: number) => {
    const list = enabled();
    if (!list.length) return;
    list[(i + list.length) % list.length].focus();
  };
  const sel = buttons.findIndex((b) => b.classList.contains('sel'));
  focusAt(Math.max(0, enabled().indexOf(buttons[sel])));

  const onKey = (e: KeyboardEvent) => {
    const list = enabled();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') focusAt(i + 1);
    else if (e.key === 'ArrowUp') focusAt(i - 1);
    else if (e.key === 'Home') focusAt(0);
    else if (e.key === 'End') focusAt(list.length - 1);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') close(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onDown = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(false);
  };
  const onBlur = () => close(false);

  menu.addEventListener('keydown', onKey);
  setTimeout(() => {
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
  });

  function close(restore = false) {
    if (active?.close !== close) return;
    active = null;
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', onBlur);
    if (restore) anchor.focus();
  }
  active = { close };
}
