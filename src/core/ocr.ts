// Reading text out of a picture, offline. Tesseract (from PDFBrick, same files) loads only when it is first used. One
// worker serves a run of pictures (Suggest titles, a recipe), a second joins when two are read at once (Compare, Read
// all), and each is shut down 15 seconds after its last picture, so they cost nothing while idle.
export interface Word { s: string; x: number; y: number; w: number; h: number; c: number; line: number;
  /** Something like text that could not be read, also not looked at closely; `s` is a guess. */
  unsure?: boolean }

type Src = HTMLCanvasElement | OffscreenCanvas | ImageBitmap | Blob;

/** How much bigger a picture is read: screen text of 13 pixels is misread a third of the time at its own size and far
 *  less at 2×. Up to 16 million pixels, which a full 1920 × 1080 screen stays under. */
export const readScale = (w: number, h: number) => Math.max(1, Math.min(2, Math.sqrt(16e6 / Math.max(1, w * h))));

/** Whether one reading would lose some of it: a dimmed part, or light words on dark on a light page. Those are read again
 *  with the light judged place by place. */
export function uneven(px: Uint8ClampedArray, w: number, h: number): boolean {
  const T = 48, all = new Uint32Array(256), tiles: [number, number, number][] = [];
  for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
    const one = new Uint32Array(256);
    let n = 0;
    for (let y = ty; y < Math.min(h, ty + T); y += 2) for (let x = tx; x < Math.min(w, tx + T); x += 2) { const i = (y * w + x) * 4, l = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8; one[l]++; all[l]++; n++; }
    const at = (q: number) => { let a = 0; for (let l = 0; l < 256; l++) { a += one[l]; if (a > n * q) return l; } return 255; };
    const lo = at(0.02), hi = at(0.98);
    if (hi - lo > 40) tiles.push([lo, at(0.5), hi]);
  }
  /* where black and white part for the whole picture */
  let sum = 0, tot = 0, sb = 0, wb = 0, best = -1, cut = 128;
  for (let l = 0; l < 256; l++) { sum += l * all[l]; tot += all[l]; }
  for (let l = 0; l < 256; l++) { wb += all[l]; sb += l * all[l]; const wf = tot - wb; if (!wb || !wf) continue; const v = wb * wf * (sb / wb - (sum - sb) / wf) ** 2; if (v > best) { best = v; cut = l; } }
  const dark = tiles.filter(t => t[1] <= cut).length, lost = tiles.filter(t => t[2] <= cut || t[0] > cut).length;
  return lost > 0 || (dark > 0 && dark < tiles.length);
}

/** A second reading put into the first: the words the first did not have, on their own lines, in their place on the page.
 *  `better` says that a word is worth more than the ones it lies on. */
export function joinReads(a: Word[], b: Word[], better: (x: Word, on: Word[]) => boolean = () => false): Word[] {
  let out = [...a];
  const inside = (w: Word, x: Word) => Math.max(0, Math.min(w.x + w.w, x.x + x.w) - Math.max(w.x, x.x)) * Math.max(0, Math.min(w.y + w.h, x.y + x.h) - Math.max(w.y, x.y)) / Math.max(1, Math.min(w.w * w.h, x.w * x.h));
  const fresh: Word[] = [];
  for (const x of b) {
    const on = out.filter(w => inside(w, x) > 0.3);
    if (!on.length) fresh.push(x);
    else if (better(x, on)) { const first = out.indexOf(on[0]); out[first] = { ...x, line: on[0].line }; out = out.filter(w => w === out[first] || !on.includes(w)); }
  }
  if (!fresh.length) return out;
  /* whole lines, from top to bottom */
  const most = out.reduce((m, w) => Math.max(m, w.line), -1) + 1, top = new Map<number, number>();
  const all = [...out, ...fresh.map(w => ({ ...w, line: w.line + most }))];
  for (const w of fresh) top.set(w.line + most, Math.min(top.get(w.line + most) ?? Infinity, w.y));
  const order = [...new Set(out.map(w => w.line))], head = (n: number) => Math.min(...all.filter(w => w.line === n).map(w => w.y));
  for (const [n, y] of top) { const at = order.findIndex(l => head(l) > y); if (at < 0) order.push(n); else order.splice(at, 0, n); }
  const place = new Map(order.map((n, i) => [n, i]));
  return all.map(w => ({ ...w, line: place.get(w.line)! })).sort((p, q) => p.line - q.line);
}

