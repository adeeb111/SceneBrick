// What Ask knows of the screenshots. MindBot (vendor/mindbot) answers from the text on them; SceneBrick picks the few
// pictures a question may be about, so thousands stay quick, and answers itself what only it can: which pictures, how
// many, errors that came back, and what changed between two.
import type { Doc, Reply } from 'mindbot';
import { stem, terms } from 'mindbot/terms';
import { hideKeys } from '../core/incident';
import { NO_APP, matches, repeats, takenAt, type Ref } from '../core/find';

export const pathOf = (r: Ref) => `${r.collection}/${r.item.file}`;
const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric' });
const program = (r: Ref) => [r.item.shot?.app, r.item.shot?.version].filter(Boolean).join(' ');

/** A picture as MindBot reads a file: its caption, its program, and each line of its text. */
export function docOf(r: Ref): Doc {
  const at = takenAt(r.item);
  return { path: pathOf(r), name: r.item.label || r.item.file, ...(at ? { modified: at } : {}), units: [
    ...(r.item.caption ? [{ where: 'Caption', text: r.item.caption }] : []),
    ...(program(r) ? [{ where: 'Program', text: program(r) }] : []),
    ...(r.item.text ?? '').split('\n').map(l => l.trim()).filter(Boolean).map(text => ({ where: 'On the picture', text })),
  ] };
}

/** The pictures a question may be about, likeliest first: those that hold its words, a rare word counting more. */
export function around(all: Ref[], question: string, most = 40): Ref[] {
  const words = [...new Set(terms(question).map(stem))].filter(w => w.length > 1).slice(0, 12);
  if (!words.length) return [];
  const texts = all.map(r => `${r.item.label}\n${r.item.caption}\n${r.item.shot?.app ?? ''}\n${r.item.text ?? ''}`.toLowerCase());
  const holds = words.map(w => texts.map(t => t.includes(w)));
  const worth = holds.map(h => Math.log(1 + all.length / (1 + h.filter(Boolean).length)));
  return all.map((r, i) => ({ r, s: holds.reduce((n, h, k) => n + (h[i] ? worth[k] : 0), 0) })).filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || takenAt(b.r.item) - takenAt(a.r.item)).slice(0, most).map(x => x.r);
}

const cite = (r: Ref, where = '') => ({ path: pathOf(r), name: r.item.label || r.item.file, where: where || [r.collection, day(takenAt(r.item))].join(', ') });
const say = (text: string): Reply => ({ kind: 'say', text });
const some = (n: number, one = 'picture') => `${n.toLocaleString('en-CA')} ${one}${n === 1 ? '' : 's'}`;
/** Pictures not read yet can't be found by their text: always said, never passed over. */
export const unread = (all: Ref[]) => { const n = all.filter(r => r.item.text == null).length; return n ? ` ${some(n)} not read yet (Collect, Read all).` : ''; };
const newest = (l: Ref[]) => [...l].sort((a, b) => takenAt(b.item) - takenAt(a.item) || b.item.num - a.item.num);

