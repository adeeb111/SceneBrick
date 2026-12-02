// Reading text out of a picture, offline. Tesseract (from PDFBrick, same files) loads only when it is first used. One
// worker serves a run of pictures (Read all, Suggest titles, a recipe) and is shut down 15 seconds after the last one,
// so it costs nothing while idle.
export interface Word { s: string; x: number; y: number; w: number; h: number; c: number; line: number }

type Src = HTMLCanvasElement | OffscreenCanvas | ImageBitmap | Blob;

/** The words in a picture with their boxes (picture pixels). Small pictures are read at 2× for better results. */
export async function readWords(src: Src, lang = 'eng', minConf = 35): Promise<Word[]> {
  let input: HTMLCanvasElement | Blob;
  let scale = 1;
  if (src instanceof Blob) input = src;
  else {
    const w = src.width, h = src.height;
    scale = Math.max(1, Math.min(2, 1600 / Math.max(w, h)));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
    input = c;
  }
  const worker = await take(lang);
  try {
    const r = await worker.recognize(input, {}, { blocks: true } as never);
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
    give(worker);
  }
}

type TWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let shared: { lang: string; worker: Promise<TWorker>; users: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
const spare = new Set<TWorker>();

async function make(lang: string): Promise<TWorker> {
  const base = new URL('./ocr/', location.href).href;
  const { createWorker } = await import('tesseract.js');
  return createWorker(lang.split('+'), 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true, workerBlobURL: false, cacheMethod: 'none' } as never);
}
/** The shared worker for this language (a second language at the same time gets one of its own). */
async function take(lang: string): Promise<TWorker> {
  if (shared && shared.lang !== lang && !shared.users) { const old = shared; shared = null; void old.worker.then(w => w.terminate(), () => undefined); }
  if (shared && shared.lang !== lang) { const w = await make(lang); spare.add(w); return w; }
  if (!shared) {
    const me = { lang, worker: make(lang), users: 0, timer: null as ReturnType<typeof setTimeout> | null };
    shared = me;
    /* a worker that failed to start is not kept: the next picture tries again */
    me.worker.catch(() => { if (shared === me) shared = null; });
  }
  const s = shared;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  s.users++;
  try { return await s.worker; } catch (e) { s.users--; throw e; }
}
function give(w: TWorker): void {
  if (spare.delete(w)) { void w.terminate(); return; }
  const s = shared;
  if (!s) return;
  s.users = Math.max(0, s.users - 1);
  if (!s.users) s.timer = setTimeout(() => { if (shared === s && !s.users) { shared = null; void s.worker.then(x => x.terminate(), () => undefined); } }, 15_000);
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
