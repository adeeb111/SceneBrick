// Geometry ported from Topogram's TopoDraw: right-angle routing (27zc), edge ports (27z),
// stroke smoothing and rough-shape snapping (27zf). Rewritten without vis-network.
import { bbOf, type BB, type DBox, type DLink, type Port } from './model';

export interface Pt { x: number; y: number }
const mid = (b: BB): Pt => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });

/** Point on a box edge for a port. */
export function portPoint(b: DBox, j: Port): Pt {
  // on a circle the spot is on the outline, not on its bounding square's corner
  if (b.shape === 'circle' && (j.u || j.v)) { const n = Math.hypot(j.u, j.v); return { x: b.x + (j.u / n * b.w) / 2, y: b.y + (j.v / n * b.h) / 2 }; }
  if (b.shape === 'diamond' && (j.u || j.v)) { const n = Math.abs(j.u) + Math.abs(j.v); return { x: b.x + (j.u / n * b.w) / 2, y: b.y + (j.v / n * b.h) / 2 }; }
  return { x: b.x + (j.u * b.w) / 2, y: b.y + (j.v * b.h) / 2 };
}

/** Where a straight line from the box centre towards `toward` leaves the box (ellipse for circles). */
export function edgePoint(b: DBox, toward: Pt): Pt {
  const dx = toward.x - b.x, dy = toward.y - b.y;
  if (!dx && !dy) return { x: b.x, y: b.y };
  if (b.shape === 'circle') {
    const t = 1 / Math.sqrt((dx * dx) / ((b.w / 2) ** 2) + (dy * dy) / ((b.h / 2) ** 2));
    return { x: b.x + dx * t, y: b.y + dy * t };
  }
  /* a decision's sides slant between its four points */
  if (b.shape === 'diamond') { const t = 1 / (Math.abs(dx) / (b.w / 2) + Math.abs(dy) / (b.h / 2)); return { x: b.x + dx * t, y: b.y + dy * t }; }
  const t = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
  return { x: b.x + dx * t, y: b.y + dy * t };
}

const sideOf = (j: Port) => (Math.abs(j.u) >= 0.999 ? (j.u > 0 ? 'r' : 'l') : j.v > 0 ? 'b' : 't');
export type Side = 'r' | 'l' | 't' | 'b';
interface SidePt extends Pt { d: [number, number]; k: Side }
function sides(bb: BB): Record<Side, SidePt> {
  const c = mid(bb);
  return {
    r: { x: bb.right, y: c.y, d: [1, 0], k: 'r' }, l: { x: bb.left, y: c.y, d: [-1, 0], k: 'l' },
    t: { x: c.x, y: bb.top, d: [0, -1], k: 't' }, b: { x: c.x, y: bb.bottom, d: [0, 1], k: 'b' },
  };
}

export interface Route { pts: Pt[]; mid: Pt; axis: 'x' | 'y' | null; /** its words stand on the left, another line runs on its right */ left?: boolean }
/** Where on a side a line leaves when others leave there too: the side, and how far from its middle (-1 to 1). */
export interface Lane { k: Side; off: number }

/**
 * Right-angle route between two boxes (TopoDraw 2.9.2, review DR292-015): every side of each box
 * (a port keeps its own side), routes through the middle and routes round everything in between.
 * A route leaving or entering a box the wrong way, or crossing a box, scores worse.
 */
export function elbowRoute(A: DBox, B: DBox, link: Pick<DLink, 'em' | 'ja' | 'jb'>, obstacles: BB[], la?: Lane | null, lb?: Lane | null): Route {
  const a = bbOf(A), b = bbOf(B), SA = sides(a), SB = sides(b), em = link.em || 0, g = 24;
  const lane = (box: DBox, S: Record<Side, SidePt>, l: Lane): SidePt => {
    const s = S[l.k], up = s.d[0] !== 0;
    if (box.shape === 'circle' || box.shape === 'diamond') return { ...s, ...portPoint(box, up ? { u: s.d[0], v: l.off } : { u: l.off, v: s.d[1] }) };
    return up ? { ...s, y: s.y + (l.off * box.h) / 2 } : { ...s, x: s.x + (l.off * box.w) / 2 };
  };
  const pick = (j: Port | undefined, box: DBox, S: Record<Side, SidePt>, l?: Lane | null): SidePt[] =>
    l && !j ? [lane(box, S, l)] : j ? [{ ...S[sideOf(j)], ...portPoint(box, j) }] : (['r', 'l', 't', 'b'] as Side[]).map(k => S[k]);
  const starts = pick(link.ja, A, SA, la), ends = pick(link.jb, B, SB, lb);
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

/** The side of a box a route's end lies on. */
export function sideAt(b: DBox, p: Pt): Side {
  const bb = bbOf(b), far: [Side, number][] = [['r', Math.abs(p.x - bb.right)], ['l', Math.abs(p.x - bb.left)], ['t', Math.abs(p.y - bb.top)], ['b', Math.abs(p.y - bb.bottom)]];
  return far.reduce((a, c) => (c[1] < a[1] ? c : a))[0];
}
