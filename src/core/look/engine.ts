// The photo edit engine: a list of edits applied in order over a picture, never changing it. Tune, Curves, the Brush
// (Tune inside a painted mask), Details (sharpen, clarity), Vignette, Grain and LUT (a colour table from a .cube file)
// work on the pixels; Frame (padding, rounded corners, shadow) wraps the result. Auto
// looks at the picture once: a photo gets light and colour, a screenshot gets a frame. Works on ImageData, so it runs
// the same in Edit (live, at screen size), on Save (full size) and in Automate (OffscreenCanvas).

export interface Tune { exposure: number; contrast: number; highlights: number; shadows: number; warmth: number; tint: number; saturation: number; vibrance: number }
export type Curve = [number, number][];
export interface Curves { rgb: Curve; r: Curve; g: Curve; b: Curve }
export interface FrameOpts { bg: string; pad: number; radius: number; shadow: boolean; window: boolean }
/** A colour table read from a .cube file: `size`³ entries of r, g, b bytes (red changes fastest), as base64. */
export interface Lut { name: string; size: number; data: string }

interface Base { id: string; on: boolean; /** set when the edit came from a Look */ look?: string }
export type Adj =
  | Base & { kind: 'auto'; amount: number; screenshot: boolean; tune: Tune; frame: FrameOpts | null }
  | Base & { kind: 'tune'; tune: Tune }
  | Base & { kind: 'curves'; curves: Curves }
  | Base & { kind: 'brush'; tune: Tune; name: string }
  | Base & { kind: 'frame'; frame: FrameOpts }
  | Base & { kind: 'details'; sharpen: number; clarity: number }
  | Base & { kind: 'vignette'; amount: number; size: number; soft: number }
  | Base & { kind: 'grain'; amount: number; size: number }
  | Base & { kind: 'lut'; lut: Lut; amount: number };

export const TUNE_KEYS: [keyof Tune, string][] = [
  ['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'],
  ['warmth', 'Warmth'], ['tint', 'Tint'], ['saturation', 'Saturation'], ['vibrance', 'Vibrance'],
];
export const zeroTune = (): Tune => ({ exposure: 0, contrast: 0, highlights: 0, shadows: 0, warmth: 0, tint: 0, saturation: 0, vibrance: 0 });
export const flatCurve = (): Curve => [[0, 0], [255, 255]];
export const flatCurves = (): Curves => ({ rgb: flatCurve(), r: flatCurve(), g: flatCurve(), b: flatCurve() });
export const FRAME_DEFAULT: FrameOpts = { bg: '#dde3ec', pad: 6, radius: 12, shadow: true, window: false };
let n = 0;
export const adjId = () => `A${Date.now().toString(36)}${(n++).toString(36)}`;

const clamp = (v: number, lo = 0, hi = 255) => (v < lo ? lo : v > hi ? hi : v);
const isZero = (t: Tune) => TUNE_KEYS.every(([k]) => !t[k]);
const scaled = (t: Tune, k: number): Tune => Object.fromEntries(TUNE_KEYS.map(([key]) => [key, t[key] * k])) as unknown as Tune;

/** The tone of one channel (0..1 in, 0..1 out): exposure, contrast, then highlights and shadows. */
function tone(v: number, t: Tune): number {
  v *= Math.pow(2, (t.exposure / 100) * 1.5);
  v = (v - 0.5) * (1 + (t.contrast / 100) * 0.8) + 0.5;
  if (v > 0.5) v += (t.highlights / 100) * 0.35 * ((v - 0.5) / 0.5) ** 2;
  else v += (t.shadows / 100) * 0.35 * ((0.5 - v) / 0.5) ** 2;
  return v;
}

/** Per-channel tables for a Tune: tone with warmth and tint folded in. */
function tuneLuts(t: Tune): [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray] {
  const wr = 1 + (t.warmth / 100) * 0.12, wb = 1 - (t.warmth / 100) * 0.12, wg = 1 - (t.tint / 100) * 0.1;
  const r = new Uint8ClampedArray(256), g = new Uint8ClampedArray(256), b = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const v = tone(i / 255, t) * 255;
    r[i] = clamp(v * wr); g[i] = clamp(v * wg); b[i] = clamp(v * wb);
  }
  return [r, g, b];
}

