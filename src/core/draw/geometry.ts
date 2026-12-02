// Geometry ported from Topogram's TopoDraw: right-angle routing (27zc), edge ports (27z),
// stroke smoothing and rough-shape snapping (27zf). Rewritten without vis-network.
import { bbOf, type BB, type DBox, type DLink, type Port } from './model';

export interface Pt { x: number; y: number }
const mid = (b: BB): Pt => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });

/** Point on a box edge for a port. */
export function portPoint(b: DBox, j: Port): Pt {
  // on a circle the spot is on the outline, not on its bounding square's corner
  if (b.shape === 'circle' && (j.u || j.v)) { const n = Math.hypot(j.u, j.v); return { x: b.x + (j.u / n * b.w) / 2, y: b.y + (j.v / n * b.h) / 2 }; }
  return { x: b.x + (j.u * b.w) / 2, y: b.y + (j.v * b.h) / 2 };
}

/** Nearest edge spot to a point, as a port (so a dropped line end sticks to that spot). */
export function portAt(b: DBox, p: Pt): Port {
  let u = Math.max(-1, Math.min(1, (p.x - b.x) / (b.w / 2)));
  let v = Math.max(-1, Math.min(1, (p.y - b.y) / (b.h / 2)));
  if (1 - Math.abs(u) < 1 - Math.abs(v)) u = Math.sign(u) || 1; else v = Math.sign(v) || 1;
  return { u: +u.toFixed(3), v: +v.toFixed(3) };
}

/** Where a straight line from the box centre towards `toward` leaves the box (ellipse for circles). */
export function edgePoint(b: DBox, toward: Pt): Pt {
  const dx = toward.x - b.x, dy = toward.y - b.y;
  if (!dx && !dy) return { x: b.x, y: b.y };
  if (b.shape === 'circle') {
    const t = 1 / Math.sqrt((dx * dx) / ((b.w / 2) ** 2) + (dy * dy) / ((b.h / 2) ** 2));
    return { x: b.x + dx * t, y: b.y + dy * t };
  }
  const t = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
  return { x: b.x + dx * t, y: b.y + dy * t };
}

const sideOf = (j: Port) => (Math.abs(j.u) >= 0.999 ? (j.u > 0 ? 'r' : 'l') : j.v > 0 ? 'b' : 't');
type Side = 'r' | 'l' | 't' | 'b';
interface SidePt extends Pt { d: [number, number]; k: Side }
function sides(bb: BB): Record<Side, SidePt> {
  const c = mid(bb);
  return {
    r: { x: bb.right, y: c.y, d: [1, 0], k: 'r' }, l: { x: bb.left, y: c.y, d: [-1, 0], k: 'l' },
    t: { x: c.x, y: bb.top, d: [0, -1], k: 't' }, b: { x: c.x, y: bb.bottom, d: [0, 1], k: 'b' },
  };
}

export interface Route { pts: Pt[]; mid: Pt; axis: 'x' | 'y' | null }

/**
 * Right-angle route between two boxes (TopoDraw 2.9.2, review DR292-015): every side of each box
 * (a port keeps its own side), routes through the middle and routes round everything in between.
 * A route leaving or entering a box the wrong way, or crossing a box, scores worse.
 */
