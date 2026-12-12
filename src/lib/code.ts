// Syntax-highlighted code blocks: lowlight with a small, hand-picked language set
// (keeps the bundle small), plus a language picker on each block.
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import bash from 'highlight.js/lib/languages/bash';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';
import type { Node as PMNode } from '@tiptap/pm/model';
import { renderMath, renderMermaid, onRenderRefresh } from './render';
import { store } from './state';
import { svg } from './icons';
import { openMenu } from '../components/Menu';

// "math" and "mermaid" blocks hold source for the live preview; they get no syntax colours.
const plain = (name: string) => () => ({ name, contains: [] });
const lowlight = createLowlight({ bash, csharp, css, javascript, json, markdown, python, rust, sql, typescript, xml, yaml, math: plain('math'), mermaid: plain('mermaid') });

/** Picker entries: [language id, label]. '' = plain text. */
export const LANGUAGES: [string, string][] = [
  ['', 'Plain text'],
  ['bash', 'Bash'],
  ['csharp', 'C#'],
  ['css', 'CSS'],
  ['xml', 'HTML / XML'],
  ['javascript', 'JavaScript'],
  ['json', 'JSON'],
  ['markdown', 'Markdown'],
  ['math', 'Math (LaTeX)'],
  ['mermaid', 'Mermaid diagram'],
  ['python', 'Python'],
  ['rust', 'Rust'],
  ['sql', 'SQL'],
  ['typescript', 'TypeScript'],
  ['yaml', 'YAML'],
];

const ALIAS: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  html: 'xml', htm: 'xml', svg: 'xml', sh: 'bash', shell: 'bash', zsh: 'bash', ps: 'bash',
  py: 'python', rs: 'rust', cs: 'csharp', 'c#': 'csharp', yml: 'yaml', md: 'markdown',
};

/** Maps fence names people type (js, ts, html, sh, py…) to the picker's id. */
function canonical(lang: string | null | undefined): string {
  if (!lang) return '';
  const l = lang.toLowerCase();
  return ALIAS[l] ?? l;
}

export const CodeBlock = CodeBlockLowlight.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        // Math blocks are written as $$ … $$; everything else as a fenced block.
        serialize(state: any, node: PMNode) {
          const math = node.attrs.language === 'math';
          state.write(math ? '$$\n' : '```' + (node.attrs.language || '') + '\n');
          state.text(node.textContent, false);
          state.ensureNewLine();
          state.write(math ? '$$' : '```');
          state.closeBlock(node);
        },
      },
    };
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'code-block';
      // Language picker: the app's own dropdown, not a native <select>, so it looks like every other menu.
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'code-lang';
      select.contentEditable = 'false';
      select.tabIndex = -1;
      select.setAttribute('aria-haspopup', 'listbox');
      select.setAttribute('aria-expanded', 'false');
      const langLabel = document.createElement('span');
      const chev = document.createElement('span');
      chev.className = 'code-lang-chev';
      chev.innerHTML = svg('chevronDown');
      select.append(langLabel, chev);
      let value = '';
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      // Live preview (opt-in): rendered math or a diagram under the source.
      const preview = document.createElement('div');
      preview.className = 'code-preview';
      preview.contentEditable = 'false';
      preview.hidden = true;
      dom.append(select, pre, preview);

      let current = node;
      const sync = () => {
        const lang = canonical(current.attrs.language);
        value = lang;
        const name = LANGUAGES.find(([id]) => id === lang)?.[1] ?? lang;
        langLabel.textContent = name;
        select.setAttribute('aria-label', `Code language: ${name}`);
        code.className = lang ? `language-${lang}` : '';
      };
      sync();
      let seq = 0;
      let last = '';
      let timer = 0;
      const draw = () => {
        const lang = canonical(current.attrs.language);
        if (!store.get().liveBlocks || (lang !== 'math' && lang !== 'mermaid')) {
          preview.hidden = true;
          last = '';
          seq++;
          return;
        }
        const src = current.textContent;
        const key = `${lang}\n${store.get().look}:${store.get().accent}\n${src}`;
        if (key === last) return;
        last = key;
        preview.hidden = false;
        preview.dataset.kind = lang;
        const mine = ++seq;
        const tmp = document.createElement('div');
        const done = (lang === 'math' ? renderMath(tmp, src, true) : renderMermaid(tmp, src)).then(() => {
          if (mine !== seq) return;
          preview.replaceChildren(...tmp.childNodes);
          preview.classList.toggle('render-error', tmp.classList.contains('render-error'));
          preview.classList.toggle('is-empty', tmp.classList.contains('is-empty'));
        });
        void done;
      };
      const schedule = () => {
        clearTimeout(timer);
        timer = window.setTimeout(draw, 350);
      };
      draw();
      const off = onRenderRefresh(() => {
        last = '';
        draw();
      });
      const setLanguage = (lang: string) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos == null || !editor.isEditable) return;
        editor
          .chain()
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { ...current.attrs, language: lang || null });
            return true;
          })
          .focus(pos + 1)
          .run();
      };
      select.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault(); // keep the caret where it is
      });
      select.addEventListener('click', () => {
        const known = LANGUAGES.some(([id]) => id === value);
        const list: [string, string][] = known || !value ? LANGUAGES : [...LANGUAGES, [value, value]];
        openMenu(
          select,
          list.map(([id, label]) => ({ label, selected: id === value, run: () => setLanguage(id) })),
          { label: 'Code language', role: 'listbox', align: 'end', minWidth: 180 },
        );
      });
      return {
        dom,
        contentDOM: code,
        update: (n) => {
          if (n.type !== current.type) return false;
          current = n;
          sync();
          schedule();
          return true;
        },
        destroy: () => {
          clearTimeout(timer);
          off();
        },
        stopEvent: (e) => select.contains(e.target as Node),
        ignoreMutation: (m) => m.target === select || select.contains(m.target as Node) || preview.contains(m.target as Node),
      };
    };
  },
}).configure({ lowlight, defaultLanguage: null, HTMLAttributes: { spellcheck: 'false' } });
