// Draw: TopoDraw in SceneBrick. Boxes, device icons for your job, connectors with link types, text, pen and
// highlighter, pictures (screenshots), tables, network kit pieces, Mermaid and CLI pastes, and hand-drawn looks.
// Redraw is narrow: only the items that changed are rewritten in the SVG (the fix Topogram needed), and a pen stroke
// in progress is one path updated on its own.
import type { Base } from '../studio/workspace';
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { announce, keepFocus, quietFocus, esc, ask, dialog } from '../ui/dom';
import { COLORS } from '../core/marks';
import { settings, guardLeave } from '../studio/studio';
import { isLive, isShown, registerDraw, saveFromDraw, modeSwitch, wireModeSwitch, onClose } from '../studio/workspace';
import { movePage, emptyPage, PAGE_MAX_ITEMS, normalizePage, sanitizePage, uid, bbOf, parseTsv, type DPage, type DBox, type DNote, type DText, type Shape, type DLink } from '../core/draw/model';
import { toPrims, toSvg, boxIndex, cellRect, rowH, type Prim } from '../core/draw/display';
import { GLYPH } from '../core/draw/glyphs';
import { deviceGroups, packsFor, deviceName } from '../core/draw/device-sets';
import { LINK_TYPES, LINK_GROUPS } from '../core/draw/linktypes';
import { NET_KIT, kitClip } from '../core/draw/netkit';
import { looksLikeMermaid, parseMermaid, mermaidClip, type Clip } from '../core/draw/mermaid';
import { LOOKS, drawLook } from '../core/draw/looks';
import { smooth } from '../core/draw/geometry';
import { svgShapes, shapesBounds, wordsToBoxes } from './import';
import { hasFiles } from '../studio/drop';
import { fieldsOf, valuesOf, partBlob, type Field, type McpTool } from '../core/mcp';

type Tool = 'select' | 'box' | 'text' | 'link' | 'pen' | 'hl' | 'device' | 'erase' | 'note';
const SHAPES: [Shape, string][] = [['box', 'Box'], ['circle', 'Circle'], ['diamond', 'Decision'], ['slant', 'Input / output'], ['cloud', 'Cloud'], ['router', 'Router'], ['switch', 'Switch'], ['server', 'Server'], ['stamp', 'Stamp']];
/* these are device icons now: offered as a shape only on a box that already is one */
const NET_SHAPES = new Set<Shape>(['router', 'switch', 'server', 'cloud']);
/** The most a paste may hold: more is refused, not drawn until the page freezes. */
const PASTE_MAX_LINES = 20000, PASTE_MAX_CHARS = 2_000_000;
/* the colours every page has, and two more */
const COLS = [COLORS[3], COLORS[4], COLORS[0], COLORS[2], COLORS[1], '#7f77dd', '#888780'], COL_NAMES = ['Blue', 'Black', 'Red', 'Green', 'Orange', 'Violet', 'Grey'];
const glyphSvg = (id: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${GLYPH[id] ?? ''}"/></svg>`;

/** Draw opened from Edit on one picture: the picture is the locked background, and Save saves them together. */
export interface DrawOnPicture { base: Base; name: string; back: () => void; shapes?: string | null }
const BASE = 'DP:base';

export async function draw(main: HTMLElement, arg: string, onPic?: DrawOnPicture): Promise<void> {
  /* arg: "<collection>/<label>" to open a saved drawing; "diagram" for an AI app's diagram; empty for a new one */
  let page: DPage = emptyPage();
  const startText = arg === 'diagram' ? await api.diagramTake().catch(() => '') : '';
  let where: { collection: string; label: string } | null = null;
  if (arg === 'recover') {
    /* a damaged recovery file opens an empty drawing, not a broken page */
    try {
      const r = JSON.parse(await api.recoveryRead('draw'));
      page = normalizePage(sanitizePage(r?.page));
      const w = r?.where;
      where = w && typeof w.collection === 'string' && typeof w.label === 'string' ? { collection: w.collection, label: w.label } : null;
    } catch { page = emptyPage(); where = null; toast('That drawing could not be read.', true); }
  } else if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), label = arg.slice(i + 1).replace(/\.png$/i, '');
    const json = await api.sceneRead(collection, label);
    if (json) {
      try { const d = JSON.parse(json); page = normalizePage(sanitizePage(d.page ?? d)); where = { collection, label }; }
      catch { toast('That drawing could not be read.', true); }
    }
  }
  /* shapes kept with a saved picture come back as shapes, on the picture as it is now */
  if (onPic?.shapes) { try { page = normalizePage(sanitizePage(JSON.parse(onPic.shapes))); } catch { page = emptyPage(); } }
  if (onPic) movePage(page, onPic.base.dx, onPic.base.dy);
  if (onPic) page.pics.push({ id: BASE, x: 0, y: 0, w: onPic.base.w, h: onPic.base.h, src: onPic.base.src, lock: true });
  /* left while it loaded: a newer page is shown now, and must not be taken over */
  if (!main.isConnected) return;
  run(main, page, where, onPic, startText, arg === 'recover');
}

/** Shapes on the clipboard, for another place in this or another drawing. */
const SHAPES_MIME = 'application/x-scenebrick-shapes';

