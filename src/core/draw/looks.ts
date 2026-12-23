// Looks (TopoDraw's Look, after topogram 2.8.4): the page drawn again as a picture in a hand-made style - Pencil,
// Whiteboard, Blueprint, Chalkboard, Notebook, Marker. Redrawn from the drawing's own shapes (not traced from a
// picture), so lines stay crisp at any size. The drawing itself is never changed. Words are in Patrick Hand (SIL OFL,
// public/fonts), shipped inside, so nothing is fetched. Colours, paper and textures follow topogram's STYLES.
import { toPrims, type Prim } from './display';
import type { DPage } from './model';
import type { Pt } from './geometry';

type RGB = [number, number, number];
export interface Look { id: string; name: string; paper: RGB; lead: RGB; w: number; tex?: 'grid' | 'lines' | 'grain' | 'frame'; colour?: 'keep' | 'pastel' | 'fill'; caps?: boolean; wobble: number }
export const LOOKS: Look[] = [
  { id: 'pencil', name: 'Pencil', paper: [246, 242, 232], lead: [40, 40, 44], w: 1, wobble: 1.1 },
  { id: 'whiteboard', name: 'Whiteboard', paper: [252, 252, 250], lead: [30, 41, 59], w: 1.5, colour: 'keep', wobble: 0.8 },
  { id: 'blueprint', name: 'Blueprint', paper: [30, 79, 143], lead: [235, 244, 255], w: 0.9, tex: 'grid', wobble: 0.35 },
  { id: 'chalkboard', name: 'Chalkboard', paper: [38, 53, 45], lead: [238, 242, 236], w: 1.6, tex: 'grain', colour: 'pastel', wobble: 1 },
  { id: 'notebook', name: 'Notebook', paper: [253, 253, 247], lead: [29, 63, 163], w: 0.85, tex: 'lines', wobble: 0.7 },
  { id: 'marker', name: 'Marker', paper: [251, 250, 246], lead: [28, 28, 30], w: 1.5, colour: 'fill', wobble: 0.6 },
  { id: 'ink', name: 'Ink', paper: [247, 248, 249], lead: [18, 18, 20], w: 1.4, tex: 'frame', caps: true, wobble: 0.5 },
];

const HAND = "'PDFBrick Hand', 'Ink Free', 'Segoe Print', 'Comic Sans MS', cursive";
let fontReady: Promise<void> | null = null;
/** Loads the hand-writing font once (from the app's own files; nothing goes out). */
export function loadHand(): Promise<void> {
  if (fontReady) return fontReady;
  fontReady = (async () => {
    try {
      if (typeof FontFace === 'undefined') return;
      const url = new URL('./fonts/PatrickHand-Regular.woff2', location.href).href;
      const f = new FontFace('PDFBrick Hand', `url(${url})`);
      document.fonts.add(await f.load());
    } catch { /* the fallbacks in HAND are used */ }
  })();
  return fontReady;
}

const css = (c: RGB, a?: number) => (a == null ? `rgb(${c.join(',')})` : `rgba(${c.join(',')},${a})`);
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t)) as RGB;
const hex = (h: string): RGB | null => { const m = /^#?([0-9a-f]{6})$/i.exec(h ?? ''); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
// a seeded random, so the same drawing gets the same wobble every time (and the picture does not shimmer)
function seeded(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296 - 0.5; }; }

