// Ctrl+/ command palette: every action, filterable, keyboard first.
import type { WriteApp } from '../app';
import { h } from '../lib/dom';
import { emptyState } from '../lib/empty';
import { LOOK_ICON, svg, type IconName } from '../lib/icons';
import { INSERTABLES } from '../lib/insertables';
import { canLock, selectionLocked } from '../lib/lock';
import { openFolderSearch } from './FolderSearch';
import { openSnippets } from './Snippets';
import { openTemplates } from './Templates';
import { store } from '../lib/state';
import { modal } from './Dialog';
import { openHistory } from './History';
import { notes } from '../lib/notes';
import { library } from '../lib/library';
import { newCollection, newPageHere } from './Library';
import { openQuickSwitcher } from './QuickSwitcher';
import { pomodoro } from './Pomodoro';

interface Cmd {
  label: string;
  keys?: string;
  icon?: IconName;
  run: () => void;
}

function commands(app: WriteApp): Cmd[] {
  const e = () => app.editor.chain().focus();
  const s = store.get();
  const here = library.collectionOf(s.path);
  return [
    ...(library.root
      ? [
          { label: 'Today’s journal entry', keys: 'Ctrl+J', icon: 'sunrise' as IconName, run: () => void library.openToday(app) },
          { label: here?.kind === 'book' ? `New chapter in ${here.title}` : here?.kind === 'notebook' ? `New page in ${here.title}` : 'New page', keys: 'Ctrl+Shift+J', icon: 'filePlus' as IconName, run: () => void newPageHere(app) },
          { label: 'New notebook…', icon: 'notebook' as IconName, run: () => void newCollection(app, 'notebook') },
          { label: 'New book…', icon: 'book' as IconName, run: () => void newCollection(app, 'book') },
          { label: 'New journal…', icon: 'calendar' as IconName, run: () => void newCollection(app, 'journal') },
          ...(here?.kind === 'book' ? [{ label: `Compile “${here.title}” into one document`, icon: 'fileDown' as IconName, run: () => void library.compileBook(app, here) }] : []),
          { label: 'Show library in folder', icon: 'folderOpen' as IconName, run: () => library.reveal() },
          ...(library.isHome() ? [] : [{ label: 'Back to library', icon: 'library' as IconName, run: () => void notes.close() }]),
        ]
      : []),
    { label: 'New tab', keys: 'Ctrl+T', icon: 'filePlus', run: () => void app.newTab() },
    { label: 'Close tab', keys: 'Ctrl+W', icon: 'x', run: () => void app.closeTab() },
    { label: 'New window', keys: 'Ctrl+Shift+N', icon: 'appWindow', run: () => void app.newWindow() },
    { label: app.split ? 'Close split view' : 'Split view', keys: 'Ctrl+Alt+\\', icon: 'columns', run: () => void app.toggleSplit() },
    ...(app.split
      ? [
          { label: 'Move tab to other pane', keys: 'Ctrl+Alt+Shift+←/→', icon: 'columns' as IconName, run: () => void app.moveToOtherPane() },
          { label: 'Focus other pane', keys: 'F6', icon: 'columns' as IconName, run: () => app.focusOtherPane() },
        ]
      : []),
    ...(app.tabs.length > 1
      ? [
          { label: 'Next tab', keys: 'Ctrl+Tab', icon: 'chevronRight' as IconName, run: () => void app.cycleTab(1) },
          { label: 'Previous tab', keys: 'Ctrl+Shift+Tab', icon: 'chevronRight' as IconName, run: () => void app.cycleTab(-1) },
        ]
      : []),
    { label: 'Open…', keys: 'Ctrl+O', icon: 'folderOpen', run: () => void app.open() },
    { label: 'Quick open…', keys: 'Ctrl+P', icon: 'search', run: () => openQuickSwitcher(app) },
    { label: 'Open tabs and recent…', keys: 'Ctrl+R', icon: 'history', run: () => app.hooks.openSwitcher() },
    { label: notes.folder && !library.isHome() ? 'Open another folder…' : 'Open folder…', keys: 'Ctrl+Shift+O', icon: 'folderOpen', run: () => void app.openFolder() },
    ...(notes.folder
      ? [
          { label: s.sidebar ? 'Hide sidebar' : 'Show sidebar', keys: 'Ctrl+Shift+E', icon: 'panelLeft' as IconName, run: () => app.toggleSidebar() },
          ...(library.root ? [] : [{ label: 'Close folder', icon: 'x' as IconName, run: () => void notes.close() }]),
        ]
      : []),
    ...(s.path
      ? [
          notes.isPinned(s.path)
            ? { label: 'Unpin from recent', icon: 'pin' as IconName, run: () => notes.togglePin(s.path) }
            : { label: 'Pin to recent', icon: 'pin' as IconName, run: () => notes.togglePin(s.path) },
        ]
      : []),
    { label: 'Save', keys: 'Ctrl+S', icon: 'save', run: () => void app.save() },
    { label: 'Save as…', keys: 'Ctrl+Shift+S', icon: 'save', run: () => void app.saveAs() },
    ...(s.path ? [{ label: 'Version history…', icon: 'history' as IconName, run: () => void openHistory(app) }] : []),
    { label: 'Print…', keys: 'Ctrl+Alt+P', icon: 'printer', run: () => app.print() },
    { label: 'Export as PDF', icon: 'fileText', run: () => app.exportPdf() },
    { label: 'Export as Word', icon: 'fileDown', run: () => void app.exportDocx() },
    { label: 'Copy as Markdown', icon: 'copy', run: () => void app.copyMarkdown() },
    { label: 'Find', keys: 'Ctrl+F', icon: 'search', run: () => app.hooks.openFind(false) },
    { label: 'Find and replace', keys: 'Ctrl+H', icon: 'search', run: () => app.hooks.openFind(true) },
    { label: 'Find in folder…', keys: 'Ctrl+Shift+F', icon: 'folderSearch', run: () => openFolderSearch(app) },
    { label: 'Toggle source view', keys: 'Ctrl+Shift+M', icon: 'fileCode', run: () => app.hooks.toggleSource() },
    { label: 'Normal text', keys: 'Ctrl+Alt+0', icon: 'pilcrow', run: () => app.setBlock('p') },
    { label: 'Heading 1', keys: 'Ctrl+Alt+1', icon: 'heading', run: () => app.setBlock('h1') },
    { label: 'Heading 2', keys: 'Ctrl+Alt+2', icon: 'heading', run: () => app.setBlock('h2') },
    { label: 'Heading 3', keys: 'Ctrl+Alt+3', icon: 'heading', run: () => app.setBlock('h3') },
    { label: 'Undo', keys: 'Ctrl+Z', icon: 'undo', run: () => e().undo().run() },
    { label: 'Redo', keys: 'Ctrl+Y', icon: 'redo', run: () => e().redo().run() },
    { label: 'Bold', keys: 'Ctrl+B', icon: 'bold', run: () => e().toggleBold().run() },
    { label: 'Italic', keys: 'Ctrl+I', icon: 'italic', run: () => e().toggleItalic().run() },
    { label: 'Underline', keys: 'Ctrl+U', icon: 'underline', run: () => e().toggleUnderline().run() },
    { label: 'Strikethrough', keys: 'Ctrl+Shift+X', icon: 'strike', run: () => e().toggleStrike().run() },
    { label: 'Highlight', keys: 'Ctrl+Shift+H', icon: 'highlight', run: () => e().toggleHighlight().run() },
    { label: 'Insert link', keys: 'Ctrl+K', icon: 'link', run: () => app.hooks.openLink() },
    {
      label: 'Link to a note',
      icon: 'link',
      run: () => {
        if (!notes.folder) return void app.openFolder();
        e().insertContent('[[').run();
      },
    },
    { label: 'Add comment', keys: 'Ctrl+Alt+M', icon: 'comment', run: () => app.hooks.openComment() },
    ...(canLock(app.editor.state)
      ? [
          selectionLocked(app.editor.state)
            ? { label: 'Unlock paragraph', keys: 'Ctrl+Alt+L', icon: 'unlock' as IconName, run: () => e().toggleLock().run() }
            : { label: 'Lock paragraph', keys: 'Ctrl+Alt+L', icon: 'lock' as IconName, run: () => e().toggleLock().run() },
        ]
      : []),
    { label: 'Bulleted list', keys: 'Ctrl+Shift+8', icon: 'list', run: () => e().toggleBulletList().run() },
    { label: 'Numbered list', keys: 'Ctrl+Shift+7', icon: 'listOrdered', run: () => e().toggleOrderedList().run() },
    { label: 'Checklist', keys: 'Ctrl+Shift+9', icon: 'listChecks', run: () => e().toggleTaskList().run() },
    { label: 'Quote', keys: 'Ctrl+Shift+B', icon: 'quote', run: () => e().toggleBlockquote().run() },
    { label: 'Code block', keys: 'Ctrl+Alt+C', icon: 'code', run: () => e().toggleCodeBlock().run() },
    { label: 'Divider', icon: 'minus', run: () => e().setHorizontalRule().run() },
    { label: 'Insert image…', icon: 'image', run: () => void app.insertImage() },
    // Callouts, toggle sections, math, diagrams, footnotes, contents, dates (see lib/insertables.ts).
    ...INSERTABLES.filter((it) => !/^(h[123]|bullets|numbers|tasks|quote|code|divider|table|image|template)$/.test(it.id)).map((it) => ({
      label: `Insert ${it.label.charAt(0).toLowerCase()}${it.label.slice(1)}`.replace('insert today’s', 'Insert today’s'),
      icon: it.icon,
      run: () => void it.run(app, app.editor),
    })),
    { label: 'New from template…', icon: 'template' as IconName, run: () => openTemplates(app) },
    { label: 'Insert table', icon: 'table', run: () => app.insertTable() },
    ...(app.editor.isActive('table')
      ? [
          { label: 'Table: add row below', icon: 'plus' as IconName, run: () => e().addRowAfter().run() },
          { label: 'Table: add column right', icon: 'plus' as IconName, run: () => e().addColumnAfter().run() },
          { label: 'Table: delete row', icon: 'minus' as IconName, run: () => e().deleteRow().run() },
          { label: 'Table: delete column', icon: 'minus' as IconName, run: () => e().deleteColumn().run() },
          { label: 'Table: delete table', icon: 'trash' as IconName, run: () => e().deleteTable().run() },
        ]
      : []),
    { label: s.outline ? 'Hide outline' : 'Show outline', keys: 'Ctrl+\\', icon: 'panelLeft', run: () => app.toggleOutline() },
    { label: s.pageWidth === 'full' ? 'Page view' : 'Full width', keys: 'Ctrl+Shift+W', icon: 'widthFull', run: () => app.togglePageWidth() },
    { label: s.focus ? 'Exit focus mode' : 'Focus mode', keys: 'F11', icon: 'maximize', run: () => app.toggleFocus() },
    ...(['light', 'paper', 'dark', 'ink'] as const)
      .filter((t) => t !== s.look)
      .map((t) => ({ label: `Switch to ${t} theme`, icon: LOOK_ICON[t] as IconName, run: () => app.setTheme(t) })),
    { label: 'Zoom in', keys: 'Ctrl+=', icon: 'plus', run: () => app.zoomBy(10) },
    { label: 'Zoom out', keys: 'Ctrl+-', icon: 'minus', run: () => app.zoomBy(-10) },
    { label: 'Reset zoom', keys: 'Ctrl+0', icon: 'search', run: () => app.setZoom(100) },
    { label: s.caret === 'underscore' ? 'Use a line cursor' : 'Use an underscore cursor', icon: 'pen', run: () => app.setCaret(s.caret === 'underscore' ? 'line' : 'underscore') },
    { label: s.typewriter ? 'Turn off typewriter mode' : 'Turn on typewriter mode', icon: 'pen', run: () => app.setTypewriter(!s.typewriter) },
    { label: s.dimOthers ? 'Don’t dim other paragraphs in focus mode' : 'Dim other paragraphs in focus mode', icon: 'maximize', run: () => app.setDimOthers(!s.dimOthers) },
    { label: s.spellcheck ? 'Turn off spell check' : 'Turn on spell check', icon: 'check', run: () => app.setSpellcheck(!s.spellcheck) },
    { label: 'Set word goal…', icon: 'target', run: () => app.hooks.openGoal() },
    { label: s.slashMenu ? 'Turn off slash menu' : 'Turn on slash menu', icon: 'chevronsRight', run: () => app.setExtra('slashMenu', !s.slashMenu) },
    { label: s.liveBlocks ? 'Turn off live math and diagrams' : 'Turn on live math and diagrams', icon: 'sigma', run: () => app.setExtra('liveBlocks', !s.liveBlocks) },
    { label: s.repeatedWords ? 'Stop highlighting repeated words' : 'Highlight repeated words', icon: 'repeat', run: () => app.setExtra('repeatedWords', !s.repeatedWords) },
    { label: s.readability ? 'Hide reading level' : 'Show reading level', icon: 'gauge', run: () => app.setExtra('readability', !s.readability) },
    { label: s.snippetsOn ? 'Turn off text expander' : 'Turn on text expander', icon: 'zap', run: () => app.setExtra('snippetsOn', !s.snippetsOn) },
    { label: 'Edit snippets…', icon: 'zap', run: () => openSnippets(app) },
    { label: 'Edit custom tags…', icon: 'zap', run: () => openSnippets(app, 'tags') },
    { label: s.pomodoro ? 'Hide focus timer (Pomodoro)' : 'Show focus timer (Pomodoro)', icon: 'timer', run: () => app.setExtra('pomodoro', !s.pomodoro) },
    ...(s.pomodoro && pomodoro
      ? [
          { label: pomodoro.running() ? 'Pause focus timer' : 'Start focus timer', icon: (pomodoro.running() ? 'pause' : 'play') as IconName, run: () => pomodoro?.toggle() },
          { label: 'Skip to next Pomodoro phase', icon: 'skipForward' as IconName, run: () => pomodoro?.skip() },
          { label: 'Reset focus timer', icon: 'refresh' as IconName, run: () => pomodoro?.reset() },
        ]
      : []),
    { label: 'Settings', keys: 'Ctrl+,', icon: 'settings', run: () => app.hooks.openSettings() },
    { label: 'Help: features and shortcuts', keys: 'F1', icon: 'help', run: () => app.hooks.openHelp() },
  ];
}

