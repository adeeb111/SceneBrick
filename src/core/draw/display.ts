// A drawing page turned into simple primitives. The editor draws them as SVG and the PDF
// flattener writes the same primitives as vector PDF, so what you see is what gets saved.
import { styled, bow, usedTypes } from './linktypes';
import { bbOf, type DPage, type DBox, type DLink, type DTable } from './model';
import { elbowRoute, sideAt, straightRoute, type Lane, type Pt, type Route } from './geometry';
import { GLYPH, GFILL, GHOLE, GTOP } from './glyphs';
import './device-sets'; /* the Developer pack's icons join GLYPH */

export type Prim =
  | { t: 'rect'; id: string; x: number; y: number; w: number; h: number; r: number; stroke: string; fill: string | null; sw: number; double?: boolean }
  | { t: 'ellipse'; id: string; cx: number; cy: number; rx: number; ry: number; stroke: string; fill: string | null; sw: number }
  | { t: 'poly'; id: string; pts: Pt[]; stroke: string; sw: number; dash?: 'dash' | 'dot'; arrowEnd?: boolean; arrowStart?: boolean; alpha?: number; smooth?: boolean; fill?: string }
  | { t: 'text'; id: string; x: number; y: number; s: string; size: number; color: string; bold?: boolean; anchor: 'start' | 'middle' | 'end'; mono?: boolean; /** a white edge, so a line behind it leaves it readable */ halo?: boolean; /** which of a link's words: m, a or b */ part?: 'm' | 'a' | 'b' }
  | { t: 'image'; id: string; x: number; y: number; w: number; h: number; src: string }
  /** a shaped word of rich text, laid out by the browser (Edit text boxes); y is the baseline */
  | { t: 'run'; id: string; x: number; y: number; s: string; size: number; color: string; font: string; spacing?: number }
  /** a rich text box; the browser lays it out (foreignObject on screen, runs in the PDF) */
  | { t: 'frame'; id: string; x: number; y: number; w: number; h: number; html: string; border?: string; fill?: string }
  /** a device icon: SVG path data on a 24 x 24 grid, drawn into the square (x, y, size) */
  | { t: 'glyph'; id: string; x: number; y: number; size: number; d: string; hole?: string; top?: string; filled: boolean; color: string };

export const INK = '#16181D';
export const NOTE_FILL = '#FFF4C2', NOTE_INK = '#3D3517';

/** Boxes by id, the first of each id as a search would find it (built once per page draw, not per link). */
export function boxIndex(p: DPage): Map<string, DBox> {
  const m = new Map<string, DBox>();
  for (const b of p.boxes) if (!m.has(b.id)) m.set(b.id, b);
  return m;
}

