// SVG files brought into Draw: rectangles, circles, lines, straight paths and text become editable items.
import { uid, type DPage } from '../core/draw/model';

/** The editable shapes in an SVG, or null when it is not SVG. `color` is used where a shape has no plain colour. */
export function svgShapes(text: string, color: string): Pick<DPage, 'boxes' | 'texts' | 'ink'> | null {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return null;
  const out: Pick<DPage, 'boxes' | 'texts' | 'ink'> = { boxes: [], texts: [], ink: [] };
  const n = (el: Element, a: string) => Number(el.getAttribute(a) ?? 0) || 0;
  const col = (el: Element) => { const c = el.getAttribute('stroke') || el.getAttribute('fill') || ''; return /^#[0-9a-f]{6}$/i.test(c) ? c : color; };
  doc.querySelectorAll('rect').forEach(r => { const w = n(r, 'width'), h = n(r, 'height'); if (w > 2 && h > 2) out.boxes.push({ id: uid('DB:'), text: '', shape: 'box', x: n(r, 'x') + w / 2, y: n(r, 'y') + h / 2, w, h, color: col(r) }); });
  /* shapes with no size (r="0", a line from a point to itself) are skipped: they could not be seen or picked */
  doc.querySelectorAll('circle,ellipse').forEach(e => { const rx = n(e, 'r') || n(e, 'rx'), ry = n(e, 'r') || n(e, 'ry'); if (rx > 1 && ry > 1) out.boxes.push({ id: uid('DB:'), text: '', shape: 'circle', x: n(e, 'cx'), y: n(e, 'cy'), w: rx * 2, h: ry * 2, color: col(e) }); });
  doc.querySelectorAll('text').forEach(t => { if (t.textContent?.trim()) out.texts.push({ id: uid('DT:'), text: t.textContent.trim(), x: n(t, 'x'), y: n(t, 'y'), size: n(t, 'font-size') || 14, color: col(t) }); });
  doc.querySelectorAll('line').forEach(l => { if (n(l, 'x1') !== n(l, 'x2') || n(l, 'y1') !== n(l, 'y2')) out.ink.push({ id: uid('K:'), col: col(l), kind: 'pen', straight: true, pts: [[n(l, 'x1'), n(l, 'y1'), 2], [n(l, 'x2'), n(l, 'y2'), 2]] }); });
  doc.querySelectorAll('polyline,polygon').forEach(pl => { const v = (pl.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number); const pts: [number, number, number][] = []; for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1], 2]); if (pts.length > 1) out.ink.push({ id: uid('K:'), col: col(pl), kind: 'pen', straight: true, pts }); });
  doc.querySelectorAll('path').forEach(pa => {
    /* straight-line paths only (M, L, H, V, Z); curves are skipped */
    const d = pa.getAttribute('d') ?? '', pts: [number, number, number][] = [];
    let x = 0, y = 0;
    for (const m of d.matchAll(/([MLHVZmlhvz])([^MLHVZmlhvzCcSsQqTtAa]*)/g)) {
      const v = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number), cmd = m[1];
      if (cmd === 'M' || cmd === 'L') for (let i = 0; i + 1 < v.length; i += 2) { x = v[i]; y = v[i + 1]; pts.push([x, y, 2]); }
      if (cmd === 'm' || cmd === 'l') for (let i = 0; i + 1 < v.length; i += 2) { x += v[i]; y += v[i + 1]; pts.push([x, y, 2]); }
      if (cmd === 'H') { x = v[0]; pts.push([x, y, 2]); } if (cmd === 'h') { x += v[0]; pts.push([x, y, 2]); }
      if (cmd === 'V') { y = v[0]; pts.push([x, y, 2]); } if (cmd === 'v') { y += v[0]; pts.push([x, y, 2]); }
      if ((cmd === 'Z' || cmd === 'z') && pts.length) pts.push([pts[0][0], pts[0][1], 2]);
    }
    if (pts.length > 1) out.ink.push({ id: uid('K:'), col: col(pa), kind: 'pen', straight: true, pts });
  });
  /* bad numbers dropped, and a line or path that never leaves its first point is no shape */
  out.ink = out.ink.map(k => ({ ...k, pts: k.pts.filter(q => Number.isFinite(q[0]) && Number.isFinite(q[1])) }))
    .filter(k => k.pts.length > 1 && k.pts.some(q => q[0] !== k.pts[0][0] || q[1] !== k.pts[0][1]));
  return out;
}

/** Where the shapes sit: their outer box, to place them in view. */
export function shapesBounds(s: Pick<DPage, 'boxes' | 'texts' | 'ink'>): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const b of s.boxes) { add(b.x - b.w / 2, b.y - b.h / 2); add(b.x + b.w / 2, b.y + b.h / 2); }
  for (const t of s.texts) add(t.x, t.y);
  for (const k of s.ink) for (const q of k.pts) add(q[0], q[1]);
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}

/** Words read from a screenshot, as boxes over it: one box per label, a wide gap on a line splitting two labels. */
export function wordsToBoxes(words: { s: string; x: number; y: number; w: number; h: number; line: number }[], ox: number, oy: number, k: number) {
  const lines = new Map<number, typeof words>();
  for (const w of words) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
  const made: DPage['boxes'] = [];
  for (const ws of lines.values()) {
    ws.sort((a, b) => a.x - b.x);
    let group: typeof words = [];
    const flush = () => {
      if (!group.length) return;
      const x0 = Math.min(...group.map(w => w.x)), y0 = Math.min(...group.map(w => w.y)), x1 = Math.max(...group.map(w => w.x + w.w)), y1 = Math.max(...group.map(w => w.y + w.h));
      made.push({ id: uid('DB:'), text: group.map(w => w.s).join(' '), shape: 'box', x: ox + ((x0 + x1) / 2) * k, y: oy + ((y0 + y1) / 2) * k, w: Math.max(40, (x1 - x0) * k + 16), h: Math.max(22, (y1 - y0) * k + 12), color: '#1F5FD6', fill: '#FFFFFF' });
      group = [];
    };
    let end = -1e9;
    for (const w of ws) { if (group.length && w.x - end > w.h * 1.5) flush(); group.push(w); end = w.x + w.w; }
    flush();
  }
  return made;
}
