// Draw: TopoDraw in SceneBrick. Boxes, device icons for your job, connectors with link types, text, pen and
// highlighter, pictures (screenshots), tables, network kit pieces, Mermaid and CLI pastes, and hand-drawn looks.
// Redraw is narrow: only the items that changed are rewritten in the SVG (the fix Topogram needed), and a pen stroke
// in progress is one path updated on its own.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { esc, ask, dialog } from '../ui/dom';
import { settings } from '../studio/studio';
import { emptyPage, normalizePage, sanitizePage, uid, bbOf, parseTsv, type DPage, type DBox, type Shape, type DLink } from '../core/draw/model';
import { toPrims, toSvg, type Prim } from '../core/draw/display';
import { GLYPH } from '../core/draw/glyphs';
import { deviceGroups, packsFor, deviceName } from '../core/draw/device-sets';
import { LINK_TYPES, LINK_GROUPS } from '../core/draw/linktypes';
import { NET_KIT, kitClip } from '../core/draw/netkit';
import { looksLikeMermaid, parseMermaid, mermaidClip, type Clip } from '../core/draw/mermaid';
import { LOOKS, drawLook } from '../core/draw/looks';
import { smooth } from '../core/draw/geometry';

type Tool = 'select' | 'box' | 'text' | 'link' | 'pen' | 'hl' | 'device' | 'erase';
const SHAPES: [Shape, string][] = [['box', 'Box'], ['circle', 'Circle'], ['diamond', 'Decision'], ['slant', 'Input / output'], ['cloud', 'Cloud'], ['router', 'Router'], ['switch', 'Switch'], ['server', 'Server'], ['stamp', 'Stamp']];
const COLS = ['#1F5FD6', '#16181D', '#D93B2B', '#1D9E75', '#BA7517', '#7F77DD', '#888780'];
const glyphSvg = (id: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${GLYPH[id] ?? ''}"/></svg>`;

export async function draw(main: HTMLElement, arg: string): Promise<void> {
  /* arg: "<collection>/<label>" to open a saved drawing; empty for a new one */
  let page: DPage = emptyPage();
  let where: { collection: string; label: string } | null = null;
  if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), label = arg.slice(i + 1).replace(/\.png$/i, '');
    const json = await api.sceneRead(collection, label);
    if (json) {
      try { const d = JSON.parse(json); page = normalizePage(sanitizePage(d.page ?? d)); where = { collection, label }; }
      catch { toast('That drawing could not be read.', true); }
    }
  }
  run(main, page, where);
}

