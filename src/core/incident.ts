// An incident: pictures in order, what was seen, what changed, and what came of it. It is kept beside its collection
// (private: names, notes and hidden areas included). What leaves is made new from it by `buildPackage`: flattened
// pictures, a page to read offline and a list of fingerprints, with nothing in it that was hidden.
import { strToU8, strFromU8, unzipSync } from 'fflate';
import { covered, type Box, type Finding } from './compare';
import { findPrivate } from './private';
import { zipAsync } from './zip';
import { zoned } from './time';
import type { Word } from './ocr';
import type { Section } from './export';

export type Role = 'before' | 'problem' | 'tried' | 'after' | 'other';
export const ROLES: [Role, string][] = [['before', 'Before'], ['problem', 'Problem'], ['tried', 'Tried'], ['after', 'Recovered'], ['other', 'Other']];
export interface Shot { file: string; sha: string; role: Role; note: string; /** areas hidden by hand */ masks: Box[]; /** private details found and left visible on purpose, as read */ shown: string[] }
export interface Change extends Finding { state: 'yes' | 'no' | 'ask'; /** corrected by hand */ edited?: boolean }
export interface Comparison { a: string; b: string; /** fingerprints of the pictures compared */ sa: string; sb: string; made: number; share: number; ignored: number; doubt: string; finds: Change[] }
export interface Incident {
  id: string; title: string; closed: boolean; made: number; shots: Shot[]; comparisons: Comparison[];
  expected: string; observed: string; steps: string; tried: string; outcome: string; open: string; idea: string; /** words to hide everywhere, one a line */ terms: string;
}
export const FIELDS: [keyof Incident & ('expected' | 'observed' | 'steps' | 'tried' | 'outcome' | 'open' | 'idea'), string, string][] = [
  ['observed', 'What was seen', 'Only what the pictures or people showed'], ['expected', 'What was expected', 'How it normally looks'],
  ['steps', 'How to repeat it', 'One step a line'], ['tried', 'What was tried', 'One a line'],
  ['outcome', 'Result', 'How it ended'], ['open', 'Still open', 'What nobody knows yet'], ['idea', 'Possible cause (a guess)', 'Kept apart from what was seen'],
];

export const newIncident = (title: string, now = Date.now()): Incident => ({ id: now.toString(36), title, closed: false, made: now, shots: [], comparisons: [], expected: '', observed: '', steps: '', tried: '', outcome: '', open: '', idea: '', terms: '' });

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
      ...text, id: str(o.id), title: str(o.title), closed: o.closed === true, made: num(o.made), terms: str(o.terms),
      shots: arr(o.shots).filter(s => str(s.file)).map(s => ({ file: str(s.file), sha: str(s.sha), role: ROLES.find(r => r[0] === s.role)?.[0] ?? 'other', note: str(s.note),
        masks: arr(s.masks).map(box).filter((b): b is Box => !!b), shown: Array.isArray(s.shown) ? s.shown.map(str).filter(Boolean) : [] })),
      comparisons: arr(o.comparisons).filter(c => str(c.a) && str(c.b)).map(c => ({ a: str(c.a), b: str(c.b), sa: str(c.sa), sb: str(c.sb), made: num(c.made), share: num(c.share), ignored: num(c.ignored), doubt: str(c.doubt),
        finds: arr(c.finds).map((f, i) => ({ id: str(f.id) || `f${i}`, kind: f.kind === 'area' ? 'area' as const : 'value' as const, label: str(f.label), column: str(f.column), before: str(f.before), after: str(f.after),
          a: box(f.a), b: box(f.b), la: box(f.la), lb: box(f.lb), sure: f.sure === true, state: f.state === 'yes' || f.state === 'no' ? f.state : 'ask' as const, edited: f.edited === true })) })),
    };
  });
}
export const writeIncidents = (list: Incident[]) => JSON.stringify({ kind: 'incidents', v: 1, list });

/* ------------------------------------------------------------------ hiding */
export const HIDDEN = '[hidden]';
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const terms = (t: string) => t.split('\n').map(x => x.trim()).filter(x => x.length >= 2);

export interface Hide extends Box { text: string; /** found by looking for it, or drawn by hand */ by: 'found' | 'hand' }
/** What to hide in each picture: private details, the person's own words, and every other place the same text shows.
 *  `words` and `extra` (QR codes) are per picture. */