export function linkRoute(p: DPage, l: DLink, ix?: Map<string, DBox>): Route | null {
  const A = ix ? ix.get(l.a) : p.boxes.find(b => b.id === l.a), B = ix ? ix.get(l.b) : p.boxes.find(b => b.id === l.b);
  if (!A || !B) return null;
  // a link from a box to itself: a small loop off its top right corner
  if (A.id === B.id) {
    const x = A.x + A.w / 2, y = A.y - A.h / 2, r = Math.max(8, Math.min(18, A.h / 2));
    return { pts: [{ x: x - r, y }, { x: x - r, y: y - r * 1.6 }, { x: x + r * 1.6, y: y - r * 1.6 }, { x: x + r * 1.6, y: y + r }, { x, y: y + r }], mid: { x: x + r * 1.6, y: y - r * 1.6 }, axis: null };
  }
  if (l.curve === 'elbow') {
    // routed round boxes, and round tables, pictures and text frames on the page too
    const rect = (x: number, y: number, w: number, h: number) => ({ left: x, right: x + w, top: y, bottom: y + h });
    const obstacles = [...p.boxes.filter(b => b.id !== A.id && b.id !== B.id).map(bbOf),
      ...p.tables.map(t => rect(t.x, t.y, t.cols.reduce((a, c) => a + c, 0), tableH(t))),
      ...p.pics.map(i => rect(i.x, i.y, i.w, i.h)), ...(p.frames ?? []).map(f => rect(f.x, f.y, f.w, f.h))];
    const alone = (x: DLink, a: DBox, b: DBox) => elbowRoute(a, b, x, x === l ? obstacles : []);
    const box = (id: string) => (ix ? ix.get(id) : p.boxes.find(b => b.id === id));
    /* lines that would leave a box at one spot are spread over that side, in the order of where they go */
    const laneAt = (me: DBox, mine: Route, first: boolean): Lane | null => {
      if (first ? l.ja : l.jb) return null;
      const others = p.links.filter(x => x !== l && x.curve === 'elbow' && !x.radio && x.a !== x.b && (x.a === me.id ? !x.ja : x.b === me.id && !x.jb));
      if (!others.length || others.length > 16) return null;
      const k = sideAt(me, first ? mine.pts[0] : mine.pts[mine.pts.length - 1]), up = k === 'r' || k === 'l';
      const at = (x: DLink, o: DBox) => ({ x, v: up ? o.y : o.x });
      const all = [at(l, first ? B : A)];
      for (const x of others) {
        const a = box(x.a), b = box(x.b);
        if (!a || !b) continue;
        const r = alone(x, a, b), mineFirst = x.a === me.id;
        if (sideAt(me, mineFirst ? r.pts[0] : r.pts[r.pts.length - 1]) === k) all.push(at(x, mineFirst ? b : a));
      }
      if (all.length < 2) return null;
      all.sort((m, n) => m.v - n.v || (m.x.id < n.x.id ? -1 : 1));
      return { k, off: ((all.findIndex(q => q.x === l) + 1) / (all.length + 1)) * 2 - 1 };
    };
    const base = alone(l, A, B), la = laneAt(A, base, true), lb = laneAt(B, base, false);
    if (!la && !lb) return base;
    const flat = [la, lb].find(x => x && (x.k === 't' || x.k === 'b'));
    return { ...elbowRoute(A, B, l, obstacles, la, lb), left: !!flat && flat.off < 0 };
  }
  return straightRoute(A, B, l);
}