function run(main: HTMLElement, startPage: DPage, startWhere: { collection: string; label: string } | null): void {
  let page = startPage, where = startWhere;
  let tool: Tool = 'select', shape: Shape = 'box', color = COLS[0], linkType = '', device = '';
  const sel = new Set<string>();
  let vb = { x: -40, y: -40, w: 1400, h: 860 };
  let gridSnap = true;
  const undo: string[] = [], redo: string[] = [];
  let dirty = false;

  main.innerHTML = `<div class="dw">
    <div class="dw-top row">
      <b>${esc(where?.label ?? 'New drawing')}</b><span class="spacer"></span>
      <span class="dw-props row"></span>
      <button class="btn ghost" data-a="undo" title="Undo (Ctrl+Z)">${icons.undo}</button>
      <button class="btn ghost" data-a="grid" title="Snap to grid">${icons.grid}</button>
      <select data-a="look" title="Export in a hand-drawn look"><option value="">Look…</option>${LOOKS.map(l => `<option value="${l.id}">${l.name}</option>`).join('')}</select>
      <select data-a="export"><option value="">Export…</option><option value="png">Picture (PNG)</option><option value="svg">SVG</option><option value="copy">Copy picture</option></select>
      <button class="btn primary" data-a="save">${icons.save} Save</button>
    </div>
    <div class="dw-body">
      <div class="dw-tools">${([
        ['select', icons.region, 'Select and move (V)'], ['box', icons.box, 'Shape (R)'], ['text', icons.text, 'Text (T)'], ['link', icons.draw, 'Connect (C)'],
        ['device', icons.screen, 'Device icon (D)'], ['pen', icons.pen, 'Pen (P)'], ['hl', icons.marker, 'Highlighter (H)'], ['erase', icons.trash, 'Erase (E)'],
      ] as [Tool, string, string][]).map(([t, ic, tip]) => `<button data-t="${t}" title="${tip}">${ic}</button>`).join('')}
        <span class="dw-sep"></span>
        <button data-x="pic" title="Picture or screenshot">${icons.collect}</button>
        <button data-x="kit" title="Network kit pieces">${icons.grid}</button>
        <button data-x="paste" title="Paste CLI, a table or Mermaid">${icons.doc}</button>
        <span class="dw-sep"></span>
        ${COLS.map(c => `<button data-c="${c}" title="Colour"><span class="dw-sw" style="background:${c}"></span></button>`).join('')}
      </div>
      <div class="dw-stage"><svg class="dw-svg" xmlns="http://www.w3.org/2000/svg"><defs><pattern id="dwgrid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--line)" stroke-width="0.6"/></pattern></defs>
        <rect class="dw-bg" x="-100000" y="-100000" width="200000" height="200000" fill="url(#dwgrid)"/><g class="dw-items"></g><g class="dw-live"></g><g class="dw-ui"></g></svg></div>
      <aside class="dw-pop" hidden></aside>
    </div></div>`;
  ensureStyle();
  const svg = main.querySelector<SVGSVGElement>('.dw-svg')!;
  const itemsG = main.querySelector<SVGGElement>('.dw-items')!;
  const liveG = main.querySelector<SVGGElement>('.dw-live')!;
  const uiG = main.querySelector<SVGGElement>('.dw-ui')!;
  const pop = main.querySelector<HTMLElement>('.dw-pop')!;
  const props = main.querySelector<HTMLElement>('.dw-props')!;

  /* ---------- narrow redraw: one <g> per item, rewritten only when its markup changed ---------- */
  const shown = new Map<string, { el: SVGGElement; html: string }>();
  function render(): void {
    const prims = toPrims(page);
    const by = new Map<string, Prim[]>();
    for (const p of prims) by.set(p.id, [...(by.get(p.id) ?? []), p]);
    const order = [...by.keys()];
    for (const [id, v] of shown) if (!by.has(id)) { v.el.remove(); shown.delete(id); }
    let prev: SVGGElement | null = null;
    for (const id of order) {
      const html = toSvg(by.get(id)!, sel);
      let v = shown.get(id);
      if (!v) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
        el.dataset.item = id;
        el.innerHTML = html;
        v = { el, html };
        shown.set(id, v);
      } else if (v.html !== html) { v.el.innerHTML = html; v.html = html; }
      const want: ChildNode | null = prev ? prev.nextSibling : itemsG.firstChild;
      if (want !== v.el) itemsG.insertBefore(v.el, want);
      prev = v.el;
    }
    drawHandles();
    renderProps();
  }
  function applyView(): void { svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); }
  function fitView(): void {
    const r = svg.getBoundingClientRect();
    vb.h = vb.w * (r.height / Math.max(1, r.width));
    applyView();
  }

  /* ---------- history ---------- */
  function snap(): void { undo.push(JSON.stringify(page)); if (undo.length > 60) undo.shift(); redo.length = 0; dirty = true; }
  function back(from: string[], to: string[]): void {
    const s = from.pop(); if (!s) return;
    to.push(JSON.stringify(page)); page = normalizePage(JSON.parse(s)); sel.clear(); render();
  }

  /* ---------- finding things ---------- */
  const pt = (e: PointerEvent | MouseEvent) => {
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const sn = (v: number) => (gridSnap ? Math.round(v / 10) * 10 : v);
  const itemAt = (e: Event): string | null => {
    const t = (e.target as Element).closest('[data-item]') as SVGGElement | null;
    return t?.dataset.item ?? null;
  };
  const boxAt = (p: { x: number; y: number }) => [...page.boxes].reverse().find(b => { const bb = bbOf(b); return p.x >= bb.left && p.x <= bb.right && p.y >= bb.top && p.y <= bb.bottom; });
  function moveItem(id: string, dx: number, dy: number): void {
    for (const b of page.boxes) if (b.id === id) { b.x += dx; b.y += dy; }
    for (const t of page.texts) if (t.id === id) { t.x += dx; t.y += dy; }
    for (const t of page.notes) if (t.id === id) { t.x += dx; t.y += dy; }
    for (const t of page.tables) if (t.id === id) { t.x += dx; t.y += dy; }
    for (const t of page.pics) if (t.id === id) { t.x += dx; t.y += dy; }
    for (const k of page.ink) if (k.id === id) k.pts = k.pts.map(([x, y, w]) => [x + dx, y + dy, w]);
  }
  function removeItems(ids: Set<string>): void {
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
  const centre = () => ({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 });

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
    uiG.innerHTML = s ? `<rect class="dw-h" x="${s.x - 5 * k}" y="${s.y - 5 * k}" width="${10 * k}" height="${10 * k}" fill="#868cec" stroke="#fff" stroke-width="${k}"/>` : '';
  }

  /* ---------- pointer ---------- */
  let drag: { kind: 'move' | 'pan' | 'resize' | 'band' | 'ink' | 'link'; from: { x: number; y: number }; last: { x: number; y: number }; id?: string; pts?: [number, number, number][]; a?: DBox; moved?: boolean; sx?: number; sy?: number } | null = null;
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
    if (pinch) return;
    svg.setPointerCapture(e.pointerId);
    const p = pt(e);
    if (e.button === 1 || spaceDown) { drag = { kind: 'pan', from: { x: e.clientX, y: e.clientY }, last: { x: e.clientX, y: e.clientY } }; return; }
    pop.hidden = true;
    if ((e.target as Element).classList.contains('dw-h')) { snap(); drag = { kind: 'resize', from: p, last: p, id: single()!.id }; return; }
    const hit = itemAt(e);
    if (tool === 'erase') { if (hit) { snap(); removeItems(new Set([hit])); render(); } return; }
    if (tool === 'select') {
      if (hit) {
        if (e.shiftKey) { if (sel.has(hit)) sel.delete(hit); else sel.add(hit); }
        else if (!sel.has(hit)) { sel.clear(); sel.add(hit); }
        snap(); undo.pop();
        drag = { kind: 'move', from: p, last: p, moved: false };
      } else { if (!e.shiftKey) sel.clear(); drag = { kind: 'band', from: p, last: p }; }
      render(); return;
    }
    if (tool === 'box' || tool === 'device') {
      snap();
      const icon = tool === 'device' ? device : undefined;
      const b: DBox = icon
        ? { id: uid('DB:'), text: deviceName(icon, packsFor(settings.job)), shape: 'box', icon, x: sn(p.x), y: sn(p.y), w: 40, h: 40, color }
        : { id: uid('DB:'), text: '', shape, x: sn(p.x), y: sn(p.y), w: shape === 'circle' ? 80 : 130, h: shape === 'circle' ? 80 : 56, color };
      page.boxes.push(b);
      sel.clear(); sel.add(b.id);
      render();
      if (!icon) void editText(b.id);
      return;
    }
    if (tool === 'text') { void addText(p); return; }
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
    if (drag.kind === 'move') {
      const dx = p.x - drag.last.x, dy = p.y - drag.last.y;
      if (!drag.moved && Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < 3) return;
      if (!drag.moved) { snap(); drag.moved = true; }
      sel.forEach(id => moveItem(id, dx, dy));
      drag.last = p; render(); return;
    }
    if (drag.kind === 'resize') {
      const b = page.boxes.find(x => x.id === drag!.id);
      if (b) { b.w = Math.max(20, Math.abs(p.x - b.x) * 2); b.h = Math.max(16, Math.abs(p.y - b.y) * 2); }
      const pic = page.pics.find(x => x.id === drag!.id);
      if (pic) { const r = pic.h / pic.w; pic.w = Math.max(20, p.x - pic.x); pic.h = e.shiftKey ? Math.max(20, p.y - pic.y) : pic.w * r; }
      render(); return;
    }
    if (drag.kind === 'band') {
      const x = Math.min(p.x, drag.from.x), y = Math.min(p.y, drag.from.y);
      liveG.innerHTML = `<rect x="${x}" y="${y}" width="${Math.abs(p.x - drag.from.x)}" height="${Math.abs(p.y - drag.from.y)}" fill="rgba(134,140,236,.12)" stroke="#868cec" stroke-dasharray="4 3"/>`;
      drag.last = p; return;
    }
    if (drag.kind === 'ink') {
      drag.pts!.push([p.x, p.y, drag.pts![0][2]]);
      liveG.innerHTML = `<polyline points="${drag.pts!.map(q => `${q[0]},${q[1]}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${drag.pts![0][2]}" stroke-linecap="round" stroke-linejoin="round" ${tool === 'hl' ? 'stroke-opacity=".35"' : ''}/>`;
      return;
    }
    if (drag.kind === 'link') {
      liveG.innerHTML = `<line x1="${drag.a!.x}" y1="${drag.a!.y}" x2="${p.x}" y2="${p.y}" stroke="#868cec" stroke-width="2" stroke-dasharray="5 4"/>`;
    }
  });
  svg.addEventListener('pointerup', e => {
    const d = drag; drag = null; liveG.innerHTML = '';
    if (!d) return;
    const p = pt(e);
    if (d.kind === 'move' && d.moved && gridSnap) {
      for (const id of sel) { const b = page.boxes.find(x => x.id === id); if (b) { b.x = sn(b.x); b.y = sn(b.y); } }
      render();
    }
    if (d.kind === 'band') {
      const x0 = Math.min(p.x, d.from.x), x1 = Math.max(p.x, d.from.x), y0 = Math.min(p.y, d.from.y), y1 = Math.max(p.y, d.from.y);
      const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      page.boxes.forEach(b => inside(b.x, b.y) && sel.add(b.id));
      page.texts.forEach(t => inside(t.x, t.y) && sel.add(t.id));
      page.pics.forEach(t => inside(t.x + t.w / 2, t.y + t.h / 2) && sel.add(t.id));
      page.ink.forEach(k => k.pts.every(q => inside(q[0], q[1])) && sel.add(k.id));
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
        snap();
        const l: DLink = { id: uid('DL:'), a: d.a!.id, b: b.id, ...(linkType ? { lt: linkType } : { color }) };
        page.links.push(l); sel.clear(); sel.add(l.id); render();
      }
    }
  });
  svg.addEventListener('dblclick', e => { const id = itemAt(e); if (id) void editText(id); });
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const p = pt(e), f = e.deltaY < 0 ? 1 / 1.15 : 1.15;
    const nw = Math.max(100, Math.min(40000, vb.w * f)), k = nw / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w: nw, h: vb.h * k };
    applyView(); drawHandles();
  }, { passive: false });

  /* ---------- text ---------- */
  async function editText(id: string): Promise<void> {
    const b = page.boxes.find(x => x.id === id), t = page.texts.find(x => x.id === id), l = page.links.find(x => x.id === id);
    const cur = b?.text ?? t?.text ?? l?.label ?? null;
    if (cur === null) return;
    const v = await ask(b ? 'Label' : l ? 'Line label' : 'Text', 'Text', cur);
    if (v === null) return;
    snap();
    if (b) b.text = v; if (t) t.text = v; if (l) l.label = v;
    render();
  }
  async function addText(p: { x: number; y: number }): Promise<void> {
    const v = await ask('Text', 'Text');
    if (!v) return;
    snap(); const id = uid('DT:'); page.texts.push({ id, text: v, x: sn(p.x), y: sn(p.y), size: 14, color });
    sel.clear(); sel.add(id); render();
  }

  /* ---------- the properties strip for what is selected ---------- */
  function renderProps(): void {
    const boxes = page.boxes.filter(b => sel.has(b.id)), links = page.links.filter(l => sel.has(l.id));
    let h = '';
    if (boxes.length && !boxes.some(b => b.icon)) h += `<select data-p="shape">${SHAPES.map(([s, n]) => `<option value="${s}" ${boxes[0].shape === s ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    if (boxes.length || links.length) h += `<label class="row" title="Fill"><input type="checkbox" data-p="fill" ${boxes[0]?.fill ? 'checked' : ''}> Fill</label>`;
    if (links.length) {
      h += `<select data-p="lt"><option value="">Plain line</option>${LINK_GROUPS.map(g => `<optgroup label="${g}">${LINK_TYPES.filter(t => t.group === g).map(t => `<option value="${t.id}" ${links[0].lt === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
      h += `<select data-p="arrow">${[['', 'No arrow'], ['to', 'Arrow →'], ['from', 'Arrow ←'], ['both', 'Both']].map(([v, n]) => `<option value="${v}" ${(links[0].arrow ?? '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
      h += `<select data-p="curve"><option value="">Straight</option><option value="elbow" ${links[0].curve === 'elbow' ? 'selected' : ''}>Elbow</option></select>`;
    }
    if (boxes.length > 1) h += `<button class="btn ghost" data-p="al">Align left</button><button class="btn ghost" data-p="at">Align top</button><button class="btn ghost" data-p="ac">Centre</button><button class="btn ghost" data-p="dh">Space across</button><button class="btn ghost" data-p="dv">Space down</button>`;
    if (sel.size) h += `<button class="btn ghost" data-p="del" title="Delete">${icons.trash}</button>`;
    props.innerHTML = h;
  }
  props.addEventListener('change', e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    snap();
    const boxes = page.boxes.filter(b => sel.has(b.id)), links = page.links.filter(l => sel.has(l.id));
    if (t.dataset.p === 'shape') boxes.forEach(b => (b.shape = t.value as Shape));
    if (t.dataset.p === 'fill') boxes.forEach(b => (b.fill = (t as HTMLInputElement).checked ? tint(b.color ?? color) : undefined));
    if (t.dataset.p === 'lt') links.forEach(l => { l.lt = t.value || undefined; });
    if (t.dataset.p === 'arrow') links.forEach(l => (l.arrow = t.value as DLink['arrow']));
    if (t.dataset.p === 'curve') links.forEach(l => (l.curve = t.value as DLink['curve']));
    render();
  });
  props.addEventListener('click', e => {
    const p = (e.target as HTMLElement).closest<HTMLElement>('button[data-p]')?.dataset.p;
    if (!p) return;
    snap();
    const bs = page.boxes.filter(b => sel.has(b.id));
    if (p === 'del') { removeItems(sel); sel.clear(); }
    if (p === 'al') { const m = Math.min(...bs.map(b => b.x - b.w / 2)); bs.forEach(b => (b.x = m + b.w / 2)); }
    if (p === 'at') { const m = Math.min(...bs.map(b => b.y - b.h / 2)); bs.forEach(b => (b.y = m + b.h / 2)); }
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
    tool = t;
    main.querySelectorAll<HTMLElement>('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t));
    svg.style.cursor = t === 'select' ? 'default' : 'crosshair';
    if (t === 'box') showPop('shapes'); else if (t === 'device') showPop('devices'); else if (t === 'link') showPop('links'); else pop.hidden = true;
  }
  function showPop(kind: 'shapes' | 'devices' | 'links' | 'kit'): void {
    pop.hidden = false;
    if (kind === 'shapes') pop.innerHTML = `<h3>Shape</h3><div class="dw-grid">${SHAPES.map(([s, n]) => `<button class="chip ${s === shape ? 'on' : ''}" data-shape="${s}">${n}</button>`).join('')}</div>`;
    if (kind === 'links') pop.innerHTML = `<h3>Line type</h3><button class="chip ${linkType ? '' : 'on'}" data-lt="">Plain</button>${LINK_GROUPS.map(g => `<h3>${g}</h3><div class="dw-grid">${LINK_TYPES.filter(t => t.group === g).map(t => `<button class="chip ${linkType === t.id ? 'on' : ''}" data-lt="${t.id}"><i style="display:inline-block;width:14px;height:3px;background:${t.color};vertical-align:middle;margin-right:5px"></i>${esc(t.name)}</button>`).join('')}</div>`).join('')}<p class="sub">Drag from one shape to another.</p>`;
    if (kind === 'devices') {
      const groups = deviceGroups(packsFor(settings.job));
      pop.innerHTML = groups.map(([g, list]) => `<h3>${esc(g)}</h3><div class="dw-icons">${list.map(([id, n]) => `<button class="${device === id ? 'on' : ''}" data-dev="${id}" title="${esc(n)}">${glyphSvg(id)}<span>${esc(n)}</span></button>`).join('')}</div>`).join('');
    }
    if (kind === 'kit') pop.innerHTML = `<h3>Network kit</h3>${['Packet', 'Mobile', 'TDM'].map(g => `<h3>${g}</h3><div class="dw-grid">${NET_KIT.filter(k => k.group === g).map(k => `<button class="chip" data-kit="${k.id}" title="${esc(k.hint)}">${esc(k.name)}</button>`).join('')}</div>`).join('')}`;
  }
  pop.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.shape) { shape = b.dataset.shape as Shape; showPop('shapes'); }
    if (b.dataset.lt !== undefined) { linkType = b.dataset.lt; showPop('links'); }
    if (b.dataset.dev) { device = b.dataset.dev; showPop('devices'); toast('Click the drawing to place it'); }
    if (b.dataset.kit) { const k = NET_KIT.find(x => x.id === b.dataset.kit)!; const c = centre(); addClip(kitClip(k, c.x, c.y, vb.w * 0.8, vb.h * 0.8)); pop.hidden = true; }
  });
  main.querySelector('.dw-tools')!.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.t) setTool(b.dataset.t as Tool);
    if (b.dataset.c) {
      color = b.dataset.c;
      if (sel.size) { snap(); page.boxes.forEach(x => sel.has(x.id) && (x.color = color)); page.texts.forEach(x => sel.has(x.id) && (x.color = color)); page.links.forEach(x => sel.has(x.id) && (x.color = color, x.lt = undefined)); page.ink.forEach(x => sel.has(x.id) && (x.col = color)); render(); }
    }
    if (b.dataset.x === 'kit') showPop('kit');
    if (b.dataset.x === 'pic') await addPicture();
    if (b.dataset.x === 'paste') await pasteDialog();
  });

  async function addPicture(): Promise<void> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const f = await open({ title: 'Add a picture', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'] }] });
    if (typeof f !== 'string') return;
    await placeImage(new Blob([await api.readStartFile(f) as BlobPart]));
  }
  async function placeImage(b: Blob): Promise<void> {
    const bmp = await createImageBitmap(b);
    const k = Math.min(1, (vb.w * 0.6) / bmp.width, (vb.h * 0.6) / bmp.height);
    const c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d')!.drawImage(bmp, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const src = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(blob); });
    const ctr = centre();
    snap();
    const id = uid('DP:');
    page.pics.push({ id, x: ctr.x - (bmp.width * k) / 2, y: ctr.y - (bmp.height * k) / 2, w: bmp.width * k, h: bmp.height * k, src });
    sel.clear(); sel.add(id); render();
  }
  /** CLI output keeps its columns (monospace); a tab-separated paste becomes a table; Mermaid becomes boxes and lines. */
  async function pasteText(text: string): Promise<void> {
    const c = centre();
    if (looksLikeMermaid(text)) { try { addClip(mermaidClip(parseMermaid(text), c.x, c.y, color)); return; } catch { /* not Mermaid after all: fall through */ } }
    if (text.includes('\t') && text.includes('\n')) {
      const { rows, cut } = parseTsv(text);
      snap();
      const id = uid('TB:');
      page.tables.push({ id, x: c.x - rows[0].length * 50, y: c.y - rows.length * 10, cols: rows[0].map(() => 100), rows, header: true, fs: 10 });
      sel.clear(); sel.add(id); render();
      if (cut) toast(cut);
      return;
    }
    snap();
    const id = uid('DT:');
    const lines = text.replace(/\t/g, '    ').split('\n');
    page.texts.push({ id, text: lines.join('\n'), x: c.x - Math.min(600, Math.max(...lines.map(l => l.length)) * 4), y: c.y - lines.length * 8, size: 12, color: '#16181D', mono: true });
    sel.clear(); sel.add(id); render();
  }
  async function pasteDialog(): Promise<void> {
    const r = await dialog('Paste', `<textarea rows="12" style="width:100%;font:12px Consolas,monospace" placeholder="CLI output, cells from Excel, or Mermaid (graph LR …)"></textarea>`, [['', 'Cancel'], ['ok', 'Add', 'primary']]);
    if (r?.value !== 'ok') return;
    const t = r.root.querySelector('textarea')!.value;
    if (t.trim()) await pasteText(t);
  }

  /* ---------- export and save ---------- */
  function bounds(): { x: number; y: number; w: number; h: number } {
    const box = itemsG.getBBox();
    const pad = 24;
    return box.width ? { x: box.x - pad, y: box.y - pad, w: box.width + 2 * pad, h: box.height + 2 * pad } : { x: 0, y: 0, w: 800, h: 500 };
  }
  function svgText(): string {
    const b = bounds();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${b.w}" height="${b.h}" font-family="Segoe UI, sans-serif"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#fff"/>${toSvg(toPrims(page))}</svg>`;
  }
  async function png(scale = 2): Promise<Uint8Array> {
    const b = bounds();
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
    await img.decode();
    const c = document.createElement('canvas'); c.width = Math.round(b.w * scale); c.height = Math.round(b.h * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    return new Uint8Array(await (await new Promise<Blob>(r => c.toBlob(x => r(x!), 'image/png'))).arrayBuffer());
  }
  async function lookPng(id: string): Promise<Uint8Array> {
    const b = bounds();
    const shifted = JSON.parse(JSON.stringify(page)) as DPage;
    const all = new Set([...page.boxes, ...page.texts, ...page.pics, ...page.tables, ...page.ink, ...page.notes].map(x => x.id));
    all.forEach(x => { const save = page; page = shifted; moveItem(x, -b.x, -b.y); page = save; });
    const c = await drawLook(shifted, b.w, b.h, LOOKS.find(l => l.id === id)!, 2);
    return new Uint8Array(await (await new Promise<Blob>(r => c.toBlob(x => r(x!), 'image/png'))).arrayBuffer());
  }
  async function save(): Promise<void> {
    try {
      if (!where) {
        const label = await ask('Save drawing', 'Name', 'Drawing');
        if (!label) return;
        const info = await api.info();
        where = { collection: info.active, label };
      }
      const item = await api.saveNamed(where.collection, where.label, await png());
      await api.sceneWrite(where.collection, item.label, JSON.stringify({ app: 'SceneBrick', kind: 'drawing', v: 1, page }));
      where.label = item.label;
      main.querySelector('.dw-top b')!.textContent = item.label;
      dirty = false;
      toast(`Saved in ${where.collection}`);
    } catch (e) { toast(errText(e), true); }
  }
  main.querySelector('.dw-top')!.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a;
    if (a === 'undo') back(undo, redo);
    if (a === 'grid') { gridSnap = !gridSnap; svg.querySelector<SVGRectElement>('.dw-bg')!.setAttribute('fill', gridSnap ? 'url(#dwgrid)' : 'transparent'); toast(gridSnap ? 'Snap to grid on' : 'Snap to grid off'); }
    if (a === 'save') void save();
  });
  main.querySelector('.dw-top')!.addEventListener('change', async e => {
    const s = e.target as HTMLSelectElement, v = s.value; s.value = '';
    if (!v) return;
    const name = where?.label ?? 'drawing';
    try {
      if (s.dataset.a === 'look') { const p = await api.saveFile(await lookPng(v), `${name} ${v}.png`); if (p) toast('Saved'); return; }
      if (v === 'png') { const p = await api.saveFile(await png(), `${name}.png`); if (p) toast('Saved'); }
      if (v === 'svg') { const p = await api.saveFile(new TextEncoder().encode(svgText()), `${name}.svg`); if (p) toast('Saved'); }
      if (v === 'copy') { await api.copy(await png()); toast('Copied'); }
    } catch (err) { toast(errText(err), true); }
  });

  /* ---------- keys and clipboard ---------- */
  let spaceDown = false;
  const onKey = (e: KeyboardEvent) => {
    if (!document.body.contains(svg)) { removeEventListener('keydown', onKey); removeEventListener('keyup', onUp); removeEventListener('paste', onPaste); return; }
    if ((e.target as HTMLElement).closest('input,textarea,select,.dlg')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'z') { e.preventDefault(); back(undo, redo); return; }
    if (e.ctrlKey && k === 'y') { e.preventDefault(); back(redo, undo); return; }
    if (e.ctrlKey && k === 's') { e.preventDefault(); void save(); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); [...page.boxes, ...page.texts, ...page.links, ...page.pics, ...page.ink, ...page.tables].forEach(x => sel.add(x.id)); render(); return; }
    if (k === 'delete' || k === 'backspace') { if (sel.size) { snap(); removeItems(sel); sel.clear(); render(); } return; }
    if (k === 'escape') { sel.clear(); setTool('select'); render(); return; }
    if (k === ' ') { spaceDown = true; svg.style.cursor = 'grab'; return; }
    if (k.startsWith('arrow') && sel.size) {
      e.preventDefault(); snap();
      const d = e.shiftKey ? 10 : 1;
      sel.forEach(id => moveItem(id, k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0));
      render(); return;
    }
    const map: Record<string, Tool> = { v: 'select', r: 'box', t: 'text', c: 'link', d: 'device', p: 'pen', h: 'hl', e: 'erase' };
    if (!e.ctrlKey && map[k]) setTool(map[k]);
  };
  const onUp = (e: KeyboardEvent) => { if (e.key === ' ') { spaceDown = false; setTool(tool); } };
  const onPaste = (e: ClipboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,.dlg') || !document.body.contains(svg)) return;
    const img = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'));
    if (img) { e.preventDefault(); void placeImage(img.getAsFile()!); return; }
    const t = e.clipboardData?.getData('text/plain');
    if (t?.trim()) { e.preventDefault(); void pasteText(t); }
  };
  addEventListener('keydown', onKey);
  addEventListener('keyup', onUp);
  addEventListener('paste', onPaste);
  void dirty;

  new ResizeObserver(() => { fitView(); drawHandles(); }).observe(svg);
  fitView();
  setTool('select');
  render();
  void normalizePage;
}

let styled = false;
function ensureStyle(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.dw{display:grid;grid-template-rows:auto 1fr;height:100vh}
  .dw-top{padding:8px 12px;background:var(--panel);border-bottom:1px solid var(--line);gap:6px}
  .dw-props{gap:6px}.dw-props .btn{padding:5px 8px;font-size:12px}
  .dw-body{display:grid;grid-template-columns:52px 1fr auto;min-height:0;position:relative}
  .dw-tools{background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0;overflow:auto}
  .dw-tools button{width:38px;height:34px;border:0;border-radius:8px;background:transparent;cursor:pointer;display:grid;place-items:center;color:var(--ink2)}
  .dw-tools button:hover{background:var(--panel2)}.dw-tools button.on{background:var(--accentl);color:var(--accent)}.dw-tools svg{width:19px;height:19px}
  .dw-sep{width:24px;height:1px;background:var(--line);margin:4px 0}.dw-sw{width:16px;height:16px;border-radius:50%;display:block}
  .dw-stage{position:relative;min-width:0;background:var(--panel)}.dw-svg{width:100%;height:100%;display:block;touch-action:none;user-select:none}
  .dw-svg .sel{stroke:#868cec!important;stroke-width:2.5}
  .dw-pop{position:absolute;left:58px;top:8px;width:300px;max-height:calc(100% - 16px);overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);padding:10px 12px}
  .dw-pop[hidden]{display:none}.dw-pop h3{font-size:12px;color:var(--mute);margin:8px 0 6px;font-weight:600}
  .dw-grid{display:flex;flex-wrap:wrap;gap:5px}.dw-grid .chip{font-size:12px;padding:4px 9px}
  .dw-icons{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
  .dw-icons button{border:1px solid transparent;background:transparent;border-radius:8px;padding:6px 2px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10px;color:var(--ink2)}
  .dw-icons button:hover{background:var(--panel2)}.dw-icons button.on{border-color:var(--accent2);background:var(--accentl)}.dw-icons svg{width:24px;height:24px}
  .dw-icons span{max-width:64px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;
  document.head.append(s);
}