/** The drawing in a look, as a canvas `scale` times the page size in points. */
export async function drawLook(page: DPage, W: number, H: number, look: Look, scale = 2, opts: { notes?: boolean } = {}): Promise<HTMLCanvasElement> {
  await loadHand();
  // pictures are loaded first, so they are in the look
  const pics = new Map<string, HTMLImageElement>();
  // each different picture once (a logo used ten times is decoded once), three at a time
  const srcs = [...new Set((page.pics ?? []).map(q => q.src))];
  const one = async (src: string) => { const im = new Image(); im.src = src; try { await im.decode(); pics.set(src, im); } catch { /* left out */ } };
  for (let i = 0; i < srcs.length; i += 3) await Promise.all(srcs.slice(i, i + 3).map(one));
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * scale); cv.height = Math.round(H * scale);
  const c = cv.getContext('2d')!;
  c.scale(scale, scale);
  c.fillStyle = css(look.paper); c.fillRect(0, 0, W, H);
  paperTex(c, W, H, look);
  const ink = (orig: string | null | undefined): string => {
    const o = orig ? hex(orig) : null;
    if (!o || look.colour == null || look.colour === 'fill') return css(look.lead);
    // keep colour where the look keeps it; very dark ink becomes the look's own lead
    if (o[0] + o[1] + o[2] < 150) return css(look.lead);
    return css(look.colour === 'pastel' ? mix(o, [255, 255, 255], 0.45) : o);
  };
  const rnd = seeded(`${W}x${H}:${look.id}`);
  const jit = (v: number) => v + rnd() * look.wobble * 2;
  // a line drawn as a hand would: two light passes that do not quite agree
  const line = (pts: Pt[], colour: string, w: number, dash?: string, alpha = 1) => {
    c.strokeStyle = colour; c.lineCap = 'round'; c.lineJoin = 'round';
    c.setLineDash(dash === 'dash' ? [7, 5] : dash === 'dot' ? [1.5, 4] : []);
    for (let pass = 0; pass < 2; pass++) {
      c.lineWidth = Math.max(0.6, w * look.w * (pass ? 0.7 : 1)); c.globalAlpha = alpha * (pass ? 0.55 : 0.92);
      c.beginPath();
      // long straight runs get a gentle bow, like a ruler-free hand
      pts.forEach((p, i) => {
        if (!i) { c.moveTo(jit(p.x), jit(p.y)); return; }
        const q = pts[i - 1], L = Math.hypot(p.x - q.x, p.y - q.y), bow = Math.min(3, L * 0.012) * (rnd() * 2) * look.wobble;
        const mx = (q.x + p.x) / 2 + (-(p.y - q.y) / (L || 1)) * bow, my = (q.y + p.y) / 2 + ((p.x - q.x) / (L || 1)) * bow;
        c.quadraticCurveTo(jit(mx), jit(my), jit(p.x), jit(p.y));
      });
      c.stroke();
    }
    c.globalAlpha = 1; c.setLineDash([]);
  };
  const head = (a: Pt, b: Pt, colour: string, w: number) => {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), s = 7 + w * 2;
    line([{ x: b.x - s * Math.cos(ang - 0.45), y: b.y - s * Math.sin(ang - 0.45) }, b, { x: b.x - s * Math.cos(ang + 0.45), y: b.y - s * Math.sin(ang + 0.45) }], colour, w);
  };
  const soft = (orig: string | null | undefined, a: number) => { const o = orig ? hex(orig) : null; return o && !(o[0] > 245 && o[1] > 245 && o[2] > 245) ? css(o, a) : null; };
  /* what is filled in the drawing hides what is under it: paper first, then the look's own light tint */
  const solid = (fill: string | null | undefined, path: () => void) => { if (!fill || fill === 'none') return; c.beginPath(); path(); c.fillStyle = css(look.paper); c.fill(); };
  const pens = new Set(page.ink.map(k => k.id));
  const drawPrim = (p: Prim): void => {
    if (p.t === 'rect') {
      if (p.stroke === 'none' && !p.fill) return;
      solid(p.fill, () => c.roundRect(p.x, p.y, p.w, p.h, Math.max(0, Math.min(p.r, p.w / 2, p.h / 2))));
      const f = look.colour === 'fill' ? soft(p.fill && p.fill !== '#FFFFFF' ? p.fill : p.stroke, 0.18) : look.colour === 'keep' ? soft(p.fill, 0.35) : null;
      if (f) { c.fillStyle = f; c.fillRect(p.x + 1.5, p.y + 1.5, p.w - 3, p.h - 3); }
      if (p.sw > 0 && p.stroke !== 'none') {
        const r = Math.min(p.r, p.w / 2, p.h / 2), pts: Pt[] = [];
        if (r > 2) for (let k = 0; k <= 32; k++) { const a = (k / 32) * Math.PI * 2, cx = Math.cos(a) > 0 ? p.x + p.w - r : p.x + r, cy = Math.sin(a) > 0 ? p.y + p.h - r : p.y + r; pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }); }
        else pts.push({ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y }, { x: p.x + p.w, y: p.y + p.h }, { x: p.x, y: p.y + p.h }, { x: p.x, y: p.y });
        line(pts, ink(p.stroke), p.sw);
      }
    } else if (p.t === 'ellipse') {
      solid(p.fill, () => c.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2));
      const f = look.colour === 'fill' ? soft(p.fill && p.fill !== '#FFFFFF' ? p.fill : p.stroke, 0.18) : look.colour === 'keep' ? soft(p.fill, 0.35) : null;
      if (f) { c.fillStyle = f; c.beginPath(); c.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2); c.fill(); }
      const pts = Array.from({ length: 41 }, (_, k) => ({ x: p.cx + Math.cos((k / 40) * Math.PI * 2 + 0.3) * p.rx, y: p.cy + Math.sin((k / 40) * Math.PI * 2 + 0.3) * p.ry }));
      line(pts, ink(p.stroke), p.sw);
    } else if (p.t === 'poly') {
      // see-through strokes (highlighter, fading arcs) keep their own opacity through both passes
      if (p.alpha && p.alpha < 1) { line(p.pts, ink(p.stroke), p.sw, p.dash, p.alpha); c.globalAlpha = 1; return; }
      if (p.stroke === '#FFFFFF') { line(p.pts, css(look.paper), p.sw); return; }   /* the middle of a double line */
      const col = ink(p.stroke);
      // a filled outline (a diamond) is coloured the way boxes are in this look
      const pf = p.fill ? (look.colour === 'fill' ? soft(p.fill !== '#FFFFFF' ? p.fill : p.stroke, 0.18) : look.colour === 'keep' ? soft(p.fill, 0.35) : null) : null;
      solid(p.fill, () => { p.pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y))); c.closePath(); });
      if (pf) { c.beginPath(); p.pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y))); c.closePath(); c.fillStyle = pf; c.fill(); }
      /* a thick pen or marker line keeps its full width and hides what is under it, as on screen */
      if (p.sw > 4 && pens.has(p.id)) {
        c.beginPath(); p.pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
        c.strokeStyle = col; c.lineWidth = p.sw; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke();
      }
      line(p.pts, col, Math.min(p.sw, 4), p.dash);
      if (p.arrowEnd && p.pts.length > 1) head(p.pts[p.pts.length - 2], p.pts[p.pts.length - 1], col, Math.min(p.sw, 3));
      if (p.arrowStart && p.pts.length > 1) head(p.pts[1], p.pts[0], col, Math.min(p.sw, 3));
    } else if (p.t === 'glyph') {
      c.save(); c.translate(p.x, p.y); c.scale(p.size / 24, p.size / 24);
      const col = ink(p.color);
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.8 * look.w; c.lineCap = 'round'; c.lineJoin = 'round';
      try {
        if (p.filled) {
          // as on screen: the icon and its cut-outs (a globe's lines, a server's slots) as one even-odd shape, then its top parts
          c.fill(new Path2D(`${p.d} ${p.hole ?? ''}`), 'evenodd');
          if (p.top) c.fill(new Path2D(p.top), 'evenodd');
        } else c.stroke(new Path2D(p.d));
      } catch { /* an icon this browser cannot draw */ }
      c.restore();
    } else if (p.t === 'text' || p.t === 'run') {
      const size = p.size * 1.12, s = look.caps ? p.s.toUpperCase() : p.s;
      c.font = `${size}px ${HAND}`; c.fillStyle = ink(p.color); c.textBaseline = 'alphabetic';
      c.textAlign = p.t === 'text' && p.anchor === 'middle' ? 'center' : p.t === 'text' && p.anchor === 'end' ? 'right' : 'left';
      if (p.t === 'text' && p.halo) { c.strokeStyle = css(look.paper); c.lineWidth = 3; c.lineJoin = 'round'; c.strokeText(s, p.x, p.y); }
      c.fillText(s, p.x + rnd() * 0.6, p.y + rnd() * 0.6);
    } else if (p.t === 'image') {
      // pictures stay pictures, a little faded into the paper
      const im = pics.get(p.src);
      if (im) { c.globalAlpha = 0.9; c.drawImage(im, p.x, p.y, p.w, p.h); c.globalAlpha = 1; }
      line([{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y }, { x: p.x + p.w, y: p.y + p.h }, { x: p.x, y: p.y + p.h }, { x: p.x, y: p.y }], css(mix(look.paper, look.lead, 0.4)), 0.8);
    } else if (p.t === 'frame') {
      // rich text: its words, line by line, in the hand
      const t = document.createElement('div'); t.innerHTML = p.html;
      // wrapped to the frame's width (never squeezed), as many lines as its height holds, with its fill and border
      solid(p.fill, () => c.rect(p.x, p.y, p.w, p.h));
      if (p.fill) { c.fillStyle = soft(p.fill, 0.5) ?? css(look.paper); c.fillRect(p.x, p.y, p.w, p.h); }
      if (p.border) line([{ x: p.x, y: p.y }, { x: p.x + p.w, y: p.y }, { x: p.x + p.w, y: p.y + p.h }, { x: p.x, y: p.y + p.h }, { x: p.x, y: p.y }], ink(p.border), 0.8);
      c.font = `${13}px ${HAND}`; c.fillStyle = css(look.lead); c.textAlign = 'left';
      const wrapped: string[] = [];
      for (const para of (t.innerText || t.textContent || '').split('\n').map(x => x.trim()).filter(Boolean)) {
        let cur = '';
        for (const w of (look.caps ? para.toUpperCase() : para).split(' ')) { const next = cur ? `${cur} ${w}` : w; if (c.measureText(next).width <= p.w - 4 || !cur) cur = next; else { wrapped.push(cur); cur = w; } }
        if (cur) wrapped.push(cur);
      }
      const room = Math.max(1, Math.floor((Math.max(p.h, 16) - 2) / 16));
      const shown = wrapped.length > room ? [...wrapped.slice(0, room - 1), `${wrapped[room - 1]}…`] : wrapped;
      shown.forEach((l, i) => c.fillText(l, p.x + 2, p.y + 14 + i * 16));
    }
  };
  /* a turned box is drawn turned round its centre, as on screen; the notes layer only when it is shown */
  const turned = new Map(page.boxes.filter(b => Number(b.rot)).map(b => [b.id, b]));
  for (const p of toPrims(page, { notes: opts.notes !== false }) as Prim[]) {
    const b = turned.get(p.id);
    if (!b) { drawPrim(p); continue; }
    c.save(); c.translate(b.x, b.y); c.rotate((Number(b.rot) * Math.PI) / 180); c.translate(-b.x, -b.y);
    drawPrim(p);
    c.restore();
  }
  return cv;
}