export function elbowRoute(A: DBox, B: DBox, link: Pick<DLink, 'em' | 'ja' | 'jb'>, obstacles: BB[]): Route {
  const a = bbOf(A), b = bbOf(B), SA = sides(a), SB = sides(b), em = link.em || 0, g = 24;
  const pick = (j: Port | undefined, box: DBox, S: Record<Side, SidePt>): SidePt[] =>
    j ? [{ ...S[sideOf(j)], ...portPoint(box, j) }] : (['r', 'l', 't', 'b'] as Side[]).map(k => S[k]);
  const starts = pick(link.ja, A, SA), ends = pick(link.jb, B, SB);
  const hits = (pts: Pt[]) => {
    let n = 0;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      const x1 = Math.min(p.x, q.x), x2 = Math.max(p.x, q.x), y1 = Math.min(p.y, q.y), y2 = Math.max(p.y, q.y);
      const crosses = (o: BB) => x2 > o.left + 2 && x1 < o.right - 2 && y2 > o.top + 2 && y1 < o.bottom - 2;
      for (const o of obstacles) if (crosses(o)) n++;
      // inner segments must not run back through the line's own boxes either
      if (i > 1 && i < pts.length - 1) for (const o of [a, b]) if (crosses(o)) n++;
    }
    return n;
  };
  const len = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + Math.abs(p.x - pts[i - 1].x) + Math.abs(p.y - pts[i - 1].y) : 0), 0);
  const span = (lo: number, hi: number, ax: 'x' | 'y') =>
    obstacles.concat([a, b]).filter(o => (ax === 'x' ? o.right > lo - g && o.left < hi + g : o.bottom > lo - g && o.top < hi + g));
  let best: { pts: Pt[]; axis: 'x' | 'y' | null; score: number } | null = null;
  const take = (pts: Pt[], axis: 'x' | 'y' | null, s: SidePt, e: SidePt) => {
    const a1 = pts[1], z1 = pts[pts.length - 2];
    const outOk = (a1.x - s.x) * s.d[0] + (a1.y - s.y) * s.d[1] > 0.5, inOk = (e.x - z1.x) * e.d[0] + (e.y - z1.y) * e.d[1] < -0.5;
    const score = hits(pts) * 1000 + (outOk ? 0 : 400) + (inOk ? 0 : 400) + len(pts) / 100 + (pts.length - 2) * 3;
    if (!best || score < best.score) best = { pts, axis, score };
  };
  for (const s of starts) for (const e of ends) {
    const sH = s.d[0] !== 0, eH = e.d[0] !== 0;
    if (sH && eH) {
      if (s.d[0] === -e.d[0]) { const mx = (s.x + e.x) / 2 + em; take([s, { x: mx, y: s.y }, { x: mx, y: e.y }, e], 'x', s, e); }
      const B2 = span(Math.min(s.y, e.y), Math.max(s.y, e.y), 'y');
      const mx = s.d[0] > 0 ? Math.max(s.x, e.x, ...B2.map(o => o.right)) + g + em : Math.min(s.x, e.x, ...B2.map(o => o.left)) - g + em;
      if (s.d[0] === e.d[0]) take([s, { x: mx, y: s.y }, { x: mx, y: e.y }, e], 'x', s, e);
      const X = span(Math.min(s.x, e.x), Math.max(s.x, e.x), 'x');
      for (const y of [Math.min(...X.map(o => o.top)) - g, Math.max(...X.map(o => o.bottom)) + g])
        take([s, { x: s.x + s.d[0] * g, y: s.y }, { x: s.x + s.d[0] * g, y }, { x: e.x + e.d[0] * g, y }, { x: e.x + e.d[0] * g, y: e.y }, e], null, s, e);
    } else if (!sH && !eH) {
      if (s.d[1] === -e.d[1]) { const my = (s.y + e.y) / 2 + em; take([s, { x: s.x, y: my }, { x: e.x, y: my }, e], 'y', s, e); }
      const B2 = span(Math.min(s.x, e.x), Math.max(s.x, e.x), 'x');
      const my = s.d[1] > 0 ? Math.max(s.y, e.y, ...B2.map(o => o.bottom)) + g + em : Math.min(s.y, e.y, ...B2.map(o => o.top)) - g + em;
      if (s.d[1] === e.d[1]) take([s, { x: s.x, y: my }, { x: e.x, y: my }, e], 'y', s, e);
      const Y = span(Math.min(s.y, e.y), Math.max(s.y, e.y), 'y');
      for (const x of [Math.min(...Y.map(o => o.left)) - g, Math.max(...Y.map(o => o.right)) + g])
        take([s, { x: s.x, y: s.y + s.d[1] * g }, { x, y: s.y + s.d[1] * g }, { x, y: e.y + e.d[1] * g }, { x: e.x, y: e.y + e.d[1] * g }, e], null, s, e);
    } else if (sH) take([s, { x: e.x, y: s.y }, e], null, s, e);
    else take([s, { x: s.x, y: e.y }, e], null, s, e);
  }
  const chosen = best as unknown as { pts: Pt[]; axis: 'x' | 'y' | null };
  const P = chosen.pts.map(p => ({ x: p.x, y: p.y })).filter((p, i, L) => i === 0 || Math.abs(p.x - L[i - 1].x) + Math.abs(p.y - L[i - 1].y) > 0.5);
  const segs = P.slice(1).map((p, i) => [P[i], p] as const);
  const longest = segs.length === 3 ? segs[1] : segs.reduce((m, q) => (Math.abs(q[1].x - q[0].x) + Math.abs(q[1].y - q[0].y) > Math.abs(m[1].x - m[0].x) + Math.abs(m[1].y - m[0].y) ? q : m), segs[0]);
  return { pts: P, mid: { x: (longest[0].x + longest[1].x) / 2, y: (longest[0].y + longest[1].y) / 2 }, axis: segs.length === 3 ? chosen.axis : null };
}

