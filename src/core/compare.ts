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
  /** what it was found as: the same change found again, after an area is ignored or by another comparison, has the same */ key: string;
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

/** What each pixel of the first picture is: 0 the same, 1 changed, 2 ignored, 3 outside the second picture. */
export function changedPixels(a: Pixels, b: Pixels, by: Shift, ignore: Box[] = [], step = 1): { map: Uint8Array; changed: number; compared: number; ignored: number } {
  const map = new Uint8Array(a.w * a.h);
  let changed = 0, compared = 0, ignored = 0;
  /* most pixels are exactly the same: a whole one is compared at once, and its colours only when it differs */
  const whole = (p: Pixels) => (p.data.byteOffset % 4 ? null : new Uint32Array(p.data.buffer, p.data.byteOffset, p.data.length >> 2));
  const wa = whole(a), wb = whole(b);
  for (const m of ignore) {
    const x2 = Math.min(a.w, Math.ceil(m.x + m.w)), y2 = Math.min(a.h, Math.ceil(m.y + m.h));
    for (let y = Math.max(0, Math.floor(m.y)); y < y2; y++) for (let x = Math.max(0, Math.floor(m.x)); x < x2; x++) if (!map[y * a.w + x]) { map[y * a.w + x] = 2; ignored++; }
  }
  for (let y = 0; y < a.h; y += step) for (let x = 0; x < a.w; x += step) {
    const at = y * a.w + x;
    if (map[at]) continue;
    const bx = x + by.x, yb = y + by.y;
    if (bx < 0 || yb < 0 || bx >= b.w || yb >= b.h) { map[at] = 3; continue; }
    compared++;
    if (wa && wb && wa[at] === wb[yb * b.w + bx]) continue;
    const i = at * 4, j = (yb * b.w + bx) * 4;
    if (Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + 1] - b.data[j + 1]) + Math.abs(a.data[i + 2] - b.data[j + 2]) > 32) { map[at] = 1; changed++; }
  }
  return { map, changed, compared, ignored };
}

/** How far the second picture's content moved. Zero unless moving it clearly explains most of the difference. What a move
 *  pushes out of the other picture counts against it: sliding a change out of sight does not explain it. */
export function align(a: Pixels, b: Pixels): Shift {
  const none = { x: 0, y: 0 };
  const edge = (p: Pixels, x: number, y: number) => { if (!x) return false; const i = (y * p.w + x) * 4; return Math.abs(p.data[i] - p.data[i - 4]) + Math.abs(p.data[i + 1] - p.data[i - 3]) + Math.abs(p.data[i + 2] - p.data[i - 2]) > 96; };
  const lost = (p: Pixels, q: Pixels, s: Shift) => {
    let n = 0;
    for (let y = 0; y < p.h; y += 2) { const out = y + s.y < 0 || y + s.y >= q.h; for (let x = 0; x < p.w; x += 2) { if (!out && x + s.x >= 0 && x + s.x < q.w) { if (s.x <= 0) break; x = Math.max(x, q.w - s.x - 2); continue; } if (edge(p, x, y)) n++; } }
    return n;
  };
  const cost = (s: Shift) => changedPixels(a, b, s, [], 2).changed + (s.x || s.y ? lost(a, b, s) + lost(b, a, { x: -s.x, y: -s.y }) : 0);
  const still = cost(none);
  if (still < (a.w * a.h) / 4 * 0.002) return none;
  const [ra, ca] = profiles(a), [rb, cb] = profiles(b);
  const x = bestShift(ca, cb), y = bestShift(ra, rb);
  let best = none, low = still / 2;
  /* each direction has to earn its place */
  for (const s of [{ x: 0, y }, { x, y: 0 }, { x, y }]) { if (!s.x && !s.y) continue; const c = cost(s); if (c < low * (s.x && s.y && best !== none ? 0.8 : 1)) { low = c; best = s; } }
  return best;
}

/** Whether two boxes show the same thing: 0 when they do, about 0.1 when a character differs. Null: can't tell (another
 *  theme, or too big to be a value). Each is compared with itself wherever it stands, so text a wider column pushed
 *  aside is the same text. Blurred a little: the same text drawn half a pixel lower must not look like other text. */
