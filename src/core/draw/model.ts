// TopoDraw page model, ported from Topogram's TopoDraw (data model in the TopoDraw feature spec).
// The JSON shape matches TopoDraw's ED.dg page so drawings can move between the two apps.
// Units are PDF points of the displayed page, origin top left.
import { sanitizeHtml } from '../sanitize';

/** diamond: a decision; slant: input or output (a parallelogram), as flowcharts use them. */
export type Shape = 'box' | 'circle' | 'router' | 'server' | 'switch' | 'cloud' | 'stamp' | 'diamond' | 'slant';
export interface Port { u: number; v: number }           /* spot on a box edge, -1..1 across and down */

export interface DBox {
  id: string; text: string; shape: Shape;
  x: number; y: number; w: number; h: number;              /* centre and size */
  color?: string; fill?: string; fs?: number;
  b?: boolean; i?: boolean;
  props?: Record<string, string>;                          /* object fields: interfaces, addresses, part numbers… */
  lock?: boolean; layer?: 'drawing' | 'notes';
  /** Clicking the box goes to this page (1-based): in Present, and as a link in the saved PDF. */
  go?: number;
  /** A device icon (glyphs.ts) drawn in place of the box, its name under it. */
  icon?: string;
  /** items with the same group are picked and moved as one */
  g?: string;
  /** Turned this many degrees round its centre (older files kept it as props.rot). */
  rot?: number;
  origin?: Origin;
}
/** Where a piece came from when it was copied in (a chart from a spreadsheet, packets from a capture, a table read from
 *  a photo): shown in Inspect ▸ Sources so a number in a report can always be traced back. Not a link: see LiveRef. */
export interface Origin { file: string; where?: string; at: number }
/** A Live Brick: this item shows a project workbook's cell or chart and updates with it. */
export interface LiveRef { book: string; sheet: string; /** the sheet's lasting id (a rename keeps it); older items have only the name */ sheetId?: string; range: { r: number; c: number; r2: number; c2: number }; chart?: { type: 'bar' | 'line' | 'pie'; title: string; w: number; h: number } }
export interface DText { /** items with the same group are picked and moved as one */ g?: string; id: string; text: string; x: number; y: number; size?: number; color?: string; b?: boolean; mono?: boolean; layer?: 'drawing' | 'notes'; live?: LiveRef; origin?: Origin }
export interface DNote { id: string; text: string; x: number; y: number; g?: string; /** letter size; left out: 10.5, as notes always were */ fs?: number }
export interface DLink {
  id: string; a: string; b: string; label?: string; color?: string; width?: number;
  dash?: '' | 'dash' | 'dot'; arrow?: '' | 'to' | 'from' | 'both'; curve?: '' | 'elbow';
  em?: number;                                             /* right-angle middle shift */
  ja?: Port; jb?: Port;
  radio?: boolean;                                         /* a wireless (radio) link: drawn as waves, not a cable */
  la?: string; lb?: string;                                /* words at the end near a, and near b (interface names) */
  /** how far each of its words was pulled from its own place: m the middle, a and b the ends */
  ld?: { m?: [number, number]; a?: [number, number]; b?: [number, number] };
  lt?: string;                                             /* a TopoDraw link type (linktypes.ts): its colour, dash, weight */
}
export interface DInk {
  g?: string;
  id: string; col: string; kind: 'pen' | 'marker' | 'hl' | 'arrow';
  straight?: boolean;                                      /* drawn point to point, not smoothed (CAD lines, area sides) */
  pts: [number, number, number][];                         /* x, y, width */
  lock?: boolean; layer?: 'drawing' | 'notes';
}
/** A table (TopoDraw "Add > Table" or a paste from Excel). Top-left placed; widths per column. */
export interface DTable { g?: string; id: string; x: number; y: number; cols: number[]; rows: string[][]; header: boolean; fs?: number; lock?: boolean; layer?: 'drawing' | 'notes'; origin?: Origin }
/** A picture (pasted screenshot or imported image / icon). `src` is a PNG or JPEG data URI. */
export interface DPic { g?: string; id: string; x: number; y: number; w: number; h: number; src: string; lock?: boolean; layer?: 'drawing' | 'notes'; live?: LiveRef; origin?: Origin }
/** A Word-style text box (Edit workspace). `html` is sanitized rich text; 1 CSS px = 1 pt. */
export interface DFrame { id: string; x: number; y: number; w: number; h: number; html: string; border?: string; fill?: string; lock?: boolean; layer?: 'drawing' | 'notes';
  /** A Word-style document body: flows over as many pages as it needs (page 0 holds it; margin in pt). */
  flow?: { margin: number; numbers?: boolean; paper?: 'a4' | 'letter'; /** the paper turned on its side */ landscape?: boolean; /** page colour (core/page-color.ts) */ bg?: string } }
