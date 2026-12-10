// A small "type a value" dialog (footnotes, math, snippets).
import { h } from '../lib/dom';
import { modal } from './Dialog';

export interface PromptOptions {
  title: string;
  label: string;
  value?: string;
  placeholder?: string;
  multiline?: boolean;
  confirm?: string;
  /** Called as the user types; fill `el` with a preview (e.g. rendered math). */
  preview?: (el: HTMLElement, value: string) => void;
  /** Mono font for the field (TeX, code). */
  mono?: boolean;
}

/** Resolves to the entered text, or null if cancelled. */
export function promptText(opts: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    modal(
      (close) => {
        const attrs = { class: 'field prompt-field' + (opts.mono ? ' mono' : ''), 'aria-label': opts.label, placeholder: opts.placeholder ?? '', spellcheck: 'false', autofocus: true };
        const input = opts.multiline ? h('textarea', { ...attrs, rows: '4' }) : h('input', { ...attrs, type: 'text' });
        input.value = opts.value ?? '';
        const preview = opts.preview ? h('div', { class: 'prompt-preview', 'aria-live': 'polite' }) : null;
        const update = () => preview && opts.preview!(preview, input.value);
        const done = () => {
          result = input.value;
          close();
        };
        input.addEventListener('input', update);
        input.addEventListener('keydown', (e) => {
          const k = e as KeyboardEvent;
          if (k.key === 'Enter' && (!opts.multiline || k.ctrlKey || k.metaKey)) {
            k.preventDefault();
            done();
          }
        });
        const box = h(
          'form',
          { class: 'dialog prompt', onsubmit: (e: Event) => (e.preventDefault(), done()) },
          h('h2', {}, opts.title),
          h('label', { class: 'prompt-label' }, opts.label, input),
          preview,
          h(
            'div',
            { class: 'actions' },
            h('button', { type: 'button', class: 'btn secondary', onclick: close }, 'Cancel'),
            h('button', { type: 'submit', class: 'btn cta' }, opts.confirm ?? 'OK'),
          ),
        );
        queueMicrotask(() => {
          update();
          input.select();
        });
        return box;
      },
      { label: opts.title, onClose: () => resolve(result) },
    );
  });
}
