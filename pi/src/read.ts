// The text in pictures, and where a word stands in them. SceneBrick's reader, in a thread of its own so it can be stopped.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readScale, wordsToText, type Word } from '../../src/core/ocr';
import { bad, ffmpeg, given, look, num, only, Oops, opened, seeThrough, yes, type In, type Job } from './base';

export const HOME = import.meta.dirname;
export const languages = () => (existsSync(join(HOME, 'lang')) ? readdirSync(join(HOME, 'lang')).filter(f => f.endsWith('.traineddata.gz')).map(f => f.slice(0, -15)).sort() : []);

interface Read { file: string; width: number; height: number; words: Word[] }
function asked(o: In, more: string[]): { files: string[]; langs: string[] } {
  only(o, ['do', 'pictures', 'languages', ...more]);
  const list = typeof o.pictures === 'string' ? [o.pictures] : o.pictures;
  if (!Array.isArray(list) || !list.length || list.length > 100) return bad('pictures has to be a picture, or a list of 1 to 100.');
  const have = languages(), l = o.languages === undefined || o.languages === null ? ['eng'] : typeof o.languages === 'string' ? [o.languages] : o.languages;
  if (!Array.isArray(l) || !l.length || l.length > 3) return bad('languages has to be a list of 1 to 3.');
  for (const x of l) if (!have.includes(x as string)) throw new Oops('missing-part', `There is no language "${String(x).slice(0, 20)}" here. There is: ${have.join(', ') || 'none'}.`);
  return { files: list.map((f, i) => given(f, `picture ${i + 1}`, ['png', 'jpeg', 'webp']).file), langs: l as string[] };
}

/** One picture, by a reader of its own: what it took of the memory is free again before the next. */
function readOne(sheets: Sheet[], langs: string[], job: Job): Promise<Word[]> {
  return new Promise((ok, no) => {
    const w = new Worker(join(HOME, 'reader.mjs'), { workerData: { home: HOME, langs } });
    const end = (f: () => void) => { job.stop.removeEventListener('abort', halt); w.removeAllListeners(); w.on('error', () => {}); void w.terminate().then(f, f); }, halt = () => end(() => no(job.stop.reason)), wrong = (m: string) => end(() => no(new Oops('failed', `The text could not be read: ${m}`)));
    w.on('message', (m: { words?: Word[]; error?: string }) => (m.words ? end(() => ok(m.words!)) : wrong(m.error ?? 'no answer')));
    w.on('error', e => wrong((e as Error).message)); w.on('exit', () => wrong('the reader ended early'));
    if (job.stop.aborted) return halt();
    job.stop.addEventListener('abort', halt, { once: true });
    w.postMessage({ sheets });
  });
}