const THING = '(?:screen ?shots?|pictures?|captures?|images?|shots?|pics?)';
const LIST = new RegExp(`^(?:please |can you |could you )?(?:show|find|list|get|give|search(?: for)?|look for)(?: me)?(?: all| any| my| the| every)*(?: (.{1,40}?))? ${THING}(?: (?:that |which )?(?:about|with|of|for|taken|mention(?:ing|s)?|say(?:ing|s)?|contain(?:ing|s)?|show(?:ing|s)?|have|has)? ?(.+))?$`, 'i');
const WHICH = new RegExp(`^(?:which|what) ${THING} (?:mentions?|says?|contains?|shows?|has|have|are about|is about|are from|is from) (.+)$`, 'i');
const COUNT = new RegExp(`^how many ${THING}\\b(?: (?:do i have|are there|have i(?: taken)?|did i take|are|is|were))?(?: ?(?:that |which )?(?:about|with|of|for|taken|mention(?:ing|s)?|say(?:ing|s)?|contain(?:ing|s)?|show(?:ing|s)?|have|has)? ?(.+))?$`, 'i');
const LAST = new RegExp(`^(?:what (?:did i|have i) (?:last |just )?(?:capture|captured|screenshot)(?: last)?|(?:show|open|find)(?: me)? (?:my |the )?(?:last|latest|newest) (?:screen ?shot|picture|capture|image|shot|pic)|what(?:'s| is| was) (?:my |the )?(?:last|latest|newest) (?:screen ?shot|picture|capture|image|shot|pic))$`, 'i');
const AGAIN = /\b(?:errors?|problems?|messages?)\b.*\b(?:came? back|coming back|comes? back|again|repeat(?:ed|ing|s)?|more than once|(?:seen|happened) before|keeps? happening)\b/i;
const TWO = /\b(?:compare|comparison|chang(?:e|ed|es)|differ(?:s|ent|ence|ences)?)\b/i;
const NUMBER = /\bss\d+\b/gi, NUMBER_IN = /\bss\d+\b/i;

const FEW = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "last two weeks", "in December", "in December 2025", "in 2025", "this year" at the end: from when, to when, and where
 *  the words for it start. */
function longer(t: string, now: number): { from: number; to: number; index: number } | null {
  const d = new Date(now), Y = d.getFullYear(), M = d.getMonth(), on = (y: number, m: number, day = 1) => new Date(y, m, day).getTime();
  const span = new RegExp(`\\b(?:from |taken |in )?(?:the )?(?:last|past) (\\d{1,3}|${FEW.join('|')}) (week|month|year)s?\\s*$`, 'i').exec(t);
  if (span) {
    const n = Number(span[1]) || FEW.indexOf(span[1].toLowerCase()) + 1, u = span[2].toLowerCase();
    return { from: u === 'week' ? on(Y, M, d.getDate() + 1 - 7 * n) : on(Y, M - n * (u === 'year' ? 12 : 1), d.getDate()), to: Infinity, index: span.index };
  }
  const year = /\b(?:from |in |taken )?(?:the )?(this|last|past) year\s*$/i.exec(t);
  if (year) {
    const w = year[1].toLowerCase();
    return w === 'this' ? { from: on(Y, 0), to: Infinity, index: year.index } : w === 'last' ? { from: on(Y - 1, 0), to: on(Y, 0), index: year.index } : { from: on(Y - 1, M, d.getDate()), to: Infinity, index: year.index };
  }
  /* a month or a year only after "in", "from" or "during": "may" and "2025" can also be words on a picture */
  const month = new RegExp(`\\b(?:from|in|during) (${MONTHS.join('|')})(?: (20\\d\\d))?\\s*$`, 'i').exec(t);
  if (month) {
    const m = MONTHS.indexOf(month[1].toLowerCase()), y = month[2] ? Number(month[2]) : m > M ? Y - 1 : Y;
    return { from: on(y, m), to: on(y, m + 1), index: month.index };
  }
  const alone = /\b(?:from|in|during) (20\d\d)\s*$/i.exec(t);
  return alone && { from: on(Number(alone[1]), 0), to: on(Number(alone[1]) + 1, 0), index: alone.index };
}

/** "yesterday", "last 3 days", "this week" at the end of what is looked for, as the days it means (weeks start on
 *  Monday); the rest of the words without it. */
