// Fuzzy matching for the quick switcher: the query's letters must appear in order.
// Matches at the start of a word, right after the previous match, or in the
// file name (rather than its folder) score higher.

export interface FuzzyHit {
  score: number;
  /** Indexes of the matched characters in the text. */
  at: number[];
}

const BOUNDARY = /[\s/\\_\-.()[\]]/;

export function fuzzy(text: string, query: string): FuzzyHit | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { score: 0, at: [] };
  const t = text.toLowerCase();
  // A plain substring is the best kind of match.
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const start = sub === 0 || BOUNDARY.test(text[sub - 1]);
    return { score: 1000 - sub + (start ? 200 : 0) + (q.length === t.length ? 300 : 0), at: [...Array(q.length).keys()].map((k) => k + sub) };
  }
  const at: number[] = [];
  let score = 0;
  let qi = 0;
  let prev = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    let s = 10;
    if (i === prev + 1) s += 15;
    if (i === 0 || BOUNDARY.test(text[i - 1]) || (text[i] !== t[i] && text[i - 1] === t[i - 1])) s += 20;
    score += s;
    at.push(i);
    prev = i;
    qi++;
  }
  if (qi < q.length) return null;
  return { score: score - (at[at.length - 1] - at[0]), at };
}

/** `text` as spans with the matched characters in <mark>. */
export function highlighted(text: string, at: number[]): (string | HTMLElement)[] {
  if (!at.length) return [text];
  const set = new Set(at);
  const out: (string | HTMLElement)[] = [];
  let run = '';
  let inMark = false;
  const flush = () => {
    if (!run) return;
    if (inMark) {
      const m = document.createElement('mark');
      m.textContent = run;
      out.push(m);
    } else out.push(run);
    run = '';
  };
  for (let i = 0; i < text.length; i++) {
    const hit = set.has(i);
    if (hit !== inMark) {
      flush();
      inMark = hit;
    }
    run += text[i];
  }
  flush();
  return out;
}