/** A Tune over the pixels; with a mask (0..255 per pixel) only where it is painted, in proportion. */
export function applyTune(d: Uint8ClampedArray, t: Tune, mask?: Uint8ClampedArray | null): void {
  if (isZero(t)) return;
  const [lr, lg, lb] = tuneLuts(t);
  const sat = t.saturation / 100, vib = t.vibrance / 100, colour = sat !== 0 || vib !== 0;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const m = mask ? mask[p] / 255 : 1;
    if (m === 0) continue;
    let r = lr[d[i]], g = lg[d[i + 1]], b = lb[d[i + 2]];
    if (colour) {
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), s = mx ? (mx - mn) / mx : 0;
      /* vibrance lifts dull colours more than strong ones, so skin and skies do not go loud */
      const k = 1 + sat + vib * (1 - s);
      r = L + (r - L) * k; g = L + (g - L) * k; b = L + (b - L) * k;
    }
    if (m === 1) { d[i] = r; d[i + 1] = g; d[i + 2] = b; }
    else { d[i] += (r - d[i]) * m; d[i + 1] += (g - d[i + 1]) * m; d[i + 2] += (b - d[i + 2]) * m; }
  }
}

/** A smooth curve through the points that never bends back (monotone cubic), as a 256-entry table. */
export function curveLut(pts: Curve): Uint8ClampedArray {
  const p = [...pts].sort((a, b) => a[0] - b[0]).filter((q, i, a) => i === 0 || q[0] !== a[i - 1][0]);
  const out = new Uint8ClampedArray(256);
  if (p.length < 2) { for (let i = 0; i < 256; i++) out[i] = i; return out; }
  const nn = p.length, dx: number[] = [], m: number[] = [];
  for (let i = 0; i < nn - 1; i++) { dx.push(p[i + 1][0] - p[i][0]); m.push((p[i + 1][1] - p[i][1]) / dx[i]); }
  const t: number[] = [m[0]];
  for (let i = 1; i < nn - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[nn - 2]);
  for (let i = 0; i < nn - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); t[i] = s * a * m[i]; t[i + 1] = s * b * m[i]; }
  }
  for (let x = 0; x < 256; x++) {
    if (x <= p[0][0]) { out[x] = p[0][1]; continue; }
    if (x >= p[nn - 1][0]) { out[x] = p[nn - 1][1]; continue; }
    let i = 0;
    while (x > p[i + 1][0]) i++;
    const h = dx[i], s = (x - p[i][0]) / h, s2 = s * s, s3 = s2 * s;
    out[x] = clamp((2 * s3 - 3 * s2 + 1) * p[i][1] + (s3 - 2 * s2 + s) * h * t[i] + (-2 * s3 + 3 * s2) * p[i + 1][1] + (s3 - s2) * h * t[i + 1]);
  }
  return out;
}

export function applyCurves(d: Uint8ClampedArray, c: Curves): void {
  const all = curveLut(c.rgb), r = curveLut(c.r), g = curveLut(c.g), b = curveLut(c.b);
  for (let i = 0; i < d.length; i += 4) { d[i] = r[all[d[i]]]; d[i + 1] = g[all[d[i + 1]]]; d[i + 2] = b[all[d[i + 2]]]; }
}

/* ---------- Details: sharpen and clarity ---------- */
/* Both push each pixel away from a blurred copy of the picture's light. The blur's size goes with the picture's size,
   so the small preview and the full-size save look alike. Colour is left as it is: only the light moves. */

/** A box blur of one channel, twice over (close to a soft Gaussian), in place. */
function blur(v: Float32Array, w: number, h: number, r: number): void {
  if (r < 1) return;
  const tmp = new Float32Array(Math.max(w, h)), k = 1 / (2 * r + 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let acc = v[o] * (r + 1);
      for (let x = 1; x <= r; x++) acc += v[o + Math.min(w - 1, x)];
      for (let x = 0; x < w; x++) {
        tmp[x] = acc * k;
        acc += v[o + Math.min(w - 1, x + r + 1)] - v[o + Math.max(0, x - r)];
      }
      v.set(tmp.subarray(0, w), o);
    }
    for (let x = 0; x < w; x++) {
      let acc = v[x] * (r + 1);
      for (let y = 1; y <= r; y++) acc += v[Math.min(h - 1, y) * w + x];
      for (let y = 0; y < h; y++) {
        tmp[y] = acc * k;
        acc += v[Math.min(h - 1, y + r + 1) * w + x] - v[Math.max(0, y - r) * w + x];
      }
      for (let y = 0; y < h; y++) v[y * w + x] = tmp[y];
    }
  }
}