export function apart(a: Pixels, b: Pixels, p: Box, q: Box): number | null {
  const H = Math.ceil(Math.max(p.h, q.h)) + 4, W = Math.ceil(Math.max(p.w, q.w)) + 4;
  if (W * H > 60_000 || W < 5 || H < 5) return null;
  const cut = (s: Pixels, bx: Box) => {
    const raw = new Float32Array(W * H), x0 = Math.floor(bx.x) - 2, y0 = Math.floor(bx.y) - 2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (Math.min(s.h - 1, Math.max(0, y0 + y)) * s.w + Math.min(s.w - 1, Math.max(0, x0 + x))) * 4; raw[y * W + x] = s.data[i] * 0.3 + s.data[i + 1] * 0.59 + s.data[i + 2] * 0.11; }
    const back = Float32Array.from(raw).sort()[raw.length >> 1];
    let span = 1;
    for (const v of raw) span = Math.max(span, Math.abs(v - back));
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let t = 0; for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) t += raw[Math.min(H - 1, Math.max(0, y + j)) * W + Math.min(W - 1, Math.max(0, x + k))]; out[y * W + x] = t / 9; }
    return { out, back, span };
  };
  const A = cut(a, p), B = cut(b, q);
  if (Math.abs(A.back - B.back) > 60) return null;
  /* the same text only fainter or darker (the title bar of a window that lost the focus) is the same text */
  if (Math.min(A.span, B.span) > 40 && Math.max(A.span, B.span) > 1.25 * Math.min(A.span, B.span)) {
    const f = A.span / B.span;
    for (let i = 0; i < B.out.length; i++) B.out[i] = A.back + (B.out[i] - B.back) * f;
    B.span = A.span;
  }
  const span = Math.max(A.span, B.span), k = Math.max(4, Math.round(H * 0.45));
  let best = Infinity;
  const col = new Float32Array(W);
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const y1 = Math.max(0, -dy), y2 = Math.min(H, H - dy), x1 = Math.max(0, -dx), x2 = Math.min(W, W - dx), n = Math.min(k, x2 - x1);
    let run = 0, worst = 0;
    for (let x = x1; x < x2; x++) {
      let t = 0;
      for (let y = y1; y < y2; y++) t += Math.abs(A.out[(y + dy) * W + x + dx] - B.out[y * W + x]);
      col[x] = t / (y2 - y1); run += col[x];
      if (x - x1 >= n) run -= col[x - n];
      if (x - x1 >= n - 1) worst = Math.max(worst, run / n);
    }
    best = Math.min(best, worst);
  }
  return best / span;
}
/* measured on 1,600 pairs of rendered text (11 to 16 px, 100 to 150%, light and dark): the same text stays under the
   first unless it was drawn at another part of a pixel; over the second is always another text */
const SAME = 0.03, OTHER = 0.075;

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
function heads(rows: Row[], r: number): string[] | null {
  let top = r;
  while (top > 0 && rows[top - 1].cells.length === rows[r].cells.length && rows[top].y - rows[top - 1].y < rows[r].h * 5) top--;
  return top < r && rows[top].cells.length > 1 && rows[top].cells.every(c => !/\d/.test(c.s) && !/:$/.test(c.s)) ? rows[top].cells.map(c => c.s) : null;
}
/** The words right above a cell ("CPU load" over "23%"), for a value whose row has no label. Another value of the same
 *  column is not a name for it ("up: up → down"). A text that column holds more than once may be one too: then no name at
 *  all, as what stands higher up belongs to something else. */
function above(rows: Row[], r: number, c: Cell, values: string[]): string {
  const over = (x: Cell) => x.x < c.x + c.w && c.x < x.x + x.w;
  const often = (s: string) => rows.filter(row => row.cells.some(x => over(x) && same(x.s, s))).length > 1;
  for (let i = r - 1; i >= 0 && rows[r].y - rows[i].y < rows[r].h * 6; i--) {
    const u = rows[i].cells.find(over);
    if (u && values.some(v => same(v, u.s))) continue;
    if (u) return !often(u.s) && /\p{L}{2}/u.test(u.s) ? u.s.replace(/:$/, '') : '';
  }
  return '';
}

