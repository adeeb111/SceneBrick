// Comparing two pictures of the same thing: lining them up, the areas whose pixels changed, and the values that
// changed ("1/1/2, Oper: Up, then Down"), each tied to its place in both pictures. Nothing here decides what a change
// means: a value read with doubt, or one the pixels don't back up, is left for the person to confirm.
import type { Word } from './ocr';

export interface Box { x: number; y: number; w: number; h: number }
export interface Cell extends Box { s: string; c: number }
export interface Row { cells: Cell[]; y: number; h: number }
export interface Pixels { data: Uint8ClampedArray; w: number; h: number }
export interface Shift { x: number; y: number }

/** A change found. 'value': text that differs (`before` or `after` is empty when a line is only in one picture).
 *  'area': pixels that changed where no text change explains it. Boxes are in each picture's own pixels. */
export interface Finding {
  id: string; kind: 'value' | 'area'; label: string; column: string; before: string; after: string;
  a: Box | null; b: Box | null; /** the row's label in each picture */ la?: Box | null; lb?: Box | null;
  /** read clearly in both pictures and backed by changed pixels */ sure: boolean;
}

const mid = (b: Box) => b.y + b.h / 2;
export const overlaps = (p: Box, q: Box) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
/** How much of `p` lies in `q`, 0 to 1. */
export function covered(p: Box, q: Box): number {
  const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, p.w * p.h) : 0;
}

/* ------------------------------------------------------------------ pixels */
/** Edge strength per row and per column: enough to line two screenshots up, and cheap. */
function profiles(p: Pixels): [Float64Array, Float64Array] {
  const rows = new Float64Array(p.h), cols = new Float64Array(p.w);
  const at = (x: number, y: number) => { const i = (y * p.w + x) * 4; return p.data[i] + p.data[i + 1] + p.data[i + 2]; };
  for (let y = 1; y < p.h; y++) for (let x = 1; x < p.w; x++) {
    const v = at(x, y);
    rows[y] += Math.abs(v - at(x, y - 1)); cols[x] += Math.abs(v - at(x - 1, y));
  }
  return [rows, cols];
}
function bestShift(a: Float64Array, b: Float64Array): number {
  const max = Math.floor(Math.min(a.length, b.length) / 4);
  let best = 0, low = Infinity;
  for (let s = -max; s <= max; s++) {
    let sum = 0, n = 0;
    for (let i = Math.max(0, -s); i < a.length && i + s < b.length; i++) { sum += Math.abs(a[i] - b[i + s]); n++; }
    const v = sum / Math.max(1, n);
    if (v < low || (v === low && Math.abs(s) < Math.abs(best))) { low = v; best = s; }
  }
  return best;
}

/** What each pixel of the first picture is: 0 the same, 1 changed, 2 not compared (ignored, or outside the second). */
export function changedPixels(a: Pixels, b: Pixels, by: Shift, ignore: Box[] = [], step = 1): { map: Uint8Array; changed: number; compared: number; ignored: number } {
  const map = new Uint8Array(a.w * a.h);
  let changed = 0, compared = 0, ignored = 0;
  for (const m of ignore) {
    const x2 = Math.min(a.w, Math.ceil(m.x + m.w)), y2 = Math.min(a.h, Math.ceil(m.y + m.h));
    for (let y = Math.max(0, Math.floor(m.y)); y < y2; y++) for (let x = Math.max(0, Math.floor(m.x)); x < x2; x++) if (!map[y * a.w + x]) { map[y * a.w + x] = 2; ignored++; }
  }
  for (let y = 0; y < a.h; y += step) for (let x = 0; x < a.w; x += step) {
    const at = y * a.w + x;
    if (map[at]) continue;
    const bx = x + by.x, yb = y + by.y;
    if (bx < 0 || yb < 0 || bx >= b.w || yb >= b.h) { map[at] = 2; continue; }
    const i = at * 4, j = (yb * b.w + bx) * 4;
    compared++;
    if (Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]) > 32) { map[at] = 1; changed++; }
  }
  return { map, changed, compared, ignored };
}