/* the light and blur buffers, kept for the next redraw at the same size instead of made each time */
let bufs: { n: number; L: Float32Array; B: Float32Array } | null = null;
const buffers = (n: number) => {
  if (bufs?.n !== n) bufs = { n, L: new Float32Array(n), B: new Float32Array(n) };
  return bufs;
};

/** Sharpen (0..100): fine edges, about a pixel wide on a full-HD picture. Clarity (−100..100): local contrast in the
 *  middle tones, so text and texture stand out without the brightest and darkest parts clipping. `scale` is pixels
 *  per picture pixel: a preview smaller than the picture sharpens as gently as the full size will. */
export function applyDetails(img: ImageData, sharpen: number, clarity: number, scale = 1): void {
  const { data: d, width: w, height: h } = img, full = Math.max(w, h) / scale;
  if (sharpen <= 0 && !clarity) return;
  const { L, B } = buffers(w * h);
  const light = () => { for (let i = 0, p = 0; i < d.length; i += 4, p++) L[p] = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; };
  light();
  if (sharpen > 0) {
    /* the radius in preview pixels; under one pixel, a one-pixel blur used more lightly comes close */
    const want = Math.max(1, full / 1800) * scale;
    B.set(L); blur(B, w, h, Math.max(1, Math.round(want)));
    const k = (sharpen / 100) * 1.6 * Math.min(1, want);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const add = (L[p] - B[p]) * k;
      d[i] += add; d[i + 1] += add; d[i + 2] += add;
    }
    if (clarity) light();
  }
  if (clarity) {
    B.set(L); blur(B, w, h, Math.max(2, Math.round(Math.max(w, h) / 80)));
    const k = (clarity / 100) * 0.7;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const m = L[p] / 127.5 - 1, add = (L[p] - B[p]) * k * (1 - m * m);
      d[i] += add; d[i + 1] += add; d[i + 2] += add;
    }
  }
}

/* ---------- Vignette and Grain ---------- */

/** Amount −100..100 (below 0 darkens the edges, above lightens them); size: how much of the middle stays clear;
 *  soft: how gently it fades. Measured from the picture's own shape, so any size looks the same. */
export function applyVignette(img: ImageData, amount: number, size: number, soft: number): void {
  if (!amount) return;
  const { data: d, width: w, height: h } = img;
  const inner = 0.2 + 0.6 * (size / 100), outer = inner + 0.1 + 0.9 * (soft / 100), k = Math.abs(amount) / 100;
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    const dy = (y + 0.5 - cy) / cy;
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - cx) / cx, r = Math.sqrt((dx * dx + dy * dy) / 2);
      if (r <= inner) continue;
      let t = Math.min(1, (r - inner) / (outer - inner));
      t = t * t * (3 - 2 * t) * k;
      const i = (y * w + x) * 4;
      if (amount < 0) { const m = 1 - t * 0.85; d[i] *= m; d[i + 1] *= m; d[i + 2] *= m; }
      else { d[i] += (255 - d[i]) * t * 0.85; d[i + 1] += (255 - d[i + 1]) * t * 0.85; d[i + 2] += (255 - d[i + 2]) * t * 0.85; }
    }
  }
}

/** A fixed noise for a spot (the same each time, so the preview and the save match and it never "crawls"). */
const noise = (x: number, y: number): number => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) & 0xffff) / 32767.5 - 1;
};

/** Film grain: amount 0..100, size 0..100 (fine to coarse). `scale` is pixels per picture pixel, so a grain is the
 *  same size on the picture in a small preview and at full size. Strongest in the middle tones, as on film. */