export type Seen = 'same' | 'changed' | 'maybe';
/** Values that differ between two pictures' texts. `look` says what the pixels of a value show (either box can be null:
 *  text in one picture only). Rows are matched by label, then by their order between rows that matched, so text that only
 *  moved is not a change, and a label misread in one picture still finds its row. */
export function valueChanges(wa: Word[], wb: Word[], look: (a: Box | null, b: Box | null) => Seen = () => 'maybe'): Finding[] {
  const A = toRows(wa), B = toRows(wb), out: Finding[] = [];
  const byKey = (rows: Row[]) => { const m = new Map<string, number[]>(); rows.forEach((r, i) => { const k = key(r.cells[0].s); m.set(k, [...(m.get(k) ?? []), i]); }); return m; };
  const to = new Map<number, number>(), usedB = new Set<number>();
  const join = (i: number, j: number) => { to.set(i, j); usedB.add(j); };
  const box = (c: Cell | undefined): Box | null => (c ? { x: c.x, y: c.y, w: c.w, h: c.h } : null);
  const line = (r: Row) => r.cells.map(c => c.s).join(' ');
  const whole = (r: Row): Box => { const x = r.cells[0].x, e = r.cells[r.cells.length - 1]; return { x, y: r.y, w: e.x + e.w - x, h: r.h }; };
  const add = (f: Omit<Finding, 'id' | 'kind' | 'sure' | 'key'>, clear: boolean) => {
    const px = look(f.a, f.b);
    /* the same pixels can't hold another text: it was only read differently */
    if (px === 'same') return;
    const at = (b: Box | null) => (b ? `${Math.round(b.x)},${Math.round(b.y)}` : '');
    out.push({ id: `v${out.length + 1}`, kind: 'value', ...f, sure: clear && px === 'changed', key: ['v', f.label, f.column, f.before, f.after, at(f.a), at(f.b)].join('|') });
  };

  const ka = byKey(A), kb = byKey(B);
  for (const [k, ia] of ka) { const ib = kb.get(k); if (k && ib && ia.length === 1 && ib.length === 1) join(ia[0], ib[0]); }
  for (let i = 0; i < A.length; i++) {
    if (to.has(i)) continue;
    const l = key(line(A[i])), j = B.findIndex((r, n) => !usedB.has(n) && key(line(r)) === l);
    /* a line found twice is matched only where the order around it agrees (below) */
    if (j >= 0 && B.filter(r => key(line(r)) === l).length === 1 && A.filter(r => key(line(r)) === l).length === 1) join(i, j);
  }
  /* between two rows that matched, as many rows in one picture as in the other: the same rows, in order, if they look
     alike. Order is asked of matched rows that agree with each other only (a moved window has its own order) */
  const like = (i: number, j: number) => {
    const p = A[i].cells, q = B[j].cells;
    if (p.length !== q.length) return false;
    /* by the text, or by the pixels where the text was read differently */
    const n = p.filter((c, k) => same(c.s, q[k].s) || look(box(c), box(q[k])) === 'same').length;
    return n * 2 >= p.length;
  };
  const marks = [[-1, -1], ...[...to].sort((p, q) => p[0] - q[0]), [A.length, B.length]];
  for (let m = 1; m < marks.length; m++) {
    const [i0, j0] = marks[m - 1], [i1, j1] = marks[m];
    if (j1 <= j0) continue;
    if (i1 - i0 === j1 - j0) { for (let d = 1; d < i1 - i0; d++) if (!usedB.has(j0 + d) && !to.has(i0 + d) && like(i0 + d, j0 + d)) join(i0 + d, j0 + d); continue; }
    /* lines came or went in between: match on from each end */
    for (let i = i0 + 1, j = j0 + 1; i0 >= 0 && i < i1 && j < j1 && !usedB.has(j) && like(i, j); i++, j++) join(i, j);
    for (let i = i1 - 1, j = j1 - 1; i1 < A.length && i > i0 && j > j0 && !to.has(i) && !usedB.has(j) && like(i, j); i--, j--) join(i, j);
  }

  for (const [i, j] of [...to].sort((p, q) => p[0] - q[0])) {
    const ca = A[i].cells, cb = B[j].cells, first = same(ca[0].s, cb[0].s) || look(box(ca[0]), box(cb[0])) === 'same';
    /* the better read of the two names the row */
    const best = first && ca[0].c > cb[0].c ? ca[0] : cb[0];
    const label = /\p{L}/u.test(best.s) || ca.length > 2 || /:$/.test(best.s) ? best.s.replace(/:$/, '') : '';
    const la = box(ca[0]), lb = box(cb[0]), ha = heads(A, i), hb = heads(B, j);
    let pairs: [Cell | undefined, Cell | undefined, string][];
    if (ca.length === cb.length) pairs = ca.map((c, n) => [c, cb[n], n && hb ? hb[n] : '']);
    else {
      /* a column came or went: by heading where both have one, else by the place in the row */
      const left = new Set(cb.slice(1));
      pairs = ca.slice(1).map((c, n) => {
        const q = [...left].find(x => (ha && hb ? hb[cb.indexOf(x)] === ha[n + 1] : Math.abs(x.x - cb[0].x - (c.x - ca[0].x)) < Math.max(8, c.h)));
        if (q) left.delete(q);
        return [c, q, ha ? ha[n + 1] : ''];
      });
      for (const q of left) pairs.push([undefined, q, hb ? hb[cb.indexOf(q)] : '']);
      if (!first) pairs.unshift([ca[0], cb[0], '']);
    }
    for (const [p, q, column] of pairs) {
      if (p && q && (same(p.s, q.s) || (p === ca[0] && first))) continue;
      /* a value is never the name of its own row */
      const named = p !== ca[0] && !!label && !same(label, p?.s ?? '') && !same(label, q?.s ?? '');
      const name = named ? label : above(B, j, q ?? cb[0], [p?.s ?? '', q?.s ?? '']);
      add({ label: name, column: named ? column : '', before: p?.s ?? '', after: q?.s ?? '', a: box(p), b: box(q), la: named ? la : null, lb: named ? lb : null },
        !!p && !!q && ca.length === cb.length && same(ca[0].s, cb[0].s) && Math.min(p.c, q.c) >= CLEAR && best.c >= CLEAR);
    }
  }

  /* what is left: a line with at least half its words the same is that line, changed; if two fit equally, neither */
  for (let i = 0; i < A.length; i++) {
    if (to.has(i)) continue;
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
    join(i, best);
    const tb = line(B[best]).split(/\s+/), diff = ta.map((t, k) => t !== tb[k]);
    add({ label: ta.filter((_, k) => !diff[k]).join(' '), column: '', before: ta.filter((_, k) => diff[k]).join(' '), after: tb.filter((_, k) => diff[k]).join(' '), a: whole(A[i]), b: whole(B[best]) }, false);
  }
  /* lines in one picture only: worth a look, never certain (the reader may have missed them) */
  const alone = (r: Row, first: boolean) => {
    const c = r.cells.filter(x => /[\p{L}\p{N}]{2}/u.test(x.s));
    if (!c.length || Math.max(...c.map(x => x.c)) < 60) return;
    add({ label: '', column: '', before: first ? line(r) : '', after: first ? '' : line(r), a: first ? whole(r) : null, b: first ? null : whole(r) }, false);
  };
  A.forEach((r, i) => { if (!to.has(i)) alone(r, true); });
  B.forEach((r, i) => { if (!usedB.has(i)) alone(r, false); });
  return out;
}