const wrapMemo = new Map<string, string[]>();
function boxPrims(b: DBox): Prim[] {
  // fill 'none': a see-through shape (an outline only, as PowerPoint shapes can be)
  const stroke = b.color || '#1F5FD6', fill = b.fill === 'none' ? null : b.fill ?? '#FFFFFF', sw = 1.5;
  const out: Prim[] = [];
  /* only the app's own icons ("constructor" or "__proto__" from a file is not one) */
  if (typeof b.icon === 'string' && Object.prototype.hasOwnProperty.call(GLYPH, b.icon)) {
    // a device: the icon fills the box, its name sits under it (a clear area behind keeps it readable over lines)
    const size = Math.min(b.w, b.h), fs = b.fs || 10;
    out.push({ t: 'rect', id: b.id, x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h, r: 4, stroke: 'none', fill: b.fill ?? null, sw: 0 });
    out.push({ t: 'glyph', id: b.id, x: b.x - size / 2, y: b.y - size / 2, size, d: GLYPH[b.icon], hole: GHOLE[b.icon], top: GTOP[b.icon], filled: GFILL.has(b.icon), color: stroke });
    // up to three lines under the icon; a longer name ends its third line with …
    const nl = (b.text || '').split('\n').filter(Boolean), shown = nl.length > 3 ? [...nl.slice(0, 2), `${nl[2]}…`] : nl;
    shown.forEach((s, i) => out.push({ t: 'text', id: b.id, x: b.x, y: b.y + b.h / 2 + fs * 1.15 + i * fs * 1.25, s, size: fs, color: INK, bold: b.b ?? true, anchor: 'middle', halo: true }));
    return out;
  }
  if (b.shape === 'circle') out.push({ t: 'ellipse', id: b.id, cx: b.x, cy: b.y, rx: b.w / 2, ry: b.h / 2, stroke, fill, sw });
  else if (b.shape === 'stamp') out.push({ t: 'ellipse', id: b.id, cx: b.x, cy: b.y, rx: b.w / 2, ry: b.h / 2, stroke, fill, sw: 2 });
  else if (b.shape === 'diamond' || b.shape === 'slant') {
    const l = b.x - b.w / 2, r = b.x + b.w / 2, t = b.y - b.h / 2, d = b.y + b.h / 2, k = Math.min(b.w * 0.18, b.h * 0.6);
    const pts = b.shape === 'diamond' ? [{ x: b.x, y: t }, { x: r, y: b.y }, { x: b.x, y: d }, { x: l, y: b.y }, { x: b.x, y: t }] : [{ x: l + k, y: t }, { x: r, y: t }, { x: r - k, y: d }, { x: l, y: d }, { x: l + k, y: t }];
    out.push({ t: 'poly', id: b.id, pts, stroke, sw, fill: fill ?? undefined });
  }
  // a thin bar (a waterfall, a legend key) keeps square ends: the corner never rounds more than a quarter of a side
  else out.push({ t: 'rect', id: b.id, x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h, r: b.shape === 'router' ? b.h / 2.5 : Math.min(6, b.w / 4, b.h / 4), stroke, fill, sw, double: b.shape === 'router' || b.shape === 'server' || b.shape === 'switch' });
  const size = b.fs || 11;
  // the text wraps to the box's width, and lines that do not fit its height end in … (never spilling over the
  // outline onto its neighbours); wide letters (Chinese, Japanese, Korean) count double
  const em = (t: string) => [...t].reduce((n, ch) => n + (/[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFF60]/.test(ch) ? 1 : 0.56), 0) * size;
  const room = Math.max(size * 3, b.w - 10);
  /* a word wider than the box is cut into pieces that fit, so it never runs over the outline */
  const pieces = (w: string) => { if (em(w) <= room) return [w]; const out: string[] = []; let cur = ''; for (const ch of w) { if (cur && em(cur + ch) > room) { out.push(cur); cur = ''; } cur += ch; } out.push(cur); return out; };
  const wrap = (t: string) => { const out: string[] = []; let cur = ''; for (const w of t.split(' ').flatMap(pieces)) { const next = cur ? `${cur} ${w}` : w; if (em(next) <= room || !cur) cur = next; else { out.push(cur); cur = w; } } out.push(cur); return out; };
  /* rotation is how the box is turned, not a field to print (older files kept it here) */
  const props = Object.entries(b.props && typeof b.props === 'object' ? b.props : {}).filter(([k, v]) => typeof v === 'string' && v && k !== 'rot').slice(0, 3).map(([k, v]) => `${k}: ${v}`);
  /* the same words in the same width wrap the same way: kept, so a redraw (each frame of a drag) does not measure every box again */
  const wkey = `${room}|${size}|${b.text || ''}`;
  let lines = wrapMemo.get(wkey)?.slice();
  if (!lines) {
    lines = (b.text || '').split('\n').filter((s, _i, a) => s || a.length === 1).flatMap(wrap);
    if (wrapMemo.size >= 20_000) wrapMemo.clear();
    wrapMemo.set(wkey, lines.slice());
  }
  const fit = Math.max(1, Math.floor((b.h - 4) / (size * 1.3)) - props.length);
  if (lines.length > fit) { lines = lines.slice(0, fit); lines[fit - 1] = `${lines[fit - 1].replace(/.$/u, '')}…`; }
  const all = [...lines, ...props];
  const lh = size * 1.3, top = b.y - ((all.length - 1) * lh) / 2 + size * 0.35;
  all.forEach((s, i) => out.push({ t: 'text', id: b.id, x: b.x, y: top + i * lh, s, size: i < lines.length ? size : size * 0.85, color: i < lines.length ? (b.shape === 'stamp' ? stroke : INK) : '#5B6270', bold: i < lines.length && (b.b ?? true), anchor: 'middle' }));
  return out;
}

/** A wireless link as TopoDraw draws it (topogram 40_radio_links): a wave between the two boxes that swells in and out,
 *  and three broadcast arcs off each end like a radio symbol. Plain polylines, so the PDF draws the same thing. */
