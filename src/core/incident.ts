// An incident: pictures in order, what was seen, what changed, and what came of it. It is kept beside its collection
// (private: names, notes and hidden areas included). What leaves is made new from it by `buildPackage`: flattened
// pictures, a page to read offline and a list of fingerprints, with nothing in it that was hidden.
import { os } from './os';
import { bytesToBase64 } from './base64';
import { strToU8, strFromU8, unzipSync } from 'fflate';
import { covered, type Box, type Finding } from './compare';
import { bare, common, forms, places } from './match';
import { findPrivate, type Kind } from './private';
import { zipAsync } from './zip';
import { zoned } from './time';
import type { Word } from './ocr';
import type { Section } from './export';

export type Role = 'before' | 'problem' | 'tried' | 'after' | 'other';
export const ROLES: [Role, string][] = [['before', 'Before'], ['problem', 'Problem'], ['tried', 'Tried'], ['after', 'Recovered'], ['other', 'Other']];
export interface Shot { file: string; sha: string; /** its capture number, which no other picture gets: the picture is known by it when renamed and edited */ num: number; role: Role; note: string; /** when it happened, as the person says it: a picture's own time is when it was taken */ at?: string; /** areas hidden by hand */ masks: Box[]; /** private details found and left visible on purpose, as read */ shown: string[] }
export interface Change extends Finding { state: 'yes' | 'no' | 'ask'; /** corrected by hand */ edited?: boolean }
export interface Comparison { a: string; b: string; /** fingerprints of the pictures compared */ sa: string; sb: string; made: number; share: number; ignored: number; doubt: string; finds: Change[]; /** ignored areas, and how it was lined up by hand (null: by itself), to open it again as it was */ masks: Box[]; by: { x: number; y: number } | null }
export interface Incident {
  id: string; title: string; closed: boolean; made: number; shots: Shot[]; comparisons: Comparison[];
  expected: string; observed: string; steps: string; tried: string; outcome: string; open: string; idea: string; /** words to hide everywhere, one a line */ terms: string;
  /** drafted by an AI app, for the person to check */ ai: boolean;
}
export const FIELDS: [keyof Incident & ('expected' | 'observed' | 'steps' | 'tried' | 'outcome' | 'open' | 'idea'), string, string][] = [
  ['observed', 'What was seen', 'Only what the pictures or people showed'], ['expected', 'What was expected', 'How it normally looks'],
  ['steps', 'How to repeat it', 'One step a line'], ['tried', 'What was tried', 'One a line'],
  ['outcome', 'Result', 'How it ended'], ['open', 'Still open', 'What nobody knows yet'], ['idea', 'Possible cause (a guess)', 'Kept apart from what was seen'],
];

export const newIncident = (title: string, now = Date.now()): Incident => ({ id: now.toString(36), title, closed: false, made: now, shots: [], comparisons: [], expected: '', observed: '', steps: '', tried: '', outcome: '', open: '', idea: '', terms: '', ai: false });

