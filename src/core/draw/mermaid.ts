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
  const head = /^(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i.exec(lines[0] ?? '');
  if (!head) {
    const kind = /^(\w+)/.exec(lines[0] ?? '')?.[1];
    throw new Error(kind ? `This is a Mermaid "${kind}" diagram. PDFBrick turns flowcharts (graph TD or flowchart LR) into drawings.` : 'Start with "graph TD" or "flowchart LR".');
  }
  const dirRaw = head[2].toUpperCase();
  const g: MGraph = { dir: dirRaw === 'TB' ? 'TD' : dirRaw as MGraph['dir'], nodes: [], edges: [] };
  const byId = new Map<string, MNode>();
  const node = (id: string, shape?: string) => {
    let n = byId.get(id);
    if (!n) { n = { id, label: id, shape: 'box' }; byId.set(id, n); g.nodes.push(n); }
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
    const line = raw
      .replace(/--\s+([^-|>][^|>]*?)\s+-->/g, '-->|$1|').replace(/-\.\s+(.+?)\s+\.->/g, '-.->|$1|').replace(/==\s+(.+?)\s+==>/g, '==>|$1|');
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
      for (const a of left) for (const b of right) g.edges.push({ a: a.id, b: b.id, label: e[3] ? unquote(e[3]) : undefined, dash: op.startsWith('-.') ? 'dot' : '', arrow: />$|--[xo]$/.test(op) ? (both ? 'both' : 'to') : '', thick: op.startsWith('==') });
      left = right;
    }
    if (pos < line.replace(/\s+$/, '').length) throw new Error(`This line could not be read: ${raw}`);
  }
  if (!g.nodes.length) throw new Error('The flowchart has no boxes.');
  return g;
}

/** Layers: each box one step below the boxes that point to it (links that loop back are skipped). */
function layers(g: MGraph): Map<string, number> {
  const out = new Map<string, string[]>();
  g.nodes.forEach(n => out.set(n.id, []));
  g.edges.forEach(e => { if (e.a !== e.b) out.get(e.a)!.push(e.b); });
  const state = new Map<string, number>(), forward: [string, string][] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    for (const t of out.get(id)!) { if (state.get(t) === 1) continue; forward.push([id, t]); if (!state.get(t)) visit(t); }
    state.set(id, 2);
  };
  g.nodes.forEach(n => { if (!state.get(n.id)) visit(n.id); });
  const L = new Map(g.nodes.map(n => [n.id, 0]));
  for (let k = 0; k < g.nodes.length; k++) { let moved = false; for (const [a, b] of forward) if (L.get(b)! < L.get(a)! + 1) { L.set(b, L.get(a)! + 1); moved = true; } if (!moved) break; }
  return L;
}

/** Places the flowchart around (cx, cy) as boxes and links. */
export function mermaidClip(g: MGraph, cx: number, cy: number, color = '#1F5FD6'): Clip {
  const L = layers(g), depth = Math.max(...L.values()) + 1;
  const rows: MNode[][] = Array.from({ length: depth }, () => []);
  g.nodes.forEach(n => rows[L.get(n.id)!].push(n));
  // a few passes of ordering each row by where its neighbours sit, to cut crossings
  const at = new Map<string, number>();
  const index = () => rows.forEach(r => r.forEach((n, i) => at.set(n.id, i)));
  index();
  const nbrs = (id: string, up: boolean) => g.edges.filter(e => (up ? e.b : e.a) === id).map(e => (up ? e.a : e.b)).filter(x => L.get(x)! !== L.get(id)!);
  for (let pass = 0; pass < 4; pass++) {
    const order = pass % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const r of order) {
      const key = (n: MNode) => { const ns = nbrs(n.id, pass % 2 === 0); return ns.length ? ns.reduce((s, x) => s + at.get(x)!, 0) / ns.length : at.get(n.id)!; };
      rows[r].sort((a, b) => key(a) - key(b)); index();
    }
  }
  const size = (n: MNode) => {
    const ls = n.label.split('\n'), longest = Math.max(...ls.map(l => l.length));
    if (n.shape === 'circle') { const d = Math.max(56, longest * 6.6 + 22); return { w: d, h: d }; }
    return { w: Math.max(84, Math.min(220, longest * 6.6 + 26)), h: Math.max(36, ls.length * 15 + 18) };
  };
  const across = g.dir === 'TD' || g.dir === 'BT';
  const p: DPage = { boxes: [], texts: [], notes: [], links: [], ink: [], tables: [], pics: [], frames: [], covers: [] };
  const boxes = new Map<string, DBox>();
  const rowSpan = rows.map(r => r.reduce((s, n) => s + (across ? size(n).w : size(n).h), 0) + (r.length - 1) * (across ? 40 : 28));
  const rowDepth = rows.map(r => Math.max(...r.map(n => (across ? size(n).h : size(n).w))));
  const gap = across ? 54 : 70;
  const total = rowDepth.reduce((s, d) => s + d, 0) + (depth - 1) * gap;
  let along = -total / 2;
  rows.forEach((r, ri) => {
    const mid = along + rowDepth[ri] / 2;
    let side = -rowSpan[ri] / 2;
    for (const n of r) {
      const s = size(n), extent = across ? s.w : s.h;
      const u = side + extent / 2, v = g.dir === 'BT' || g.dir === 'RL' ? -mid : mid;
      const b: DBox = { id: uid('DB:'), text: n.label, shape: n.shape, x: cx + (across ? u : v), y: cy + (across ? v : u), w: s.w, h: s.h, color };
      boxes.set(n.id, b); p.boxes.push(b);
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
