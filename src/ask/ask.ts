// Ask: questions about your screenshots, answered on this PC from the text on them, with the picture each answer came
// from. The engine and the screen are MindBot's (vendor/mindbot); it runs only while this page is open, with no language
// model, and gets a few pictures a question (pictures.ts). It can't change anything.
import { createMindBot, type Host } from 'mindbot';
import { mountMindBotUI } from 'mindbot/ui';
import { api, errText, toast } from '../api';
import type { Ref } from '../core/find';
import { changeText, hideKeys, HIDDEN, keysIn } from '../core/incident';
import { both } from '../core/pair';
import { settings } from '../studio/studio';
import { icons } from '../ui/icons';
import { onClose } from '../studio/workspace';
import { HOWTO } from './howto';
import { around, docOf, own, pathOf, type Changed } from './pictures';

const host: Host = {
  name: 'SceneBrick',
  about: 'SceneBrick takes screenshots, keeps the text on them and turns them into guides, reports and drawings.',
  help: 'Ask what is on your screenshots ("what is the booking reference?"), which ones you have ("show me screenshots with error 5005"), what changed ("what changed between ss1 and ss2?"), which errors came back, or how to do something in SceneBrick.',
  words: { hello: 'Hi. What are you looking for?' },
  procedures: () => HOWTO,
  languages: ['en'],
  /* network details are what many screenshots are about; passwords and keys are never shown, listed or not */
  notPrivate: ['IP address', 'MAC address', 'host name'],
  actsOnFiles: false,
  keepConversation: false,
};

async function pictures(): Promise<Ref[]> {
  const { collections } = await api.info();
  const all = await Promise.all(collections.map(async c => (await api.items(c.name)).items.filter(i => !i.missing).map(item => ({ collection: c.name, item }))));
  return all.flat();
}

async function compareTwo(a: Ref, b: Ref): Promise<Changed> {
  const [ba, bb] = await Promise.all([api.read(a.collection, a.item.file), api.read(b.collection, b.item.file)]);
  const { res, finds } = await both(ba, bb, settings.ocr_lang || 'eng');
  const values = finds.filter(f => f.kind === 'value');
  /* a value is a password by its label, its column, or where else it stands in either picture */
  const keys = [a, b].flatMap(r => keysIn(r.item.text ?? ''));
  const safe = (f: { label: string; column: string }, v: string) => (v && [f.label, f.column].some(l => l && hideKeys(`${l.replace(/[:\s]+$/, '')}: ${v}`).includes(HIDDEN)) ? HIDDEN : hideKeys(v, keys));
  return { lines: values.filter(f => f.sure).map(f => changeText({ ...f, label: hideKeys(f.label, keys), before: safe(f, f.before), after: safe(f, f.after) })), unsure: values.filter(f => !f.sure).length + (res.doubt ? 1 : 0), places: finds.length - values.length + res.more };
}

export async function ask(main: HTMLElement): Promise<void> {
  main.innerHTML = '<div class="page ask"><div class="ask-box"></div></div>';
  const bot = createMindBot({ host, space: 'scenebrick', autoStudy: false });
  const respond = async (text: string, o: { prev?: string; lastKind?: import('mindbot').Reply['kind']; why: string[] }) => {
    /* the active collection as it is now: "Capture into this" changes it without the settings here knowing */
    const [all, { active }] = await Promise.all([pictures(), api.info()]);
    const mine = await own(all, text, { active, now: Date.now(), compare: compareTwo });
    if (mine) return mine;
    const byPath = new Map(all.map(r => [pathOf(r), r]));
    const docs = (paths: string[]) => paths.flatMap(p => { const r = byPath.get(p); return r ? [docOf(r)] : []; });
    const got = await bot.respond(text, {
      docs: async () => [], attached: [], model: false, prev: o.prev, lastKind: o.lastKind, why: o.why,
      index: { around: async (q, n) => ({ docs: around(all, q, n?.files).map(docOf), corpus: null }), all: async () => all.map(docOf), size: () => all.length, docs: async p => docs(p) },
    });
    /* "Maria's phone number": a line that does not name Maria may be someone else's */
    const who = /\b(\p{Lu}\p{L}+)['’]s\b/u.exec(text)?.[1];
    if (who && got.kind === 'answer' && got.from === 'files' && !got.text.toLowerCase().includes(who.toLowerCase())) return { ...got, text: `${got.text}\nThe picture does not say this is ${who}'s.` };
    return got;
  };
  const css = getComputedStyle(document.documentElement), c = (k: string) => css.getPropertyValue(k).trim();
  const ui = mountMindBotUI({
    target: main.querySelector<HTMLElement>('.ask-box')!, bot, respond,
    title: 'Ask', name: 'Ask', subtitle: 'On this PC, no AI model', logo: `data:image/svg+xml,${encodeURIComponent(icons.logo.replace(/currentColor/g, c('--accent')).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'))}`,
    storageKey: 'ask.thread', settingsKey: 'ask.settings', priorityKey: 'ask.priorities',
    modes: ['auto'], autoStudyOnIdle: false, lessons: false,
    words: { empty: 'Ask about the text on your screenshots. Each answer shows its picture.' },
    starters: ['Which errors came back?', 'What did I capture last?', 'How do I compare two screenshots?'],
    theme: { dark: document.documentElement.dataset.theme === 'dark', radius: 10, font: 'inherit',
      colors: { bg: c('--bg'), card: c('--panel'), soft: c('--panel2'), line: c('--line'), ink: c('--ink'), text: c('--ink'), muted: c('--mute'), accent: c('--accent'), onAccent: c('--on-accent'), focus: c('--accent'), danger: c('--danger'), ok: c('--ok') } },
    openSource: s => void open(s.path),
  });
  /* Enter sends, Shift+Enter is a new line (MindBot's own box has only the button) */
  main.querySelector('.ask-box')!.addEventListener('keydown', ev => {
    const e = ev as KeyboardEvent;
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.defaultPrevented || !(e.target as HTMLElement).matches('.mb-form textarea')) return;
    e.preventDefault();
    main.querySelector<HTMLButtonElement>('.ask-box [data-role="send-btn"]')?.click();
  });
  main.querySelector<HTMLTextAreaElement>('.ask-box textarea')?.focus();
  onClose(() => { ui.destroy(); bot.close(); });
}

/** The picture an answer came from, over the chat. */
async function open(path: string): Promise<void> {
  const at = path.lastIndexOf('/'), coll = path.slice(0, at), file = path.slice(at + 1);
  try {
    const meta = await api.items(coll);
    if (!meta.items.some(i => i.file === file)) return toast('That picture is not there any more', true);
    await (await import('../studio/collect')).viewer(coll, meta, file, () => undefined);
  } catch (e) { toast(errText(e), true); }
}