/** The incidents kept with a collection. Anything damaged or unknown in the file is left out, never trusted. */
export function readIncidents(json: string | null): Incident[] {
  let j: unknown;
  try { j = JSON.parse(json ?? 'null'); } catch { return []; }
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const box = (v: unknown): Box | null => { const o = obj(v); return num(o.w) > 0 && num(o.h) > 0 ? { x: num(o.x), y: num(o.y), w: num(o.w), h: num(o.h) } : null; };
  if (obj(j).kind !== 'incidents') return [];
  return arr(obj(j).list).filter(o => /^[a-z0-9]{1,20}$/.test(str(o.id))).map(o => {
    const text = Object.fromEntries(FIELDS.map(([k]) => [k, str(o[k])])) as Pick<Incident, 'expected' | 'observed' | 'steps' | 'tried' | 'outcome' | 'open' | 'idea'>;
    return {
      ...text, id: str(o.id), title: str(o.title), closed: o.closed === true, made: num(o.made), terms: str(o.terms), ai: o.ai === true,
      shots: arr(o.shots).filter(s => str(s.file)).map(s => ({ file: str(s.file), sha: str(s.sha), num: num(s.num), role: ROLES.find(r => r[0] === s.role)?.[0] ?? 'other', note: str(s.note), ...(str(s.at) ? { at: str(s.at) } : {}),
        masks: arr(s.masks).map(box).filter((b): b is Box => !!b), shown: Array.isArray(s.shown) ? s.shown.map(str).filter(Boolean) : [] })),
      comparisons: arr(o.comparisons).filter(c => str(c.a) && str(c.b)).map(c => ({ a: str(c.a), b: str(c.b), sa: str(c.sa), sb: str(c.sb), made: num(c.made), share: num(c.share), ignored: num(c.ignored), doubt: str(c.doubt), masks: arr(c.masks).map(box).filter((b): b is Box => !!b), by: c.by ? { x: Math.round(num(obj(c.by).x)), y: Math.round(num(obj(c.by).y)) } : null,
        finds: arr(c.finds).map((f, i) => ({ id: str(f.id) || `f${i}`, key: str(f.key), kind: f.kind === 'area' ? 'area' as const : 'value' as const, label: str(f.label), column: str(f.column), before: str(f.before), after: str(f.after),
          a: box(f.a), b: box(f.b), la: box(f.la), lb: box(f.lb), sure: f.sure === true, state: f.state === 'yes' || f.state === 'no' ? f.state : 'ask' as const, edited: f.edited === true })) })),
    };
  });
}
/** Drafts an AI app left, joined to the incidents already there: each once, and never over one that is there. */
export function withDrafts(list: Incident[], drafts: string[]): Incident[] {
  const got = drafts.flatMap(d => { try { return readIncidents(JSON.stringify({ kind: 'incidents', list: [JSON.parse(d)] })); } catch { return []; } }).map(i => ({ ...i, ai: true, closed: false,
    /* whatever a file says, only the person confirms a change */
    comparisons: i.comparisons.map(c => ({ ...c, finds: c.finds.map(f => ({ ...f, state: 'ask' as const })) })) }));
  return [...got.filter(d => !list.some(i => i.id === d.id)), ...list];
}
type Known = { file: string; num: number; sha256: string };
/** The picture an incident means. A file name says little (it can be given to another picture), so its number and its
 *  fingerprint decide; undefined: no picture is certainly the one. */
export function itemOf<T extends Known>(items: T[], s: Pick<Shot, 'file' | 'sha' | 'num'>): T | undefined {
  const n = s.num ? items.find(i => i.num === s.num) : undefined;
  if (n && (!s.sha || n.sha256 === s.sha)) return n;
  const same = s.sha ? items.filter(i => i.sha256 === s.sha) : [];
  /* the name counts alone only for a picture put into the folder by hand, which has no number */
  return same.find(i => i.file === s.file) ?? n ?? same[0] ?? (s.num ? undefined : items.find(i => i.file === s.file && !i.num));
}
/** Brings an incident's file names up to date with the pictures as they are called now. A picture that is gone while
 *  another took its name gets a "?" in front, which no file can have: never the other picture. True: something changed. */
export function settle(inc: Pick<Incident, 'shots' | 'comparisons'>, items: Known[]): boolean {
  const was = inc.shots.map(s => s.file), is = inc.shots.map(s => itemOf(items, s));
  const now = was.map((f, i) => is[i]?.file ?? (items.some(x => x.file === f) ? `?${f}` : f));
  const to = (file: string, sha: string) => { const at = was.flatMap((f, i) => (f === file ? [i] : [])), i = at.find(x => is[x]?.sha256 === sha) ?? at[0]; return i === undefined ? file : now[i]; };
  for (const c of inc.comparisons) { c.a = to(c.a, c.sa); c.b = to(c.b, c.sb); }
  inc.shots.forEach((s, i) => { s.file = now[i]; });
  return now.some((f, i) => f !== was[i]);
}
export const writeIncidents = (list: Incident[]) => JSON.stringify({ kind: 'incidents', v: 1, list });

/* ------------------------------------------------------------------ hiding */
export const HIDDEN = '[hidden]';
export const ownTerms = (t: string) => t.split('\n').map(x => x.trim()).filter(x => bare(x).length >= 2);

