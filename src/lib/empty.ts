// Empty states: a small line drawing and one line of text where a list has nothing to show.
// Drawn in the UI's own line colours (currentColor) with one accent stroke, so they suit every look.
import { h } from './dom';

export type EmptyKind = 'outline' | 'links' | 'folder' | 'search' | 'tag' | 'entries' | 'commands';

const S = (body: string) =>
  `<svg viewBox="0 0 72 48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ART: Record<EmptyKind, string> = {
  // A page with a heading bar and faint lines.
  outline: S(
    '<rect x="18" y="4" width="36" height="40" rx="3" class="e-soft"/><path d="M25 13h16" class="e-accent" stroke-width="2.5"/><path d="M25 21h22M25 27h18M25 33h20" class="e-faint"/>',
  ),
  // Two notes joined by a link.
  links: S(
    '<rect x="6" y="10" width="22" height="28" rx="3" class="e-soft"/><rect x="44" y="10" width="22" height="28" rx="3" class="e-soft"/><path d="M11 18h12M11 23h9M49 18h12M49 23h9" class="e-faint"/><path d="M28 24c5-6 11-6 16 0" class="e-accent" stroke-dasharray="2 3"/>',
  ),
  // An open, empty folder.
  folder: S(
    '<path d="M10 14a3 3 0 0 1 3-3h12l4 4h20a3 3 0 0 1 3 3v3" class="e-soft"/><path d="M8 21h52l-5 19H13z" class="e-soft"/><path d="M28 30h12" class="e-accent"/>',
  ),
  // A magnifier over nothing.
  search: S('<circle cx="32" cy="21" r="12" class="e-soft"/><path d="m41 30 9 9" class="e-accent" stroke-width="2.5"/><path d="M27 21h10" class="e-faint"/>'),
  tag: S('<path d="M16 6h18l22 22-12 12-22-22z" class="e-soft"/><circle cx="24" cy="14" r="2.5" class="e-accent"/>'),
  // A calendar page.
  entries: S(
    '<rect x="16" y="8" width="40" height="34" rx="3" class="e-soft"/><path d="M16 17h40" class="e-soft"/><path d="M26 5v7M46 5v7" class="e-soft"/><circle cx="36" cy="29" r="4" class="e-accent"/>',
  ),
  commands: S('<rect x="12" y="10" width="48" height="28" rx="4" class="e-soft"/><path d="m22 20 5 4-5 4" class="e-accent"/><path d="M31 28h10" class="e-faint"/>'),
};

export function emptyState(kind: EmptyKind, text: string, cls = ''): HTMLElement {
  return h('div', { class: ('empty-state ' + cls).trim(), role: 'note' }, h('span', { class: 'empty-art', html: ART[kind] }), h('p', { class: 'empty' }, text));
}
