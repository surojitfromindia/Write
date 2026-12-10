// Reading and writing documents in .md, .txt and .html.
import { generateJSON, getHTMLFromFragment, getText, getTextSerializersFromSchema, type Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { footnoteDefinitions } from './blocks';
import { escapeHtml } from './dom';
import { LOCK_BYPASS } from './lock';
import type { Format } from './state';

export function getMarkdown(editor: Editor): string {
  return serializeDoc(editor, editor.state.doc, 'md', '');
}

/** Footnotes are numbered in reading order and listed at the end of an HTML document. */
function numberFootnotes(html: string): string {
  if (!html.includes('data-footnote')) return html;
  const dom = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const notes = [...dom.querySelectorAll('sup[data-footnote]')];
  if (!notes.length) return html;
  const list = dom.createElement('ol');
  list.className = 'footnotes';
  notes.forEach((sup, i) => {
    sup.textContent = String(i + 1);
    sup.id = `fnref${i + 1}`;
    const li = dom.createElement('li');
    li.id = `fn${i + 1}`;
    li.textContent = sup.getAttribute('data-footnote') ?? '';
    list.append(li);
  });
  dom.body.append(dom.createElement('hr'), list);
  return dom.body.innerHTML;
}

export function serialize(editor: Editor, format: Format, title: string): string {
  return serializeDoc(editor, editor.state.doc, format, title);
}

/** Serializes any document (not only the one in the view), e.g. a background tab. */
export function serializeDoc(editor: Editor, doc: PMNode, format: Format, title: string): string {
  if (format === 'txt') {
    return getText(doc, { blockSeparator: '\n\n', textSerializers: getTextSerializersFromSchema(editor.schema) }).trimEnd() + '\n';
  }
  if (format === 'html') return standaloneHtml(numberFootnotes(getHTMLFromFragment(doc.content, editor.schema)), title);
  let md = (editor.storage as unknown as { markdown: { serializer: { serialize(d: PMNode): string } } }).markdown.serializer.serialize(doc);
  const notes = footnoteDefinitions(doc);
  if (notes) md = md.replace(/\n*$/, '\n\n') + notes;
  return md.endsWith('\n') ? md : md + '\n';
}

/** A fresh state (no history) for `doc`, with the editor's plugins (find, highlighting, history…). */
export function freshState(editor: Editor, doc?: PMNode): EditorState {
  return EditorState.create({ schema: editor.schema, doc: doc ?? editor.schema.topNodeType.createAndFill()!, plugins: editor.state.plugins });
}

/** Loads a document. Opening is not an edit (kept out of undo history); restoring a version is (`undoable`). */
export function load(editor: Editor, contents: string, format: Format, undoable = false) {
  const hist = undoable;
  if (format === 'md') {
    editor.chain().setMeta('addToHistory', hist).setMeta(LOCK_BYPASS, true).setContent(contents, false).run();
  } else if (format === 'txt') {
    const paragraphs = contents.replace(/\r\n?/g, '\n').split(/\n{2,}/);
    const json: JSONContent = {
      type: 'doc',
      content: paragraphs.map((p) => ({
        type: 'paragraph',
        content: p
          ? p.split('\n').flatMap((line, i) => [
              ...(i ? [{ type: 'hardBreak' }] : []),
              ...(line ? [{ type: 'text', text: line }] : []),
            ])
          : undefined,
      })),
    };
    editor.chain().setMeta('addToHistory', hist).setMeta(LOCK_BYPASS, true).setContent(json, false).run();
  } else {
    const doc = new DOMParser().parseFromString(contents, 'text/html');
    doc.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach((n) => n.remove());
    const json = generateJSON(doc.body.innerHTML, editor.extensionManager.extensions);
    editor.chain().setMeta('addToHistory', hist).setMeta(LOCK_BYPASS, true).setContent(json, false).run();
  }
  if (!undoable) resetHistory(editor);
}

/** Nothing to undo back to after a load: start from a fresh state (clears history). */
export function resetHistory(editor: Editor) {
  const fresh = EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins, schema: editor.state.schema });
  editor.view.updateState(fresh);
}

const EXPORT_CSS = `
body{margin:0;background:#f5f6f8;color:#333e63;font:16px/28px -apple-system,BlinkMacSystemFont,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif}
main{max-width:760px;margin:40px auto;background:#fff;border:1px solid #e3e6ec;box-shadow:0 1px 4px rgba(16,24,40,.08);padding:56px 72px 72px;box-sizing:border-box}
h1{font-size:40px;line-height:48px;letter-spacing:-1px;margin:8px 0 16px}
h1+p{font-size:18px;line-height:30px;color:#5d6480;margin:0}
h2{font-size:24px;line-height:32px;letter-spacing:-.5px;margin:36px 0 12px}
h3{font-size:19px;line-height:28px;margin:28px 0 8px}
p{margin:0 0 16px}ul,ol{margin:0 0 16px;padding-left:24px}li>p{margin:0}
blockquote{margin:24px 0;padding:4px 0 4px 24px;border-left:2px solid #c7cdd6;font-style:italic;font-size:18px;line-height:30px;color:#5d6480}
blockquote p{margin:0}
ul[data-type=taskList]{list-style:none;padding:0}ul[data-type=taskList] li{display:flex;gap:12px}
ul[data-type=taskList] li[data-checked=true]>div{color:#5d6480;text-decoration:line-through;text-decoration-color:#c7cdd6}
input[type=checkbox]{accent-color:#2b3558;margin-top:6px}
a{color:#c8246e}mark{background:#fff1b8}
code{font-family:'Cascadia Mono',Consolas,monospace;font-size:.875em;background:#fafbfc;border:1px solid #e3e6ec;padding:0 4px}
pre{background:#fafbfc;border:1px solid #e3e6ec;padding:16px;overflow:auto}pre code{border:0;padding:0}
.hljs-keyword,.hljs-literal{color:#8b2fb5}.hljs-string,.hljs-regexp{color:#1a7f37}.hljs-comment{color:#5d6480;font-style:italic}.hljs-number{color:#a64d00}.hljs-title,.hljs-section{color:#0550ae}.hljs-attr,.hljs-attribute,.hljs-property{color:#953800}.hljs-built_in,.hljs-type,.hljs-tag{color:#0e6e74}
table{border-collapse:collapse;width:100%;margin:0 0 16px}th,td{border:1px solid #c7cdd6;padding:6px 10px;vertical-align:top;text-align:start}th{background:#fafbfc;font-weight:600}th>p,td>p{margin:0}
img{max-width:100%}hr{border:0;border-top:1px solid #e3e6ec;margin:32px 0}
div[data-callout]{margin:0 0 16px;padding:12px 16px;border-left:3px solid #c7cdd6;background:#fafbfc}div[data-callout]::before{display:block;font-weight:700;font-size:13px;letter-spacing:.04em;text-transform:uppercase;margin-bottom:4px;content:attr(data-callout)}div[data-callout]>:last-child{margin-bottom:0}
details{margin:0 0 16px}summary{cursor:pointer;font-weight:600}
span[data-math]{font-family:'Cascadia Mono',Consolas,monospace}sup[data-footnote]{font-size:.75em}ol.footnotes{font-size:14px;color:#5d6480}
@media print{body{background:#fff}main{border:0;box-shadow:none;margin:0;padding:0;max-width:none}}`;

export function standaloneHtml(body: string, title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Write">
<title>${escapeHtml(title)}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}
