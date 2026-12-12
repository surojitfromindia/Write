// Words written per day, for the writing streak and the daily chart in the document details.
// Counts words added while typing (net of deletions within the same document), across all
// documents and windows. A big jump at once (a paste, a file loading) is not counted.

const KEY = 'write.stats';
/** More than this many words appearing in one change is a paste or a load, not writing. */
const JUMP = 400;
/** Days kept. */
const KEEP = 400;

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function read(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

let pending = 0;
let timer = 0;
function flush() {
  timer = 0;
  if (!pending) return;
  // Read-modify-write so other windows' counts are kept.
  const log = read();
  const today = dayKey();
  log[today] = Math.max(0, (log[today] ?? 0) + pending);
  pending = 0;
  const keys = Object.keys(log).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete log[k];
  try {
    localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* storage full or disabled */
  }
}
window.addEventListener('beforeunload', flush);

const last = new WeakMap<object, number>();

/** Call with a document's word count after each edit. `doc` identifies the document (its tab). */
export function recordWords(doc: object, words: number) {
  const before = last.get(doc);
  last.set(doc, words);
  if (before === undefined) return;
  const delta = words - before;
  if (!delta || Math.abs(delta) > JUMP) return;
  pending += delta;
  if (!timer) timer = window.setTimeout(flush, 2000);
}

/** Starts counting from `words` without crediting them (a document was opened or switched to). */
export function baseline(doc: object, words: number) {
  last.set(doc, words);
}

export function wordsByDay(): Record<string, number> {
  const log = read();
  if (pending) log[dayKey()] = Math.max(0, (log[dayKey()] ?? 0) + pending);
  return log;
}

/** Days in a row with some writing, ending today (or yesterday, if today has none yet). */
export function streak(log = wordsByDay()): number {
  const d = new Date();
  if (!(log[dayKey(d)] > 0)) d.setDate(d.getDate() - 1);
  let n = 0;
  while (log[dayKey(d)] > 0) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
