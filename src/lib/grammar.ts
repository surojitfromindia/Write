// Grammar colouring: tints adverbs, adjectives, verbs or filler words so you can see how you
// lean on them. English only, and a quick word-list guess rather than a parser: "like" and
// "work" are coloured as verbs even when they are nouns. Code and links are left alone.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { store, type Grammar } from './state';

type Part = 'adverb' | 'adjective' | 'verb' | 'filler';

const words = (s: string) => new Set(s.trim().split(/\s+/));

const FILLERS = words(`very really just actually basically quite rather somewhat literally simply totally
  definitely certainly probably perhaps maybe pretty truly seriously honestly essentially fairly extremely
  absolutely completely entirely utterly highly practically virtually thing things stuff`);

const ADVERBS = words(`often always never soon now then here there almost already also still yet again too
  seldom sometimes even indeed instead together away else well later ever once twice anyway anywhere
  everywhere somewhere nowhere outside inside upstairs downstairs abroad ahead apart afterwards meanwhile
  nevertheless nonetheless otherwise therefore thus hence moreover furthermore however perhaps soon tomorrow
  yesterday tonight forward backward forth`);

/** -ly words that are not adverbs (or are adjectives). */
const NOT_ADVERB = words(`only family reply supply apply comply imply rely ally belly bully jelly lily rally fly
  july italy holy ugly silly early daily weekly monthly yearly hourly nightly`);
const LY_ADJECTIVES = words(`friendly lovely lonely ugly silly holy elderly costly deadly likely lively orderly
  timely early daily weekly monthly yearly hourly nightly curly hilly chilly smelly sickly kindly lowly
  homely manly cowardly scholarly worldly`);

const ADJECTIVES = words(`good new first last long great little own other old right big high different small
  large next young important few public bad same able best better sure free low late hard major clear whole
  real full special easy certain strong possible human local open true black white red blue green yellow
  dark light short simple poor recent hot cold warm cool deep wide fine nice happy sad quick slow soft loud
  quiet calm bright busy rich cheap empty heavy thin thick strange perfect beautiful pretty huge tiny wild
  wrong fresh brief broad common complex current direct early exact fair final flat formal general gentle
  grand gross harsh honest ideal kind keen loose main mere minor modern narrow natural near neat normal
  odd plain pure rare raw rough rude safe sharp single smooth solid sour steep still strict sweet tall
  tight tough vast vague weak wet wise worse worst main overall entire key clean dirty dry fast funny
  glad proud brave clever crazy curious eager fancy fierce fond grateful guilty hungry jealous lazy lucky
  nervous polite rapid ready serious shy silent sudden tired upset useful weird`);
const ADJ_SUFFIX = /(?:ous|ful|ive|able|ible|less|ish|ical|ary|ant|ent|ic)$/;
const NOT_ADJ = words(`give live olive receive believe achieve leave table cable fable stable able bible
  dish fish wish finish publish polish establish relish less unless bless mess dress press guess stress
  ent rent tent went sent spent bent dent cent event moment comment content element present parent percent
  agent student patient talent client point ant plant want giant grant pant chant aunt elephant restaurant
  basic music topic logic magic panic picnic traffic clinic garlic critic public library secretary
  dictionary salary summary diary january february boundary century history`);

const VERB_BASE = `be have do say go get make know think take see come want look use find give tell work call
  try ask need feel become leave put mean keep let begin seem help talk turn start show hear play run move
  like live believe hold bring happen write provide sit stand lose pay meet include continue set learn change
  lead understand watch follow stop create speak read allow add spend grow open walk win offer remember love
  consider appear buy wait serve die send expect build stay fall cut reach kill remain suggest raise pass sell
  require report decide pull explain hope develop carry break receive agree support hit produce eat cover
  catch draw choose cause point listen realise realize place close involve increase return prove plan fill
  sleep wear teach throw drive enjoy accept answer apply argue arrive avoid belong borrow care check climb
  collect compare complain contain cook copy count cry dance deal describe discover discuss dream drink drop
  enter escape fail fix fly forget forgive hate hide hurt imagine improve invite join jump kick kiss knock
  laugh lie lift manage mark matter miss mention notice obtain order own paint pick plant pray prefer prepare
  protect push rain recognise recognize reduce refuse relax repeat replace rest ride ring rise save search
  share shout sing sink smile solve sound steal study succeed suffer suppose survive swim taste thank touch
  train travel treat trust visit vote wake wash wish wonder worry`;