export function applyGrain(img: ImageData, amount: number, size: number, scale = 1): void {
  if (amount <= 0) return;
  const { data: d, width: w, height: h } = img;
  /* a grain smaller than a preview pixel is averaged out on screen, so it is shown that much fainter */
  const cell = (1 + size / 25) * scale, k = (amount / 100) * 46 * Math.min(1, cell);
  for (let y = 0; y < h; y++) {
    const gy = Math.floor(y / cell);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, L = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 127.5 - 1;
      const add = noise(Math.floor(x / cell), gy) * k * (1 - L * L * 0.7);
      d[i] += add; d[i + 1] += add; d[i + 2] += add;
    }
  }
}

/* ---------- LUT: a colour table from a .cube file ---------- */

const MAX_LUT = 33;

/** Reads a 3D .cube file. The table is kept at most 33 a side (enough for any smooth colour grade, and small enough to
 *  keep with the edits), read over the file's input range (DOMAIN_MIN/MAX or LUT_3D_INPUT_RANGE). Throws with a short
 *  reason when the file is not one. */
export function parseCube(text: string, name: string): Lut {
  let size = 0, lo = [0, 0, 0], hi = [1, 1, 1], vals: Float32Array | null = null, at = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/), key = parts[0].toUpperCase();
    if (/^[A-Z][A-Z0-9_]*$/.test(key)) {
      if (key === 'LUT_3D_SIZE') {
        size = Number(parts[1]);
        if (!Number.isInteger(size) || size < 2 || size > 256) throw new Error('This is not a colour table (.cube).');
        vals = new Float32Array(size ** 3 * 3);
      } else if (key.startsWith('LUT_1D')) throw new Error('Only 3D colour tables are supported.');
      else if (key === 'DOMAIN_MIN') lo = parts.slice(1, 4).map(Number);
      else if (key === 'DOMAIN_MAX') hi = parts.slice(1, 4).map(Number);
      else if (key === 'LUT_3D_INPUT_RANGE') { lo = [0, 1, 2].map(() => Number(parts[1])); hi = [0, 1, 2].map(() => Number(parts[2])); }
      continue;
    }
    if (!vals) throw new Error('This is not a colour table (.cube).');
    if (at + 3 > vals.length) throw new Error('The colour table has too many values.');
    for (let c = 0; c < 3; c++) vals[at++] = Number(parts[c]);
  }
  if (!vals) throw new Error('This is not a colour table (.cube).');
  if (at !== vals.length || vals.some(v => !Number.isFinite(v))) throw new Error('The colour table is incomplete.');
  if ([0, 1, 2].some(c => !Number.isFinite(lo[c]) || !Number.isFinite(hi[c]) || !(hi[c] > lo[c]))) throw new Error('The colour table has a bad range.');
  const src = vals, n = Math.min(size, MAX_LUT), out = new Uint8Array(n ** 3 * 3);
  const get = (r: number, g: number, b: number, c: number) => src[((b * size + g) * size + r) * 3 + c];
  /* where a 0..1 colour falls on the file's grid, given its input range */
  const pos = (v: number, c: number) => Math.min(1, Math.max(0, (v - lo[c]) / (hi[c] - lo[c]))) * (size - 1);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const fr = pos(r / (n - 1), 0), fg = pos(g / (n - 1), 1), fb = pos(b / (n - 1), 2);
    const r0 = Math.min(size - 2, Math.floor(fr)), g0 = Math.min(size - 2, Math.floor(fg)), b0 = Math.min(size - 2, Math.floor(fb));
    const tr = fr - r0, tg = fg - g0, tb = fb - b0;
    for (let c = 0; c < 3; c++) {
      const v00 = get(r0, g0, b0, c) * (1 - tr) + get(r0 + 1, g0, b0, c) * tr, v10 = get(r0, g0 + 1, b0, c) * (1 - tr) + get(r0 + 1, g0 + 1, b0, c) * tr;
      const v01 = get(r0, g0, b0 + 1, c) * (1 - tr) + get(r0 + 1, g0, b0 + 1, c) * tr, v11 = get(r0, g0 + 1, b0 + 1, c) * (1 - tr) + get(r0 + 1, g0 + 1, b0 + 1, c) * tr;
      const v = (v00 * (1 - tg) + v10 * tg) * (1 - tb) + (v01 * (1 - tg) + v11 * tg) * tb;
      out[((b * n + g) * n + r) * 3 + c] = clamp(Math.round(v * 255));
    }
  }
  return { name: name.replace(/\.cube$/i, '').slice(0, 40) || 'LUT', size: n, data: toB64(out) };
}