function run(main: HTMLElement, startPage: DPage, startWhere: { collection: string; label: string } | null, onPic?: DrawOnPicture, startText = '', recovered = false): void {
  let page = startPage, where = startWhere;
  let tool: Tool = 'select', shape: Shape = 'box', color = COLS[0], linkType = '', device = '';
  const network = () => settings.job === 'network';
  /* a new line gets the arrow chosen last */
  let lastArrow: DLink['arrow'] = network() ? '' : 'to';
  const sel = new Set<string>();
  let vb = { x: -40, y: -40, w: 1400, h: 860 };
  let gridSnap = true;
  /* undo keeps whole pages as text; pictures inside make them big, so the list is capped by size as well as count */
  const undo: string[] = [], redo: string[] = [];
  /* work brought back after a crash is not saved anywhere yet */
  let changes = 0, savedAt = recovered ? -1 : 0;
  const dirty = () => changes !== savedAt;
  /* on a picture from Edit: the changes Edit has been given */
  let handed = changes;
  /* the network kit and the link types (Packet, Mobile, TDM) are for network work only; everyone else gets plain lines.
     Read each time: the job is chosen at first run, maybe while this page is already open. */
  const shapes = (cur?: Shape) => SHAPES.filter(([s]) => !NET_SHAPES.has(s) || s === cur);

  main.innerHTML = `<div class="dw">
    <div class="dw-top row" style="flex-wrap:nowrap;height:52px;box-sizing:border-box;overflow-x:auto;overflow-y:hidden">
      ${onPic ? `<button class="btn ghost" data-a="back" title="Back" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      ${modeSwitch('draw')}` : ''}
      <b style="flex:0 .25 auto;min-width:72px;max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(onPic?.name ?? where?.label ?? 'New drawing')}</b><span class="spacer"></span>
      <button class="btn ghost" data-a="undo" title="Undo (Ctrl+Z)" aria-label="Undo (Ctrl+Z)">${icons.undo}</button>
      <button class="btn ghost" data-a="redo" title="Redo (Ctrl+Y)" aria-label="Redo (Ctrl+Y)">${icons.undo.replace('<svg', '<svg style="transform:scaleX(-1)"')}</button>
      <button class="btn ghost" data-a="grid" title="Snap to grid" aria-label="Snap to grid">${icons.snap}</button>
      <button class="btn ghost" data-a="notes" aria-pressed="true" title="Show or hide the notes layer">${icons.note} Notes</button>
      <button class="btn ghost" data-a="fit" title="Show the whole drawing (Ctrl+0). Ctrl+1 is full size."><span data-v="zoom">100%</span></button>
      <select data-a="export" data-menu aria-label="Export"><option value="">Export…</option><option value="png">Picture (PNG)</option><option value="svg">SVG</option><option value="copy">Copy picture</option><optgroup label="In a hand-drawn look">${LOOKS.map(l => `<option value="look:${l.id}">${l.name}</option>`).join('')}</optgroup></select>
      <button class="btn primary" data-a="save">${icons.save} Save</button>
    </div>
    <div class="dw-body">
      <div class="dw-tools">${([
        ['select', icons.mouse, 'Select and move (V)'], ['box', icons.box, 'Shape (R)'], ['text', icons.text, 'Text (T)'], ['link', icons.draw, 'Connect (C)'],
        ['device', icons.screen, 'Device icon (D)'], ['note', icons.note, 'Sticky note (N)'], ['pen', icons.pen, 'Pen (P)'], ['hl', icons.marker, 'Highlighter (H)'], ['erase', icons.eraser, 'Erase (E)'],
      ] as [Tool, string, string][]).map(([t, ic, tip]) => `<button data-t="${t}" title="${tip}" aria-label="${tip}">${ic}</button>`).join('')}
        <span class="dw-sep"></span>
        <button data-x="pic" title="Picture or screenshot" aria-label="Picture or screenshot">${icons.collect}</button>
        ${network() ? `<button data-x="kit" title="Network kit pieces" aria-label="Network kit pieces">${icons.kit}</button>` : ''}
        <button data-x="paste" title="Paste CLI, a table or Mermaid" aria-label="Paste CLI, a table or Mermaid">${icons.paste}</button>
        ${settings.mcp_client ? `<button data-x="ai" title="AI tools" aria-label="AI tools">${icons.spark}</button>` : ''}
        <span class="dw-sep"></span>
        <div class="dw-cols">${COLS.map((c, i) => `<button data-c="${c}" class="${i ? '' : 'on'}" title="${COL_NAMES[i]}" aria-label="${COL_NAMES[i]}" aria-pressed="${!i}"><span class="dw-sw" style="background:${c}"></span></button>`).join('')}</div>
      </div>
      <div class="dw-mid"><div class="dw-props row" role="group" aria-label="What is selected"></div><div class="dw-stage"><svg class="dw-svg" xmlns="http://www.w3.org/2000/svg" tabindex="0" role="application" aria-label="Drawing. Tab picks the next item, Enter adds or edits, arrows move, F6 goes to its controls."><defs><pattern id="dwgrid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#e3e6ee" stroke-width="0.8"/></pattern></defs>
        <rect class="dw-bg" x="-100000" y="-100000" width="200000" height="200000" fill="url(#dwgrid)"/><g class="dw-items"></g><g class="dw-live"></g><g class="dw-ui"></g></svg><span class="seen-not" role="status" data-v="now"></span></div></div>
      <aside class="dw-pop" hidden></aside>
    </div></div>`;
  const svg = main.querySelector<SVGSVGElement>('.dw-svg')!;
  const stage = main.querySelector<HTMLElement>('.dw-stage')!;
  const itemsG = main.querySelector<SVGGElement>('.dw-items')!;
  const liveG = main.querySelector<SVGGElement>('.dw-live')!;
  const uiG = main.querySelector<SVGGElement>('.dw-ui')!;
  const pop = main.querySelector<HTMLElement>('.dw-pop')!;
  const props = main.querySelector<HTMLElement>('.dw-props')!;
  /* the job may be chosen (first run) after this page opened: the kit button follows it */
  let jobSeen = settings.job;
  function followJob(): void {
    if (settings.job === jobSeen) return;
    jobSeen = settings.job;
    const kit = main.querySelector('[data-x="kit"]');
    if (network() && !kit) main.querySelector('[data-x="pic"]')!.insertAdjacentHTML('afterend', `<button data-x="kit" title="Network kit pieces" aria-label="Network kit pieces">${icons.kit}</button>`);
    if (!network() && kit) kit.remove();
    if (device && !deviceGroups(packsFor(settings.job)).some(([, l]) => l.some(([id]) => id === device))) device = '';
    pop.hidden = true; propsHtml = '-'; render();
  }

  /* ---------- narrow redraw: one <g> per item, rewritten only when its markup changed ---------- */
  const shown = new Map<string, { el: SVGGElement; html: string }>();
  function render(): void {
    const prims = toPrims(page, { notes: showNotes });
    const by = groupPrims(prims);
    const order = [...by.keys()];
    for (const [id, v] of shown) if (!by.has(id)) { v.el.remove(); shown.delete(id); }
    let prev: SVGGElement | null = null;
    const ix = boxIndex(page);
    for (const id of order) {
      /* worked out once per item, through the index (a search per item made a big drawing slow) */
      const rt = rotOf(id, ix);
      const html = toSvg(by.get(id)!, sel) + (rt ? `<!--${rt}-->` : '');
      let v = shown.get(id);
      if (!v) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
        el.dataset.item = id;
        el.innerHTML = html;
        v = { el, html };
        shown.set(id, v);
      } else if (v.html !== html) { v.el.innerHTML = html; v.html = html; }
      if (rt) v.el.setAttribute('transform', rt); else v.el.removeAttribute('transform');
      const want: ChildNode | null = prev ? prev.nextSibling : itemsG.firstChild;
      if (want !== v.el) itemsG.insertBefore(v.el, want);
      prev = v.el;
    }
    drawHandles();
    renderProps();
  }
  /* during a drag, many moves in one frame make one redraw */
  let queued = false;
  const renderSoon = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; render(); }); };
  /* rotation lives in a box's own field (rot, degrees) and turns the whole item around its centre */
  function rotOf(id: string, ix: Map<string, DBox>): string {
    const b = ix.get(id);
    const r = Number(b?.rot ?? 0);
    return b && r ? `rotate(${r} ${b.x} ${b.y})` : '';
  }
  /* primitives grouped by item, in drawing order (pushed in place: copying the list per primitive was slow) */
  function groupPrims(prims: Prim[], skip?: string): Map<string, Prim[]> {
    const by = new Map<string, Prim[]>();
    for (const p of prims) {
      if (p.id === skip) continue;
      const g = by.get(p.id);
      if (g) g.push(p); else by.set(p.id, [p]);
    }
    return by;
  }
  function itemsSvg(skipBase = false): string {
    const by = groupPrims(toPrims(page, { notes: showNotes }), skipBase ? BASE : undefined);
    const ix = boxIndex(page);
    return [...by].map(([id, ps]) => { const r = rotOf(id, ix); return r ? `<g transform="${r}">${toSvg(ps)}</g>` : toSvg(ps); }).join('');
  }
  let showNotes = true;
  const notesOn = (on: boolean) => { showNotes = on; main.querySelector('[data-a="notes"]')?.setAttribute('aria-pressed', String(on)); };
  function applyView(): void {
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    main.querySelector('[data-v="zoom"]')!.textContent = `${Math.round((svg.clientWidth / vb.w) * 100)}%`;
  }
  /** Everything drawn, in view (never larger than full size). */
  function fitAll(): void {
    const b = itemsG.getBBox(), W = Math.max(1, svg.clientWidth), H = Math.max(1, svg.clientHeight);
    const w = b.width ? Math.max(W, (b.width + 80), (b.height + 80) * (W / H)) : W, h = w * (H / W);
    vb = b.width ? { x: b.x + b.width / 2 - w / 2, y: b.y + b.height / 2 - h / 2, w, h } : { x: -40, y: -40, w, h };
    applyView(); drawHandles();
  }
  /** The view `f` times as wide, around one point (its middle unless given). */
  function zoomBy(f: number, at = { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 }): void {
    const nw = Math.max(100, Math.min(40000, vb.w * f)), k = nw / vb.w;
    vb = { x: at.x - (at.x - vb.x) * k, y: at.y - (at.y - vb.y) * k, w: nw, h: vb.h * k };
    applyView(); drawHandles();
  }
  function fitView(): void {
    const r = svg.getBoundingClientRect();
    vb.h = vb.w * (r.height / Math.max(1, r.width));
    applyView();
  }

  /* ---------- history ---------- */
  /** The page for undo, without the picture underneath: that comes from Edit, which has its own undo, and keeping a
   *  copy of it in every step would cost the whole picture each time. */
  function pageJson(): string {
    const b = page.pics.find(x => x.id === BASE);
    if (!b) return JSON.stringify(page);
    const src = b.src;
    b.src = '';
    try { return JSON.stringify(page); } finally { b.src = src; }
  }
  function snap(): void {
    undo.push(pageJson());
    let size = undo.reduce((t, x) => t + x.length, 0);
    while (undo.length > 1 && (undo.length > 60 || size > 150_000_000)) size -= undo.shift()!.length;
    redo.length = 0; changes++;
  }
  function back(from: string[], to: string[]): void {
    const s = from.pop(); if (!s) return;
    const now = page.pics.find(x => x.id === BASE);
    to.push(pageJson()); page = normalizePage(JSON.parse(s));
    /* the picture underneath stays as it is now (it may have been cropped in Edit since) */
    const b = page.pics.find(x => x.id === BASE);
    if (b && now) { b.src = now.src; b.w = now.w; b.h = now.h; }
    sel.clear(); changes++; render();
  }

  /* ---------- finding things ---------- */
  const pt = (e: PointerEvent | MouseEvent) => {
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const sn = (v: number) => (gridSnap ? Math.round(v / 10) * 10 : v);
  /* the picture from Edit is the background: it cannot be picked, moved or deleted here. Found by where the pointer
     is, not by the event's target: after a pointer capture, a double-click's target is the whole drawing. */
  const itemAt = (e: MouseEvent): string | null => {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!itemsG.contains(el)) continue;
      const id = (el.closest('[data-item]') as SVGGElement | null)?.dataset.item ?? null;
      if (id) return id === BASE ? null : id;
    }
    return null;
  };
  const boxAt = (p: { x: number; y: number }) => [...page.boxes].reverse().find(b => { const bb = bbOf(b); return p.x >= bb.left && p.x <= bb.right && p.y >= bb.top && p.y <= bb.bottom; });
  /* one item, or a whole selection in one pass over the page (not one pass per selected item) */
  function moveItem(ids: string | Set<string>, dx: number, dy: number): void {
    const has = typeof ids === 'string' ? (id: string) => id === ids : (id: string) => ids.has(id);
    for (const b of page.boxes) if (has(b.id)) { b.x += dx; b.y += dy; }
    for (const t of page.texts) if (has(t.id)) { t.x += dx; t.y += dy; }
    for (const t of page.notes) if (has(t.id)) { t.x += dx; t.y += dy; }
    for (const t of page.tables) if (has(t.id)) { t.x += dx; t.y += dy; }
    for (const t of page.pics) if (has(t.id)) { t.x += dx; t.y += dy; }
    for (const k of page.ink) if (has(k.id)) k.pts = k.pts.map(([x, y, w]) => [x + dx, y + dy, w]);
  }
  function removeItems(ids: Set<string>): void {
    ids.delete(BASE);
    page.boxes = page.boxes.filter(b => !ids.has(b.id));
    const left = new Set(page.boxes.map(b => b.id));
    page.links = page.links.filter(l => !ids.has(l.id) && left.has(l.a) && left.has(l.b));
    page.texts = page.texts.filter(x => !ids.has(x.id)); page.notes = page.notes.filter(x => !ids.has(x.id));
    page.tables = page.tables.filter(x => !ids.has(x.id)); page.pics = page.pics.filter(x => !ids.has(x.id)); page.ink = page.ink.filter(x => !ids.has(x.id));
  }
  function addClip(c: Clip): void {
    snap();
    const p = c.page;
    page.boxes.push(...p.boxes); page.links.push(...p.links); page.texts.push(...p.texts); page.ink.push(...p.ink);
    page.tables.push(...(p.tables ?? [])); page.pics.push(...(p.pics ?? [])); page.notes.push(...(p.notes ?? []));
    sel.clear(); [...p.boxes, ...p.texts].forEach(x => sel.add(x.id));
    render();
  }
  /* ---------- groups, copies ---------- */
  const everything = () => [...page.boxes, ...page.texts, ...page.notes, ...page.tables, ...page.pics, ...page.ink] as { id: string; g?: string }[];
  /** These items, and all that is in a group with one of them (with the lines between them). */
  function grouped(ids: Iterable<string>): Set<string> {
    const out = new Set(ids), all = everything(), gs = new Set(all.filter(x => x.g && out.has(x.id)).map(x => x.g));
    if (!gs.size) return out;
    all.forEach(x => { if (x.g && gs.has(x.g) && x.id !== BASE) out.add(x.id); });
    page.links.forEach(l => { if (out.has(l.a) && out.has(l.b)) out.add(l.id); });
    return out;
  }
  function group(on: boolean): void {
    const of = everything().filter(x => sel.has(x.id));
    if (on ? of.length < 2 : !of.some(x => x.g)) return;
    snap();
    const g = uid('DB:');
    of.forEach(x => { if (on) x.g = g; else delete x.g; });
    render(); toast(on ? 'Grouped' : 'Not grouped any more');
  }
  /** What is picked as a page of its own, with the lines between its shapes. Null: nothing to copy. */
  function copyOf(ids: Set<string>): DPage | null {
    const has = (x: { id: string }) => ids.has(x.id) && x.id !== BASE, boxes = page.boxes.filter(has), in2 = new Set(boxes.map(b => b.id));
    const p: DPage = { ...normalizePage({}), boxes, links: page.links.filter(l => in2.has(l.a) && in2.has(l.b)), texts: page.texts.filter(has), notes: page.notes.filter(has), tables: page.tables.filter(has), pics: page.pics.filter(has), ink: page.ink.filter(has) };
    return p.boxes.length + p.texts.length + p.notes.length + p.tables.length + p.pics.length + p.ink.length ? structuredClone(p) : null;
  }
  /** Puts such a copy in, `by` to the right and down, with names of its own, and picks it. */
  function putIn(c: DPage, by: number): void {
    snap();
    const p = structuredClone(c), to = new Map<string, string>(), gs = new Map<string, string>();
    const list = [p.boxes, p.texts, p.notes, p.tables, p.pics, p.ink] as { id: string; g?: string }[][];
    for (const l of list) for (const x of l) {
      const id = uid(`${x.id.slice(0, x.id.indexOf(':') + 1) || 'DB:'}` as 'DB:');
      to.set(x.id, id); x.id = id;
      if (x.g) { if (!gs.has(x.g)) gs.set(x.g, uid('DB:')); x.g = gs.get(x.g); }
    }
    for (const l of p.links) { l.id = uid('DL:'); l.a = to.get(l.a)!; l.b = to.get(l.b)!; }
    movePage(p, by, by);
    page.boxes.push(...p.boxes); page.links.push(...p.links); page.texts.push(...p.texts); page.notes.push(...p.notes); page.tables.push(...p.tables); page.pics.push(...p.pics); page.ink.push(...p.ink);
    sel.clear(); for (const l of [...list, p.links]) l.forEach(x => sel.add(x.id));
    render();
  }
  const centre = () => ({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 });
  /** Where something new goes: the middle of the view if it is empty there, otherwise below everything already drawn
   *  (the view follows), so a kit piece or a paste never lands on top of existing work. */
  function freeSpot(h = 300): { x: number; y: number } {
    const c = centre();
    const b = itemsG.getBBox();
    if (!b.width) return c;
    const hits = (y: number) => !(c.x + 200 < b.x || c.x - 200 > b.x + b.width || y + h / 2 < b.y || y - h / 2 > b.y + b.height);
    if (!hits(c.y)) return c;
    const spot = { x: b.x + b.width / 2, y: b.y + b.height + 80 + h / 2 };
    vb.x = spot.x - vb.w / 2; vb.y = spot.y - vb.h / 2; applyView();
    return spot;
  }

  /* ---------- handles: resize the one selected box or picture ---------- */
  function single() {
    if (sel.size !== 1) return null;
    const id = [...sel][0];
    const b = page.boxes.find(x => x.id === id);
    if (b) return { kind: 'box' as const, id, x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const p = page.pics.find(x => x.id === id);
    if (p) return { kind: 'pic' as const, id, x: p.x + p.w, y: p.y + p.h };
    return null;
  }
  function drawHandles(): void {
    const s = single();
    const k = vb.w / Math.max(1, svg.clientWidth);
    uiG.innerHTML = s ? `<rect class="dw-h" x="${s.x - 5 * k}" y="${s.y - 5 * k}" width="${10 * k}" height="${10 * k}" style="fill:var(--accent2)" stroke="#fff" stroke-width="${k}"/>` : '';
  }

  /* ---------- pointer ---------- */
  let drag: { kind: 'move' | 'pan' | 'resize' | 'band' | 'ink' | 'link' | 'words' | 'size' | 'type'; part?: 'm' | 'a' | 'b'; from: { x: number; y: number }; last: { x: number; y: number }; id?: string; pts?: [number, number, number][]; a?: DBox; moved?: boolean; sx?: number; sy?: number } | null = null;
  /* two fingers: pinch to zoom, move to pan (touch screens and pens) */
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; c: { x: number; y: number } } | null = null;
  const spread = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; };
  svg.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.size === 2) { pinch = spread(); drag = null; liveG.innerHTML = ''; } } }, true);
  svg.addEventListener('pointermove', e => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && pinch) {
      e.stopImmediatePropagation();
      const now = spread(), k = vb.w / svg.clientWidth, f = pinch.d / Math.max(1, now.d);
      vb.x -= (now.c.x - pinch.c.x) * k; vb.y -= (now.c.y - pinch.c.y) * k;
      const r = svg.getBoundingClientRect(), cx = vb.x + (now.c.x - r.left) * k, cy = vb.y + (now.c.y - r.top) * k;
      vb = { x: cx - (cx - vb.x) * f, y: cy - (cy - vb.y) * f, w: vb.w * f, h: vb.h * f };
      pinch = now; applyView(); drawHandles();
    }
  }, true);
  const lift = (e: PointerEvent) => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
  svg.addEventListener('pointerup', lift, true); svg.addEventListener('pointercancel', lift, true);
  svg.addEventListener('pointerdown', e => {
    if (pinch || drag || e.button === 2) return;
    /* a press made from the keyboard (Enter) has no real pointer to capture */
    try { svg.setPointerCapture(e.pointerId); } catch { /* keyboard */ }
    const p = pt(e);
    if (e.button === 1 || spaceDown) { drag = { kind: 'pan', from: { x: e.clientX, y: e.clientY }, last: { x: e.clientX, y: e.clientY } }; return; }
    pop.hidden = true;
    if ((e.target as Element).classList.contains('dw-h')) { drag = { kind: 'resize', from: p, last: p, id: single()!.id, moved: false }; return; }
    const hit = itemAt(e);
    if (tool === 'erase') { if (hit) { snap(); removeItems(new Set([hit])); render(); } return; }
    if (tool === 'select') {
      if (hit) {
        const all = grouped([hit]), part = (e.target as Element).getAttribute('data-part');
        if (e.shiftKey) { const had = sel.has(hit); all.forEach(id => { if (had) sel.delete(id); else sel.add(id); }); }
        else if (!sel.has(hit)) { sel.clear(); all.forEach(id => sel.add(id)); }
        /* a line's words are pulled by themselves */
        if (part && !e.shiftKey) { drag = { kind: 'words', from: p, last: p, id: hit, part: part as 'm' | 'a' | 'b', moved: false }; render(); return; }
        /* Alt and drag: a copy goes along, the original stays */
        if (e.altKey && !e.shiftKey) { const c = copyOf(sel); if (c) { putIn(c, 0); drag = { kind: 'move', from: p, last: p, moved: true }; return; } }
        drag = { kind: 'move', from: p, last: p, moved: false };
      } else { if (!e.shiftKey) sel.clear(); drag = { kind: 'band', from: p, last: p }; }
      render(); return;
    }
    /* a device with no icon chosen would be a plain box: the picker opens instead */
    if (tool === 'device' && !device) { showPop('devices'); toast('Pick a device first'); return; }
    if (tool === 'box' || tool === 'device') {
      snap();
      const icon = tool === 'device' ? device : undefined;
      const b: DBox = icon
        ? { id: uid('DB:'), text: deviceName(icon, packsFor(settings.job)), shape: 'box', icon, x: sn(p.x), y: sn(p.y), w: 48, h: 48, fs: 13, color }
        : { id: uid('DB:'), text: '', shape, x: sn(p.x), y: sn(p.y), w: shape === 'circle' ? 80 : 130, h: shape === 'circle' ? 80 : 56, color };
      page.boxes.push(b);
      sel.clear(); sel.add(b.id);
      render();
      /* a drag sets a shape's size; the name is typed in place once the button is up */
      drag = { kind: 'size', from: p, last: p, id: b.id };
      return;
    }
    /* typed once the button is up: pressing it moves the keyboard to the drawing */
    if (tool === 'text' || tool === 'note') { drag = { kind: 'type', from: p, last: p }; return; }
    if (tool === 'link') { const a = boxAt(p); if (a) drag = { kind: 'link', from: p, last: p, a }; return; }
    if (tool === 'pen' || tool === 'hl') { drag = { kind: 'ink', from: p, last: p, pts: [[p.x, p.y, tool === 'hl' ? 14 : 2.2]] }; }
  });
  svg.addEventListener('pointermove', e => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      const k = vb.w / svg.clientWidth;
      vb.x -= (e.clientX - drag.last.x) * k; vb.y -= (e.clientY - drag.last.y) * k;
      drag.last = { x: e.clientX, y: e.clientY }; applyView(); return;
    }
    const p = pt(e);
    if (drag.kind === 'words') {
      const l = page.links.find(x => x.id === drag!.id), part = drag.part!;
      if (!drag.moved && Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < 3) return;
      if (!l) return;
      if (!drag.moved) { snap(); drag.moved = true; }
      const was = l.ld?.[part] ?? [0, 0];
      l.ld = { ...l.ld, [part]: [was[0] + p.x - drag.last.x, was[1] + p.y - drag.last.y] };
      drag.last = p; renderSoon(); return;
    }
    if (drag.kind === 'size') {
      const b = page.boxes.find(x => x.id === drag!.id), w = Math.abs(p.x - drag.from.x), h = Math.abs(p.y - drag.from.y);
      if (!b || (w < 8 && h < 8)) return;
      /* a device keeps its shape */
      if (b.icon) { b.w = b.h = Math.max(24, sn(Math.max(w, h))); } else { b.w = Math.max(20, sn(w)); b.h = Math.max(20, sn(h)); }
      b.x = drag.from.x + (p.x < drag.from.x ? -1 : 1) * b.w / 2; b.y = drag.from.y + (p.y < drag.from.y ? -1 : 1) * b.h / 2;
      renderSoon(); return;
    }
    if (drag.kind === 'move') {
      const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
      if (!drag.moved && Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < 3) return;
      if (!drag.moved) { snap(); drag.moved = true; }
      moveItem(sel, dx, dy);
      drag.last = p; renderSoon(); return;
    }
    if (drag.kind === 'resize') {
      if (!drag.moved) { snap(); drag.moved = true; }
      const b = page.boxes.find(x => x.id === drag!.id);
      if (b) { b.w = Math.max(20, Math.abs(p.x - b.x) * 2); b.h = Math.max(16, Math.abs(p.y - b.y) * 2); }
      const pic = page.pics.find(x => x.id === drag!.id);
      if (pic) { const r = pic.h / pic.w; pic.w = Math.max(20, p.x - pic.x); pic.h = e.shiftKey ? Math.max(20, p.y - pic.y) : pic.w * r; }
      renderSoon(); return;
    }
    if (drag.kind === 'band') {
      const x = Math.min(p.x, drag.from.x), y = Math.min(p.y, drag.from.y);
      liveG.innerHTML = `<rect x="${x}" y="${y}" width="${Math.abs(p.x - drag.from.x)}" height="${Math.abs(p.y - drag.from.y)}" style="fill:var(--accentl);fill-opacity:.5;stroke:var(--accent2)" stroke-dasharray="4 3"/>`;
      drag.last = p; return;
    }
    if (drag.kind === 'ink') {
      drag.pts!.push([p.x, p.y, drag.pts![0][2]]);
      /* one line, made once, that grows point by point */
      let line = liveG.firstElementChild;
      if (!line) {
        liveG.innerHTML = `<polyline points="${drag.pts![0][0]},${drag.pts![0][1]}" fill="none" stroke="${color}" stroke-width="${drag.pts![0][2]}" stroke-linecap="round" stroke-linejoin="round" ${tool === 'hl' ? 'stroke-opacity=".35"' : ''}/>`;
        line = liveG.firstElementChild!;
      }
      line.setAttribute('points', `${line.getAttribute('points')} ${p.x},${p.y}`);
      return;
    }
    if (drag.kind === 'link') {
      liveG.innerHTML = `<line x1="${drag.a!.x}" y1="${drag.a!.y}" x2="${p.x}" y2="${p.y}" style="stroke:var(--accent2)" stroke-width="2" stroke-dasharray="5 4"/>`;
    }
  });
  /* by keyboard: the shape a line starts from */
  let linkFrom = '';
  let lastCurve: DLink['curve'];
  function connect(a: string, b: string): void {
    snap();
    const l: DLink = { id: uid('DL:'), a, b, arrow: lastArrow, ...(lastCurve ? { curve: lastCurve } : {}), ...(linkType ? { lt: linkType } : { color }) };
    page.links.push(l); sel.clear(); sel.add(l.id); render();
    announce(`Line from ${page.boxes.find(q => q.id === a)?.text || 'a shape'} to ${page.boxes.find(q => q.id === b)?.text || 'a shape'}`);
  }
  /** Tells a screen reader what Tab picked. */
  function say(id: string, at: number, of: number): void {
    const b = page.boxes.find(x => x.id === id), t = page.texts.find(x => x.id === id) ?? page.notes.find(x => x.id === id), l = page.links.find(x => x.id === id);
    const name = (x?: string) => page.boxes.find(q => q.id === x)?.text || 'a shape';
    main.querySelector('[data-v="now"]')!.textContent = `${b ? b.text || 'Shape' : t ? t.text : l ? `Line from ${name(l.a)} to ${name(l.b)}` : 'Picture, table or pen line'}, ${at + 1} of ${of}`;
  }
  const end = (e: PointerEvent) => {
    const d = drag; drag = null; liveG.innerHTML = '';
    if (!d) return;
    const p = pt(e);
    /* a cancelled pointer keeps what was done so far, but adds nothing new */
    if (e.type === 'pointercancel' && (d.kind === 'ink' || d.kind === 'link' || d.kind === 'band')) return;
    if (d.kind === 'move' && d.moved && gridSnap) {
      for (const b of page.boxes) if (sel.has(b.id)) { b.x = sn(b.x); b.y = sn(b.y); }
      render();
    }
    if (d.kind === 'type') { void (tool === 'note' ? addNote : addText)(d.from); return; }
    if (d.kind === 'size') { void editText(d.id!); return; }
    if (d.kind === 'band') {
      const x0 = Math.min(p.x, d.from.x), x1 = Math.max(p.x, d.from.x), y0 = Math.min(p.y, d.from.y), y1 = Math.max(p.y, d.from.y);
      const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      page.boxes.forEach(b => inside(b.x, b.y) && sel.add(b.id));
      page.texts.forEach(t => inside(t.x, t.y) && sel.add(t.id));
      page.notes.forEach(n => inside(n.x, n.y) && sel.add(n.id));
      page.tables.forEach(t => inside(t.x, t.y) && sel.add(t.id));
      page.links.forEach(l => sel.has(l.a) && sel.has(l.b) && sel.add(l.id));
      page.pics.forEach(t => t.id !== BASE && inside(t.x + t.w / 2, t.y + t.h / 2) && sel.add(t.id));
      page.ink.forEach(k => k.pts.every(q => inside(q[0], q[1])) && sel.add(k.id));
      grouped(sel).forEach(id => sel.add(id));
      render();
    }
    if (d.kind === 'ink' && d.pts!.length > 1) {
      snap();
      page.ink.push({ id: uid('K:'), col: color, kind: tool === 'hl' ? 'hl' : 'pen', pts: tool === 'hl' ? d.pts! : smooth(d.pts!, 'low') });
      render();
    }
    if (d.kind === 'link') {
      const b = boxAt(p);
      if (b && b.id !== d.a!.id) {
        connect(d.a!.id, b.id);
      }
    }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('dblclick', e => { const id = itemAt(e); if (id) void editText(id, pt(e)); });
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1 / 1.15 : 1.15, pt(e));
  }, { passive: false });

  /* ---------- text ---------- */
  /** Typing right on the drawing, over the place the words will have. Enter takes it (Shift+Enter: a new line), and so
   *  does a click anywhere else, which still does what it does; Esc too. */
  function typeAt(r: { x: number; y: number; w: number; h: number }, value: string, o: { label: string; first?: string; /** the words as they will be drawn */ size?: number; bold?: boolean; lines?: boolean; center?: boolean; mono?: boolean; onTab?: (back: boolean) => void }): Promise<string | null> {
    return new Promise(done => {
      const a = toScreen({ x: r.x, y: r.y }), z = toScreen({ x: r.x + r.w, y: r.y + r.h }), s = svg.getBoundingClientRect();
      const t = document.createElement('textarea');
      t.className = 'dw-type'; t.value = o.first ?? value; t.rows = 1; t.setAttribute('aria-label', o.label); t.placeholder = o.label;
      const w = Math.max(110, z.x - a.x), h = Math.max(28, z.y - a.y);
      t.style.cssText = `left:${Math.max(4, Math.min(s.width - w - 4, (a.x + z.x) / 2 - s.left - w / 2))}px;top:${Math.max(4, Math.min(s.height - h - 4, (a.y + z.y) / 2 - s.top - h / 2))}px;width:${w}px;height:${h}px;${o.center ? 'text-align:center;' : ''}${o.mono ? 'font-family:Consolas,monospace;' : ''}`;
      const px = o.size ? Math.max(10, (o.size * (z.x - a.x)) / r.w) : 13;
      t.style.fontSize = `${px}px`; if (o.bold) t.style.fontWeight = '600';
      /* a label is typed in the middle of its box, where it will stand */
      const grow = () => {
        t.style.paddingTop = '2px'; t.style.height = '0px';
        const need = t.scrollHeight + 4;
        t.style.height = `${Math.max(h, need)}px`; t.style.paddingTop = `${o.center ? 2 + Math.max(0, (h - need) / 2) : 4}px`;
      };
      let ended = false;
      const end = (v: string | null) => { if (ended) return; ended = true; const had = document.activeElement === t; t.remove(); if (had) quietFocus(svg); done(v); };
      t.addEventListener('input', grow);
      t.addEventListener('blur', () => end(t.value));
      t.addEventListener('keydown', e => {
        e.stopPropagation();
        /* as in Edit: Esc ends the typing and keeps the text, Ctrl+Z takes it away */
        if (e.key === 'Escape') { e.preventDefault(); end(t.value); }
        if (e.key === 'Enter' && !(o.lines && e.shiftKey)) { e.preventDefault(); end(t.value); }
        if (e.key === 'Tab') { e.preventDefault(); end(t.value); o.onTab?.(e.shiftKey); }
        if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); end(t.value); svg.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); }
      });
      stage.append(t);
      t.focus(); if (o.first === undefined) t.select(); grow();
    });
  }
  /** One cell of a table; Tab goes to the next, past the last one a new row begins. */
  async function editCell(id: string, r: number, c: number): Promise<void> {
    const t = page.tables.find(x => x.id === id);
    if (!t) return;
    let next: [number, number] | null = null;
    const n = r * t.cols.length + c;
    const v = await typeAt(cellRect(t, r, c), t.rows[r][c], { label: `Row ${r + 1}, column ${c + 1}`, onTab: back => { const k = n + (back ? -1 : 1); if (k >= 0) next = [Math.floor(k / t.cols.length), k % t.cols.length]; } });
    if (v !== null && v !== t.rows[r][c]) { snap(); t.rows[r][c] = v; render(); }
    /* undone meanwhile: the table on the page is another object */
    if (!next || !page.tables.includes(t)) return;
    if (next[0] >= t.rows.length) { snap(); t.rows.push(t.cols.map(() => '')); render(); }
    void editCell(id, next[0], next[1]);
  }
  async function editText(id: string, at?: { x: number; y: number }, first?: string): Promise<void> {
    const tb = page.tables.find(x => x.id === id);
    if (tb) {
      let c = 0, r = 0;
      if (at) for (let y = tb.y + rowH(tb, 0); r < tb.rows.length - 1 && at.y > y; y += rowH(tb, r)) r++;
      if (at) for (let x = tb.x + tb.cols[0]; c < tb.cols.length - 1 && at.x > x; x += tb.cols[c]) c++;
      return editCell(id, r, c);
    }
    const b = page.boxes.find(x => x.id === id), t = page.texts.find(x => x.id === id) ?? page.notes.find(x => x.id === id), l = page.links.find(x => x.id === id);
    const cur = b?.text ?? t?.text ?? (l ? l.label ?? '' : null);
    if (cur === null) return;
    /* boxes, text and notes keep several lines; a line's label is one line. Empty clears it; only Cancel cancels */
    const mono = !!t && 'mono' in t && !!t.mono;
    if (l) {
      const end = (x: string) => (page.boxes.find(q => q.id === x)?.text || 'the shape').split('\n')[0];
      const f = (n: string, t: string, v = '') => `<label class="col">${esc(t)} <input type="text" name="${n}" value="${esc(v)}"></label>`;
      const r = await dialog('Words on this line', `<div class="fields">${f('m', 'In the middle', l.label)}${f('a', `At ${end(l.a)}`, l.la)}${f('b', `At ${end(l.b)}`, l.lb)}</div>`, [['', 'Cancel'], ['ok', 'OK', 'primary']]);
      if (r?.value !== 'ok') return;
      const of = (n: string) => r.root.querySelector<HTMLInputElement>(`[name="${n}"]`)!.value.trim() || undefined;
      if (of('m') === (l.label || undefined) && of('a') === (l.la || undefined) && of('b') === (l.lb || undefined)) return;
      snap(); l.label = of('m'); l.la = of('a'); l.lb = of('b'); render(); return;
    }
    const v = b ? await typeAt(b.icon ? { x: b.x - 60, y: b.y + b.h / 2 + 2, w: 120, h: 20 } : { x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h }, cur, { label: 'Label', first, size: b.icon ? undefined : Number(b.fs) || 11, bold: b.b ?? true, lines: true, center: true })
      : mono ? await ask('Text', 'Text', cur, { multi: true, empty: true, mono })
        : await typeAt({ x: t!.x, y: t!.y - ('size' in t! ? Number(t!.size) || 12 : 0), w: 170, h: 30 }, cur, { label: 'Text', first, size: 'size' in t! ? Number(t!.size) || 12 : undefined, bold: 'b' in t! && !!t!.b, lines: true });
    if (v === null || v === cur) return;
    snap();
    if (b) b.text = v;
    /* text with nothing left in it could not be seen or clicked again: it goes */
    if (t && v) t.text = v; else if (t) { removeItems(new Set([id])); sel.delete(id); }
    render();
  }
  async function addNote(p: { x: number; y: number }): Promise<void> {
    const v = await typeAt({ x: p.x, y: p.y, w: 227, h: 40 }, '', { label: 'Note', size: 14, lines: true });
    if (!v?.trim()) return;
    snap(); const id = uid('DN:'); page.notes.push({ id, text: v, x: sn(p.x), y: sn(p.y), fs: 14 }); notesOn(true);
    sel.clear(); sel.add(id); render();
  }
  async function addText(p: { x: number; y: number }): Promise<void> {
    const v = await typeAt({ x: p.x, y: p.y - 14, w: 170, h: 30 }, '', { label: 'Text', size: 14, lines: true });
    if (!v?.trim()) return;
    snap(); const id = uid('DT:'); page.texts.push({ id, text: v, x: sn(p.x), y: sn(p.y), size: 14, color });
    sel.clear(); sel.add(id); render();
  }

  /* ---------- the properties strip for what is selected ---------- */
  let propsHtml = '';
  function renderProps(): void {
    const boxes = page.boxes.filter(b => sel.has(b.id)), links = page.links.filter(l => sel.has(l.id));
    let h = '';
    if (boxes.length && !boxes.some(b => b.icon)) h += `<select data-p="shape" aria-label="Shape">${shapes(boxes[0].shape).map(([s, n]) => `<option value="${s}" ${boxes[0].shape === s ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    if (boxes.length) h += `<label class="row" title="Fill" style="flex:none;flex-wrap:nowrap"><input type="checkbox" data-p="fill" ${boxes[0]?.fill ? 'checked' : ''}> Fill</label>`;
    const said = words();
    if (said.length) { const now = sizeOf(said[0]); h += `<select data-p="size" aria-label="Text size" title="Text size">${[...new Set([8, 11, 14, 18, 24, 36, 48, now])].sort((a, b) => a - b).map(v => `<option ${v === now ? 'selected' : ''}>${v}</option>`).join('')}</select>`; }
    if (links.length) {
      /* link types are network work: others see them only on a line that already has one */
      if (network() || links.some(l => l.lt)) h += `<select data-p="lt"><option value="">Plain line</option>${LINK_GROUPS.map(g => `<optgroup label="${g}">${LINK_TYPES.filter(t => t.group === g).map(t => `<option value="${t.id}" ${links[0].lt === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
      h += `<select data-p="arrow">${[['', 'No arrow'], ['to', 'Arrow →'], ['from', 'Arrow ←'], ['both', 'Both']].map(([v, n]) => `<option value="${v}" ${(links[0].arrow ?? '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
      h += `<select data-p="curve"><option value="">Straight</option><option value="elbow" ${links[0].curve === 'elbow' ? 'selected' : ''}>Elbow</option></select>`;
    }
    if (boxes.length > 1) h += `<button class="btn ghost" data-p="al" title="Align left" aria-label="Align left">${icons.alignleft}</button><button class="btn ghost" data-p="at" title="Align top" aria-label="Align top">${icons.aligntop}</button><button class="btn ghost" data-p="ac" title="Centre in a column" aria-label="Centre in a column">${icons.aligncentre}</button><button class="btn ghost" data-p="am" title="Middle in a row" aria-label="Middle in a row">${icons.alignmiddle}</button><button class="btn ghost" data-p="dh" title="Space across" aria-label="Space across">${icons.spaceacross}</button><button class="btn ghost" data-p="dv" title="Space down" aria-label="Space down">${icons.spacedown}</button>`;
    if (boxes.length) h += `<button class="btn ghost" data-p="rotl" title="Turn left" aria-label="Turn left"><span style="display:flex;transform:scaleX(-1)">${icons.turn}</span></button><button class="btn ghost" data-p="rotr" title="Turn right" aria-label="Turn right">${icons.turn}</button>`;
    if (boxes.length) h += `<button class="btn ghost" data-p="front" title="To the front" aria-label="To the front">${icons.front}</button><button class="btn ghost" data-p="back" title="To the back" aria-label="To the back">${icons.back}</button><button class="btn ghost" data-p="layer" title="Move to the notes layer, or back">${boxes[0].layer === 'notes' ? 'To drawing' : 'To notes'}</button>`;
    const of = everything().filter(x => sel.has(x.id));
    if (of.length > 1 && !(of[0].g && of.every(x => x.g === of[0].g))) h += `<button class="btn ghost" data-p="group" title="Pick and move these as one (Ctrl+G)">Group</button>`;
    if (of.some(x => x.g)) h += `<button class="btn ghost" data-p="ungroup" title="Ctrl+Shift+G">Ungroup</button>`;
    if (links.length === 1 && sel.size === 1) h += `<button class="btn ghost" data-p="words" title="Words in the middle and at both ends (double-click)">${icons.text} Words</button>`;
    const pics = page.pics.filter(x => sel.has(x.id));
    /* the picture underneath (from Edit) can be read too, though it cannot be picked: offered when nothing is selected */
    if (pics.length === 1 || (!sel.size && page.pics.some(x => x.id === BASE))) h += `<button class="btn ghost" data-p="editable" title="Read the screenshot and suggest editable boxes">Make editable</button>`;
    if (sel.size) h += `<button class="btn ghost" data-p="del" title="Delete" aria-label="Delete">${icons.trash}</button>`;
    h ||= '<span>Click a shape to change it here</span>';
    /* rewritten only when it changes: a drag redraws every frame, and an open list would close under the mouse */
    if (h !== propsHtml) { keepFocus(props, () => { props.innerHTML = h; }); propsHtml = h; }
  }
  let byMouse = false;
  props.addEventListener('pointerdown', () => { byMouse = true; });
  props.addEventListener('keydown', () => { byMouse = false; });
  /** What is picked and has letters, with the size they have now. */
  function words() { return [...page.boxes, ...page.texts, ...page.notes, ...page.tables].filter(x => sel.has(x.id)); }
  const sizeOf = (x: ReturnType<typeof words>[number]): number => { const y = x as { fs?: number; size?: number }; return Math.round(Number(y.fs ?? y.size) || (page.texts.includes(x as DText) ? 12 : 'rows' in x ? 10 : 11)); };
  props.addEventListener('change', e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    snap();
    const boxes = page.boxes.filter(b => sel.has(b.id)), links = page.links.filter(l => sel.has(l.id));
    if (t.dataset.p === 'shape') boxes.forEach(b => (b.shape = t.value as Shape));
    if (t.dataset.p === 'fill') boxes.forEach(b => (b.fill = (t as HTMLInputElement).checked ? tint(b.color ?? color) : undefined));
    if (t.dataset.p === 'lt') links.forEach(l => { l.lt = t.value || undefined; });
    if (t.dataset.p === 'arrow') { lastArrow = t.value as DLink['arrow']; links.forEach(l => (l.arrow = lastArrow)); }
    if (t.dataset.p === 'size') { const v = Number(t.value); for (const x of words()) if (page.texts.includes(x as DText)) (x as DText).size = v; else (x as DNote).fs = v; }
    if (t.dataset.p === 'curve') links.forEach(l => (l.curve = lastCurve = t.value as DLink['curve']));
    render();
    /* chosen with the mouse: the keys are the drawing's again */
    if (byMouse) svg.focus({ preventScroll: true });
  });
  props.addEventListener('click', e => {
    const p = (e.target as HTMLElement).closest<HTMLElement>('button[data-p]')?.dataset.p;
    if (!p) return;
    /* reading the picture takes its own undo step, only once it found something */
    if (p === 'group' || p === 'ungroup') return group(p === 'group');
    if (p === 'words') return void editText([...sel][0]);
    if (p === 'editable') { void makeEditable(page.pics.find(x => sel.has(x.id))?.id ?? BASE); return; }
    snap();
    const bs = page.boxes.filter(b => sel.has(b.id));
    if (p === 'del') { removeItems(sel); sel.clear(); }
    if (p === 'rotl' || p === 'rotr') bs.forEach(b => { const r = (Number(b.rot ?? 0) + (p === 'rotl' ? -15 : 15) + 360) % 360; if (r) b.rot = r; else delete b.rot; });
    if (p === 'front') { page.boxes = [...page.boxes.filter(b => !sel.has(b.id)), ...bs]; }
    if (p === 'back') { page.boxes = [...bs, ...page.boxes.filter(b => !sel.has(b.id))]; }
    if (p === 'layer') bs.forEach(b => (b.layer = b.layer === 'notes' ? 'drawing' : 'notes'));
    if (p === 'al') { const m = Math.min(...bs.map(b => b.x - b.w / 2)); bs.forEach(b => (b.x = m + b.w / 2)); }
    if (p === 'at') { const m = Math.min(...bs.map(b => b.y - b.h / 2)); bs.forEach(b => (b.y = m + b.h / 2)); }
    if (p === 'am') { const m = bs.reduce((t, b) => t + b.y, 0) / bs.length; bs.forEach(b => (b.y = m)); }
    if (p === 'ac') { const m = bs.reduce((t, b) => t + b.x, 0) / bs.length; bs.forEach(b => (b.x = m)); }
    if (p === 'dh' || p === 'dv') {
      const k = p === 'dh' ? 'x' : 'y';
      bs.sort((a, b) => a[k] - b[k]);
      const a = bs[0][k], z = bs[bs.length - 1][k];
      bs.forEach((b, i) => (b[k] = a + ((z - a) * i) / Math.max(1, bs.length - 1)));
    }
    render();
  });
  const tint = (hex: string) => { const n = parseInt(hex.slice(1), 16); const m = (v: number) => Math.round(v + (255 - v) * 0.85); return `#${[n >> 16, (n >> 8) & 255, n & 255].map(v => m(v).toString(16).padStart(2, '0')).join('')}`; };

  /* ---------- tools and pop-overs ---------- */
  function setTool(t: Tool): void {
    followJob();
    linkFrom = '';
    tool = t;
    /* the device tool starts on the first icon of the job, so a click never places a plain box */
    if (t === 'device' && !device) device = deviceGroups(packsFor(settings.job))[0]?.[1][0]?.[0] ?? '';
    if (t === 'box' && !shapes().some(([s]) => s === shape)) shape = 'box';
    main.querySelectorAll<HTMLElement>('[data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === t); b.setAttribute('aria-pressed', String(b.dataset.t === t)); });
    svg.style.cursor = t === 'select' ? 'default' : 'crosshair';
    if (t === 'box') showPop('shapes'); else if (t === 'device') showPop('devices'); else if (t === 'link' && network()) showPop('links'); else pop.hidden = true;
  }
  function showPop(kind: 'shapes' | 'devices' | 'links' | 'kit'): void {
    pop.hidden = false;
    if (kind === 'shapes') pop.innerHTML = `<h3>Shape</h3><div class="dw-grid">${shapes().map(([s, n]) => `<button class="chip ${s === shape ? 'on' : ''}" data-shape="${s}">${n}</button>`).join('')}</div>`;
    if (kind === 'links') pop.innerHTML = `<h3>Line type</h3><button class="chip ${linkType ? '' : 'on'}" data-lt="">Plain</button>${LINK_GROUPS.map(g => `<h3>${g}</h3><div class="dw-grid">${LINK_TYPES.filter(t => t.group === g).map(t => `<button class="chip ${linkType === t.id ? 'on' : ''}" data-lt="${t.id}"><i style="display:inline-block;width:14px;height:3px;background:${t.color};vertical-align:middle;margin-right:5px"></i>${esc(t.name)}</button>`).join('')}</div>`).join('')}<p class="sub">Drag from one shape to another. By keys: Enter, Tab to the other shape, Enter.</p>`;
    if (kind === 'devices') {
      const groups = deviceGroups(packsFor(settings.job));
      pop.innerHTML = `<input type="search" data-find aria-label="Find an icon" placeholder="Find an icon">` + groups.map(([g, list]) => `<h3>${esc(g)}</h3><div class="dw-icons">${list.map(([id, n]) => `<button class="${device === id ? 'on' : ''}" data-dev="${id}" title="${esc(n)}">${glyphSvg(id)}<span>${esc(n)}</span></button>`).join('')}</div>`).join('');
    }
    if (kind === 'kit') pop.innerHTML = `<h3>Network kit</h3>${['Packet', 'Mobile', 'TDM'].map(g => `<h3>${g}</h3><div class="dw-grid">${NET_KIT.filter(k => k.group === g).map(k => `<button class="chip" data-kit="${k.id}" title="${esc(k.hint)}">${esc(k.name)}</button>`).join('')}</div>`).join('')}`;
  }
  pop.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.find === undefined) return;
    const q = t.value.trim().toLowerCase();
    pop.querySelectorAll<HTMLElement>('[data-dev]').forEach(b => { b.hidden = !b.title.toLowerCase().includes(q); });
    pop.querySelectorAll<HTMLElement>('.dw-icons').forEach(g => { (g.previousElementSibling as HTMLElement).hidden = !g.querySelector('[data-dev]:not([hidden])'); });
  });
  pop.addEventListener('keydown', e => {
    if ((e.target as HTMLElement).dataset.find === undefined) return;
    /* Enter takes the first one found; Esc gives the keys back to the drawing */
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const first = pop.querySelector<HTMLElement>('[data-dev]:not([hidden])'); if (!first) return void toast('No icon with that name.', true); first.click(); svg.focus({ preventScroll: true }); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); svg.focus({ preventScroll: true }); }
  });
  pop.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.shape) { shape = b.dataset.shape as Shape; showPop('shapes'); }
    if (b.dataset.lt !== undefined) { linkType = b.dataset.lt; showPop('links'); }
    if (b.dataset.dev) { device = b.dataset.dev; pop.querySelectorAll<HTMLElement>('[data-dev]').forEach(x => x.classList.toggle('on', x === b)); toast('Click the drawing to place it'); }
    if (b.dataset.kit) { const k = NET_KIT.find(x => x.id === b.dataset.kit)!; const c = freeSpot(vb.h * 0.6); addClip(kitClip(k, c.x, c.y, vb.w * 0.8, vb.h * 0.6)); pop.hidden = true; }
  });
  main.querySelector('.dw-tools')!.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    /* a tool picked by mouse: the keys (Space, arrows, Ctrl+V) are for the drawing from now on */
    if (b.dataset.t) { setTool(b.dataset.t as Tool); if ((e as MouseEvent).detail) svg.focus({ preventScroll: true }); }
    if (b.dataset.c) {
      color = b.dataset.c;
      main.querySelectorAll<HTMLElement>('.dw-tools [data-c]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      if (sel.size) { snap(); page.boxes.forEach(x => sel.has(x.id) && (x.color = color)); page.texts.forEach(x => sel.has(x.id) && (x.color = color)); page.links.forEach(x => sel.has(x.id) && (x.color = color)); page.ink.forEach(x => sel.has(x.id) && (x.col = color)); render(); }
    }
    if (b.dataset.x === 'kit') showPop('kit');
    if (b.dataset.x === 'pic') await addPicture();
    if (b.dataset.x === 'paste') await pasteDialog();
    if (b.dataset.x === 'ai') { b.setAttribute('disabled', ''); try { await aiTools(); } finally { b.removeAttribute('disabled'); } }
  });

  /* a picture or SVG dropped from Explorer goes into the drawing, as with the Picture button */
  const dw = main.querySelector<HTMLElement>('.dw')!;
  dw.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  dw.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const files = [...(e.dataTransfer?.files ?? [])].filter(f => /\.(svg|png|jpe?g|bmp|gif|webp|ico)$/i.test(f.name));
    if (!files.length) return toast('Drop pictures or SVG files.', true);
    for (const f of files) {
      try { if (/\.svg$/i.test(f.name)) importSvg(await f.text()); else await placeImage(f); } catch (err) { toast(errText(err), true); }
    }
  });

  async function addPicture(): Promise<void> {
    try {
      const [f] = await api.pick('drawing');
      if (!f) return;
      const bytes = await api.readStartFile(f);
      if (f.toLowerCase().endsWith('.svg')) return importSvg(new TextDecoder().decode(bytes));
      await placeImage(new Blob([bytes as BlobPart]));
    } catch (e) { toast(errText(e), true); }
  }
  /** A screenshot of a diagram: its text lines become boxes over it, to keep, move or delete. */
  /* set while a picture is being read: a second press would add every box twice */
  let readingPic = false;
  async function makeEditable(id: string): Promise<void> {
    const pic = page.pics.find(x => x.id === id);
    if (!pic || readingPic) return;
    readingPic = true;
    try { await readPic(pic); } finally { readingPic = false; }
  }
  async function readPic(pic: DPage['pics'][number]): Promise<void> {
    toast('Reading the picture…');
    /* nothing changes (no undo step, nothing to save) unless the picture was read */
    let words: Awaited<ReturnType<typeof import('../core/ocr')['readWords']>> | null = null, k = 1;
    try {
      const img = await createImageBitmap(await (await fetch(pic.src)).blob());
      const { readWords } = await import('../core/ocr');
      words = await readWords(img, settings.ocr_lang || 'eng').catch(e => { toast(errText(e), true); return null; });
      k = pic.w / img.width;
      img.close();
    } catch (e) { toast(errText(e), true); return; }
    if (!words) return;
    snap();
    const made = wordsToBoxes(words, pic.x, pic.y, k);
    page.boxes.push(...made);
    sel.clear(); made.forEach(m => sel.add(m.id));
    render();
    toast(made.length ? `${made.length} boxes suggested. Delete the ones you don't need.` : 'No text found to turn into boxes.');
  }
  /** Simple SVG drawings come in as editable shapes: rectangles, circles, lines and paths, and text. */
  function importSvg(text: string): void {
    const got = svgShapes(text, color);
    if (!got) return toast('That SVG could not be read.', true);
    const added = got.boxes.length + got.texts.length + got.ink.length;
    /* it comes in the middle of what is on screen, wherever the SVG's own numbers put it */
    const bb = shapesBounds(got);
    if (added && bb) {
      const c = centre(), dx = c.x - (bb.x0 + bb.x1) / 2, dy = c.y - (bb.y0 + bb.y1) / 2;
      got.boxes.forEach(b => { b.x += dx; b.y += dy; });
      got.texts.forEach(t => { t.x += dx; t.y += dy; });
      got.ink.forEach(k => { k.pts = k.pts.map(([x, y, w]) => [x + dx, y + dy, w]); });
      snap(); page.boxes.push(...got.boxes); page.texts.push(...got.texts); page.ink.push(...got.ink);
      sel.clear(); [...got.boxes, ...got.texts, ...got.ink].forEach(x => sel.add(x.id));
    }
    render();
    toast(added ? `${added} shapes came in. Curves and pictures inside the SVG are not editable yet.` : 'Nothing editable was found in that SVG.');
  }
  async function placeImage(b: Blob): Promise<void> {
    const bmp = await createImageBitmap(b).catch(() => null);
    if (!bmp) return toast('That picture could not be read.', true);
    const k = Math.min(1, (vb.w * 0.6) / bmp.width, (vb.h * 0.6) / bmp.height);
    const c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await c.convertToBlob({ type: 'image/png' });
    const src = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(blob); });
    const ctr = freeSpot(c.height * k);
    snap();
    const id = uid('DP:');
    page.pics.push({ id, x: ctr.x - (c.width * k) / 2, y: ctr.y - (c.height * k) / 2, w: c.width * k, h: c.height * k, src });
    sel.clear(); sel.add(id); render();
  }
  /** CLI output keeps its columns (monospace); a tab-separated paste becomes a table; Mermaid becomes boxes and lines. */
  async function pasteText(text: string): Promise<void> {
    let n = 1;
    for (let i = text.indexOf('\n'); i >= 0 && n <= PASTE_MAX_LINES; i = text.indexOf('\n', i + 1)) n++;
    if (n > PASTE_MAX_LINES || text.length > PASTE_MAX_CHARS) return toast('Too much to paste at once.', true);
    const c = freeSpot(Math.min(600, n * 18 + 40));
    if (looksLikeMermaid(text)) {
      try { addClip(mermaidClip(parseMermaid(text), c.x, c.y, color)); return; }
      catch { toast('Not a diagram I can read: added as text'); }
    }
    if (text.includes('\t') && text.includes('\n')) {
      const { rows, cut } = parseTsv(text);
      snap();
      const id = uid('TB:');
      /* columns as wide as what is in them, within reason; longer text wraps */
      const cols = rows[0].map((_, k) => Math.round(Math.min(220, Math.max(60, 14 + 5.8 * Math.max(...rows.map(r => (r[k] ?? '').length))))));
      page.tables.push({ id, x: c.x - cols.reduce((a, b) => a + b, 0) / 2, y: c.y - rows.length * 10, cols, rows, header: true, fs: 10 });
      sel.clear(); sel.add(id); render();
      if (cut) toast(cut);
      return;
    }
    snap();
    const id = uid('DT:');
    const lines = text.replace(/\t/g, '    ').split('\n');
    let longest = 0;
    for (const l of lines) if (l.length > longest) longest = l.length;
    page.texts.push({ id, text: lines.join('\n'), x: c.x - Math.min(600, longest * 4), y: c.y - lines.length * 8, size: 12, color: '#16181D', mono: true });
    sel.clear(); sel.add(id); render();
  }
  async function pasteDialog(): Promise<void> {
    const r = await dialog('Paste', `<textarea rows="12" style="width:100%;font:12px Consolas,monospace" placeholder="CLI output, spreadsheet cells, or Mermaid (graph LR …)"></textarea>`, [['', 'Cancel'], ['ok', 'Add', 'primary']]);
    if (r?.value !== 'ok') return;
    const t = r.root.querySelector('textarea')!.value;
    if (t.trim()) await pasteText(t);
  }

  /* ---------- AI tools (MCP): a program added in Settings makes pictures or text, which come into the drawing ---------- */
  async function aiTools(): Promise<void> {
    let found: { tools: McpTool[]; errors: string[] };
    toast('Asking the AI tools…');
    try { found = await api.mcpTools(); } catch (e) { return toast(errText(e), true); }
    if (found.errors.length) toast(found.errors.join(' · '), true);
    if (!found.tools.length) { if (!found.errors.length) toast('No AI tools yet. Add one in Settings.'); return; }
    const name = (t: McpTool) => `${t.server}: ${t.title || t.name}`;
    const pick = await dialog('AI tools', `<label class="col">Tool <select name="tool">${found.tools.map((t, i) => `<option value="${i}" title="${esc(t.description ?? '')}">${esc(name(t))}</option>`).join('')}</select></label>
      <p class="sub">Pictures it makes are placed in the drawing; a Mermaid diagram becomes boxes and lines; other text, a text box.</p>`, [['', 'Cancel'], ['ok', 'Next', 'primary']]);
    if (pick?.value !== 'ok') return;
    const tool = found.tools[Number(pick.root.querySelector<HTMLSelectElement>('select')!.value)];
    if (!tool) return;
    const fields = fieldsOf(tool.inputSchema);
    const input = (f: Field) => {
      const d = f.def === undefined || f.def === null ? '' : typeof f.def === 'string' ? f.def : JSON.stringify(f.def);
      return f.kind === 'bool' ? `<input type="checkbox" name="${esc(f.key)}" ${f.def === true ? 'checked' : ''}>`
        : f.kind === 'choice' ? `<select name="${esc(f.key)}">${f.required ? '' : '<option value=""></option>'}${f.options!.map(o => `<option ${o === f.def ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : f.kind === 'number' ? `<input type="number" name="${esc(f.key)}" value="${esc(d)}" step="any">`
        : `<textarea name="${esc(f.key)}" rows="${f.kind === 'json' ? 4 : 3}" style="width:100%">${esc(d)}</textarea>`;
    };
    let args: Record<string, unknown> = {};
    for (;;) {
      const form = await dialog(tool.title || tool.name, `${tool.description ? `<p class="sub">${esc(tool.description.slice(0, 600))}</p>` : ''}
        ${fields.map(f => `<label class="col"${f.hint ? ` title="${esc(f.hint)}"` : ''}>${esc(f.label)}${f.required ? ' *' : ''} ${input(f)}</label>`).join('')}`, [['', 'Cancel'], ['ok', 'Run', 'primary']]);
      if (form?.value !== 'ok') return;
      const el = (k: string) => form.root.querySelector<HTMLInputElement>(`[name="${CSS.escape(k)}"]`);
      const got = valuesOf(fields, k => { const x = el(k); return x?.type === 'checkbox' ? x.checked : x?.value ?? ''; });
      if ('error' in got) { toast(got.error, true); continue; }
      args = got.args;
      break;
    }
    toast(`${tool.title || tool.name}: working…`);
    let parts;
    try { parts = await api.mcpCall(tool.server, tool.name, args); } catch (e) { return toast(errText(e), true); }
    for (const p of parts) {
      const b = partBlob(p);
      if (b) await placeImage(b);
      else if (p.type === 'text' && p.text?.trim()) await pasteText(p.text);
    }
  }

  /* ---------- export and save ---------- */
  function bounds(): { x: number; y: number; w: number; h: number } {
    const box = itemsG.getBBox();
    const pad = 24;
    return box.width ? { x: box.x - pad, y: box.y - pad, w: box.width + 2 * pad, h: box.height + 2 * pad } : { x: 0, y: 0, w: 800, h: 500 };
  }
  function svgText(): string {
    const b = bounds();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${b.w}" height="${b.h}" font-family="Segoe UI, sans-serif"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#fff"/>${itemsSvg()}</svg>`;
  }
  /** On a screenshot, an SVG holds one finished picture: as separate parts, a cover could be deleted off what it hides. */
  async function flatSvg(): Promise<string> {
    const b = bounds(), bytes = await png();
    const src = await new Promise<string>(res => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.readAsDataURL(new Blob([bytes as BlobPart], { type: 'image/png' })); });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.w} ${b.h}" width="${b.w}" height="${b.h}"><image href="${src}" width="${b.w}" height="${b.h}"/></svg>`;
  }
  /** The drawing as a PNG, twice as sharp as the screen; a very large drawing is made smaller to fit in a picture. */
  async function png(scale = 2): Promise<Uint8Array> {
    const b = bounds();
    const k = Math.min(scale, 16000 / b.w, 16000 / b.h, Math.sqrt(120_000_000 / (b.w * b.h)));
    const url = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(b.w * k)); c.height = Math.max(1, Math.round(b.h * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'));
      if (!blob) throw new Error('The drawing is too big to make a picture of.');
      return new Uint8Array(await blob.arrayBuffer());
    } finally { URL.revokeObjectURL(url); }
  }
  async function lookPng(id: string): Promise<Uint8Array> {
    const b = bounds();
    const shifted = JSON.parse(JSON.stringify(page)) as DPage;
    const all = new Set([...page.boxes, ...page.texts, ...page.pics, ...page.tables, ...page.ink, ...page.notes].map(x => x.id));
    { const save = page; page = shifted; try { moveItem(all, -b.x, -b.y); } finally { page = save; } }
    const c = await drawLook(shifted, b.w, b.h, LOOKS.find(l => l.id === id)!, Math.min(2, 16000 / b.w, 16000 / b.h), { notes: showNotes });
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('The drawing is too big to make a picture of.');
    return new Uint8Array(await blob.arrayBuffer());
  }
  let saving = false;
  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    const at = changes;
    try {
      let to = where;
      if (!to) {
        const info = await api.info();
        const taken = new Set((await api.items(info.active)).items.map(i => i.label.toLowerCase()));
        /* the name offered is one not used yet in the collection, so a first save never meets another picture */
        let suggest = 'Drawing', k = 1;
        while (taken.has(suggest.toLowerCase())) suggest = `Drawing ${++k}`;
        const label = (await ask('Save drawing', 'Name', suggest))?.trim();
        if (!label) return;
        to = { collection: info.active, label };
      }
      /* the drawing itself is written first: if the picture of it cannot be made, the work is still kept */
      const scene = JSON.stringify({ app: 'SceneBrick', kind: 'drawing', v: 1, page });
      to = { collection: to.collection, label: await api.sceneWrite(to.collection, to.label, scene, where ? undefined : 'ask') };
      /* from here the name is this drawing's: if its picture can't be made, saving again goes to the same place */
      where = to;
      const item = await api.saveNamed(to.collection, to.label, await png());
      if (item.label !== to.label) await api.sceneWrite(to.collection, item.label, scene);
      where = { collection: to.collection, label: item.label };
      main.querySelector('.dw-top b')!.textContent = item.label;
      savedAt = at;
      if (!dirty()) void api.recoveryClear('draw');
      toast(`Saved in ${where.collection}`);
    } catch (e) { toast(errText(e), true); }
    finally { saving = false; }
  }
  main.querySelector('.dw-top')!.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a;
    if (a === 'undo') back(undo, redo);
    if (a === 'redo') back(redo, undo);
    if (a === 'grid') { gridSnap = !gridSnap; svg.querySelector<SVGRectElement>('.dw-bg')!.setAttribute('fill', gridSnap ? 'url(#dwgrid)' : 'transparent'); toast(gridSnap ? 'Snap to grid on' : 'Snap to grid off'); }
    if (a === 'save') void (onPic ? saveFromDraw().catch(err => toast(errText(err), true)) : save());
    if (a === 'back') onPic?.back();
    if (a === 'fit') fitAll();
    if (a === 'notes') { notesOn(!showNotes); render(); toast(showNotes ? 'Notes layer shown' : 'Notes layer hidden'); }
  });
  /* unsaved work is kept every 3 seconds, only when something changed since the last time */
  let kept = 0;
  const keepNow = () => { if (!dirty() || kept === changes) return; kept = changes; void api.recoveryWrite('draw', JSON.stringify({ where, page, at: Date.now() })).catch(() => { kept = -1; }); };
  if (onPic) wireModeSwitch(main.querySelector<HTMLElement>('.dw-top')!);
  /* window listeners and timers end with the page, so a closed drawing can be freed */
  const life = new AbortController();
  /* no job yet: the first-run question is open; the kit button and icons follow the answer */
  if (!settings.job) {
    const waitJob = setInterval(() => { if (!isLive(svg)) return clearInterval(waitJob); if (settings.job) { clearInterval(waitJob); followJob(); } }, 400);
    life.signal.addEventListener('abort', () => clearInterval(waitJob));
  }
  /* on a picture from Edit, the picture's own recovery and leave check cover both sides */
  if (!onPic) {
    const keep = setInterval(() => { if (!isLive(svg)) return clearInterval(keep); keepNow(); }, 3000);
    life.signal.addEventListener('abort', () => clearInterval(keep));
    const onHide = () => { if (!isLive(svg)) return removeEventListener('visibilitychange', onHide); if (document.hidden) keepNow(); };
    addEventListener('visibilitychange', onHide, { signal: life.signal });
    guardLeave(() => isLive(svg) && dirty(), () => void api.recoveryClear('draw'), save);
  } else registerDraw({
    setBase: ({ src, w, h, dx, dy }) => {
      const b = page.pics.find(x => x.id === BASE);
      if (!b) return;
      b.src = src; b.w = w; b.h = h;
      if (dx || dy) {
        movePage(page, dx, dy, BASE);
        /* the steps to undo too, or taking one back would move a cover off what it covers */
        for (const list of [undo, redo]) list.forEach((s, i) => { const p = normalizePage(JSON.parse(s)); movePage(p, dx, dy, BASE); list[i] = JSON.stringify(p); });
      }
      render();
    },
    overlay: async () => {
      const b = page.pics.find(x => x.id === BASE);
      const items = itemsSvg(true);
      if (!b || !items) return null;
      const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.w} ${b.h}" width="${b.w}" height="${b.h}" font-family="Segoe UI, sans-serif">${items}</svg>`;
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      try {
        const img = new Image(); img.src = url; await img.decode();
        const c = document.createElement('canvas'); c.width = b.w; c.height = b.h;
        c.getContext('2d')!.drawImage(img, 0, 0, b.w, b.h);
        return c;
      } finally { URL.revokeObjectURL(url); }
    },
    shapes: () => {
      handed = changes;
      const rest = { ...page, pics: page.pics.filter(x => x.id !== BASE) };
      const any = rest.boxes.length + rest.texts.length + rest.links.length + rest.pics.length + rest.ink.length + rest.tables.length + rest.notes.length;
      return any ? JSON.stringify(rest) : null;
    },
    dirty: () => dirty(),
    fresh: () => changes !== handed,
    markSaved: () => { savedAt = handed; },
  });
  main.querySelector('.dw-top')!.addEventListener('change', async e => {
    const s = e.target as HTMLSelectElement, v = s.value; s.value = '';
    if (!v) return;
    if (!(page.boxes.length + page.texts.length + page.notes.length + page.links.length + page.ink.length + page.tables.length + page.pics.length)) return toast('Nothing to export yet', true);
    const name = where?.label ?? 'drawing';
    try {
      if (v.startsWith('look:')) { const p = await api.saveFile(await lookPng(v.slice(5)), `${name} ${v.slice(5)}.png`); if (p) toast(`Saved ${p.split(/[\\/]/).pop()}`); return; }
      if (v === 'png') { const p = await api.saveFile(await png(), `${name}.png`); if (p) toast('Saved'); }
      if (v === 'svg') { const p = await api.saveFile(new TextEncoder().encode(onPic ? await flatSvg() : svgText()), `${name}.svg`); if (p) toast(!onPic && page.pics.length ? 'Saved. Its pictures are whole: what a shape covers can be uncovered. Use PNG to hide something.' : 'Saved'); }
      if (v === 'copy') { await api.copy(await png()); toast('Copied'); }
    } catch (err) { toast(errText(err), true); }
  });

  /* ---------- keys and clipboard ---------- */
  let spaceDown = false;
  const nudge = { key: '', at: -1 };
  const onKey = (e: KeyboardEvent) => {
    if (!isShown(svg)) { if (!isLive(svg)) { removeEventListener('keydown', onKey); removeEventListener('keyup', onUp); removeEventListener('paste', onPaste); } return; }
    if ((e.target as HTMLElement).closest('input,textarea,select,.dlg') || document.querySelector('.dlg-back')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'z' && e.shiftKey) { e.preventDefault(); back(redo, undo); return; }
    if (e.ctrlKey && k === 'z') { e.preventDefault(); back(undo, redo); return; }
    if (e.ctrlKey && k === 'y') { e.preventDefault(); back(redo, undo); return; }
    /* on a picture from Edit, Ctrl+S saves the picture with its shapes, as the Save button does */
    if (e.ctrlKey && k === 's') { e.preventDefault(); void (onPic ? saveFromDraw().catch(err => toast(errText(err), true)) : save()); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); [...page.boxes, ...page.texts, ...page.notes, ...page.links, ...page.pics, ...page.ink, ...page.tables].forEach(x => x.id !== BASE && sel.add(x.id)); render(); return; }
    if ((k === 'delete' || k === 'backspace') && !(e.target as HTMLElement).closest('button')) { if (sel.size) { snap(); removeItems(sel); sel.clear(); render(); } return; }
    if (k === 'escape') {
      /* Esc with nothing to clear lets the keyboard leave the drawing, back to its tools */
      const leave = e.target === svg && !sel.size && tool === 'select';
      sel.clear(); setTool('select'); render();
      if (leave) main.querySelector<HTMLElement>('.dw-tools button.on, .dw-tools button')?.focus();
      return;
    }
    if (e.ctrlKey && k === 'g') { e.preventDefault(); group(!e.shiftKey); return; }
    if (e.ctrlKey && k === 'd') { e.preventDefault(); const c = copyOf(sel); if (c) putIn(c, 20); return; }
    if (e.ctrlKey && k === '0') { e.preventDefault(); fitAll(); return; }
    if (e.ctrlKey && k === '1') { e.preventDefault(); zoomBy(svg.clientWidth / vb.w); return; }
    if (e.ctrlKey && (k === '=' || k === '+' || k === '-')) { e.preventDefault(); zoomBy(k === '-' ? 1.15 : 1 / 1.15); return; }
    if (k === 'f2' && sel.size === 1) { e.preventDefault(); void editText([...sel][0]); return; }
    if (k === 'f6') { e.preventDefault(); (props.contains(document.activeElement) ? svg : props.querySelector<HTMLElement>('select,input,button') ?? svg).focus(); return; }
    if (k === ' ') { if ((e.target as HTMLElement).closest('button')) return; e.preventDefault(); spaceDown = true; svg.style.cursor = 'grab'; return; }
    /* keyboard drawing, while the drawing has the focus: Tab walks the items, Enter adds at the centre or edits */
    if (e.target === svg && k === 'tab') {
      if (tool === 'link') pop.hidden = true;
      const ids = [...page.boxes, ...page.texts, ...page.notes, ...page.links, ...page.pics, ...page.tables, ...page.ink].map(x => x.id).filter(x => x !== BASE);
      if (!ids.length) return;
      const at = sel.size === 1 ? ids.indexOf([...sel][0]) : -1;
      const to = at === -1 ? (e.shiftKey ? ids.length - 1 : 0) : at + (e.shiftKey ? -1 : 1);
      /* past the last item (or before the first) Tab goes on out of the drawing, as it does anywhere else */
      /* what is picked stays picked, so the colours and the controls beside the drawing still apply to it */
      if (to < 0 || to >= ids.length) return;
      e.preventDefault();
      sel.clear(); sel.add(ids[to]);
      render(); say(ids[to], to, ids.length); return;
    }
    if (e.target === svg && k === 'enter') {
      e.preventDefault();
      /* drawing by keys: the list of kinds is not in the way */
      pop.hidden = true;
      if (sel.size === 1 && tool === 'select') return void editText([...sel][0]);
      if (tool === 'link') {
        const id = [...sel][0], box = sel.size === 1 && page.boxes.find(b => b.id === id);
        if (!box) return toast('Pick a shape with Tab first');
        if (!linkFrom || linkFrom === id) { linkFrom = id; return toast(`From ${box.text || 'this shape'}. Tab to the other shape, then Enter`); }
        connect(linkFrom, id); linkFrom = ''; return;
      }
      /* beside what is already there, never on top of it */
      const c = centre(), from = c.x;
      for (let i = 1; i < 400 && page.boxes.some(b => Math.abs(b.x - c.x) < 150 && Math.abs(b.y - c.y) < 90); i++) { c.x = from + (i % 5) * 170; c.y = centre().y + Math.floor(i / 5) * 110; }
      if (tool === 'box' || tool === 'device') {
        svg.dispatchEvent(new PointerEvent('pointerdown', { clientX: toScreen(c).x, clientY: toScreen(c).y, bubbles: true, pointerId: 1, isPrimary: true }));
        const made = (drag as { id?: string } | null)?.id;
        drag = null;
        if (made) void editText(made);
      }
      if (tool === 'text') void addText(c);
      if (tool === 'note') void addNote(c);
      return;
    }
    if (k.startsWith('arrow') && sel.size) {
      e.preventDefault();
      /* nudges of the same selection, one after another, are one undo step */
      const key = [...sel].sort().join('|');
      if (nudge.key === key && nudge.at === changes) changes++; else snap();
      nudge.key = key; nudge.at = changes;
      const d = e.shiftKey ? 10 : 1;
      moveItem(sel, k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0);
      render(); return;
    }
    /* with one shape picked, typing writes in it; Esc first, and the letters pick tools again */
    if (tool === 'select' && sel.size === 1 && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !(e.target as HTMLElement).closest('button') && page.boxes.some(b => sel.has(b.id))) { e.preventDefault(); void editText([...sel][0], undefined, e.key); return; }
    const map: Record<string, Tool> = { v: 'select', r: 'box', t: 'text', c: 'link', d: 'device', p: 'pen', h: 'hl', e: 'erase', n: 'note' };
    if (!e.ctrlKey && map[k]) { setTool(map[k]); if (map[k] === 'device') { e.preventDefault(); pop.querySelector<HTMLElement>('[data-find]')?.focus(); } }
  };
  const onUp = (e: KeyboardEvent) => { if (e.key === ' ' && spaceDown) { spaceDown = false; svg.style.cursor = tool === 'select' ? 'default' : 'crosshair'; } };
  const toScreen = (p: { x: number; y: number }) => { const m = svg.getScreenCTM()!; return new DOMPoint(p.x, p.y).matrixTransform(m); };
  /* what is copied goes to the clipboard as shapes, with its words as plain text for other programs */
  let pasted = 0;
  const onCopy = (e: ClipboardEvent) => {
    if ((e.target as HTMLElement).closest?.('input,textarea,.dlg') || !isShown(svg) || !sel.size || !e.clipboardData) return;
    const c = copyOf(sel);
    if (!c) return;
    e.preventDefault();
    e.clipboardData.setData(SHAPES_MIME, JSON.stringify(c));
    e.clipboardData.setData('text/plain', [...c.boxes, ...c.texts, ...c.notes].map(x => x.text).filter(Boolean).concat(c.tables.map(t => t.rows.map(r => r.join('\t')).join('\n'))).join('\n'));
    pasted = 0;
    if (e.type === 'cut') { snap(); removeItems(sel); sel.clear(); render(); pasted = -1; }
  };
  const onPaste = (e: ClipboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,.dlg') || !isShown(svg)) return;
    const own = e.clipboardData?.getData(SHAPES_MIME);
    if (own) {
      e.preventDefault();
      try { const c = normalizePage(sanitizePage(JSON.parse(own))); if (everything().length + c.boxes.length > PAGE_MAX_ITEMS) return toast('This drawing is full.', true); putIn(c, 20 * ++pasted); } catch { toast('Those shapes could not be read.', true); }
      return;
    }
    const img = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'));
    /* as with a drop: a picture that cannot be placed says so */
    if (img) { e.preventDefault(); const f = img.getAsFile(); if (!f) return toast('That picture could not be read.', true); placeImage(f).catch(err => toast(errText(err), true)); return; }
    const t = e.clipboardData?.getData('text/plain');
    if (t?.trim()) { e.preventDefault(); pasteText(t).catch(err => toast(errText(err), true)); return; }
    /* some web views say nothing of a picture on the clipboard: SceneBrick looks itself */
    e.preventDefault();
    void api.pastePicture().then(b => (b.length ? placeImage(new File([b as BlobPart], 'picture.png', { type: 'image/png' })) : undefined)).catch(err => toast(errText(err), true));
  };
  addEventListener('keydown', onKey, { signal: life.signal });
  addEventListener('keyup', onUp, { signal: life.signal });
  addEventListener('paste', onPaste, { signal: life.signal });
  addEventListener('copy', onCopy, { signal: life.signal });
  addEventListener('cut', onCopy, { signal: life.signal });

  /* stops watching once the drawing is closed, so the page and its pictures can be freed */
  const ro = new ResizeObserver(() => { if (!isLive(svg)) return ro.disconnect(); if (!isShown(svg)) return; fitView(); drawHandles(); });
  ro.observe(svg);
  onClose(() => { life.abort(); ro.disconnect(); });
  /* on a picture, the view starts on the whole picture */
  if (onPic) {
    const m = Math.max(onPic.base.w, onPic.base.h) * 0.04, r = svg.getBoundingClientRect(), aspect = r.width / Math.max(1, r.height);
    const w = Math.max(onPic.base.w + 2 * m, (onPic.base.h + 2 * m) * aspect);
    vb = { x: onPic.base.w / 2 - w / 2, y: -m, w, h: w / aspect };
  }
  fitView();
  setTool('select');
  render();
  /* an AI app's diagram (see mcp.rs): boxes and lines if it is Mermaid, a text box if not */
  if (startText) pasteText(startText).catch(err => toast(errText(err), true));
}
