// Reading text out of a picture, offline. Tesseract (from PDFBrick, same files) loads only when it is first used. One
// worker serves a run of pictures (Suggest titles, a recipe), a second joins when two are read at once (Compare, Read
// all), and each is shut down 15 seconds after its last picture, so they cost nothing while idle.
export interface Word { s: string; x: number; y: number; w: number; h: number; c: number; line: number }

type Src = HTMLCanvasElement | OffscreenCanvas | ImageBitmap | Blob;

/** How much bigger a picture is read: screen text of 13 pixels is misread a third of the time at its own size and far
 *  less at 2×. Up to 16 million pixels, which a full 1920 × 1080 screen stays under. */
export const readScale = (w: number, h: number) => Math.max(1, Math.min(2, Math.sqrt(16e6 / Math.max(1, w * h))));

/** The words in a picture with their boxes (picture pixels). */
export async function readWords(from: Src, lang = 'eng', minConf = 35): Promise<Word[]> {
  const src = from instanceof Blob ? await createImageBitmap(from) : from;
  const w = src.width, h = src.height, scale = readScale(w, h);
  const input = document.createElement('canvas');
  input.width = Math.round(w * scale); input.height = Math.round(h * scale);
  const g = input.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src as CanvasImageSource, 0, 0, input.width, input.height);
  if (from instanceof Blob) (src as ImageBitmap).close();
  let reader: Awaited<ReturnType<typeof take>> | undefined;
  try {
    reader = await take(lang);
    const r = await (await reader.worker).recognize(input, {}, { blocks: true } as never);
    type W = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
    const blocks = (r.data as unknown as { blocks?: { paragraphs: { lines: { words: W[] }[] }[] }[] }).blocks ?? [];
    const out: Word[] = [];
    let line = 0;
    for (const b of blocks) for (const p of b.paragraphs) for (const l of p.lines) {
      for (const w of l.words) {
        if (w.text.trim() && w.confidence >= minConf) {
          out.push({ s: w.text, x: w.bbox.x0 / scale, y: w.bbox.y0 / scale, w: (w.bbox.x1 - w.bbox.x0) / scale, h: (w.bbox.y1 - w.bbox.y0) / scale, c: w.confidence, line });
        }
      }
      line++;
    }
    return out;
  } finally {
    if (reader) give(reader);
    /* tens of megabytes: not left for the browser to clear up some time */
    input.width = input.height = 0;
  }
}

type TWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
interface Reader { lang: string; worker: Promise<TWorker>; users: number; timer: ReturnType<typeof setTimeout> | null }
/* two at most: pictures read side by side take little more than half the time, and a third would mostly cost memory */
const MOST = 2;
let readers: Reader[] = [];

async function make(lang: string): Promise<TWorker> {
  const base = new URL('./ocr/', location.href).href;
  const { createWorker } = await import('tesseract.js');
  return createWorker(lang.split('+'), 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true, workerBlobURL: false, cacheMethod: 'none' } as never);
}
const end = (r: Reader) => { if (r.timer) clearTimeout(r.timer); readers = readers.filter(x => x !== r); void r.worker.then(w => w.terminate(), () => undefined); };
/** A worker for this language: a free one, a second one when the first is busy, else the one with the least to do. */
async function take(lang: string): Promise<Reader> {
  for (const r of readers) if (r.lang !== lang && !r.users) end(r);
  const mine = readers.filter(r => r.lang === lang);
  let r = mine.find(x => !x.users);
  if (!r && mine.length < MOST) {
    const made: Reader = r = { lang, worker: make(lang), users: 0, timer: null };
    readers.push(made);
    /* a worker that failed to start is not kept: the next picture tries again */
    made.worker.catch(() => { readers = readers.filter(x => x !== made); });
  }
  r ??= mine.reduce((a, b) => (b.users < a.users ? b : a));
  if (r.timer) { clearTimeout(r.timer); r.timer = null; }
  r.users++;
  try { await r.worker; return r; } catch (e) { r.users--; throw e; }
}
function give(r: Reader): void {
  r.users--;
  if (!r.users) r.timer = setTimeout(() => { if (!r.users) end(r); }, 15_000);
}

/** What goes into a copy, from words read with minConf 0. Port names and addresses are what the reader is least sure of:
 *  left out without a word, a copy looks complete and isn't. In a table every cell counts (`every`). */
export const worthCopying = (words: Word[], every = false) => words.filter(w => w.c >= 35 || (every ? /[\p{L}\p{N}]/u.test(w.s) : w.s.length > 2 && /\d/.test(w.s)));
/** " Check: 1/1/72, vin": the words in a copy that were not read clearly; empty when all were. */
export function toCheck(words: Word[]): string {
  const bad = [...new Set(words.filter(w => w.c < 75 && /[\p{L}\p{N}]/u.test(w.s)).map(w => w.s))];
  return bad.length ? `. Check: ${bad.slice(0, 4).join(', ')}${bad.length > 4 ? ` and ${bad.length - 4} more` : ''}` : '';
}

/** Runs `f` over a list, two at a time and started in order; the answers come back in order. */
export async function twoByTwo<T, R>(list: T[], f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0, failed = false;
  const lane = async () => { while (next < list.length && !failed) { const i = next++; try { out[i] = await f(list[i], i); } catch (e) { failed = true; throw e; } } };
  await Promise.all([lane(), lane()]);
  return out;
}

/** Words back to text, line by line. Wide gaps on a line (columns in CLI output) are kept as runs of spaces. */
export function wordsToText(words: Word[]): string {
  const lines = new Map<number, Word[]>();
  for (const w of words) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
  const out: string[] = [];
  for (const ws of [...lines.values()]) {
    ws.sort((a, b) => a.x - b.x);
    const ch = ws.reduce((t, w) => t + w.w / Math.max(1, w.s.length), 0) / ws.length || 8;
    let s = '', end = ws[0]?.x ?? 0;
    for (const [i, w] of ws.entries()) {
      const gap = i ? Math.max(1, Math.round((w.x - end) / ch)) : 0;
      s += (i ? ' '.repeat(gap > 2 ? gap : 1) : '') + w.s;
      end = w.x + w.w;
    }
    out.push(s);
  }
  return out.join('\n');
}