export function daysOf(t: string, now: number): { from: number; to: number; rest: string } {
  t = t.replace(new RegExp(`\\b(last|past) (${FEW.join('|')}) (?=days?\\s*$)`, 'i'), (_, w: string, n: string) => `${w} ${FEW.indexOf(n.toLowerCase()) + 1} `);
  const long = longer(t, now);
  if (long) return { from: long.from, to: long.to, rest: t.slice(0, long.index).trim() };
  const m = /\b(?:(?:from |taken |in )?(?:the )?(?:last|past) (\d{1,4}) days?|(?:from |taken )?(today|yesterday)|(?:from |in |taken )?(?:the )?(this|last|past) (week|month))\s*$/i.exec(t);
  if (!m) return { from: 0, to: Infinity, rest: t };
  const d = new Date(now), at = (days: number, months = 0, day = d.getDate()) => new Date(d.getFullYear(), d.getMonth() + months, day + days).getTime();
  const monday = -((d.getDay() + 6) % 7), which = (m[3] ?? '').toLowerCase(), week = /week/i.test(m[4] ?? '');
  const [from, to] = m[1] ? [at(1 - Number(m[1])), Infinity]
    : m[2] ? (/today/i.test(m[2]) ? [at(0), Infinity] : [at(-1), at(0)])
    : which === 'past' ? [at(week ? -6 : -30), Infinity]
    : week ? (which === 'this' ? [at(monday), Infinity] : [at(monday - 7), at(monday)])
    : which === 'this' ? [at(0, 0, 1), Infinity] : [at(0, -1, 1), at(0, 0, 1)];
  return { from, to, rest: t.slice(0, m.index).trim() };
}