export interface Hide extends Box { text: string; /** found by looking for it, one of the person's own words, or drawn by hand */ by: 'found' | 'own' | 'hand'; /** a QR code: which one it is, and what it says (for the person looking it over only) */ key?: string; says?: string }
const QR = 'QR code';
/** Which QR code: known by all of what it says, never by its place, and not written down as it says it. */
const qrKey = (t: string) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (const c of t) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); } return `qr code ${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`; };
/** What to hide in each picture: private details, the person's own words, and every other place the same text shows.
 *  `words` and `extra` (QR codes) are per picture. `also`: private texts known from elsewhere. */
export function toHide(words: Word[][], extra: (Box & { text?: string })[][], own: string[], also: string[] = []): Hide[][] {
  const out = words.map((ws, i): Hide[] => [
    ...findPrivate(ws).map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h, text: f.text, by: 'found' as const })),
    ...extra[i].map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, text: QR, by: 'found' as const, key: qrKey(b.text ?? `${b.x},${b.y}`), says: b.text }))]);
  const known = [...also, ...out.flat().filter(h => h.text !== QR).flatMap(h => forms(h.text))];
  words.forEach((ws, i) => {
    /* the whole picture as one text, so a name that runs over a line end is found; and where each word lies in it */
    let s = '';
    const at = ws.map(w => { const from = s.length; s += `${w.s} `; return [from, s.length - 1] as const; });
    for (const [list, by] of [[own, 'own'], [known, 'found']] as const) for (const [from, to] of places(s, list)) {
      const hit = ws.filter((_, n) => at[n][0] < to && at[n][1] > from);
      /* a first name goes with the name after it: half a name hidden still tells who */
      if (by === 'found' && hit.length === 1 && /^\p{Lu}\p{Ll}{2,}$/u.test(hit[0].s)) { const next = ws[ws.indexOf(hit[0]) + 1]; if (next?.line === hit[0].line && /^\p{Lu}\p{Ll}{2,}$/u.test(next.s) && next.x - hit[0].x - hit[0].w < hit[0].h * 1.2) hit.push(next); }
      /* one box a line */
      for (const line of new Set(hit.map(w => w.line))) {
        const l = hit.filter(w => w.line === line);
        const x = Math.min(...l.map(w => w.x)), y = Math.min(...l.map(w => w.y)), x2 = Math.max(...l.map(w => w.x + w.w)), y2 = Math.max(...l.map(w => w.y + w.h));
        const b = { x: x - 3, y: y - 3, w: x2 - x + 6, h: y2 - y + 6 };
        /* only a part of that word was private (the name in a path), and it is covered */
        const what = bare(s.slice(from, to));
        /* the person's own words stay covered when a longer text they are part of is uncovered */
        if (!out[i].some(h => (covered(b, h) > 0.8 || (by === 'found' && l.length === 1 && bare(h.text) === what && covered(h, b) > 0.8)) && (by !== 'own' || h.by === 'own'))) out[i].push({ ...b, text: hit.map(w => w.s).join(' '), by });
      }
    }
  });
  return out;
}

/** Whether a found text was left visible in this picture on purpose. The person's own words never are. */
export const isOpen = (h: Hide, shown: string[]) => h.by === 'found' && shown.includes(openKey(h));
export const openKey = (h: Hide) => h.key ?? h.text.toLowerCase();
/** Everything covered in a picture: what was found and not uncovered, and what was drawn. */
export const hidesOf = (found: Hide[], s: Pick<Shot, 'shown' | 'masks'>): Hide[] =>
  [...found.filter(h => !isOpen(h, s.shown)), ...s.masks.map(m => ({ ...m, text: '', by: 'hand' as const }))];

/** The texts that must not appear anywhere in what leaves, and those that may although they look private. A text may only
 *  while it can still be read in some picture: uncovered and then covered by hand, it is secret again. */
