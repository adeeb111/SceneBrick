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
  /** Turned this many degrees round its centre (older files kept it as props.rot). */
  rot?: number;
  origin?: Origin;
}
/** Where a piece came from when it was copied in (a chart from a spreadsheet, packets from a capture, a table read from
 *  a photo): shown in Inspect ▸ Sources so a number in a report can always be traced back. Not a link: see LiveRef. */
export interface Origin { file: string; where?: string; at: number }
/** A Live Brick: this item shows a project workbook's cell or chart and updates with it. */
export interface LiveRef { book: string; sheet: string; /** the sheet's lasting id (a rename keeps it); older items have only the name */ sheetId?: string; range: { r: number; c: number; r2: number; c2: number }; chart?: { type: 'bar' | 'line' | 'pie'; title: string; w: number; h: number } }
export interface DText { id: string; text: string; x: number; y: number; size?: number; color?: string; b?: boolean; mono?: boolean; layer?: 'drawing' | 'notes'; live?: LiveRef; origin?: Origin }
export interface DNote { id: string; text: string; x: number; y: number }
export interface DLink {
  id: string; a: string; b: string; label?: string; color?: string; width?: number;
  dash?: '' | 'dash' | 'dot'; arrow?: '' | 'to' | 'from' | 'both'; curve?: '' | 'elbow';
  em?: number;                                             /* right-angle middle shift */
  ja?: Port; jb?: Port;
  radio?: boolean;                                         /* a wireless (radio) link: drawn as waves, not a cable */
  lt?: string;                                             /* a TopoDraw link type (linktypes.ts): its colour, dash, weight */
}
export interface DInk {
  id: string; col: string; kind: 'pen' | 'marker' | 'hl' | 'arrow';
  straight?: boolean;                                      /* drawn point to point, not smoothed (CAD lines, area sides) */
  pts: [number, number, number][];                         /* x, y, width */
  lock?: boolean; layer?: 'drawing' | 'notes';
}
/** A table (TopoDraw "Add > Table" or a paste from Excel). Top-left placed; widths per column. */
export interface DTable { id: string; x: number; y: number; cols: number[]; rows: string[][]; header: boolean; fs?: number; lock?: boolean; layer?: 'drawing' | 'notes'; origin?: Origin }
/** A picture (pasted screenshot or imported image / icon). `src` is a PNG or JPEG data URI. */
export interface DPic { id: string; x: number; y: number; w: number; h: number; src: string; lock?: boolean; layer?: 'drawing' | 'notes'; live?: LiveRef; origin?: Origin }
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
    boxes: boxes.map(b => cleanOrigin(size(colour(rotOut({ ...b, text: String(b.text ?? ''), shape: (b.shape || 'box') as Shape }), 'color', 'fill')))),
    texts: arr<DText>('texts', x => str(x.id) && num(x.x) && num(x.y)).map(t => cleanOrigin(size(colour({ ...t, text: String(t.text ?? '') }, 'color')))),
    notes: arr<DNote>('notes', x => str(x.id) && num(x.x) && num(x.y)).map(n => ({ ...n, text: String(n.text ?? '') })),
    links: arr<DLink>('links', x => str(x.id) && ids.has(x.a as string) && ids.has(x.b as string)).map(l => colour({ ...l, label: typeof l.label === 'string' ? l.label.slice(0, 500) : undefined, em: num(l.em) ? l.em : undefined, lt: l.lt === undefined || (typeof l.lt === 'string' && /^[a-z0-9]{1,8}$/.test(l.lt)) ? l.lt : undefined, ja: port(l.ja), jb: port(l.jb), ...(l.width !== undefined ? { width: clamp(l.width, 0.25, 40) } : {}) }, 'color')),
    // every row as wide as the column list, so no cell is drawn outside the table
    tables: arr<DTable>('tables', x => str(x.id) && num(x.x) && num(x.y) && Array.isArray(x.rows) && Array.isArray(x.cols) && (x.cols as unknown[]).length > 0).map(t => {
      const cols = t.cols.slice(0, TABLE_MAX_COLS).map(w => (Number.isFinite(w) && w > 0 ? Number(w) : 80));
      return cleanOrigin(size({ ...t, cols, rows: t.rows.slice(0, TABLE_MAX_ROWS).map(r => { const row = (Array.isArray(r) ? r : []).slice(0, cols.length).map(c => String(c ?? '')); while (row.length < cols.length) row.push(''); return row; }), header: !!t.header }));
    }),
    pics: arr<DPic>('pics', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && pos(x.h) && typeof x.src === 'string' && /^data:image\/(png|jpeg);base64,/.test(x.src as string)).map(cleanOrigin),
    frames: arr<DFrame>('frames', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && typeof x.html === 'string').map(f => colour({ ...f, html: cleanFrameHtml(f.html), h: Number.isFinite(f.h) && f.h > 0 ? f.h : 20 }, 'fill', 'border')),
    covers: arr<DCover>('covers', x => str(x.id) && num(x.x) && num(x.y) && pos(x.w) && pos(x.h)).map(c => ({ ...c, fill: HEX.test(c.fill) ? c.fill : '#FFFFFF' })),
    ink: arr<DInk>('ink', x => str(x.id) && Array.isArray(x.pts)).map(k => colour({ ...k, col: typeof k.col === 'string' && HEX.test(k.col) ? k.col : '#16181D', pts: k.pts.slice(0, INK_MAX_POINTS).filter(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite)).map(p => [p[0], p[1], clamp(p[2] ?? 2, 0.1, 200)!] as [number, number, number]) })),
  };
}

/** Rotation as its own field: older files kept it in props.rot, where it was also printed in the box. */
function rotOut(b: DBox): DBox {
  const out = { ...b };
  let r = Number(out.rot ?? 0);
  if (out.props && typeof out.props === 'object' && 'rot' in out.props) {
    if (!r) r = Number(out.props.rot);
    const { rot: _old, ...rest } = out.props;
    out.props = rest;
  }
  r = Number.isFinite(r) ? ((Math.round(r) % 360) + 360) % 360 : 0;
  if (r) out.rot = r; else delete out.rot;
  return out;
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
