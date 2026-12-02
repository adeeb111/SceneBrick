// Edit: a Paint-simple picture editor that grows. The toolbar has Paint's tools; "More" opens layers, the Bézier pen,
// masks, cutouts, clone and heal and adjustments. Pixels live in layer canvases; marks (arrows, boxes, steps) stay
// editable on their own layer. In an Evidence collection, saving writes a new picture and keeps the original.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { esc, dialog } from '../ui/dom';
import { COLORS, drawMarks, weight, type Mark } from '../core/marks';

type T = 'persp' | 'select' | 'lasso' | 'magic' | 'pen' | 'move' | 'pencil' | 'brush' | 'eraser' | 'fill' | 'line' | 'arrow' | 'box' | 'ellipse' | 'text' | 'pick' | 'clone' | 'heal' | 'maskpaint';
interface Layer { id: number; name: string; c: HTMLCanvasElement; visible: boolean; opacity: number; blend: GlobalCompositeOperation; mask: HTMLCanvasElement | null; marks: Mark[] }
interface Src { collection: string; file: string; item?: Item; evidence: boolean; name: string; path?: string }

const BLENDS: GlobalCompositeOperation[] = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'luminosity'];
const svgIcon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  select: svgIcon('<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 3"/>'),
  lasso: svgIcon('<path d="M7 17c-3-2-3-7 2-9s11-1 11 3-6 6-10 5"/><path d="M7 17l-1 4"/>'),
  magic: svgIcon('<path d="M4 20L15 9M14 4v2M18 6l-1 1M20 10h-2M17 14l-1-1"/>'),
  move: svgIcon('<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>'),
  pencil: svgIcon('<path d="M4 20l1-5L16 4l4 4L9 19z"/>'),
  brush: svgIcon('<path d="M14 4l6 6-8 8-6-6z"/><path d="M6 12c-2 0-3 2-3 4s-1 4-1 4 4 0 6-2 2-4 2-4"/>'),
  eraser: svgIcon('<path d="M4 16l9-9 6 6-7 7H8z"/><path d="M12 20h8"/>'),
  fill: svgIcon('<path d="M5 12l7-7 7 7-7 7z"/><path d="M19 15s2 2 2 3.5a2 2 0 01-4 0c0-1.5 2-3.5 2-3.5"/>'),
  line: svgIcon('<path d="M5 19L19 5"/>'),
  pick: svgIcon('<path d="M3 21l3-1 9-9-2-2-9 9zM14 6l4 4M13 4l1-1a2.8 2.8 0 014 4l-1 1"/>'),
  clone: svgIcon('<circle cx="9" cy="9" r="5"/><circle cx="15" cy="15" r="5"/>'),
  heal: svgIcon('<rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)"/><path d="M11 12h2M12 11v2"/>'),
  crop: svgIcon('<path d="M6 2v16h16M2 6h16v16"/>'),
  redo: svgIcon('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h3"/>'),
  layers: svgIcon('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  more: svgIcon('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'),
};

export async function editor(main: HTMLElement, arg: string): Promise<void> {
  /* arg: "<collection>/<file>" from Collect, "file:<path>" from Open with, or empty for a blank canvas */
  let src: Src;
  let bmp: ImageBitmap | null = null;
  if (arg === 'recover') {
    const r = JSON.parse(await api.recoveryRead('edit')) as { src: Src; png: string };
    bmp = await createImageBitmap(await (await fetch(r.png)).blob());
    src = r.src;
  } else if (arg.startsWith('file:')) {
    const path = arg.slice(5);
    bmp = await createImageBitmap(new Blob([await api.readStartFile(path) as BlobPart]));
    src = { collection: '', file: '', evidence: false, name: path.split(/[\\/]/).pop() ?? 'picture', path };
  } else if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), file = arg.slice(i + 1);
    const meta = await api.items(collection);
    const item = meta.items.find(x => x.file === file);
    bmp = await createImageBitmap(new Blob([await api.read(collection, file) as BlobPart]));
    src = { collection, file, item, evidence: meta.evidence, name: item?.label ?? file };
  } else {
    src = { collection: '', file: '', evidence: false, name: 'Untitled' };
  }
  const W0 = bmp?.width ?? 1280, H0 = bmp?.height ?? 800;
  start(main, src, W0, H0, bmp);
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