interface Box { x: number; y: number; w: number; h: number }
/** Places that look like a line of text and that no word lies on (or only one the reader was unsure of): letters change
 *  from light to dark many times across, and end above and below. Pixels are the picture as it is read. */
export function unread(px: Uint8ClampedArray, w: number, h: number, words: Box[]): Box[] {
  const C = 8, cw = Math.floor(w / C), ch = Math.floor(h / C), busy = new Uint8Array(cw * ch);
  const at = (x: number, y: number) => { const i = (y * w + x) * 4; return (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8; };
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let n = 0;
    /* only from left to right: the edge of a window's part running across is no text */
    for (let y = cy * C; y < cy * C + C; y += 2) { let a = at(cx * C, y); for (let x = cx * C + 2; x < Math.min(w, cx * C + C + 2); x += 2) { const b = at(x, y); if (Math.abs(b - a) > 14) n++; a = b; } }
    if (n >= 3) busy[cy * cw + cx] = 1;
  }
  for (const b of words) for (let cy = Math.max(0, Math.floor((b.y - 2) / C)); cy < Math.min(ch, (b.y + b.h + 2) / C); cy++) for (let cx = Math.max(0, Math.floor((b.x - 6) / C)); cx < Math.min(cw, (b.x + b.w + 6) / C); cx++) busy[cy * cw + cx] = 0;
  /* what hangs together, a letter's gap apart */
  const out: Box[] = [], todo: number[] = [];
  for (let i = 0; i < busy.length; i++) {
    if (!busy[i]) continue;
    let x0 = cw, x1 = 0, y0 = ch, y1 = 0, n = 0;
    busy[i] = 0; todo.push(i);
    while (todo.length) {
      const j = todo.pop()!, x = j % cw, y = (j - x) / cw;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -3; dx <= 3; dx++) { const k = (y + dy) * cw + x + dx; if (x + dx >= 0 && x + dx < cw && y + dy >= 0 && y + dy < ch && busy[k]) { busy[k] = 0; todo.push(k); } }
    }
    const b = { x: x0 * C, y: y0 * C, w: (x1 - x0 + 1) * C, h: (y1 - y0 + 1) * C };
    if (b.h >= 16 && b.h <= 96 && b.w >= b.h * 2 && n > (b.w / C) * (b.h / C) * 0.3) out.push(b);
  }
  return out;
}

/** One such place, black on white at the size the reader likes: each row against its own background, so the edge of a
 *  light running through the letters does not matter. */
function spotOf(from: HTMLCanvasElement, b: Box): { c: HTMLCanvasElement; k: number; x: number; y: number } {
  const x = Math.max(0, b.x - 12), y = Math.max(0, b.y - 10), w = Math.min(from.width - x, b.w + 24), h = Math.min(from.height - y, b.h + 20), k = Math.max(1, Math.min(3, 64 / b.h));
  const one = document.createElement('canvas'); one.width = w; one.height = h;
  const g = one.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(from, x, y, w, h, 0, 0, w, h);
  const im = g.getImageData(0, 0, w, h), d = im.data, row = new Uint8Array(w);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) { const p = (j * w + i) * 4; row[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8; }
    const back = row.slice().sort()[w >> 1];
    let far = 24;
    for (let i = 0; i < w; i++) far = Math.max(far, Math.abs(row[i] - back));
    for (let i = 0; i < w; i++) { const p = (j * w + i) * 4; d[p] = d[p + 1] = d[p + 2] = 255 - (Math.abs(row[i] - back) / far) * 255; }
  }
  g.putImageData(im, 0, 0);
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const cg = c.getContext('2d')!; cg.imageSmoothingQuality = 'high'; cg.drawImage(one, 0, 0, c.width, c.height);
  one.width = one.height = 0;
  return { c, k, x, y };
}