/** Straight line between two boxes, ending on their edges (or their ports). */
export function straightRoute(A: DBox, B: DBox, link: Pick<DLink, 'ja' | 'jb'>): Route {
  const pa = link.ja ? portPoint(A, link.ja) : edgePoint(A, link.jb ? portPoint(B, link.jb) : B);
  const pb = link.jb ? portPoint(B, link.jb) : edgePoint(B, link.ja ? portPoint(A, link.ja) : A);
  return { pts: [pa, pb], mid: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }, axis: null };
}

/** Moving average over stroke points, ends kept (low: 3 points, high: 7). */
export function smooth(P: [number, number, number][], level: 'off' | 'low' | 'high'): [number, number, number][] {
  const n = level === 'high' ? 3 : level === 'low' ? 1 : 0;
  if (!n || P.length < 5) return P;
  return P.map((q, i) => {
    if (i === 0 || i === P.length - 1) return q;
    let sx = 0, sy = 0, c = 0;
    for (let j = Math.max(0, i - n); j <= Math.min(P.length - 1, i + n); j++) { sx += P[j][0]; sy += P[j][1]; c++; }
    return [+(sx / c).toFixed(1), +(sy / c).toFixed(1), q[2]];
  });
}

/** Recognises a rough line, box or circle in a stroke (hold still at the end of a stroke). */
export function snapShape(P: [number, number, number][], minSize = 18): null | { k: 'line'; a: Pt; z: Pt } | { k: 'box' | 'circle'; x: number; y: number; w: number; h: number } {
  if (P.length < 8) return null;
  const xs = P.map(q => q[0]), ys = P.map(q => q[1]);
  const L = Math.min(...xs), R = Math.max(...xs), T = Math.min(...ys), B = Math.max(...ys), W = R - L, H = B - T, diag = Math.hypot(W, H);
  if (diag < minSize) return null;
  const a = P[0], z = P[P.length - 1], len = Math.hypot(z[0] - a[0], z[1] - a[1]);
  const off = (q: number[]) => Math.abs((z[1] - a[1]) * q[0] - (z[0] - a[0]) * q[1] + z[0] * a[1] - z[1] * a[0]) / (len || 1);
  if (len > 0.75 * diag && Math.max(...P.map(off)) < 0.08 * len) return { k: 'line', a: { x: a[0], y: a[1] }, z: { x: z[0], y: z[1] } };
  if (len < 0.25 * diag && W > 4 && H > 4) {
    const cx = (L + R) / 2, cy = (T + B) / 2, rx = W / 2, ry = H / 2;
    const eErr = P.reduce((s, q) => s + Math.abs(Math.hypot((q[0] - cx) / rx, (q[1] - cy) / ry) - 1), 0) / P.length;
    const rErr = P.reduce((s, q) => s + Math.min(Math.abs(q[0] - L), Math.abs(q[0] - R), Math.abs(q[1] - T), Math.abs(q[1] - B)), 0) / P.length / Math.min(W, H);
    const shape = { x: cx, y: cy, w: Math.max(20, W - 8), h: Math.max(14, H - 8) };
    if (rErr < 0.07 && rErr * 1.2 < eErr) return { k: 'box', ...shape };
    if (eErr < 0.14) return { k: 'circle', ...shape };
    if (rErr < 0.1) return { k: 'box', ...shape };
  }
  return null;
}

/** Distance from point to a polyline (for eraser and hit tests). */
export function distToPolyline(p: Pt, pts: [number, number, number][]): number {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / L2)) : 0;
    d = Math.min(d, Math.hypot(p.x - (x1 + t * dx), p.y - (y1 + t * dy)));
  }
  if (pts.length === 1) d = Math.hypot(p.x - pts[0][0], p.y - pts[0][1]);
  return d;
}

