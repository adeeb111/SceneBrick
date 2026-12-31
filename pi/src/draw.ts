// A drawing from words, as an SVG and a PNG: SceneBrick's own Draw engine, with nobody at the board.
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toPrims, toSvg, polyPath, type Prim } from '../../src/core/draw/display';
import { GLYPH } from '../../src/core/draw/glyphs';
import { looksLikeMermaid, mermaidClip, parseMermaid, type MGraph, type MNode } from '../../src/core/draw/mermaid';
import { sanitizePage, type DBox, type DPage, type Shape } from '../../src/core/draw/model';
import { bad, ffmpeg, isObj, num, only, Oops, pick, put, target, withRoom, yes, type In, type Job } from './base';

export const ICONS = () => Object.keys(GLYPH).sort();
const SHAPES = ['box', 'circle', 'diamond', 'slant', 'cloud', 'server', 'router', 'switch', 'stamp'] as const;
const words = (v: unknown, what: string, most = 200): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, most) : bad(`${what} has to be words.`));
const HEX = /^#[0-9a-f]{6}$/i;

/* wide letters (Chinese, Japanese, Korean) count double, as in Draw */
const wide = (s: string) => [...s].reduce((n, c) => n + (/[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFF60]/.test(c) ? 1.8 : 1), 0);
/** Words in lines of at most `most` letters. */
function lines(s: string, most: number): string[] {
  const out: string[] = [];
  for (const row of s.split('\n')) {
    let cur = '';
    for (const w of row.split(/\s+/).filter(Boolean).flatMap(x => (wide(x) <= most ? [x] : x.match(new RegExp(`.{1,${Math.max(1, Math.floor(most / (wide(x) / x.length)))}}`, 'gu')) ?? [x]))) { if (cur && wide(`${cur} ${w}`) > most) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
    if (cur) out.push(cur);
  }
  return out;
}
/** Every name whole: put in lines first, and the box made to fit them. */
function placed(g: MGraph, icons = new Set<string>(), made = new Map<string, DBox>()): DPage {
  const sizes = new Map<string, { w: number; h: number }>();
  for (const n of g.nodes) {
    const icon = icons.has(n.id), all = [...n.label.replace(/\s+/g, ' ')].length, fit = (most: number) => { const l = lines(n.label, most); return { l, w: Math.max(...l.map(wide)) * 6.6, h: l.length * 14.5 }; };
    let f = fit(icon ? 22 : n.shape === 'circle' ? Math.max(10, Math.round(Math.sqrt(all) * 1.7)) : n.shape === 'diamond' ? Math.max(12, Math.round(Math.sqrt(all) * 2.2)) : 28);
    /* an icon has three lines for its name */
    for (let m = 28; icon && f.l.length > 3 && m < 90; m += 8) f = fit(m);
    n.label = f.l.join('\n');
    if (icon) sizes.set(n.id, { w: Math.max(56, f.w * 1.15), h: 48 + 2 * (Math.min(3, f.l.length) * 15 + 4) });
    else if (n.shape === 'circle' || n.shape === 'stamp') { const d = Math.max(56, Math.hypot(f.w, f.h) + 12); sizes.set(n.id, n.shape === 'circle' ? { w: d, h: d } : { w: Math.max(84, f.w * 1.35 + 16), h: Math.max(40, f.h * 1.45 + 14) }); }
    else if (n.shape === 'diamond') sizes.set(n.id, { w: Math.max(100, f.w * 1.6 + 24), h: Math.max(56, f.h * 2.6 + 14) });
    else sizes.set(n.id, { w: Math.max(84, f.w * (n.shape === 'slant' || n.shape === 'cloud' ? 1.2 : 1) + 26), h: Math.max(36, f.h + 18) });
  }
  const said = g.edges.filter(e => e.a !== e.b).map(e => wide(e.label ?? '')), across = g.dir === 'TD' || g.dir === 'BT';
  return mermaidClip(g, 0, 0, undefined, made, { size: (n: MNode) => sizes.get(n.id), gap: across ? 0 : Math.min(260, Math.max(0, ...said) * 6.4 + 30) }).page;
}

/** What people and brains put round a flowchart, and the parts of it that change no box and no link. */
function plainChart(t: string): string {
  const s = t.trim().replace(/^```\w*\s*\n/, '').replace(/\n\s*```\s*$/, '').replace(/^\s*---\n[\s\S]*?\n---\s*\n/, '');
  return s.replace(/^(\s*(?:graph|flowchart))[ \t]*(\n|;)/i, '$1 TD$2').replace(/([\w\])}]):::[\w-]+/g, '$1').replace(/(?<![-<])-{3,}>/g, '-->').replace(/={3,}>/g, '==>').replace(/-\.{2,}->/g, '-.->');
}