const toB64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s: string): Uint8Array => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

/* the table decoded once per LUT, not once per redraw */
const lutCache = new Map<string, Uint8Array>();
const lutBytes = (l: Lut): Uint8Array => {
  let t = lutCache.get(l.data);
  if (!t) {
    try { t = fromB64(l.data); } catch { t = new Uint8Array(0); }
    if (lutCache.size > 8) lutCache.clear();
    lutCache.set(l.data, t);
  }
  return t;
};

/** The table over the pixels, trilinear between its points; amount 0..100 blends it with the picture as it was. */
export function applyLut(d: Uint8ClampedArray, l: Lut, amount: number): void {
  if (amount <= 0) return;
  const t = lutBytes(l), n = l.size, k = amount / 100;
  if (t.length !== n ** 3 * 3) return;
  /* where each 0..255 value falls on the table's grid, worked out once */
  const i0 = new Uint16Array(256), fr = new Float32Array(256);
  for (let v = 0; v < 256; v++) { const f = (v / 255) * (n - 1); i0[v] = Math.min(n - 2, Math.floor(f)); fr[v] = f - i0[v]; }
  const s1 = 3, s2 = n * 3, s3 = n * n * 3;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const tr = fr[r], tg = fr[g], tb = fr[b], o = i0[b] * s3 + i0[g] * s2 + i0[r] * s1;
    for (let c = 0; c < 3; c++) {
      const p = o + c;
      const v00 = t[p] + (t[p + s1] - t[p]) * tr, v10 = t[p + s2] + (t[p + s2 + s1] - t[p + s2]) * tr;
      const v01 = t[p + s3] + (t[p + s3 + s1] - t[p + s3]) * tr, v11 = t[p + s3 + s2] + (t[p + s3 + s2 + s1] - t[p + s3 + s2]) * tr;
      const v = (v00 + (v10 - v00) * tg) + ((v01 + (v11 - v01) * tg) - (v00 + (v10 - v00) * tg)) * tb;
      d[i + c] = k === 1 ? v : d[i + c] + (v - d[i + c]) * k;
    }
  }
}

/** What Auto found, from a look at a sample of the pixels. */
export function analyse(d: Uint8ClampedArray, w: number, h: number, force?: 'photo' | 'shot'): { screenshot: boolean; tune: Tune; dark: boolean } {
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000)));
  const hist = new Uint32Array(256);
  const colours = new Map<number, number>();
  let n = 0, same = 0, sr = 0, sg = 0, sb = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      hist[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
      const key = (r << 16) | (g << 8) | b;
      colours.set(key, (colours.get(key) ?? 0) + 1);
      if (x + 1 < w && d[i + 4] === r && d[i + 5] === g && d[i + 6] === b) same++;
      sr += r; sg += g; sb += b; n++;
    }
  }
  /* a screenshot is mostly flat: many pixels match their neighbour, and a few colours cover most of it */
  const top = [...colours.values()].sort((a, b) => b - a).slice(0, 8).reduce((t, v) => t + v, 0);
  const screenshot = force ? force === 'shot' : same / n > 0.5 || top / n > 0.45;
  const pct = (q: number) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= q * n) return i / 255; } return 1; };
  const p1 = pct(0.01), p10 = pct(0.1), p50 = pct(0.5), p99 = pct(0.99);
  const tune = zeroTune();
  if (!screenshot) {
    tune.exposure = Math.round(clamp((Math.log2(0.48 / Math.max(0.02, p50)) / 1.5) * 100, -60, 60));
    tune.contrast = Math.round(clamp((0.85 - (p99 - p1)) * 120, -10, 40));
    if (p99 > 0.97) tune.highlights = -30;
    if (p10 < 0.1) tune.shadows = 25;
    const mean = (sr + sg + sb) / 3 / n || 1;
    /* grey-world balance, held back: a sunset should stay warm */
    tune.warmth = Math.round(clamp(((sb - sr) / n / mean) * 120, -30, 30));
    tune.tint = Math.round(clamp(((sg - (sr + sb) / 2) / n / mean) * 120, -20, 20));
    tune.vibrance = 20; tune.saturation = 4;
  }
  return { screenshot, tune, dark: p50 < 0.35 };
}