export function radioPrims(id: string, a: Pt, b: Pt, color: string): Prim[] {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy), out: Prim[] = [];
  if (L < 8) return out;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux, gap = Math.min(22, L / 4), start = gap, end = L - gap;
  const wave: Pt[] = [];
  for (let t = start; t <= end + 0.01; t += 1.5) {
    const amp = 4 * Math.min(1, (t - start) / 14, (end - t) / 14), off = amp * Math.sin((t - start) / 4.5);
    wave.push({ x: a.x + ux * t + nx * off, y: a.y + uy * t + ny * off });
  }
  if (wave.length > 1) out.push({ t: 'poly', id, pts: wave, stroke: color, sw: 1.6 });
  for (const [p, dir] of [[a, 1], [b, -1]] as const) {
    const ang = Math.atan2(dy * dir, dx * dir), cx = p.x + Math.cos(ang) * 2, cy = p.y + Math.sin(ang) * 2;
    for (let k = 0; k < 3; k++) {
      const R = 5 + k * 5, arc: Pt[] = [];
      for (let i = 0; i <= 8; i++) { const t = ang - 0.7 + (1.4 * i) / 8; arc.push({ x: cx + Math.cos(t) * R, y: cy + Math.sin(t) * R }); }
      out.push({ t: 'poly', id, pts: arc, stroke: color, sw: 1.3, alpha: 0.95 - k * 0.28 });
    }
  }
  return out;
}

/** The link-type legend: only the types used on this page, in a framed list (it is saved and printed with the page). */
export function legendPrims(p: DPage, at: { x: number; y: number }): Prim[] {
  const used = usedTypes(p);
  if (!used.length) return [];
  const id = 'legend', w = 170, h = 12 + used.length * 18, out: Prim[] = [];
  out.push({ t: 'rect', id, x: at.x, y: at.y, w, h, r: 6, stroke: '#C9CED6', fill: '#FFFFFF', sw: 0.75 });
  used.forEach((t, k) => {
    const y = at.y + 15 + k * 18, seg = [{ x: at.x + 10, y }, { x: at.x + 42, y }];
    if (t.double) { out.push({ t: 'poly', id, pts: seg, stroke: t.color, sw: 6 }, { t: 'poly', id, pts: seg, stroke: '#FFFFFF', sw: 1.6 }); }
    else out.push({ t: 'poly', id, pts: seg, stroke: t.color, sw: t.width, dash: t.dash || undefined });
    out.push({ t: 'text', id, x: at.x + 50, y: y + 3.5, s: t.name, size: 10, color: INK, anchor: 'start' });
  });
  return out;
}

