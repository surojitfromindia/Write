// Everything you can insert from the slash menu or the command palette.
import type { Editor } from '@tiptap/core';
import type { WriteApp } from '../app';
import { openTemplates } from '../components/Templates';
import { promptText } from '../components/Prompt';
import { CALLOUT_KINDS, insertBlocks } from './blocks';
import type { IconName } from './icons';
import { renderMath } from './render';

export interface Insertable {
  id: string;
  label: string;
  hint: string;
  icon: IconName;
  /** Extra words the filter matches. */
  keywords: string;
  run(app: WriteApp, editor: Editor): void | Promise<void>;
}

export function today(): string {
  return new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}
export function nowTime(): string {
  return new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

const text = (t: string) => ({ type: 'text', text: t });

export const INSERTABLES: Insertable[] = [
  { id: 'h1', label: 'Heading 1', hint: 'Big section title', icon: 'heading', keywords: 'title h1 #', run: (_a, e) => void e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', hint: 'Medium section title', icon: 'heading', keywords: 'subtitle h2 ##', run: (_a, e) => void e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', hint: 'Small section title', icon: 'heading', keywords: 'h3 ###', run: (_a, e) => void e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'bullets', label: 'Bulleted list', hint: 'A simple list', icon: 'list', keywords: 'ul unordered bullet', run: (_a, e) => void e.chain().focus().toggleBulletList().run() },
  { id: 'numbers', label: 'Numbered list', hint: 'A list in order', icon: 'listOrdered', keywords: 'ol ordered numbers', run: (_a, e) => void e.chain().focus().toggleOrderedList().run() },
  { id: 'tasks', label: 'Checklist', hint: 'Track things to do', icon: 'listChecks', keywords: 'todo task checkbox', run: (_a, e) => void e.chain().focus().toggleTaskList().run() },
  { id: 'quote', label: 'Quote', hint: 'Set text apart', icon: 'quote', keywords: 'blockquote cite', run: (_a, e) => void e.chain().focus().toggleBlockquote().run() },
  { id: 'code', label: 'Code block', hint: 'Code with syntax colours', icon: 'code', keywords: 'pre snippet program', run: (_a, e) => void e.chain().focus().toggleCodeBlock().run() },
  { id: 'divider', label: 'Divider', hint: 'A horizontal line', icon: 'minus', keywords: 'hr rule line separator', run: (_a, e) => void e.chain().focus().setHorizontalRule().run() },
  { id: 'table', label: 'Table', hint: '3 × 3 with a header row', icon: 'table', keywords: 'grid rows columns', run: (a) => a.insertTable() },
  { id: 'image', label: 'Image…', hint: 'From a file', icon: 'image', keywords: 'picture photo', run: (a) => a.insertImage() },
  ...CALLOUT_KINDS.map(
    (k): Insertable => ({
      id: 'callout-' + k.id,
      label: `Callout: ${k.label}`,
      hint: 'A highlighted box',
      icon: k.icon,
      keywords: 'callout admonition alert box ' + k.id,
      run: (_a, e) => void e.chain().focus().wrapIn('callout', { kind: k.id }).run(),
    }),
  ),
  {
    id: 'toggle',
    label: 'Toggle section',
    hint: 'Collapsible content',
    icon: 'chevronRight',
    keywords: 'collapse details summary accordion fold',
    run: (_a, e) =>
      insertBlocks(
        e,
        [{ type: 'details', attrs: { open: true }, content: [{ type: 'detailsSummary', content: [text('Toggle title')] }, { type: 'paragraph' }] }],
        'first-text',
      ),
  },
  {
    id: 'math',
    label: 'Math block',
    hint: 'A formula on its own line (LaTeX)',
    icon: 'sigma',
    keywords: 'latex katex equation formula $$',
    run: (_a, e) => insertBlocks(e, [{ type: 'codeBlock', attrs: { language: 'math' }, content: [text('E = mc^2')] }], 'first-text'),
  },
  {
    id: 'math-inline',
    label: 'Inline math…',
    hint: 'A formula inside a sentence',
    icon: 'sigma',
    keywords: 'latex katex equation formula $',
    run: async (_a, e) => {
      const tex = await promptText({
        title: 'Insert formula',
        label: 'TeX',
        placeholder: 'e.g. x^2 + y^2 = z^2',
        mono: true,
        confirm: 'Insert',
        preview: (el, v) => void renderMath(el, v, false),
      });
      if (tex?.trim()) e.chain().focus().insertContent({ type: 'mathInline', attrs: { tex: tex.trim() } }).run();
      else e.commands.focus();
    },
  },
  {
    id: 'diagram',
    label: 'Diagram',
    hint: 'A Mermaid flowchart, sequence…',
    icon: 'workflow',
    keywords: 'mermaid flowchart graph chart sequence uml',
    run: (_a, e) =>
      insertBlocks(e, [{ type: 'codeBlock', attrs: { language: 'mermaid' }, content: [text('flowchart LR\n  A[Idea] --> B[Draft] --> C[Publish]')] }], 'first-text'),
  },
  {
    id: 'footnote',
    label: 'Footnote…',
    hint: 'A numbered note',
    icon: 'asterisk',
    keywords: 'note reference citation endnote',
    run: async (_a, e) => {
      const note = await promptText({ title: 'Insert footnote', label: 'Footnote text', multiline: true, confirm: 'Insert' });
      if (note?.trim()) e.chain().focus().insertContent({ type: 'footnote', attrs: { text: note.trim().replace(/\s*\n\s*/g, ' ') } }).run();
      else e.commands.focus();
    },
  },
  {
    id: 'toc',
    label: 'Table of contents',
    hint: 'Links to your headings',
    icon: 'listTree',
    keywords: 'toc contents outline index',
    run: (_a, e) => insertBlocks(e, [{ type: 'toc' }]),
  },
  { id: 'date', label: 'Today’s date', get hint() { return today(); }, icon: 'calendar', keywords: 'day time stamp', run: (_a, e) => void e.chain().focus().insertContent(today()).run() },
  { id: 'time', label: 'Current time', get hint() { return nowTime(); }, icon: 'calendar', keywords: 'clock hour', run: (_a, e) => void e.chain().focus().insertContent(nowTime()).run() },
  { id: 'template', label: 'Template…', hint: 'Meeting notes, journal, blog post', icon: 'template', keywords: 'new from template meeting journal blog', run: (a) => openTemplates(a) },
];

/** Higher score = better match; 0 = no match. */
export function scoreInsertable(item: Insertable, q: string): number {
  if (!q) return 1;
  const label = item.label.toLowerCase();
  if (label.startsWith(q)) return 4;
  if (label.split(/\s+/).some((w) => w.startsWith(q))) return 3;
  if (label.includes(q)) return 2;
  if (item.keywords.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))) return 2;
  return 0;
}