/** Whether an area only got fainter or darker: one straight line takes every colour of the first picture to the second's.
 *  A light that went from green to red or to grey is not that. It has to hold in each small part: over the whole area one
 *  other digit or a line gone from a chart would not count. */
export function faded(a: Pixels, b: Pixels, r: Box, by: Shift): boolean {
  let n = 0, sa = 0, sb = 0, aa = 0, ab = 0, bb = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const i = (y * a.w + x) * 4, j = ((y + by.y) * b.w + x + by.x) * 4;
    if (x + by.x < 0 || x + by.x >= b.w || y + by.y < 0 || y + by.y >= b.h) return false;
    for (let c = 0; c < 3; c++) { const p = a.data[i + c], q = b.data[j + c]; n++; sa += p; sb += q; aa += p * p; ab += p * q; bb += q * q; }
  }
  const va = aa / n - (sa / n) ** 2, vb = bb / n - (sb / n) ** 2, cov = ab / n - (sa / n) * (sb / n);
  /* one flat colour: a step in brightness. White that went black is something put there */
  if (va < 4) return vb < 4 && Math.abs(sa - sb) / n < 48;
  if (cov <= 0 || vb - (cov * cov) / va >= Math.max(16, vb * 0.03)) return false;
  const k = cov / va;
  /* next to nothing of it is left: that is gone, not fainter */
  if (k < 0.12) return false;
  const m = sb / n - k * sa / n;
  for (let y = r.y; y < r.y + r.h; y += 4) for (let x = r.x; x < r.x + r.w; x += 4) {
    let off = 0, seen = 0;
    for (let v = y; v < Math.min(y + 8, r.y + r.h); v++) for (let u = x; u < Math.min(x + 8, r.x + r.w); u++) {
      const i = (v * a.w + u) * 4, j = ((v + by.y) * b.w + u + by.x) * 4;
      for (let c = 0; c < 3; c++) { off += (b.data[j + c] - k * a.data[i + c] - m) ** 2; seen++; }
    }
    if (off > seen * PART * PART) return false;
  }
  return true;
}
/** The most a small part may be off that line: pure fades stay under 5 (text edges), a pale row or a thin line is 6 to 9. */
const PART = 5;
/** Whether nothing stands in a part of a picture: every row of it is one colour. */
function plain(p: Pixels, r: Box): boolean {
  if (r.x < 0 || r.y < 0 || r.x + r.w > p.w || r.y + r.h > p.h) return false;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x + 1; x < r.x + r.w; x++) {
    const i = (y * p.w + x) * 4, j = (y * p.w + r.x) * 4;
    for (let c = 0; c < 3; c++) if (Math.abs(p.data[i + c] - p.data[j + c]) > 8) return false;
  }
  return true;
}
/** Areas that only got fainter or darker and stand on one line with nothing between them are one card: the title and the
 *  buttons of a window that lost the focus. Lights or buttons that stayed as they were in between keep them apart. */
