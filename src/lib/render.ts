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

/** Mermaid's "base" theme fed from the current look's tokens, so diagrams match the page:
 *  flat surface boxes, hairline borders, the look's ink for text and lines. */
function mermaidColours(): Record<string, string | boolean> {
  const cs = getComputedStyle(document.querySelector('.ed') ?? document.documentElement);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const surface = v('--surface', '#ffffff');
  const subtle = v('--subtle', '#fafbfd');
  const ink = v('--ink', '#2b3558');
  const ink2 = v('--ink2', '#596280');
  const line2 = v('--line2', '#c5cbd8');
  const tint = v('--brand-tint', subtle);
  const dark = cs.getPropertyValue('color-scheme').trim() === 'dark';
  return {
    darkMode: dark,
    background: v('--paper', surface),
    fontSize: '14px',
    primaryColor: surface,
    primaryBorderColor: line2,
    primaryTextColor: ink,
    secondaryColor: subtle,
    secondaryBorderColor: line2,
    secondaryTextColor: ink,
    tertiaryColor: tint,
    tertiaryBorderColor: line2,
    tertiaryTextColor: ink,
    mainBkg: surface,
    nodeBorder: line2,
    nodeTextColor: ink,
    textColor: ink,
    lineColor: ink2,
    clusterBkg: subtle,
    clusterBorder: line2,
    edgeLabelBackground: surface,
    titleColor: ink,
    noteBkgColor: tint,
    noteBorderColor: line2,
    noteTextColor: ink,
    actorBkg: surface,
    actorBorder: line2,
    actorTextColor: ink,
    signalColor: ink2,
    signalTextColor: ink,
  };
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
    const look = `${store.get().look}:${store.get().accent}`;
    if (look !== mermaidLook) {
      mermaidLook = look;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: mermaidColours(), fontFamily: 'inherit', flowchart: { curve: 'linear' } });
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
  // Next frame: the look's classes (and so its colour tokens) are on the page by then.
  if (c.has('liveBlocks') || c.has('look') || c.has('accent')) requestAnimationFrame(() => refreshers.forEach((fn) => fn()));
});
