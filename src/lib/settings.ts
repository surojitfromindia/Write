// Settings persist with tauri-plugin-store. A localStorage mirror lets the very
// first paint use the right theme and accent without waiting for IPC.
import type { Store as TauriStore } from '@tauri-apps/plugin-store';
import { inTauri } from './backend';
import { DEFAULT_SETTINGS, type Settings, type Snippet } from './state';

const MIRROR = 'write.settings';
let storePromise: Promise<TauriStore | null> | null = null;

function getStore() {
  if (!inTauri) return Promise.resolve(null);
  storePromise ??= import('@tauri-apps/plugin-store')
    .then(({ load }) => load('settings.json', { autoSave: 200, defaults: {} }))
    .catch(() => null);
  return storePromise;
}

export function sanitizeSnippets(raw: unknown): Snippet[] {
  if (!Array.isArray(raw)) return DEFAULT_SETTINGS.snippets.map((x) => ({ ...x }));
  const seen = new Set<string>();
  const out: Snippet[] = [];
  for (const r of raw.slice(0, 200)) {
    const trigger = String((r as Snippet)?.trigger ?? '').replace(/\s+/g, '').slice(0, 24);
    const text = String((r as Snippet)?.text ?? '').slice(0, 5000);
    if (trigger.length < 2 || !text || seen.has(trigger)) continue;
    seen.add(trigger);
    out.push({ trigger, text });
  }
  return out;
}

function sanitize(raw: Partial<Settings> | null | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  if (!['system', 'light', 'paper', 'dark', 'ink'].includes(s.theme)) s.theme = 'system';
  // Saved accents from before the four-look palette move to their nearest new one.
  const legacy: Record<string, Settings['accent']> = { pink: 'rose', blue: 'main', purple: 'orchid' };
  s.accent = legacy[s.accent as string] ?? s.accent;
  if (!['ink', 'main', 'rose', 'teal', 'orchid'].includes(s.accent)) s.accent = 'ink';
  if (!['auto', 'sans', 'serif'].includes(s.font)) s.font = 'auto';
  s.autosave = s.autosave !== false;
  s.outline = s.outline !== false;
  if (!['page', 'full'].includes(s.pageWidth)) s.pageWidth = 'page';
  s.spellcheck = s.spellcheck !== false;
  if (!['line', 'underscore'].includes(s.caret)) s.caret = 'line';
  s.typewriter = s.typewriter === true;
  s.dimOthers = s.dimOthers === true;
  s.sidebar = s.sidebar !== false;
  s.slashMenu = s.slashMenu === true;
  s.liveBlocks = s.liveBlocks === true;
  s.repeatedWords = s.repeatedWords === true;
  s.readability = s.readability === true;
  s.snippetsOn = s.snippetsOn === true;
  s.snippets = sanitizeSnippets(s.snippets);
  s.pomodoro = s.pomodoro === true;
  const mins = (v: unknown, d: number) => Math.min(180, Math.max(1, Math.round(Number(v)) || d));
  s.pomoWork = mins(s.pomoWork, 25);
  s.pomoShort = mins(s.pomoShort, 5);
  s.pomoLong = mins(s.pomoLong, 15);
  s.wordGoal = Math.min(1_000_000, Math.max(0, Math.round(Number(s.wordGoal)) || 0));
  s.zoom = Math.min(200, Math.max(50, Math.round(Number(s.zoom) / 10) * 10 || 100));
  return s;
}

export function bootSettings(): Settings {
  try {
    return sanitize(JSON.parse(localStorage.getItem(MIRROR) ?? 'null'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function loadSettings(): Promise<Settings> {
  const store = await getStore();
  if (!store) return bootSettings();
  try {
    const raw = await store.get<Partial<Settings>>('settings');
    const s = sanitize(raw ?? bootSettings());
    localStorage.setItem(MIRROR, JSON.stringify(s));
    return s;
  } catch {
    return bootSettings();
  }
}

export async function saveSettings(s: Settings) {
  const clean = sanitize(s);
  try {
    localStorage.setItem(MIRROR, JSON.stringify(clean));
  } catch {
    /* storage full or disabled */
  }
  const store = await getStore();
  await store?.set('settings', clean).catch(() => {});
}

export async function getFlag(key: string): Promise<boolean> {
  const store = await getStore();
  if (!store) return localStorage.getItem('write.' + key) === '1';
  return Boolean(await store.get<boolean>(key).catch(() => false));
}

export async function setFlag(key: string, value: boolean) {
  localStorage.setItem('write.' + key, value ? '1' : '0');
  const store = await getStore();
  await store?.set(key, value).catch(() => {});
}