/** How far the second picture's content moved. Zero unless moving it clearly explains most of the difference. */
export function align(a: Pixels, b: Pixels): Shift {
  const none = { x: 0, y: 0 };
  const share = (s: Shift) => { const r = changedPixels(a, b, s, [], 2); return r.compared ? r.changed / r.compared : 1; };
  const still = share(none);
  if (still < 0.002) return none;
  const [ra, ca] = profiles(a), [rb, cb] = profiles(b);
  const s = { x: bestShift(ca, cb), y: bestShift(ra, rb) };
  return (s.x || s.y) && share(s) < still / 2 ? s : none;
}

/** The changed pixels gathered into boxes. Nothing is too small to count: one changed pixel makes a box. */
export function areas(map: Uint8Array, w: number, h: number, cell = 14): Box[] {
  const cw = Math.ceil(w / cell), ch = Math.ceil(h / cell);
  const box: (number[] | null)[] = new Array(cw * ch).fill(null);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (map[y * w + x] !== 1) continue;
    const k = Math.floor(y / cell) * cw + Math.floor(x / cell), b = box[k];
    if (b) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1); } else box[k] = [x, y, x + 1, y + 1];
  }
  const out: Box[] = [];
  for (let k = 0; k < box.length; k++) {
    if (!box[k]) continue;
    const r = [...box[k]!], todo = [k];
    box[k] = null;
    while (todo.length) {
      const q = todo.pop()!, qx = q % cw, qy = (q - qx) / cw;
      for (let y = Math.max(0, qy - 1); y <= Math.min(ch - 1, qy + 1); y++) for (let x = Math.max(0, qx - 1); x <= Math.min(cw - 1, qx + 1); x++) {
        const n = box[y * cw + x];
        if (!n) continue;
        r[0] = Math.min(r[0], n[0]); r[1] = Math.min(r[1], n[1]); r[2] = Math.max(r[2], n[2]); r[3] = Math.max(r[3], n[3]);
        box[y * cw + x] = null; todo.push(y * cw + x);
      }
    }
    out.push({ x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] });
  }
  return out.sort((p, q) => q.w * q.h - p.w * p.h);
}

/* ------------------------------------------------------------------ text */
/** Words as rows of cells. Rows go by height on the page, not by the reader's lines: it often reads a table column by
 *  column. A cell ends at a wide gap or after "Label:". */
export function toRows(words: Word[]): Row[] {
  const rows: Word[][] = [];
  for (const w of [...words].sort((p, q) => mid(p) - mid(q))) {
    const r = rows.find(ws => { const l = ws[0]; return Math.abs(mid(l) - mid(w)) < Math.max(l.h, w.h) * 0.45; });
    if (r) r.push(w); else rows.push([w]);
  }
  return rows.map(ws => {
    ws.sort((p, q) => p.x - q.x);
    const ch = ws.reduce((t, w) => t + w.w / Math.max(1, w.s.length), 0) / ws.length || 8;
    const cells: Cell[] = [];
    let end = -1e9, cut = true;
    for (const w of ws) {
      const c = cells[cells.length - 1];
      if (cut || w.x - end > ch * 1.8) cells.push({ s: w.s, x: w.x, y: w.y, w: w.w, h: w.h, c: w.c });
      else {
        const x2 = Math.max(c.x + c.w, w.x + w.w), y2 = Math.max(c.y + c.h, w.y + w.h);
        c.s += ` ${w.s}`; c.y = Math.min(c.y, w.y); c.w = x2 - c.x; c.h = y2 - c.y; c.c = Math.min(c.c, w.c);
      }
      end = w.x + w.w; cut = /[^\d]:$/.test(w.s);
    }
    const y = Math.min(...cells.map(c => c.y));
    return { cells, y, h: Math.max(...cells.map(c => c.y + c.h)) - y };
  }).sort((p, q) => p.y - q.y);
}