/** A cover that hides original page content under replaced text (not a redaction: the text stays in the file). */
export interface DCover { id: string; x: number; y: number; w: number; h: number; fill: string }
/** A drawing page; `title` names it as a sheet (Overview, Packet path…). */
export interface DPage { title?: string; legend?: { x: number; y: number }; boxes: DBox[]; texts: DText[]; notes: DNote[]; links: DLink[]; ink: DInk[]; tables: DTable[]; pics: DPic[]; frames: DFrame[]; covers: DCover[] }

export const emptyPage = (): DPage => ({ boxes: [], texts: [], notes: [], links: [], ink: [], tables: [], pics: [], frames: [], covers: [] });

let seq = 0;
export const uid = (prefix: 'DB:' | 'DT:' | 'DN:' | 'DL:' | 'K:' | 'TB:' | 'DP:' | 'TF:' | 'CV:') => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

export interface BB { left: number; right: number; top: number; bottom: number }
export const bbOf = (b: DBox): BB => ({ left: b.x - b.w / 2, right: b.x + b.w / 2, top: b.y - b.h / 2, bottom: b.y + b.h / 2 });


const cleanOrigin = <T extends { origin?: Origin }>(x: T): T => {
  const o = x.origin as unknown as Record<string, unknown> | undefined;
  if (o === undefined) return x;
  const ok = o && typeof o.file === 'string' && Number.isFinite(o.at);
  return { ...x, origin: ok ? { file: (o.file as string).slice(0, 200), ...(typeof o.where === 'string' ? { where: o.where.slice(0, 200) } : {}), at: Number(o.at) } : undefined };
};

const HEX = /^#[0-9a-f]{6}$/i;
/** A colour from a file: only #rrggbb gets through (anything else could break out of an SVG attribute). */
const colour = <T>(x: T, ...keys: string[]): T => { const o = { ...x } as Record<string, unknown>; for (const k of keys) if (o[k] !== undefined && !(typeof o[k] === 'string' && HEX.test(o[k] as string))) delete o[k]; return o as T; };
const clamp = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
/** The most of each kind of item one page may hold: a file asking for more is cut, not drawn until the app freezes. */
export const PAGE_MAX_ITEMS = 20000, INK_MAX_POINTS = 20000;
/** Rich text from a file goes through the same cleaner as pasted text; without a DOM (tests) the dangerous parts are cut. */
function cleanFrameHtml(html: string): string {
  if (typeof DOMParser !== 'undefined') return sanitizeHtml(html, true); /* links kept (never followed in the app) */
  return html.replace(/<(script|style|iframe|object|embed|svg|math|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<(script|iframe|object|embed|svg|math)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/javascript:/gi, '');
}

/** Text from a file: a string as it is, a number written out, anything else (an object that could throw when printed) empty. */
export const textOf = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const SHAPES = new Set<Shape>(['box', 'circle', 'router', 'server', 'switch', 'cloud', 'stamp', 'diamond', 'slant']);
/** A box's fields: only text values, at most 50 of them and 500 letters each. */
function cleanProps(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (n >= 50) break;
    if (typeof x !== 'string' || !k || k.length > 100 || k === '__proto__') continue;
    out[k] = x.slice(0, 500); n++;
  }
  return n ? out : undefined;
}
const cleanLive = (v: unknown): LiveRef | undefined => {
  const o = v as Record<string, unknown> | undefined, r = o?.range as Record<string, unknown> | undefined;
  if (!o || typeof o !== 'object' || typeof o.book !== 'string' || typeof o.sheet !== 'string' || !r || typeof r !== 'object' || !['r', 'c', 'r2', 'c2'].every(k => Number.isInteger(r[k]))) return undefined;
  return { book: o.book.slice(0, 200), sheet: o.sheet.slice(0, 200), ...(typeof o.sheetId === 'string' ? { sheetId: o.sheetId.slice(0, 100) } : {}), range: { r: r.r as number, c: r.c as number, r2: r.r2 as number, c2: r.c2 as number } };
};
/** The small fields every item may carry, checked: a layer is drawing or notes, flags are true or false. */
const common = <T extends object>(x: T): T => {
  const o = { ...x } as Record<string, unknown>;
  if (o.layer !== undefined && o.layer !== 'drawing' && o.layer !== 'notes') delete o.layer;
  /* on a link, `b` is the box at its other end, not bold */
  for (const k of ['lock', 'i', 'mono', 'straight', 'radio', ...('a' in o ? [] : ['b'])]) if (o[k] !== undefined && typeof o[k] !== 'boolean') delete o[k];
  if (o.g !== undefined && (typeof o.g !== 'string' || o.g.length > 40)) delete o.g;
  if (o.live !== undefined) { const l = cleanLive(o.live); if (l) o.live = l; else delete o.live; }
  return o as T;
};
const pick = <T extends string>(v: unknown, ok: readonly T[], dflt: T | undefined): T | undefined => (ok.includes(v as T) ? v as T : dflt);

