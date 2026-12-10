// Export to Word (.docx) with the `docx` package. Loaded on demand.
import type { JSONContent } from '@tiptap/core';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';

type Resolve = (src: string) => Promise<string>;

const INK = '333E63';
const INK2 = '5D6480';
const LINE2 = 'C7CDD6';

interface Ctx {
  resolve: Resolve;
  serif: boolean;
  olInstance: number;
  /** Table header cells: bold text. */
  bold?: boolean;
}

async function toPng(dataUrl: string): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  const img = new Image();
  img.src = dataUrl;
  try {
    await img.decode();
  } catch {
    return null;
  }
  const maxW = 616; // the paper's text column, in px
  const scale = Math.min(1, maxW / (img.naturalWidth || maxW));
  const width = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || maxW * 0.6) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || width;
  canvas.height = img.naturalHeight || height;
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) return null;
  return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** Footnotes met while building the document, listed at the end. */
let footnotes: string[] = [];

function runs(nodes: JSONContent[] | undefined, base: IRunOptions = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const n of nodes ?? []) {
    if (n.type === 'mathInline') {
      out.push(new TextRun({ ...base, text: String(n.attrs?.tex ?? ''), font: 'Cambria Math', italics: true }));
      continue;
    }
    if (n.type === 'footnote') {
      footnotes.push(String(n.attrs?.text ?? ''));
      out.push(new TextRun({ ...base, text: String(footnotes.length), superScript: true }));
      continue;
    }
    if (n.type === 'hardBreak') {
      out.push(new TextRun({ ...base, text: '', break: 1 }));
      continue;
    }
    if (n.type !== 'text' || !n.text) continue;
    const o: Record<string, unknown> = { ...base, text: n.text };
    let href: string | null = null;
    for (const m of n.marks ?? []) {
      switch (m.type) {
        case 'bold':
          o.bold = true;
          break;
        case 'italic':
          o.italics = true;
          break;
        case 'underline':
          o.underline = {};
          break;
        case 'strike':
          o.strike = true;
          break;
        case 'highlight':
          o.highlight = 'yellow';
          break;
        case 'code':
          o.font = 'Consolas';
          break;
        case 'textStyle': {
          const px = parseFloat(m.attrs?.fontSize ?? '');
          if (px) o.size = Math.round(px * 0.75 * 2);
          break;
        }
        case 'link':
          href = m.attrs?.href ?? null;
          break;
      }
    }
    if (href) {
      out.push(new ExternalHyperlink({ link: href, children: [new TextRun({ ...(o as IRunOptions), style: 'Hyperlink' })] }));
    } else {
      out.push(new TextRun(o as IRunOptions));
    }
  }
  return out;
}

type Block = Paragraph | Table;