export function toPrims(p: DPage, opts: { notes?: boolean; drawing?: boolean } = {}): Prim[] {
  const showNotes = opts.notes !== false, showDrawing = opts.drawing !== false;
  const out: Prim[] = [];
  const on = (layer?: string) => (layer === 'notes' ? showNotes : showDrawing);
  // covers hide original page content under replaced text, so they come first
  for (const c of p.covers || []) out.push({ t: 'rect', id: c.id, x: c.x, y: c.y, w: c.w, h: c.h, r: 0, stroke: c.fill, fill: c.fill, sw: 0 });
  for (const pic of p.pics || []) if (on(pic.layer)) out.push({ t: 'image', id: pic.id, x: pic.x, y: pic.y, w: pic.w, h: pic.h, src: pic.src });
  // highlighter strokes sit under everything else
  for (const k of p.ink) if (k.kind === 'hl' && on(k.layer)) out.push({ t: 'poly', id: k.id, pts: k.pts.map(q => ({ x: q[0], y: q[1] })), stroke: k.col, sw: k.pts[0]?.[2] ?? 12, alpha: 0.35, smooth: true });
  const ix = boxIndex(p);
  /* worked out once per draw, only when a link needs it: the middle of the drawing, and curved links by box pair */
  let mid0: { x: number; y: number } | null = null;
  let pairs: Map<string, DLink[]> | null = null;
  const pairKey = (x: DLink) => { const [u, v] = x.a < x.b ? [x.a, x.b] : [x.b, x.a]; return `${u.length}:${u}${v}`; };   /* length first: no two pairs share a key */
  if (showDrawing) for (const l of p.links) {
    const r = linkRoute(p, l, ix);
    if (!r) continue;
    if (l.radio) {
      out.push(...radioPrims(l.id, r.pts[0], r.pts[r.pts.length - 1], l.color || '#1F5FD6'));
      if (l.label) {
        // the words sit clear of the wave, on its outer side (away from the middle of the drawing, where the other
        // lines run), or above it when there is nothing to go by
        const a = r.pts[0], b = r.pts[r.pts.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        let nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
        if (!mid0) { const n = p.boxes.length || 1; mid0 = { x: p.boxes.reduce((t, q) => t + q.x, 0) / n, y: p.boxes.reduce((t, q) => t + q.y, 0) / n }; }
        const cx = mid0.x, cy = mid0.y;
        const out2 = ((a.x + b.x) / 2 - cx) * nx + ((a.y + b.y) / 2 - cy) * ny;
        if (Math.abs(out2) > 4 ? out2 < 0 : ny > 0) { nx = -nx; ny = -ny; }
        const side = Math.abs(ny) < 0.35;   /* a steep link: words beside it, not on it */
        const est = l.label.length * 5.2;    /* roughly how wide 10 pt words are */
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        out.push({ t: 'text', id: l.id, x: side ? (nx < 0 ? mx - 10 - est : mx + 10) : mx + nx * 12, y: side ? my + 3 : my + ny * 12 + (ny > 0 ? 8 : 0), s: l.label, size: 10, color: '#3F4652', anchor: side ? 'start' : 'middle' });
      }
      continue;
    }
    // a curved link bows gently, at most 40 pt off the line; two curved links between the same boxes bow to opposite
    // sides (and a third further out), so they never lie on top of each other
    let bowK = 0;
    if (styled(l).curved) {
      if (!pairs) { pairs = new Map(); for (const x of p.links) if (styled(x).curved) { const k = pairKey(x); const g = pairs.get(k); if (g) g.push(x); else pairs.set(k, [x]); } }
      const twins = pairs.get(pairKey(l)) ?? [l];
      const k = twins.findIndex(x => x.id === l.id), len = r.pts.length === 2 ? Math.hypot(r.pts[1].x - r.pts[0].x, r.pts[1].y - r.pts[0].y) : 1;
      const base = Math.min(0.16, 80 / Math.max(1, len)) * (1 + Math.floor(k / 2) * 0.8);
      bowK = (k % 2 ? -base : base) * (l.a === twins[0].a ? 1 : -1);   /* measured the same way round for both directions */
    }
    const st = styled(l), pts = st.curved && r.pts.length === 2 ? bow(r.pts[0], r.pts[1], bowK) : r.pts;
    const arrows = { arrowEnd: l.arrow === 'to' || l.arrow === 'both', arrowStart: l.arrow === 'from' || l.arrow === 'both' };
    if (st.double) {
      // a double line: a band in the type's colour with a white line down its middle
      out.push({ t: 'poly', id: l.id, pts, stroke: st.color || INK, sw: 7, ...arrows });
      out.push({ t: 'poly', id: l.id, pts, stroke: '#FFFFFF', sw: 2 });
    } else out.push({ t: 'poly', id: l.id, pts, stroke: st.color || INK, sw: st.width || 1.5, dash: st.dash || undefined, ...arrows });
    const mid = pts !== r.pts ? pts[8] : r.mid;   /* a curved line's words sit on its curve */
    const words = (part: 'm' | 'a' | 'b', s: string, x: number, y: number, anchor: 'start' | 'middle' | 'end') => {
      const by = l.ld?.[part] ?? [0, 0];
      out.push({ t: 'text', id: l.id, x: x + by[0], y: y + by[1], s, size: 11, color: '#3F4652', anchor, halo: true, part });
    };
    // a slanted straight line: its words beside it, on its upper side, not across it
    const slant = pts.length === 2 && Math.abs(pts[1].x - pts[0].x) > 8 && Math.abs(pts[1].y - pts[0].y) > 8;
    if (l.label && slant) {
      const a = pts[0], b = pts[1], up = (b.x - a.x) * (b.y - a.y) > 0;   /* falling to the right: words to its upper right */
      words('m', l.label, mid.x + (up ? 6 : -6), mid.y - 6, up ? 'start' : 'end');
    } else if (l.label) {
      // where the line runs up and down, its words stand beside it
      const down = pts.some((q, i) => i > 0 && Math.abs(q.x - pts[i - 1].x) < Math.abs(q.y - pts[i - 1].y) && Math.abs((q.x + pts[i - 1].x) / 2 - mid.x) < 1 && Math.abs((q.y + pts[i - 1].y) / 2 - mid.y) < 1);
      /* a step too small to stand beside: above it all */
      const jog = down && pts.length > 2 && Math.max(...pts.map(q => q.y)) - Math.min(...pts.map(q => q.y)) < 20;
      if (jog) words('m', l.label, mid.x, Math.min(...pts.map(q => q.y)) - 5, 'middle');
      else words('m', l.label, mid.x + (down ? (r.left ? -6 : 6) : 0), mid.y + (down ? 3 : -5), down ? (r.left ? 'end' : 'start') : 'middle');
    }
    // the words at an end stand beside the line, a little way out of the box (further where its name is in the way)
    for (const [part, s, q, next, box] of [['a', l.la, pts[0], pts[1], ix.get(l.a)], ['b', l.lb, pts[pts.length - 1], pts[pts.length - 2], ix.get(l.b)]] as const) {
      if (!s) continue;
      const dx = next.x - q.x, dy = next.y - q.y, L = Math.hypot(dx, dy) || 1;
      const names = box?.icon && dy > 0 ? (box.text || '').split('\n').length * (box.fs || 10) * 1.3 : 0;
      const far = Math.min(L * 0.4, 14 + (names ? names / Math.max(0.35, dy / L) : 0)), x = q.x + (dx / L) * far, y = q.y + (dy / L) * far;
      if (Math.abs(dy) < L * 0.3) words(part, s, x, y - 5, dx >= 0 ? 'start' : 'end');
      /* a steep line: beside it, on the side away from where the line goes */
      else words(part, s, x + (dx * dy > 0 ? -6 : 6), y + (dy > 0 ? 9 : -2), dx * dy > 0 ? 'end' : 'start');
    }
  }
  for (const b of p.boxes) if (on(b.layer)) out.push(...boxPrims(b));
  for (const tb of p.tables || []) if (on(tb.layer)) out.push(...tablePrims(tb));
  for (const f of p.frames || []) if (on(f.layer)) out.push({ t: 'frame', id: f.id, x: f.x, y: f.y, w: f.w, h: f.h, html: f.html, border: f.border, fill: f.fill });
  for (const t of p.texts) if (on(t.layer)) t.text.split('\n').forEach((s, i) => out.push({ t: 'text', id: t.id, x: t.x, y: t.y + i * (t.size || 12) * 1.3, s, size: t.size || 12, color: t.color || INK, bold: t.b, anchor: 'start', mono: t.mono }));
  if (showDrawing && p.legend) out.push(...legendPrims(p, p.legend));
  for (const k of p.ink) if (k.kind !== 'hl' && on(k.layer)) out.push({ t: 'poly', id: k.id, pts: k.pts.map(q => ({ x: q[0], y: q[1] })), stroke: k.col, sw: avgW(k.pts) * (k.kind === 'marker' ? 2 : 1), smooth: !k.straight, arrowEnd: k.kind === 'arrow' });
  if (showNotes) for (const n of p.notes) {
    const lines = wrap(n.text || ' ', 26);
    /* everything grows with the letters */
    const fs = n.fs || 10.5, q = fs / 10.5, h = (16 + lines.length * 14) * q;
    out.push({ t: 'rect', id: n.id, x: n.x, y: n.y, w: 170 * q, h, r: 4, stroke: '#E8D9A0', fill: NOTE_FILL, sw: 0.75 });
    lines.forEach((s, i) => out.push({ t: 'text', id: n.id, x: n.x + 10 * q, y: n.y + (19 + i * 14) * q, s, size: fs, color: NOTE_INK, anchor: 'start' }));
  }
  return out;
}

/** A cell's text in lines of its column's width. */
const cellLines = (t: DTable, r: number, c: number) => wrap(t.rows[r][c] ?? '', Math.max(1, Math.floor((t.cols[c] - 8) / ((t.fs || 10) * 0.55))));
/** How high a row is: its longest cell, wrapped. */
export const rowH = (t: DTable, r: number) => Math.round((t.fs || 10) * (0.8 + 1.3 * Math.max(1, ...t.cols.map((_, c) => cellLines(t, r, c).length))));
export const tableH = (t: DTable) => t.rows.reduce((a, _, r) => a + rowH(t, r), 0);

/** Cell box of a table in page points. */
export function cellRect(t: DTable, r: number, c: number) {
  const x = t.x + t.cols.slice(0, c).reduce((a, b) => a + b, 0);
  let y = t.y;
  for (let k = 0; k < r; k++) y += rowH(t, k);
  return { x, y, w: t.cols[c], h: rowH(t, r) };
}

function tablePrims(t: DTable): Prim[] {
  const out: Prim[] = [], highs = t.rows.map((_, r) => rowH(t, r)), tops = highs.map((_, r) => t.y + highs.slice(0, r).reduce((a, b) => a + b, 0)), W = t.cols.reduce((a, b) => a + b, 0), H = highs.reduce((a, b) => a + b, 0), fs = t.fs || 10;
  out.push({ t: 'rect', id: t.id, x: t.x, y: t.y, w: W, h: H, r: 0, stroke: '#9AA3AF', fill: '#FFFFFF', sw: 0.75 });
  if (t.header && t.rows.length) out.push({ t: 'rect', id: t.id, x: t.x, y: t.y, w: W, h: highs[0], r: 0, stroke: '#9AA3AF', fill: '#EEF1F5', sw: 0.75 });
  for (let r = 1; r < t.rows.length; r++) out.push({ t: 'poly', id: t.id, pts: [{ x: t.x, y: tops[r] }, { x: t.x + W, y: tops[r] }], stroke: '#C5CCD6', sw: 0.5 });
  let x = t.x;
  for (let c = 0; c < t.cols.length - 1; c++) { x += t.cols[c]; out.push({ t: 'poly', id: t.id, pts: [{ x, y: t.y }, { x, y: t.y + H }], stroke: '#C5CCD6', sw: 0.5 }); }
  const lefts = t.cols.map((_, c) => t.x + t.cols.slice(0, c).reduce((a, b) => a + b, 0));
  t.rows.forEach((row, r) => row.forEach((cell, c) => {
    if (!cell) return;
    const lines = cellLines(t, r, c), y0 = tops[r] + highs[r] / 2 + fs * 0.35 - (lines.length - 1) * fs * 0.65;
    lines.forEach((s, i) => out.push({ t: 'text', id: t.id, x: lefts[c] + 4, y: y0 + i * fs * 1.3, s, size: fs, color: INK, bold: t.header && r === 0, anchor: 'start' }));
  }));
  return out;
}

const avgW = (pts: [number, number, number][]) => (pts.length ? pts.reduce((s, q) => s + (q[2] || 2), 0) / pts.length : 2);

export function wrap(s: string, n: number): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    /* a word longer than the line is cut into pieces of the line's length */
    for (const w of para.split(/\s+/).flatMap(x => (x.length > n ? x.match(new RegExp(`.{1,${n}}`, 'gu')) ?? [x] : [x]))) {
      if ((line + ' ' + w).trim().length > n && line) { out.push(line); line = w; } else line = (line + ' ' + w).trim();
    }
    out.push(line);
  }
  return out;
}