/** The words in a picture with their boxes (picture pixels). `sure` reads every picture twice, for what must not be missed:
 *  private details. */
export async function readWords(from: Src, lang = 'eng', minConf = 35, sure = false): Promise<Word[]> {
  const src = from instanceof Blob ? await createImageBitmap(from) : from;
  const w = src.width, h = src.height, scale = readScale(w, h);
  const input = document.createElement('canvas');
  input.width = Math.round(w * scale); input.height = Math.round(h * scale);
  const g = input.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src as CanvasImageSource, 0, 0, input.width, input.height);
  if (from instanceof Blob) (src as ImageBitmap).close();
  const read = async (how: string, pic = input, k = 1, dx = 0, dy = 0): Promise<Word[]> => {
    const reader = await take(lang);
    try {
    /* 0: light and dark judged over the whole picture, 1: place by place */
    const r = await (await reader.worker).recognize(pic, { thresholding_method: how } as never, { blocks: true } as never);
    type W = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
    const blocks = (r.data as unknown as { blocks?: { paragraphs: { lines: { words: W[] }[] }[] }[] }).blocks ?? [];
    const out: Word[] = [];
    let line = 0;
    for (const b of blocks) for (const p of b.paragraphs) for (const l of p.lines) {
      for (const w of l.words) {
        if (w.text.trim() && w.confidence >= minConf) {
          out.push({ s: w.text, x: (w.bbox.x0 / k + dx) / scale, y: (w.bbox.y0 / k + dy) / scale, w: (w.bbox.x1 - w.bbox.x0) / k / scale, h: (w.bbox.y1 - w.bbox.y0) / k / scale, c: w.confidence, line });
        }
      }
      line++;
    }
    return out;
    } finally { give(reader); }
  };
  try {
    if (!sure && !uneven(g.getImageData(0, 0, input.width, input.height).data, input.width, input.height)) return await read('0');
    const [a, b] = await Promise.all([read('0'), read('1')]);
    if (!sure) return joinReads(a, b.filter(x => x.c >= 60));
    const { classify } = await import('./private');
    const better = (x: Word, on: Word[]) => (!!classify(x.s) && !on.some(o => classify(o.s))) || (x.c >= 60 && on.every(o => o.c < 35));
    let all = joinReads(a, b, better);
    /* and a closer look where something like text was not read */
    const sureOf = all.filter(x => x.c >= 45 && x.s.length > 1).map(x => ({ x: x.x * scale, y: x.y * scale, w: x.w * scale, h: x.h * scale }));
    const spots = unread(g.getImageData(0, 0, input.width, input.height).data, input.width, input.height, sureOf).slice(0, 24);
    await twoByTwo(spots, async spot => {
      const o = spotOf(input, spot);
      try {
        const got = await read('0', o.c, o.k, o.x, o.y), sure = got.filter(x => x.c >= 60);
        if (sure.length) all = joinReads(all, sure, better);
        if (sure.length === got.length && got.length) return;
        /* still not read: kept as one word that says so, in place of the scraps there */
        const said = got.map(x => x.s).join(' ').replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}@]+$/gu, ''), b = { x: spot.x / scale, y: spot.y / scale, w: spot.w / scale, h: spot.h / scale };
        if (sure.length) return;
        const on = all.filter(x => x.c < 45 && x.y + x.h / 2 > b.y && x.y + x.h / 2 < b.y + b.h && x.x + x.w / 2 > b.x - 4 && x.x + x.w / 2 < b.x + b.w + 4);
        const line = on[0]?.line ?? all.find(x => x.y < b.y + b.h && x.y + x.h > b.y && x.c >= 45)?.line, word = { ...b, s: said || on.map(x => x.s).join(' ') || '?', c: Math.min(29, Math.round(got[0]?.c ?? 0)), line: line ?? 0, unsure: true };
        all = all.filter(x => !on.includes(x));
        if (line === undefined) all = joinReads(all, [word]);
        else { const at = all.findIndex(x => x.line > line || (x.line === line && x.x > b.x)); all.splice(at < 0 ? all.length : at, 0, word); }
      } finally { o.c.width = o.c.height = 0; }
    });
    return all;
  } finally {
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