const IRREGULAR = words(`am is are was were been being has had having does did done doing says said goes went
  gone going got gotten made knew known thought took taken saw seen came wanted gave given told felt became left
  meant kept began begun seemed brought written wrote sat stood lost paid met set learnt led understood spoke
  spoken read grew grown won bought built fell fallen cut caught chose chosen drew drawn ate eaten broke broken
  slept wore worn taught threw thrown drove driven drank drunk flew flown forgot forgotten forgave hid hidden
  hurt lay rode ridden rang rung rose risen sang sung sank sunk stole stolen swam woke woken can could will
  would shall should may might must ought`);

/** Every form of the regular verbs: work, works, worked, working (with the usual spelling changes). */
const VERBS = (() => {
  const out = new Set(IRREGULAR);
  for (const v of VERB_BASE.trim().split(/\s+/)) {
    out.add(v);
    const e = v.endsWith('e');
    const y = /[^aeiou]y$/.test(v);
    const cvc = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(v); // stop → stopped
    out.add(y ? v.slice(0, -1) + 'ies' : /(s|sh|ch|x|z|o)$/.test(v) ? v + 'es' : v + 's');
    out.add(y ? v.slice(0, -1) + 'ied' : e ? v + 'd' : cvc ? v + v.at(-1) + 'ed' : v + 'ed');
    out.add(e && !v.endsWith('ee') && v !== 'be' ? v.slice(0, -1) + 'ing' : cvc ? v + v.at(-1) + 'ing' : v + 'ing');
  }
  return out;
})();

function classify(raw: string): Part | null {
  const w = raw.toLowerCase().replace(/['’]s$/, '');
  if (w.length < 2) return null;
  if (FILLERS.has(w)) return 'filler';
  if (VERBS.has(w)) return 'verb';
  if (LY_ADJECTIVES.has(w)) return 'adjective';
  if (ADVERBS.has(w) || (w.length > 4 && w.endsWith('ly') && !NOT_ADVERB.has(w))) return 'adverb';
  if (ADJECTIVES.has(w) || (w.length > 5 && ADJ_SUFFIX.test(w) && !NOT_ADJ.has(w))) return 'adjective';
  return null;
}

const WANT: Record<Exclude<Grammar, 'off'>, Part[]> = {
  adverbs: ['adverb'],
  adjectives: ['adjective'],
  verbs: ['verb'],
  fillers: ['filler'],
  all: ['adverb', 'adjective', 'verb', 'filler'],
};

function build(doc: PMNode, mode: Grammar): DecorationSet {
  if (mode === 'off') return DecorationSet.empty;
  const want = WANT[mode];
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code || node.type.name === 'heading') return false;
    if (!node.isTextblock) return true;
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) return;
      const text = child.text!;
      for (const m of text.matchAll(/[A-Za-z][A-Za-z'’]*/g)) {
        const part = classify(m[0]);
        if (!part || !want.includes(part)) continue;
        const from = pos + 1 + offset + m.index!;
        decos.push(Decoration.inline(from, from + m[0].length, { class: `gr-${part}` }));
      }
    });
    return false;
  });
  return DecorationSet.create(doc, decos);
}

const key = new PluginKey<DecorationSet>('grammar');

export const GrammarColours = Extension.create({
  name: 'grammarColours',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_c, state) => build(state.doc, store.get().grammar),
          apply: (tr, prev, _old, state) => (tr.docChanged || tr.getMeta(key) ? build(state.doc, store.get().grammar) : prev),
        },
        view: (view) => {
          const off = store.on((_s, c) => {
            if (c.has('grammar')) view.dispatch(view.state.tr.setMeta(key, true));
          });
          return { destroy: off };
        },
        props: {
          decorations: (state) => key.getState(state),
        },
      }),
    ];
  },
});
