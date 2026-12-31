// Mermaid flowcharts ("graph TD" / "flowchart LR") into a TopoDraw drawing: boxes and links you
// can then move and edit. Only flowcharts; other Mermaid diagram kinds are reported, not guessed.
import { uid, type DBox, type DLink, type DPage, type Shape } from './model';
import type { DPage as _P } from './model';
export interface Clip { kind: 'pdfbrick-drawing'; page: _P; from?: string }

export interface MNode { id: string; label: string; shape: Shape }
export interface MEdge { a: string; b: string; label?: string; dash?: '' | 'dot'; arrow: '' | 'to' | 'both'; thick?: boolean }
export interface MGraph { dir: 'TD' | 'LR' | 'BT' | 'RL'; nodes: MNode[]; edges: MEdge[] }

export const looksLikeMermaid = (t: string) => /^\s*(?:%%[^\n]*\n\s*)*(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i.test(t);

// ids may hold - and . (web-1, db.main), as long as the - does not start a link (-->, -.->)
const NODE = /\s*([\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?![-.>=]))*)\s*(\(\(.*?\)\)|\[\(.*?\)\]|\(\[.*?\]\)|\[\[.*?\]\]|\{\{.*?\}\}|\[.*?\]|\(.*?\)|\{.*?\}|>.*?\])?/uy;
const EDGE = /\s*(<?)(-->|---|==>|===|-\.->|-\.-|--[xo])\s*(?:\|([^|]*)\|)?\s*/y;
const AMP = /\s*&\s*/y;

/** The biggest flowchart that becomes a drawing; a bigger one is pasted as text instead (and never freezes the page). */
export const MERMAID_MAX_NODES = 500, MERMAID_MAX_EDGES = 2000, MERMAID_MAX_LINE = 2000;
const TOO_BIG = `This flowchart is too big to draw (${MERMAID_MAX_NODES} boxes, ${MERMAID_MAX_EDGES} links at most).`;

/** "A -- text --> B" as "A -->|text| B", in one pass along the line (a pattern for this took minutes on some lines).
 *  It finds what /open\s+(label)\s+close/g would, with the label's first letter not in `first` and none in `forbid`. */
