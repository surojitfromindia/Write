// Sections of the document: its headings, or its paragraphs when there are none.
// Shared by the outline and the focus-mode section jumper.
import type { WriteApp } from '../app';

export interface Section {
  level: number; // 1–3 for headings, 0 for a paragraph
  text: string;
  pos: number;
}

export function headings(app: WriteApp): Section[] {
  const out: Section[] = [];
  app.editor.state.doc.forEach((node, offset) => {
    if (node.type.name === 'heading') out.push({ level: node.attrs.level, text: node.textContent.trim() || 'Untitled heading', pos: offset });
  });
  return out;
}

/** Headings, falling back to non-empty top-level paragraphs. */
export function sections(app: WriteApp): Section[] {
  const hs = headings(app);
  if (hs.length) return hs;
  const out: Section[] = [];
  app.editor.state.doc.forEach((node, offset) => {
    const text = node.textContent.trim();
    if (node.isTextblock && text) out.push({ level: 0, text: text.length > 48 ? text.slice(0, 47) + '…' : text, pos: offset });
  });
  return out;
}

/** Scrolls the section to the top of the document area and puts the caret at its end. */
export function goToSection(app: WriteApp, s: Section) {
  const dom = app.editor.view.nodeDOM(s.pos) as HTMLElement | null;
  if (!dom) return;
  const areaTop = app.docArea.getBoundingClientRect().top;
  app.docArea.scrollTop += dom.getBoundingClientRect().top - areaTop - 24;
  const node = app.editor.state.doc.nodeAt(s.pos);
  const end = s.pos + 1 + (node?.content.size ?? 0);
  app.editor.chain().setTextSelection(end).focus(undefined, { scrollIntoView: false }).run();
}

/** The section in view: the last one above the middle of the document area. */
export function activeSection(app: WriteApp, list: Section[]): number {
  if (!list.length) return -1;
  const area = app.docArea;
  const line = area.getBoundingClientRect().top + area.clientHeight * 0.5;
  if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) return list.length - 1;
  let active = 0;
  list.forEach((s, i) => {
    const dom = app.editor.view.nodeDOM(s.pos) as HTMLElement | null;
    if (dom && dom.getBoundingClientRect().top <= line) active = i;
  });
  return active;
}
