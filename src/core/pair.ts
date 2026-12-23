// Pictures ready to be compared, read and covered: shared by the screens and by what AI apps ask (src/agent), so both
// see the same changes and hide the same things.
import { readWords, type Word } from './ocr';
import { compare, type Box, type Pixels } from './compare';

const open = (png: Uint8Array) => createImageBitmap(new Blob([png as BlobPart]));

async function pixels(png: Uint8Array, as?: { w: number; h: number }): Promise<Pixels> {
  const bmp = await open(png);
  const w = as?.w ?? bmp.width, h = as?.h ?? bmp.height;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h); bmp.close();
  return { data: g.getImageData(0, 0, w, h).data, w, h };
}

/** Two pictures laid ready. The same shape at another size (another display scale) is brought to the first one's size:
 *  `kx`, `ky` lead from the second picture's own pixels to those. `shape` false: they can't lie on each other. */
export async function pairUp(a: Uint8Array, b: Uint8Array) {
  const pa = await pixels(a), own = await pixels(b);
  const shape = Math.abs(pa.w / pa.h - own.w / own.h) < 0.01, scaled = shape && pa.w !== own.w;
  const pb = scaled ? await pixels(b, pa) : own;
  const kx = pb.w / own.w, ky = pb.h / own.h;
  return {
    pa, pb, shape, scaled, kx, ky,
    /** the second picture's words, where they stand once it is brought to size */
    words: (ws: Word[]): Word[] => (scaled ? ws.map(w => ({ ...w, x: w.x * kx, y: w.y * ky, w: w.w * kx, h: w.h * ky })) : ws),
    /** a box of the second picture back in its own pixels */
    own: (x?: Box | null): Box | null => (x ? { x: x.x / kx, y: x.y / ky, w: x.w / kx, h: x.h / ky } : null),
  };
}

/** A picture's words, read once while the page is open. Known by the bytes themselves: the fingerprint in the list can be an
 *  older one, when another program changed the file, and what is private is looked for in these words. */
const read = new Map<string, Word[]>();
export const shaOf = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');
export async function wordsOf(png: Uint8Array, lang: string, sure = false): Promise<Word[]> {
  const k = `${await shaOf(png)} ${lang}${sure ? ' twice' : ''}`, had = read.get(k);
  if (had) return had;
  const bmp = await open(png);
  try {
    const w = await readWords(bmp, lang, 0, sure);
    read.set(k, w); if (read.size > 40) read.delete(read.keys().next().value!);
    return w;
  } finally { bmp.close(); }
}

/** Two pictures compared as Compare does it. */
export async function both(ba: Uint8Array, bb: Uint8Array, lang: string) {
  const [pair, wa, w2] = await Promise.all([pairUp(ba, bb), wordsOf(ba, lang, true), wordsOf(bb, lang, true)]);
  const res = compare(pair.pa, pair.pb, wa, pair.words(w2), [], undefined, pair.shape, pair.scaled);
  return { wa, w2, res, finds: res.finds.map(f => ({ ...f, b: pair.own(f.b), lb: pair.own(f.lb) })) };
}

/** A flattened copy: hidden areas are solid pixels, `marks` are outlined, nothing else of the file is kept. `part` cuts
 *  an area out of it, `side` is the longest side it may have. */
export async function flatten(png: Uint8Array, hides: Box[], marks: Box[] = [], part?: Box, side = Infinity): Promise<{ png: Uint8Array; w: number; h: number }> {
  const bmp = await open(png);
  const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0); bmp.close();
  g.lineWidth = Math.max(2, Math.round(c.width / 500)); g.strokeStyle = '#e5484d';
  const p = g.lineWidth + 3;
  for (const m of marks) g.strokeRect(m.x - p, m.y - p, m.w + 2 * p, m.h + 2 * p);
  /* whole pixels, outwards: no half-covered edge is left to read. Last, so nothing is drawn over them */
  g.fillStyle = '#1d1f29';
  for (const h of hides) { const x = Math.floor(h.x), y = Math.floor(h.y); g.fillRect(x, y, Math.ceil(h.x + h.w) - x, Math.ceil(h.y + h.h) - y); }
  const x = part ? Math.max(0, Math.floor(part.x)) : 0, y = part ? Math.max(0, Math.floor(part.y)) : 0;
  const w = Math.min(c.width - x, part ? Math.ceil(part.w) : c.width), h = Math.min(c.height - y, part ? Math.ceil(part.h) : c.height);
  if (w < 1 || h < 1) throw new Error('That area is outside the picture.');
  const k = Math.min(1, side / Math.max(w, h));
  let out = c;
  if (part || k < 1) {
    out = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const o = out.getContext('2d')!; o.imageSmoothingQuality = 'high'; o.drawImage(c, x, y, w, h, 0, 0, out.width, out.height);
  }
  return { png: new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer()), w: out.width, h: out.height };
}