export function inlineLabels(line: string, open: string, close: string, arrow: string, first: string, forbid: string): string {
  const n = line.length;
  if (!line.includes(open)) return line;
  const ws = Array.from({ length: n + 1 }, (_, i) => i < n && /\s/.test(line[i]));
  /* runEnd[p]: where the spaces starting at p end; good[p]: spaces at p run into `close`; next*: the first at or after p */
  const runEnd = new Int32Array(n + 1), nextGood = new Int32Array(n + 2), nextBad = new Int32Array(n + 2);
  runEnd[n] = n; nextGood[n] = nextGood[n + 1] = nextBad[n] = nextBad[n + 1] = n;
  for (let p = n - 1; p >= 0; p--) {
    runEnd[p] = ws[p] ? (ws[p + 1] ? runEnd[p + 1] : p + 1) : p;
    nextGood[p] = ws[p] && line.startsWith(close, runEnd[p]) ? p : nextGood[p + 1];
    nextBad[p] = forbid.includes(line[p]) ? p : nextBad[p + 1];
  }
  let out = '', last = 0, i = 0;
  while (i < n) {
    const w0 = i + open.length;
    if (!line.startsWith(open, i) || !ws[w0]) { i++; continue; }
    let done = -1;
    /* as the pattern would: as many spaces as possible first, then fewer */
    for (let ls = runEnd[w0]; ls > w0 && done < 0; ls--) {
      if (ls >= n || first.includes(line[ls]) || forbid.includes(line[ls])) continue;
      const e = nextGood[ls + 1];
      if (e >= n || nextBad[ls + 1] < e) continue;
      out += `${line.slice(last, i)}${arrow}|${line.slice(ls, e)}|`;
      done = runEnd[e] + close.length;
    }
    if (done < 0) { i++; continue; }
    last = i = done;
  }
  return out + line.slice(last);
}

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/s, '$1').replace(/<br\s*\/?>/gi, '\n').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** Reads a Mermaid flowchart. Throws a plain message for anything it does not understand. */
export function parseMermaid(src: string): MGraph {
  // statements end at a line break, or a ; outside quotes and brackets ("A; B" in a label stays one label)
  const lines: string[] = [];
  for (const row of src.replace(/%%.*$/gm, '').split(/\r?\n/)) {
    let cur = '', q = false, depth = 0;
    for (const ch of row) {
      if (ch === '"') q = !q;
      else if (!q && '([{'.includes(ch)) depth++;
      else if (!q && ')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      if (ch === ';' && !q && !depth) { lines.push(cur); cur = ''; } else cur += ch;
    }
    lines.push(cur);
  }
  for (let i = lines.length - 1; i >= 0; i--) { lines[i] = lines[i].trim(); if (!lines[i]) lines.splice(i, 1); }
  if (lines.some(l => l.length > MERMAID_MAX_LINE)) throw new Error(TOO_BIG);
  const head = /^(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i.exec(lines[0] ?? '');
  if (!head) {
    const kind = /^(\w+)/.exec(lines[0] ?? '')?.[1];
    throw new Error(kind ? `This is a Mermaid "${kind}" diagram. Only flowcharts (graph TD or flowchart LR) become drawings.` : 'Start with "graph TD" or "flowchart LR".');
  }
  const dirRaw = head[2].toUpperCase();
  const g: MGraph = { dir: dirRaw === 'TB' ? 'TD' : dirRaw as MGraph['dir'], nodes: [], edges: [] };
  const byId = new Map<string, MNode>();
  const node = (id: string, shape?: string) => {
    let n = byId.get(id);
    if (!n) {
      if (g.nodes.length >= MERMAID_MAX_NODES) throw new Error(TOO_BIG);
      n = { id, label: id, shape: 'box' }; byId.set(id, n); g.nodes.push(n);
    }
    if (shape) {
      const inner = shape.replace(/^(\(\(|\[\(|\(\[|\[\[|\{\{|\[|\(|\{|>)/, '').replace(/(\)\)|\)\]|\]\)|\]\]|\}\}|\]|\)|\})$/, '');
      const slant = /^\[[/\\]/.test(shape);
      n.label = unquote(slant ? inner.replace(/^[/\\]|[/\\]$/g, '') : inner);
      // {decision} and {{hexagon}} are diamonds, [/in or out/] a slanted box; [[subroutine]] stays a box
      n.shape = shape.startsWith('((') ? 'circle' : shape.startsWith('[(') ? 'server' : shape.startsWith('{') ? 'diamond' : slant ? 'slant' : 'box';
    }
    return n;
  };
  for (const raw of lines.slice(1)) {
    const line = inlineLabels(inlineLabels(inlineLabels(raw, '--', '-->', '-->', '-|>', '|>'), '-.', '.->', '-.->', '', ''), '==', '==>', '==>', '', '');
    if (/^(subgraph|end$|direction\s|classDef\s|class\s|style\s|linkStyle\s|click\s)/i.test(line)) continue;
    let pos = 0;
    const group = (): MNode[] | null => {
      const out: MNode[] = [];
      for (;;) {
        NODE.lastIndex = pos; const m = NODE.exec(line);
        if (!m) return out.length ? out : null;
        pos = NODE.lastIndex; out.push(node(m[1], m[2]));
        AMP.lastIndex = pos; if (!AMP.exec(line)) return out;
        pos = AMP.lastIndex;
      }
    };
    let left = group();
    if (!left) throw new Error(`This line could not be read: ${raw}`);
    for (;;) {
      EDGE.lastIndex = pos; const e = EDGE.exec(line);
      if (!e) break;
      pos = EDGE.lastIndex;
      const right = group();
      if (!right) throw new Error(`A link has nothing at its end: ${raw}`);
      const op = e[2], both = e[1] === '<';
      if (g.edges.length + left.length * right.length > MERMAID_MAX_EDGES) throw new Error(TOO_BIG);
      for (const a of left) for (const b of right) g.edges.push({ a: a.id, b: b.id, label: e[3] ? unquote(e[3]) : undefined, dash: op.startsWith('-.') ? 'dot' : '', arrow: />$|--[xo]$/.test(op) ? (both ? 'both' : 'to') : '', thick: op.startsWith('==') });
      left = right;
    }
    if (pos < line.replace(/\s+$/, '').length) throw new Error(`This line could not be read: ${raw}`);
  }
  if (!g.nodes.length) throw new Error('The flowchart has no boxes.');
  return g;
}

/** Layers: each box one step below the boxes that point to it (links that loop back are skipped). No recursion and
 *  each link looked at a few times only, so a long chain neither overflows the stack nor takes long. */
function layers(g: MGraph): Map<string, number> {
  const out = new Map<string, string[]>();
  g.nodes.forEach(n => out.set(n.id, []));
  g.edges.forEach(e => { if (e.a !== e.b) out.get(e.a)!.push(e.b); });
  /* a depth-first walk with its own stack: links to a box still being walked loop back and are skipped */
  const state = new Map<string, number>(), forward: [string, string][] = [];
  for (const root of g.nodes) {
    if (state.get(root.id)) continue;
    const stack: [string, number][] = [[root.id, 0]];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], next = out.get(top[0])!;
      if (top[1] >= next.length) { state.set(top[0], 2); stack.pop(); continue; }
      const t = next[top[1]++];
      if (state.get(t) === 1) continue;
      forward.push([top[0], t]);
      if (!state.get(t)) { state.set(t, 1); stack.push([t, 0]); }
    }
  }
  /* the forward links have no loops: longest path in the order boxes become free (Kahn) */
  const fwd = new Map<string, string[]>(g.nodes.map(n => [n.id, []]));
  const ins = new Map<string, number>(g.nodes.map(n => [n.id, 0]));
  for (const [a, b] of forward) { fwd.get(a)!.push(b); ins.set(b, ins.get(b)! + 1); }
  const L = new Map(g.nodes.map(n => [n.id, 0]));
  const free = g.nodes.filter(n => !ins.get(n.id)).map(n => n.id);
  for (let k = 0; k < free.length; k++) {
    const a = free[k];
    for (const b of fwd.get(a)!) {
      if (L.get(b)! < L.get(a)! + 1) L.set(b, L.get(a)! + 1);
      ins.set(b, ins.get(b)! - 1);
      if (!ins.get(b)) free.push(b);
    }
  }
  return L;
}

/** Places the flowchart around (cx, cy) as boxes and links. `made` is filled with the box of each node;
 *  `room` is for a caller that needs other sizes, or more room between the rows. */
export function mermaidClip(g: MGraph, cx: number, cy: number, color = '#1F5FD6', made?: Map<string, DBox>, room?: { size: (n: MNode) => { w: number; h: number } | undefined; gap: number }): Clip {
  const L = layers(g);
  let depth = 1;
  for (const v of L.values()) if (v + 1 > depth) depth = v + 1;
  const rows: MNode[][] = Array.from({ length: depth }, () => []);
  g.nodes.forEach(n => rows[L.get(n.id)!].push(n));
  // a few passes of ordering each row by where its neighbours sit, to cut crossings
  const at = new Map<string, number>();
  const index = (r: MNode[]) => r.forEach((n, i) => at.set(n.id, i));
  rows.forEach(index);
  /* each box's neighbours in other rows, worked out once */
  const ups = new Map<string, string[]>(g.nodes.map(n => [n.id, []])), downs = new Map<string, string[]>(g.nodes.map(n => [n.id, []]));
  for (const e of g.edges) if (L.get(e.a)! !== L.get(e.b)!) { downs.get(e.a)!.push(e.b); ups.get(e.b)!.push(e.a); }
  for (let pass = 0; pass < 4; pass++) {
    const order = pass % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const r of order) {
      const keys = new Map<string, number>();
      for (const n of rows[r]) { const ns = (pass % 2 === 0 ? ups : downs).get(n.id)!; keys.set(n.id, ns.length ? ns.reduce((s, x) => s + at.get(x)!, 0) / ns.length : at.get(n.id)!); }
      rows[r].sort((a, b) => keys.get(a.id)! - keys.get(b.id)!); index(rows[r]);
    }
  }
  const size = (n: MNode) => {
    const own = room?.size(n);
    if (own) return own;
    const ls = n.label.split('\n'), longest = Math.max(...ls.map(l => l.length));
    if (n.shape === 'circle') { const d = Math.max(56, longest * 6.6 + 22); return { w: d, h: d }; }
    return { w: Math.max(84, Math.min(220, longest * 6.6 + 26)), h: Math.max(36, ls.length * 15 + 18) };
  };
  const across = g.dir === 'TD' || g.dir === 'BT';
  const p: DPage = { boxes: [], texts: [], notes: [], links: [], ink: [], tables: [], pics: [], frames: [], covers: [] };
  const boxes = new Map<string, DBox>();
  const rowSpan = rows.map(r => r.reduce((s, n) => s + (across ? size(n).w : size(n).h), 0) + (r.length - 1) * (across ? 40 : 28));
  const rowDepth = rows.map(r => Math.max(...r.map(n => (across ? size(n).h : size(n).w))));
  const gap = Math.max(across ? 54 : 70, room?.gap ?? 0);
  const total = rowDepth.reduce((s, d) => s + d, 0) + (depth - 1) * gap;
  let along = -total / 2;
  rows.forEach((r, ri) => {
    const mid = along + rowDepth[ri] / 2;
    let side = -rowSpan[ri] / 2;
    for (const n of r) {
      const s = size(n), extent = across ? s.w : s.h;
      const u = side + extent / 2, v = g.dir === 'BT' || g.dir === 'RL' ? -mid : mid;
      const b: DBox = { id: uid('DB:'), text: n.label, shape: n.shape, x: cx + (across ? u : v), y: cy + (across ? v : u), w: s.w, h: s.h, color };
      boxes.set(n.id, b); made?.set(n.id, b); p.boxes.push(b);
      side += extent + (across ? 40 : 28);
    }
    along += rowDepth[ri] + gap;
  });
  // a node linked to itself keeps its loop (the drawing shows it as a small loop)
  for (const e of g.edges) {
    const l: DLink = { id: uid('DL:'), a: boxes.get(e.a)!.id, b: boxes.get(e.b)!.id, color: '#16181D', width: e.thick ? 2.5 : 1.5, curve: '', dash: e.dash ?? '', arrow: e.arrow };
    if (e.label) l.label = e.label;
    p.links.push(l);
  }
  return { kind: 'pdfbrick-drawing', page: p };
}