/** How far a link's words were pulled, checked. */
const pulled = (v: unknown): DLink['ld'] => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>, out: Record<string, [number, number]> = {};
  for (const k of ['m', 'a', 'b']) { const q = o[k]; if (Array.isArray(q) && q.length === 2 && q.every(n => typeof n === 'number' && Number.isFinite(n))) out[k] = [q[0], q[1]]; }
  return out;
};

/** Light validation of JSON read from a file, so a damaged or crafted drawing cannot break the editor or run anything:
 *  rich text is cleaned, colours must be #rrggbb, sizes are kept positive and sane, and lists are capped. */
export function sanitizePage(raw: unknown): DPage {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const arr = <T>(k: string, ok: (x: Record<string, unknown>) => boolean) =>
    (Array.isArray(r[k]) ? (r[k] as unknown[]).slice(0, PAGE_MAX_ITEMS) : []).filter((x): x is T => !!x && typeof x === 'object' && ok(x as Record<string, unknown>)) as T[];
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const str = (v: unknown) => typeof v === 'string';
  const pos = (v: unknown) => num(v) && (v as number) > 0;
  const size = <T extends { fs?: number; size?: number }>(x: T): T => ({ ...x, ...(x.fs !== undefined ? { fs: clamp(x.fs, 4, 400) } : {}), ...(x.size !== undefined ? { size: clamp(x.size, 4, 400) } : {}) });
  const port = (q: unknown) => { const o = q as { u?: unknown; v?: unknown } | undefined; return o && num(o.u) && num(o.v) ? { u: clamp(o.u, -1, 1)!, v: clamp(o.v, -1, 1)! } : undefined; };
  const boxes = arr<DBox>('boxes', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && pos(x.h));
  const ids = new Set(boxes.map(b => b.id));
  return {
    ...(typeof r.title === 'string' && r.title.trim() ? { title: r.title.slice(0, 60) } : {}),
    ...(r.legend && typeof r.legend === 'object' && num((r.legend as { x: unknown }).x) && num((r.legend as { y: unknown }).y) ? { legend: { x: (r.legend as { x: number }).x, y: (r.legend as { y: number }).y } } : {}),
    boxes: boxes.map(b => {
      const o: DBox = common({ ...b, text: textOf(b.text), shape: SHAPES.has(b.shape) ? b.shape : 'box' });
      const props = cleanProps(b.props);
      if (props) o.props = props; else delete o.props;
      if (typeof o.icon !== 'string' || o.icon.length > 40) delete o.icon;
      if (o.go !== undefined && !(Number.isInteger(o.go) && o.go > 0 && o.go < 100000)) delete o.go;
      if (o.rot !== undefined && typeof o.rot !== 'number') delete o.rot;
      return cleanOrigin(size(colour(rotOut(o), 'color', 'fill')));
    }),
    texts: arr<DText>('texts', x => str(x.id) && num(x.x) && num(x.y)).map(t => cleanOrigin(size(colour(common({ ...t, text: textOf(t.text) }), 'color')))),
    notes: arr<DNote>('notes', x => str(x.id) && num(x.x) && num(x.y)).map(n => size(common({ ...n, text: textOf(n.text) }))),
    links: arr<DLink>('links', x => str(x.id) && ids.has(x.a as string) && ids.has(x.b as string)).map(l => colour({ ...common(l), dash: pick(l.dash, ['', 'dash', 'dot'] as const, undefined), arrow: pick(l.arrow, ['', 'to', 'from', 'both'] as const, undefined), curve: pick(l.curve, ['', 'elbow'] as const, undefined), label: typeof l.label === 'string' ? l.label.slice(0, 500) : undefined, la: typeof l.la === 'string' ? l.la.slice(0, 200) : undefined, lb: typeof l.lb === 'string' ? l.lb.slice(0, 200) : undefined, ld: pulled(l.ld), em: num(l.em) ? l.em : undefined, lt: l.lt === undefined || (typeof l.lt === 'string' && /^[a-z0-9]{1,8}$/.test(l.lt)) ? l.lt : undefined, ja: port(l.ja), jb: port(l.jb), ...(l.width !== undefined ? { width: clamp(l.width, 0.25, 40) } : {}) }, 'color')),
    // every row as wide as the column list, so no cell is drawn outside the table
    tables: arr<DTable>('tables', x => str(x.id) && num(x.x) && num(x.y) && Array.isArray(x.rows) && Array.isArray(x.cols) && (x.cols as unknown[]).length > 0).map(t => {
      const cols = t.cols.slice(0, TABLE_MAX_COLS).map(w => (Number.isFinite(w) && w > 0 ? Number(w) : 80));
      return cleanOrigin(size(common({ ...t, cols, rows: t.rows.slice(0, TABLE_MAX_ROWS).map(r => { const row = (Array.isArray(r) ? r : []).slice(0, cols.length).map(textOf); while (row.length < cols.length) row.push(''); return row; }), header: !!t.header })));
    }),
    pics: arr<DPic>('pics', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && pos(x.h) && typeof x.src === 'string' && /^data:image\/(png|jpeg);base64,/.test(x.src as string)).map(p => cleanOrigin(common(p))),
    frames: arr<DFrame>('frames', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && typeof x.html === 'string').map(f => colour({ ...common(f), html: cleanFrameHtml(f.html), h: Number.isFinite(f.h) && f.h > 0 ? f.h : 20, flow: cleanFlow(f.flow) }, 'fill', 'border')),
    covers: arr<DCover>('covers', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && pos(x.h)).map(c => ({ ...c, fill: typeof c.fill === 'string' && HEX.test(c.fill) ? c.fill : '#FFFFFF' })),
    ink: arr<DInk>('ink', x => str(x.id) && Array.isArray(x.pts)).map(k => colour({ ...common(k), kind: pick(k.kind, ['pen', 'marker', 'hl', 'arrow'] as const, 'pen')!, col: typeof k.col === 'string' && HEX.test(k.col) ? k.col : '#16181D', pts: k.pts.slice(0, INK_MAX_POINTS).filter(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite)).map(p => [p[0], p[1], clamp(p[2] ?? 2, 0.1, 200)!] as [number, number, number]) })),
  };
}

