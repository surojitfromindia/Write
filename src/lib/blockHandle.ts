// Block handles: a ⋮⋮ grip in the left margin beside the block under the pointer.
// Drag it to move the block; click it for a menu (turn into, duplicate, move, delete).
// Only top-level blocks get one: a whole list, table or callout moves as a piece.
import { Extension, type Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { openMenu, type MenuItem } from '../components/Menu';
import type { IconName } from './icons';
import { store } from './state';

const GRIP =
  '<svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="3" cy="3" r="1.3"/><circle cx="7" cy="3" r="1.3"/><circle cx="3" cy="8" r="1.3"/><circle cx="7" cy="8" r="1.3"/><circle cx="3" cy="13" r="1.3"/><circle cx="7" cy="13" r="1.3"/></svg>';

/** The top-level block (index and position) whose DOM is `el` or holds it. */
function blockAt(view: EditorView, el: Element | null): { pos: number; node: PMNode; dom: HTMLElement } | null {
  let cur: Element | null = el;
  while (cur && cur.parentElement !== view.dom) cur = cur.parentElement;
  if (!cur) return null;
  let pos = 0;
  for (let i = 0; i < view.state.doc.childCount; i++) {
    const node = view.state.doc.child(i);
    if (view.nodeDOM(pos) === cur) return { pos, node, dom: cur as HTMLElement };
    pos += node.nodeSize;
  }
  return null;
}

function turnInto(editor: Editor, pos: number, kind: string) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return;
  // Put the caret in the block, then use the usual commands (they handle lists and wrapping).
  const inside = Math.min(pos + 1 + (node.isTextblock ? node.content.size : 1), editor.state.doc.content.size);
  const c = editor.chain().focus().setTextSelection(inside);
  const plain = c.clearNodes();
  switch (kind) {
    case 'p':
      plain.setParagraph().run();
      break;
    case 'h1':
    case 'h2':
    case 'h3':
      plain.setHeading({ level: Number(kind[1]) as 1 | 2 | 3 }).run();
      break;
    case 'ul':
      plain.toggleBulletList().run();
      break;
    case 'ol':
      plain.toggleOrderedList().run();
      break;
    case 'task':
      plain.toggleTaskList().run();
      break;
    case 'quote':
      plain.setBlockquote().run();
      break;
  }
}

