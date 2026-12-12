// Help: every feature, what it does and how to use it. Sections on the left, a search
// box over everything, and shortcuts shown in this OS's style (⌘ on macOS).
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { svg, type IconName } from '../lib/icons';
import { keys } from '../lib/platform';
import { closeButton, modal } from './Dialog';

interface Topic {
  name: string;
  /** What it does and how to use it. `code` spans are written as `like this`. */
  how: string;
  /** Shortcuts, written Windows-style (Ctrl+…); shown as ⌘ on macOS. */
  keys?: string[];
}
interface Section {
  id: string;
  title: string;
  icon: IconName;
  intro?: string;
  topics: Topic[];
}

const SECTIONS: Section[] = [
  {
    id: 'start',
    title: 'Getting started',
    icon: 'sunrise',
    intro: 'Write is a calm editor for notes, journals and longer pieces. Everything is saved as plain Markdown, text or HTML, so your files open anywhere.',
    topics: [
      { name: 'All commands', how: 'Every action in Write, searchable. Start typing to filter, then press Enter.', keys: ['Ctrl+/', 'Ctrl+Shift+P'] },
      { name: 'Help', how: 'Opens this guide. Use the search box to find a feature by name.', keys: ['F1', 'Ctrl+?'] },
      { name: 'Settings', how: 'Theme, accent, font, page width, cursor, spelling, autosave and the optional Extras.', keys: ['Ctrl+,'] },
      { name: 'More actions menu', how: 'The ⋮ button at the top right groups file, window, find and view actions.' },
    ],
  },
  {
    id: 'files',
    title: 'Files & saving',
    icon: 'save',
    topics: [
      { name: 'New, open and save', how: 'Supported formats are `.md` (the default), `.txt` and `.html`.', keys: ['Ctrl+N', 'Ctrl+O', 'Ctrl+S', 'Ctrl+Shift+S'] },
      { name: 'Autosave', how: 'Saves to the open file 1.5 seconds after you stop typing. The title bar shows Saving… then Saved. Turn it off in Settings.' },
      { name: 'Crash recovery', how: 'While you have unsaved changes a draft is kept aside. If Write closes unexpectedly, it offers to restore the draft next time.' },
      { name: 'Version history', how: 'A snapshot is taken each time you save. ⋮ → Version history… lists them: pick one to read it, then Restore to bring it back.' },
      { name: 'Templates', how: 'Start from meeting notes, a journal page, a blog post, a weekly plan, a project brief or a decision record: ⋮ → New from template…' },
      { name: 'Recent and pinned', how: 'The ⌄ beside the title lists open tabs and recent files. Pin to recent keeps a document at the top of every list (up to 12).', keys: ['Ctrl+R'] },
      { name: 'Images', how: 'Paste, drop or insert an image. It is saved in an `assets` folder next to the document.' },
    ],
  },
  {
    id: 'library',
    title: 'Library & journal',
    icon: 'library',
    intro: 'The library is a folder Write keeps for you (Documents/Write), so you never pick file names or places.',
    topics: [
      { name: 'Today’s journal entry', how: 'Opens (or creates) the entry for today. Each journal shows a month calendar in the sidebar; click a day to open it.', keys: ['Ctrl+J'] },
      { name: 'New page or chapter', how: 'Adds a page to the notebook you are in, or a chapter to the book.', keys: ['Ctrl+Shift+J'] },
      { name: 'Notebooks, books and journals', how: 'Create them from ⋮ → Library or the command palette. Notebooks hold pages, books hold ordered chapters, journals hold one entry per day.' },
      { name: 'Compile a book', how: 'Joins every chapter of a book into one document, in order. Run it from ⋮ while a chapter is open.' },
    ],
  },
  {
    id: 'tabs',
    title: 'Tabs, windows & split',
    icon: 'columns',
    topics: [
      { name: 'Tabs', how: 'Open several documents in one window. Drag tabs to reorder them, middle-click to close. A dot marks unsaved changes.', keys: ['Ctrl+T', 'Ctrl+W', 'Ctrl+Tab', 'Ctrl+1…9'] },
      { name: 'Quick open', how: 'Fuzzy-search open tabs, pinned and recent documents and every note in the open folder. Enter opens, Shift+Enter opens in split view. A name that matches nothing can be created as a new note.', keys: ['Ctrl+P'] },
      { name: 'Split view', how: 'Two documents side by side. Drag a tab onto the other pane, or move it with the keyboard.', keys: ['Ctrl+Alt+\\', 'F6', 'Ctrl+Alt+Shift+←/→'] },
      { name: 'New window', how: 'Opens another Write window.', keys: ['Ctrl+Shift+N'] },
    ],
  },
  {
    id: 'formatting',
    title: 'Writing & formatting',
    icon: 'bold',
    topics: [
      { name: 'Text styles', how: 'Bold, italic, underline, strikethrough and highlight. The floating dock and the menu above a selection have them too.', keys: ['Ctrl+B', 'Ctrl+I', 'Ctrl+U', 'Ctrl+Shift+X', 'Ctrl+Shift+H'] },
      { name: 'Headings', how: 'Normal text and headings 1–3. Or type `#`, `##` or `###` and a space at the start of a line.', keys: ['Ctrl+Alt+0', 'Ctrl+Alt+1', 'Ctrl+Alt+2', 'Ctrl+Alt+3'] },
      { name: 'Lists', how: 'Bulleted, numbered and checklists. Or type `-`, `1.` or `[]` and a space.', keys: ['Ctrl+Shift+8', 'Ctrl+Shift+7', 'Ctrl+Shift+9'] },
      { name: 'Quote and code', how: 'Type `>` and a space for a quote, or three backticks for a code block.', keys: ['Ctrl+Shift+B', 'Ctrl+Alt+C'] },
      { name: 'Links', how: 'Select text and press the shortcut, or paste a web address onto selected text. A web address pasted on an empty line becomes a link card.', keys: ['Ctrl+K'] },
      { name: 'Comments', how: 'Select text and add a note to it. Comments are marked on the scroll bar.', keys: ['Ctrl+Alt+M'] },
      { name: 'Tables', how: 'Insert one from the command palette. With the cursor inside, the table tools add or remove rows and columns.' },
      { name: 'Date chips', how: 'Type `@today`, `@tomorrow`, `@friday`, `@dec 12` or `@2026-12-24`, then a space, to make a date tag.' },
      { name: 'Block handles', how: 'Hover a block to see the ⋮⋮ grip in the left margin. Drag it to move the block, or click it to turn it into another type, duplicate, move or delete it.' },
      { name: 'Fold headings', how: 'Click the arrow beside a heading to hide everything under it. Folds are just a view; they are not saved.' },
      { name: 'Lock a paragraph', how: 'Protects a paragraph or heading from edits. A padlock appears in the margin; click it or press the shortcut again to unlock.', keys: ['Ctrl+Alt+L'] },
      { name: 'Undo and redo', how: 'Step backwards and forwards through your changes.', keys: ['Ctrl+Z', 'Ctrl+Y'] },
    ],
  },
  {
    id: 'notes',
    title: 'Folders, links & tags',
    icon: 'folderOpen',
    topics: [
      { name: 'Open a folder', how: 'Shows the folder’s notes in the sidebar: Pinned, the Notes tree and Tags. Type in the filter box to narrow the list. Right-click a note for more.', keys: ['Ctrl+Shift+O', 'Ctrl+Shift+E'] },
      { name: 'Wiki links', how: 'Type `[[` to link to another note. `[[note]]`, `[[folder/note]]`, `[[note|shown text]]` and `[[note#Heading]]` all work. Ctrl+click a link to open it; hover to preview it. A dashed link points to a note that does not exist yet; following it offers to create it.', keys: ['Ctrl+Enter'] },
      { name: 'Backlinks', how: '“Linked from”, under the outline, lists the notes that link to this one. Click one to jump to the link.' },
      { name: 'Tags', how: 'Write `#tag` anywhere in a note. Ctrl+click a tag to list every note that uses it. `#work` also matches `#work/q3`.' },
      { name: 'Find in folder', how: 'Searches every note in a folder and opens the match you click.', keys: ['Ctrl+Shift+F'] },
    ],
  },
  {
    id: 'find',
    title: 'Find & navigate',
    icon: 'search',
    topics: [
      { name: 'Find and replace', how: 'Search the document, then replace one match or all of them. Locked paragraphs are skipped.', keys: ['Ctrl+F', 'Ctrl+H'] },
      { name: 'Outline', how: 'The document’s headings on the left. Click one to jump to it.', keys: ['Ctrl+\\'] },
      { name: 'Scroll bar marks', how: 'Headings, find results and comments are marked on the scroll bar so you can see where they are.' },
      { name: 'Source view', how: 'The raw Markdown beside the rich view. Edit either side and the other follows.', keys: ['Ctrl+Shift+M'] },
    ],
  },
  {
    id: 'view',
    title: 'View & focus',
    icon: 'maximize',
    topics: [
      { name: 'Focus mode', how: 'Hides everything but the page. Step between sections with Alt+↑ / Alt+↓, or Alt+O for a mini outline. Esc leaves.', keys: ['F11'] },
      { name: 'Typewriter mode', how: 'Keeps the line you are writing near the middle of the window. Turn it on in Settings.' },
      { name: 'Dim other paragraphs', how: 'In focus mode, fades everything except the paragraph you are in. Turn it on in Settings.' },
      { name: 'Page width', how: 'Switch between a page-width column and the full window.', keys: ['Ctrl+Shift+W'] },
      { name: 'Zoom', how: 'From 50% to 200%. Ctrl + mouse wheel works too.', keys: ['Ctrl+=', 'Ctrl+-', 'Ctrl+0'] },
      { name: 'Themes', how: 'System, Light, Paper, Dark and Ink, with five accent colours. The theme button in the status bar cycles through them.' },
      { name: 'Page icon and cover', how: 'Give a document an emoji icon, a colour or a cover banner from the space above its title. They are kept outside the file, so it stays plain text.' },
    ],
  },
  {
    id: 'progress',
    title: 'Words & goals',
    icon: 'target',
    topics: [
      { name: 'Document details', how: 'Click the word count in the status bar for reading time, last edited, reading level, your writing streak and words per day.' },
      { name: 'Word goal', how: 'Set a target and the status bar shows your progress. Set it in Settings or from the word count.' },
      { name: 'Focus timer (Pomodoro)', how: '25 minutes of focus, then a 5-minute break; every fourth break is 15 minutes. Turn it on in Settings → Extras, then click it in the status bar to start, pause, skip or reset.' },
    ],
  },
  {
    id: 'extras',
    title: 'Extras',
    icon: 'zap',
    intro: 'Optional features, all off until you turn them on in Settings → Extras.',
    topics: [
      { name: 'Slash menu', how: 'Type `/` at the start of a line (or after a space) to insert headings, lists, tables, images, callouts, toggles, math, diagrams, footnotes, a table of contents or a date. Keep typing to filter; Enter inserts.' },
      { name: 'Live math and diagrams', how: 'Draws `$x^2$` and `$$ … $$` math, and diagrams in `mermaid` code blocks, under their source.' },
      { name: 'Text expander', how: 'Type a trigger like `;date`, then Space or Tab. Snippets can use tags like `{date}`, `{time}`, `{title}`, `{cursor}` or your own `{name}`. Edit them under Edit snippets….' },
      { name: 'Highlight repeated words', how: 'Underlines a word repeated close by, and shades a doubled word like “the the”.' },
      { name: 'Grammar colouring', how: 'Tints adverbs, adjectives, verbs or filler words so you can see how often you use them. English only, and a close guess.' },
      { name: 'Reading level', how: 'Adds a Flesch reading-ease score to the document details.' },
      { name: 'Current line and reading progress', how: 'A soft band behind the line you are typing on, and a thin line along the top that fills as you scroll.' },
    ],
  },
  {
    id: 'share',
    title: 'Export & print',
    icon: 'share',
    topics: [
      { name: 'Export as PDF or Word', how: 'Share → Export as PDF or Export as Word (.docx).' },
      { name: 'Copy as Markdown', how: 'Copies the whole document as Markdown, ready to paste anywhere.' },
      { name: 'Print', how: 'Prints the page only, without the app around it.', keys: ['Ctrl+Alt+P'] },
    ],
  },
];