/** A label to look a row up by: letter case, spaces and the characters most often misread for each other don't count. */
const key = (s: string) => s.toLowerCase().replace(/[\s:|]+/g, '').replace(/[li!]/g, '1').replace(/o/g, '0');
const same = (p: string, q: string) => p.replace(/\s+/g, ' ').trim() === q.replace(/\s+/g, ' ').trim();
const CLEAR = 75;

/** The heading over a cell: from the top row of the block of rows with as many cells, if it holds no numbers. */
function heading(rows: Row[], r: number, i: number): string {
  let top = r;
  while (top > 0 && rows[top - 1].cells.length === rows[r].cells.length && rows[top].y - rows[top - 1].y < rows[r].h * 5) top--;
  return top < r && rows[top].cells.length > 1 && rows[top].cells.every(c => !/\d/.test(c.s) && !/:$/.test(c.s)) ? rows[top].cells[i].s : '';
}

/** Values that differ between two pictures' texts. `moved` says whether the pixels of a box changed (null: can't tell).
 *  Rows are matched by their label, so text that only moved is not a change. A label found twice is not guessed at. */
export function valueChanges(wa: Word[], wb: Word[], moved: (a: Box | null, b: Box | null) => boolean | null = () => null): Finding[] {
  const A = toRows(wa), B = toRows(wb), out: Finding[] = [];
  const byKey = (rows: Row[]) => { const m = new Map<string, number[]>(); rows.forEach((r, i) => { const k = key(r.cells[0].s); m.set(k, [...(m.get(k) ?? []), i]); }); return m; };
  const ka = byKey(A), kb = byKey(B);
  const usedA = new Set<number>(), usedB = new Set<number>();
  const add = (f: Omit<Finding, 'id' | 'kind' | 'sure'>, clear: boolean) => {
    const px = moved(f.a, f.b);
    /* the same pixels can't hold another text: it was only read differently */
    if (px === false) return;
    out.push({ id: `v${out.length + 1}`, kind: 'value', ...f, sure: clear && px === true });
  };
  const box = (c: Cell | undefined): Box | null => (c ? { x: c.x, y: c.y, w: c.w, h: c.h } : null);
  const pair = (i: number, j: number) => {
    usedA.add(i); usedB.add(j);
    const ca = A[i].cells, cb = B[j].cells, name = cb[0].s.replace(/:$/, '');
    const even = ca.length === cb.length;
    for (let n = 1; n < Math.max(ca.length, cb.length); n++) {
      const p = ca[n], q = cb[n];
      if (p && q && same(p.s, q.s)) continue;
      add({ label: name, column: p && q ? heading(B, j, n) : '', before: p?.s ?? '', after: q?.s ?? '', a: box(p), b: box(q), la: box(ca[0]), lb: box(cb[0]) },
        even && Math.min(p?.c ?? 0, q?.c ?? 0, ca[0].c, cb[0].c) >= CLEAR);
    }
  };
  for (const [k, ia] of ka) { const ib = kb.get(k); if (k && ib && ia.length === 1 && ib.length === 1) pair(ia[0], ib[0]); }
  /* the same line twice in both pictures, in the same order: nothing to say; otherwise each is matched by all its text */
  const line = (r: Row) => r.cells.map(c => c.s).join(' ');
  for (let i = 0; i < A.length; i++) {
    if (usedA.has(i)) continue;
    const j = B.findIndex((r, n) => !usedB.has(n) && key(line(r)) === key(line(A[i])));
    if (j >= 0) { usedA.add(i); usedB.add(j); }
  }
  /* what is left: a line with at least half its words the same is that line, changed; if two fit equally, neither */
  for (let i = 0; i < A.length; i++) {
    if (usedA.has(i)) continue;
    const ta = line(A[i]).split(/\s+/);
    let best = -1, top = 0, tie = false;
    for (let j = 0; j < B.length; j++) {
      if (usedB.has(j)) continue;
      const tb = line(B[j]).split(/\s+/);
      if (tb.length !== ta.length || ta.length < 2) continue;
      const n = ta.filter((t, k) => t === tb[k]).length;
      if (n * 2 >= ta.length && n > top) { top = n; best = j; tie = false; } else if (n === top && n) tie = true;
    }
    if (best < 0 || tie) continue;
    usedA.add(i); usedB.add(best);
    const tb = line(B[best]).split(/\s+/), diff = ta.map((t, k) => t !== tb[k]);
    const whole = (r: Row): Box => { const x = r.cells[0].x, e = r.cells[r.cells.length - 1]; return { x, y: r.y, w: e.x + e.w - x, h: r.h }; };
    add({ label: ta.filter((_, k) => !diff[k]).join(' '), column: '', before: ta.filter((_, k) => diff[k]).join(' '), after: tb.filter((_, k) => diff[k]).join(' '), a: whole(A[i]), b: whole(B[best]) }, false);
  }
  /* lines in one picture only: worth a look, never certain (the reader may have missed them) */
  const alone = (r: Row, first: boolean) => {
    const c = r.cells.filter(x => /[\p{L}\p{N}]{2}/u.test(x.s));
    if (!c.length || Math.max(...c.map(x => x.c)) < 60) return;
    const b = { x: r.cells[0].x, y: r.y, w: r.cells[r.cells.length - 1].x + r.cells[r.cells.length - 1].w - r.cells[0].x, h: r.h };
    add({ label: '', column: '', before: first ? line(r) : '', after: first ? '' : line(r), a: first ? b : null, b: first ? null : b }, false);
  };
  A.forEach((r, i) => { if (!usedA.has(i)) alone(r, true); });
  B.forEach((r, i) => { if (!usedB.has(i)) alone(r, false); });
  return out;
}