async function blocks(nodes: JSONContent[] | undefined, ctx: Ctx, depth = 0, quote = false): Promise<Block[]> {
  const out: Block[] = [];
  let first = depth === 0;
  for (const n of nodes ?? []) {
    switch (n.type) {
      case 'heading': {
        const level = n.attrs?.level ?? 1;
        out.push(
          new Paragraph({
            heading: level === 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
            children: runs(n.content),
          }),
        );
        break;
      }
      case 'paragraph': {
        const lead = first && out.length === 1 && depth === 0;
        out.push(
          new Paragraph({
            children: runs(n.content, ctx.bold ? { bold: true } : quote ? { italics: true, color: INK2, size: 27 } : lead ? { color: INK2, size: 27 } : {}),
            indent: quote ? { left: 360 } : undefined,
            border: quote ? { left: { style: BorderStyle.SINGLE, size: 12, color: LINE2, space: 12 } } : undefined,
          }),
        );
        break;
      }
      case 'blockquote':
        out.push(...(await blocks(n.content, ctx, depth, true)));
        break;
      case 'callout': {
        const kind = String(n.attrs?.kind ?? 'note');
        out.push(
          new Paragraph({
            children: [new TextRun({ text: kind.toUpperCase(), bold: true, size: 20, color: INK2 })],
            indent: { left: 360 },
            spacing: { after: 60 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: LINE2, space: 12 } },
          }),
        );
        out.push(...(await blocks(n.content, ctx, depth)));
        break;
      }
      case 'detailsSummary':
        out.push(new Paragraph({ children: runs(n.content, { bold: true }), spacing: { after: 120 } }));
        break;
      case 'toc':
        break;
      case 'bulletList':
      case 'orderedList':
      case 'taskList': {
        const instance = n.type === 'orderedList' ? ++ctx.olInstance : 0;
        for (const item of n.content ?? []) {
          const [head, ...rest] = item.content ?? [];
          const prefix = n.type === 'taskList' ? (item.attrs?.checked ? '☒ ' : '☐ ') : '';
          const done = n.type === 'taskList' && item.attrs?.checked;
          const children = runs(head?.content, done ? { strike: true, color: INK2 } : {});
          if (prefix) children.unshift(new TextRun({ text: prefix, font: 'Segoe UI Symbol' }));
          out.push(
            new Paragraph({
              children,
              ...(n.type === 'bulletList'
                ? { bullet: { level: Math.min(depth, 8) } }
                : n.type === 'orderedList'
                  ? { numbering: { reference: 'write-ol', level: Math.min(depth, 8), instance } }
                  : { indent: { left: 360 * depth } }),
            }),
          );
          out.push(...(await blocks(rest, ctx, depth + 1, quote)));
        }
        break;
      }
      case 'codeBlock': {
        const text = (n.content ?? []).map((c) => c.text ?? '').join('');
        out.push(
          new Paragraph({
            shading: { type: ShadingType.CLEAR, fill: 'FAFBFC', color: 'auto' },
            children: text.split('\n').map((line, i) => new TextRun({ text: line, font: 'Consolas', size: 20, break: i ? 1 : 0 })),
          }),
        );
        break;
      }
      case 'table': {
        const rows = n.content ?? [];
        const cols = Math.max(1, ...rows.map((r) => (r.content ?? []).reduce((a, c) => a + (c.attrs?.colspan ?? 1), 0)));
        const border = { style: BorderStyle.SINGLE, size: 4, color: LINE2 };
        const tableRows: TableRow[] = [];
        for (const r of rows) {
          const cells: TableCell[] = [];
          for (const c of r.content ?? []) {
            const header = c.type === 'tableHeader';
            const inner = await blocks(c.content, { ...ctx, bold: header }, depth + 1);
            cells.push(
              new TableCell({
                children: inner.length ? inner : [new Paragraph({ children: [] })],
                columnSpan: (c.attrs?.colspan ?? 1) > 1 ? c.attrs!.colspan : undefined,
                rowSpan: (c.attrs?.rowspan ?? 1) > 1 ? c.attrs!.rowspan : undefined,
                shading: header ? { type: ShadingType.CLEAR, fill: 'FAFBFC', color: 'auto' } : undefined,
                margins: { top: 60, bottom: 60, left: 120, right: 120 },
              }),
            );
          }
          const isHeader = (r.content ?? []).every((c) => c.type === 'tableHeader');
          tableRows.push(new TableRow({ children: cells, tableHeader: isHeader }));
        }
        out.push(
          new Table({
            rows: tableRows,
            width: { size: 100, type: WidthType.PERCENTAGE },
            columnWidths: Array.from({ length: cols }, () => Math.floor(9638 / cols)),
            borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
          }),
        );
        out.push(new Paragraph({ children: [], spacing: { after: 0 } }));
        break;
      }
      case 'horizontalRule':
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E3E6EC', space: 1 } }, children: [] }));
        break;
      case 'image': {
        try {
          const url = await ctx.resolve(n.attrs?.src ?? '');
          const png = await toPng(url);
          if (png) {
            out.push(
              new Paragraph({
                children: [new ImageRun({ type: 'png', data: png.data, transformation: { width: png.width, height: png.height } })],
              }),
            );
            break;
          }
        } catch {
          /* fall through to alt text */
        }
        out.push(new Paragraph({ children: [new TextRun({ text: n.attrs?.alt || 'Image', italics: true, color: INK2 })] }));
        break;
      }
      default:
        if (n.content) out.push(...(await blocks(n.content, ctx, depth, quote)));
    }
    first = false;
  }
  return out;
}

export async function toDocx(json: JSONContent, opts: { title: string; serif: boolean; resolve: Resolve }): Promise<Uint8Array> {
  const font = opts.serif ? 'Source Serif 4' : 'Segoe UI';
  const headFont = opts.serif ? 'Source Serif 4' : 'Segoe UI Semibold';
  const ctx: Ctx = { resolve: opts.resolve, serif: opts.serif, olInstance: 0 };
  footnotes = [];
  const children = await blocks(json.content, ctx);
  if (footnotes.length) {
    children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E3E6EC', space: 1 } }, children: [] }));
    footnotes.forEach((text, i) =>
      children.push(new Paragraph({ children: [new TextRun({ text: `${i + 1}. `, superScript: true }), new TextRun({ text, size: 20, color: INK2 })], spacing: { after: 80 } })),
    );
  }
  const doc = new Document({
    title: opts.title,
    creator: 'Write',
    styles: {
      default: {
        document: { run: { font, size: 24, color: INK }, paragraph: { spacing: { after: 240, line: 420 } } },
        heading1: { run: { font: headFont, size: 60, bold: true, color: INK }, paragraph: { spacing: { before: 120, after: 240, line: 360 } } },
        heading2: { run: { font: headFont, size: 36, bold: true, color: INK }, paragraph: { spacing: { before: 540, after: 180, line: 360 } } },
        heading3: { run: { font: headFont, size: 28, bold: true, color: INK }, paragraph: { spacing: { before: 420, after: 120 } } },
        hyperlink: { run: { color: 'C8246E', underline: {} } },
      },
    },
    numbering: {
      config: [
        {
          reference: 'write-ol',
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children }],
  });
  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}
