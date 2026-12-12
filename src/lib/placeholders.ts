// Replacement tags: {name} in a snippet, or {{name}} in a template, becomes a value.
// Built-in tags come from the clock and the open document; custom tags are the
// user's own (set in the Snippets dialog), like {name} → "Ada Lovelace".
import { store } from './state';

export interface BuiltinTag {
  name: string;
  hint: string;
  value: () => string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const date = () => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const time = () => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export const BUILTIN_TAGS: BuiltinTag[] = [
  { name: 'date', hint: 'Today’s date', value: date },
  { name: 'time', hint: 'The time now', value: time },
  { name: 'datetime', hint: 'Date and time', value: () => `${date()} ${time()}` },
  {
    name: 'isodate',
    hint: 'Date as YYYY-MM-DD',
    value: () => {
      const d = new Date();
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    },
  },
  { name: 'weekday', hint: 'Day of the week', value: () => new Date().toLocaleDateString(undefined, { weekday: 'long' }) },
  { name: 'year', hint: 'This year', value: () => String(new Date().getFullYear()) },
  { name: 'title', hint: 'This document’s title', value: () => store.get().title },
  { name: 'cursor', hint: 'Where the caret lands (snippets)', value: () => '' },
];

/** Names custom tags can't take. */
export const RESERVED_TAGS = new Set(BUILTIN_TAGS.map((t) => t.name));

/** A valid custom tag name: letters, digits, _ or -, up to 32. */
export const TAG_NAME = /^[\p{L}\p{N}_-]{1,32}$/u;

/** Stands in for {cursor} in filled text (a private-use character). */
export const CURSOR = '';

const SINGLE = /\{([\p{L}\p{N}_-]{1,32})\}/gu;
const DOUBLE = /\{\{([\p{L}\p{N}_-]{1,32})\}\}/gu;

function lookup(raw: string, nested: boolean): string | null {
  const name = raw.toLowerCase();
  if (name === 'cursor') return nested ? '' : CURSOR;
  const builtin = BUILTIN_TAGS.find((t) => t.name === name);
  if (builtin) return builtin.value();
  // A custom tag's value may use built-in tags, but not other custom tags (no loops).
  if (nested) return null;
  const custom = store.get().customTags.find((t) => t.name.toLowerCase() === name);
  return custom ? fill(custom.value, false, true) : null;
}

function fill(text: string, double: boolean, nested: boolean): string {
  return text.replace(double ? DOUBLE : SINGLE, (m, name: string) => lookup(name, nested) ?? m);
}

/**
 * Fills {tags} in snippet text. Unknown tags stay as typed. The first {cursor}
 * becomes CURSOR; later ones are dropped.
 */
export function fillTags(text: string): string {
  const out = fill(text, false, false);
  const at = out.indexOf(CURSOR);
  return at < 0 ? out : out.slice(0, at + 1) + out.slice(at + 1).replaceAll(CURSOR, '');
}

/** Fills {{tags}} in template Markdown ({{cursor}} is dropped). */
export function fillTemplateTags(markdown: string): string {
  return fill(markdown, true, false).replaceAll(CURSOR, '');
}