export function lines(list: Box[], fade: (b: Box) => boolean, empty: (gap: Box) => boolean): { box: Box; faded: number }[] {
  const all = list.map((box, i) => ({ i, box: { ...box }, faded: fade(box) ? 1 : 0 }));
  const out = all.filter(o => !o.faded);
  for (const o of all.filter(x => x.faded).sort((p, q) => p.box.x - q.box.x)) {
    const at = out.filter(x => x.faded).reverse().find(x => {
      const p = x.box, q = o.box, y = Math.max(p.y, q.y), h = Math.min(p.y + p.h, q.y + q.h) - y, w = q.x - p.x - p.w;
      return h >= Math.min(p.h, q.h) / 2 && Math.max(p.h, q.h) < 64 && (w <= 0 || empty({ x: p.x + p.w, y, w, h }));
    });
    if (!at) { out.push(o); continue; }
    const p = at.box, q = o.box, x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
    at.box = { x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y };
    at.faded++;
    at.i = Math.min(at.i, o.i);
  }
  return out.sort((p, q) => p.i - q.i);
}

/** A window opened (or closed) over the picture: four straight edges that one picture has and the other has not, inside a
 *  changed area. `top`: which picture has it. A table whose values changed has no such edges, nor has a soft shadow. */
export function popups(a: Pixels, b: Pixels, by: Shift, list: Box[]): { box: Box; top: 'a' | 'b' }[] {
  const step = (p: Pixels, x: number, y: number, dx: number, dy: number) => {
    const u = x - dx, v = y - dy;
    if (u < 0 || v < 0 || x >= p.w || y >= p.h) return 0;
    const i = (y * p.w + x) * 4, j = (v * p.w + u) * 4;
    return Math.abs(p.data[i] - p.data[j]) + Math.abs(p.data[i + 1] - p.data[j + 1]) + Math.abs(p.data[i + 2] - p.data[j + 2]);
  };
  const find = (r: Box, second: boolean): Box | null => {
    const edge = (x: number, y: number, dx: number, dy: number) => { const ea = step(a, x, y, dx, dy), eb = step(b, x + by.x, y + by.y, dx, dy); const [on, off] = second ? [eb, ea] : [ea, eb]; return on <= 12 ? 0 : off <= 12 ? 2 : 1; };
    /* the longest stretch of edge along each line, as [from, to], most of it new: text under it may have edges there too */
    const runs = (n: number, len: number, at: (line: number, i: number) => number) => Array.from({ length: n }, (_, l): [number, number] => {
      let best: [number, number] = [0, 0], from = -1, last = -9, fresh = 0;
      for (let i = 0; i < len; i++) { const e = at(l, i); if (!e) continue; if (i - last > 4) { from = i; fresh = 0; } last = i; if (e === 2) fresh++; if (i - from > best[1] - best[0] && fresh > (i - from) * 0.6) best = [from, i]; }
      return best;
    });
    const cols = runs(r.w, r.h, (l, i) => edge(r.x + l, r.y + i, 1, 0)), rows = runs(r.h, r.w, (l, i) => edge(r.x + i, r.y + l, 0, 1));
    const long = (q: [number, number]) => q[1] - q[0];
    const tall = Math.max(...cols.map(long)), wide = Math.max(...rows.map(long));
    if (tall < 50 || wide < 100) return null;
    const L = cols.findIndex(q => long(q) > tall * 0.9), R = cols.findLastIndex(q => long(q) > tall * 0.9), T = rows.findIndex(q => long(q) > wide * 0.9), B = rows.findLastIndex(q => long(q) > wide * 0.9);
    /* the sides meet: each is about as long as the others are apart */
    if (R - L < 100 || B - T < 50 || tall < (B - T) * 0.7 || tall > (B - T) * 1.1 || wide < (R - L) * 0.7 || wide > (R - L) * 1.1) return null;
    return { x: r.x + L, y: r.y + T, w: R - L, h: B - T };
  };
  return list.filter(r => r.w >= 100 && r.h >= 50).slice(0, 4).flatMap(r => {
    const inA = find(r, false), inB = find(r, true);
    return !!inA === !!inB ? [] : [{ box: (inA ?? inB)!, top: inA ? 'a' as const : 'b' as const }];
  });
}