/** A document body's page settings, checked. */
function cleanFlow(v: unknown): DFrame['flow'] {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.margin !== 'number' || !Number.isFinite(o.margin)) return undefined;
  return { margin: Math.min(400, Math.max(0, o.margin)), ...(typeof o.numbers === 'boolean' ? { numbers: o.numbers } : {}), ...(o.paper === 'a4' || o.paper === 'letter' ? { paper: o.paper } : {}), ...(typeof o.landscape === 'boolean' ? { landscape: o.landscape } : {}), ...(typeof o.bg === 'string' && HEX.test(o.bg) ? { bg: o.bg } : {}) };
}

/** Rotation as its own field: older files kept it in props.rot, where it was also printed in the box. */
function rotOut(b: DBox): DBox {
  const out = { ...b };
  let r = typeof out.rot === 'number' ? out.rot : 0;
  if (out.props && typeof out.props === 'object' && 'rot' in out.props) {
    if (!r) r = Number(textOf(out.props.rot));
    const { rot: _old, ...rest } = out.props;
    out.props = rest;
  }
  r = Number.isFinite(r) ? ((Math.round(r) % 360) + 360) % 360 : 0;
  if (r) out.rot = r; else delete out.rot;
  return out;
}

/** Everything on a page moved by the same amount, except the one item named. */
export function movePage(p: DPage, dx: number, dy: number, except = ''): void {
  for (const list of [p.boxes, p.texts, p.notes, p.tables, p.pics, p.frames ?? [], p.covers ?? []]) for (const x of list) if (x.id !== except) { x.x += dx; x.y += dy; }
  for (const k of p.ink) k.pts = k.pts.map(([x, y, w]) => [x + dx, y + dy, w]);
  if (p.legend) p.legend = { x: p.legend.x + dx, y: p.legend.y + dy };
}

/** Every page read from older files gets the newer lists too. */
export const normalizePage = (p: Partial<DPage>): DPage => ({ ...emptyPage(), ...p });

/** Table grid limits (TopoDraw 2.9.2 DR292: 200 rows x 30 columns, with a message for what is cut). */
export const TABLE_MAX_ROWS = 200, TABLE_MAX_COLS = 30;

/** Quote-aware TSV parse (Excel copies cells with tabs; a cell with a tab or newline is quoted). */
export function parseTsv(text: string): { rows: string[][]; cut: string } {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const t = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  /* a loop, not Math.max(...): a paste of many thousand rows would overflow the stack */
  let width = 0;
  for (const r of rows) if (r.length > width) width = r.length;
  let cut = '';
  if (rows.length > TABLE_MAX_ROWS || width > TABLE_MAX_COLS) cut = `Only the first ${Math.min(rows.length, TABLE_MAX_ROWS)} rows and ${Math.min(width, TABLE_MAX_COLS)} columns were kept (the paste had ${rows.length} x ${width}).`;
  const W = Math.min(width, TABLE_MAX_COLS);
  return { rows: rows.slice(0, TABLE_MAX_ROWS).map(r => [...r.slice(0, W), ...Array(Math.max(0, W - r.length)).fill('')]), cut };
}