export function secrets(words: Word[][], found: Hide[][], shots: Pick<Shot, 'shown' | 'masks'>[], own: string[]): { secret: string[]; open: string[] } {
  const open = new Set<string>(), out: string[] = [...own];
  found.forEach((hs, i) => { const all = hidesOf(hs, shots[i]); for (const h of hs) if (isOpen(h, shots[i].shown) && !all.some(x => covered(h, x) > 0.3)) forms(h.text).forEach(f => open.add(bare(f))); });
  found.forEach((hs, i) => { for (const h of hs) if (h.text !== QR && (!isOpen(h, shots[i].shown) || !open.has(bare(h.text)))) out.push(...forms(h.text)); });
  const under: string[] = [], seen = new Set<string>();
  words.forEach((ws, i) => {
    const all = hidesOf(found[i], shots[i]);
    for (const w of ws) { if (shots[i].masks.some(m => covered(w, m) > 0.3)) under.push(...forms(w.s)); else if (!all.some(h => covered(w, h) > 0.3)) seen.add(bare(w.s)); }
  });
  for (const u of under) if (!common(u) && !seen.has(bare(u))) out.push(u);
  const mine = new Set(own.map(bare));
  return { secret: [...new Set(out)].filter(s => bare(s).length >= 2 && (mine.has(bare(s)) || !open.has(bare(s)))), open: [...open] };
}

/** The private details a text holds, as they are written there. */
const privateFound = (text: string) => {
  const words: Word[] = text.split('\n').flatMap((l, line) => [...l.matchAll(/\S+/g)].map(m => ({ s: m[0], x: m.index * 8, y: line * 20, w: m[0].length * 8, h: 14, c: 99, line })));
  return findPrivate(words);
};
export const privateIn = (text: string, kinds?: Kind[]): string[] => privateFound(text).filter(f => !kinds || kinds.includes(f.kind)).map(f => f.text);
/** The private details in a text the person typed. An instruction ("Password: ask your manager for it.") is no password:
 *  in a sentence only what looks like a value goes, not the rest of the line. */