// ── What the palette opens on ──────────────────────────────────────────────
// With nothing typed it shows the commands you used last and a few everyday ones,
// not all ~170; typing searches everything.
const RECENT_KEY = 'write.palette.recent';
const RECENT_MAX = 5;
/** Everyday commands, by exact label (both sides of a flipping label are listed: only one exists at a time). */
const SUGGESTED = ['Quick open…', 'Find and replace', 'Insert table', 'Focus mode', 'Exit focus mode', 'Toggle source view', 'Settings', 'Help: features and shortcuts'];

function recentLabels(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function remember(label: string) {
  try {
    const next = [label, ...recentLabels().filter((l) => l !== label)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

function matches(label: string, q: string) {
  if (!q) return true;
  const l = label.toLowerCase();
  if (l.includes(q)) return true;
  // Subsequence match ("nwdoc" → "New document").
  let i = 0;
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length;
}

export function openPalette(app: WriteApp) {
  const all = commands(app);
  const byLabel = new Map(all.map((c) => [c.label, c]));
  const recent = recentLabels()
    .map((l) => byLabel.get(l))
    .filter((c): c is Cmd => !!c);
  const suggested = SUGGESTED.map((p) => all.find((c) => c.label === p && !recent.includes(c))).filter(
    (c, i, arr): c is Cmd => !!c && arr.indexOf(c) === i,
  );
  /** The opening view: recent, then suggested, each under a heading (index of first item → heading). */
  const start = () => {
    const heads = new Map<number, string>();
    if (recent.length) heads.set(0, 'Recent');
    if (suggested.length) heads.set(recent.length, 'Suggested');
    return { list: [...recent, ...suggested], heads };
  };
  let { list: shown, heads } = start();
  let index = 0;
  let chosen: Cmd | null = null;

  modal(
    (close) => {
      const list = h('ul', { class: 'palette-list', role: 'listbox', id: 'palette-list', 'aria-label': 'Commands' });
      const input = h('input', {
        class: 'field',
        type: 'text',
        placeholder: 'Type a command',
        'aria-label': 'Command',
        role: 'combobox',
        'aria-expanded': 'true',
        'aria-controls': 'palette-list',
        autofocus: true,
      });

      const render = () => {
        list.replaceChildren();
        if (!shown.length) {
          list.append(h('li', { class: 'none', role: 'option', 'aria-disabled': 'true' }, emptyState('commands', 'No matching commands')));
          return;
        }
        shown.forEach((c, i) => {
          const head = heads.get(i);
          if (head) list.append(h('li', { class: 'phead', role: 'presentation' }, head));
          const li = h(
            'li',
            {
              role: 'option',
              id: `cmd-${i}`,
              'aria-selected': String(i === index),
              onmousemove: () => {
                if (index !== i) {
                  index = i;
                  sync();
                }
              },
              onclick: () => {
                chosen = c;
                close();
              },
            },
            c.icon ? h('span', { html: svg(c.icon), style: 'display:flex' }) : null,
            h('span', { class: 'lbl' }, c.label),
            // Plain text, as in the menus (⇧⌘N on macOS, Ctrl+Shift+N elsewhere).
            c.keys ? h('span', { class: 'kb' }, c.keys) : null,
          );
          list.append(li);
        });
        sync();
      };
      const sync = () => {
        const items = [...list.querySelectorAll<HTMLElement>('li[role=option]')];
        items.forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
        input.setAttribute('aria-activedescendant', `cmd-${index}`);
        const cur = items[index];
        // Keep the heading above the first item in view too.
        if (index === 0) list.scrollTop = 0;
        else cur?.scrollIntoView({ block: 'nearest' });
      };

      input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        if (q) {
          shown = all.filter((c) => matches(c.label, q));
          heads = new Map();
        } else ({ list: shown, heads } = start());
        foot.hidden = !!q;
        index = 0;
        render();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') index = Math.min(shown.length - 1, index + 1);
        else if (e.key === 'ArrowUp') index = Math.max(0, index - 1);
        else if (e.key === 'Enter') {
          chosen = shown[index] ?? null;
          close();
        } else return;
        e.preventDefault();
        sync();
      });

      const foot = h('div', { class: 'palette-foot' }, `Type to search all ${all.length} commands`);
      // Nothing used yet and no suggestions found: start on the full list.
      if (!shown.length) shown = all;
      render();
      return h('div', { class: 'palette' }, input, list, foot);
    },
    {
      label: 'All commands',
      onClose: () => {
        if (chosen) {
          remember(chosen.label);
          setTimeout(() => chosen!.run());
        }
        else app.editor.commands.focus();
      },
    },
  );
}
