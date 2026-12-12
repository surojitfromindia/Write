// The document area: a scrolling --page surface holding the paper and TipTap.
import { Editor as TipTap, type AnyExtension } from '@tiptap/core';
import CharacterCount from '@tiptap/extension-character-count';
import Highlight from '@tiptap/extension-highlight';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import TextStyle from '@tiptap/extension-text-style';
import Typography from '@tiptap/extension-typography';
import Underline from '@tiptap/extension-underline';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';
import { CodeBlock } from '../lib/code';
import { h } from '../lib/dom';
import { isMac } from '../lib/platform';
import { Comment, Find, FocusDim, FontSize, LocalImage, StrikeX } from '../lib/extensions';
import { Callout, Details, DetailsSummary, Footnote, MarkdownExtras, MathInline, Toc } from '../lib/blocks';
import { Lock } from '../lib/lock';
import { RepeatedWords } from '../lib/repeated';
import { Slash } from '../lib/slash';
import { Snippets } from '../lib/snippets';
import { WikiLinks, WikiText } from '../lib/wikilinks';
import { BlockHandle } from '../lib/blockHandle';
import { DateChip } from '../lib/dates';
import { Fold } from '../lib/fold';
import { GrammarColours } from '../lib/grammar';
import { LinkCard } from '../lib/linkCard';

export function DocArea() {
  // Draft / last-edited line; shown in the status bar rather than on the page.
  const meta = h('span', { class: 'meta' });
  const mount = h('div', {});
  const paper = h('article', { class: 'paper' }, mount);
  const area = h('main', { class: 'doc-area scroll' }, paper);
  return { area, paper, meta, mount };
}

export function createEditor(mount: HTMLElement, onImageFiles: (files: File[]) => void) {
  const imageFiles = (list: FileList | null | undefined) =>
    [...(list ?? [])].filter((f) => /^image\/(png|jpe?g|gif|webp|bmp|svg\+xml)$/.test(f.type));

  return new TipTap({
    element: mount,
    // Each editor (one per pane) needs its own extension instances: TipTap keeps
    // an extension's storage (word counts, Markdown parser…) on the instance.
    extensions: ([
      StarterKit.configure({
        strike: false,
        codeBlock: false,
        text: false, // WikiText: keeps [[links]] unescaped in Markdown
        heading: { levels: [1, 2, 3] },
        dropcursor: { color: 'var(--brand-text)', width: 2 },
      }),
      WikiText,
      WikiLinks,
      StrikeX,
      CodeBlock,
      Underline,
      Highlight,
      TextStyle,
      FontSize,
      Comment,
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        protocols: ['mailto'],
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
      }),
      Table.configure({ resizable: false, HTMLAttributes: { class: 'doc-table' } }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      LocalImage,
      Placeholder.configure({
        placeholder: ({ editor, node }) => {
          if (!editor.isEmpty) return node.type.name === 'heading' ? 'Heading' : '';
          // Only a plain paragraph gets the hint; on an empty list or checklist
          // it would sit on top of the bullet or checkbox.
          return node.type.name === 'paragraph' ? `Start writing, or press ${isMac ? '⌘/' : 'Ctrl /'} for commands` : '';
        },
      }),
      CharacterCount,
      Typography,
      Find,
      FocusDim,
      // Extras: always part of the document model (so files round-trip); their menus and live
      // previews are switched on in Settings.
      Callout,
      Details,
      DetailsSummary,
      Toc,
      MathInline,
      Footnote,
      MarkdownExtras,
      Slash,
      Snippets,
      RepeatedWords,
      GrammarColours,
      LinkCard,
      DateChip,
      Fold,
      BlockHandle,
      Lock,
      Markdown.configure({
        html: true,
        tightLists: true,
        bulletListMarker: '-',
        linkify: false,
        breaks: false,
        transformPastedText: true,
        transformCopiedText: false,
      }),
    ] as AnyExtension[]).map((e) => e.configure()),
    editorProps: {
      attributes: {
        class: 'doc',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': 'Document',
      },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData?.files);
        if (!files.length) return false;
        event.preventDefault();
        onImageFiles(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = imageFiles((event as DragEvent).dataTransfer?.files);
        if (!files.length) return false;
        event.preventDefault();
        onImageFiles(files);
        return true;
      },
    },
  });
}