export function toHide(words: Word[][], extra: Box[][], own: string): Hide[][] {
  const mine = terms(own).map(flat);
  const out = words.map((ws, i): Hide[] => [
    ...findPrivate(ws).map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h, text: f.text, by: 'found' as const })),
    ...extra[i].map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, text: 'QR code', by: 'found' as const }))]);
  const known = [...new Set([...out.flat().map(h => flat(h.text)).filter(t => t.length >= 4 && t !== 'qr code'), ...mine])];
  words.forEach((ws, i) => {
    const lines = new Map<number, Word[]>();
    for (const w of ws) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
    for (const line of lines.values()) {
      /* the words' places in the line's text, so a term of several words is found too */
      let s = '';
      const at = line.map(w => { const from = s.length; s += `${flat(w.s)} `; return [from, s.length - 1] as const; });
      for (const k of known) for (let p = s.indexOf(k); p >= 0; p = s.indexOf(k, p + k.length)) {
        const hit = line.filter((_, n) => at[n][0] < p + k.length && at[n][1] > p);
        const x = Math.min(...hit.map(w => w.x)), y = Math.min(...hit.map(w => w.y)), x2 = Math.max(...hit.map(w => w.x + w.w)), y2 = Math.max(...hit.map(w => w.y + w.h));
        const b = { x: x - 3, y: y - 3, w: x2 - x + 6, h: y2 - y + 6 };
        if (!out[i].some(h => covered(b, h) > 0.8)) out[i].push({ ...b, text: hit.map(w => w.s).join(' '), by: 'found' });
      }
    }
  });
  return out;
}

/** The texts that must not appear anywhere in what leaves. Text the person left visible in a picture is not secret;
 *  text under an area drawn by hand is, unless it also shows elsewhere. */
export function secrets(words: Word[][], hides: Hide[][], shown: string[][], own: string): string[] {
  const out = new Set(terms(own).map(flat));
  const open = new Set(shown.flat().map(flat));
  const under = new Set<string>(), seen = new Set<string>();
  words.forEach((ws, i) => {
    for (const h of hides[i]) {
      if (h.by === 'hand' || h.text === 'QR code' || open.has(flat(h.text))) continue;
      out.add(flat(h.text));
      for (const p of h.text.split(/\s+/)) if (p.length >= 4 && /\d/.test(p)) out.add(flat(p));
    }
    for (const w of ws) (hides[i].some(h => covered(w, h) > 0.3) ? under : seen).add(flat(w.s));
  });
  for (const u of under) if (u.length >= 4 && !seen.has(u) && !open.has(u)) out.add(u);
  return [...out].filter(s => s.length >= 2).sort((a, b) => b.length - a.length);
}

/** A person's own text with everything secret taken out, and any private detail in the text itself. */
export function scrub(text: string, secret: string[], shown: string[] = []): string {
  const open = new Set(shown.map(flat));
  const words: Word[] = text.split('\n').flatMap((l, line) => { let x = 0; return l.split(/\s+/).filter(Boolean).map(s => { const w = { s, x, y: line * 20, w: s.length * 8, h: 14, c: 99, line }; x += s.length * 8 + 8; return w; }); });
  const all = [...new Set([...secret, ...findPrivate(words).map(f => f.text).filter(t => !open.has(flat(t)))])].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const s of all) text = text.replace(new RegExp(s.trim().split(/\s+/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'gi'), HIDDEN);
  return text;
}
export const leaks = (text: string, secret: string[]) => secret.filter(s => s.length >= 4 && flat(text).includes(s));

/* ------------------------------------------------------------------ what leaves */
export interface Out { png: Uint8Array; w: number; h: number; taken: number; role: Role; note: string; hidden: number }
export interface Said { from: number; to: number; label: string; column: string; before: string; after: string; edited: boolean }
export interface Report { title: string; closed: boolean; made: number; pictures: Out[]; changes: Said[]; fields: [string, string][]; guess: string }

