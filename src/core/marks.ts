// Quick marks on a screenshot: arrows, boxes, numbered steps, text, highlighter, redaction and pen. Coordinates are
// picture pixels. The same drawing code runs in the capture overlay (scaled to the screen) and when the picture is
// flattened for saving, so what you see is what is saved. Redaction is pixelated and then covered, and it is drawn into
// the picture's pixels: nothing under it survives in the saved file.
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Tool = 'arrow' | 'box' | 'ellipse' | 'num' | 'text' | 'marker' | 'redact' | 'pen' | 'magnify' | 'spot';
export interface Mark {
  t: Tool; color: string; x: number; y: number; x2: number; y2: number;
  n?: number; text?: string; pts?: [number, number][];
  /** Text only: bold and italic. Left out, text is semi-bold and upright, as it always was. */
  b?: boolean; i?: boolean;
  /** Text only: the font family (one of FONTS); left out, the app's own. */
  f?: string;
  /** How big: 1 (left out) is the usual size for the picture; line, head, number and letters all follow it. */
  k?: number;
}

/** Fonts that come with Windows, so text looks the same on any PC and nothing is downloaded. */
export const FONTS: [string, string][] = [
  ['Segoe UI', 'Segoe UI'], ['Arial', 'Arial'], ['Calibri', 'Calibri'], ['Verdana', 'Verdana'], ['Trebuchet MS', 'Trebuchet'],
  ['Georgia', 'Georgia'], ['Times New Roman', 'Times'], ['Cambria', 'Cambria'], ['Consolas', 'Consolas'], ['Courier New', 'Courier'],
  ['Impact', 'Impact'], ['Segoe Print', 'Handwriting'], ['Segoe Script', 'Script'], ['Comic Sans MS', 'Comic'],
];
/** A font family safe to put in a CSS font string: only a known one, else the default. */
export const fontOf = (f?: string) => (f && FONTS.some(([v]) => v === f) ? `"${f}", ` : '');
export const COLORS = ['#e5484d', '#f2a33a', '#30a46c', '#3e63dd', '#1d1f29', '#ffffff'];
export const COLOR_NAMES = ['Red', 'Orange', 'Green', 'Blue', 'Black', 'White'];

/** The highlighter, until a colour is chosen. */
export const MARKER = '#ffe14d';

/** Line width for a picture of this size, so marks look the same on a small crop and a 4K screen. */
export function weight(w: number, h: number): number {
  /* a little bolder than a hairline, so a mark reads at a glance even on a small capture */
  return Math.max(3, Math.round(Math.sqrt(w * h) / 200));
}

/** The font string of a text mark. */
export const textFont = (m: Pick<Mark, 'b' | 'i' | 'f'>, size: number) => `${m.i ? 'italic ' : ''}${m.b === undefined ? 600 : m.b ? 800 : 500} ${size}px ${fontOf(m.f)}"Segoe UI", sans-serif`;
let ruler: OffscreenCanvasRenderingContext2D | null = null;
/** How far a typing box (line height 1.25) must move down for its letters to stand where drawMarks puts them. */
export function textDrop(m: Pick<Mark, 'b' | 'i' | 'f'>, size: number): number {
  ruler ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  ruler.font = textFont(m, size);
  ruler.textBaseline = 'top';
  const drawn = -ruler.measureText('Hg').alphabeticBaseline;
  ruler.textBaseline = 'alphabetic';
  const t = ruler.measureText('Hg'), up = t.fontBoundingBoxAscent, down = t.fontBoundingBoxDescent;
  return Number.isFinite(drawn) ? drawn - ((size * 1.25 - up - down) / 2 + up) : 0;
}
/** A highlighter pulled straight along a line of text: it gets the height of the line, not none. */
export function lineHigh(m: Mark, y: number, lw: number): void {
  if (m.t !== 'marker') return;
  if (Math.abs(m.y2 - y) >= lw * 5) { m.y = y; return; }
  m.y = y - lw * 3; m.y2 = y + lw * 3;
}
/** A new text as it fits the area: broken into lines at the right edge, and moved in only as far as it must. */
export function fitText(m: Mark, area: { x: number; y: number; w: number; h: number }, size: number): Mark {
  ruler ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  ruler.font = textFont(m, size);
  const wide = (s: string) => ruler!.measureText(s).width, pad = size / 6, right = area.x + area.w - pad;
  const lines = (m.text ?? '').split('\n'), need = Math.min(Math.max(...lines.map(wide)), size * 8, area.w - 2 * pad);
  const x = Math.max(area.x + pad, Math.min(m.x, right - need)), room = Math.max(size, right - x);
  const out: string[] = [];
  for (const l of lines) {
    let cur = '';
    for (const word of l.split(/(?<=\s)/)) {
      if (cur && wide((cur + word).trimEnd()) > room) { out.push(cur.trimEnd()); cur = ''; }
      cur += word;
      /* one word wider than the room (a long address) is cut */
      while (wide(cur.trimEnd()) > room && cur.length > 1) { let n = cur.length - 1; while (n > 1 && wide(cur.slice(0, n)) > room) n--; out.push(cur.slice(0, n)); cur = cur.slice(n); }
    }
    out.push(cur.trimEnd());
  }
  const y = Math.max(area.y, Math.min(m.y, area.y + area.h - out.length * size * 1.25));
  return { ...m, text: out.join('\n'), x, y, x2: x, y2: y };
}

