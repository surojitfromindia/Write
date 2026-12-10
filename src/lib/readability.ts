// Reading level: Flesch reading ease and the Flesch–Kincaid grade, from plain text.
import type { Node as PMNode } from '@tiptap/pm/model';

export interface Readability {
  words: number;
  sentences: number;
  syllables: number;
  /** 0–100, higher is easier. */
  ease: number;
  /** US school grade. */
  grade: number;
  wordsPerSentence: number;
  syllablesPerWord: number;
  longSentences: number;
  label: string;
}

/** Counts syllables in an English word (a close heuristic, good enough for a score). */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const v = w
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '')
    .replace(/^y/, '')
    .match(/[aeiouy]{1,2}/g);
  return Math.max(1, v?.length ?? 1);
}

export function bandFor(ease: number): string {
  if (ease >= 90) return 'Very easy';
  if (ease >= 80) return 'Easy';
  if (ease >= 70) return 'Fairly easy';
  if (ease >= 60) return 'Plain English';
  if (ease >= 50) return 'Fairly difficult';
  if (ease >= 30) return 'Difficult';
  return 'Very difficult';
}

/** The prose of a document: headings, paragraphs, lists and so on — not code or math. */
export function proseOf(doc: PMNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.type.spec.code || node.type.name === 'toc') return false;
    if (node.isTextblock) {
      let t = '';
      node.forEach((c) => {
        if (c.isText) t += c.text;
        else if (c.type.name === 'hardBreak') t += ' ';
      });
      if (t.trim()) parts.push(t.trim());
      return false;
    }
    return true;
  });
  return parts.join('\n');
}

export function analyze(text: string): Readability | null {
  const words = text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
  if (words.length < 20) return null; // too short for a meaningful score
  // A line break or closing mark ends a sentence; a heading or list item with no full stop still counts.
  const chunks = text.split(/(?<=[.!?…])\s+|\n+/).filter((s) => /[A-Za-z]/.test(s));
  const sentences = Math.max(1, chunks.length);
  const syl = words.reduce((a, w) => a + syllables(w), 0);
  const wps = words.length / sentences;
  const spw = syl / words.length;
  const ease = Math.max(0, Math.min(100, 206.835 - 1.015 * wps - 84.6 * spw));
  const grade = Math.max(0, 0.39 * wps + 11.8 * spw - 15.59);
  const longSentences = chunks.filter((s) => (s.match(/[A-Za-z][A-Za-z'’-]*/g)?.length ?? 0) > 25).length;
  return { words: words.length, sentences, syllables: syl, ease, grade, wordsPerSentence: wps, syllablesPerWord: spw, longSentences, label: bandFor(ease) };
}