const MOST = 40;
export interface Result { by: Shift; share: number; ignored: number; map: Uint8Array; finds: Finding[]; /** changed areas not listed: only the largest are */ more: number; /** why the pixels can't be trusted, or '' */ doubt: string }

/** Everything at once. `by` given: lined up by hand. `sameShape` false: the pictures can't lie on each other. `scaled`:
 *  one was brought to the other's size, so its pixels are not its own. */
export function compare(a: Pixels, b: Pixels, wa: Word[] | null, wb: Word[] | null, ignore: Box[] = [], by?: Shift, sameShape = true, scaled = false): Result {
  const s = by ?? align(a, b);
  const d = changedPixels(a, b, s, ignore);
  const share = d.compared ? d.changed / d.compared : 0;
  const doubt = !sameShape ? 'These pictures have different shapes, so only their text is compared.'
    : !d.compared ? 'Nothing left to compare.'
    : share > 0.5 ? 'Most of the picture is different, so the areas are not reliable. Check each value.' : '';
  const toA = (bx: Box): Box => ({ ...bx, x: bx.x - s.x, y: bx.y - s.y });
  /* text in one picture only: the same place in the other says whether it was just not read there */
  const alone = (bx: Box): Seen => {
    let n = 0, out = 0, hit = false;
    for (let y = Math.floor(bx.y) - 3; y < bx.y + bx.h + 3; y++) for (let x = Math.floor(bx.x) - 3; x < bx.x + bx.w + 3; x++) {
      n++;
      const v = y < 0 || x < 0 || y >= a.h || x >= a.w ? 3 : d.map[y * a.w + x];
      if (v === 3) out++; else if (v === 1) hit = true;
    }
    return hit || out * 3 > n ? 'maybe' : 'same';
  };
  const look = (p: Box | null, q: Box | null): Seen => {
    if (!p || !q) return doubt ? 'maybe' : alone(p ?? toA(q!));
    const v = apart(a, b, p, q);
    /* pictures of other shapes or sizes were never the same pixels, however alike */
    if (v === null || !sameShape) return 'maybe';
    /* text that stands where it stood was drawn at the same part of a pixel, so less of a difference is enough */
    const still = Math.abs(q.x - p.x - s.x) < 1.5 && Math.abs(q.y - p.y - s.y) < 1.5;
    return v < SAME ? 'same' : scaled ? 'maybe' : v > (still && !doubt ? SAME : OTHER) ? 'changed' : 'maybe';
  };
  const hidden = (f: Finding) => ignore.some(m => (f.a && covered(f.a, m) > 0.5) || (f.b && covered(toA(f.b), m) > 0.5));
  let more = 0;
  /* what a window covers did not change: its own text is new (or gone), and what is under it is left out */
  const over = doubt || !sameShape ? [] : popups(a, b, s, areas(d.map, a.w, a.h));
  const under = (w: Box, second: boolean) => over.some(o => overlaps(second ? toA(w) : w, { x: o.box.x - 6, y: o.box.y - 2, w: o.box.w + 12, h: o.box.h + 4 }));
  /* text that only got fainter or darker (a title bar that lost the focus) was read wrong, not changed: no text card, and
     its area is left to the "only fainter or darker" card below */
  const dimmed = (f: Finding) => {
    if (doubt || !sameShape || !f.a || !f.b) return false;
    const x = Math.max(0, Math.floor(f.a.x) - 2), y = Math.max(0, Math.floor(f.a.y) - 2);
    const w = Math.min(a.w, Math.ceil(f.a.x + f.a.w) + 2) - x, h = Math.min(a.h, Math.ceil(f.a.y + f.a.h) + 2) - y;
    return w > 2 && h > 2 && faded(a, b, { x, y, w, h }, s);
  };
  const finds = wa && wb ? valueChanges(wa.filter(w => !under(w, false)), wb.filter(w => !under(w, true)), look).filter(f => !hidden(f) && !dimmed(f)) : [];
  if (wa && wb) finds.unshift(...over.flatMap((o, n) => toRows((o.top === 'a' ? wa : wb).filter(w => covered(o.top === 'a' ? w : toA(w), o.box) > 0.5)).flatMap((r, i): Finding[] => {
    const cells = r.cells.filter(c => /[\p{L}\p{N}]{2}/u.test(c.s));
    if (!cells.length) return [];
    const text = r.cells.map(c => c.s).join(' '), x = r.cells[0].x, e = r.cells[r.cells.length - 1], at = { x, y: r.y, w: e.x + e.w - x, h: r.h }, gone = o.top === 'a';
    return [{ id: `w${n}-${i}`, kind: 'value', label: '', column: '', before: gone ? text : '', after: gone ? '' : text, a: gone ? at : null, b: gone ? null : at, sure: Math.min(...cells.map(c => c.c)) >= CLEAR, key: ['w', text, Math.round(x), Math.round(r.y)].join('|') }];
  })).filter(f => !hidden(f)));
  if (!doubt) {
    const told = finds.flatMap(f => [f.a, f.b && toA(f.b)]).filter((x): x is Box => !!x).map(t => ({ x: t.x - 6, y: t.y - 6, w: t.w + 12, h: t.h + 12 }));
    const rest = lines(areas(d.map, a.w, a.h).filter(r => !told.some(t => covered(r, t) > 0.6)), r => faded(a, b, r, s), g => plain(a, g) && plain(b, { ...g, x: g.x + s.x, y: g.y + s.y }));
    more = Math.max(0, rest.length - MOST);
    rest.slice(0, MOST).forEach(({ box: r, faded: f }, i) => finds.push({ id: `a${i + 1}`, kind: 'area', label: over.some(o => covered(o.box, r) > 0.9) ? (over.find(o => covered(o.box, r) > 0.9)?.top === 'b' ? 'A window opened here' : 'A window closed here') : f > 1 ? `${f} places, only fainter or darker` : f ? 'Only fainter or darker' : '', column: '', before: '', after: '', a: r, b: { ...r, x: r.x + s.x, y: r.y + s.y }, sure: false, key: `a|${r.x},${r.y},${r.w},${r.h}` }));
  }
  return { by: s, share, ignored: d.ignored / (a.w * a.h), map: d.map, finds, more, doubt };
}