/** Where a magnifier's lens goes and how far it enlarges: on the side of the marked area with room for it, inside the
 *  picture. A flat, wide area gets a flat, wide lens. */
export function lensAt(x: number, y: number, w: number, h: number, gap: number, area?: { x: number; y: number; w: number; h: number }): { cx: number; cy: number; rx: number; ry: number; zoom: number; round: boolean } {
  const round = Math.max(w, h) < 1.6 * Math.min(w, h);
  const hw = (round ? Math.max(w, h) : w) * 0.55, hh = (round ? Math.max(w, h) : h) * 0.55;
  if (!area) return { cx: x + w + hw * 2 + gap, cy: y + h / 2, rx: hw * 2, ry: hh * 2, zoom: 2, round };
  const mx = x + w / 2, my = y + h / 2, R = area.x + area.w, B = area.y + area.h, edge = gap / 4;
  const sides = [
    { d: 'r', rw: R - x - w - gap, rh: area.h }, { d: 'l', rw: x - area.x - gap, rh: area.h },
    { d: 'b', rw: area.w, rh: B - y - h - gap }, { d: 't', rw: area.w, rh: y - area.y - gap },
  ].map(s => ({ ...s, zoom: Math.min(2, (s.rw - edge) / (2 * hw), (s.rh - edge) / (2 * hh)) }));
  /* the first side with room for the full size, else the one with the most; never smaller than what it enlarges */
  const s = sides.find(q => q.zoom >= 2) ?? sides.reduce((a, b) => (b.zoom > a.zoom ? b : a)), zoom = Math.max(1.1, s.zoom);
  const rx = hw * zoom, ry = hh * zoom;
  const keep = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  const cx = s.d === 'r' ? x + w + gap + rx : s.d === 'l' ? x - gap - rx : mx, cy = s.d === 'b' ? y + h + gap + ry : s.d === 't' ? y - gap - ry : my;
  return { cx: keep(cx, area.x + rx + edge, R - rx - edge), cy: keep(cy, area.y + ry + edge, B - ry - edge), rx, ry, zoom, round };
}

/** A mark moved. */
export const shifted = (m: Mark, dx: number, dy: number): Mark => ({ ...m, x: m.x + dx, y: m.y + dy, x2: m.x2 + dx, y2: m.y2 + dy, pts: m.pts?.map(([a, b]) => [a + dx, b + dy] as [number, number]) });