/* characters XML does not allow (an escape code in pasted terminal text, a pasted U+000B) are dropped: one would make
   the whole SVG unreadable, so the PNG export and the save would fail */
const xmlBad = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const esc = (s: string) => s.replace(xmlBad, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function arrowHead(a: Pt, b: Pt, size: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x), s = size;
  const p1 = { x: b.x - s * Math.cos(ang - 0.45), y: b.y - s * Math.sin(ang - 0.45) };
  const p2 = { x: b.x - s * Math.cos(ang + 0.45), y: b.y - s * Math.sin(ang + 0.45) };
  return [p1, b, p2];
}
export { arrowHead };

export function polyPath(pts: Pt[], smooth?: boolean): string {
  if (!pts.length) return '';
  if (!smooth || pts.length < 3) return pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) d += ` Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${((pts[i].x + pts[i + 1].x) / 2).toFixed(1)} ${((pts[i].y + pts[i + 1].y) / 2).toFixed(1)}`;
  const z = pts[pts.length - 1];
  return d + ` L${z.x.toFixed(1)} ${z.y.toFixed(1)}`;
}

/** SVG markup for primitives. `selected` ids get a selection outline. */
export function toSvg(prims: Prim[], selected: Set<string> = new Set()): string {
  return prims.map(p => {
    const sel = selected.has(p.id);
    const data = `data-id="${esc(p.id)}"`;
    if (p.t === 'rect') {
      const inner = p.double ? `<rect x="${p.x + 3}" y="${p.y + 3}" width="${Math.max(0, p.w - 6)}" height="${Math.max(0, p.h - 6)}" rx="${Math.max(0, p.r - 3)}" fill="none" stroke="${p.stroke}" stroke-width="0.6" pointer-events="none"/>` : '';
      return `<rect ${data} x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.r}" fill="${p.fill ?? 'none'}" stroke="${p.stroke}" stroke-width="${p.sw}"${sel ? ' class="sel"' : ''}/>${inner}`;
    }
    if (p.t === 'glyph') {
      const k = p.size / 24, tr = `transform="translate(${p.x} ${p.y}) scale(${k})"`;
      const body = p.filled ? `<path d="${p.d} ${p.hole ?? ''}" fill="${p.color}" fill-rule="evenodd" stroke="none"/>${p.top ? `<path d="${p.top}" fill="${p.color}" fill-rule="evenodd"/>` : ''}`
        : `<path d="${p.d}" fill="none" stroke="${p.color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="none"/>`;
      return `<g ${data} ${tr}><rect width="24" height="24" fill="transparent"/>${body}</g>${sel ? `<rect x="${p.x - 3}" y="${p.y - 3}" width="${p.size + 6}" height="${p.size + 6}" rx="4" fill="none" class="sel" pointer-events="none"/>` : ''}`;
    }
    if (p.t === 'ellipse') return `<ellipse ${data} cx="${p.cx}" cy="${p.cy}" rx="${p.rx}" ry="${p.ry}" fill="${p.fill ?? 'none'}" stroke="${p.stroke}" stroke-width="${p.sw}"${sel ? ' class="sel"' : ''}/>`;
    if (p.t === 'image') return `<image ${data} x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" href="${esc(p.src)}" preserveAspectRatio="none"/>${sel ? `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" class="sel" pointer-events="none"/>` : ''}`;
    if (p.t === 'frame') return `<foreignObject ${data} x="${p.x}" y="${p.y}" width="${p.w}" height="${Math.max(p.h, 10)}"><div xmlns="http://www.w3.org/1999/xhtml" class="ork-frame" style="width:${p.w}px;${p.fill ? `background:${p.fill};` : ''}${p.border ? `outline:0.75px solid ${p.border};` : ''}">${p.html.replace(xmlBad, '')}</div></foreignObject>${sel ? `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" class="sel" pointer-events="none"/>` : ''}`;
    if (p.t === 'run') return `<text ${data} x="${p.x}" y="${p.y}" font-size="${p.size}" fill="${p.color}" font-family="${esc(p.font.split('|')[0])}">${esc(p.s)}</text>`;
    if (p.t === 'text') return `<text ${data} x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" font-size="${p.size}" fill="${p.color}" text-anchor="${p.anchor}"${p.halo ? ' paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round"' : ''}${p.part ? ` data-part="${p.part}"` : ''}${p.bold ? ' font-weight="600"' : ''}${p.mono ? ' font-family="Consolas, monospace"' : ''}${p.mono || /\s\s|^\s/.test(p.s) ? ' xml:space="preserve" style="white-space:pre"' : ''}>${esc(p.s)}</text>`;   /* spaces kept as typed, as the PDF keeps them */
    const dash = p.dash === 'dash' ? ' stroke-dasharray="6 4"' : p.dash === 'dot' ? ' stroke-dasharray="1.5 3"' : '';
    const heads = [p.arrowEnd && p.pts.length > 1 ? arrowHead(p.pts[p.pts.length - 2], p.pts[p.pts.length - 1], 7 + p.sw) : null, p.arrowStart && p.pts.length > 1 ? arrowHead(p.pts[1], p.pts[0], 7 + p.sw) : null]
      .filter(Boolean).map(h => `<path d="${polyPath(h!)}" fill="none" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`).join('');
    // a wide transparent twin makes thin lines easy to click
    // a filled shape (a diamond) is clicked anywhere inside it, and its fill hides what is behind
    return `<path ${data} d="${polyPath(p.pts, p.smooth)}" fill="${p.fill ? 'transparent' : 'none'}" stroke="transparent" stroke-width="${Math.max(10, p.sw + 8)}" stroke-linecap="round"/>` +
      `<path d="${polyPath(p.pts, p.smooth)}" fill="${p.fill ?? 'none'}" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linecap="round" stroke-linejoin="round"${p.alpha ? ` stroke-opacity="${p.alpha}"` : ''}${dash}${sel ? ' class="sel"' : ''} pointer-events="none"/>` + heads;
  }).join('');
}
