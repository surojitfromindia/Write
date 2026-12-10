// The formatting dock: a small floating bar with the everyday controls; the rest
// sit behind its "+" menu. Buttons reflect the current selection's marks.
import type { Editor } from '@tiptap/core';
import type { WriteApp } from '../app';
import { h, setPressed } from '../lib/dom';
import { svg, type IconName } from '../lib/icons';
import { store } from '../lib/state';
import { openMenu, type MenuItem } from './Menu';
import { shareMenu } from './menus';

export const FONT_SIZES = [12, 14, 15, 16, 18, 20, 24, 30, 36];

type BlockKind = 'p' | 'h1' | 'h2' | 'h3' | 'quote' | 'code';
export const BLOCKS: { kind: BlockKind; label: string; kbd: string; cls: string }[] = [
  { kind: 'p', label: 'Normal text', kbd: 'Ctrl+Alt+0', cls: 'p' },
  { kind: 'h1', label: 'Heading 1', kbd: 'Ctrl+Alt+1', cls: 'h1' },
  { kind: 'h2', label: 'Heading 2', kbd: 'Ctrl+Alt+2', cls: 'h2' },
  { kind: 'h3', label: 'Heading 3', kbd: 'Ctrl+Alt+3', cls: 'h3' },
  { kind: 'quote', label: 'Quote', kbd: 'Ctrl+Shift+B', cls: 'quote' },
  { kind: 'code', label: 'Code', kbd: 'Ctrl+Alt+C', cls: 'code' },
];

export function currentBlock(editor: Editor): BlockKind {
  if (editor.isActive('codeBlock')) return 'code';
  if (editor.isActive('heading', { level: 1 })) return 'h1';
  if (editor.isActive('heading', { level: 2 })) return 'h2';
  if (editor.isActive('heading', { level: 3 })) return 'h3';
  if (editor.isActive('blockquote')) return 'quote';
  return 'p';
}

export function currentFontSize(editor: Editor): number {
  const set = parseFloat(editor.getAttributes('textStyle').fontSize ?? '');
  if (set) return Math.round(set);
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const el = (node.nodeType === 1 ? node : node.parentElement) as HTMLElement | null;
  return el ? Math.round(parseFloat(getComputedStyle(el).fontSize) || 16) : 16;
}