interface Sheet { grey: Buffer; W: number; H: number; k: number }
/** Grey, and see-through parts laid on what the letters stand out from. */
function flat(b: Buffer, n: number): Buffer {
  if (b.length === n) return b;
  let sum = 0, all = 0;
  for (let i = 0; i < b.length; i += 2) { sum += b[i] * b[i + 1]; all += b[i + 1]; }
  const ground = all && sum / all > 128 ? 0 : 255, o = Buffer.alloc(n);
  for (let i = 0, j = 0; j < n; i += 2, j++) o[j] = Math.round((b[i] * b[i + 1] + ground * (255 - b[i + 1])) / 255);
  return o;
}
async function readAll(files: string[], langs: string[], job: Job): Promise<Read[]> {
  const out: Read[] = [];
  for (const [i, file] of files.entries()) {
    job.say(i / files.length, `picture ${i + 1} of ${files.length}`);
    const { kind } = given(file, `picture ${i + 1}`, ['png', 'jpeg', 'webp']), v = await look(job, file, kind), px = v.width * v.height;
    if (!px || px > 40e6) throw new Oops(px ? 'too-large' : 'unsupported', `picture ${i + 1} cannot be read: ${px ? `it is ${v.width} x ${v.height}, larger than 40 million pixels` : 'it is damaged'}.`);
    /* at its own size, larger for small letters, and small for a clock that fills the screen */
    const own = Math.min(1, Math.sqrt(4e6 / px)), big = Math.min(readScale(v.width, v.height), Math.max(own, Math.sqrt(6e6 / px))), glass = seeThrough(file, kind), sheets: Sheet[] = [];
    if (own < 0.7) job.notes.push(`picture ${i + 1} is large and was read smaller, so very small letters can be missed.`);
    for (const k of [own, big > own * 1.2 ? big : own, own * 0.35]) {
      const W = Math.max(1, Math.round(v.width * k)), H = Math.max(1, Math.round(v.height * k)), b = await ffmpeg(job, { grab: true, args: ['-threads', '1', ...opened(file, kind), '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=${k < 1 ? 'area' : 'bicubic'},format=${glass ? 'ya8' : 'gray'}`, '-f', 'rawvideo', 'pipe:1'] });
      if (b.length !== W * H * (glass ? 2 : 1)) throw new Oops('unsupported', `picture ${i + 1} is damaged: ${file}`);
      sheets.push({ grey: flat(b, W * H), W, H, k });
    }
    out.push({ file, width: v.width, height: v.height, words: await readOne(sheets, langs, job) });
  }
  return out;
}

const box = (l: { x: number; y: number; w: number; h: number }[]) => { const x = Math.min(...l.map(b => b.x)), y = Math.min(...l.map(b => b.y)); return [x, y, Math.max(...l.map(b => b.x + b.w)) - x, Math.max(...l.map(b => b.y + b.h)) - y].map(Math.round); };
const lines = (words: Word[]): Word[][] => { const m = new Map<number, Word[]>(); for (const w of words) m.set(w.line, [...(m.get(w.line) ?? []), w]); return [...m.values()].map(l => l.sort((a, b) => a.x - b.x)); };

export async function readText(o: In, job: Job): Promise<In> {
  const { files, langs } = asked(o, ['words']), all = await readAll(files, langs, job);
  const full = yes(o, 'words');
  return { pictures: all.map(r => ({ file: r.file, width: r.width, height: r.height, text: wordsToText(r.words), lines: lines(r.words).map(l => ({ text: wordsToText(l), at: box(l), sure: Math.round(l.reduce((a, w) => a + w.c, 0) / l.length), ...(full ? { words: l.map(w => ({ text: w.s, at: box([w]), sure: Math.round(w.c) })) } : {}) })) })) };
}

/* what is alike for a person looking for it: capitals, accents and the marks around a word */
const plain = (s: string) => s.normalize('NFKD').replace(/\p{Mn}/gu, m => (/[\u0300-\u036f]/.test(m) ? '' : m)).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
/** Letters to change until one word is the other; more than `most` is not counted. */
export function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
export interface Hit { text: string; at: number[]; exact: boolean }
/** Where the words stand, one after the other on a line. A part of a word counts, and one misread letter in five. */
export function hits(words: Word[], find: string): Hit[] {
  const want = find.split(/\s+/).map(plain).filter(Boolean), out: Hit[] = [];
  if (!want.length) return out;
  /* a number is right or it is another number */
  const fits = (w: string, q: string) => (w.includes(q) ? 2 : q.length >= 4 && !/\p{N}/u.test(q) && apart(w, q, Math.floor(q.length / 5) || 1) <= (Math.floor(q.length / 5) || 1) ? 1 : 0);
  for (const l of lines(words)) for (let i = 0; i + want.length <= l.length; i++) {
    const part = l.slice(i, i + want.length), how = part.map((w, j) => fits(plain(w.s), want[j]));
    if (how.every(Boolean)) out.push({ text: part.map(w => w.s).join(' '), at: box(part), exact: how.every(x => x === 2) });
  }
  /* two words read as one */
  if (want.length > 1) for (const w of words) if (want.join('').length > 4 && plain(w.s) === want.join('')) out.push({ text: w.s, at: box([w]), exact: true });
  return out.sort((a, b) => Number(b.exact) - Number(a.exact));
}

export async function findText(o: In, job: Job): Promise<In> {
  const find = typeof o.find === 'string' && o.find.trim() ? o.find.trim().slice(0, 200) : bad('find has to be the words to look for.');
  const { files, langs } = asked(o, ['find', 'most']), most = num(o, 'most', 1, 500, 50), found: In[] = [];
  let n = 0;
  for (const r of await readAll(files, langs, job)) { const h = hits(r.words, find); n += h.length; if (h.length) found.push({ file: r.file, width: r.width, height: r.height, places: h.slice(0, most) }); }
  if (!n) job.notes.push('Those words were not found on one line. Small, slanted or handwritten letters are often missed.');
  return { find, count: n, pictures: found };
}
