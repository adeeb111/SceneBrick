// Batch's engine: one picture through a list of steps, then encoded. Pure and per picture, so a run of thousands
// holds one picture at a time. The original is only read; what comes out is pixels only (no notes, place or date).
import { drawMarks, weight, type Mark } from './marks';
import { renderLook, sanitizeList, type Adj } from './look/engine';

export type Ratio = '1:1' | '4:3' | '3:2' | '16:9' | '9:16';
export type Corner = 'br' | 'bl' | 'tr' | 'tl' | 'c';
export type Step =
  | { kind: 'resize'; w: number; h: number }
  | { kind: 'crop'; ratio: Ratio }
  | { kind: 'rotate'; turn: 0 | 90 | 180 | 270; flip: '' | 'h' | 'v' }
  | { kind: 'watermark'; text: string; pos: Corner; opacity: number }
  | { kind: 'private' }
  /** A look from Edit, kept whole in the step (a preset still works if the look is later deleted). */
  | { kind: 'look'; id: string; name: string; list: Adj[] };
export type Format = 'same' | 'png' | 'jpeg' | 'webp';
export interface Output { to: 'folder' | 'collection'; dir: string; format: Format; quality: number; name: string }
export interface Preset { id: string; name: string; steps: Step[]; out: Omit<Output, 'dir'> }

export const STEP_NAMES: Record<Step['kind'], string> = {
  resize: 'Resize', crop: 'Crop to a shape', rotate: 'Turn or flip', look: 'Look', watermark: 'Watermark', private: 'Black out private info',
};
export const newStep = (kind: Step['kind']): Step =>
  kind === 'resize' ? { kind, w: 1920, h: 0 }
    : kind === 'crop' ? { kind, ratio: '1:1' }
      : kind === 'rotate' ? { kind, turn: 90, flip: '' }
        : kind === 'watermark' ? { kind, text: '©', pos: 'br', opacity: 0.6 }
          : kind === 'look' ? { kind, id: '', name: '', list: [] }
            : { kind };

/** The size that fits inside w × h (0 = no limit on that side), never larger than the picture. */
export function fitSize(W: number, H: number, w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, w > 0 ? w / W : 1, h > 0 ? h / H : 1);
  return { w: Math.max(1, Math.round(W * k)), h: Math.max(1, Math.round(H * k)) };
}

/** The largest box of the given shape in the middle of the picture. */
export function cropBox(W: number, H: number, ratio: Ratio): { x: number; y: number; w: number; h: number } {
  const [a, b] = ratio.split(':').map(Number), r = a / b;
  /* wider than the shape: keep the height and cut the sides; taller: keep the width and cut top and bottom */
  const w = W / H > r ? Math.min(W, Math.round(H * r)) : W, h = W / H > r ? H : Math.min(H, Math.round(W / r));
  return { x: Math.floor((W - w) / 2), y: Math.floor((H - h) / 2), w, h };
}

/** The file name for a result. {name} is the original's name, {n} its place in the run (with leading zeros to
 * match the run's size), {date} today. Characters Windows refuses are dropped. */
export function outName(pattern: string, name: string, n: number, total: number, ext: string, today = new Date()): string {
  const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const stem = (pattern.trim() || '{name}')
    .replaceAll('{name}', name.replace(/\.[^.]+$/, ''))
    .replaceAll('{n}', String(n).padStart(String(total).length, '0'))
    .replaceAll('{date}', d)
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').slice(0, 80).replace(/^[.\s]+|[.\s]+$/g, '') || 'picture';
  return `${stem}.${ext}`;
}

/** A label not in `used` (compared without case): "name", then "name (2)", "name (3)" … kept within 80 characters. */
export function freeLabel(stem: string, used: Set<string>): string {
  for (let k = 1; ; k++) {
    const tail = k === 1 ? '' : ` (${k})`;
    const label = stem.slice(0, 80 - tail.length).replace(/[.\s]+$/, '') + tail;
    if (!used.has(label.toLowerCase())) { used.add(label.toLowerCase()); return label; }
  }
}

/** A result's name in a collection, where "ss7" always means capture 7 and SceneBrick keeps two names for itself. */
export const collectionLabel = (stem: string) => (/^(ss\d+|incidents|tutorial)$/i.test(stem.trim()) ? `${stem.trim()} (batch)` : stem);

/** The extension a result gets: the chosen format, or the original's own when it is PNG, JPEG or WebP. */
export function extFor(format: Format, name: string): 'png' | 'jpg' | 'webp' {
  if (format === 'png') return 'png';
  if (format === 'jpeg') return 'jpg';
  if (format === 'webp') return 'webp';
  const e = name.toLowerCase().split('.').pop() ?? '';
  return e === 'jpg' || e === 'jpeg' ? 'jpg' : e === 'webp' ? 'webp' : 'png';
}

type Canvas = OffscreenCanvas;
const make = (w: number, h: number) => new OffscreenCanvas(w, h);

/** Runs the steps on one picture. Blacking out goes first wherever it stands in the list: text that is turned or made
 *  small is not read. `find` returns the private areas to cover (OCR), only asked for when needed. */