function looked(all: Ref[], said: string, now: number): { hit: Ref[]; what: string } {
  const { from, to, rest } = daysOf(said, now), dated = from > 0;
  let words = rest.replace(/^(?:about|with|of|from|in|for|on) (?=\S)/i, '').replace(/^(?:the|a|an|my) (?=\S)/i, '').replace(/["“”]/g, '').trim();
  const known = [...new Set(all.map(r => r.item.shot?.app || NO_APP))].find(a => a !== NO_APP && a.toLowerCase() === words.toLowerCase());
  const coll = known ? '' : [...new Set(all.map(r => r.collection))].find(c => c.toLowerCase() === words.toLowerCase()) ?? '';
  const f = { q: known || coll ? '' : words, app: known ?? '', days: 0 };
  const then = all.filter(r => takenAt(r.item) >= from && takenAt(r.item) < to);
  let hit = then.filter(r => (!coll || r.collection === coll) && matches(r.item, f, now));
  /* "an IP address" is what it looks like, not those words */
  if (/^(?:any )?ip(?:v4)?(?: address(?:es)?)?$/i.test(f.q)) hit = then.filter(r => IPV4.test(r.item.text ?? ''));
  /* the words not side by side: a picture that holds each of them */
  if (!hit.length && f.q.includes(' ')) { const each = terms(f.q).map(stem); if (each.length) hit = then.filter(r => each.every(q => matches(r.item, { ...f, q }, now))); }
  if (known || coll) words = '';
  return { hit: newest(hit), what: [known ? `from ${known}` : coll ? `in ${coll}` : words ? `with “${words}”` : '', dated ? said.slice(rest.length).trim() : ''].filter(Boolean).join(' ') };
}

/** Two pictures named by their numbers. The same number can be in many collections: the one the
 *  question names ("in Lab"), else the active one, else the newest that has both. A picture keeps its number when renamed. */
export function named(all: Ref[], text: string, active: string): Ref[] {
  const nums = [...new Set((text.match(NUMBER) ?? []).map(n => n.toLowerCase()))];
  if (!nums.length) return [];
  const every = [...new Set([active, ...newest(all).map(r => r.collection)])], low = ` ${text.toLowerCase()} `;
  const said = every.filter(c => ['in', 'from', 'of'].some(w => new RegExp(` ${w} (?:the |my )?["“]?${c.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["”]?(?![\\p{L}\\p{N}])`, 'u').test(low))).sort((a, b) => b.length - a.length);
  const colls = said.length ? said.slice(0, 1) : every;
  for (const c of colls) {
    const got = nums.map(n => all.find(r => r.collection === c && r.item.num === Number(n.slice(2))));
    if (got.every(Boolean)) return got as Ref[];
  }
  return [];
}

export interface Here { active: string; now: number; /** what changed between two pictures: a line each, how many were not certain, and how many places look different with nothing to read */ compare(a: Ref, b: Ref): Promise<Changed> }
export interface Changed { lines: string[]; unsure: number; places: number }

/* the reader takes "Te1/2" for "Tel/2" and "Gi0/1" for "GiO/1": compared without telling these apart */
const fold = (s: string) => s.toLowerCase().replace(/[li|]/g, '1').replace(/o/g, '0');
const IPV4 = /(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?!\d)/;
const TOKEN = /(?<![\w.:/-])(?:[A-Z]{0,5}-?\d{4,}|[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+|[A-Za-z]{2,}\d+(?:\/\d+)+)(?![\w.:/-]*\w)/gi;
/** "What is the total of order 10250?", "the address of rtr-02", "the VLAN on Te1/2": the lines that hold that number or
 *  name, the newest picture first, each once and with its picture. A number no picture has is said. */
export function byNumber(all: Ref[], t: string): Reply | null {
  const nums = [...new Set(t.match(TOKEN) ?? [])];
  if (nums.length !== 1 || /^(19|20)\d\d$/.test(nums[0]) || !/^(?:what|who|when|where|which|how (?:much|many times)|is|are|was|did|has|tell|give|show|find)\b/i.test(t)) return null;
  const n = nums[0], whole = new RegExp(`(?<![\\w-])${fold(n).replace(/[-/]/g, '\\$&')}(?![\\w-])`);
  let got: { line: string; r: Ref }[] = [];
  const seen = new Set<string>(), on = new Set<Ref>();
  for (const r of newest(all)) for (const line of [...r.item.caption.split('\n'), ...(r.item.text ?? '').split('\n')].map(l => l.trim())) {
    if (!whole.test(fold(line))) continue;
    on.add(r);
    /* only the name itself on a line says nothing about it */
    if (seen.has(fold(line)) || line.length <= n.length + 2) continue;
    seen.add(fold(line)); got.push({ line, r });
  }
  if (!on.size) return !/\bport \d/i.test(t) && new RegExp(`\\b(?:of|for|on|in|about|did|order|error|ticket|invoice) (?:[a-z#]+ ){0,2}${n.replace(/[-/]/g, '\\$&')}`, 'i').test(t) ? say(`No picture has ${n}.${unread(all)}`) : null;
  if (/^how many times\b/i.test(t)) return { kind: 'files', text: `${n} is on ${some(on.size)}.${unread(all)}`, files: [...on].slice(0, 12).map(r => cite(r)), total: on.size };
  /* asked for an address, a line that has one */
  if (/\b(?:ip|address)\b/i.test(t) && got.some(x => IPV4.test(x.line))) got = got.filter(x => IPV4.test(x.line));
  if (!got.length) return null;
  const lines = got.slice(0, 5), many = new Set(lines.map(x => x.r)).size > 1;
  return { kind: 'answer', text: `${many ? 'The newest picture first:\n' : ''}${lines.map(x => `${hideKeys(x.line)}${many ? ` (${x.r.item.label || x.r.item.file})` : ''}`).join('\n')}`, cites: [...new Map(lines.map(x => [pathOf(x.r), cite(x.r)])).values()], from: 'files', fixed: [], label: 'worked', worked: [] };
}

/** What SceneBrick answers itself; null: MindBot answers. */
export async function own(all: Ref[], asked: string, h: Here): Promise<Reply | null> {
  const t = asked.trim().replace(/[?!.\s]+$/, '').replace(/\s+/g, ' ');
  /* how something is done is a how-to, whatever words it is about */
  if (/\bhow (?:to|do|does|can|could|should|would)\b/i.test(t)) return null;
  if (TWO.test(t) && (t.match(NUMBER) ?? []).length === 2) {
    const two = named(all, t, h.active);
    if (two.length !== 2) return say('There are no two pictures with those numbers in one collection.');
    const [a, b] = two.sort((x, y) => takenAt(x.item) - takenAt(y.item));
    const { lines, unsure, places } = await h.compare(a, b);
    const look = [unsure ? `${some(unsure, 'change')} not certain` : '', places ? `${some(places, 'other place')} look${places === 1 ? 's' : ''} different` : ''].filter(Boolean).join(', ');
    return { kind: 'answer', text: [lines.join('\n') || (look ? '' : 'Nothing changed that I can see.'), look && `${look}. To check, select both in Collect and choose Compare.`].filter(Boolean).join('\n'), cites: [cite(a), cite(b)], from: 'files', fixed: [], label: unsure ? 'suspected' : 'worked', worked: lines };
  }
  const numbered = NUMBER_IN.test(t) || LIST.test(t) || WHICH.test(t) || COUNT.test(t) ? null : byNumber(all, t);
  if (numbered) return numbered;
  if (AGAIN.test(t) && !NUMBER_IN.test(t)) {
    const list = repeats(all).slice(0, 8);
    if (!list.length) return say(`No error is on more than one picture.${unread(all)}`);
    return { kind: 'files', text: `${list.map(e => `${hideKeys(e.text)}: ${e.seen.length} times${e.app ? ` in ${e.app}` : ''}, last on ${day(takenAt(e.seen[e.seen.length - 1].item))}`).join('\n')}${unread(all) && `\n${unread(all).trim()}`}`, files: list.map(e => cite(e.seen[e.seen.length - 1])) };
  }
  if (LAST.test(t)) {
    const r = newest(all)[0];
    return r ? { kind: 'files', text: `${r.item.label || r.item.file}, ${new Date(takenAt(r.item)).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}${program(r) ? `, ${program(r)}` : ''}.`.replace(/\.\.$/, '.'), files: [cite(r)] } : say('There are no pictures yet.');
  }
  const count = COUNT.exec(t.replace(/\s*\b(?:in total|altogether|so far|right now|now)$/i, ''));
  if (count) {
    const of = (count[1] ?? '').trim();
    if (!of) return say(`${some(all.length)} in ${some(new Set(all.map(r => r.collection)).size, 'collection')}.`);
    const { hit, what } = looked(all, of, h.now);
    return say(`${some(hit.length)} ${what}.${unread(all)}`);
  }
  const which = WHICH.exec(t), list = which ? null : LIST.exec(t);
  /* "the text from a screenshot" is about what is on one: MindBot's */
  if (list?.[1] && /\b(?:from|in|on|of|inside)(?: (?:the|a|an|my|this|that|these|those))?$/i.test(list[1])) return null;
  const few = /^(?:last|latest|newest|recent|most recent)(?: (\d{1,3}))?$/i.exec(list?.[1] ?? '');
  if (few && !list![2]) {
    const l = newest(all).slice(0, few[1] ? Math.max(1, Number(few[1])) : 12);
    return l.length ? { kind: 'files', text: `The newest ${l.length === 1 ? 'picture' : some(l.length)}.`, files: l.slice(0, 12).map(r => cite(r)), total: l.length } : say('There are no pictures yet.');
  }
  if (which || list) {
    /* "show me backup screenshots", "show me screenshots about backup", or both ("console pictures from this week") */
    const said = which ? which[1] : [list![1], list![2]].filter(Boolean).join(' ');
    const { hit, what } = looked(all, said ?? '', h.now);
    if (!hit.length) return say(`No picture ${what}.${unread(all)}`);
    return { kind: 'files', text: `${some(hit.length)}${what ? ` ${what}` : ''}${hit.length > 12 ? ', the newest first' : ''}.${unread(all)}`, files: hit.slice(0, 12).map(r => cite(r)), total: hit.length };
  }
  return null;
}
