// Lazy rendering of math (KaTeX) and diagrams (Mermaid). Both libraries are large,
// so they load the first time a document actually contains something to draw.
import { store } from './state';

type Katex = typeof import('katex').default;
type Mermaid = typeof import('mermaid').default;

let katexLoad: Promise<Katex> | null = null;
let mermaidLoad: Promise<Mermaid> | null = null;
let mermaidLook = '';
let uid = 0;

function loadKatex(): Promise<Katex> {
  katexLoad ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default);
  return katexLoad;
}

function loadMermaid(): Promise<Mermaid> {
  mermaidLoad ??= import('mermaid').then((m) => m.default);
  return mermaidLoad;
}

function message(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.split('\n')[0].slice(0, 200);
}

/** Draws TeX into `el`. Resolves to false (and shows the error) when the formula is invalid. */
export async function renderMath(el: HTMLElement, tex: string, display: boolean): Promise<boolean> {
  if (!tex.trim()) {
    el.textContent = display ? 'Empty formula' : '';
    el.classList.add('is-empty');
    return false;
  }
  try {
    const katex = await loadKatex();
    el.innerHTML = katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', output: 'htmlAndMathml' });
    el.classList.remove('render-error', 'is-empty');
    return true;
  } catch (e) {
    el.textContent = message(e);
    el.classList.add('render-error');
    return false;
  }
}

/** Draws a Mermaid diagram into `el`. Resolves to false (and shows the error) when the syntax is invalid. */
export async function renderMermaid(el: HTMLElement, source: string): Promise<boolean> {
  if (!source.trim()) {
    el.textContent = 'Empty diagram';
    el.classList.add('is-empty');
    return false;
  }
  try {
    const mermaid = await loadMermaid();
    const look = store.get().look;
    if (look !== mermaidLook) {
      mermaidLook = look;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: look === 'dark' ? 'dark' : 'neutral', fontFamily: 'inherit' });
    }
    await mermaid.parse(source);
    const id = `mmd-${++uid}`;
    const { svg } = await mermaid.render(id, source);
    document.getElementById('d' + id)?.remove();
    el.innerHTML = svg;
    el.classList.remove('render-error', 'is-empty');
    return true;
  } catch (e) {
    el.textContent = message(e);
    el.classList.add('render-error');
    return false;
  }
}

// ── Refresh when the setting or the theme changes ──
const refreshers = new Set<() => void>();
/** Registers a redraw callback; returns the function that removes it. */
export function onRenderRefresh(fn: () => void): () => void {
  refreshers.add(fn);
  return () => refreshers.delete(fn);
}
store.on((_s, c) => {
  if (c.has('liveBlocks') || c.has('look')) for (const fn of refreshers) fn();
});
