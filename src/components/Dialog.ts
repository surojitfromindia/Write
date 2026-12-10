// Modal dialogs: a scrim, focus trapped inside, Esc to dismiss.
import { h } from '../lib/dom';
import { svg } from '../lib/icons';

let openCount = 0;
export const isModalOpen = () => openCount > 0;

export function modal(
  build: (close: () => void) => HTMLElement,
  opts: { label: string; cls?: string; onClose?: () => void; closeOnScrim?: boolean },
) {
  const prevFocus = document.activeElement as HTMLElement | null;
  const scrim = h('div', { class: 'scrim' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openCount--;
    scrim.remove();
    opts.onClose?.();
    prevFocus?.focus?.();
  };
  const box = build(close);
  box.classList.add('pop');
  if (opts.cls) box.classList.add(...opts.cls.split(' '));
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', opts.label);
  box.style.position = 'relative';
  scrim.append(box);

  scrim.addEventListener('mousedown', (e) => {
    if (e.target === scrim && opts.closeOnScrim !== false) close();
  });
  scrim.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const f = [...box.querySelectorAll<HTMLElement>('button,input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(
        (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
      );
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        last.focus();
        e.preventDefault();
      } else if (!e.shiftKey && document.activeElement === last) {
        first.focus();
        e.preventDefault();
      }
    }
  });

  (document.querySelector('.ed') ?? document.body).append(scrim);
  openCount++;
  const auto = box.querySelector<HTMLElement>('[autofocus]') ?? box.querySelector<HTMLElement>('button,input');
  auto?.focus();
  return close;
}

export function closeButton(close: () => void) {
  return h('button', {
    type: 'button',
    class: 'ib close',
    'aria-label': 'Close',
    title: 'Close (Esc)',
    html: svg('x'),
    onclick: close,
  });
}

export type Choice = string;

/** A small prompt with up to three buttons; resolves to the chosen id (or 'cancel'). */
export function ask(opts: {
  title: string;
  body: string;
  buttons: { id: Choice; label: string; primary?: boolean }[];
}): Promise<Choice> {
  return new Promise((resolve) => {
    let result: Choice = 'cancel';
    modal(
      (close) =>
        h(
          'div',
          { class: 'dialog' },
          h('h2', {}, opts.title),
          h('p', {}, opts.body),
          h(
            'div',
            { class: 'actions' },
            opts.buttons.map((b) =>
              h(
                'button',
                {
                  type: 'button',
                  class: b.primary ? 'btn cta' : 'btn secondary',
                  autofocus: b.primary,
                  onclick: () => {
                    result = b.id;
                    close();
                  },
                },
                b.label,
              ),
            ),
          ),
        ),
      { label: opts.title, onClose: () => resolve(result), closeOnScrim: false },
    );
  });
}