function paperTex(c: CanvasRenderingContext2D, W: number, H: number, look: Look) {
  if (look.tex === 'grid') {
    for (let v = 0, k = 0; v < Math.max(W, H); v += 14, k++) {
      c.fillStyle = k % 5 ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.15)';
      c.fillRect(v, 0, 0.8, H); c.fillRect(0, v, W, 0.8);
    }
  } else if (look.tex === 'lines') {
    c.fillStyle = 'rgba(59,130,246,.22)'; for (let v = 34; v < H; v += 22) c.fillRect(0, v, W, 0.8);
    c.fillStyle = 'rgba(239,68,68,.4)'; c.fillRect(Math.min(60, W * 0.1), 0, 1, H);
  } else if (look.tex === 'grain') {
    const r = seeded(`grain${W}x${H}`); c.fillStyle = 'rgba(255,255,255,.035)';
    for (let i = 0; i < 1400; i++) c.fillRect((r() + 0.5) * W, (r() + 0.5) * H, 1.4, 1.4);
  } else if (look.tex === 'frame') {
    c.strokeStyle = 'rgb(178,182,188)'; c.lineWidth = 7; c.strokeRect(3.5, 3.5, W - 7, H - 7);
    c.strokeStyle = 'rgb(222,224,228)'; c.lineWidth = 1.5; c.strokeRect(9, 9, W - 18, H - 18);
  }
}