/** Boxes and links as a drawing: placed by the same layout as a flowchart, then given their icons and colours. */
export function pageOf(o: In, notes: string[] = []): DPage {
  if ([o.mermaid, o.boxes, o.page].filter(x => x !== undefined && x !== null).length !== 1) bad('Give one of these: mermaid, boxes or page.');
  if (o.page !== undefined) {
    if (!isObj(o.page)) return bad('page has to be a drawing.');
    /* rich text boxes need a browser */
    if (Array.isArray(o.page.frames) && o.page.frames.length) notes.push('Rich text boxes (frames) are left out: they need a browser.');
    return sanitizePage({ ...o.page, frames: [] });
  }
  const g: MGraph = { dir: pick(o, 'direction', ['LR', 'TD', 'RL', 'BT'], 'LR'), nodes: [], edges: [] };
  if (o.mermaid !== undefined) {
    if (o.links !== undefined) bad('A mermaid flowchart has its links in it. Leave links out.');
    const t = plainChart(words(o.mermaid, 'mermaid', 60000));
    if (!looksLikeMermaid(t)) throw new Oops('unsupported', 'mermaid has to be a flowchart: it begins with "flowchart LR" or "graph TD".');
    let m: MGraph;
    try { m = parseMermaid(t); } catch (e) { return bad((e as Error).message); }
    if (!m.nodes.length) bad('There is nothing in that flowchart.');
    if (/^\s*subgraph\b/im.test(t)) notes.push('The frames round groups (subgraph) are left out.');
    return placed(o.direction ? { ...m, dir: g.dir } : m);
  }
  if (!Array.isArray(o.boxes) || !o.boxes.length || o.boxes.length > 100) return bad('boxes has to be a list of 1 to 100 boxes.');
  const looks: { icon?: string; color?: string; fill?: string }[] = [], ids = new Set<string>();
  for (const [i, raw] of o.boxes.entries()) {
    const n = `box ${i + 1}`, b = typeof raw === 'string' ? { text: raw } : isObj(raw) ? raw : bad(`${n} has to be words, or { id, text, icon, ... }.`);
    only(b, ['id', 'text', 'icon', 'shape', 'color', 'fill'], n);
    const label = words(b.text, `${n}: text`), id = b.id === undefined ? label : words(b.id, `${n}: id`);
    if (ids.has(id)) bad(`Two boxes are called "${id}". Give each its own id.`);
    ids.add(id);
    if (b.icon !== undefined && !(typeof b.icon === 'string' && Object.hasOwn(GLYPH, b.icon))) bad(`${n}: there is no icon "${String(b.icon).slice(0, 40)}". The icons are: ${ICONS().join(', ')}.`);
    for (const k of ['color', 'fill']) if (b[k] !== undefined && !HEX.test(String(b[k]))) bad(`${n}: ${k} has to be like #1F5FD6.`);
    g.nodes.push({ id, label, shape: pick(b, 'shape', SHAPES, 'box') as Shape });
    looks.push({ icon: b.icon as string, color: b.color as string, fill: b.fill as string });
  }
  const links = o.links ?? [];
  if (!Array.isArray(links) || links.length > 300) return bad('links has to be a list of at most 300 links.');
  const colours: (string | undefined)[] = [], name = (v: unknown) => String(v).trim().slice(0, 200);
  for (const [i, l] of links.entries()) {
    const n = `link ${i + 1}`;
    if (!isObj(l)) return bad(`${n} has to be { from, to, text }.`);
    only(l, ['from', 'to', 'text', 'dash', 'arrow', 'color'], n);
    for (const k of ['from', 'to']) if (!ids.has(name(l[k]))) bad(`${n}: there is no box "${String(l[k]).slice(0, 60)}".`);
    if (l.color !== undefined && !HEX.test(String(l.color))) bad(`${n}: color has to be like #1F5FD6.`);
    g.edges.push({ a: name(l.from), b: name(l.to), label: l.text === undefined || l.text === '' ? undefined : words(l.text, `${n}: text`), dash: yes(l, 'dash', `${n}: `) ? 'dot' : '', arrow: pick(l, 'arrow', ['to', 'both', ''], 'to') });
    colours.push(l.color as string);
  }
  const made = new Map<string, DBox>(), p = placed(g, new Set(g.nodes.filter((_, i) => looks[i].icon).map(n => n.id)), made);
  for (const [i, n] of g.nodes.entries()) {
    const b = made.get(n.id)!, { icon, color, fill } = looks[i];
    if (color) b.color = color;
    if (fill) b.fill = fill;
    if (icon) { b.icon = icon; b.w = b.h = 48; b.fs = 12; }
  }
  p.links.forEach((l, i) => { if (colours[i]) l.color = colours[i]; });
  return p;
}