/** The box a mark fills, for the frame around a picked one. */
export function markBox(m: Mark, lw: number): { x: number; y: number; w: number; h: number } {
  const u = lw * (m.k ?? 1);
  if (m.t === 'num') return { x: m.x - u * 5.5, y: m.y - u * 5.5, w: u * 11, h: u * 11 };
  if (m.t === 'text') {
    ruler ??= new OffscreenCanvas(1, 1).getContext('2d')!;
    ruler.font = textFont(m, u * 8);
    const lines = (m.text ?? '').split('\n');
    return { x: m.x, y: m.y, w: Math.max(...lines.map(l => ruler!.measureText(l).width)), h: lines.length * u * 10 };
  }
  const xs = [m.x, m.x2, ...(m.pts ?? []).map(p => p[0])], ys = [m.y, m.y2, ...(m.pts ?? []).map(p => p[1])], x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Where a picked mark can be pulled: both ends of an arrow or line, the corners of a box, one corner of text or a number. */
export function markHandles(m: Mark, lw: number): [number, number][] {
  if (m.t === 'arrow') return [[m.x, m.y], [m.x2, m.y2]];
  if (m.t === 'pen') return m.pts?.length === 2 ? m.pts : [];
  const b = markBox(m, lw);
  if (m.t === 'text' || m.t === 'num') return [[b.x + b.w, b.y + b.h]];
  return [[m.x, m.y], [m.x2, m.y], [m.x2, m.y2], [m.x, m.y2]];
}

/** The mark with one of its handles pulled to a point. */
export function pullMark(m: Mark, n: number, x: number, y: number, lw: number): Mark {
  if (m.t === 'arrow') return n ? { ...m, x2: x, y2: y } : { ...m, x, y };
  if (m.t === 'pen') { const pts = m.pts!.map((p, i) => (i === n ? [x, y] : p) as [number, number]); return { ...m, pts, x: pts[0][0], y: pts[0][1], x2: pts[1][0], y2: pts[1][1] }; }
  if (m.t === 'text' || m.t === 'num') {
    const b = markBox(m, lw), k = (m.k ?? 1) * (m.t === 'num' ? Math.hypot(x - m.x, y - m.y) / (Math.SQRT2 * b.w / 2) : Math.max((x - m.x) / b.w, (y - m.y) / b.h));
    return { ...m, k: Math.max(0.3, Math.min(8, k)) };
  }
  return n === 0 ? { ...m, x, y } : n === 1 ? { ...m, x2: x, y } : n === 2 ? { ...m, x2: x, y2: y } : { ...m, x, y2: y };
}

/** Draws the marks. Black-outs go first and again last, and a magnifier reads from a copy that already has them, so a
 *  secret can't show through an arrow, a highlight or an enlargement, and the screen shows what the file will. */
export function drawMarks(g: Ctx, marks: Mark[], lw: number, src?: CanvasImageSource, area?: { x: number; y: number; w: number; h: number }): void {
  const redacts = marks.filter(m => m.t === 'redact');
  /* one shade that leaves every spotlight open; the other marks stay bright on top of it */
  const spots = marks.filter(m => m.t === 'spot');
  if (spots.length) {
    g.save();
    for (const m of spots) {
      const w = Math.abs(m.x2 - m.x), h = Math.abs(m.y2 - m.y);
      g.beginPath(); g.rect(-1e5, -1e5, 3e5, 3e5); g.roundRect(Math.min(m.x, m.x2), Math.min(m.y, m.y2), w, h, Math.min(w, h, lw * 16) / 4); g.clip('evenodd');
    }
    g.fillStyle = 'rgba(10,11,18,.6)'; g.fillRect(-1e5, -1e5, 3e5, 3e5); g.restore();
  }
  if (!redacts.length) { for (const m of marks) drawMark(g, m, lw, src, area); return; }
  for (const m of redacts) drawMark(g, m, lw);
  let safeSrc = src, copy: OffscreenCanvas | null = null;
  if (src && marks.some(m => m.t === 'magnify')) {
    const s = src as { width: number; height: number };
    const c = new OffscreenCanvas(Math.max(1, s.width), Math.max(1, s.height));
    /* in plain memory, and let go below: this runs on every repaint of the capture screen */
    const cg = c.getContext('2d', { willReadFrequently: true })!;
    cg.drawImage(src, 0, 0);
    for (const m of redacts) drawMark(cg, m, lw);
    safeSrc = copy = c;
  }
  for (const m of marks) if (m.t !== 'redact') drawMark(g, m, lw, safeSrc, area);
  for (const m of redacts) drawMark(g, m, lw);
  if (copy) copy.width = copy.height = 0;
}

export function drawMark(g: Ctx, m: Mark, lw: number, src?: CanvasImageSource, area?: { x: number; y: number; w: number; h: number }): void {
  const x = Math.min(m.x, m.x2), y = Math.min(m.y, m.y2), w = Math.abs(m.x2 - m.x), h = Math.abs(m.y2 - m.y);
  lw *= m.k ?? 1;
  g.save();
  g.strokeStyle = g.fillStyle = m.color;
  g.lineWidth = lw;
  g.lineCap = g.lineJoin = 'round';
  switch (m.t) {
    case 'box':
      g.strokeRect(x, y, w, h);
      break;
    case 'ellipse':
      g.beginPath(); g.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2); g.stroke();
      break;
    case 'arrow': {
      const a = Math.atan2(m.y2 - m.y, m.x2 - m.x), head = lw * 4.5;
      const bx = m.x2 - Math.cos(a) * head * 0.8, by = m.y2 - Math.sin(a) * head * 0.8;
      g.beginPath(); g.moveTo(m.x, m.y); g.lineTo(bx, by); g.stroke();
      g.beginPath(); g.moveTo(m.x2, m.y2);
      g.lineTo(m.x2 - head * Math.cos(a - 0.45), m.y2 - head * Math.sin(a - 0.45));
      g.lineTo(m.x2 - head * Math.cos(a + 0.45), m.y2 - head * Math.sin(a + 0.45));
      g.closePath(); g.fill();
      break;
    }
    case 'num': {
      const r = lw * 5.5;
      g.beginPath(); g.arc(m.x, m.y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = m.color === '#ffffff' ? '#1d1f29' : '#ffffff';
      g.font = `700 ${Math.round(r * 1.15)}px "Segoe UI", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(m.n ?? 1), m.x, m.y + r * 0.04);
      break;
    }
    case 'text': {
      const size = lw * 8;
      g.font = textFont(m, size);
      g.textBaseline = 'top';
      g.lineWidth = Math.max(2, size / 6);
      g.strokeStyle = m.color === '#ffffff' || m.color === '#f2a33a' ? 'rgba(0,0,0,.65)' : 'rgba(255,255,255,.9)';
      (m.text ?? '').split('\n').forEach((line, i) => {
        g.strokeText(line, m.x, m.y + i * size * 1.25);
        g.fillText(line, m.x, m.y + i * size * 1.25);
      });
      break;
    }
    case 'marker':
      g.globalAlpha = 0.35;
      g.globalCompositeOperation = 'multiply';
      g.fillRect(x, y, w, h);
      break;
    case 'redact':
      /* solid: nothing of what was under it can be recovered from the saved picture */
      g.globalAlpha = 1;
      g.fillStyle = '#1d1f29';
      g.fillRect(x, y, w, h);
      /* a thin edge inside it, so it shows on a dark picture too */
      if (Math.min(w, h) > 8) { const e = Math.max(1, Math.round(lw / 4)); g.strokeStyle = '#6a6f80'; g.lineWidth = e; g.strokeRect(x + e / 2, y + e / 2, w - e, h - e); }
      break;
    case 'magnify': {
      /* the dragged area, enlarged in a bubble beside it, with a line back to it */
      if (!src || w < 4 || h < 4) { g.strokeRect(x, y, w, h); break; }
      const { cx, cy, rx, ry, zoom, round } = lensAt(x, y, w, h, lw * 6, area), mx = x + w / 2, my = y + h / 2;
      const shape = (c: Ctx) => { c.beginPath(); if (round) c.arc(cx, cy, rx, 0, Math.PI * 2); else c.roundRect(cx - rx, cy - ry, 2 * rx, 2 * ry, Math.min(rx, ry) * 0.35); };
      /* the line runs from the edge of the area to the edge of the lens */
      const dx = cx - mx, dy = cy - my, side = Math.abs(dx) * (h / 2 + ry) > Math.abs(dy) * (w / 2 + rx);
      const from = side ? [mx + Math.sign(dx) * w / 2, my] : [mx, my + Math.sign(dy) * h / 2], to = side ? [cx - Math.sign(dx) * rx, cy] : [cx, cy - Math.sign(dy) * ry];
      g.strokeRect(x, y, w, h);
      g.beginPath(); g.moveTo(from[0], from[1]); g.lineTo(to[0], to[1]); g.stroke();
      g.save();
      shape(g); g.clip();
      g.fillStyle = '#fff'; g.fillRect(cx - rx, cy - ry, 2 * rx, 2 * ry);
      g.drawImage(src, mx - rx / zoom, my - ry / zoom, 2 * rx / zoom, 2 * ry / zoom, cx - rx, cy - ry, 2 * rx, 2 * ry);
      g.restore();
      g.lineWidth = lw * 1.2;
      shape(g); g.stroke();
      break;
    }
    case 'pen': {
      const pts = m.pts ?? [];
      if (pts.length < 2) break;
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      g.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
      g.stroke();
      break;
    }
  }
  g.restore();
}

/** The ring Steps mode draws where the mouse was. */
export const RING = 7;
export function drawCursorRing(g: Ctx, x: number, y: number, lw: number): void {
  g.save();
  g.strokeStyle = '#e5484d';
  g.lineWidth = lw * 1.2;
  const a = g.globalAlpha;
  g.globalAlpha = a * 0.9;
  g.beginPath(); g.arc(x, y, lw * (RING - 0.6), 0, Math.PI * 2); g.stroke();
  g.globalAlpha = a * 0.08; g.fillStyle = '#e5484d'; g.fill();
  g.restore();
}

/** The picture with its marks burned in. `src` is the whole picture; `crop` is the part kept. */
/** The marks that can stay movable once the picture is saved: no black-outs, no pen strokes (a scribble may be there to
 *  hide something), and nothing under a later black-out, magnifier or light. The rest goes into the pixels for good. */
export const movable = (ms: Mark[], lw: number): Mark[] => {
  type B = ReturnType<typeof markBox>;
  const NEAR = 12 * lw, over = (a: B, b: B) => a.x < b.x + b.w + NEAR && b.x < a.x + a.w + NEAR && a.y < b.y + b.h + NEAR && b.y < a.y + a.h + NEAR;
  return ms.filter((m, i) => !['redact', 'magnify', 'spot', 'pen'].includes(m.t)
    && !ms.slice(i + 1).some(l => l.t === 'magnify' || l.t === 'spot' || (l.t === 'redact' && over(markBox(m, lw), markBox(l, lw)))));
};
/** Marks read from a file, made safe: known kinds, real numbers, short text. */
export function safeMarks(v: unknown): Mark[] {
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e6;
  return (Array.isArray(v) ? v : []).slice(0, 1000).filter((m): m is Mark => !!m && typeof m === 'object' && ['arrow', 'box', 'ellipse', 'num', 'text', 'marker'].includes((m as Mark).t)
    && [(m as Mark).x, (m as Mark).y, (m as Mark).x2, (m as Mark).y2].every(num) && typeof (m as Mark).color === 'string'
    && ((m as Mark).text === undefined || typeof (m as Mark).text === 'string') && ((m as Mark).n === undefined || num((m as Mark).n)) && ((m as Mark).k === undefined || num((m as Mark).k)))
    .map(({ t, color, x, y, x2, y2, n, text, b, i, f, k }) => ({ t, color: color.slice(0, 40), x, y, x2, y2, ...(n === undefined ? {} : { n }), ...(text === undefined ? {} : { text: text.slice(0, 5000) }), ...(b === undefined ? {} : { b: !!b }), ...(i === undefined ? {} : { i: !!i }), ...(typeof f === 'string' ? { f } : {}), ...(k === undefined ? {} : { k }) }));
}

export function cut(src: CanvasImageSource, crop: { x: number; y: number; w: number; h: number }, marks: Mark[]): OffscreenCanvas {
  const c = new OffscreenCanvas(Math.max(1, Math.round(crop.w)), Math.max(1, Math.round(crop.h)));
  /* in plain memory: it is read back at once, to be saved */
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
  const shifted = marks.map(m => ({ ...m, x: m.x - crop.x, y: m.y - crop.y, x2: m.x2 - crop.x, y2: m.y2 - crop.y, pts: m.pts?.map(([a, b]) => [a - crop.x, b - crop.y] as [number, number]) }));
  /* redaction reads from what is already on this canvas, so it covers pixels and nothing else */
  drawMarks(g, shifted, weight(crop.w, crop.h), c, { x: 0, y: 0, w: c.width, h: c.height });
  return c;
}
/** The same as PNG bytes. */
export async function flatten(...a: Parameters<typeof cut>): Promise<Uint8Array> { return pngOf(cut(...a)); }
export const pngOf = async (c: OffscreenCanvas) => new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());

/* On a page where nothing moves the browser puts encoding off until it is idle, about a second. A worker does not wait. */
const ENCODE = `onmessage = async e => {
  try {
    const b = e.data, c = new OffscreenCanvas(b.width, b.height);
    c.getContext('2d', { willReadFrequently: true }).drawImage(b, 0, 0); b.close();
    const a = await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
    postMessage(a, [a]);
  } catch (err) { postMessage(String(err)); }
}`;
let encoder: Worker | null = null;
/** Starts the worker ahead, so the first picture does not wait for it. */
export function readyPng(): Worker {
  if (!encoder) { const u = URL.createObjectURL(new Blob([ENCODE], { type: 'text/javascript' })); encoder = new Worker(u); URL.revokeObjectURL(u); }
  return encoder;
}
/** PNG bytes from the worker. The canvas is empty afterwards. */
export async function pngNow(c: OffscreenCanvas): Promise<Uint8Array> {
  const w = readyPng(), b = c.transferToImageBitmap();
  c.width = c.height = 0;
  try {
    return await new Promise<Uint8Array>((ok, no) => {
      const late = setTimeout(() => no(new Error('The picture could not be made.')), 20_000);
      w.onmessage = e => { clearTimeout(late); if (typeof e.data === 'string') no(new Error(e.data)); else ok(new Uint8Array(e.data as ArrayBuffer)); };
      w.onerror = () => { clearTimeout(late); no(new Error('The picture could not be made.')); };
      w.postMessage(b, [b]);
    });
  } finally { w.terminate(); encoder = null; }
}