function move(editor: Editor, pos: number, dir: -1 | 1) {
  const { doc } = editor.state;
  const $pos = doc.resolve(pos);
  const index = $pos.index(0);
  const node = doc.child(index);
  const other = index + dir;
  if (other < 0 || other >= doc.childCount) return;
  const tr = editor.state.tr;
  if (dir === 1) {
    const next = doc.child(other);
    tr.replaceWith(pos, pos + node.nodeSize + next.nodeSize, Fragment.from([next, node]));
    tr.setSelection(NodeSelection.create(tr.doc, pos + next.nodeSize));
  } else {
    const prev = doc.child(other);
    const start = pos - prev.nodeSize;
    tr.replaceWith(start, pos + node.nodeSize, Fragment.from([node, prev]));
    tr.setSelection(NodeSelection.create(tr.doc, start));
  }
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

export const BlockHandle = Extension.create({
  name: 'blockHandle',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('blockHandle'),
        view: (view) => {
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.className = 'block-handle';
          handle.draggable = true;
          handle.tabIndex = -1;
          handle.innerHTML = GRIP;
          handle.title = 'Drag to move, click for options';
          handle.setAttribute('aria-label', 'Block options');
          handle.hidden = true;
          let current: { pos: number; node: PMNode; dom: HTMLElement } | null = null;
          let area: HTMLElement | null = null;

          const place = () => {
            if (!current || !area) return;
            const a = area.getBoundingClientRect();
            const r = current.dom.getBoundingClientRect();
            const text = view.dom.getBoundingClientRect();
            // Centre on the first line of the block.
            const cs = getComputedStyle(current.dom);
            const zoom = store.get().zoom / 100;
            const line = (parseFloat(cs.lineHeight) || 28) * zoom;
            const padTop = (parseFloat(cs.paddingTop) || 0) * zoom;
            handle.style.top = r.top - a.top + area.scrollTop + padTop + line / 2 - 12 + 'px';
            handle.style.left = text.left - a.left - 44 + 'px';
          };
          const show = (b: typeof current) => {
            current = b;
            if (!b || !view.editable) {
              handle.hidden = true;
              return;
            }
            handle.hidden = false;
            place();
          };

          const attach = () => {
            const a = view.dom.closest('.doc-area') as HTMLElement | null;
            if (a === area) return;
            area = a;
            a?.append(handle);
          };
          attach();

          const onMove = (e: MouseEvent) => {
            if (e.target === handle || handle.contains(e.target as Node)) return;
            if (handle.classList.contains('open')) return;
            const text = view.dom.getBoundingClientRect();
            if (e.clientY < text.top || e.clientY > text.bottom) return show(null);
            // Probe just inside the text column at the pointer's height, so the margin counts too.
            const probe = document.elementFromPoint(Math.min(text.right - 4, Math.max(text.left + 8, e.clientX)), e.clientY);
            if (!probe || !view.dom.contains(probe)) return;
            const b = blockAt(view, probe);
            if (b?.dom !== current?.dom) show(b);
          };
          const onLeave = (e: MouseEvent) => {
            if (handle.classList.contains('open')) return;
            if (e.relatedTarget && (handle.contains(e.relatedTarget as Node) || area?.contains(e.relatedTarget as Node))) return;
            show(null);
          };
          const host = () => area;
          const bind = () => {
            host()?.addEventListener('mousemove', onMove);
            host()?.addEventListener('mouseleave', onLeave);
            host()?.addEventListener('scroll', place, { passive: true });
          };
          bind();

          handle.addEventListener('mousedown', (e) => e.stopPropagation());
          handle.addEventListener('dragstart', (e) => {
            if (!current || !e.dataTransfer) return;
            const pos = current.pos;
            const sel = NodeSelection.create(view.state.doc, pos);
            view.dispatch(view.state.tr.setSelection(sel));
            const slice = sel.content();
            const { dom, text } = view.serializeForClipboard(slice);
            e.dataTransfer.clearData();
            e.dataTransfer.setData('text/html', dom.innerHTML);
            e.dataTransfer.setData('text/plain', text);
            e.dataTransfer.effectAllowed = 'copyMove';
            e.dataTransfer.setDragImage(current.dom, 0, 0);
            // ProseMirror moves the slice on drop, as for a dragged selection.
            view.dragging = { slice, move: true };
            handle.classList.add('dragging');
          });
          handle.addEventListener('dragend', () => {
            handle.classList.remove('dragging');
            show(null);
          });
          handle.addEventListener('click', () => {
            if (!current) return;
            const pos = current.pos;
            const node = current.node;
            const index = view.state.doc.resolve(pos).index(0);
            const text = node.isTextblock || ['bulletList', 'orderedList', 'taskList', 'blockquote'].includes(node.type.name);
            const kind = node.type.name === 'heading' ? `h${node.attrs.level}` : { paragraph: 'p', bulletList: 'ul', orderedList: 'ol', taskList: 'task', blockquote: 'quote' }[node.type.name];
            const into = (k: string, label: string, icon: IconName): MenuItem => ({
              label,
              icon,
              selected: k === kind,
              run: () => turnInto(editor, pos, k),
            });
            const items: MenuItem[] = [
              ...(text
                ? ([
                    { head: 'Turn into' },
                    into('p', 'Text', 'pilcrow'),
                    into('h1', 'Heading 1', 'heading'),
                    into('h2', 'Heading 2', 'heading'),
                    into('h3', 'Heading 3', 'heading'),
                    into('ul', 'Bulleted list', 'list'),
                    into('ol', 'Numbered list', 'listOrdered'),
                    into('task', 'Checklist', 'listChecks'),
                    into('quote', 'Quote', 'quote'),
                    { sep: true },
                  ] as MenuItem[])
                : []),
              {
                label: 'Duplicate',
                icon: 'copy',
                run: () => {
                  const n = view.state.doc.nodeAt(pos);
                  if (!n) return;
                  view.dispatch(view.state.tr.insert(pos + n.nodeSize, n.copy(n.content)).scrollIntoView());
                  view.focus();
                },
              },
              { label: 'Move up', icon: 'chevronUp', disabled: index === 0, run: () => move(editor, pos, -1) },
              { label: 'Move down', icon: 'chevronDown', disabled: index >= view.state.doc.childCount - 1, run: () => move(editor, pos, 1) },
              { sep: true },
              {
                label: 'Delete',
                icon: 'trash',
                cls: 'danger',
                run: () => {
                  const n = view.state.doc.nodeAt(pos);
                  if (!n) return;
                  const tr = view.state.tr.delete(pos, pos + n.nodeSize);
                  if (!tr.doc.childCount) tr.insert(0, view.state.schema.nodes.paragraph.create());
                  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))));
                  view.dispatch(tr);
                  view.focus();
                },
              },
            ];
            handle.classList.add('open');
            openMenu(handle, items, { label: 'Block options', minWidth: 200 });
            // The menu restores focus to the handle when it closes; watch for that.
            const done = new MutationObserver(() => {
              if (handle.getAttribute('aria-expanded') === 'true') return;
              handle.classList.remove('open');
              done.disconnect();
              show(null);
            });
            done.observe(handle, { attributes: true, attributeFilter: ['aria-expanded'] });
          });

          return {
            update: () => {
              attach();
              if (current && !view.dom.contains(current.dom)) show(null);
              else place();
            },
            destroy: () => {
              host()?.removeEventListener('mousemove', onMove);
              host()?.removeEventListener('mouseleave', onLeave);
              host()?.removeEventListener('scroll', place);
              handle.remove();
            },
          };
        },
      }),
    ];
  },
});