/** What the drawing covers. Letters are counted a little wide, so that none is cut. */
export function bounds(prims: Prim[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number, m = 0) => { x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m); x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m); };
  for (const p of prims) {
    if (p.t === 'rect' || p.t === 'image' || p.t === 'frame') { add(p.x, p.y, 1); add(p.x + p.w, p.y + p.h, 1); }
    else if (p.t === 'ellipse') { add(p.cx - p.rx, p.cy - p.ry, 2); add(p.cx + p.rx, p.cy + p.ry, 2); }
    else if (p.t === 'glyph') { add(p.x, p.y); add(p.x + p.size, p.y + p.size); }
    else if (p.t === 'poly') for (const q of p.pts) add(q.x, q.y, p.sw / 2 + 4);
    else if (p.t === 'text') { const w = [...p.s].length * p.size * 0.66, l = p.anchor === 'middle' ? w / 2 : p.anchor === 'end' ? w : 0; add(p.x - l, p.y - p.size); add(p.x - l + w, p.y + p.size * 0.3); }
    else if (p.t === 'run') { add(p.x, p.y - p.size); add(p.x + p.s.length * p.size * 0.6, p.y + p.size * 0.3); }
  }
  return x0 > x1 ? bad('There is nothing to draw.') : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

type Pt = { x: number; y: number };
/** Lines between the same two boxes side by side, and a line that would run over another box beside it. */
function apart(prims: Prim[], page: DPage): Prim[] {
  const boxes = page.boxes.map(b => { const n = b.icon ? b.text.split('\n') : [], half = Math.max(b.w / 2, Math.max(0, ...n.map(wide)) * 3.6); return { id: b.id, x0: b.x - half - 5, x1: b.x + half + 5, y0: b.y - b.h / 2 - 5, y1: b.y + b.h / 2 + n.length * 15 + 5 }; });
  const pairs = new Map<string, string[]>(), key = (l: { a: string; b: string }) => [l.a, l.b].sort().join(' '), bent = new Map<string, { by: Pt; words: Pt; side: boolean }>();
  for (const l of page.links) if (l.a !== l.b) pairs.set(key(l), [...(pairs.get(key(l)) ?? []), l.id]);
  const curve = (a: Pt, b: Pt, d: number) => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, c = { x: (a.x + b.x) / 2 - ((b.y - a.y) / L) * d * 2, y: (a.y + b.y) / 2 + ((b.x - a.x) / L) * d * 2 }; return Array.from({ length: 25 }, (_, i) => { const t = i / 24, u = 1 - t; return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }; }); };
  const lines = new Map(prims.filter(p => p.t === 'poly').map(p => [p.id, p as Extract<Prim, { t: 'poly' }>]));
  const shape = new Map<string, Pt[]>();
  for (const l of page.links) {
    const p = lines.get(l.id);
    if (l.a === l.b || !p || p.pts.length !== 2) continue;
    const [a, b] = p.pts, group = pairs.get(key(l))!, k = group.indexOf(l.id), n = group.length, turn = l.a < l.b ? 1 : -1, first = (k - (n - 1) / 2) * 34 * turn;
    const hits = (d: number) => curve(a, b, d).slice(1, -1).reduce((s, q) => s + Number(boxes.some(r => r.id !== l.a && r.id !== l.b && q.x > r.x0 && q.x < r.x1 && q.y > r.y0 && q.y < r.y1)), 0);
    let best = first, least = hits(first);
    for (let s = 30; least && s <= 330; s += 30) for (const d of [first + s, first - s]) { const h = hits(d); if (h < least) { least = h; best = d; } }
    if (!best) continue;
    const c = curve(a, b, best), at = c[12], side = Math.abs(b.y - a.y) > Math.abs(b.x - a.x), sx = Math.sign(at.x - (a.x + b.x) / 2) || 1, sy = Math.sign(at.y - (a.y + b.y) / 2) || -1;
    shape.set(l.id, c);
    bent.set(l.id, { by: at, side, words: side ? { x: at.x + sx * 6, y: at.y + 4 } : { x: at.x, y: at.y + (sy < 0 ? -5 : 13) } });
  }
  return prims.map(p => {
    if (p.t === 'poly' && shape.has(p.id)) return { ...p, pts: shape.get(p.id)! };
    const t = p.t === 'text' && bent.get(p.id);
    return t && p.t === 'text' ? { ...p, ...t.words, anchor: !t.side ? 'middle' : t.words.x > t.by.x ? 'start' : 'end' } as Prim : p;
  });
}