function start(main: HTMLElement, src: Src, W0: number, H0: number, bmp: ImageBitmap | null): void {
  let W = W0, H = H0;
  let nextId = 1;
  const layers: Layer[] = [];
  const addLayer = (name: string, from?: CanvasImageSource, fillWhite = false): Layer => {
    const c = canvas(W, H);
    const g = c.getContext('2d')!;
    if (fillWhite) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
    if (from) g.drawImage(from, 0, 0);
    const l: Layer = { id: nextId++, name, c, visible: true, opacity: 1, blend: 'source-over', mask: null, marks: [] };
    layers.push(l);
    return l;
  };
  addLayer(bmp ? 'Picture' : 'Background', bmp ?? undefined, !bmp);
  let active = layers[0];
  let tool: T = 'brush';
  let color = COLORS[0], color2 = '#ffffff', size = 8, tolerance = 32;
  let zoom = 1, panX = 0, panY = 0;
  let selMask: HTMLCanvasElement | null = null;
  let selPath: Path2D | null = null;
  let penPts: { x: number; y: number; hx: number; hy: number }[] = [];
  let cloneSrc: { x: number; y: number } | null = null;
  let cloneOff: { x: number; y: number } | null = null;
  let dirty = false;
  const undo: { layer: Layer; data: ImageData; marks: Mark[]; w: number; h: number }[] = [];
  const redo: typeof undo = [];

  main.innerHTML = `<div class="ed">
    <div class="ed-top row">
      <b class="ed-name" title="${esc(src.name)}">${esc(src.name)}</b>${src.evidence ? `<span class="chip on" title="Saving keeps the original">${icons.lock} Evidence</span>` : ''}
      <span class="spacer"></span>
      <button class="btn ghost" data-a="undo" title="Undo (Ctrl+Z)" aria-label="Undo (Ctrl+Z)">${icons.undo}</button><button class="btn ghost" data-a="redo" title="Redo (Ctrl+Y)">${I.redo}</button>
      <button class="btn ghost" data-a="crop" title="Crop to selection">${I.crop}</button>
      <select data-a="transform" title="Rotate, flip, resize"><option value="">Rotate and size</option><option value="rl">Rotate left</option><option value="rr">Rotate right</option><option value="fh">Flip across</option><option value="fv">Flip down</option><option value="resize">Resize…</option><option value="canvas">Canvas size…</option></select>
      <button class="btn" data-a="more">${I.more} More</button>
      <button class="btn" data-a="copy">${icons.copy} Copy</button>
      <button class="btn primary" data-a="save">${icons.save} Save</button>
    </div>
    <div class="ed-body">
      <div class="ed-tools">${([
        ['select', I.select, 'Select (M)'], ['lasso', I.lasso, 'Lasso (L)'], ['magic', I.magic, 'Magic select (W)'], ['move', I.move, 'Move (V)'],
        ['pencil', I.pencil, 'Pencil'], ['brush', I.brush, 'Brush (B)'], ['eraser', I.eraser, 'Eraser (E)'], ['fill', I.fill, 'Fill (G)'],
        ['line', I.line, 'Line'], ['arrow', icons.arrow, 'Arrow (A)'], ['box', icons.box, 'Box (R)'], ['ellipse', icons.ellipse, 'Circle (O)'],
        ['text', icons.text, 'Text (T)'], ['pick', I.pick, 'Colour picker (I)'],
      ] as [T, string, string][]).map(([t, ic, tip]) => `<button data-t="${t}" title="${tip}">${ic}</button>`).join('')}
        <div class="ed-more-tools" hidden>
          <button data-t="pen" title="Bézier pen (P)" aria-label="Bézier pen (P)">${icons.pen}</button><button data-t="clone" title="Clone (Alt+click sets the source)">${I.clone}</button>
          <button data-t="heal" title="Heal">${I.heal}</button><button data-t="persp" title="Straighten: click the four corners">${I.crop}</button><button data-t="maskpaint" title="Paint the layer mask" aria-label="Paint the layer mask">${icons.redact}</button>
        </div>
        <span class="ed-sw" title="Colour (right-click: second colour)"><input type="color" value="${color}" data-a="color"><input type="color" value="${color2}" data-a="color2"></span>
      </div>
      <div class="ed-stage"><canvas class="ed-cv"></canvas><input class="ed-text" hidden></div>
      <aside class="ed-side" hidden></aside>
    </div>
    <div class="ed-bottom row">
      <label class="row">Size <input type="range" min="1" max="200" value="${size}" data-a="size"> <span data-v="size">${size}</span></label>
      <label class="row" data-tol>Tolerance <input type="range" min="0" max="128" value="${tolerance}" data-a="tol"></label>
      <span class="spacer"></span><span data-v="info" class="sub" style="margin:0"></span>
      <button class="btn ghost" data-a="zoomfit" title="Fit">Fit</button><button class="btn ghost" data-a="zoom100" title="Actual size">100%</button>
    </div></div>`;
  const stage = main.querySelector<HTMLElement>('.ed-stage')!;
  const cv = main.querySelector<HTMLCanvasElement>('.ed-cv')!;
  const g = cv.getContext('2d')!;
  const side = main.querySelector<HTMLElement>('.ed-side')!;
  const textInput = main.querySelector<HTMLInputElement>('.ed-text')!;
  const info = main.querySelector<HTMLElement>('[data-v="info"]')!;
  ensureStyle();

  const toImg = (e: MouseEvent) => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left - panX) / zoom, y: (e.clientY - r.top - panY) / zoom };
  };

  function fit(): void {
    cv.width = stage.clientWidth * devicePixelRatio; cv.height = stage.clientHeight * devicePixelRatio;
    cv.style.width = `${stage.clientWidth}px`; cv.style.height = `${stage.clientHeight}px`;
  }
  function zoomFit(): void {
    zoom = Math.min(1, (stage.clientWidth - 40) / W, (stage.clientHeight - 40) / H);
    panX = (stage.clientWidth - W * zoom) / 2; panY = (stage.clientHeight - H * zoom) / 2;
    paint();
  }

  /* only one composite per frame, and only when something changed */
  let queued = false;
  function paint(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; composite(); });
  }
  const checker = (() => {
    const p = canvas(16, 16), pg = p.getContext('2d')!;
    pg.fillStyle = '#fff'; pg.fillRect(0, 0, 16, 16); pg.fillStyle = '#e6e8ee'; pg.fillRect(0, 0, 8, 8); pg.fillRect(8, 8, 8, 8);
    return g.createPattern(p, 'repeat')!;
  })();
  let live: Mark | null = null;
  function layerImage(l: Layer): CanvasImageSource {
    if (!l.mask && !l.marks.length) return l.c;
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(l.c, 0, 0);
    if (l.marks.length || (live && l === active)) drawMarks(tg, live && l === active ? [...l.marks, live] : l.marks, weight(W, H), l.c);
    if (l.mask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(l.mask, 0, 0); }
    return t;
  }
  function flat(): HTMLCanvasElement {
    const o = canvas(W, H), og = o.getContext('2d')!;
    for (const l of layers) {
      if (!l.visible) continue;
      og.globalAlpha = l.opacity; og.globalCompositeOperation = l.blend;
      og.drawImage(layerImage(l), 0, 0);
    }
    return o;
  }
  function composite(): void {
    const d = devicePixelRatio;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--panel2') || '#eee';
    g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(d * zoom, 0, 0, d * zoom, d * panX, d * panY);
    g.fillStyle = checker; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = zoom < 2;
    for (const l of layers) {
      if (!l.visible) continue;
      g.globalAlpha = l.opacity; g.globalCompositeOperation = l.blend;
      g.drawImage(layerImage(l), 0, 0);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (live && !['arrow', 'box', 'ellipse', 'line', 'text'].includes(live.t)) drawMarks(g, [live], weight(W, H));
    if (selPath) {
      g.lineWidth = 1 / zoom; g.setLineDash([5 / zoom, 4 / zoom]);
      g.strokeStyle = '#000'; g.stroke(selPath); g.lineDashOffset = 5 / zoom; g.strokeStyle = '#fff'; g.stroke(selPath);
      g.setLineDash([]); g.lineDashOffset = 0;
    }
    if (penPts.length) drawPen();
    if (persp.length) { g.fillStyle = '#868cec'; g.strokeStyle = '#868cec'; g.lineWidth = 2 / zoom; g.beginPath(); persp.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); persp.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 5 / zoom, 0, Math.PI * 2); g.fill(); }); }
    if (cloneSrc && (tool === 'clone' || tool === 'heal')) {
      g.strokeStyle = '#868cec'; g.lineWidth = 1.5 / zoom;
      g.beginPath(); g.arc(cloneSrc.x, cloneSrc.y, size / 2, 0, Math.PI * 2); g.stroke();
    }
    info.textContent = `${W} × ${H} · ${Math.round(zoom * 100)}%`;
  }

  /* ---------- history ---------- */
  function snap(l = active): void {
    undo.push({ layer: l, data: l.c.getContext('2d')!.getImageData(0, 0, W, H), marks: [...l.marks], w: W, h: H });
    if (undo.length > 30) undo.shift();
    redo.length = 0;
    dirty = true;
  }
  function restore(from: typeof undo, to: typeof undo): void {
    const s = from.pop();
    if (!s) return;
    to.push({ layer: s.layer, data: s.layer.c.getContext('2d')!.getImageData(0, 0, W, H), marks: [...s.layer.marks], w: W, h: H });
    if (s.w !== W || s.h !== H) resizeAll(s.w, s.h, false);
    s.layer.c.getContext('2d')!.putImageData(s.data, 0, 0);
    s.layer.marks = s.marks;
    paint();
  }

  /* ---------- selection ---------- */
  function setSelection(path: Path2D | null): void {
    selPath = path;
    if (!path) { selMask = null; paint(); return; }
    selMask = canvas(W, H);
    const mg = selMask.getContext('2d')!;
    mg.fillStyle = '#000'; mg.fill(path);
    paint();
  }
  function setSelectionMask(m: HTMLCanvasElement): void {
    selMask = m;
    /* outline of a pixel mask: its bounding box is a fair outline for marching ants */
    const d = m.getContext('2d')!.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    selPath = new Path2D();
    if (x1 >= x0) selPath.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    paint();
  }
  function selBounds(): { x: number; y: number; w: number; h: number } | null {
    if (!selMask) return null;
    const d = selMask.getContext('2d')!.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  /** The active layer's pixels inside the selection, on a canvas of the full size. */
  function selectedPixels(): HTMLCanvasElement {
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(layerImage(active), 0, 0);
    if (selMask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(selMask, 0, 0); }
    return t;
  }
  function featherSel(px: number): void {
    if (!selMask) return;
    const m = canvas(W, H), mg = m.getContext('2d')!;
    mg.filter = `blur(${px}px)`; mg.drawImage(selMask, 0, 0);
    setSelectionMask(m);
  }
  function growSel(px: number): void {
    if (!selMask) return;
    const m = canvas(W, H), mg = m.getContext('2d')!;
    mg.filter = `blur(${Math.abs(px)}px)`; mg.drawImage(selMask, 0, 0);
    const id = mg.getImageData(0, 0, W, H), d = id.data;
    for (let i = 3; i < d.length; i += 4) d[i] = px > 0 ? (d[i] > 8 ? 255 : 0) : (d[i] > 247 ? 255 : 0);
    mg.filter = 'none'; mg.putImageData(id, 0, 0);
    setSelectionMask(m);
  }
  function invertSel(): void {
    const m = canvas(W, H), mg = m.getContext('2d')!;
    mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H);
    if (selMask) { mg.globalCompositeOperation = 'destination-out'; mg.drawImage(selMask, 0, 0); }
    setSelectionMask(m);
  }
  function magic(x: number, y: number, add: boolean): void {
    const f = flat(), d = f.getContext('2d')!.getImageData(0, 0, W, H).data;
    const i0 = (Math.floor(y) * W + Math.floor(x)) * 4;
    const r = d[i0], gg = d[i0 + 1], b = d[i0 + 2], a = d[i0 + 3];
    const m = add && selMask ? selMask : canvas(W, H);
    const mid = m.getContext('2d')!.getImageData(0, 0, W, H);
    const md = mid.data, seen = new Uint8Array(W * H), stack = [Math.floor(y) * W + Math.floor(x)];
    const tol = tolerance * tolerance * 3;
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p]) continue;
      seen[p] = 1;
      const k = p * 4;
      const dr = d[k] - r, dg = d[k + 1] - gg, db = d[k + 2] - b, da = d[k + 3] - a;
      if (dr * dr + dg * dg + db * db + da * da > tol) continue;
      md[k + 3] = 255;
      const px = p % W, py = (p - px) / W;
      if (px > 0) stack.push(p - 1);
      if (px < W - 1) stack.push(p + 1);
      if (py > 0) stack.push(p - W);
      if (py < H - 1) stack.push(p + W);
    }
    m.getContext('2d')!.putImageData(mid, 0, 0);
    setSelectionMask(m);
  }

  /* ---------- painting ---------- */
  function strokeTo(lg: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }): void {
    lg.save();
    lg.lineCap = lg.lineJoin = 'round';
    lg.lineWidth = tool === 'pencil' ? Math.max(1, size / 4) : size;
    lg.strokeStyle = color;
    if (tool === 'eraser') lg.globalCompositeOperation = 'destination-out';
    if (tool === 'brush') { lg.shadowColor = color; lg.shadowBlur = size / 4; }
    lg.beginPath(); lg.moveTo(a.x, a.y); lg.lineTo(b.x, b.y); lg.stroke();
    lg.restore();
  }
  /** Paint goes through a scratch canvas so a selection limits it, as in any editor. */
  let scratch: HTMLCanvasElement | null = null;
  function beginPaint(): CanvasRenderingContext2D {
    snap();
    scratch = canvas(W, H);
    return scratch.getContext('2d')!;
  }
  function commitPaint(): void {
    if (!scratch) return;
    const target = tool === 'maskpaint' ? ensureMask() : active.c;
    const tg = target.getContext('2d')!;
    if (selMask) { const sg = scratch.getContext('2d')!; sg.globalCompositeOperation = 'destination-in'; sg.drawImage(selMask, 0, 0); }
    if (tool === 'eraser') { tg.globalCompositeOperation = 'destination-out'; tg.drawImage(recolor(scratch, '#000'), 0, 0); }
    else tg.drawImage(scratch, 0, 0);
    tg.globalCompositeOperation = 'source-over';
    scratch = null;
    paint();
  }
  function recolor(c: HTMLCanvasElement, col: string): HTMLCanvasElement {
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(c, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = col; tg.fillRect(0, 0, W, H);
    return t;
  }
  function ensureMask(): HTMLCanvasElement {
    if (!active.mask) { active.mask = canvas(W, H); const mg = active.mask.getContext('2d')!; mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H); }
    return active.mask;
  }
  function floodFill(x: number, y: number): void {
    snap();
    const lg = active.c.getContext('2d')!, id = lg.getImageData(0, 0, W, H), d = id.data;
    const i0 = (Math.floor(y) * W + Math.floor(x)) * 4;
    const [r, gg, b, a] = [d[i0], d[i0 + 1], d[i0 + 2], d[i0 + 3]];
    const n = parseInt(color.slice(1), 16), nr = n >> 16, ng = (n >> 8) & 255, nb = n & 255;
    const sel = selMask?.getContext('2d')!.getImageData(0, 0, W, H).data;
    const tol = tolerance * tolerance * 3, seen = new Uint8Array(W * H), stack = [Math.floor(y) * W + Math.floor(x)];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p]) continue;
      seen[p] = 1;
      const k = p * 4;
      if (sel && !sel[k + 3]) continue;
      const dr = d[k] - r, dg = d[k + 1] - gg, db = d[k + 2] - b, da = d[k + 3] - a;
      if (dr * dr + dg * dg + db * db + da * da > tol) continue;
      d[k] = nr; d[k + 1] = ng; d[k + 2] = nb; d[k + 3] = 255;
      const px = p % W, py = (p - px) / W;
      if (px > 0) stack.push(p - 1);
      if (px < W - 1) stack.push(p + 1);
      if (py > 0) stack.push(p - W);
      if (py < H - 1) stack.push(p + W);
    }
    lg.putImageData(id, 0, 0);
    paint();
  }
  function cloneDab(at: { x: number; y: number }): void {
    if (!cloneOff || !scratch) return;
    const sg = scratch.getContext('2d')!, r = size / 2;
    const from = flat();
    sg.save();
    sg.beginPath(); sg.arc(at.x, at.y, r, 0, Math.PI * 2); sg.clip();
    if (tool === 'heal') { sg.filter = `blur(${Math.max(1, r / 6)}px)`; sg.globalAlpha = 0.6; }
    sg.drawImage(from, at.x + cloneOff.x - r - 2, at.y + cloneOff.y - r - 2, 2 * r + 4, 2 * r + 4, at.x - r - 2, at.y - r - 2, 2 * r + 4, 2 * r + 4);
    sg.restore();
  }

  /* ---------- Bézier pen: click adds a point, drag pulls its handles, Enter (or a click on the first point) closes ---------- */
  function penPath(close: boolean): Path2D {
    const p = new Path2D();
    penPts.forEach((pt, i) => {
      if (!i) { p.moveTo(pt.x, pt.y); return; }
      const a = penPts[i - 1];
      p.bezierCurveTo(a.x + (a.x - a.hx), a.y + (a.y - a.hy), pt.hx, pt.hy, pt.x, pt.y);
    });
    if (close && penPts.length > 2) {
      const a = penPts[penPts.length - 1], b = penPts[0];
      p.bezierCurveTo(a.x + (a.x - a.hx), a.y + (a.y - a.hy), b.hx, b.hy, b.x, b.y);
      p.closePath();
    }
    return p;
  }
  function drawPen(): void {
    g.strokeStyle = '#868cec'; g.lineWidth = 1.5 / zoom;
    g.stroke(penPath(false));
    for (const p of penPts) {
      g.beginPath(); g.moveTo(p.hx, p.hy); g.lineTo(p.x + (p.x - p.hx), p.y + (p.y - p.hy)); g.stroke();
      g.fillStyle = '#fff'; g.fillRect(p.x - 4 / zoom, p.y - 4 / zoom, 8 / zoom, 8 / zoom); g.strokeRect(p.x - 4 / zoom, p.y - 4 / zoom, 8 / zoom, 8 / zoom);
      g.fillStyle = '#868cec'; g.beginPath(); g.arc(p.hx, p.hy, 3 / zoom, 0, Math.PI * 2); g.fill();
    }
  }
  function closePen(): void {
    if (penPts.length > 2) setSelection(penPath(true));
    penPts = [];
    paint();
  }

  /* ---------- pointer ---------- */
  let down: { x: number; y: number } | null = null, last: { x: number; y: number } | null = null;
  let lasso: [number, number][] = [];
  let movePx: { c: HTMLCanvasElement; dx: number; dy: number } | null = null;
  let dragPen: number | null = null;
  let spacePan = false;
  let persp: [number, number][] = [];
  cv.addEventListener('pointerdown', async e => {
    cv.setPointerCapture(e.pointerId);
    const p = toImg(e);
    down = p; last = p;
    if (e.button === 1 || spacePan) { down = { x: e.clientX, y: e.clientY }; return; }
    const col = e.button === 2 ? color2 : color;
    switch (tool) {
      case 'pick': {
        const d = flat().getContext('2d')!.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
        const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
        if (e.button === 2) color2 = hex; else color = hex;
        syncColors();
        void navigator.clipboard.writeText(hex);
        toast(`${hex} copied`);
        down = null; return;
      }
      case 'persp': {
        persp.push([p.x, p.y]); down = null;
        if (persp.length === 4) {
          const { straighten } = await import('../core/perspective');
          snapAll();
          const out = straighten(flat().getContext('2d')!.getImageData(0, 0, W, H), persp);
          persp = [];
          for (const l of layers.slice(1)) layers.splice(layers.indexOf(l), 1);
          W = out.width; H = out.height;
          const base = layers[0]; base.c = canvas(W, H); base.c.getContext('2d')!.putImageData(out, 0, 0); base.mask = null; base.marks = [];
          active = base; selMask = null; selPath = null; zoomFit(); toast('Straightened');
        } else toast(`Corner ${persp.length} of 4 (top-left, top-right, bottom-right, bottom-left)`);
        paint(); return;
      }
      case 'fill': color = col; floodFill(p.x, p.y); down = null; return;
      case 'magic': magic(p.x, p.y, e.shiftKey); down = null; return;
      case 'text': textAt(p); down = null; return;
      case 'pen': {
        const hit = penPts.findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) * zoom < 8);
        if (hit === 0 && penPts.length > 2) { closePen(); down = null; return; }
        if (hit >= 0) { dragPen = hit; return; }
        penPts.push({ x: p.x, y: p.y, hx: p.x, hy: p.y });
        dragPen = -1;
        paint(); return;
      }
      case 'clone': case 'heal':
        if (e.altKey) { cloneSrc = p; cloneOff = null; toast('Source set. Now paint where it should go.'); down = null; paint(); return; }
        if (!cloneSrc) { toast('Alt+click where to copy from first.'); down = null; return; }
        if (!cloneOff) cloneOff = { x: cloneSrc.x - p.x, y: cloneSrc.y - p.y };
        beginPaint(); cloneDab(p); paint(); return;
      case 'move':
        snap();
        if (selMask) {
          const c = selectedPixels();
          const lg = active.c.getContext('2d')!;
          lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over';
          movePx = { c, dx: 0, dy: 0 };
        } else movePx = { c: (() => { const c = canvas(W, H); c.getContext('2d')!.drawImage(active.c, 0, 0); active.c.getContext('2d')!.clearRect(0, 0, W, H); return c; })(), dx: 0, dy: 0 };
        return;
      case 'pencil': case 'brush': case 'eraser': case 'maskpaint': {
        const sg = beginPaint();
        const keep = color;
        if (tool === 'maskpaint') color = e.button === 2 || e.altKey ? '#000000' : '#ffffff';
        else color = col;
        strokeTo(sg, p, p);
        if (tool === 'maskpaint') color = keep;
        paint(); return;
      }
      case 'lasso': lasso = [[p.x, p.y]]; return;
      case 'select': return;
      default:
        live = { t: tool === 'line' ? 'pen' : tool as Mark['t'], color: col, x: p.x, y: p.y, x2: p.x, y2: p.y, pts: tool === 'line' ? [[p.x, p.y], [p.x, p.y]] : undefined };
    }
  });
  cv.addEventListener('pointermove', e => {
    const p = toImg(e);
    if (!down) return;
    if (e.buttons & 4 || spacePan) { panX += e.clientX - down.x; panY += e.clientY - down.y; down = { x: e.clientX, y: e.clientY }; paint(); return; }
    if (tool === 'pen' && dragPen !== null) {
      const pt = dragPen === -1 ? penPts[penPts.length - 1] : penPts[dragPen];
      if (dragPen === -1) { pt.hx = pt.x - (p.x - pt.x); pt.hy = pt.y - (p.y - pt.y); }
      else { const dx = p.x - pt.x, dy = p.y - pt.y; pt.x += dx; pt.y += dy; pt.hx += dx; pt.hy += dy; }
      paint(); return;
    }
    if (scratch && (tool === 'clone' || tool === 'heal')) { cloneDab(p); last = p; paint(); return; }
    if (scratch) {
      const keep = color;
      if (tool === 'maskpaint') color = e.buttons & 2 || e.altKey ? '#000000' : '#ffffff';
      strokeTo(scratch.getContext('2d')!, last!, p);
      if (tool === 'maskpaint') color = keep;
      last = p;
      paintPreview();
      return;
    }
    if (movePx && last) { movePx.dx += p.x - last.x; movePx.dy += p.y - last.y; last = p; paintMove(); return; }
    if (tool === 'lasso') { lasso.push([p.x, p.y]); const pa = new Path2D(); lasso.forEach(([x, y], i) => i ? pa.lineTo(x, y) : pa.moveTo(x, y)); selPath = pa; paint(); return; }
    if (tool === 'select') { const pa = new Path2D(); pa.rect(Math.min(down.x, p.x), Math.min(down.y, p.y), Math.abs(p.x - down.x), Math.abs(p.y - down.y)); selPath = pa; paint(); return; }
    if (live) {
      live.x2 = p.x; live.y2 = p.y;
      if (live.pts) live.pts = e.shiftKey ? [[live.x, live.y], snap45(live, p)] : [[live.x, live.y], [p.x, p.y]];
      paint();
    }
  });
  const snap45 = (m: Mark, p: { x: number; y: number }): [number, number] => {
    const a = Math.round(Math.atan2(p.y - m.y, p.x - m.x) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(p.x - m.x, p.y - m.y);
    return [m.x + Math.cos(a) * r, m.y + Math.sin(a) * r];
  };
  function paintPreview(): void {
    if (!scratch) return;
    const keep = active.c;
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(keep, 0, 0);
    if (tool === 'eraser') { tg.globalCompositeOperation = 'destination-out'; tg.drawImage(scratch, 0, 0); } else if (tool !== 'maskpaint') tg.drawImage(scratch, 0, 0);
    active.c = t; composite(); active.c = keep;
  }
  function paintMove(): void {
    if (!movePx) return;
    const keep = active.c;
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(keep, 0, 0); tg.drawImage(movePx.c, movePx.dx, movePx.dy);
    active.c = t; composite(); active.c = keep;
  }
  cv.addEventListener('pointerup', e => {
    const p = toImg(e);
    if (tool === 'pen') { dragPen = null; down = null; return; }
    if (scratch) commitPaint();
    if (movePx) {
      active.c.getContext('2d')!.drawImage(movePx.c, movePx.dx, movePx.dy);
      if (selMask) { const m = canvas(W, H); m.getContext('2d')!.drawImage(selMask, movePx.dx, movePx.dy); setSelectionMask(m); }
      movePx = null; paint();
    }
    if (tool === 'lasso' && lasso.length > 2) { const pa = new Path2D(); lasso.forEach(([x, y], i) => i ? pa.lineTo(x, y) : pa.moveTo(x, y)); pa.closePath(); setSelection(pa); lasso = []; }
    if (tool === 'select' && down) {
      if (Math.hypot(p.x - down.x, p.y - down.y) < 2) setSelection(null);
      else { const pa = new Path2D(); pa.rect(Math.min(down.x, p.x), Math.min(down.y, p.y), Math.abs(p.x - down.x), Math.abs(p.y - down.y)); setSelection(pa); }
    }
    if (live) {
      if (Math.hypot(live.x2 - live.x, live.y2 - live.y) > 2 || live.pts) { snap(); active.marks.push(live); }
      live = null; paint();
    }
    down = null;
  });
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || !e.shiftKey) {
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15, nz = Math.max(0.05, Math.min(32, zoom * f));
      panX = mx - (mx - panX) * (nz / zoom); panY = my - (my - panY) * (nz / zoom); zoom = nz;
    } else panX -= e.deltaY;
    paint();
  }, { passive: false });

  function textAt(p: { x: number; y: number }): void {
    const r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    textInput.hidden = false; textInput.value = '';
    textInput.style.left = `${r.left - sr.left + panX + p.x * zoom}px`; textInput.style.top = `${r.top - sr.top + panY + p.y * zoom}px`;
    textInput.style.color = color;
    textInput.focus();
    const done = (keep: boolean) => {
      textInput.onkeydown = null; textInput.onblur = null; textInput.hidden = true;
      if (keep && textInput.value.trim()) { snap(); active.marks.push({ t: 'text', color, x: p.x, y: p.y, x2: p.x, y2: p.y, text: textInput.value }); paint(); }
    };
    textInput.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
    textInput.onblur = () => done(true);
  }

  /* ---------- whole-picture changes ---------- */
  function resizeAll(w: number, h: number, scaleContent: boolean, ox = 0, oy = 0): void {
    for (const l of layers) {
      for (const key of ['c', 'mask'] as const) {
        const old = l[key];
        if (!old) continue;
        const n = canvas(w, h), ng = n.getContext('2d')!;
        ng.imageSmoothingQuality = 'high';
        if (scaleContent) ng.drawImage(old, 0, 0, w, h); else ng.drawImage(old, ox, oy);
        l[key] = n;
      }
      if (scaleContent) l.marks = l.marks.map(m => ({ ...m, x: m.x * w / W, y: m.y * h / H, x2: m.x2 * w / W, y2: m.y2 * h / H, pts: m.pts?.map(([a, b]) => [a * w / W, b * h / H] as [number, number]) }));
      else l.marks = l.marks.map(m => ({ ...m, x: m.x + ox, y: m.y + oy, x2: m.x2 + ox, y2: m.y2 + oy, pts: m.pts?.map(([a, b]) => [a + ox, b + oy] as [number, number]) }));
    }
    W = w; H = h;
    selMask = null; selPath = null;
    zoomFit();
  }
  function rotateFlip(kind: string): void {
    snapAll();
    const rot = kind === 'rl' || kind === 'rr';
    const nw = rot ? H : W, nh = rot ? W : H;
    for (const l of layers) {
      for (const key of ['c', 'mask'] as const) {
        const old = l[key]; if (!old) continue;
        const n = canvas(nw, nh), ng = n.getContext('2d')!;
        if (kind === 'rr') { ng.translate(nw, 0); ng.rotate(Math.PI / 2); }
        if (kind === 'rl') { ng.translate(0, nh); ng.rotate(-Math.PI / 2); }
        if (kind === 'fh') { ng.translate(nw, 0); ng.scale(-1, 1); }
        if (kind === 'fv') { ng.translate(0, nh); ng.scale(1, -1); }
        ng.drawImage(old, 0, 0);
        l[key] = n;
      }
    }
    W = nw; H = nh; selMask = null; selPath = null;
    zoomFit();
  }
  function snapAll(): void {
    /* turning or cropping: marks become pixels so everything moves together */
    for (const l of layers) if (l.marks.length) { drawMarks(l.c.getContext('2d')!, l.marks, weight(W, H), l.c); l.marks = []; }
    undo.length = 0; redo.length = 0; dirty = true;
  }
  function crop(): void {
    const b = selBounds();
    if (!b) return toast('Select the part to keep first.');
    snapAll();
    resizeAll(b.w, b.h, false, -b.x, -b.y);
  }
  async function adjust(kind: string): Promise<void> {
    const filters: Record<string, string> = {
      bright: 'brightness(1.15)', dark: 'brightness(0.87)', contrast: 'contrast(1.2)', soft: 'contrast(0.85)', sat: 'saturate(1.3)',
      gray: 'grayscale(1)', sepia: 'sepia(0.8)', invert: 'invert(1)', blur: 'blur(2px)', sharpen: 'contrast(1.1) saturate(1.05)',
    };
    snap();
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.filter = filters[kind] ?? 'none'; tg.drawImage(active.c, 0, 0); tg.filter = 'none';
    const lg = active.c.getContext('2d')!;
    if (selMask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(selMask, 0, 0); lg.drawImage(t, 0, 0); }
    else { lg.clearRect(0, 0, W, H); lg.drawImage(t, 0, 0); }
    paint();
  }

  /* ---------- More panel: layers, selection, masks, cutouts, adjustments ---------- */
  function renderSide(): void {
    side.innerHTML = `<h3>Layers</h3><div class="ed-layers">${[...layers].reverse().map(l => `<div class="ed-layer ${l === active ? 'on' : ''}" data-l="${l.id}">
        <button data-la="eye" title="Show or hide">${l.visible ? '●' : '○'}</button><span>${esc(l.name)}${l.mask ? ' · mask' : ''}${l.marks.length ? ` · ${l.marks.length} marks` : ''}</span></div>`).join('')}</div>
      <div class="row"><button class="btn" data-s="addlayer">${icons.plus} Layer</button><button class="btn" data-s="dup">Copy</button><button class="btn" data-s="dellayer">${icons.trash}</button>
      <button class="btn" data-s="up">↑</button><button class="btn" data-s="down">↓</button></div>
      <label class="row">Opacity <input type="range" min="0" max="100" value="${Math.round(active.opacity * 100)}" data-s="opacity"></label>
      <label class="row">Blend <select data-s="blend">${BLENDS.map(b => `<option ${b === active.blend ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
      <h3>Selection</h3><div class="row">
        <button class="btn" data-s="all">All</button><button class="btn" data-s="none">None</button><button class="btn" data-s="invert">Invert</button>
        <button class="btn" data-s="feather">Feather</button><button class="btn" data-s="grow">Grow</button><button class="btn" data-s="shrink">Shrink</button></div>
      <div class="row"><button class="btn" data-s="cutout" title="Copy the selection to a new layer, with clear background">Cut out to layer</button>
        <button class="btn" data-s="copysel">Copy selection</button><button class="btn" data-s="savecut" title="Save the selection as a transparent PNG">Save as PNG</button></div>
      <h3>Mask</h3><div class="row">
        <button class="btn" data-s="maskfromsel" title="Hide everything outside the selection, without deleting it">From selection</button>
        <button class="btn" data-s="maskapply" title="Make the mask permanent">Apply</button><button class="btn" data-s="maskdrop">Remove</button></div>
      <h3>Adjust</h3><div class="row">${[['bright', 'Brighter'], ['dark', 'Darker'], ['contrast', 'Contrast'], ['soft', 'Softer'], ['sat', 'Colour'], ['gray', 'Grey'], ['sepia', 'Sepia'], ['invert', 'Invert'], ['blur', 'Blur'], ['sharpen', 'Crisper']]
        .map(([k, l]) => `<button class="btn" data-adj="${k}">${l}</button>`).join('')}</div>
      <div class="row"><button class="btn" data-s="ai" title="Runs on this PC. The result is a new layer, marked as edited.">AI cut-out</button><button class="btn" data-s="nobg" title="For flat backgrounds: screenshots, logos, product shots">Remove plain background</button></div>
      <h3>Colour</h3><div class="row"><button class="btn" data-s="palette">Palette</button><span class="ed-pal row"></span></div>
      <div class="row" title="Contrast of your two colours, for readable text"><span class="ed-con"></span></div>
      <h3>Marks</h3><div class="row"><button class="btn" data-s="flatmarks" title="Turn this layer's marks into pixels">Burn in marks</button><button class="btn" data-s="clearmarks">Clear marks</button></div>`;
  }
  side.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const hx = t.closest<HTMLElement>('[data-hex]')?.dataset.hex;
    if (hx) { color = hx; syncColors(); void navigator.clipboard.writeText(hx); toast(`${hx} copied`); showContrast(); return; }
    const row = t.closest<HTMLElement>('[data-l]');
    if (row) {
      const l = layers.find(x => x.id === Number(row.dataset.l))!;
      if (t.closest('[data-la="eye"]')) l.visible = !l.visible; else active = l;
      renderSide(); paint(); return;
    }
    const adj = t.closest<HTMLElement>('[data-adj]')?.dataset.adj;
    if (adj) return void adjust(adj);
    const s = t.closest<HTMLElement>('[data-s]')?.dataset.s;
    if (!s) return;
    const i = layers.indexOf(active);
    switch (s) {
      case 'addlayer': active = addLayer(`Layer ${nextId}`); break;
      case 'dup': { const l = addLayer(`${active.name} copy`, active.c); l.marks = [...active.marks]; layers.splice(layers.indexOf(l), 1); layers.splice(i + 1, 0, l); active = l; break; }
      case 'dellayer': if (layers.length > 1) { layers.splice(i, 1); active = layers[Math.max(0, i - 1)]; } break;
      case 'up': if (i < layers.length - 1) { [layers[i], layers[i + 1]] = [layers[i + 1], layers[i]]; } break;
      case 'down': if (i > 0) { [layers[i], layers[i - 1]] = [layers[i - 1], layers[i]]; } break;
      case 'all': { const p = new Path2D(); p.rect(0, 0, W, H); setSelection(p); break; }
      case 'none': setSelection(null); break;
      case 'invert': invertSel(); break;
      case 'feather': featherSel(Math.max(2, Math.round(Math.min(W, H) / 200))); break;
      case 'grow': growSel(4); break;
      case 'shrink': growSel(-4); break;
      case 'cutout': {
        if (!selMask) { toast('Select something first.'); return; }
        const c = selectedPixels();
        const l = addLayer(`Cut-out ${nextId}`, c);
        layers.splice(layers.indexOf(l), 1); layers.splice(i + 1, 0, l); active = l;
        toast('Cut out to a new layer. The original stays underneath.');
        break;
      }
      case 'copysel': case 'savecut': {
        const b = selBounds();
        if (!b) { toast('Select something first.'); return; }
        const c = canvas(b.w, b.h); c.getContext('2d')!.drawImage(selectedPixels(), -b.x, -b.y);
        const png = await pngOf(c);
        if (s === 'copysel') { await api.copy(png); toast('Copied'); } else { const p = await api.saveFile(png, `${src.name.replace(/\.\w+$/, '')} cut-out.png`); if (p) toast('Saved'); }
        return;
      }
      case 'maskfromsel': {
        if (!selMask) { toast('Select what should stay visible.'); return; }
        const m = canvas(W, H); const mg = m.getContext('2d')!; mg.drawImage(selMask, 0, 0); mg.globalCompositeOperation = 'source-in'; mg.fillStyle = '#fff'; mg.fillRect(0, 0, W, H);
        active.mask = m; toast('Masked. Nothing is deleted: paint the mask or remove it to bring it back.'); break;
      }
      case 'maskapply': if (active.mask) { snap(); const lg = active.c.getContext('2d')!; lg.globalCompositeOperation = 'destination-in'; lg.drawImage(active.mask, 0, 0); lg.globalCompositeOperation = 'source-over'; active.mask = null; } break;
      case 'maskdrop': active.mask = null; break;
      case 'ai': {
        toast('Finding the subject… (the first time takes a few seconds)');
        try {
          const { subjectMask } = await import('../core/cutout');
          const src = flat();
          const mask = await subjectMask(src);
          const m = canvas(W, H); m.getContext('2d')!.putImageData(mask, 0, 0);
          const l = addLayer('AI cut-out (edited)', src);
          l.mask = m;
          layers.splice(layers.indexOf(l), 1); layers.splice(i + 1, 0, l);
          layers.forEach(x => { if (x !== l) x.visible = false; });
          active = l;
          toast('Cut out to a new layer. Hidden layers keep the original; paint the mask to fix edges.');
        } catch (err) { toast(errText(err), true); }
        break;
      }
      case 'nobg': {
        snap();
        const lg = active.c.getContext('2d')!, id = lg.getImageData(0, 0, W, H);
        const { removePlainBackground } = await import('../core/extras');
        const n = removePlainBackground(id, tolerance);
        lg.putImageData(id, 0, 0);
        toast(n ? 'Background cleared. Save as PNG to keep it clear.' : 'No plain background found at the corners.');
        break;
      }
      case 'palette': {
        const { palette } = await import('../core/extras');
        const cols = palette(flat().getContext('2d')!.getImageData(0, 0, W, H).data, 8);
        side.querySelector('.ed-pal')!.innerHTML = cols.map(c => `<button title="${c}: click to copy" data-hex="${c}" style="width:22px;height:22px;border-radius:5px;border:1px solid var(--line);background:${c};cursor:pointer"></button>`).join('');
        return;
      }
      case 'flatmarks': snap(); drawMarks(active.c.getContext('2d')!, active.marks, weight(W, H), active.c); active.marks = []; break;
      case 'clearmarks': snap(); active.marks = []; break;
    }
    renderSide(); paint(); void showContrast();
  });
  async function showContrast(): Promise<void> {
    const el = side.querySelector<HTMLElement>('.ed-con');
    if (!el) return;
    const { contrast } = await import('../core/extras');
    const r = contrast(color, color2);
    el.innerHTML = `<span style="display:inline-block;width:18px;height:18px;border-radius:4px;background:${color2};border:1px solid var(--line);color:${color};font-weight:700;text-align:center;line-height:18px">A</span>
      <b>${r.toFixed(1)} : 1</b><div class="bar" style="width:80px"><i style="width:${Math.min(100, (r / 7) * 100)}%;background:${r >= 4.5 ? 'var(--ok)' : r >= 3 ? '#f2a33a' : 'var(--danger)'}"></i></div>
      <span class="sub" style="margin:0">${r >= 7 ? 'Great' : r >= 4.5 ? 'Good for text' : r >= 3 ? 'Large text only' : 'Too low'}</span>`;
  }
  side.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.s === 'opacity') { active.opacity = Number(t.value) / 100; paint(); }
    if (t.dataset.s === 'blend') { active.blend = t.value as GlobalCompositeOperation; paint(); }
  });

  /* ---------- toolbar ---------- */
  function setTool(t: T): void {
    tool = t;
    if (t !== 'pen' && penPts.length) closePen();
    main.querySelectorAll<HTMLElement>('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t));
    main.querySelector<HTMLElement>('[data-tol]')!.hidden = !(t === 'fill' || t === 'magic');
    cv.style.cursor = t === 'move' ? 'move' : t === 'text' ? 'text' : 'crosshair';
  }
  function syncColors(): void {
    main.querySelector<HTMLInputElement>('[data-a="color"]')!.value = color;
    main.querySelector<HTMLInputElement>('[data-a="color2"]')!.value = color2;
  }
  main.querySelector('.ed-tools')!.addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')?.dataset.t as T | undefined;
    if (t) setTool(t);
  });
  main.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.a === 'color') color = t.value;
    if (t.dataset.a === 'color2') color2 = t.value;
    if (t.dataset.a === 'color' || t.dataset.a === 'color2') void showContrast();
    if (t.dataset.a === 'size') { size = Number(t.value); main.querySelector('[data-v="size"]')!.textContent = t.value; }
    if (t.dataset.a === 'tol') tolerance = Number(t.value);
  });
  main.querySelector('[data-a="transform"]')!.addEventListener('change', async e => {
    const s = e.target as HTMLSelectElement, v = s.value;
    s.value = '';
    if (v === 'resize' || v === 'canvas') {
      const r = await dialog(v === 'resize' ? 'Resize picture' : 'Canvas size', `<div class="row"><input type="text" name="w" value="${W}" style="width:90px"> × <input type="text" name="h" value="${H}" style="width:90px"> px</div>
        <label class="row"><input type="checkbox" name="lock" checked> Keep the shape</label>`, [['', 'Cancel'], ['ok', 'OK', 'primary']]);
      if (r?.value !== 'ok') return;
      let w = Math.round(Number(r.root.querySelector<HTMLInputElement>('[name=w]')!.value)), h = Math.round(Number(r.root.querySelector<HTMLInputElement>('[name=h]')!.value));
      if (r.root.querySelector<HTMLInputElement>('[name=lock]')!.checked) { if (w !== W) h = Math.round(H * w / W); else if (h !== H) w = Math.round(W * h / H); }
      if (!(w > 0 && h > 0 && w <= 16000 && h <= 16000)) return toast('Pick a size from 1 to 16000 pixels.', true);
      snapAll(); resizeAll(w, h, v === 'resize');
      return;
    }
    if (v) rotateFlip(v);
  });
  main.querySelector('.ed-top')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a;
    if (a === 'undo') restore(undo, redo);
    if (a === 'redo') restore(redo, undo);
    if (a === 'crop') crop();
    if (a === 'more') {
      side.hidden = !side.hidden;
      main.querySelector<HTMLElement>('.ed-more-tools')!.hidden = side.hidden;
      renderSide(); void showContrast(); fit(); paint();
    }
    if (a === 'copy') { await api.copy(await pngOf(flat())); toast('Copied'); }
    if (a === 'save') await save();
  });
  async function pngOf(c: HTMLCanvasElement): Promise<Uint8Array> {
    const b = await new Promise<Blob>(r => c.toBlob(x => r(x!), 'image/png'));
    return new Uint8Array(await b.arrayBuffer());
  }
  async function save(): Promise<void> {
    try {
      const png = await pngOf(flat());
      if (src.collection) {
        const it = await api.replace(src.collection, src.file, png);
        if (src.evidence) toast(`Saved as ${it.label}. The original is unchanged.`);
        else toast(`${it.label} saved`);
        if (src.evidence) { src.file = it.file; src.name = it.label; }
      } else if (src.path) {
        const p = await api.writeStartFile(src.path, png);
        toast(p === src.path ? 'Saved' : `Saved as ${p.split(/[\\/]/).pop()}`);
      } else {
        const p = await api.saveFile(png, `${src.name.replace(/\.\w+$/, '') || 'picture'}.png`);
        if (p) toast('Saved');
      }
      dirty = false;
      void api.recoveryClear('edit');
    } catch (e) { toast(errText(e), true); }
  }
  const onKey = (e: KeyboardEvent) => {
    if (!document.body.contains(cv)) { removeEventListener('keydown', onKey); removeEventListener('keyup', onUp); return; }
    if ((e.target as HTMLElement).closest('input,textarea,select,.dlg')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'z') { e.preventDefault(); restore(undo, redo); return; }
    if (e.ctrlKey && k === 'y') { e.preventDefault(); restore(redo, undo); return; }
    if (e.ctrlKey && k === 's') { e.preventDefault(); void save(); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); const p = new Path2D(); p.rect(0, 0, W, H); setSelection(p); return; }
    if (e.ctrlKey && k === 'd') { e.preventDefault(); setSelection(null); return; }
    if (e.ctrlKey && k === 'c') { e.preventDefault(); const b = selBounds(); const c = b ? (() => { const c = canvas(b.w, b.h); c.getContext('2d')!.drawImage(selectedPixels(), -b.x, -b.y); return c; })() : flat(); void pngOf(c).then(api.copy).then(() => toast('Copied')); return; }
    if (k === 'delete' && selMask) { snap(); const lg = active.c.getContext('2d')!; lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over'; paint(); return; }
    if (k === 'enter' && tool === 'pen') { closePen(); return; }
    if (k === 'escape') { penPts = []; setSelection(null); return; }
    if (k === ' ') { spacePan = true; cv.style.cursor = 'grab'; return; }
    const map: Record<string, T> = { m: 'select', l: 'lasso', w: 'magic', v: 'move', b: 'brush', e: 'eraser', g: 'fill', a: 'arrow', r: 'box', o: 'ellipse', t: 'text', i: 'pick', p: 'pen' };
    if (!e.ctrlKey && map[k]) setTool(map[k]);
    if (k === '[') { size = Math.max(1, size - 2); main.querySelector<HTMLInputElement>('[data-a="size"]')!.value = String(size); }
    if (k === ']') { size = Math.min(200, size + 2); main.querySelector<HTMLInputElement>('[data-a="size"]')!.value = String(size); }
  };
  const onUp = (e: KeyboardEvent) => { if (e.key === ' ') { spacePan = false; setTool(tool); } };
  addEventListener('keydown', onKey);
  addEventListener('keyup', onUp);
  /* stops watching once the editor is closed, so its layers can be freed */
  const ro = new ResizeObserver(() => { if (!document.body.contains(cv)) return ro.disconnect(); fit(); paint(); });
  ro.observe(stage);
  /* unsaved work is kept every 30 seconds, so a crash or power cut loses at most that */
  const keep = setInterval(async () => {
    if (!document.body.contains(cv)) return clearInterval(keep);
    if (!dirty) return;
    const b = await new Promise<Blob>(r => flat().toBlob(x => r(x!), 'image/png'));
    const url = await new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsDataURL(b); });
    void api.recoveryWrite('edit', JSON.stringify({ src, png: url, at: Date.now() }));
  }, 30_000);
  setTool('brush');
  fit(); zoomFit();
}

let styled = false;
function ensureStyle(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.ed{display:grid;grid-template-rows:auto 1fr auto;height:100vh}
  .ed-top,.ed-bottom{padding:8px 12px;background:var(--panel);border-bottom:1px solid var(--line);gap:6px}
  .ed-bottom{border-top:1px solid var(--line);border-bottom:0}
  .ed-name{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ed-body{display:grid;grid-template-columns:52px 1fr auto;min-height:0}
  .ed-tools{background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0;overflow:auto}
  .ed-tools button{width:38px;height:36px;border:0;border-radius:8px;background:transparent;cursor:pointer;display:grid;place-items:center;color:var(--ink2)}
  .ed-tools button:hover{background:var(--panel2)}.ed-tools button.on{background:var(--accentl);color:var(--accent)}
  .ed-tools svg{width:19px;height:19px}.ed-more-tools{display:flex;flex-direction:column;gap:2px;border-top:1px solid var(--line);padding-top:4px}
  .ed-more-tools[hidden]{display:none}
  .ed-sw{position:relative;width:38px;height:44px;margin-top:6px}.ed-sw input{position:absolute;width:26px;height:26px;padding:0;border:2px solid var(--panel);border-radius:6px;cursor:pointer}
  .ed-sw input:first-child{left:2px;top:2px;z-index:1}.ed-sw input:last-child{left:12px;top:14px}
  .ed-stage{position:relative;overflow:hidden;min-width:0}.ed-cv{display:block;touch-action:none}
  .ed-text{position:absolute;background:transparent;border:1px dashed var(--accent2);font:600 18px "Segoe UI",sans-serif;outline:none;min-width:80px}
  .ed-side{width:290px;background:var(--panel);border-left:1px solid var(--line);padding:12px;overflow:auto;display:flex;flex-direction:column;gap:8px}
  .ed-side[hidden]{display:none}.ed-side h3{margin:8px 0 0;font-size:13px;color:var(--mute);font-weight:600}
  .ed-side .btn{padding:5px 9px;font-size:12px}
  .ed-layer{display:flex;align-items:center;gap:6px;padding:6px;border-radius:8px;cursor:pointer;font-size:13px}
  .ed-layer.on{background:var(--accentl)}.ed-layer button{border:0;background:transparent;cursor:pointer;color:var(--accent)}`;
  document.head.append(s);
}