/** "Use `[[` to link" → text with <code> spans. */
function rich(s: string) {
  return s.split(/(`[^`]+`)/).map((part) => (part.startsWith('`') && part.endsWith('`') && part.length > 1 ? h('code', {}, part.slice(1, -1)) : part));
}

function topicEl(t: Topic) {
  return h(
    'div',
    { class: 'help-topic' },
    h('div', { class: 'help-topic-head' }, h('h4', {}, t.name), t.keys?.length ? h('span', { class: 'help-keys' }, t.keys.map((k) => h('kbd', {}, keys(k)))) : null),
    h('p', {}, rich(t.how)),
  );
}

const norm = (s: string) => s.toLowerCase().replace(/[`’]/g, '');

export function openHelp(app: WriteApp, start?: string) {
  modal(
    (close) => {
      const search = h('input', { class: 'field help-search', type: 'search', placeholder: 'Search help', 'aria-label': 'Search help', autofocus: true });
      const nav = h('nav', { class: 'help-nav', 'aria-label': 'Help sections' });
      const body = h('div', { class: 'help-body', tabindex: '0' });
      let current = SECTIONS.find((s) => s.id === start)?.id ?? SECTIONS[0].id;

      const navButtons = SECTIONS.map((s) =>
        h(
          'button',
          {
            type: 'button',
            class: 'help-nav-item',
            onclick: () => {
              search.value = '';
              current = s.id;
              render();
            },
          },
          h('span', { html: svg(s.icon), style: 'display:flex' }),
          h('span', {}, s.title),
        ),
      );
      nav.append(...navButtons);

      const render = () => {
        const q = norm(search.value.trim());
        body.replaceChildren();
        body.scrollTop = 0;
        if (q) {
          navButtons.forEach((b) => b.removeAttribute('aria-current'));
          let found = 0;
          for (const s of SECTIONS) {
            const hits = s.topics.filter((t) => norm(`${t.name} ${t.how} ${s.title} ${(t.keys ?? []).join(' ')}`).includes(q));
            if (!hits.length) continue;
            found += hits.length;
            body.append(h('h3', {}, s.title), ...hits.map(topicEl));
          }
          if (!found) body.append(h('p', { class: 'help-none' }, `Nothing matches “${search.value.trim()}”. Try the command palette (${keys('Ctrl+/')}) to search every action.`));
          return;
        }
        const s = SECTIONS.find((x) => x.id === current)!;
        navButtons.forEach((b, i) => (SECTIONS[i].id === current ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
        body.append(h('h3', {}, s.title));
        if (s.intro) body.append(h('p', { class: 'help-intro' }, s.intro));
        body.append(...s.topics.map(topicEl));
      };
      search.addEventListener('input', render);
      render();

      return h(
        'div',
        { class: 'dialog help' },
        h('h2', {}, 'Help'),
        closeButton(close),
        search,
        h('div', { class: 'help-cols' }, nav, body),
      );
    },
    { label: 'Help', cls: 'help-dialog', onClose: () => app.editor.commands.focus() },
  );
}