export interface Result { by: Shift; share: number; ignored: number; map: Uint8Array; finds: Finding[]; /** why the pixels can't be trusted, or '' */ doubt: string }

/** Everything at once. `by` given: lined up by hand. `sameShape` false: the pictures can't lie on each other. */
export function compare(a: Pixels, b: Pixels, wa: Word[] | null, wb: Word[] | null, ignore: Box[] = [], by?: Shift, sameShape = true): Result {
  const s = by ?? align(a, b);
  const d = changedPixels(a, b, s, ignore);
  const share = d.compared ? d.changed / d.compared : 0;
  const doubt = !sameShape ? 'These pictures have different shapes, so only their text is compared.'
    : !d.compared ? 'Nothing left to compare.'
    : share > 0.5 ? 'Most of the picture is different, so the areas are not reliable. Check each value.' : '';
  const pad = 3;
  const hit = (bx: Box) => {
    for (let y = Math.max(0, Math.floor(bx.y - pad)); y < Math.min(a.h, bx.y + bx.h + pad); y++) for (let x = Math.max(0, Math.floor(bx.x - pad)); x < Math.min(a.w, bx.x + bx.w + pad); x++) if (d.map[y * a.w + x] === 1) return true;
    return false;
  };
  const toA = (bx: Box): Box => ({ ...bx, x: bx.x - s.x, y: bx.y - s.y });
  const moved = (p: Box | null, q: Box | null) => (doubt ? null : (p ? hit(p) : false) || (q ? hit(toA(q)) : false));
  const hidden = (f: Finding) => ignore.some(m => (f.a && covered(f.a, m) > 0.5) || (f.b && covered(toA(f.b), m) > 0.5));
  const finds = wa && wb ? valueChanges(wa, wb, moved).filter(f => !hidden(f)) : [];
  if (!doubt) {
    const told = finds.flatMap(f => [f.a, f.b && toA(f.b)]).filter((x): x is Box => !!x).map(t => ({ x: t.x - 6, y: t.y - 6, w: t.w + 12, h: t.h + 12 }));
    areas(d.map, a.w, a.h).filter(r => !told.some(t => covered(r, t) > 0.6)).slice(0, 40)
      .forEach((r, i) => finds.push({ id: `a${i + 1}`, kind: 'area', label: '', column: '', before: '', after: '', a: r, b: { ...r, x: r.x + s.x, y: r.y + s.y }, sure: false }));
  }
  return { by: s, share, ignored: d.ignored / (a.w * a.h), map: d.map, finds, doubt };
}