/** A new Auto edit for this picture. */
export function autoAdj(d: Uint8ClampedArray, w: number, h: number, force?: 'photo' | 'shot'): Extract<Adj, { kind: 'auto' }> {
  const a = analyse(d, w, h, force);
  return { id: adjId(), on: true, kind: 'auto', amount: 80, screenshot: a.screenshot, tune: a.tune, frame: a.screenshot ? { ...FRAME_DEFAULT } : null };
}

/** Runs the per-pixel edits in order. `maskOf` gives a Brush edit's mask at this size (alpha 0..255 per pixel);
 *  `scale` is pixels per picture pixel (below 1 in a preview). */
export function applyPixels(img: ImageData, list: Adj[], maskOf: (a: Adj) => Uint8ClampedArray | null = () => null, scale = 1): void {
  const d = img.data;
  for (const a of list) {
    if (!a.on) continue;
    if (a.kind === 'auto') applyTune(d, scaled(a.tune, a.amount / 100));
    if (a.kind === 'tune') applyTune(d, a.tune);
    if (a.kind === 'curves') applyCurves(d, a.curves);
    if (a.kind === 'brush') { const m = maskOf(a); if (m) applyTune(d, a.tune, m); }
    if (a.kind === 'details') applyDetails(img, a.sharpen, a.clarity, scale);
    if (a.kind === 'vignette') applyVignette(img, a.amount, a.size, a.soft);
    if (a.kind === 'grain') applyGrain(img, a.amount, a.size, scale);
    if (a.kind === 'lut') applyLut(d, a.lut, a.amount);
  }
}

/** A new edit of this kind, at its starting values. */
export function newAdj(kind: Exclude<Adj['kind'], 'auto' | 'brush' | 'lut'>): Adj {
  const id = adjId();
  if (kind === 'tune') return { id, on: true, kind, tune: zeroTune() };
  if (kind === 'curves') return { id, on: true, kind, curves: flatCurves() };
  if (kind === 'frame') return { id, on: true, kind, frame: { ...FRAME_DEFAULT } };
  if (kind === 'details') return { id, on: true, kind, sharpen: 40, clarity: 20 };
  if (kind === 'vignette') return { id, on: true, kind, amount: -40, size: 50, soft: 60 };
  return { id, on: true, kind: 'grain', amount: 25, size: 25 };
}

/** The frame that wraps the picture, if any (the last one turned on wins). */
export function frameOf(list: Adj[]): FrameOpts | null {
  let f: FrameOpts | null = null;
  for (const a of list) {
    if (!a.on) continue;
    if (a.kind === 'frame') f = a.frame;
    if (a.kind === 'auto' && a.frame && a.amount > 0) f = a.frame;
  }
  return f;
}

type Canvas2D = HTMLCanvasElement | OffscreenCanvas;
/** Size of the frame around a w × h picture: where the picture sits and the whole size. `scale` is pixels per
 *  picture pixel, so a preview and the full-size save look the same. */
export function frameBox(w: number, h: number, f: FrameOpts, scale = 1) {
  const full = Math.max(w, h) / scale;
  const pad = Math.round(full * (f.pad / 100) * scale), bar = f.window ? Math.round(Math.max(28, w / scale / 40) * scale) : 0;
  return { x: pad, y: pad + bar, w: w + pad * 2, h: h + bar + pad * 2, bar, pad };
}

/** Draws the picture inside its frame on `out`, sized by frameBox. */
export function drawFrame(out: Canvas2D, src: CanvasImageSource, w: number, h: number, f: FrameOpts, scale = 1): void {
  const b = frameBox(w, h, f, scale);
  const g = out.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = f.bg; g.fillRect(0, 0, b.w, b.h);
  const r = f.radius * scale, path = new Path2D();
  path.roundRect(b.pad, b.pad, w, h + b.bar, r);
  if (f.shadow) {
    /* only the shadow, outside the picture: where the picture is clear, the frame's colour shows */
    const round = new Path2D(); round.rect(0, 0, b.w, b.h); round.addPath(path);
    g.save(); g.clip(round, 'evenodd'); g.shadowColor = 'rgba(10,12,24,.28)'; g.shadowBlur = Math.max(12 * scale, b.pad * 0.5); g.shadowOffsetY = Math.max(4 * scale, b.pad * 0.12);
    g.fillStyle = '#fff'; g.fill(path); g.restore();
  }
  g.save(); g.clip(path);
  if (b.bar) {
    g.fillStyle = '#e9ebf0'; g.fillRect(b.pad, b.pad, w, b.bar);
    ['#ec6a5e', '#f4bf4f', '#61c554'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(b.pad + b.bar * (0.6 + i * 0.55), b.pad + b.bar / 2, b.bar * 0.17, 0, Math.PI * 2); g.fill(); });
  }
  g.drawImage(src, b.pad, b.pad + b.bar, w, h);
  g.restore();
}