const light = (c: string) => { const n = parseInt(c.slice(1), 16); return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 140; };
const DARK: Record<string, string> = { '#16181D': '#F1F4F9', '#3F4652': '#C7D0DD', '#FFFFFF': '#16263A', '#1F5FD6': '#6FA8FF', '#EEF1F5': '#20344C', '#C5CCD6': '#3A4E66', '#9AA3AF': '#5C7089' };
const dark = (c: string) => DARK[c.toUpperCase()] ?? c;

export function svgOf(page: DPage, o: { width: number; height: number; theme: 'light' | 'dark'; paper: string; font: string }): { svg: string; w: number; h: number; letters: number } {
  /* the paper decides which letters can be read on it */
  if (o.paper !== 'none') o = { ...o, theme: light(o.paper) ? 'light' : 'dark' };
  let prims = toPrims(page);
  /* a line that comes out under an icon begins below its name, not across it */
  const icons = page.boxes.filter(b => b.icon), under = (q: { x: number; y: number }) => { const b = icons.find(i => Math.abs(q.x - i.x) <= i.w / 2 && Math.abs(q.y - i.y - i.h / 2) <= 9); return b ? Math.min(3, b.text.split('\n').length) * (b.fs ?? 10) * 1.25 + 5 : 0; };
  const links = new Set(page.links.map(l => l.id)), down = new Map<string, number>();
  prims = prims.map(p => { if (p.t !== 'poly' || !links.has(p.id) || p.pts.length < 2) return p; const a = under(p.pts[0]), z = under(p.pts[p.pts.length - 1]); if (!a && !z) return p; down.set(p.id, (a + z) / 2); return { ...p, pts: p.pts.map((q, i) => ({ x: q.x, y: q.y + (i === 0 ? a : i === p.pts.length - 1 ? z : 0) })) }; });
  prims = prims.map(p => (p.t === 'text' && down.has(p.id) ? { ...p, y: p.y + down.get(p.id)! } : p));
  prims = apart(prims, page);
  if (o.theme === 'dark') prims = prims.map(p => { const q = { ...p } as Record<string, unknown>; for (const k of ['stroke', 'fill', 'color']) if (typeof q[k] === 'string') q[k] = dark(q[k] as string); return q as unknown as Prim; });
  /* and so does the colour of a box */
  const filled = new Map(page.boxes.filter(q => !q.icon && HEX.test(q.fill ?? '')).map(q => [q.id, light(o.theme === 'dark' ? dark(q.fill!) : q.fill!) ? '#16181D' : '#F1F4F9']));
  prims = prims.map(p => (p.t === 'text' && filled.has(p.id) ? { ...p, color: filled.get(p.id)! } : p));
  const b = bounds(prims), m = 16, vw = b.w + m * 2, vh = b.h + m * 2, k = o.height ? Math.min(o.width / vw, o.height / vh) : o.width / vw, w = o.width, h = o.height || Math.max(1, Math.min(8000, Math.round(vh * k)));
  const body = prims.map(p => {
    /* the wide see-through twins are there to be clicked */
    if (p.t === 'poly' && !p.arrowEnd && !p.arrowStart && !p.dash && !p.alpha) return `<path d="${polyPath(p.pts, p.smooth)}" fill="${p.fill ?? 'none'}" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
    /* the edge round the letters is painted first, as a text of its own: not every reader knows paint-order */
    if (p.t === 'text' && p.halo) return toSvg([{ ...p, halo: false }]).replace('<text ', `<text stroke="${o.paper === 'none' ? (o.theme === 'dark' ? '#0B1624' : '#FFFFFF') : o.paper}" stroke-width="3" stroke-linejoin="round" `) + toSvg([{ ...p, halo: false }]);
    return toSvg([p]);
  }).join('').replace(/ data-id="[^"]*"/g, '');
  const vx = b.x - m - (w / k - vw) / 2, vy = b.y - m - (h / k - vh) / 2;
  return { w, h, letters: Math.min(99, ...prims.flatMap(p => (p.t === 'text' ? [p.size * k] : []))), svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vx.toFixed(2)} ${vy.toFixed(2)} ${(w / k).toFixed(2)} ${(h / k).toFixed(2)}" font-family="${o.font}">${o.paper === 'none' ? '' : `<rect x="${vx.toFixed(2)}" y="${vy.toFixed(2)}" width="${(w / k).toFixed(2)}" height="${(h / k).toFixed(2)}" fill="${o.paper}"/>`}${body}</svg>` };
}

/** Letters that no font here can draw come out as empty boxes: said, not hidden. */
async function missing(svg: string): Promise<boolean> {
  const seen = new Map<number, string>();
  for (const c of svg.replace(/<[^>]*>/g, '')) { const n = c.codePointAt(0)!; if (n > 0x36f && !(n >= 0x2000 && n < 0x2070) && n !== 0xfe0f && !seen.has(n >> 7)) seen.set(n >> 7, n.toString(16)); }
  for (const hex of [...seen.values()].slice(0, 12)) if (await new Promise<boolean>(ok => execFile('fc-list', [`:charset=${hex}`, 'family'], { timeout: 15000 }, (e, out) => ok(!e && !out.trim())))) return true;
  return false;
}

export async function draw(o: In, job: Job): Promise<In> {
  only(o, ['do', 'mermaid', 'boxes', 'links', 'page', 'direction', 'theme', 'paper', 'font', 'width', 'height', 'out']);
  const page = pageOf(o, job.notes), theme = pick(o, 'theme', ['light', 'dark'], 'light'), paper = o.paper === undefined ? (theme === 'dark' ? '#0B1624' : '#FFFFFF') : o.paper === 'none' || HEX.test(String(o.paper)) ? String(o.paper) : bad('paper is a colour like #FFFFFF, or none.');
  const font = o.font === undefined ? 'Inter, sans-serif' : typeof o.font === 'string' && /^[\w ,-]{1,80}$/.test(o.font) ? String(o.font) : bad('font has to be the name of a font.');
  const { svg, w, h, letters } = svgOf(page, { theme, paper, font, width: Math.round(num(o, 'width', 64, 4000, 720)), height: Math.round(num(o, 'height', 64, 8000, 0)) });
  if (letters < 8) job.notes.push(`The letters are only ${letters.toFixed(letters < 1 ? 1 : 0)} pixels high. Give a larger width, another direction, or draw it in parts.`);
  if (await missing(svg)) job.notes.push('Some letters have no font here and come out as empty boxes. For Bengali: sudo apt install fonts-lohit-beng-bengali');
  if (o.out === undefined || o.out === null) return { svg, width: w, height: h, boxes: page.boxes.length, links: page.links.length };
  const end = /\.svg$/i.test(String(o.out)) ? '.svg' : '.png', out = target(o.out, end);
  return withRoom(out, 20 * 1048576, async room => {
    const from = join(room, 'd.svg'), part = join(room, 'd.png');
    writeFileSync(from, svg);
    if (end === '.svg') return { out, width: w, height: h, boxes: page.boxes.length, links: page.links.length, bytes: put(from, out) };
    job.say(0.3, 'picture');
    await ffmpeg(job, { args: ['-protocol_whitelist', 'file', '-f', 'svg_pipe', '-width', String(w), '-height', String(h), '-i', `file:${from}`, '-frames:v', '1', '-pix_fmt', paper === 'none' ? 'rgba' : 'rgb24', '-c:v', 'png', '-f', 'image2pipe', part] });
    if (readFileSync(part).readUInt32BE(16) !== w) throw new Oops('failed', 'The drawing came out in the wrong size.');
    return { out, width: w, height: h, boxes: page.boxes.length, links: page.links.length, bytes: put(part, out) };
  });
}
