// Date chips: typing @today, @tomorrow, @yesterday, @friday, @dec 12 or @2026-12-24 and then a
// space turns the text into a small date tag. In Markdown it is written @2026-12-24.
import { InputRule, mergeAttributes, Node as TNode } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { openMenu } from '../components/Menu';
import { promptText } from '../components/Prompt';
import { dayKey } from './stats';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const addDays = (n: number, from = new Date()) => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + n);
  return d;
};
const parseIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** "today", "fri", "dec 12", "12 december", "2026-12-24" → a date key, or null. */
export function parseDate(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'today') return dayKey();
  if (s === 'tomorrow') return dayKey(addDays(1));
  if (s === 'yesterday') return dayKey(addDays(-1));
  if (ISO.test(s)) return isNaN(parseIso(s).getTime()) ? null : s;
  // A weekday: the next one (today counts as "next" only for "today").
  const wd = DAYS.findIndex((d) => d.startsWith(s) && s.length >= 3);
  if (wd >= 0) {
    const now = new Date();
    return dayKey(addDays(((wd - now.getDay() + 7) % 7) || 7, now));
  }
  const m1 = /^([a-z]{3,9}) (\d{1,2})$/.exec(s);
  const m2 = /^(\d{1,2}) ([a-z]{3,9})$/.exec(s);
  const mon = m1?.[1] ?? m2?.[2];
  const day = Number(m1?.[2] ?? m2?.[1]);
  if (!mon) return null;
  const mi = MONTHS.findIndex((m) => mon.startsWith(m) && m.startsWith(mon.slice(0, 3)));
  if (mi < 0 || day < 1 || day > 31) return null;
  const now = new Date();
  const d = new Date(now.getFullYear(), mi, day);
  if (d.getMonth() !== mi) return null;
  return dayKey(d);
}

/** "Today", "Tomorrow", "Fri 12 Dec", "12 Dec 2025" (other years). */
export function dateLabel(key: string): string {
  const d = parseIso(key);
  const today = dayKey();
  if (key === today) return 'Today';
  if (key === dayKey(addDays(1))) return 'Tomorrow';
  if (key === dayKey(addDays(-1))) return 'Yesterday';
  const opts: Intl.DateTimeFormatOptions =
    d.getFullYear() === new Date().getFullYear() ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
  return d.toLocaleDateString(undefined, opts);
}

const when = (key: string) => (key === dayKey() ? 'today' : key < dayKey() ? 'past' : 'future');

// After "@", up to three words (so "@dec 12" and "@12 december" work), then a space.
const TRIGGER = /(?:^|\s)@([a-z]+(?: \d{1,2})?|\d{1,2} [a-z]+|\d{4}-\d{2}-\d{2}) $/i;

/** The Markdown parser: @2026-12-24 (after a space or at the start) becomes a chip. */
function dateRule(state: { src: string; pos: number; push(t: string, tag: string, n: number): { content: string } }, silent: boolean): boolean {
  const { src, pos } = state;
  if (src.charCodeAt(pos) !== 0x40) return false;
  if (pos > 0 && !/\s|\(/.test(src[pos - 1])) return false;
  const m = /^@(\d{4}-\d{2}-\d{2})(?![\w-])/.exec(src.slice(pos));
  if (!m) return false;
  if (!silent) state.push('html_inline', '', 0).content = `<time data-date="${m[1]}"></time>`;
  state.pos += m[0].length;
  return true;
}

export const DateChip = TNode.create({
  name: 'dateChip',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      date: { default: dayKey(), parseHTML: (el) => el.getAttribute('data-date') ?? el.getAttribute('datetime') ?? dayKey() },
    };
  },
  parseHTML() {
    return [{ tag: 'time[data-date]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['time', mergeAttributes(HTMLAttributes, { 'data-date': node.attrs.date, datetime: node.attrs.date, class: 'date-chip' }), dateLabel(node.attrs.date)];
  },
  renderText({ node }) {
    return '@' + node.attrs.date;
  },
  addStorage() {
    return {
      markdown: {
        serialize(state: { text(s: string, escape?: boolean): void }, node: PMNode) {
          // Inline nodes use text(): write() would flush a pending block break into the line.
          state.text('@' + node.attrs.date, false);
        },
        parse: {
          setup(md: { __writeDates?: boolean; inline: { ruler: { before(a: string, b: string, f: typeof dateRule): void } } }) {
            if (md.__writeDates) return;
            md.__writeDates = true;
            md.inline.ruler.before('emphasis', 'write_date', dateRule);
          },
        },
      },
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: TRIGGER,
        handler: ({ state, range, match }) => {
          // Text that arrives in one go (IME, autocorrect) gives a range that runs backwards: leave it as text.
          if (range.from >= range.to) return null;
          const key = parseDate(match[1]);
          if (!key) return null;
          // `range` covers the leading space too; keep it.
          const from = range.from + match[0].indexOf('@');
          const chip = this.type.create({ date: key });
          state.tr.replaceWith(from, range.to, [chip, state.schema.text(' ')]);
        },
      }),
    ];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let cur = node;
      const dom = document.createElement('time');
      dom.className = 'date-chip';
      dom.contentEditable = 'false';
      const paint = () => {
        dom.dateTime = cur.attrs.date;
        dom.textContent = dateLabel(cur.attrs.date);
        dom.dataset.when = when(cur.attrs.date);
        dom.title = parseIso(cur.attrs.date).toLocaleDateString(undefined, { dateStyle: 'full' });
      };
      paint();
      const set = (date: string) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos == null) return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { date }));
        editor.commands.focus();
      };
      dom.addEventListener('mousedown', (e) => e.preventDefault());
      dom.addEventListener('click', () => {
        const nextMonday = dayKey(addDays(((1 - new Date().getDay() + 7) % 7) || 7));
        openMenu(
          dom,
          [
            { label: 'Today', icon: 'sunrise', selected: cur.attrs.date === dayKey(), run: () => set(dayKey()) },
            { label: 'Tomorrow', icon: 'calendar', selected: cur.attrs.date === dayKey(addDays(1)), run: () => set(dayKey(addDays(1))) },
            { label: 'Next Monday', icon: 'calendar', selected: cur.attrs.date === nextMonday, run: () => set(nextMonday) },
            {
              label: 'Other date…',
              icon: 'pen',
              run: () =>
                void promptText({ title: 'Change date', label: 'Date', value: cur.attrs.date, placeholder: 'e.g. 2026-12-24, dec 24 or friday' }).then((v) => {
                  const key = v && parseDate(v);
                  if (key) set(key);
                }),
            },
            { sep: true },
            {
              label: 'Remove',
              icon: 'trash',
              run: () => {
                const pos = typeof getPos === 'function' ? getPos() : undefined;
                if (pos == null) return;
                editor.view.dispatch(editor.state.tr.delete(pos, pos + cur.nodeSize));
                editor.commands.focus();
              },
            },
          ],
          { label: 'Date', minWidth: 180 },
        );
      });
      // Today becomes yesterday at midnight: relabel now and then.
      const tick = window.setInterval(paint, 60_000);
      return {
        dom,
        update: (n) => {
          if (n.type !== node.type) return false;
          cur = n;
          paint();
          return true;
        },
        destroy: () => clearInterval(tick),
        ignoreMutation: () => true,
      };
    };
  },
});