/** The built-in Looks: each is a short edit list. A saved look is the same shape. */
export interface Look { id: string; name: string; list: Adj[] }
const T = (p: Partial<Tune>): Adj => ({ id: adjId(), on: true, kind: 'tune', tune: { ...zeroTune(), ...p } });
const C = (rgb: Curve): Adj => ({ id: adjId(), on: true, kind: 'curves', curves: { ...flatCurves(), rgb } });
export const LOOKS = (): Look[] => [
  { id: 'clean', name: 'Clean', list: [T({ contrast: 10, highlights: -15, shadows: 15, vibrance: 15 })] },
  { id: 'warm', name: 'Warm', list: [T({ warmth: 25, contrast: 5, saturation: 5 })] },
  { id: 'cool', name: 'Cool', list: [T({ warmth: -25, tint: 4, contrast: 5 })] },
  { id: 'matte', name: 'Matte', list: [C([[0, 30], [128, 128], [255, 235]]), T({ saturation: -15 })] },
  { id: 'mono', name: 'Mono', list: [T({ saturation: -100, contrast: 15 })] },
  { id: 'film', name: 'Film', list: [C([[0, 20], [64, 58], [192, 200], [255, 245]]), T({ warmth: 10, saturation: -10 })] },
  { id: 'punch', name: 'Punch', list: [T({ contrast: 25, vibrance: 30, saturation: 10 })] },
];

/** The built-in looks and the ones saved in Settings (made safe, as anyone can edit that file). */
export function allLooks(saved: unknown): Look[] {
  const own = (Array.isArray(saved) ? saved : []).flatMap(l => {
    if (!l || typeof l !== 'object') return [];
    const o = l as Record<string, unknown>;
    return [{ id: String(o.id ?? '').slice(0, 40), name: String(o.name ?? 'My look').slice(0, 30), list: sanitizeList(o.list) }];
  });
  return [...LOOKS(), ...own.filter(l => /^[\w-]{1,40}$/.test(l.id))];
}

/** Auto from a look, worked out again for a picture: what was found for this picture, with the look's own strength,
 *  on or off, and frame. */
export function lookAuto(a: Extract<Adj, { kind: 'auto' }>, fresh: Extract<Adj, { kind: 'auto' }>): Extract<Adj, { kind: 'auto' }> {
  return { ...fresh, id: a.id, on: a.on, amount: a.amount, ...(a.look ? { look: a.look } : {}), frame: fresh.screenshot ? (a.frame ?? fresh.frame) : null };
}

/** A look over a whole picture outside Edit (Batch): Auto is worked out again for this picture; a Brush, painted on
 *  one picture, is left out. */
export function renderLook(src: CanvasImageSource & { width: number; height: number }, list: Adj[]): OffscreenCanvas {
  const w = src.width, h = src.height;
  const use = list.filter(a => a.kind !== 'brush').map(a => {
    if (a.kind !== 'auto') return a;
    const k = Math.min(1, 1024 / Math.max(w, h)), sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
    const sm = new OffscreenCanvas(sw, sh), g = sm.getContext('2d')!;
    g.drawImage(src, 0, 0, sw, sh);
    return lookAuto(a, autoAdj(g.getImageData(0, 0, sw, sh).data, sw, sh));
  });
  return render(src, w, h, use);
}

/** A copy that can be stored (a Brush's mask is kept apart, by id). */
export const cloneList = (l: Adj[]): Adj[] => JSON.parse(JSON.stringify(l));