export function Toolbar(app: WriteApp) {
  const ed = () => app.editor;
  const btn = (icon: IconName, label: string, kbd: string | null, run: () => void) =>
    h('button', {
      class: 'ib',
      type: 'button',
      'aria-label': label,
      title: kbd ? `${label} (${kbd})` : label,
      html: svg(icon),
      onclick: run,
    });
  const sep = () => h('span', { class: 'sep', 'aria-hidden': 'true' });

  const outlineBtn = btn('panelLeft', 'Show outline', 'Ctrl+\\', () => app.toggleOutline());
  outlineBtn.setAttribute('aria-pressed', 'true');

  const blockLabel = h('span', { class: 'dd-label' }, 'Normal text');
  const blockBtn = h(
    'button',
    { class: 'ib dd block', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': 'Text style', title: 'Text style' },
    blockLabel,
    h('span', { html: svg('chevronDown'), style: 'display:flex' }),
  );
  blockBtn.addEventListener('click', () => {
    const cur = currentBlock(ed());
    const items: MenuItem[] = BLOCKS.map((b) => ({
      label: b.label,
      cls: b.cls,
      kbd: b.kbd,
      selected: b.kind === cur,
      run: () => app.setBlock(b.kind),
    }));
    openMenu(blockBtn, items, { label: 'Text style', role: 'listbox', minWidth: 240 });
  });

  const marks: [HTMLButtonElement, () => boolean][] = [];
  const mark = (icon: IconName, label: string, kbd: string, name: string, run: () => void) => {
    const b = btn(icon, label, kbd, run);
    b.setAttribute('aria-pressed', 'false');
    marks.push([b, () => ed().isActive(name)]);
    return b;
  };

  const share = h(
    'button',
    { class: 'cta share', type: 'button', title: 'Share and export', 'aria-label': 'Share and export', 'aria-haspopup': 'menu', 'aria-expanded': 'false', html: svg('share') },
  );
  share.addEventListener('click', () => shareMenu(app, share));

  // Everything that isn't an everyday control lives behind one "+" menu, so the dock stays small.
  const plusBtn: HTMLButtonElement = h('button', {
    class: 'ib plus',
    type: 'button',
    'aria-label': 'More formatting and insert',
    title: 'More formatting and insert',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    html: svg('plus'),
  });
  plusBtn.addEventListener('click', () => {
    const e = ed();
    const openSizes = () =>
      setTimeout(() => {
        const cur = currentFontSize(e);
        const hasSize = !!e.getAttributes('textStyle').fontSize;
        openMenu(
          plusBtn,
          [
            { label: 'Default', selected: !hasSize, run: () => app.setFontSize(null) },
            { sep: true },
            ...FONT_SIZES.map((px) => ({ label: String(px), selected: hasSize && px === cur, run: () => app.setFontSize(px) })),
          ],
          { label: 'Font size', role: 'listbox', minWidth: 120 },
        );
      });
    const items: MenuItem[] = [
      { head: 'Format' },
      { label: 'Strikethrough', icon: 'strike', kbd: 'Ctrl+Shift+X', selected: e.isActive('strike'), run: () => e.chain().focus().toggleStrike().run() },
      { label: 'Highlight', icon: 'highlight', kbd: 'Ctrl+Shift+H', selected: e.isActive('highlight'), run: () => e.chain().focus().toggleHighlight().run() },
      { label: `Text size · ${currentFontSize(e)}`, icon: 'heading', run: openSizes },
      { head: 'Blocks' },
      { label: 'Numbered list', icon: 'listOrdered', kbd: 'Ctrl+Shift+7', selected: e.isActive('orderedList'), run: () => e.chain().focus().toggleOrderedList().run() },
      { label: 'Quote', icon: 'quote', kbd: 'Ctrl+Shift+B', selected: e.isActive('blockquote'), run: () => e.chain().focus().toggleBlockquote().run() },
      { label: 'Code block', icon: 'code', kbd: 'Ctrl+Alt+C', selected: e.isActive('codeBlock'), run: () => e.chain().focus().toggleCodeBlock().run() },
      { head: 'Insert' },
      { label: 'Image…', icon: 'image', run: () => void app.insertImage() },
      { label: 'Table', icon: 'table', run: () => app.insertTable() },
      { sep: true },
      { label: 'Undo', icon: 'undo', kbd: 'Ctrl+Z', run: () => e.chain().focus().undo().run() },
      { label: 'Redo', icon: 'redo', kbd: 'Ctrl+Y', run: () => e.chain().focus().redo().run() },
    ];
    openMenu(plusBtn, items, { label: 'More formatting and insert', minWidth: 248 });
  });

  // The dock: a small floating bar with only the everyday controls.
  const el = h(
    'div',
    { class: 'toolbar dock', role: 'toolbar', 'aria-label': 'Formatting' },
    outlineBtn,
    sep(),
    blockBtn,
    sep(),
    mark('bold', 'Bold', 'Ctrl+B', 'bold', () => ed().chain().focus().toggleBold().run()),
    mark('italic', 'Italic', 'Ctrl+I', 'italic', () => ed().chain().focus().toggleItalic().run()),
    mark('underline', 'Underline', 'Ctrl+U', 'underline', () => ed().chain().focus().toggleUnderline().run()),
    mark('link', 'Insert link', 'Ctrl+K', 'link', () => app.hooks.openLink()),
    sep(),
    mark('list', 'Bulleted list', 'Ctrl+Shift+8', 'bulletList', () => ed().chain().focus().toggleBulletList().run()),
    mark('listChecks', 'Checklist', 'Ctrl+Shift+9', 'taskList', () => ed().chain().focus().toggleTaskList().run()),
    plusBtn,
    sep(),
    btn('search', 'Find', 'Ctrl+F', () => app.hooks.openFind(false)),
    share,
  );

  // Clicking a toolbar button must not steal the editor's selection.
  el.addEventListener('mousedown', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b && !b.hasAttribute('aria-haspopup')) e.preventDefault();
  });

  const update = () => {
    const editor = ed();
    for (const [b, active] of marks) setPressed(b, active());
    const cur = currentBlock(editor);
    blockLabel.textContent = BLOCKS.find((b) => b.kind === cur)!.label;
  };

  store.on((s, c) => {
    if (c.has('outline') || c.has('focus')) setPressed(outlineBtn, s.outline && !s.focus);
  });
  setPressed(outlineBtn, store.get().outline);

  return { el, update };
}