export async function applySteps(src: ImageBitmap | Canvas, steps: Step[], find?: (c: Canvas) => Promise<{ x: number; y: number; w: number; h: number }[]>): Promise<Canvas> {
  let c = make(src.width, src.height);
  c.getContext('2d')!.drawImage(src, 0, 0);
  const first = steps.find(s => s.kind === 'private');
  for (const s of first ? [first, ...steps.filter(x => x.kind !== 'private')] : steps) {
    if (s.kind === 'resize') {
      const z = fitSize(c.width, c.height, s.w, s.h);
      if (z.w === c.width && z.h === c.height) continue;
      const d = make(z.w, z.h), g = d.getContext('2d')!;
      g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, z.w, z.h); c = d;
    } else if (s.kind === 'crop') {
      const b = cropBox(c.width, c.height, s.ratio), d = make(b.w, b.h);
      d.getContext('2d')!.drawImage(c, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h); c = d;
    } else if (s.kind === 'rotate') {
      const side = s.turn === 90 || s.turn === 270;
      const d = make(side ? c.height : c.width, side ? c.width : c.height), g = d.getContext('2d')!;
      g.translate(d.width / 2, d.height / 2);
      g.rotate((s.turn * Math.PI) / 180);
      if (s.flip) g.scale(s.flip === 'h' ? -1 : 1, s.flip === 'v' ? -1 : 1);
      g.drawImage(c, -c.width / 2, -c.height / 2); c = d;
    } else if (s.kind === 'watermark' && s.text.trim()) {
      const g = c.getContext('2d')!, size = Math.max(12, Math.round(Math.min(c.width, c.height) / 24)), pad = Math.round(size * 0.8);
      g.save();
      g.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
      g.globalAlpha = Math.max(0.1, Math.min(1, s.opacity));
      const tw = g.measureText(s.text).width;
      const x = s.pos === 'c' ? (c.width - tw) / 2 : s.pos.endsWith('l') ? pad : c.width - tw - pad;
      const y = s.pos === 'c' ? c.height / 2 + size / 3 : s.pos.startsWith('t') ? pad + size : c.height - pad;
      /* a dark edge round light text, so it reads on any picture */
      g.lineWidth = Math.max(2, size / 8); g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineJoin = 'round';
      g.strokeText(s.text, x, y); g.fillStyle = '#fff'; g.fillText(s.text, x, y);
      g.restore();
    } else if (s.kind === 'look' && s.list.length) {
      c = renderLook(c, s.list);
    } else if (s.kind === 'private' && find) {
      const found = await find(c);
      const marks: Mark[] = found.map(f => ({ t: 'redact', color: '#1d1f29', x: f.x, y: f.y, x2: f.x + f.w, y2: f.y + f.h }));
      if (marks.length) drawMarks(c.getContext('2d')!, marks, weight(c.width, c.height), c);
    }
  }
  return c;
}

/** Encodes a result. JPEG has no see-through: those parts become white, not black. */
export async function encode(c: Canvas, ext: 'png' | 'jpg' | 'webp', quality: number): Promise<Uint8Array> {
  let out = c;
  if (ext === 'jpg') {
    out = make(c.width, c.height);
    const g = out.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(c, 0, 0);
  }
  const type = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const blob = await out.convertToBlob({ type, quality: ext === 'png' ? undefined : Math.max(0.4, Math.min(1, quality)) });
  return new Uint8Array(await blob.arrayBuffer());
}

/** Presets come from the settings file, which anyone can edit: only well-formed steps are kept. */
export function sanitizePresets(v: unknown): Preset[] {
  if (!Array.isArray(v)) return [];
  const ratios: Ratio[] = ['1:1', '4:3', '3:2', '16:9', '9:16'], corners: Corner[] = ['br', 'bl', 'tr', 'tl', 'c'];
  const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d);
  const step = (s: Record<string, unknown>): Step | null => {
    if (s.kind === 'resize') return { kind: 'resize', w: num(s.w, 0, 16000, 0), h: num(s.h, 0, 16000, 0) };
    if (s.kind === 'crop') return { kind: 'crop', ratio: ratios.includes(s.ratio as Ratio) ? s.ratio as Ratio : '1:1' };
    if (s.kind === 'rotate') return { kind: 'rotate', turn: ([0, 90, 180, 270] as const).find(t => t === s.turn) ?? 90, flip: s.flip === 'h' || s.flip === 'v' ? s.flip : '' };
    if (s.kind === 'watermark') return { kind: 'watermark', text: String(s.text ?? '').slice(0, 80), pos: corners.includes(s.pos as Corner) ? s.pos as Corner : 'br', opacity: typeof s.opacity === 'number' ? Math.max(0.1, Math.min(1, s.opacity)) : 0.6 };
    if (s.kind === 'private') return { kind: 'private' };
    if (s.kind === 'look') return { kind: 'look', id: String(s.id ?? '').slice(0, 40), name: String(s.name ?? '').slice(0, 30), list: sanitizeList(s.list) };
    return null;
  };
  return v.slice(0, 50).flatMap(p => {
    if (!p || typeof p !== 'object') return [];
    const o = p as Record<string, unknown>, out = (o.out ?? {}) as Record<string, unknown>;
    const steps = Array.isArray(o.steps) ? o.steps.slice(0, 20).map(s => (s && typeof s === 'object' ? step(s as Record<string, unknown>) : null)).filter((s): s is Step => !!s) : [];
    const format: Format = (['same', 'png', 'jpeg', 'webp'] as const).find(f => f === out.format) ?? 'same';
    return [{
      id: String(o.id ?? Math.random().toString(36).slice(2)).slice(0, 40), name: String(o.name ?? 'Preset').slice(0, 60), steps,
      out: { to: out.to === 'collection' ? 'collection' : 'folder', format, quality: typeof out.quality === 'number' ? Math.max(0.4, Math.min(1, out.quality)) : 0.85, name: String(out.name ?? '{name}').slice(0, 120) },
    }];
  });
}