/** An edit list read from storage, made safe: unknown kinds dropped, numbers kept in range. */
export function sanitizeList(v: unknown): Adj[] {
  if (!Array.isArray(v)) return [];
  const num = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && isFinite(x) ? Math.min(hi, Math.max(lo, x)) : 0);
  const tune = (x: unknown): Tune => { const o = (x ?? {}) as Record<string, unknown>; return Object.fromEntries(TUNE_KEYS.map(([k]) => [k, num(o[k], -100, 100)])) as unknown as Tune; };
  const curve = (x: unknown): Curve => (Array.isArray(x) ? x.filter(p => Array.isArray(p) && p.length === 2).slice(0, 16).map(p => [num(p[0], 0, 255), num(p[1], 0, 255)] as [number, number]) : flatCurve());
  const frame = (x: unknown): FrameOpts => { const o = (x ?? {}) as Record<string, unknown>; return { bg: /^#[0-9a-f]{6}$/i.test(String(o.bg)) ? String(o.bg) : FRAME_DEFAULT.bg, pad: num(o.pad, 0, 25), radius: num(o.radius, 0, 64), shadow: !!o.shadow, window: !!o.window }; };
  const lut = (x: unknown): Lut | null => {
    const o = (x ?? {}) as Record<string, unknown>, n = o.size;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 2 || n > MAX_LUT || typeof o.data !== 'string') return null;
    /* base64 of exactly n³ × 3 bytes, or it is not used */
    /* n³ × 3 is a multiple of 3, so its base64 has no padding */
    if (o.data.length !== n ** 3 * 4 || !/^[A-Za-z0-9+/]+$/.test(o.data)) return null;
    return { name: String(o.name ?? 'LUT').slice(0, 40), size: n, data: o.data };
  };
  const out: Adj[] = [];
  for (const raw of v.slice(0, 50)) {
    const a = (raw ?? {}) as Record<string, unknown>;
    const base = { id: typeof a.id === 'string' ? a.id.slice(0, 40) : adjId(), on: a.on !== false, ...(typeof a.look === 'string' ? { look: a.look.slice(0, 40) } : {}) };
    if (a.kind === 'auto') out.push({ ...base, kind: 'auto', amount: num(a.amount, 0, 100), screenshot: !!a.screenshot, tune: tune(a.tune), frame: a.frame ? frame(a.frame) : null });
    if (a.kind === 'tune') out.push({ ...base, kind: 'tune', tune: tune(a.tune) });
    if (a.kind === 'brush') out.push({ ...base, kind: 'brush', tune: tune(a.tune), name: String(a.name ?? 'Brush').slice(0, 40) });
    if (a.kind === 'frame') out.push({ ...base, kind: 'frame', frame: frame(a.frame) });
    if (a.kind === 'details') out.push({ ...base, kind: 'details', sharpen: num(a.sharpen, 0, 100), clarity: num(a.clarity, -100, 100) });
    if (a.kind === 'vignette') out.push({ ...base, kind: 'vignette', amount: num(a.amount, -100, 100), size: num(a.size, 0, 100), soft: num(a.soft, 0, 100) });
    if (a.kind === 'grain') out.push({ ...base, kind: 'grain', amount: num(a.amount, 0, 100), size: num(a.size, 0, 100) });
    if (a.kind === 'lut') { const l = lut(a.lut); if (l) out.push({ ...base, kind: 'lut', lut: l, amount: num(a.amount, 0, 100) }); }
    if (a.kind === 'curves') { const c = (a.curves ?? {}) as Record<string, unknown>; out.push({ ...base, kind: 'curves', curves: { rgb: curve(c.rgb), r: curve(c.r), g: curve(c.g), b: curve(c.b) } }); }
  }
  return out;
}

/** The whole picture through an edit list, as a new canvas (Save and Automate). Masks come at full size. */
export function render(src: CanvasImageSource, w: number, h: number, list: Adj[], maskOf: (a: Adj) => Uint8ClampedArray | null = () => null, scale = 1): OffscreenCanvas {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  if (list.some(a => a.on && a.kind !== 'frame')) {
    const img = g.getImageData(0, 0, w, h);
    applyPixels(img, list, maskOf, scale);
    g.putImageData(img, 0, 0);
  }
  const f = frameOf(list);
  if (!f) return c;
  const b = frameBox(w, h, f), out = new OffscreenCanvas(b.w, b.h);
  drawFrame(out, c, w, h, f);
  return out;
}
