// Note previews for the sidebar and the library: the opening words, when it changed and its tags.
import type { Note } from './backend';
import { h } from './dom';

const KEY = 'write.sidebar.previews';

export const previewsOn = () => localStorage.getItem(KEY) !== '0';
export function setPreviews(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0');
}

/** "14:05" today, "Yesterday", "Mon" this week, "3 Dec" this year, "3 Dec 2024" before. */
export function shortWhen(t: number): string {
  if (!t) return '';
  const d = new Date(t);
  const now = new Date();
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Two lines of text and a meta line, or null when previews are off. */
export function notePreview(n: Note, opts: { date?: boolean } = {}): HTMLElement | null {
  if (!previewsOn()) return null;
  const tags = n.tags.slice(0, 2);
  const when = opts.date === false ? '' : shortWhen(n.modified);
  if (!n.excerpt && !tags.length && !when) return null;
  return h(
    'span',
    { class: 'sb-prev' },
    n.excerpt ? h('span', { class: 'sb-ex' }, n.excerpt) : null,
    when || tags.length
      ? h('span', { class: 'sb-meta' }, when ? h('span', {}, when) : null, ...tags.map((t) => h('span', { class: 'sb-tag' }, '#' + t)))
      : null,
  );
}
