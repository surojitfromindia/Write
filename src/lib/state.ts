export type Theme = 'system' | 'light' | 'paper' | 'dark' | 'ink';
/** The theme actually shown once 'system' is resolved. */
export type Look = 'light' | 'paper' | 'dark' | 'ink';
/** Order of the status-bar theme toggle. */
export const NEXT_LOOK: Record<Look, Look> = { light: 'paper', paper: 'dark', dark: 'ink', ink: 'light' };
export type Accent = 'ink' | 'main' | 'rose' | 'teal' | 'orchid';
/** 'auto' = serif in the book looks (Paper, Ink), sans elsewhere. */
export type DocFont = 'auto' | 'sans' | 'serif';
export type Format = 'md' | 'txt' | 'html';
/** 'page' = the A4-like sheet; 'full' = text across the window. */
export type PageWidth = 'page' | 'full';
/** 'line' = the usual thin bar; 'underscore' = a bar under the character. */
export type CaretStyle = 'line' | 'underscore';

/** Which parts of speech the grammar colouring tints. */
export type Grammar = 'off' | 'adverbs' | 'adjectives' | 'verbs' | 'fillers' | 'all';

/** A text-expander entry: typing `trigger` then Space or Tab writes `text`. */
export interface Snippet {
  trigger: string;
  text: string;
}

/** A user-defined replacement tag: {name} in a snippet (or {{name}} in a template) becomes `value`. */
export interface CustomTag {
  name: string;
  value: string;
}

export interface Settings {
  theme: Theme;
  accent: Accent;
  font: DocFont;
  autosave: boolean;
  outline: boolean;
  zoom: number;
  spellcheck: boolean;
  /** Words to aim for; 0 = no goal. */
  wordGoal: number;
  pageWidth: PageWidth;
  /** Keeps the line you are typing on near the middle of the window. */
  caret: CaretStyle;
  typewriter: boolean;
  /** In focus mode, fades every paragraph except the one you are in. */
  dimOthers: boolean;
  /** Shows the folder sidebar while a folder is open. */
  sidebar: boolean;
  /** A thin bar along the top of the page that fills as you scroll. */
  progressBar: boolean;
  // ── Extras (all off by default) ──
  /** Typing "/" at the start of a line opens a menu of blocks. */
  slashMenu: boolean;
  /** Renders math (KaTeX) and Mermaid diagrams under their code blocks. */
  liveBlocks: boolean;
  /** Underlines words that repeat close together. */
  repeatedWords: boolean;
  /** Shows a reading-level score in the status bar. */
  readability: boolean;
  /** Expands snippet triggers as you type. */
  snippetsOn: boolean;
  snippets: Snippet[];
  /** The user's own replacement tags, filled in snippets and templates. */
  customTags: CustomTag[];
  /** Shows a Pomodoro focus timer in the status bar. */
  pomodoro: boolean;
  /** Pomodoro lengths, in minutes. */
  pomoWork: number;
  pomoShort: number;
  pomoLong: number;
  /** Tints adverbs, adjectives, verbs or filler words. */
  grammar: Grammar;
  /** A soft band behind the line you are typing on. */
  lineGlow: boolean;
}

export interface AppState extends Settings {
  path: string | null;
  format: Format;
  title: string;
  dirty: boolean;
  saving: boolean;
  lastEdited: number;
  focus: boolean;
  look: Look; // resolved theme
  maximized: boolean;
}

type Listener = (s: AppState, changed: Set<keyof AppState>) => void;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  accent: 'ink',
  font: 'auto',
  autosave: true,
  outline: true,
  zoom: 100,
  spellcheck: true,
  wordGoal: 0,
  pageWidth: 'page',
  caret: 'line',
  typewriter: false,
  dimOthers: false,
  sidebar: true,
  progressBar: true,
  slashMenu: false,
  liveBlocks: false,
  repeatedWords: false,
  readability: false,
  snippetsOn: false,
  snippets: [
    { trigger: ';date', text: '{date}' },
    { trigger: ';time', text: '{time}' },
    { trigger: ';shrug', text: '¯\\_(ツ)_/¯' },
  ],
  customTags: [],
  pomodoro: false,
  pomoWork: 25,
  pomoShort: 5,
  pomoLong: 15,
  grammar: 'off',
  lineGlow: false,
};

class Store {
  private s: AppState;
  private ls = new Set<Listener>();
  constructor(init: AppState) {
    this.s = init;
  }
  get(): Readonly<AppState> {
    return this.s;
  }
  set(patch: Partial<AppState>) {
    const changed = new Set<keyof AppState>();
    for (const k of Object.keys(patch) as (keyof AppState)[]) {
      if (this.s[k] !== patch[k]) changed.add(k);
    }
    if (!changed.size) return;
    this.s = { ...this.s, ...patch };
    for (const l of this.ls) l(this.s, changed);
  }
  on(l: Listener) {
    this.ls.add(l);
    return () => this.ls.delete(l);
  }
}

export const store = new Store({
  ...DEFAULT_SETTINGS,
  path: null,
  format: 'md',
  title: 'Untitled',
  dirty: false,
  saving: false,
  lastEdited: Date.now(),
  focus: false,
  look: 'light',
  maximized: false,
});

export function fileName(path: string | null): string | null {
  if (!path) return null;
  const base = path.split(/[\\/]/).pop() ?? path;
  return base;
}

export function formatOf(path: string): Format {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'txt') return 'txt';
  if (ext === 'html' || ext === 'htm') return 'html';
  return 'md';
}