export function privateTyped(text: string): string[] {
  const value = (s: string) => (s.match(/\d/g)?.length ?? 0) > 2 || (/\d/.test(s) && /\p{L}/u.test(s)) || /[^\s][@#$%^&*+=_!][^\s]/.test(s);
  const out = privateFound(text).flatMap(f => {
    const ws = f.words.map(w => w.s);
    if (f.kind !== 'secret' || (!ws.some(common) && !/^\d[\d.,;-]*$/.test(ws[0]))) return [f.text];
    /* "Account number 4512 was frozen, $310 was paid": the value itself, not the numbers further on */
    const from = ws.findIndex(value);
    if (from < 0) return [];
    let to = from + 1;
    while (to < ws.length && !/[,.;]$/.test(ws[to - 1]) && value(ws[to])) to++;
    return [ws.slice(from, to).join(' ').replace(/[,.;]+$/, '')];
  });
  /* a long number with no name to it is likelier an account than anything a reader needs; a date and time is not */
  for (const m of text.matchAll(/(?<![\w.,-])\d{9,}(?![\w-]|[.,]\d)/g)) if (!/^(19|20)\d\d(0[1-9]|1[0-2])([0-2]\d|3[01])/.test(m[0])) out.push(m[0]);
  return [...new Set(out)];
}
/** Passwords, keys, card and account numbers taken out; addresses and names stay. For what is told to the person themself,
 *  on their own screen. `known`: such texts found elsewhere ("password" can stand in another line than its value). */
const KEYS: Kind[] = ['secret', 'token', 'card', 'iban'];
export const keysIn = (text: string) => privateIn(text, KEYS).flatMap(forms);
export const hideKeys = (text: string, known: string[] = []) => scrub(text, [...known, ...keysIn(text)], [], false);
/** A person's own text with everything secret taken out, and (`look`) any private detail in the text itself. */
export function scrub(text: string, secret: string[], open: string[] = [], look = true): string {
  const all = [...secret, ...(look ? privateTyped(text) : []).filter(t => !forms(t).some(f => open.includes(bare(f))))];
  let out = '', at = 0;
  for (const [from, to] of places(text, all)) { out += text.slice(at, from) + HIDDEN; at = to; }
  return out + text.slice(at);
}
export const leaks = (texts: string[], secret: string[]) => texts.some(t => places(t.split(HIDDEN).join(' \u0000 '), secret).length > 0);

/* ------------------------------------------------------------------ what leaves */
export interface Out { png: Uint8Array; w: number; h: number; taken: number; role: Role; note: string; at: string; hidden: number }
export interface Said { from: number; to: number; label: string; column: string; before: string; after: string; edited: boolean }
export interface Report { title: string; closed: boolean; /** drafted by an AI app */ ai: boolean; made: number; pictures: Out[]; changes: Said[]; fields: [string, string][]; guess: string }

/** The report's texts, scrubbed. A changed value under a hidden area is not told; only changes the person confirmed are. */
export function report(inc: Incident, taken: (file: string) => number, pics: { png: Uint8Array; w: number; h: number; hides: Box[] }[], secret: string[], open: string[] = [], now = Date.now()): Report {
  const t = (s: string) => scrub(s, secret, open).trim();
  const at = (f: string) => inc.shots.findIndex(s => s.file === f);
  const under = (i: number, b?: Box | null) => !!b && pics[i].hides.some(h => covered(b, h) > 0.1);
  const changes = inc.comparisons.flatMap(c => {
    const from = at(c.a), to = at(c.b);
    if (from < 0 || to < 0) return [];
    return c.finds.filter(f => f.state === 'yes' && f.kind === 'value').map(f => ({ from: from + 1, to: to + 1, edited: !!f.edited,
      label: under(from, f.la) || under(to, f.lb) ? HIDDEN : t(f.label), column: t(f.column), before: under(from, f.a) ? HIDDEN : t(f.before), after: under(to, f.b) ? HIDDEN : t(f.after) }));
  });
  return {
    title: t(inc.title) || 'Incident', closed: inc.closed, ai: inc.ai, made: now, changes,
    pictures: inc.shots.map((s, i) => ({ png: pics[i].png, w: pics[i].w, h: pics[i].h, taken: taken(s.file), role: s.role, note: t(s.note), at: t(s.at ?? ''), hidden: pics[i].hides.length })),
    fields: FIELDS.filter(([k]) => k !== 'idea').map(([k, l]): [string, string] => [l, t(inc[k])]).filter(f => f[1]), guess: t(inc.idea),
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const role = (r: Role) => ROLES.find(x => x[0] === r)![1];
export const changeText = (c: { label: string; column: string; before: string; after: string }) =>
  `${[c.label, c.column].filter(Boolean).join(', ')}${c.label || c.column ? ': ' : ''}${c.before || '(nothing)'} → ${c.after || '(nothing)'}`;

/** The report's body. `src` gives each picture's address (embedded in the file that leaves, a blob in the preview). */
export function reportBody(r: Report, src: (i: number) => string): string {
  const text = (s: string) => s.split('\n').map(l => l.trim()).filter(Boolean).map(l => `<p>${esc(l)}</p>`).join('');
  return `<h1>${esc(r.title)}</h1><p class="m">${r.closed ? 'Solved' : 'Open'} · ${r.pictures.length} picture${r.pictures.length === 1 ? '' : 's'} · made ${zoned(r.made)}${r.ai ? ' · drafted with an AI app' : ''}</p>
${r.changes.length ? `<h2>What changed</h2><table><thead><tr><th>Where</th><th>Before</th><th>After</th><th>Pictures</th></tr></thead><tbody>${r.changes.map(c => `<tr><td>${esc([c.label, c.column].filter(Boolean).join(', '))}</td><td>${esc(c.before || '(nothing)')}</td><td><b>${esc(c.after || '(nothing)')}</b></td><td>${c.from} → ${c.to}${c.edited ? ' · corrected by hand' : ''}</td></tr>`).join('')}</tbody></table>` : ''}
${r.fields.map(([l, v]) => `<h2>${esc(l)}</h2>${text(v)}`).join('\n')}
${r.guess ? `<h2>Possible cause</h2><div class="g"><p><b>A guess, not something the pictures show.</b></p>${text(r.guess)}</div>` : ''}
<h2>Pictures</h2>${r.pictures.map((p, i) => `<figure><figcaption><b>${i + 1}. ${esc(role(p.role))}</b> <span class="m">${p.at ? `Happened ${esc(p.at)} · picture taken ` : ''}${esc(zoned(p.taken))}${p.hidden ? ` · ${p.hidden} area${p.hidden === 1 ? '' : 's'} hidden` : ''}</span>${text(p.note)}</figcaption><img src="${src(i)}" alt="Picture ${i + 1}" width="${p.w}" height="${p.h}"></figure>`).join('')}`;
}
export const REPORT_CSS = `.rp{max-width:960px;margin:0 auto;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#161824}.rp h1{font-size:26px;margin:0 0 4px}.rp h2{font-size:17px;margin:26px 0 6px}.rp p{margin:4px 0}.rp .m{color:#5a6073;font-size:13px}.rp table{border-collapse:collapse;width:100%}.rp th,.rp td{text-align:left;padding:7px 10px;border-bottom:1px solid #e1e4ec}.rp figure{margin:0 0 22px;break-inside:avoid}.rp figcaption{margin-bottom:6px}.rp img{max-width:100%;height:auto;border:1px solid #e1e4ec;border-radius:8px}.rp .g{border-left:3px solid #c3c8d6;padding-left:12px}`;

const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');

/** The report as pages, for the PDF: what the web page says. No arrows: a PC without the right font can't print them. */
export function reportPages(r: Report): { before: Section[]; after: Section[]; captions: string[] } {
  const p = (t: string): Section[] => t.split('\n').map(l => l.trim()).filter(Boolean).map(text => ({ kind: 'p', text }));
  const h = (text: string): Section => ({ kind: 'h2', text });
  return {
    before: [{ kind: 'h1', text: r.title }, { kind: 'meta', text: `${r.closed ? 'Solved' : 'Open'} · made ${zoned(r.made)}${r.ai ? ' · drafted with an AI app' : ''}` },
      ...(r.changes.length ? [h('What changed'), ...r.changes.flatMap(c => p(`${[c.label, c.column].filter(Boolean).join(', ') || 'Text'}: was ${c.before || '(nothing)'}, now ${c.after || '(nothing)'} (pictures ${c.from} and ${c.to}${c.edited ? ', corrected by hand' : ''})`))] : []),
      ...r.fields.flatMap(([l, v]) => [h(l), ...p(v)]), ...(r.guess ? [h('Possible cause'), { kind: 'hint' as const, text: 'A guess, not something the pictures show.' }, ...p(r.guess)] : []), h('Pictures')],
    after: [h('Checking this package'), ...p("manifest.json lists each file's SHA-256. A match shows the file is the one that was sent. It does not prove what the picture shows, or when.")],
    captions: r.pictures.map((x, i) => `${i + 1}. ${role(x.role)}, ${x.at ? `happened ${x.at}, picture taken ` : ''}${zoned(x.taken)}\n${[x.note, x.hidden ? `${x.hidden} area${x.hidden === 1 ? '' : 's'} hidden` : ''].filter(Boolean).join('\n')}`),
  };
}

/** The kinds of blocks in a PNG. Only these may leave: none of them can hold text. */
const PLAIN = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'sBIT']);
export function pngBlocks(b: Uint8Array): string[] {
  const out: string[] = [], v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 8;
  while (at + 12 <= b.length) { out.push(strFromU8(b.subarray(at + 4, at + 8), true)); at += 12 + v.getUint32(at); if (out[out.length - 1] === 'IEND') break; }
  if (at !== b.length) out.push('extra bytes');
  return out;
}

/** The package: report.html (opens anywhere, offline), report.pdf if asked for, the pictures and manifest.json. Everything is looked
 *  over again as it will leave; if a secret or a hidden note is in it, nothing is made. */
export async function buildPackage(r: Report, secret: string[], pdf?: () => Promise<Uint8Array>): Promise<{ zip: Uint8Array; fingerprint: string }> {
  const files: Record<string, Uint8Array> = {};
  r.pictures.forEach((p, i) => { files[`pictures/${String(i + 1).padStart(2, '0')}.png`] = p.png; });
  for (const [n, b] of Object.entries(files)) { const odd = pngBlocks(b).filter(k => !PLAIN.has(k)); if (odd.length) throw new Error(`${n} still carries notes (${odd[0]}). Nothing was saved.`); }
  /* every text a person wrote or a picture gave, as it is before it becomes a page */
  if (leaks([r.title, r.guess, ...r.fields.map(f => f[1]), ...r.changes.flatMap(c => [c.label, c.column, c.before, c.after]), ...r.pictures.map(p => p.note)], secret)) throw new Error('Something hidden is still in the text. Nothing was saved.');
  files['report.html'] = strToU8(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(r.title)}</title><style>body{margin:32px 20px;background:#fff}${REPORT_CSS}</style></head><body><main class="rp">${reportBody(r, i => `data:image/png;base64,${bytesToBase64(r.pictures[i].png)}`)}
<h2>Checking this package</h2><p class="m">manifest.json lists each file's SHA-256. ${os('In PowerShell: Get-FileHash report.html', 'In a terminal: sha256sum report.html')}. A match shows the file is the one that was sent. It does not prove what the picture shows, or when.</p></main></body></html>`);
  /* made only now, from the words and pictures that have just passed */
  if (pdf) files['report.pdf'] = await pdf();
  const manifest = { schema: 1, app: 'SceneBrick', kind: 'incident', title: r.title, state: r.closed ? 'solved' : 'open', made: zoned(r.made),
    files: await Promise.all(Object.entries(files).map(async ([name, b]) => ({ name, bytes: b.length, sha256: await hex(b) }))),
    pictures: r.pictures.map((p, i) => ({ number: i + 1, role: p.role, taken: p.taken ? zoned(p.taken) : null, width: p.w, height: p.h, hidden_areas: p.hidden })),
    changes: r.changes, note: 'Times come from the clock of the PC that took the pictures. Hashes show these files are unchanged since the package was made, not that an event is genuine.' };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  const zip = await zipAsync(files);
  const back = await checkPackage(zip);
  if (!back.ok) throw new Error('The finished package did not pass its own check. Nothing was saved.');
  return { zip, fingerprint: back.fingerprint };
}

export interface Check { ok: boolean; title: string; made: string; fingerprint: string; files: { name: string; state: 'match' | 'changed' | 'missing' | 'extra' }[] }
/** A package against its own list: changed, missing and added files. */
export async function checkPackage(zip: Uint8Array): Promise<Check> {
  let got: Record<string, Uint8Array>, m: { kind?: unknown; title?: unknown; made?: unknown; files?: unknown };
  let total = 0;
  /* every name as the zip lists it: a file there twice, or under an odd name, must not go unseen */
  const names: string[] = [];
  try {
    got = unzipSync(zip, { filter: f => { total += f.originalSize; if (total > 2 ** 30 || names.length > 5000) throw new Error('too big'); const folder = f.name.endsWith('/') && !f.originalSize && !f.size; if (!folder) names.push(f.name); return !folder; } });
    m = JSON.parse(strFromU8(got['manifest.json']));
  } catch { throw new Error('This is not a SceneBrick package, or it is damaged.'); }
  if (m?.kind !== 'incident' || !Array.isArray(m.files)) throw new Error('This is not a SceneBrick package, or it is damaged.');
  const files: Check['files'] = [];
  const listed = new Set(['manifest.json']);
  for (const f of m.files as { name?: unknown; sha256?: unknown }[]) {
    const name = String(f?.name ?? '');
    listed.add(name);
    const b = Object.prototype.hasOwnProperty.call(got, name) ? got[name] : null;
    files.push({ name, state: !b ? 'missing' : (await hex(b)) === f?.sha256 ? 'match' : 'changed' });
  }
  names.forEach((name, i) => { if (!listed.has(name) || names.indexOf(name) !== i) files.push({ name, state: 'extra' }); });
  return { ok: files.length > 0 && files.every(f => f.state === 'match'), title: String(m.title ?? ''), made: String(m.made ?? ''), fingerprint: await hex(got['manifest.json']), files };
}