/** The report's texts, scrubbed. A changed value under a hidden area is not told; only changes the person confirmed are. */
export function report(inc: Incident, taken: (file: string) => number, pics: { png: Uint8Array; w: number; h: number; hides: Box[] }[], secret: string[], now = Date.now()): Report {
  const open = inc.shots.flatMap(s => s.shown);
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
    title: t(inc.title) || 'Incident', closed: inc.closed, made: now, changes,
    pictures: inc.shots.map((s, i) => ({ png: pics[i].png, w: pics[i].w, h: pics[i].h, taken: taken(s.file), role: s.role, note: t(s.note), hidden: pics[i].hides.length })),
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
  return `<h1>${esc(r.title)}</h1><p class="m">${r.closed ? 'Solved' : 'Open'} · ${r.pictures.length} picture${r.pictures.length === 1 ? '' : 's'} · made ${zoned(r.made)}</p>
${r.changes.length ? `<h2>What changed</h2><table><thead><tr><th>Where</th><th>Before</th><th>After</th><th>Pictures</th></tr></thead><tbody>${r.changes.map(c => `<tr><td>${esc([c.label, c.column].filter(Boolean).join(', '))}</td><td>${esc(c.before || '(nothing)')}</td><td><b>${esc(c.after || '(nothing)')}</b></td><td>${c.from} → ${c.to}${c.edited ? ' · corrected by hand' : ''}</td></tr>`).join('')}</tbody></table>` : ''}
${r.fields.map(([l, v]) => `<h2>${esc(l)}</h2>${text(v)}`).join('\n')}
${r.guess ? `<h2>Possible cause</h2><div class="g"><p><b>A guess, not something the pictures show.</b></p>${text(r.guess)}</div>` : ''}
<h2>Pictures</h2>${r.pictures.map((p, i) => `<figure><figcaption><b>${i + 1}. ${esc(role(p.role))}</b> <span class="m">${esc(zoned(p.taken))}${p.hidden ? ` · ${p.hidden} area${p.hidden === 1 ? '' : 's'} hidden` : ''}</span>${text(p.note)}</figcaption><img src="${src(i)}" alt="Picture ${i + 1}" width="${p.w}" height="${p.h}"></figure>`).join('')}`;
}
export const REPORT_CSS = `.rp{max-width:960px;margin:0 auto;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#161824}.rp h1{font-size:26px;margin:0 0 4px}.rp h2{font-size:17px;margin:26px 0 6px}.rp p{margin:4px 0}.rp .m{color:#5a6073;font-size:13px}.rp table{border-collapse:collapse;width:100%}.rp th,.rp td{text-align:left;padding:7px 10px;border-bottom:1px solid #e1e4ec}.rp figure{margin:0 0 22px;break-inside:avoid}.rp figcaption{margin-bottom:6px}.rp img{max-width:100%;height:auto;border:1px solid #e1e4ec;border-radius:8px}.rp .g{border-left:3px solid #c3c8d6;padding-left:12px}`;

const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');
function base64(b: Uint8Array): string { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }

/** The report as pages, for the PDF: what the web page says. No arrows: a PC without the right font can't print them. */
export function reportPages(r: Report): { before: Section[]; after: Section[]; captions: string[] } {
  const p = (t: string): Section[] => t.split('\n').map(l => l.trim()).filter(Boolean).map(text => ({ kind: 'p', text }));
  const h = (text: string): Section => ({ kind: 'h2', text });
  return {
    before: [{ kind: 'h1', text: r.title }, { kind: 'meta', text: `${r.closed ? 'Solved' : 'Open'} · made ${zoned(r.made)}` },
      ...(r.changes.length ? [h('What changed'), ...r.changes.flatMap(c => p(`${[c.label, c.column].filter(Boolean).join(', ') || 'Text'}: was ${c.before || '(nothing)'}, now ${c.after || '(nothing)'} (pictures ${c.from} and ${c.to}${c.edited ? ', corrected by hand' : ''})`))] : []),
      ...r.fields.flatMap(([l, v]) => [h(l), ...p(v)]), ...(r.guess ? [h('Possible cause'), { kind: 'hint' as const, text: 'A guess, not something the pictures show.' }, ...p(r.guess)] : []), h('Pictures')],
    after: [h('Checking this package'), ...p("manifest.json lists each file's SHA-256. A match shows the file is the one that was sent. It does not prove what the picture shows, or when.")],
    captions: r.pictures.map((x, i) => `${i + 1}. ${role(x.role)}, ${zoned(x.taken)}\n${[x.note, x.hidden ? `${x.hidden} area${x.hidden === 1 ? '' : 's'} hidden` : ''].filter(Boolean).join('\n')}`),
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
  const words = reportBody(r, () => '');
  /* checked as text, before it is written as HTML and pictures: a secret must not hide behind an escape either */
  const plain = JSON.stringify({ ...r, pictures: r.pictures.map(({ png: _, ...p }) => p) });
  const bad = leaks(`${words}\n${plain}\n${[r.title, r.guess, ...r.fields.flat(), ...r.changes.map(changeText), ...r.pictures.map(p => p.note)].join('\n')}`, secret);
  if (bad.length) throw new Error('Something hidden is still in the text. Nothing was saved.');
  files['report.html'] = strToU8(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(r.title)}</title><style>body{margin:32px 20px;background:#fff}${REPORT_CSS}</style></head><body><main class="rp">${reportBody(r, i => `data:image/png;base64,${base64(r.pictures[i].png)}`)}
<h2>Checking this package</h2><p class="m">manifest.json lists each file's SHA-256. In PowerShell: Get-FileHash report.html. A match shows the file is the one that was sent. It does not prove what the picture shows, or when.</p></main></body></html>`);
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
  try {
    got = unzipSync(zip, { filter: f => { total += f.originalSize; if (total > 2 ** 30) throw new Error('too big'); return !f.name.endsWith('/'); } });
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
  for (const name of Object.keys(got)) if (!listed.has(name)) files.push({ name, state: 'extra' });
  return { ok: files.length > 0 && files.every(f => f.state === 'match'), title: String(m.title ?? ''), made: String(m.made ?? ''), fingerprint: await hex(got['manifest.json']), files };
}
