// The reader's thread. It gets grey pictures and answers with words. Tesseract runs in here, from the files beside it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { joinReads, type Word } from '../../src/core/ocr';

const { home, langs } = workerData as { home: string; langs: string[] };
interface Api { Init(p: null, l: string, oem: number): number; SetVariable(k: string, v: string): void; SetImageFile(exif: number, angle: number): number; Recognize(m: null): number; GetJSONText(): string; End(): void }
interface Core { FS: { writeFile(n: string, b: Uint8Array): void }; TessBaseAPI: new () => Api }
type Box = { x0: number; y0: number; x1: number; y1: number };

const start = (async () => {
  const make = createRequire(import.meta.url)(join(home, 'tesseract', 'core.js')) as (o: object) => Promise<Core>;
  const core = await make({ wasmBinary: readFileSync(join(home, 'tesseract', 'core.wasm')), TesseractProgress: () => {}, print: () => {}, printErr: () => {} });
  for (const l of langs) core.FS.writeFile(`${l}.traineddata`, gunzipSync(readFileSync(join(home, 'lang', `${l}.traineddata.gz`))));
  const api = new core.TessBaseAPI();
  if (api.Init(null, langs.join('+'), 1) !== 0) throw new Error('the language did not open');
  api.SetVariable('user_defined_dpi', '192');
  return { core, api };
})();

/** Without the lines, frames and edges of buttons: a word inside a frame is taken for a part of a picture, and passed over. */
function unframed(o: Buffer, W: number, H: number, k: number): Buffer {
  const seen = new Uint8Array(W * H), at = new Int32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (seen[s] || o[s] > 150) continue;
    let n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    at[n++] = s; seen[s] = 1;
    for (let i = 0; i < n; i++) {
      const p = at[i], x = p % W, y = (p - x) / W;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx++) { const q = yy * W + xx; if (!seen[q] && o[q] <= 150) { seen[q] = 1; at[n++] = q; } }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, long = Math.max(w, h), thin = Math.min(w, h);
    if (!(long > 110 * k && n < w * h * 0.2) && !(long > 40 * k && thin * 10 < long)) continue;
    for (let i = 0; i < n; i++) { const p = at[i], x = p % W, y = (p - x) / W; for (let yy = Math.max(0, y - 2); yy <= Math.min(H - 1, y + 2); yy++) for (let xx = Math.max(0, x - 2); xx <= Math.min(W - 1, x + 2); xx++) { const q = yy * W + xx; if (o[q] > 150 || q === p) o[q] = 255; } }
  }
  return o;
}

/** Every spot against the ground it stands on, dark on white: light letters on a dark screen and dark ones on a bright
 *  button come out alike. The ground is the commonest grey around. */
export function level(g: Uint8Array, W: number, H: number, k: number): Buffer {
  const B = Math.max(8, Math.round(Math.max(W, H) / 80)), bw = Math.ceil(W / B), bh = Math.ceil(H / B), hist = new Uint32Array(bw * bh * 32), back = new Uint8Array(bw * bh);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) hist[(Math.floor(y / B) * bw + Math.floor(x / B)) * 32 + (g[y * W + x] >> 3)]++;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const h = new Uint32Array(33);
    for (let y = Math.max(0, by - 2); y <= Math.min(bh - 1, by + 2); y++) for (let x = Math.max(0, bx - 2); x <= Math.min(bw - 1, bx + 2); x++) { const k = x === bx && y === by ? 3 : 1, at = (y * bw + x) * 32; for (let l = 0; l < 32; l++) h[l] += hist[at + l] * k; }
    let m = 0;
    for (let l = 1; l < 32; l++) if (h[l] + h[l + 1] > h[m] + h[m + 1]) m = l;
    back[by * bw + bx] = m * 8 + 7;
  }
  const o = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = 255 - Math.min(255, Math.max(0, Math.abs(g[y * W + x] - back[Math.floor(y / B) * bw + Math.floor(x / B)]) - 10) * 2);
  return unframed(o, W, H, k);
}

export interface Sheet { grey: Uint8Array; W: number; H: number; /** how much larger than the picture */ k: number }
/* 3: a page of text. 12: words that stand alone, in buttons and boxes */
type How = '3' | '12';
parentPort!.on('message', async ({ sheets }: { sheets: Sheet[] }) => {
  try {
    const { core, api } = await start;
    const read = ({ grey, W, H, k }: Sheet, how: How, flat: boolean): Word[] => {
      core.FS.writeFile('/input', Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), flat ? level(grey, W, H, k) : grey]));
      api.SetVariable('tessedit_pageseg_mode', how);
      if (api.SetImageFile(1, 0) === 1) throw new Error('the picture did not open');
      api.Recognize(null);
      const blocks = (JSON.parse(api.GetJSONText()) as { blocks?: { paragraphs: { lines: { words: { text: string; confidence: number; bbox: Box }[] }[] }[] }[] }).blocks ?? [], out: Word[] = [];
      let line = 0;
      for (const b of blocks) for (const p of b.paragraphs) for (const l of p.lines) { for (const w of l.words) if (w.confidence >= 35 && /[\p{L}\p{N}]/u.test(w.text) && (w.bbox.y1 - w.bbox.y0) / k >= 5) out.push({ s: w.text, x: w.bbox.x0 / k, y: w.bbox.y0 / k, w: (w.bbox.x1 - w.bbox.x0) / k, h: (w.bbox.y1 - w.bbox.y0) / k, c: w.confidence, line }); line++; }
      return out;
    };
    /* read three ways, for no one way sees everything: as it is, evened out for what stands alone, and larger for small
       letters. A surer word takes the place of the ones it lies on */
    const small = sheets[0], large = sheets[1], tiny = sheets[2], surer = (x: Word, on: Word[]) => x.c > Math.max(...on.map(o => o.c)) + 3 && (on.length === 1 ? x.s.length >= on[0].s.length : true);
    let all = read(small, '3', false);
    all = joinReads(all, read(small, '12', true).filter(w => w.c >= 60), surer);
    all = joinReads(all, read(large, '3', true).filter(w => w.c >= 60), surer);
    /* only what is really large: the rest is mush at this size */
    all = joinReads(all, read(tiny, '12', true).filter(w => w.c >= 75 && w.h > 40), surer);
    parentPort!.postMessage({ words: all });
  } catch (e) { parentPort!.postMessage({ error: (e as Error).message ?? String(e) }); }
});
