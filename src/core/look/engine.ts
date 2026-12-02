// The photo edit engine: a list of edits applied in order over a picture, never changing it. Tune, Curves and the
// Brush (Tune inside a painted mask) are per-pixel; Frame (padding, rounded corners, shadow) wraps the result. Auto
// looks at the picture once: a photo gets light and colour, a screenshot gets a frame. Works on ImageData, so it runs
// the same in Edit (live, at screen size), on Save (full size) and in Automate (OffscreenCanvas).

export interface Tune { exposure: number; contrast: number; highlights: number; shadows: number; warmth: number; tint: number; saturation: number; vibrance: number }
export type Curve = [number, number][];
export interface Curves { rgb: Curve; r: Curve; g: Curve; b: Curve }
export interface FrameOpts { bg: string; pad: number; radius: number; shadow: boolean; window: boolean }

interface Base { id: string; on: boolean; /** set when the edit came from a Look */ look?: string }
export type Adj =
  | Base & { kind: 'auto'; amount: number; screenshot: boolean; tune: Tune; frame: FrameOpts | null }
  | Base & { kind: 'tune'; tune: Tune }
  | Base & { kind: 'curves'; curves: Curves }
  | Base & { kind: 'brush'; tune: Tune; name: string }
  | Base & { kind: 'frame'; frame: FrameOpts };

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

/** Runs the per-pixel edits in order. `maskOf` gives a Brush edit's mask at this size (alpha 0..255 per pixel). */
export function applyPixels(img: ImageData, list: Adj[], maskOf: (a: Adj) => Uint8ClampedArray | null = () => null): void {
  const d = img.data;
  for (const a of list) {
    if (!a.on) continue;
    if (a.kind === 'auto') applyTune(d, scaled(a.tune, a.amount / 100));
    if (a.kind === 'tune') applyTune(d, a.tune);
    if (a.kind === 'curves') applyCurves(d, a.curves);
    if (a.kind === 'brush') { const m = maskOf(a); if (m) applyTune(d, a.tune, m); }
  }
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
    g.save(); g.shadowColor = 'rgba(10,12,24,.28)'; g.shadowBlur = Math.max(12 * scale, b.pad * 0.5); g.shadowOffsetY = Math.max(4 * scale, b.pad * 0.12);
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

/** A copy that can be stored (a Brush's mask is kept apart, by id). */
export const cloneList = (l: Adj[]): Adj[] => JSON.parse(JSON.stringify(l));

/** An edit list read from storage, made safe: unknown kinds dropped, numbers kept in range. */
export function sanitizeList(v: unknown): Adj[] {
  if (!Array.isArray(v)) return [];
  const num = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && isFinite(x) ? Math.min(hi, Math.max(lo, x)) : 0);
  const tune = (x: unknown): Tune => { const o = (x ?? {}) as Record<string, unknown>; return Object.fromEntries(TUNE_KEYS.map(([k]) => [k, num(o[k], -100, 100)])) as unknown as Tune; };
  const curve = (x: unknown): Curve => (Array.isArray(x) ? x.filter(p => Array.isArray(p) && p.length === 2).slice(0, 16).map(p => [num(p[0], 0, 255), num(p[1], 0, 255)] as [number, number]) : flatCurve());
  const frame = (x: unknown): FrameOpts => { const o = (x ?? {}) as Record<string, unknown>; return { bg: /^#[0-9a-f]{6}$/i.test(String(o.bg)) ? String(o.bg) : FRAME_DEFAULT.bg, pad: num(o.pad, 0, 25), radius: num(o.radius, 0, 64), shadow: !!o.shadow, window: !!o.window }; };
  const out: Adj[] = [];
  for (const raw of v.slice(0, 50)) {
    const a = (raw ?? {}) as Record<string, unknown>;
    const base = { id: typeof a.id === 'string' ? a.id.slice(0, 40) : adjId(), on: a.on !== false, ...(typeof a.look === 'string' ? { look: a.look.slice(0, 40) } : {}) };
    if (a.kind === 'auto') out.push({ ...base, kind: 'auto', amount: num(a.amount, 0, 100), screenshot: !!a.screenshot, tune: tune(a.tune), frame: a.frame ? frame(a.frame) : null });
    if (a.kind === 'tune') out.push({ ...base, kind: 'tune', tune: tune(a.tune) });
    if (a.kind === 'brush') out.push({ ...base, kind: 'brush', tune: tune(a.tune), name: String(a.name ?? 'Brush').slice(0, 40) });
    if (a.kind === 'frame') out.push({ ...base, kind: 'frame', frame: frame(a.frame) });
    if (a.kind === 'curves') { const c = (a.curves ?? {}) as Record<string, unknown>; out.push({ ...base, kind: 'curves', curves: { rgb: curve(c.rgb), r: curve(c.r), g: curve(c.g), b: curve(c.b) } }); }
  }
  return out;
}

/** The whole picture through an edit list, as a new canvas (Save and Automate). Masks come at full size. */
export function render(src: CanvasImageSource, w: number, h: number, list: Adj[], maskOf: (a: Adj) => Uint8ClampedArray | null = () => null): OffscreenCanvas {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  if (list.some(a => a.on && a.kind !== 'frame')) {
    const img = g.getImageData(0, 0, w, h);
    applyPixels(img, list, maskOf);
    g.putImageData(img, 0, 0);
  }
  const f = frameOf(list);
  if (!f) return c;
  const b = frameBox(w, h, f), out = new OffscreenCanvas(b.w, b.h);
  drawFrame(out, c, w, h, f);
  return out;
}
