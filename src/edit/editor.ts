// Edit: a Paint-simple picture editor that grows. The toolbar has Paint's tools; "More" opens layers, the Bézier pen,
// masks, cutouts, clone and heal and adjustments. Pixels live in layer canvases; marks (arrows, boxes, steps) stay
// editable on their own layer. In an Evidence collection, saving writes a new picture and keeps the original.
import { api, toast, errText, type Item } from '../api';
import { linux } from '../core/os';
import { shaOf } from '../core/pair';
import { icons } from '../ui/icons';
import { announce, ask, esc, dialog, accentColor, quietFocus } from '../ui/dom';
import { movable, safeMarks, COLORS, COLOR_NAMES, FONTS, lineHigh, MARKER, textDrop, drawMarks, fitText, markBox, markHandles, pullMark, shifted, weight, type Mark } from '../core/marks';
import { I } from './icons';
import { canvas, pngOf, inside, region, maskBounds, goodQuad } from './pixels';
import { History, type Geo } from './history';
import { sideHtml } from './side';
import { photo } from './photo';
import { AI } from './adjust';
import { go, settings, saveSettings } from '../studio/studio';
import { startEdit, syncDraw, isLive, isShown, savedBoth, modeSwitch, wireModeSwitch, onClose, pictureReshaped } from '../studio/workspace';
import { takeDropped } from '../studio/drop';

/** Whether a font can be drawn here: measured against two very different ones it would fall back to. Windows has them all. */
function here(font: string): boolean {
  if (!linux || font === FONTS[0][0]) return true;
  const c = new OffscreenCanvas(1, 1).getContext('2d')!;
  const wide = (last: string) => { c.font = `40px "${font}", ${last}`; return c.measureText('mil WQ 01').width; };
  return wide('monospace') === wide('serif');
}

type T = 'view' | 'persp' | 'select' | 'lasso' | 'magic' | 'pen' | 'move' | 'pencil' | 'brush' | 'eraser' | 'fill' | 'line' | 'arrow' | 'box' | 'ellipse' | 'text' | 'marker' | 'num' | 'redact' | 'spot' | 'pick' | 'clone' | 'heal' | 'maskpaint';
interface Layer { id: number; name: string; c: HTMLCanvasElement; visible: boolean; opacity: number; blend: GlobalCompositeOperation; mask: HTMLCanvasElement | null; marks: Mark[] }
interface Src { collection: string; file: string; item?: Item; evidence: boolean; name: string; path?: string; recovered?: boolean; /** what the file was when it was opened or saved here */ sha?: string }

export async function editor(main: HTMLElement, arg: string): Promise<void> {
  /* arg: "<collection>/<file>" from Collect, "file:<path>" from Open with, "dropped:<n>" for a picture dropped on
     Studio, or empty for a blank canvas */
  let src: Src;
  let bmp: ImageBitmap | null = null;
  let kept: { list?: unknown; masks?: Record<string, string> } | undefined;
  let keptOverlay: string | undefined, keptShapes: string | undefined, marks: Mark[] = [];
  if (arg === 'recover') {
    const r = JSON.parse(await api.recoveryRead('edit')) as { src: Src; png: string; photo?: { list?: unknown; masks?: Record<string, string> }; overlay?: string; shapes?: string };
    bmp = await createImageBitmap(await (await fetch(r.png)).blob());
    src = { ...r.src, recovered: true };
    kept = r.photo;
    /* Draw's shapes come back too */
    keptOverlay = typeof r.overlay === 'string' ? r.overlay : undefined; keptShapes = typeof r.shapes === 'string' ? r.shapes : undefined;
  } else if (arg.startsWith('dropped:')) {
    const f = takeDropped();
    if (f) bmp = await createImageBitmap(f);
    src = { collection: '', file: '', evidence: false, name: f ? f.name.replace(/\.\w+$/, '') : 'Untitled' };
  } else if (arg.startsWith('file:')) {
    const path = arg.slice(5);
    bmp = await createImageBitmap(new Blob([await api.readStartFile(path) as BlobPart]));
    src = { collection: '', file: '', evidence: false, name: path.split(/[\\/]/).pop() ?? 'picture', path };
  } else if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), file = arg.slice(i + 1);
    const meta = await api.items(collection);
    const item = meta.items.find(x => x.file === file);
    src = { collection, file, item, evidence: meta.evidence || !!item?.protected, name: item?.label ?? file };
    /* edits kept from the last save of this exact picture come back: the picture before them, and the edit list */
    const own = await api.read(collection, file), now = await shaOf(own);
    src.sha = now;
    const json = item?.sha256 && item.sha256 === now ? await api.editsRead(collection, item.sha256).catch(() => null) : null;
    if (json && item) {
      try {
        const k = JSON.parse(json) as { photo?: { list?: unknown; masks?: Record<string, string> }; overlay?: string; shapes?: string; marks?: unknown };
        /* kept by an older build with Draw's shapes: the picture under them may show what they cover, so not used */
        if (k.overlay) throw new Error('shapes');
        bmp = await createImageBitmap(new Blob([await api.editsPng(collection, item.sha256) as BlobPart]));
        kept = k.photo; keptOverlay = k.overlay; keptShapes = typeof k.shapes === 'string' ? k.shapes : undefined; marks = safeMarks(k.marks);
      } catch { bmp = null; marks = []; kept = undefined; keptOverlay = undefined; keptShapes = undefined; }
    }
    bmp ??= await createImageBitmap(new Blob([own as BlobPart]));
  } else {
    src = { collection: '', file: '', evidence: false, name: 'Untitled' };
  }
  /* left while it loaded: a newer page is shown now, and must not be taken over */
  if (!main.isConnected) { bmp?.close(); return; }
  const W0 = bmp?.width ?? 1280, H0 = bmp?.height ?? 800;
  start(main, src, W0, H0, bmp, kept, keptOverlay, keptShapes, marks);
  bmp?.close();
}

function start(main: HTMLElement, src: Src, W0: number, H0: number, bmp: ImageBitmap | null, keptPhoto?: { list?: unknown; masks?: Record<string, string> }, keptOverlay?: string, keptShapes?: string, keptMarks: Mark[] = []): void {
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
  addLayer(bmp ? 'Picture' : 'Background', bmp ?? undefined, !bmp).marks = keptMarks;
  let active = layers[0];
  /* a picture opened from Windows (the default viewer) opens to look at: no tool can mark it until one is picked */
  let tool: T = src.path ? 'view' : 'arrow';
  let color = COLORS[0], color2 = '#ffffff', size = 8, tolerance = 32, markSize = 1;
  /* a highlighter is yellow until a colour is chosen, as in a capture */
  let chosen = false;
  const inkOf = () => (chosen ? color : MARKER);
  /** The mark that is picked, to change, pull or delete: in the active layer, by its place there. */
  let picked = -1;
  let zoom = 1, panX = 0, panY = 0;
  /* zoomed or moved by hand: a change of the window's size leaves it so. Until then the whole picture stays in view */
  let byHand = false;
  let selMask: HTMLCanvasElement | null = null;
  let selPath: Path2D | null = null;
  let penPts: { x: number; y: number; hx: number; hy: number }[] = [];
  let cloneSrc: { x: number; y: number } | null = null;
  let cloneOff: { x: number; y: number } | null = null;
  /* something was blacked out here, or in the work brought back (that is not known) */
  let hid = !!src.recovered;
  let dirty = !!src.recovered;
  const hist = new History<Layer>();
  /* the undo state last saved (or opened), and changes that undo does not track (layer opacity, blend, Draw's shapes) */
  let savedState = hist.cur, loose = !!src.recovered;

  main.innerHTML = `<div class="ed">
    <div class="ed-top row">
      <button class="btn ghost" data-a="back" title="Back" aria-label="Back">${AI.back}</button>
      ${modeSwitch('edit')}
      <b class="ed-name" title="${esc(src.name)}">${esc(src.name)}</b>${src.evidence ? `<span class="chip on" title="Saving keeps the original">${icons.lock} Evidence</span>` : ''}
      <span class="spacer"></span>
      <button class="btn ghost" data-a="undo" title="Undo (Ctrl+Z)" aria-label="Undo (Ctrl+Z)">${icons.undo}</button><button class="btn ghost" data-a="redo" title="Redo (Ctrl+Y)" aria-label="Redo (Ctrl+Y)">${I.redo}</button>
      <button class="btn ghost" data-a="crop" title="Crop to selection" aria-label="Crop to selection">${I.crop}</button>
      <select data-a="transform" data-menu title="Rotate, flip, resize"><option value="">Rotate, size</option><option value="rl">Rotate left</option><option value="rr">Rotate right</option><option value="fh">Flip across</option><option value="fv">Flip down</option><option value="resize">Resize…</option><option value="canvas">Canvas size…</option></select>
      <button class="btn auto" data-a="auto" title="One click: light and colour for a photo, a clean frame for a screenshot. Change anything after.">${AI.auto} <span>Auto</span></button>
      <button class="btn" data-a="split" aria-pressed="false" title="Before and after (hold \\ to see before)">${AI.split} <span>Before / after</span></button>
      <button class="btn" data-a="copy">${icons.copy} Copy</button>
      <button class="btn primary" data-a="save">${icons.save} Save</button>
    </div>
    <div class="ed-body">
      <div class="ed-tools">${([
        ['move', I.move, 'Move and change (V)'], ['arrow', icons.arrow, 'Arrow (A)'], ['box', icons.box, 'Box (B)'], ['ellipse', icons.ellipse, 'Circle (O)'], ['marker', icons.marker, 'Highlight (H)'],
        ['text', icons.text, 'Text (T)'], ['num', icons.num, 'Numbered step (N)'], ['redact', icons.redact, 'Black out, for good (X)'],
        ['select', I.select, 'Select (S)'], ['brush', I.brush, 'Brush (P)'], ['eraser', I.eraser, 'Eraser (E)'],
      ] as [T, string, string][]).map(([t, ic, tip]) => `<button data-t="${t}" title="${tip}" aria-label="${tip}">${ic}</button>`).join('')}
        <button data-a="more" title="More tools" aria-label="More tools" aria-expanded="false">${I.more}</button>
        <div class="ed-more-tools" hidden>
          <button data-t="view" title="Look and pan (hold Space)" aria-label="Look and pan (hold Space)">${I.view}</button><button data-t="pick" title="Colour picker (I)" aria-label="Colour picker (I)">${I.pick}</button>
          <button data-t="spot" title="Spotlight: the rest goes dim" aria-label="Spotlight">${icons.spot}</button>
          <button data-t="line" title="Line" aria-label="Line">${I.line}</button><button data-t="pencil" title="Pencil" aria-label="Pencil">${I.pencil}</button>
          <button data-t="fill" title="Fill (G)" aria-label="Fill (G)">${I.fill}</button><button data-t="lasso" title="Lasso (L)" aria-label="Lasso (L)">${I.lasso}</button>
          <button data-t="magic" title="Magic select (W)" aria-label="Magic select (W)">${I.magic}</button>
          <button data-t="pen" title="Curved selection" aria-label="Curved selection">${icons.curvesel}</button><button data-t="clone" title="Clone (Alt+click sets the source)" aria-label="Clone">${I.clone}</button>
          <button data-t="heal" title="Heal" aria-label="Heal">${I.heal}</button><button data-t="persp" title="Straighten: click the four corners" aria-label="Straighten">${I.persp}</button><button data-t="maskpaint" title="Paint the layer mask" aria-label="Paint the layer mask">${I.mask}</button>
        </div>
        <div class="ed-cols" role="group" aria-label="Colours">${COLORS.map((c, i) => `<button data-col="${c}" style="background:${c}" title="${COLOR_NAMES[i]}" aria-label="${COLOR_NAMES[i]}" aria-pressed="${c === color}"></button>`).join('')}</div>
        <span class="ed-sw" title="Any other colour (right-click uses the second)"><input type="color" value="${color}" data-a="color" aria-label="Colour"><input type="color" value="${color2}" data-a="color2" aria-label="Second colour"></span>
      </div>
      <div class="ed-mid"><div class="ed-stage"><canvas class="ed-cv" tabindex="0" role="application" aria-label="Picture. Enter adds a mark with the chosen tool, arrows move it, Ctrl+arrows size it. Tab goes through the marks."></canvas><textarea class="ed-text" rows="1" aria-label="Text" hidden></textarea></div>
        <div class="ed-looks" role="group" aria-label="Looks" hidden></div></div>
      <aside class="ed-side"><div class="ad-tabs" role="tablist"><button role="tab" data-tab="adjust" aria-selected="true">Adjust</button><button role="tab" data-tab="layers" aria-selected="false">Layers</button><button role="tab" data-tab="info" aria-selected="false">Info</button></div>
        <div class="ad-panel"></div><div class="ly-panel" hidden></div><div class="in-panel" hidden></div></aside>
    </div>
    <div class="ed-bottom row">
      <button class="btn ghost" data-a="looks" aria-pressed="false" title="Ready-made looks for a photo">${I.looks} Looks</button>
      <label class="row" data-mark>Size <input type="range" min="50" max="400" step="10" value="100" data-a="msize"> <span data-v="msize">100%</span></label><label class="row" data-brush>Size <input type="range" min="1" max="200" value="${size}" data-a="size"> <span data-v="size">${size}</span></label>
      <div class="row" data-textstyle hidden role="group" aria-label="Text style"><select data-a="font" aria-label="Font" title="Font">${FONTS.filter(([v]) => here(v)).map(([v, l]) => `<option value="${v}" style="font-family:'${v}'">${l}</option>`).join('')}</select><button class="btn ghost fmt" data-a="bold" aria-pressed="false" title="Bold (Ctrl+B)" aria-label="Bold"><b>B</b></button><button class="btn ghost fmt" data-a="italic" aria-pressed="false" title="Italic (Ctrl+I)" aria-label="Italic"><i>I</i></button></div>
      <label class="row" data-tol>Tolerance <input type="range" min="0" max="128" value="${tolerance}" data-a="tol"></label>
      <span class="spacer"></span><span data-v="info" class="sub" style="margin:0"></span>
      <button class="btn ghost" data-a="zoomfit" title="Fit">Fit</button><button class="btn ghost" data-a="zoom100" title="Actual size">100%</button>
    </div></div>`;
  const stage = main.querySelector<HTMLElement>('.ed-stage')!;
  const cv = main.querySelector<HTMLCanvasElement>('.ed-cv')!;
  const g = cv.getContext('2d')!;
  const side = main.querySelector<HTMLElement>('.ed-side')!;
  const layersPanel = main.querySelector<HTMLElement>('.ly-panel')!;
  const adjPanel = main.querySelector<HTMLElement>('.ad-panel')!;
  const textInput = main.querySelector<HTMLTextAreaElement>('.ed-text')!;
  const info = main.querySelector<HTMLElement>('[data-v="info"]')!;
  /* one W × H work canvas, reused for every layer drawn with marks or a mask, instead of a new one each frame */
  let work = canvas(W, H);
  const workCtx = () => {
    if (work.width !== W || work.height !== H) work = canvas(W, H);
    const wg = work.getContext('2d')!;
    wg.setTransform(1, 0, 0, 1, 0, 0); wg.globalCompositeOperation = 'source-over'; wg.globalAlpha = 1; wg.clearRect(0, 0, W, H);
    return wg;
  };
  let panelBg = '#eee';

  const toImg = (e: MouseEvent) => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left - panX) / zoom, y: (e.clientY - r.top - panY) / zoom };
  };

  let accent = accentColor();
  function fit(): void {
    panelBg = getComputedStyle(document.documentElement).getPropertyValue('--panel2') || '#eee';
    accent = accentColor();
    cv.width = stage.clientWidth * devicePixelRatio; cv.height = stage.clientHeight * devicePixelRatio;
    cv.style.width = `${stage.clientWidth}px`; cv.style.height = `${stage.clientHeight}px`;
  }
  /** This zoom, around the middle of what is shown. */
  function zoomTo(z: number): void {
    const cx = stage.clientWidth / 2, cy = stage.clientHeight / 2, nz = Math.max(0.05, Math.min(32, z));
    byHand = true; panX = cx - (cx - panX) * (nz / zoom); panY = cy - (cy - panY) * (nz / zoom); zoom = nz; paint(false);
  }
  function zoomFit(): void {
    byHand = false;
    const b = ph?.bounds() ?? { x: 0, y: 0, w: W, h: H };
    zoom = Math.min(1, (stage.clientWidth - 40) / b.w, (stage.clientHeight - 40) / b.h);
    panX = (stage.clientWidth - b.w * zoom) / 2 - b.x * zoom; panY = (stage.clientHeight - b.h * zoom) / 2 - b.y * zoom;
    paint(false);
  }

  /* only one composite per frame, and only when something changed */
  let queued = false;
  /** Draws again on the next frame. `pixels` false: only the view moved (pan, zoom), the picture is the same. */
  function paint(pixels = true): void {
    if (pixels) ph?.invalidate();
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; composite(); infoCheck(); });
  }
  const checker = (() => {
    const p = canvas(16, 16), pg = p.getContext('2d')!;
    pg.fillStyle = '#fff'; pg.fillRect(0, 0, 16, 16); pg.fillStyle = '#e6e8ee'; pg.fillRect(0, 0, 8, 8); pg.fillRect(8, 8, 8, 8);
    return g.createPattern(p, 'repeat')!;
  })();
  let live: Mark | null = null, hidingText: Mark | null = null;
  /** The layer as it shows: pixels, marks, mask. Uses the shared work canvas, so draw it before asking for another. */
  /** With looks, light or a frame on: the top layer's arrows, shapes and text. They go over the finished picture, so they
   *  keep their own colours and can stand on the frame. Only those drawn after the last black-out or magnifier: one that
   *  is covered must stay under its cover. */
  function lateMarks(): Mark[] {
    const top = layers.findLast(l => l.visible);
    if (!ph?.active() || !top || top.mask || top.opacity < 1 || top.blend !== 'source-over') return [];
    return top.marks.slice(top.marks.findLastIndex(m => m.t === 'redact' || m.t === 'magnify' || m.t === 'spot') + 1);
  }
  function drawLate(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    const late = lateMarks().filter(m => m !== hidingText), top = layers.findLast(l => l.visible);
    const ms = movePx && !selMask && top === active ? late.map(m => shifted(m, movePx!.dx, movePx!.dy)) : late;
    if (ms.length) drawMarks(c, ms, weight(W, H));
  }
  function layerImage(l: Layer, pixels: HTMLCanvasElement = l.c, all = true): CanvasImageSource {
    const late = all ? null : new Set(lateMarks());
    const withLive = live && l === active && ['arrow', 'box', 'ellipse', 'pen', 'text', 'marker', 'redact', 'spot'].includes(live.t);
    if (!l.mask && !l.marks.length && !withLive) return pixels;
    const tg = workCtx();
    tg.drawImage(pixels, 0, 0);
    /* text being retyped is hidden under its text box */
    const shown = hidingText || late?.size ? l.marks.filter(m => m !== hidingText && !late?.has(m)) : l.marks;
    const ms = movePx && !selMask && l === active ? shown.map(m => shifted(m, movePx!.dx, movePx!.dy)) : shown;
    if (ms.length || withLive) drawMarks(tg, withLive ? [...ms, live!] : ms, weight(W, H), pixels);
    if (l.mask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(l.mask, 0, 0); tg.globalCompositeOperation = 'source-over'; }
    return work;
  }
  /** The layers as one picture. `all` false: without the marks that go on top of the looks and the frame (`drawLate`). */
  function flat(all = true): HTMLCanvasElement {
    const o = canvas(W, H), og = o.getContext('2d')!;
    for (const l of layers) {
      if (!l.visible) continue;
      og.globalAlpha = l.opacity; og.globalCompositeOperation = l.blend;
      og.drawImage(layerImage(l, l.c, all), 0, 0);
    }
    return o;
  }
  /* while a stroke or a move is in progress, the active layer is drawn from this preview instead */
  let preview: HTMLCanvasElement | null = null;
  /* shapes, arrows and text made in Draw on this picture */
  let overlay: HTMLCanvasElement | null = null;
  /* where the shapes sit, in picture coordinates: the frame's box when they were made. A frame turned on or off later
     does not stretch them over the new box. */
  let overlayAt = { x: 0, y: 0, w: W, h: H };
  /* Draw's shapes as shapes, kept with the saved picture so Draw opens them again */
  let shapes: string | null = keptShapes ?? null;
  function drawLayers(c: CanvasRenderingContext2D): void {
    for (const l of layers) {
      if (!l.visible) continue;
      c.globalAlpha = l.opacity; c.globalCompositeOperation = l.blend;
      c.drawImage(layerImage(l, l === active && preview ? preview : l.c, false), 0, 0);
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }
  function composite(): void {
    const d = devicePixelRatio;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.fillStyle = panelBg;
    g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(d * zoom, 0, 0, d * zoom, d * panX, d * panY);
    g.fillStyle = checker; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = zoom < 2;
    if (ph.active()) { ph.draw(g, zoom); drawLate(g); }
    else drawLayers(g);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    /* Draw's shapes, over the picture and its frame */
    const fb = ph.bounds();
    if (overlay) g.drawImage(overlay, overlayAt.x, overlayAt.y, overlayAt.w, overlayAt.h);
    /* a thin edge shows where a frame ends, whatever its colour */
    if (fb.x) { g.strokeStyle = 'rgba(20,22,36,.18)'; g.lineWidth = 1 / zoom; g.strokeRect(fb.x, fb.y, fb.w, fb.h); }
    const pm = markPicked();
    if (pm && !hidingText) {
      const b = markBox(pm, weight(W, H)), pad = 4 / zoom, s = 9 / zoom;
      g.strokeStyle = accent; g.lineWidth = 1.5 / zoom; g.setLineDash([4 / zoom, 3 / zoom]); g.strokeRect(b.x - pad, b.y - pad, b.w + 2 * pad, b.h + 2 * pad); g.setLineDash([]);
      for (const [x, y] of markHandles(pm, weight(W, H))) { g.fillStyle = '#fff'; g.fillRect(x - s / 2, y - s / 2, s, s); g.strokeRect(x - s / 2, y - s / 2, s, s); }
    }
    if (selPath) {
      g.lineWidth = 1 / zoom; g.setLineDash([5 / zoom, 4 / zoom]);
      g.strokeStyle = '#000'; g.stroke(selPath); g.lineDashOffset = 5 / zoom; g.strokeStyle = '#fff'; g.stroke(selPath);
      g.setLineDash([]); g.lineDashOffset = 0;
    }
    if (penPts.length) drawPen();
    if (persp.length) { g.fillStyle = accent; g.strokeStyle = accent; g.lineWidth = 2 / zoom; g.beginPath(); persp.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); persp.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 5 / zoom, 0, Math.PI * 2); g.fill(); }); }
    if (cloneSrc && (tool === 'clone' || tool === 'heal')) {
      g.strokeStyle = accent; g.lineWidth = 1.5 / zoom;
      g.beginPath(); g.arc(cloneSrc.x, cloneSrc.y, size / 2, 0, Math.PI * 2); g.stroke();
    }
    /* with a frame on, the size it is saved in */
    const label = `${fb.w} × ${fb.h} · ${Math.round(zoom * 100)}%`;
    if (info.textContent !== label) info.textContent = label;
  }

  /* the photo edits: Auto, Tune, Curves, Brush, Frame and Looks, drawn over the layers without changing them */
  const ph = photo({
    W: () => W, H: () => H,
    drawLayers: c => drawLayers(c),
    small: max => { const f = flat(), k = Math.min(1, max / Math.max(W, H)), c = canvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k))); c.getContext('2d')!.drawImage(f, 0, 0, c.width, c.height); return c; },
    repaint: () => paint(false),
    snap: () => { const st = ph.state(); hist.push(hist.listStep(st.list, st.masks)); dirty = true; },
    changed: () => { hist.changes++; dirty = true; },
    brushSize: () => size,
    panel: () => showSize(),
    refit: () => zoomFit(),
  }, adjPanel, main.querySelector<HTMLElement>('.ed-looks')!);

  /* ---------- history ---------- */
  /** Keeps the active layer (pixels, mask, marks) before a change. */
  function snap(l = active): void { undoable(hist.push(hist.layerStep(l, W, H))); dirty = true; }
  /** Keeps every layer and the size, before a change to the whole picture or to the list of layers. */
  /** `geo`: a crop, turn or resize, which moves Draw's shapes too; undo puts them back as they were. */
  function snapDoc(geo = false): void { undoable(hist.push(hist.docStep(layers, W, H, active, ph.state().masks, geo ? { overlay, shapes, box: overlayAt } : undefined))); dirty = true; }
  /* a step too big to keep empties undo: said once per picture */
  let warnedBig = false;
  function undoable(ok: boolean): void { if (!ok && !warnedBig) { warnedBig = true; toast('Too big to undo'); } }
  /** Drawn since a crop, turn or resize that is being undone: turned back with the picture, as a layer of its own. */
  function drawnSince(s: { w: number; h: number; geo?: Geo }): HTMLCanvasElement | null {
    if (!overlay || !s.geo) return null;
    const n = canvas(s.w, s.h), g = n.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    if (s.geo.m) g.setTransform(s.geo.m.inverse()); else g.scale(s.w / W, s.h / H);
    g.drawImage(overlay, overlayAt.x, overlayAt.y, overlayAt.w, overlayAt.h);
    return n;
  }
  function restore(back: boolean): void {
    const from = back ? hist.undo : hist.redo, to = back ? hist.redo : hist.undo;
    const s = from.pop();
    if (!s) return;
    pickMark(-1);
    let other: typeof s | null;
    if (s.kind === 'list') {
      const now = ph.state();
      other = hist.listStep(now.list, now.masks);
      ph.restore(s.list, s.masks);
    } else if (s.kind === 'order') {
      other = hist.orderStep(layers, active);
      layers.length = 0;
      for (const x of s.layers) {
        x.layer.mask = x.mask; x.layer.marks = x.marks as Mark[];
        if (x.look.visible !== undefined) x.layer.visible = x.look.visible;
        if (x.look.opacity !== undefined) x.layer.opacity = x.look.opacity;
        if (x.look.blend) x.layer.blend = x.look.blend;
        layers.push(x.layer);
      }
      hist.weigh(other, layers);
      active = layers.includes(s.active) ? s.active : layers[0];
      renderSide();
    } else if (s.kind === 'layer') {
      other = hist.layerStep(s.layer, W, H);
      s.layer.c.getContext('2d')!.putImageData(s.data, 0, 0);
      if (s.mask) { s.layer.mask ??= canvas(W, H); s.layer.mask.getContext('2d')!.putImageData(s.mask, 0, 0); } else s.layer.mask = null;
      s.layer.marks = s.marks as Mark[];
      renderSide();
    } else {
      const drawn = back ? drawnSince(s) : null;
      /* too big to copy: this undo still happens, but cannot be redone */
      other = hist.docStep(layers, W, H, active, ph.state().masks, s.geo ? { overlay, shapes, box: overlayAt, m: s.geo.m } : undefined);
      ph.putMasks(s.brush);
      layers.length = 0;
      for (const x of s.layers) {
        x.layer.c = x.c; x.layer.mask = x.mask; x.layer.marks = x.marks as Mark[];
        if (x.look.visible !== undefined) x.layer.visible = x.look.visible;
        if (x.look.opacity !== undefined) x.layer.opacity = x.look.opacity;
        if (x.look.blend) x.layer.blend = x.look.blend;
        layers.push(x.layer);
      }
      /* Draw's shapes come back as they were: an open Draw page would hand back its own, so it starts again */
      if (s.geo) { overlay = s.geo.overlay; shapes = s.geo.shapes; overlayAt = s.geo.box; pictureReshaped(); }
      const sized = s.w !== W || s.h !== H;
      W = s.w; H = s.h;
      active = layers.includes(s.active) ? s.active : layers[0];
      selMask = null; selPath = null;
      if (drawn) { const was = active; addLayer('Drawing').c.getContext('2d')!.drawImage(drawn, 0, 0); active = was; toast('What you drew since is kept, as a layer'); }
      if (sized) zoomFit();
      renderSide();
      if (sized || s.geo) ph.renderStrip(true);
    }
    if (!other) { hist.cur = s.at ?? 0; to.length = 0; undoable(false); } else { hist.moved(s, other); to.push(other); }
    /* undoing back to what was saved is not unsaved */
    hist.changes++; dirty = loose || hist.cur !== savedState;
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
    /* a pixel mask is outlined by its bounding box: a fair outline for marching ants */
    const b = maskBounds(m.getContext('2d')!.getImageData(0, 0, W, H).data, W, H);
    selMask = b ? m : null;
    selPath = b ? new Path2D() : null;
    if (b) selPath!.rect(b.x, b.y, b.w, b.h);
    paint();
  }
  function selBounds(): { x: number; y: number; w: number; h: number } | null {
    return selMask ? maskBounds(selMask.getContext('2d')!.getImageData(0, 0, W, H).data, W, H) : null;
  }
  /** The active layer's pixels inside the selection, on a canvas of the full size. */
  function selectedPixels(): HTMLCanvasElement {
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(layerImage(active), 0, 0);
    if (selMask) { tg.globalCompositeOperation = 'destination-in'; tg.drawImage(selMask, 0, 0); }
    return t;
  }
  /** The selected part of the finished picture (every layer, the photo edits and Draw's shapes, as Save writes it),
   *  cut to the selection's box. Copying or saving a selection must never show what a cover hides. */
  function selectedOutput(b: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
    const fb = ph.bounds(), c = canvas(b.w, b.h), cg = c.getContext('2d')!;
    /* the finished picture starts at the frame's corner, which is (fb.x, fb.y) in picture coordinates */
    cg.drawImage(output(), fb.x - b.x, fb.y - b.y);
    if (selMask) { cg.globalCompositeOperation = 'destination-in'; cg.drawImage(selMask, -b.x, -b.y); }
    return c;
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
    if (!inside(x, y, W, H)) return;
    const hit = region(flat().getContext('2d')!.getImageData(0, 0, W, H).data, W, H, x, y, tolerance);
    const m = canvas(W, H), mg = m.getContext('2d')!;
    if (add && selMask) mg.drawImage(selMask, 0, 0);
    const mid = mg.getImageData(0, 0, W, H), md = mid.data;
    for (let p = 0; p < hit.length; p++) if (hit[p]) { md[p * 4] = md[p * 4 + 1] = md[p * 4 + 2] = 0; md[p * 4 + 3] = 255; }
    mg.putImageData(mid, 0, 0);
    setSelectionMask(m);
  }

  /* ---------- painting ---------- */
  function strokeTo(lg: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }): void {
    lg.save();
    lg.lineCap = lg.lineJoin = 'round';
    lg.lineWidth = tool === 'pencil' ? Math.max(1, size / 4) : size;
    /* the stroke is drawn opaque on the scratch canvas; the eraser and the mask brush use only its shape */
    lg.strokeStyle = tool === 'eraser' || tool === 'maskpaint' ? '#000' : color;
    if (tool === 'brush') { lg.shadowColor = color; lg.shadowBlur = size / 4; }
    lg.beginPath(); lg.moveTo(a.x, a.y); lg.lineTo(b.x, b.y); lg.stroke();
    lg.restore();
  }
  /** Paint goes through a scratch canvas so a selection limits it, as in any editor. */
  let scratch: HTMLCanvasElement | null = null;
  /* mask brush: hide (right button or Alt) or show again */
  let maskHide = false;
  /* clone and heal copy from the picture as it was when the stroke began, not from what they just painted */
  let cloneFrom: HTMLCanvasElement | null = null;
  function beginPaint(): CanvasRenderingContext2D {
    if (tool === 'maskpaint') ensureMask();
    snap();
    scratch = canvas(W, H);
    if (tool === 'clone' || tool === 'heal') cloneFrom = flat();
    return scratch.getContext('2d')!;
  }
  /** The stroke so far, limited to the selection. */
  function clipped(): HTMLCanvasElement {
    if (selMask) { const sg = scratch!.getContext('2d')!; sg.globalCompositeOperation = 'destination-in'; sg.drawImage(selMask, 0, 0); sg.globalCompositeOperation = 'source-over'; }
    return scratch!;
  }
  function applyStroke(target: HTMLCanvasElement, stroke: HTMLCanvasElement): void {
    const tg = target.getContext('2d')!;
    tg.globalCompositeOperation = tool === 'eraser' || (tool === 'maskpaint' && maskHide) ? 'destination-out' : 'source-over';
    tg.drawImage(stroke, 0, 0);
    tg.globalCompositeOperation = 'source-over';
  }
  function commitPaint(): void {
    if (!scratch) return;
    applyStroke(tool === 'maskpaint' ? ensureMask() : active.c, clipped());
    scratch = null; cloneFrom = null; preview = null;
    paint();
  }
  function ensureMask(): HTMLCanvasElement {
    if (!active.mask) { active.mask = canvas(W, H); const mg = active.mask.getContext('2d')!; mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H); }
    return active.mask;
  }
  function floodFill(x: number, y: number, col: string): void {
    if (!inside(x, y, W, H)) return;
    const lg = active.c.getContext('2d')!, id = lg.getImageData(0, 0, W, H), d = id.data;
    const hit = region(d, W, H, x, y, tolerance, selMask?.getContext('2d')!.getImageData(0, 0, W, H).data);
    const n = parseInt(col.slice(1), 16), nr = n >> 16, ng = (n >> 8) & 255, nb = n & 255;
    let changed = false;
    for (let p = 0; p < hit.length; p++) {
      if (!hit[p]) continue;
      const k = p * 4;
      if (d[k] === nr && d[k + 1] === ng && d[k + 2] === nb && d[k + 3] === 255) continue;
      d[k] = nr; d[k + 1] = ng; d[k + 2] = nb; d[k + 3] = 255; changed = true;
    }
    if (!changed) return;
    snap();
    lg.putImageData(id, 0, 0);
    paint();
  }
  function cloneDab(at: { x: number; y: number }): void {
    if (!cloneOff || !scratch || !cloneFrom) return;
    const sg = scratch.getContext('2d')!, r = size / 2;
    const from = cloneFrom;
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
    g.strokeStyle = accent; g.lineWidth = 1.5 / zoom;
    g.stroke(penPath(false));
    for (const p of penPts) {
      g.beginPath(); g.moveTo(p.hx, p.hy); g.lineTo(p.x + (p.x - p.hx), p.y + (p.y - p.hy)); g.stroke();
      g.fillStyle = '#fff'; g.fillRect(p.x - 4 / zoom, p.y - 4 / zoom, 8 / zoom, 8 / zoom); g.strokeRect(p.x - 4 / zoom, p.y - 4 / zoom, 8 / zoom, 8 / zoom);
      g.fillStyle = accent; g.beginPath(); g.arc(p.hx, p.hy, 3 / zoom, 0, Math.PI * 2); g.fill();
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
  /* a click with the lasso (no area drawn) keeps the selection there was */
  let lassoWas: Path2D | null = null;
  let movePx: { c: HTMLCanvasElement; dx: number; dy: number } | null = null;
  let dragPen: number | null = null;
  let spacePan = false, panning = false, phDown = false;
  /* the move tool keeps the layer as it was, and adds an undo step only if something really moved */
  let moveStep: ReturnType<typeof hist.layerStep> | null = null;
  let persp: [number, number][] = [];
  cv.addEventListener('pointerdown', async e => {
    main.querySelector<HTMLElement>('.ed-more-tools')!.hidden = true;
    if (down || panning) return;
    cv.setPointerCapture(e.pointerId);
    const p = toImg(e);
    if (e.button !== 1 && !spacePan && tool !== 'view' && ph.down(p, e, zoom)) { phDown = true; return; }
    down = p; last = p;
    if (e.button === 1 || spacePan || tool === 'view') { panning = true; down = { x: e.clientX, y: e.clientY }; return; }
    const col = e.button === 2 ? color2 : tool === 'marker' ? inkOf() : color, lw = weight(W, H), pm = markPicked();
    /* a picked mark's handle is pulled, whatever tool drew it */
    if (pm && (MARKS.has(tool) || tool === 'move')) {
      const h = markHandles(pm, lw).findIndex(([x, y]) => Math.hypot(x - p.x, y - p.y) * zoom < 9);
      if (h >= 0) { moveStep = hist.layerStep(active, W, H); moveMark = { i: picked, from: pm, x: p.x, y: p.y, h }; return; }
    }
    if (tool !== 'move' && tool !== 'text') pickMark(-1);
    switch (tool) {
      case 'pick': {
        down = null;
        if (!inside(p.x, p.y, W, H)) return;
        const d = flat().getContext('2d')!.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
        const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
        if (e.button === 2) color2 = hex; else color = hex;
        syncColors();
        void api.copyText(hex);
        toast(`${hex} copied`);
        down = null; return;
      }
      case 'persp': {
        persp.push([p.x, p.y]); down = null;
        if (persp.length === 4) {
          const quad = persp;
          persp = [];
          if (!goodQuad(quad)) { toast('Those corners cross or are too close. Click the four corners in order.', true); paint(); return; }
          const { straighten } = await import('../core/perspective');
          snapDoc(true);
          /* Draw's shapes cannot be bent the same way as shapes: they go into the picture, so a cover stays on what it covers */
          const f = flat();
          if (overlay) { f.getContext('2d')!.drawImage(overlay, overlayAt.x, overlayAt.y, overlayAt.w, overlayAt.h); overlay = null; shapes = null; pictureReshaped(); }
          const out = straighten(f.getContext('2d')!.getImageData(0, 0, W, H), quad);
          /* Brush edits are bent the same way, so they stay on what they were painted on */
          ph.reshape(m => {
            const whole = canvas(W, H), wg = whole.getContext('2d')!; wg.drawImage(m, 0, 0, W, H);
            const bent = straighten(wg.getImageData(0, 0, W, H), quad), n = canvas(bent.width, bent.height);
            n.getContext('2d')!.putImageData(bent, 0, 0);
            return n;
          });
          layers.length = 1;
          W = out.width; H = out.height;
          const base = layers[0]; base.c = canvas(W, H); base.c.getContext('2d')!.putImageData(out, 0, 0); base.mask = null; base.marks = [];
          base.visible = true; base.opacity = 1; base.blend = 'source-over';
          active = base; selMask = null; selPath = null; reshaped(); toast('Straightened');
          if (!side.hidden) renderSide();
        } else toast(`Corner ${persp.length} of 4 (top-left, top-right, bottom-right, bottom-left)`);
        paint(); return;
      }
      case 'fill': floodFill(p.x, p.y, col); down = null; return;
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
        beginPaint(); cloneDab(p); paintPreview(); return;
      case 'move':
        moveStep = hist.layerStep(active, W, H);
        /* a mark under the mouse moves by itself */
        if (!selMask) { const i = markAt(p); pickMark(i); if (i >= 0) { moveMark = { i, from: active.marks[i], x: p.x, y: p.y, h: -1 }; return; } }
        if (selMask) {
          /* the layer's own pixels only: its marks stay marks and its mask keeps what it hides */
          const c = canvas(W, H), cg = c.getContext('2d')!;
          cg.drawImage(active.c, 0, 0); cg.globalCompositeOperation = 'destination-in'; cg.drawImage(selMask, 0, 0);
          const lg = active.c.getContext('2d')!;
          lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over';
          movePx = { c, dx: 0, dy: 0 };
        } else movePx = { c: (() => { const c = canvas(W, H); c.getContext('2d')!.drawImage(active.c, 0, 0); active.c.getContext('2d')!.clearRect(0, 0, W, H); return c; })(), dx: 0, dy: 0 };
        return;
      case 'pencil': case 'brush': case 'eraser': case 'maskpaint': {
        maskHide = e.button === 2 || e.altKey;
        const sg = beginPaint();
        const keep = color;
        color = col;
        strokeTo(sg, p, p);
        color = keep;
        strokeColor = col;
        paintPreview(); return;
      }
      case 'lasso': lasso = [[p.x, p.y]]; lassoWas = selPath; selPath = new Path2D(); selPath.moveTo(p.x, p.y); return;
      case 'select': return;
      case 'num':
        down = null; addMark({ t: 'num', color: col, x: p.x, y: p.y, x2: p.x, y2: p.y, n: nextNum(), k: markSize }); return;
      case 'spot':
        live = { t: 'spot', color: '#1d1f29', x: p.x, y: p.y, x2: p.x, y2: p.y };
        return;
      case 'redact':
        hid = true;
        live = { t: 'redact', color: '#1d1f29', x: p.x, y: p.y, x2: p.x, y2: p.y };
        return;
      default:
        live = { t: tool === 'line' ? 'pen' : tool as Mark['t'], color: col, x: p.x, y: p.y, x2: p.x, y2: p.y, pts: tool === 'line' ? [[p.x, p.y], [p.x, p.y]] : undefined, k: markSize };
    }
  });
  cv.addEventListener('dblclick', async () => {
    const m = tool === 'move' ? markPicked() : null;
    if (m?.t === 'text') { down = null; return textAt({ x: m.x, y: m.y }, m); }
    if (m?.t !== 'num') return;
    const v = await ask('Step number', 'Number', String(m.n ?? 1)), n = Number(v);
    if (v === null || !Number.isInteger(n) || n < 0 || n > 999 || !active.marks.includes(m)) return;
    snap(); active.marks = active.marks.map(x => (x === m ? { ...m, n } : x)); paint();
  });
  let strokeColor = color;
  cv.addEventListener('pointermove', e => {
    const p = toImg(e);
    if (ph.move(p)) return;
    if (!down) return;
    if (panning) { byHand = true; panX += e.clientX - down.x; panY += e.clientY - down.y; down = { x: e.clientX, y: e.clientY }; paint(false); return; }
    if (tool === 'pen' && dragPen !== null) {
      const pt = dragPen === -1 ? penPts[penPts.length - 1] : penPts[dragPen];
      if (dragPen === -1) { pt.hx = pt.x - (p.x - pt.x); pt.hy = pt.y - (p.y - pt.y); }
      else { const dx = p.x - pt.x, dy = p.y - pt.y; pt.x += dx; pt.y += dy; pt.hx += dx; pt.hy += dy; }
      paint(false); return;
    }
    if (scratch && (tool === 'clone' || tool === 'heal')) { cloneDab(p); last = p; paintPreview(); return; }
    if (scratch) {
      const keep = color;
      color = strokeColor;
      strokeTo(scratch.getContext('2d')!, last!, p);
      color = keep;
      last = p;
      paintPreview();
      return;
    }
    if (moveMark) { active.marks = active.marks.map((m, i) => (i !== moveMark!.i ? m : moveMark!.h < 0 ? shifted(moveMark!.from, p.x - moveMark!.x, p.y - moveMark!.y) : pullMark(moveMark!.from, moveMark!.h, p.x, p.y, weight(W, H)))); paint(); return; }
    if (movePx && last) { movePx.dx += p.x - last.x; movePx.dy += p.y - last.y; last = p; paintMove(); return; }
    /* the outline grows point by point; the picture itself is unchanged, so its edits are not redone */
    if (tool === 'lasso') { lasso.push([p.x, p.y]); selPath?.lineTo(p.x, p.y); paint(false); return; }
    if (tool === 'select') { const pa = new Path2D(); pa.rect(Math.min(down.x, p.x), Math.min(down.y, p.y), Math.abs(p.x - down.x), Math.abs(p.y - down.y)); selPath = pa; paint(false); return; }
    if (live) {
      live.x2 = p.x; live.y2 = p.y;
      lineHigh(live, down.y, weight(W, H));
      if (live.pts) live.pts = e.shiftKey ? [[live.x, live.y], snap45(live, p)] : [[live.x, live.y], [p.x, p.y]];
      paint();
    }
  });
  const snap45 = (m: Mark, p: { x: number; y: number }): [number, number] => {
    const a = Math.round(Math.atan2(p.y - m.y, p.x - m.x) / (Math.PI / 4)) * (Math.PI / 4), r = Math.hypot(p.x - m.x, p.y - m.y);
    return [m.x + Math.cos(a) * r, m.y + Math.sin(a) * r];
  };
  /* one preview canvas for strokes and moves, reused while the pointer is down */
  let pv: HTMLCanvasElement | null = null;
  function previewCanvas(): HTMLCanvasElement {
    if (!pv || pv.width !== W || pv.height !== H) pv = canvas(W, H);
    const pg = pv.getContext('2d')!;
    pg.globalCompositeOperation = 'source-over'; pg.clearRect(0, 0, W, H);
    pg.drawImage(active.c, 0, 0);
    preview = pv;
    return pv;
  }
  function paintPreview(): void {
    if (!scratch) return;
    /* a mask stroke shows when it is let go; the layer itself is unchanged until then */
    if (tool !== 'maskpaint') applyStroke(previewCanvas(), scratch);
    paint();
  }
  function paintMove(): void {
    if (!movePx) return;
    previewCanvas().getContext('2d')!.drawImage(movePx.c, movePx.dx, movePx.dy);
    paint();
  }
  function finishMove(): void {
    if (moveMark) {
      if (active.marks[moveMark.i] !== moveMark.from) { hist.push(moveStep!); dirty = true; }
      moveMark = null; moveStep = null; paint(); return;
    }
    if (!movePx) return;
    active.c.getContext('2d')!.drawImage(movePx.c, movePx.dx, movePx.dy);
    if (movePx.dx || movePx.dy) {
      hist.push(moveStep!); dirty = true;
      /* the marks on a picture go where it goes */
      if (!selMask) active.marks = active.marks.map(m => shifted(m, movePx!.dx, movePx!.dy));
      if (selMask) { const m = canvas(W, H); m.getContext('2d')!.drawImage(selMask, movePx.dx, movePx.dy); setSelectionMask(m); }
    }
    movePx = null; moveStep = null; preview = null; paint();
  }
  const end = (e: PointerEvent) => {
    phDown = false;
    if (ph.up()) return;
    if (panning) { panning = false; down = null; return; }
    if (!down && !scratch && !movePx && !moveMark && !live) return;
    const p = toImg(e);
    if (tool === 'pen') { dragPen = null; down = null; return; }
    if (scratch) commitPaint();
    finishMove();
    if (tool === 'lasso' && lasso.length > 2) { const pa = new Path2D(); lasso.forEach(([x, y], i) => i ? pa.lineTo(x, y) : pa.moveTo(x, y)); pa.closePath(); setSelection(pa); lasso = []; }
    else if (tool === 'lasso' && lasso.length) { selPath = lassoWas; lasso = []; paint(false); }
    if (tool === 'select' && down) {
      if (Math.hypot(p.x - down.x, p.y - down.y) < 2) setSelection(null);
      else { const pa = new Path2D(); pa.rect(Math.min(down.x, p.x), Math.min(down.y, p.y), Math.abs(p.x - down.x), Math.abs(p.y - down.y)); setSelection(pa); if (cropNext) crop(); }
    }
    if (live) {
      if (Math.hypot(live.x2 - live.x, live.y2 - live.y) > 2) {
        addMark(live);
      }
      live = null; paint();
    }
    down = null;
  };
  cv.addEventListener('pointerup', end);
  /* the pointer taken away (a window popping up, a pen lifted out of range) finishes the stroke the same way */
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || !e.shiftKey) {
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const f = e.deltaY < 0 ? 1.15 : 1 / 1.15, nz = Math.max(0.05, Math.min(32, zoom * f));
      byHand = true; panX = mx - (mx - panX) * (nz / zoom); panY = my - (my - panY) * (nz / zoom); zoom = nz;
    } else panX -= e.deltaY;
    paint(false);
  }, { passive: false });

  /* bold and italic for new text: the B and I buttons, or Ctrl+B and Ctrl+I while typing */
  let bold = false, italic = false, font = 'Segoe UI';
  main.querySelector('[data-a="font"]')!.addEventListener('blur', () => { if (!textInput.hidden) textInput.focus(); });
  main.querySelector('[data-a="font"]')!.addEventListener('change', e => {
    font = (e.target as HTMLSelectElement).value;
    textStyle(bold, italic);
    if (!textInput.hidden) textInput.focus();
  });
  function textStyle(b: boolean, i: boolean): void {
    bold = b; italic = i;
    textInput.style.fontFamily = `"${font}", "Segoe UI", sans-serif`;
    main.querySelector('[data-a="bold"]')!.setAttribute('aria-pressed', String(b));
    main.querySelector('[data-a="italic"]')!.setAttribute('aria-pressed', String(i));
    textInput.style.fontWeight = b ? '800' : '500'; textInput.style.fontStyle = i ? 'italic' : 'normal';
  }
  main.querySelector('[data-textstyle]')!.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'bold') textStyle(!bold, italic);
    if (a === 'italic') textStyle(bold, !italic);
    if (!textInput.hidden) textInput.focus();
  });
  /* a click on B or I while typing keeps the text box open */
  main.querySelector('[data-textstyle]')!.addEventListener('pointerdown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
  /** The text mark under a point on the active layer, if any (its box measured with its own font). */
  function textMarkAt(p: { x: number; y: number }): Mark | null {
    for (const m of [...active.marks].reverse()) {
      if (m.t !== 'text' || !m.text) continue;
      const b = markBox(m, weight(W, H));
      if (p.x >= b.x - 4 && p.x <= b.x + b.w + 4 && p.y >= b.y - 4 && p.y <= b.y + b.h + 4) return m;
    }
    return null;
  }
  /** The tools that leave a mark, which can be picked and changed afterwards. */
  const MARKS = new Set<T>(['arrow', 'box', 'ellipse', 'marker', 'text', 'num', 'redact', 'spot', 'line']);
  const markPicked = (): Mark | null => active.marks[picked] ?? null;
  /* one undo step for a whole drag on the colour or the size */
  let tuning = false;
  function pickMark(i: number): void { picked = i; tuning = false; showSize(); paint(false); }
  const nextNum = () => 1 + Math.max(0, ...layers.flatMap(l => l.marks.map(m => (m.t === 'num' ? m.n ?? 0 : 0))));
  function addMark(m: Mark): void {
    /* a black-out hides what is seen there, whatever layer that is on: a layer that can't hold it for sure gets one above */
    if (m.t === 'redact') hid = true;
    if (m.t === 'redact' && (active !== layers[layers.length - 1] || active.mask || active.opacity < 1 || active.blend !== 'source-over' || !active.visible)) {
      snapDoc(); active = addLayer('Black-out'); if (!side.hidden) renderSide();
    } else snap();
    active.marks.push(m); pickMark(active.marks.length - 1); paint();
  }
  /** The picked mark, changed. */
  function changeMark(f: (m: Mark) => Mark): void {
    const m = markPicked();
    if (!m) return;
    if (!tuning) snap();
    tuning = true;
    active.marks = active.marks.map((x, i) => (i === picked ? f(x) : x));
    paint();
  }
  /* h: the handle pulled, or -1 to move all of it */
  let moveMark: { i: number; from: Mark; x: number; y: number; h: number } | null = null;
  /** The topmost mark of the active layer under a point, or -1: a line near it, a frame at its edge, a black-out anywhere. */
  function markAt(p: { x: number; y: number }): number {
    const near = Math.max(weight(W, H) * 1.5, 7 / zoom), text = textMarkAt(p);
    const toLine = (ax: number, ay: number, bx: number, by: number) => {
      const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.max(0, Math.min(1, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / l)) : 0;
      return Math.hypot(p.x - ax - t * (bx - ax), p.y - ay - t * (by - ay));
    };
    for (let i = active.marks.length - 1; i >= 0; i--) {
      const m = active.marks[i], x = Math.min(m.x, m.x2), y = Math.min(m.y, m.y2), x2 = Math.max(m.x, m.x2), y2 = Math.max(m.y, m.y2);
      const inside = (d: number) => p.x > x - d && p.x < x2 + d && p.y > y - d && p.y < y2 + d;
      if (m === text || (m.t === 'arrow' && toLine(m.x, m.y, m.x2, m.y2) < near) || ((m.t === 'redact' || m.t === 'marker') && inside(0))
        || (m.t === 'num' && Math.hypot(p.x - m.x, p.y - m.y) < weight(W, H) * 5.5 * (m.k ?? 1))
        || ((m.t === 'box' || m.t === 'ellipse' || m.t === 'spot') && inside(near) && !inside(-near))
        || (m.pts ?? []).some((q, n, all) => n > 0 && toLine(all[n - 1][0], all[n - 1][1], q[0], q[1]) < near)) return i;
    }
    return -1;
  }
  /** Keeps the text being typed; set while the text box is open. */
  let openText: ((keep: boolean) => void) | null = null;
  function textAt(p: { x: number; y: number }, which?: Mark): void {
    /* a click elsewhere while typing keeps what was typed before starting the next text */
    if (!textInput.hidden) openText?.(true);
    const r = cv.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    /* a click on text already there opens it again, with its own font, bold and italic, to change */
    const old = which ?? textMarkAt(p);
    if (old) {
      p = { x: old.x, y: old.y };
      bold = !!old.b; italic = !!old.i; font = old.f ?? 'Segoe UI'; color = old.color;
      main.querySelector<HTMLSelectElement>('[data-a="font"]')!.value = font; syncColors();
      hidingText = old; paint();
    }
    textInput.hidden = false; textInput.value = old?.text ?? '';
    textStyle(bold, italic);
    textInput.style.left = `${r.left - sr.left + panX + p.x * zoom}px`;     textInput.style.color = color;
    /* the size it will have; it wraps where the picture ends */
    const k8 = old ? old.k ?? 1 : markSize, size8 = weight(W, H) * 8 * k8;
    textInput.style.fontSize = `${size8 * zoom}px`; textInput.style.top = `${r.top - sr.top + panY + (p.y + textDrop({ b: bold, i: italic, f: font }, size8)) * zoom}px`; textInput.style.maxWidth = `${Math.max(size8 * 8, ph.bounds().x + ph.bounds().w - p.x) * zoom}px`;
    /* focused after the click has finished, so the click itself does not take the focus away again */
    requestAnimationFrame(() => textInput.focus());
    const done = (keep: boolean) => {
      if (openText !== done) return;
      openText = null;
      textInput.onkeydown = null; textInput.onblur = null;
      /* the keyboard goes back to the picture, not to the top of the window */
      if (document.activeElement === textInput) quietFocus(cv);
      textInput.hidden = true; hidingText = null;
      if (!keep) { paint(); return; }
      const typed: Mark = { t: 'text', color, x: p.x, y: p.y, x2: p.x, y2: p.y, text: textInput.value, b: bold, i: italic, f: font, k: k8 };
      const next = old && old.text === typed.text ? typed : fitText(typed, ph.bounds(), size8);
      if (old) {
        /* changed (or emptied, which removes it): one undo step either way */
        if (old.text === next.text && old.b === next.b && old.i === next.i && old.f === next.f && old.color === next.color) { paint(); return; }
        snap();
        const k = active.marks.indexOf(old);
        if (next.text!.trim()) active.marks[k] = next; else active.marks.splice(k, 1);
        pickMark(next.text!.trim() ? k : -1);
      } else if (next.text!.trim()) addMark(next);
      paint();
    };
    openText = done;
    textInput.onkeydown = e => {
      e.stopPropagation();
      if (e.ctrlKey && e.key.toLowerCase() === 'b') { e.preventDefault(); textStyle(!bold, italic); }
      if (e.ctrlKey && e.key.toLowerCase() === 'i') { e.preventDefault(); textStyle(bold, !italic); }
      if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); done(true); void save(); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); }
      /* Esc ends the typing and keeps the text: Ctrl+Z takes it away */
      if (e.key === 'Escape') done(true);
    };
    /* picking a font while typing keeps the text open; it takes the new font */
    textInput.onblur = () => setTimeout(() => { if (document.activeElement?.matches('[data-a="font"]')) return; if (!textInput.hidden && document.activeElement !== textInput) done(true); }, 0);
  }

  /* ---------- whole-picture changes ---------- */
  /** Draw's shapes, kept here as a picture over the frame's box, go the same way as the picture. `t` sets the change on
   *  a context in picture coordinates (new from old); call it once W and H are the new ones. As shapes they cannot
   *  follow: the picture of them becomes a top layer, so a cover stays on what it covers, and Draw starts again on the
   *  new picture (undo brings the shapes back). */
  function moveOverlay(t: (c: CanvasRenderingContext2D) => void): void {
    const step = hist.undo.at(-1);
    if (step?.kind === 'doc' && step.geo) { const g = canvas(1, 1).getContext('2d')!; t(g); step.geo.m = g.getTransform(); }
    if (!overlay) return;
    const was = overlayAt, sx = overlay.width / was.w, sy = overlay.height / was.h, now = ph.bounds();
    const n = canvas(Math.max(1, Math.round(now.w * sx)), Math.max(1, Math.round(now.h * sy))), ng = n.getContext('2d')!;
    ng.imageSmoothingQuality = 'high';
    ng.scale(sx, sy); ng.translate(-now.x, -now.y); t(ng); ng.translate(was.x, was.y); ng.scale(1 / sx, 1 / sy);
    ng.drawImage(overlay, 0, 0);
    const l = addLayer('Drawing');
    l.c.getContext('2d')!.drawImage(n, now.x, now.y, now.w, now.h);
    overlay = null; shapes = null;
    pictureReshaped();
  }
  /** After a crop, turn or resize: the Looks' small pictures show the new picture. */
  function reshaped(): void { pickMark(-1); renderSide(); zoomFit(); ph.renderStrip(true); }
  function resizeAll(w: number, h: number, scaleContent: boolean, ox = 0, oy = 0): void {
    const W1 = W, H1 = H;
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
    /* Brush edits stay on what they were painted on */
    ph.reshape(m => { const n = canvas(w, h); n.getContext('2d')!.drawImage(m, scaleContent ? 0 : ox, scaleContent ? 0 : oy, scaleContent ? w : W, scaleContent ? h : H); return n; });
    W = w; H = h;
    moveOverlay(c => { if (scaleContent) c.scale(w / W1, h / H1); else c.translate(ox, oy); });
    selMask = null; selPath = null;
    reshaped();
  }
  function rotateFlip(kind: string): void {
    const had = layers.some(l => l.marks.length);
    snapDoc(true); burnMarks();
    if (had) toast('Your marks are part of the picture now. Ctrl+Z brings them back.');
    const rot = kind === 'rl' || kind === 'rr';
    const nw = rot ? H : W, nh = rot ? W : H;
    const turn = (ng: CanvasRenderingContext2D) => {
      if (kind === 'rr') { ng.translate(nw, 0); ng.rotate(Math.PI / 2); }
      if (kind === 'rl') { ng.translate(0, nh); ng.rotate(-Math.PI / 2); }
      if (kind === 'fh') { ng.translate(nw, 0); ng.scale(-1, 1); }
      if (kind === 'fv') { ng.translate(0, nh); ng.scale(1, -1); }
    };
    for (const l of layers) {
      for (const key of ['c', 'mask'] as const) {
        const old = l[key]; if (!old) continue;
        const n = canvas(nw, nh), ng = n.getContext('2d')!;
        turn(ng);
        ng.drawImage(old, 0, 0);
        l[key] = n;
      }
    }
    ph.reshape(m => {
      const n = canvas(nw, nh), ng = n.getContext('2d')!;
      turn(ng);
      ng.drawImage(m, 0, 0, W, H);
      return n;
    });
    W = nw; H = nh; selMask = null; selPath = null;
    moveOverlay(turn);
    reshaped();
  }
  /** Turning: marks become pixels first so everything moves together (undo brings them back). */
  function burnMarks(): void {
    for (const l of layers) if (l.marks.length) burnLayer(l, true);
  }
  function burnLayer(l: Layer, fresh = false): void {
    const t = canvas(W, H), tg = t.getContext('2d')!;
    tg.drawImage(l.c, 0, 0); drawMarks(tg, l.marks, weight(W, H), l.c);
    if (fresh) l.c = t; else { const lg = l.c.getContext('2d')!; lg.clearRect(0, 0, W, H); lg.drawImage(t, 0, 0); }
    l.marks = [];
  }
  /* Crop pressed with nothing selected: the next selection is what to keep */
  let cropNext = false;
  /** Marks stay marks through a crop or a resize, at the size they show; only a stretch turns them into pixels. */
  function keepMarks(w: number, h: number, scaled: boolean): void {
    if (scaled && Math.abs(w / W - h / H) > 0.01 * (w / W)) return burnMarks();
    const by = (scaled ? w / W : 1) * weight(W, H) / weight(w, h);
    for (const l of layers) l.marks = l.marks.map(m => ({ ...m, k: (m.k ?? 1) * by }));
  }
  function crop(): void {
    cropNext = false;
    const b = selBounds();
    if (!b) { setTool('select'); cropNext = true; return toast('Drag over the part to keep.'); }
    snapDoc(true); keepMarks(b.w, b.h, false);
    resizeAll(b.w, b.h, false, -b.x, -b.y);
  }
  async function adjust(kind: string): Promise<void> {
    const filters: Record<string, string> = {
      bright: 'brightness(1.15)', dark: 'brightness(0.87)', contrast: 'contrast(1.2)', soft: 'contrast(0.85)', sat: 'saturate(1.3)',
      gray: 'grayscale(1)', sepia: 'sepia(0.8)', invert: 'invert(1)', sharpen: 'contrast(1.1) saturate(1.05)',
    };
    snap();
    const t = canvas(W, H), tg = t.getContext('2d')!;
    if (kind === 'blur') {
      /* Blur hides: one press makes text unreadable. The layer's marks go into its pixels first so they blur too,
         then the pixels are averaged into blocks (a third of the selection's short side, 8 to 48 px) and smoothed
         back up. Unlike a blur filter this keeps the edges opaque, so nothing of the original shows through there. */
      if (active.marks.length) burnLayer(active);
      const b = selBounds() ?? { x: 0, y: 0, w: W, h: H };
      const k = Math.min(48, Math.max(8, Math.round(Math.min(b.w, b.h) / 3)));
      const s = canvas(Math.max(1, Math.round(W / k)), Math.max(1, Math.round(H / k))), sg = s.getContext('2d')!;
      sg.imageSmoothingQuality = 'high'; sg.drawImage(active.c, 0, 0, s.width, s.height);
      tg.imageSmoothingQuality = 'high'; tg.drawImage(s, 0, 0, W, H);
    } else { tg.filter = filters[kind] ?? 'none'; tg.drawImage(active.c, 0, 0); tg.filter = 'none'; }
    const lg = active.c.getContext('2d')!;
    if (selMask) {
      /* inside the selection the adjusted pixels replace the old ones (drawing over them would keep a halo) */
      tg.globalCompositeOperation = 'destination-in'; tg.drawImage(selMask, 0, 0);
      lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over';
      lg.drawImage(t, 0, 0);
    } else { lg.clearRect(0, 0, W, H); lg.drawImage(t, 0, 0); }
    paint();
  }

  /* ---------- More panel: layers, selection, masks, cutouts, adjustments ---------- */
  function renderSide(): void { layersPanel.innerHTML = sideHtml(layers, active); }
  side.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const hx = t.closest<HTMLElement>('[data-hex]')?.dataset.hex;
    if (hx) { color = hx; syncColors(); void api.copyText(hx); toast(`${hx} copied`); showContrast(); return; }
    const row = t.closest<HTMLElement>('[data-l]');
    if (row) {
      const l = layers.find(x => x.id === Number(row.dataset.l))!;
      if (t.closest('[data-la="eye"]')) { l.visible = !l.visible; hist.changes++; dirty = loose = true; } else active = l;
      renderSide(); paint(); return;
    }
    const adj = t.closest<HTMLElement>('[data-adj]')?.dataset.adj;
    if (adj) return void adjust(adj);
    const s = t.closest<HTMLElement>('[data-s]')?.dataset.s;
    if (!s) return;
    const i = layers.indexOf(active);
    /* changes to the list of layers, masks and cut-outs can all be undone: the step keeps the layers themselves, so a
       new or deleted layer costs no copy of every other one */
    const order = ['addlayer', 'dup', 'dellayer', 'up', 'down', 'cutout', 'maskfromsel', 'maskdrop', 'ai'].includes(s) ? hist.orderStep(layers, active) : null;
    switch (s) {
      case 'addlayer': active = addLayer(`Layer ${nextId}`); break;
      case 'dup': { const l = addLayer(`${active.name} copy`, active.c); l.marks = [...active.marks]; l.opacity = active.opacity; l.blend = active.blend; if (active.mask) { l.mask = canvas(W, H); l.mask.getContext('2d')!.drawImage(active.mask, 0, 0); } layers.splice(layers.indexOf(l), 1); layers.splice(i + 1, 0, l); active = l; break; }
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
        try {
          const png = await pngOf(selectedOutput(b));
          if (s === 'copysel') { await api.copy(png); toast('Copied'); } else { const p = await api.saveFile(png, `${src.name.replace(/\.\w+$/, '')} cut-out.png`); if (p) toast('Saved'); }
        } catch (err) { toast(errText(err), true); }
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
          const src = flat(), was = hist.changes;
          const mask = await subjectMask(src);
          /* it was cut out of a picture that is no longer this one */
          if (!isLive(cv) || hist.changes !== was) { if (isLive(cv)) toast('The picture changed meanwhile. Try again.', true); return; }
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
        const lg = active.c.getContext('2d')!, id = lg.getImageData(0, 0, W, H);
        const { removePlainBackground } = await import('../core/extras');
        const n = removePlainBackground(id, tolerance);
        if (n) { snap(); lg.putImageData(id, 0, 0); }
        toast(n ? 'Background cleared. Save as PNG to keep it clear.' : 'No plain background found at the corners.');
        break;
      }
      case 'palette': {
        const { palette } = await import('../core/extras');
        const cols = palette(flat().getContext('2d')!.getImageData(0, 0, W, H).data, 8);
        side.querySelector('.ed-pal')!.innerHTML = cols.map(c => `<button title="${c}: click to copy" data-hex="${c}" style="width:22px;height:22px;border-radius:5px;border:1px solid var(--line);background:${c};cursor:pointer"></button>`).join('');
        return;
      }
      case 'flatmarks': if (active.marks.length) { snap(); burnLayer(active); } break;
      case 'clearmarks': if (active.marks.length) { snap(); active.marks = []; } break;
    }
    if (order) { hist.weigh(order, layers); undoable(hist.push(order)); dirty = true; }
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
    if (t.dataset.s === 'opacity') { active.opacity = Number(t.value) / 100; hist.changes++; dirty = loose = true; paint(); }
    if (t.dataset.s === 'blend') { active.blend = t.value as GlobalCompositeOperation; hist.changes++; dirty = loose = true; paint(); }
  });
  side.addEventListener('keydown', e => {
    /* Enter or Space on a layer's name picks that layer */
    const t = e.target as HTMLElement, row = t.closest<HTMLElement>('[data-l]');
    if (!row || t.getAttribute('role') !== 'button' || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    active = layers.find(x => x.id === Number(row.dataset.l))!;
    renderSide(); paint();
    side.querySelector<HTMLElement>(`[data-l="${row.dataset.l}"] [role="button"]`)?.focus();
  });

  /* ---------- toolbar ---------- */
  /** `keepBrush`: only the cursor comes back (after Space panning); any tool picked ends painting an Adjust Brush. */
  function setTool(t: T, keepBrush = false): void {
    cropNext = false;
    tool = t;
    if (!keepBrush) ph.deselectBrush();
    if (t !== 'pen' && penPts.length) closePen();
    if (t !== 'persp' && persp.length) { persp = []; paint(); }
    main.querySelectorAll<HTMLElement>('[data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === t); b.setAttribute('aria-pressed', String(b.dataset.t === t)); });
    /* a tool from the list shows on the list's button, so it is seen which one is on */
    const more = main.querySelector<HTMLElement>('.ed-tools > [data-a="more"]')!, own = main.querySelector<HTMLElement>(`.ed-more-tools [data-t="${t}"]`);
    more.innerHTML = own?.querySelector('svg')?.outerHTML ?? I.more; more.classList.toggle('on', !!own);
    more.title = more.ariaLabel = own ? `More tools (now ${own.ariaLabel})` : 'More tools';
    main.querySelector<HTMLElement>('[data-tol]')!.hidden = !(t === 'fill' || t === 'magic');
    main.querySelector<HTMLElement>('[data-textstyle]')!.hidden = t !== 'text';
    if (!MARKS.has(t) && t !== 'move') picked = -1;
    showSize(); paint(false);
    cv.style.cursor = t === 'view' ? 'grab' : t === 'move' ? 'move' : t === 'text' ? 'text' : 'crosshair';
  }
  /** The size that counts now: of the marks, of the brush, or none. */
  function showSize(): void {
    const m = markPicked(), mark = m ? m.t !== 'redact' && m.t !== 'marker' : MARKS.has(tool) && tool !== 'redact' && tool !== 'marker';
    const k = Math.round((m?.k ?? markSize) * 100), el = main.querySelector<HTMLInputElement>('[data-a="msize"]')!;
    main.querySelector<HTMLElement>('[data-mark]')!.hidden = !mark;
    main.querySelector<HTMLElement>('[data-brush]')!.hidden = !['pencil', 'brush', 'eraser', 'clone', 'heal', 'maskpaint'].includes(tool) && !ph.brushOn();
    el.value = String(k); main.querySelector('[data-v="msize"]')!.textContent = `${k}%`;
  }
  function syncColors(): void {
    main.querySelector<HTMLInputElement>('[data-a="color"]')!.value = color;
    main.querySelector<HTMLInputElement>('[data-a="color2"]')!.value = color2;
    main.querySelectorAll<HTMLElement>('[data-col]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.col === color)));
  }
  main.querySelector('.ed-tools')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button'), t = b?.dataset.t as T | undefined;
    if (b?.dataset.col) {
      const c = main.querySelector<HTMLInputElement>('[data-a="color"]')!;
      c.value = b.dataset.col;
      c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true }));
      return syncColors();
    }
    const more = main.querySelector<HTMLElement>('.ed-more-tools')!, was = more.hidden;
    more.hidden = b?.dataset.a !== 'more' || !was;
    main.querySelector('.ed-tools [data-a="more"]')!.setAttribute('aria-expanded', String(!more.hidden));
    if (!more.hidden) { const r = b!.getBoundingClientRect(); more.style.left = `${r.right + 8}px`; more.style.top = `${Math.min(r.top, innerHeight - more.offsetHeight - 8)}px`; }
    if (t) { setTool(t); if (!(e as MouseEvent).detail && more.contains(b!)) main.querySelector<HTMLElement>('.ed-tools [data-a="more"]')!.focus(); }
  });
  /* a slider let go after a drag gives the keys back to the picture (the arrow keys still move it while it has focus) */
  main.addEventListener('pointerup', e => { const t = e.target as HTMLElement; if (t.matches?.('input[type=range]')) t.blur(); });
  main.addEventListener('change', e => { const t = e.target as HTMLElement; tuning = false; if (t.matches?.('input[type=color]')) t.blur(); });
  /* the looks are for photos: a screenshot has the room instead */
  const looksOn = (on: boolean) => { main.querySelector<HTMLElement>('.ed-looks')!.hidden = !on; main.querySelector('[data-a="looks"]')!.setAttribute('aria-pressed', String(on)); };
  main.querySelector('[data-a="looks"]')!.addEventListener('click', () => { const on = !!main.querySelector<HTMLElement>('.ed-looks')!.hidden; looksOn(on); try { localStorage.setItem('edit.looks', on ? '1' : ''); } catch { /* asked again next time */ } if (on) paint(); });
  try { looksOn(!!localStorage.getItem('edit.looks')); } catch { /* off */ }
  main.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.a === 'color') { color = t.value; chosen = true; changeMark(m => (m.t === 'redact' ? m : { ...m, color })); }
    if (t.dataset.a === 'color2') color2 = t.value;
    if (t.dataset.a === 'color' || t.dataset.a === 'color2') void showContrast();
    if (t.dataset.a === 'msize') { markSize = Number(t.value) / 100; changeMark(m => ({ ...m, k: markSize })); main.querySelector('[data-v="msize"]')!.textContent = `${t.value}%`; }
    if (t.dataset.a === 'size') setSize(Number(t.value));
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
      snapDoc(true); keepMarks(w, h, v === 'resize'); resizeAll(w, h, v === 'resize');
      return;
    }
    if (v) rotateFlip(v);
  });
  main.querySelector('.ed-top')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a;
    if (a === 'undo') restore(true);
    if (a === 'redo') restore(false);
    if (a === 'zoomfit') zoomFit();
    if (a === 'zoom100') zoomTo(1 / devicePixelRatio);
    if (a === 'crop') crop();
    if (a === 'back') back();
    if (a === 'auto') { showTab('adjust'); ph.auto(); }
    if (a === 'split') { const on = ph.toggleSplit(); main.querySelector('[data-a="split"]')!.setAttribute('aria-pressed', String(on)); }
    if (a === 'copy') { try { await api.copy(await outputPng()); toast('Copied'); } catch (err) { toast(errText(err), true); } }
    if (a === 'save') await save();
  });
  /** The picture with every edit at full size, as PNG bytes. */
  async function outputPng(): Promise<Uint8Array> {
    const out = output();
    if (out instanceof HTMLCanvasElement) return pngOf(out);
    return new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer());
  }
  /** The finished picture: layers, photo edits and frame, then Draw's shapes on top. */
  function output(withOverlay = true): HTMLCanvasElement | OffscreenCanvas {
    const late = lateMarks().length > 0;
    let out = ph.output(flat(false));
    if (late) {
      const c = new OffscreenCanvas(out.width, out.height), cg = c.getContext('2d')!, fb = ph.bounds();
      cg.drawImage(out, 0, 0); cg.translate(-fb.x, -fb.y); drawLate(cg); out = c;
    }
    if (!withOverlay || !overlay) return out;
    const c = new OffscreenCanvas(out.width, out.height), cg = c.getContext('2d')!;
    /* the finished picture starts at the frame's corner; the shapes sit where they were made */
    const fb = ph.bounds();
    cg.drawImage(out, 0, 0); cg.drawImage(overlay, overlayAt.x - fb.x, overlayAt.y - fb.y, overlayAt.w, overlayAt.h);
    return c;
  }
  function showTab(t: 'adjust' | 'layers' | 'info'): void {
    side.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    adjPanel.hidden = t !== 'adjust'; layersPanel.hidden = t !== 'layers'; infoPanel.hidden = t !== 'info';
    if (t === 'layers') { renderSide(); void showContrast(); ph.deselectBrush(); }
    if (t === 'info') { ph.deselectBrush(); void renderInfo(); }
  }
  side.querySelector('.ad-tabs')!.addEventListener('click', e => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab; if (t) showTab(t as 'adjust' | 'layers' | 'info'); });

  /* ---------- Info: what this picture is, read when the tab is opened ---------- */
  const infoPanel = main.querySelector<HTMLElement>('.in-panel')!;
  let exif: Promise<[string, string][]> | null = null, exifOf = '', infoKey = '';
  /* an open Info tab follows the picture: a crop, resize, undo or save shows at once */
  function infoCheck(): void {
    if (infoPanel.hidden) return;
    const key = `${W}x${H}|${src.collection}/${src.file}|${src.path ?? ''}|${src.item?.sha256 ?? ''}`;
    if (key !== infoKey) void renderInfo();
  }
  async function renderInfo(): Promise<void> {
    infoKey = `${W}x${H}|${src.collection}/${src.file}|${src.path ?? ''}|${src.item?.sha256 ?? ''}`;
    /* camera details belong to one file: read again when this is now another one */
    const of = `${src.collection}/${src.file}|${src.path ?? ''}|${src.item?.sha256 ?? ''}`;
    if (of !== exifOf) { exif = null; exifOf = of; }
    const it = src.item;
    const row = (ic: string, label: string, value: string, extra = '') => `<div class="in-row">${ic}<span class="in-l">${label}</span><span class="in-v">${value}</span>${extra}</div>`;
    const orig = it && (it.w !== W || it.h !== H) ? ` <span class="sub">(file ${it.w} × ${it.h})</span>` : '';
    let html = row(icons.box, 'Size', `${W} × ${H}${orig}`);
    if (it?.num) html += row(icons.num, 'Capture', `ss${it.num}`);
    if (it?.created) html += row(icons.timer, it.shot?.taken ? 'Taken' : it.edited ? 'Saved' : 'Added', esc(new Date(it.shot?.taken || it.created).toLocaleString()));
    html += row(icons.folder, 'From', esc(src.path ?? (src.collection || 'Not saved yet')));
    if (it?.caption) html += row(icons.text, 'Note', esc(it.caption));
    if (src.evidence) html += row(icons.lock, 'Evidence', it?.edited ? '<span class="in-of">Edited copy: saving updates it</span>' : 'Saving keeps the original');
    if (it?.sha256) html += row(icons.check, 'SHA-256', `<code class="in-sha" title="${esc(it.sha256)}">${esc(it.sha256.slice(0, 16))}…</code>`, `<button class="btn ghost" data-a="copysha" title="Copy the SHA-256" aria-label="Copy the SHA-256">${icons.copy}</button>`);
    html += `<div class="in-exif sub">${icons.ocr} Reading…</div><div class="in-hist"></div>`;
    infoPanel.innerHTML = html;
    /* camera and place details: read from the file once, only when asked */
    exif ??= (async () => {
      if (!src.path && !(src.collection && src.file)) return [];
      const bytes = src.path ? await api.readStartFile(src.path) : await api.read(src.collection, src.file);
      const { readExif } = await import('../core/qr');
      return readExif(bytes);
    })().catch(() => []);
    const ex = await exif;
    const el = infoPanel.querySelector<HTMLElement>('.in-exif');
    if (el) el.innerHTML = ex.length ? `${ex.map(([k, v]) => `<div class="in-row"><span class="in-l">${esc(k)}</span><span class="in-v">${esc(v)}</span></div>`).join('')}<p class="sub">Saved copies and exports leave these out.</p>` : `<p class="sub">No camera or place details.</p>`;
    if (src.evidence && it) {
      const hist = await api.history(src.collection).catch(() => []).then(async all => { const { copyOf } = await import('../core/extras'), of = copyOf(it, all), at = infoPanel.querySelector('.in-of'); if (of && at) at.textContent = `Edited copy of ${of.file}: saving updates it`; return all.filter(h => h.file === it.file).slice(-8); });
      const hl = infoPanel.querySelector<HTMLElement>('.in-hist');
      if (hl && hist.length) hl.innerHTML = `<b>History</b>${hist.map(h => row(icons.check, esc(h.action), esc(new Date(h.at).toLocaleString()))).join('')}`;
    }
  }
  infoPanel.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('[data-a="copysha"]') || !src.item?.sha256) return;
    void api.copyText(src.item.sha256).then(() => toast('SHA-256 copied'), () => toast('Could not copy', true));
  });
  /* a second Save while one runs waits for it (Story's save needs to know how it went) */
  let saving: Promise<void> | null = null;
  /* counts saves that finished: a recovery copy being made while one did is not written (the save cleared it) */
  let savedSeq = 0;
  /* what the running save writes, and the one asked for since: something drawn meanwhile is saved after it */
  let writes = 0, next: Promise<void> | null = null;
  function save(): Promise<void> {
    if (saving && (next || hist.changes !== writes)) return next ??= saving.then(() => { next = null; return save(); });
    if (!saving) { writes = hist.changes; saving = saveNow().finally(() => { saving = null; savedSeq++; }); }
    return saving;
  }
  /* asked already for this picture: later saves go where that one went */
  let mine = false;
  /* the picture as it was before the first save here: into the Recycle bin, once */
  let put = false;
  /** Under the name, or the next free one ("ss1 edited 2"). */
  async function saveCopy(collection: string, name: string, png: Uint8Array): Promise<Item> {
    const has = new Set((await api.items(collection)).items.map(i => i.label.toLowerCase()));
    let label = name;
    for (let k = 2; has.has(label.toLowerCase()); k++) label = `${name} ${k}`;
    return api.saveNamed(collection, label, png);
  }
  async function saveNow(): Promise<void> {
    /* nothing changed since it was opened or saved: nothing is written (in Evidence that would be a copy, and a history line) */
    if (!dirty && (src.collection || src.path)) { toast('No changes'); return; }
    const at = hist.changes, state = hist.cur;
    try {
      const png = await outputPng();
      if (src.collection) {
        let copy = false;
        /* a black-out is there to be rid of something: no copy of what is under it, unless asked for */
        const over = !src.evidence && !!src.item && !src.item.made && !put;
        let keep = over && !hid && !overlay;
        /* the first save over a screenshot asks once: there is no way back to it */
        if (!src.evidence && src.item && !src.item.kept && !src.item.made && !mine && !settings.replace_ok) {
          const r = await dialog(`Save over ${src.name}?`, `<p style="margin:0 0 10px">The screenshot becomes this edited picture. A copy leaves it as it is.</p><label class="row"><input type="checkbox" data-keep ${keep ? 'checked' : ''} ${hid ? 'disabled' : ''}> Keep the screenshot in the Recycle bin for 30 days</label>${hid ? '<p class="sub" style="margin:0 0 8px">Off, because you blacked something out.</p>' : ''}<label class="row"><input type="checkbox" data-ok> Don't ask again</label>`, [['', 'Cancel'], ['over', 'Save over'], ['copy', 'Save a copy', 'primary']]);
          if (!r?.value) return;
          if (r.value === 'over' && r.root.querySelector<HTMLInputElement>('[data-ok]')!.checked) await saveSettings({ replace_ok: true });
          /* never a copy of what a black-out hides, even if the box was ticked some other way */
          copy = r.value === 'copy'; keep = !hid && r.root.querySelector<HTMLInputElement>('[data-keep]')!.checked;
          mine = true;
        }
        const it = copy ? await saveCopy(src.collection, `${src.name} edited`, png) 
          : await api.replace(src.collection, src.file, png, src.evidence ? '' : src.sha, keep).catch(async e => {
            if (errText(e) !== 'changed outside') throw e;
            const r = await dialog(`${src.name} was changed by another program`, '<p style="margin:0">Saving over it would lose that change.</p>', [['', 'Cancel'], ['over', 'Save over'], ['copy', 'Save a copy', 'primary']]);
            return r?.value === 'copy' ? saveCopy(src.collection, `${src.name} edited`, png) : r?.value === 'over' ? api.replace(src.collection, src.file, png, '', keep) : null;
          });
        if (!it) return;
        await keepEdits(src.collection, it.sha256);
        if (src.evidence) toast(`Saved as ${it.label}. The original is unchanged.`);
        else toast(`${it.label} saved${!copy && keep ? '. The one before is in the Recycle bin' : ''}`);
        put = true;
        /* later saves go to what this one wrote: the edited copy in Evidence, x.png for a picture that was not a PNG */
        src.file = it.file; src.item = it; src.sha = it.sha256; src.name = it.label; infoCheck();
        const shown = main.querySelector<HTMLElement>('.ed-name');
        if (shown) shown.textContent = shown.title = it.label;
      } else if (src.path) {
        /* a picture opened with SceneBrick is saved back next to it; after a crash that permission is gone, so Save as */
        const p = await api.writeStartFile(src.path, png).catch(() => null);
        if (p) {
          toast(p === src.path ? 'Saved' : `Saved as ${p.split(/[\\/]/).pop()}`);
          /* a BMP, GIF or WebP is saved as x.png beside it: later saves update that one, not x (2).png */
          src.path = p;
        } else {
          const q = await api.saveFile(png, `${src.name.replace(/\.\w+$/, '')}.png`);
          if (!q) return;
          toast('Saved');
        }
      } else {
        const p = await api.saveFile(png, `${src.name.replace(/\.\w+$/, '') || 'picture'}.png`);
        if (!p) return;
        toast('Saved');
      }
      saved(at, state);
    } catch (e) { toast(errText(e), true); }
  }
  /** The picture was written as it was when hist.changes was `at`: a change made while saving still counts as unsaved. */
  function saved(at: number, state: number): void {
    dirty = hist.changes !== at;
    if (dirty) return;
    savedState = state; loose = false;
    void api.recoveryClear('edit'); savedBoth();
  }
  /** Keeps the picture before the photo edits, and the edit list, beside the saved picture, so opening it again brings
   *  the edits back. Nothing is kept when there is nothing to change again.
   *  Never with Draw's shapes: the picture kept is the one under them, so whatever a shape covers (a box over a
   *  password) would be kept uncovered on disk. With shapes, opening it again opens the saved picture as it is. */
  async function keepEdits(collection: string, sha: string): Promise<void> {
    const top = layers.findLast(l => l.visible), free = top && !top.mask && top.opacity === 1 && top.blend === 'source-over' ? movable(top.marks, weight(W, H)) : [];
    if (!sha || !(ph.state().list.length || free.length) || overlay) return;
    try {
      /* the marks that stay movable are kept beside the picture, not in it */
      const all = top?.marks ?? [];
      if (free.length) top!.marks = all.filter(m => !free.includes(m));
      let under: HTMLCanvasElement;
      try { under = flat(); } finally { if (free.length) top!.marks = all; }
      await api.editsBase(collection, sha, await pngOf(under));
      await api.editsWrite(collection, sha, JSON.stringify({ v: 1, photo: await ph.save(), marks: free }));
    } catch { /* the picture is saved; only re-editing it later is lost */ }
  }
  function setSize(n: number): void {
    size = Math.max(1, Math.min(200, n));
    main.querySelector<HTMLInputElement>('[data-a="size"]')!.value = String(size);
    main.querySelector('[data-v="size"]')!.textContent = String(size);
  }
  const onKey = (e: KeyboardEvent) => {
    if (!isShown(cv)) { if (!isLive(cv)) { removeEventListener('keydown', onKey); removeEventListener('keyup', onUp); } return; }
    const k = e.key.toLowerCase(), el = e.target as HTMLElement;
    /* on a slider, a colour or a list, undo, redo and save still work: they type nothing there */
    const through = e.ctrlKey && ['z', 'y', 's'].includes(k) && !!el.matches?.('input[type=range],input[type=color],input[type=checkbox],select');
    if ((el.closest?.('input,textarea,select,.dlg') && !through) || document.querySelector('.dlg-back')) return;
    /* in the middle of a stroke: undo, save or another tool would leave half of it out of the picture */
    if (down || scratch || movePx || moveMark || live || phDown) { e.preventDefault(); return; }
    if (e.ctrlKey && k === 'z' && e.shiftKey) { e.preventDefault(); restore(false); return; }
    if (e.ctrlKey && k === 'z') { e.preventDefault(); restore(true); return; }
    if (e.ctrlKey && k === 'y') { e.preventDefault(); restore(false); return; }
    if (e.ctrlKey && k === 's') { e.preventDefault(); void save(); return; }
    if (e.ctrlKey && k === 'a') { e.preventDefault(); const p = new Path2D(); p.rect(0, 0, W, H); setSelection(p); return; }
    if (e.ctrlKey && k === 'd') { e.preventDefault(); setSelection(null); return; }
    if (e.ctrlKey && k === 'c') { e.preventDefault(); const b = selBounds(); const png = b ? pngOf(selectedOutput(b)) : outputPng(); void png.then(api.copy).then(() => toast('Copied'), err => toast(errText(err), true)); return; }
    if ((k === 'delete' || k === 'backspace') && selMask) { snap(); const lg = active.c.getContext('2d')!; lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over'; paint(); return; }
    if ((k === 'delete' || k === 'backspace') && markPicked()) { e.preventDefault(); snap();
      const went = markPicked();
      active.marks = active.marks.filter((_, i) => i !== picked);
      /* the steps after it move up, so no number is missing */
      if (went?.t === 'num') for (const l of layers) l.marks = l.marks.map(m => (m.t === 'num' && (m.n ?? 1) > (went.n ?? 1) ? { ...m, n: (m.n ?? 1) - 1 } : m));
       pickMark(-1); paint(); return; }
    /* Tab on the picture goes through its marks, and past the last one out of the picture */
    if (k === 'tab' && el === cv && active.marks.length) {
      const n = active.marks.length, to = markPicked() ? picked + (e.shiftKey ? -1 : 1) : e.shiftKey ? n - 1 : 0;
      if (to < 0 || to >= n) { pickMark(-1); return; }
      e.preventDefault(); pickMark(to); announce(`${MARK_NAMES[active.marks[to].t] ?? 'Mark'}${active.marks[to].text ? ` ${active.marks[to].text}` : ''}, ${to + 1} of ${n}. Arrows move it, Ctrl+arrows size it, Delete removes it`); return;
    }
    if (k === 'enter' && tool === 'pen') { closePen(); return; }
    /* Enter after drawing a mark: it is done, not another one */
    if (k === 'enter' && el === cv && markPicked()) { e.preventDefault(); pickMark(-1); return; }
    /* by keyboard: Enter puts a mark in the middle; the arrow keys then move it, with Ctrl they size it */
    if (k === 'enter' && el === cv && MARKS.has(tool)) { e.preventDefault(); placeMark(); if (tool !== 'text') { if (!keyTold) toast('Arrows move it, Ctrl+arrows size it, Enter ends it'); else announce('Added'); keyTold = true; } return; }
    if (k.startsWith('arrow') && markPicked() && !e.altKey) {
      e.preventDefault();
      const n = e.shiftKey ? 10 : 1, dx = k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0, dy = k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0;
      if (!e.repeat) tuning = false;
      changeMark(m => { if (!e.ctrlKey) return shifted(m, dx, dy); const lw = weight(W, H), h = markHandles(m, lw), i = Math.min(2, h.length - 1); return i < 0 ? m : pullMark(m, i, h[i][0] + dx, h[i][1] + dy, lw); });
      return;
    }
    if (k === 'escape') { closeMore(); pickMark(-1); penPts = []; persp = []; setSelection(null); return; }
    /* Space pans while held; on a focused button it still presses the button */
    if (k === ' ') { if ((e.target as HTMLElement).closest('button')) return; e.preventDefault(); spacePan = true; cv.style.cursor = 'grab'; return; }
    if (k === '\\') { e.preventDefault(); ph.hold(true); return; }
    if (e.ctrlKey && (k === '=' || k === '+' || k === '-' || k === '0')) {
      e.preventDefault();
      if (k === '0') return zoomFit();
      zoomTo(zoom * (k === '-' ? 1 / 1.25 : 1.25));
      return;
    }
    const map: Record<string, T> = { s: 'select', m: 'select', l: 'lasso', w: 'magic', v: 'move', p: 'brush', e: 'eraser', g: 'fill', a: 'arrow', b: 'box', r: 'box', o: 'ellipse', h: 'marker', n: 'num', t: 'text', x: 'redact', i: 'pick' };
    if (!e.ctrlKey && map[k]) setTool(map[k]);
    if (k === '[') setSize(size - 2);
    if (k === ']') setSize(size + 2);
    /* the move tool's arrow keys nudge the selection (or the layer) by a pixel, Shift by ten */
    if (tool === 'move' && k.startsWith('arrow') && (selMask || active !== layers[0])) { e.preventDefault(); nudge(k, e.shiftKey ? 10 : 1); return; }
    /* nothing picked: the arrows go over the picture, as the scroll bars would. The picture itself never slides in its frame */
    if (k.startsWith('arrow') && (el === cv || tool === 'move') && !(tool === 'view' && src.path)) {
      e.preventDefault();
      const n = e.shiftKey ? 200 : 50;
      byHand = true; panX += k === 'arrowleft' ? n : k === 'arrowright' ? -n : 0; panY += k === 'arrowup' ? n : k === 'arrowdown' ? -n : 0;
      paint(false); return;
    }
    /* looking at pictures from a folder: left and right go to the one before and after (unsaved changes ask first) */
    if (tool === 'view' && src.path && (k === 'arrowleft' || k === 'arrowright')) { e.preventDefault(); void step(k === 'arrowright' ? 1 : -1); }
  };
  let keyTold = false;
  const MARK_NAMES: Partial<Record<Mark['t'], string>> = { arrow: 'Arrow', box: 'Box', ellipse: 'Circle', num: 'Number', text: 'Text', marker: 'Highlight', redact: 'Black-out', spot: 'Spotlight', pen: 'Line' };
  /** Closes the list of more tools; the keyboard goes back to its button when it was in the list. */
  function closeMore(): void {
    const more = main.querySelector<HTMLElement>('.ed-more-tools')!, b = main.querySelector<HTMLElement>('.ed-tools [data-a="more"]')!;
    if (more.hidden) return;
    const had = more.contains(document.activeElement) || document.activeElement === document.body;
    more.hidden = true; b.setAttribute('aria-expanded', 'false');
    if (had) b.focus();
  }
  /** A mark in the middle of what is shown, for the keyboard. */
  function placeMark(): void {
    const cx = Math.max(0, Math.min(W, (stage.clientWidth / 2 - panX) / zoom)), cy = Math.max(0, Math.min(H, (stage.clientHeight / 2 - panY) / zoom)), w = W / 10, h = H / 14;
    if (tool === 'text') return textAt({ x: cx, y: cy });
    if (tool === 'num') return addMark({ t: 'num', color, x: cx, y: cy, x2: cx, y2: cy, n: nextNum(), k: markSize });
    const m: Mark = { t: tool === 'line' ? 'pen' : tool as Mark['t'], color: tool === 'redact' ? '#1d1f29' : tool === 'marker' ? inkOf() : color, x: cx - w, y: cy - h, x2: cx + w, y2: cy + h, k: markSize };
    addMark(tool === 'line' ? { ...m, pts: [[m.x, m.y], [m.x2, m.y2]] } : m);
  }
  let folder: string[] | null = null;
  async function step(d: 1 | -1): Promise<void> {
    if (!src.path) return;
    folder ??= await api.startSiblings(src.path).catch(() => [src.path!]);
    const i = folder.indexOf(src.path);
    const next = folder[(i + d + folder.length) % folder.length];
    if (next && next !== src.path) go('edit', `file:${next}`);
  }
  const onUp = (e: KeyboardEvent) => { if (e.key === ' ' && spacePan) { spacePan = false; setTool(tool, true); } if (e.key === '\\') ph.hold(false); };
  function nudge(k: string, n: number): void {
    const dx = k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0, dy = k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0;
    snap();
    const lg = active.c.getContext('2d')!;
    let piece: HTMLCanvasElement;
    if (selMask) {
      piece = canvas(W, H);
      const pg = piece.getContext('2d')!;
      pg.drawImage(active.c, 0, 0); pg.globalCompositeOperation = 'destination-in'; pg.drawImage(selMask, 0, 0);
      lg.globalCompositeOperation = 'destination-out'; lg.drawImage(selMask, 0, 0); lg.globalCompositeOperation = 'source-over';
      const m = canvas(W, H); m.getContext('2d')!.drawImage(selMask, dx, dy); setSelectionMask(m);
    } else { piece = canvas(W, H); piece.getContext('2d')!.drawImage(active.c, 0, 0); lg.clearRect(0, 0, W, H); active.marks = active.marks.map(m => shifted(m, dx, dy)); }
    lg.drawImage(piece, dx, dy);
    paint();
  }
  /* window listeners end with the page (see onClose below), so a closed picture's layers and undo can be freed */
  const life = new AbortController();
  addEventListener('keydown', onKey, { signal: life.signal });
  addEventListener('keyup', onUp, { signal: life.signal });
  /* stops watching once the editor is closed, so its layers can be freed */
  const ro = new ResizeObserver(() => { if (!isLive(cv)) return ro.disconnect(); if (!isShown(cv)) return; fit(); if (byHand) paint(false); else zoomFit(); });
  ro.observe(stage);
  /* unsaved work is kept once nothing changed for two seconds, and every 20 while drawing goes on: a crash or a power
     cut loses at most that */
  let kept = -1, seenAt = -1, since = 0;
  const keepNow = async () => {
    await syncDraw().catch(() => undefined);
    /* while saving, the save writes the picture (and clears the recovery copy): nothing is kept meanwhile */
    if (saving || !dirty || kept === hist.changes) return;
    const at = hist.changes, seq = savedSeq;
    kept = at;
    try {
      /* Draw's covers go into the kept picture: nothing they cover is written uncovered, even for a moment */
      const f = flat();
      if (overlay) f.getContext('2d')!.drawImage(overlay, overlayAt.x, overlayAt.y, overlayAt.w, overlayAt.h);
      const b = await new Promise<Blob>((res, rej) => f.toBlob(x => (x ? res(x) : rej(new Error('too big'))), 'image/png'));
      const url = await new Promise<string>(res => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.readAsDataURL(b); });
      const photo = await ph.save();
      /* a save started or ended while this was made, or newer work is being kept: this copy is stale, so it is not written */
      if (saving || seq !== savedSeq || !dirty || kept !== at) { if (kept === at) kept = -1; return; }
      await api.recoveryWrite('edit', JSON.stringify({ src: { ...src, item: undefined, recovered: undefined }, png: url, photo, at: Date.now() }));
    } catch { kept = -1; }
  };
  const keep = setInterval(() => {
    if (!isLive(cv)) return clearInterval(keep);
    const calm = seenAt === hist.changes; seenAt = hist.changes;
    if (kept === hist.changes) { since = 0; return; }
    if (calm || ++since >= 10) { since = 0; void keepNow(); }
  }, 2000);
  /* the window hidden or closing: keep the work at once */
  const onHide = () => { if (!isLive(cv)) return removeEventListener('visibilitychange', onHide); if (document.hidden) void keepNow(); };
  addEventListener('visibilitychange', onHide, { signal: life.signal });
  /* this picture can switch to Draw and back; leaving asks if either side has unsaved work */
  startEdit(main.parentElement ?? main, main, {
    base: async () => {
      const out = output(false), now = ph.bounds(), at = overlayAt;
      const blob = out instanceof HTMLCanvasElement ? await new Promise<Blob>((res, rej) => out.toBlob(b => (b ? res(b) : rej(new Error('The picture is too big.'))), 'image/png')) : await out.convertToBlob({ type: 'image/png' });
      const src = await new Promise<string>(res => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.readAsDataURL(blob); });
      return { src, w: out.width, h: out.height, dx: at.x - now.x, dy: at.y - now.y };
    },
    setShapes: json => { shapes = json; },
    shapes: () => shapes,
    setOverlay: (c, changed) => { overlay = c; overlayAt = ph.bounds(); if (changed) { hist.changes++; dirty = loose = true; } paint(false); },
    dirty: () => dirty,
    save: () => save(),
    full: async () => createImageBitmap(output()),
    saveForStory: async () => {
      /* a picture from outside the collections goes into the active one, so the story has something to point at */
      if (!src.collection) {
        const info = await api.info();
        const at = hist.changes, state = hist.cur;
        const it = await api.saveNamed(info.active, `${src.name.replace(/\.\w+$/, '') || 'Picture'} ${new Date().toTimeString().slice(0, 8).replace(/:/g, '-')}`, await outputPng());
        /* from now on this picture is that one: later saves update it instead of adding another */
        const meta = await api.items(info.active).catch(() => null);
        src = { collection: info.active, file: it.file, item: it, evidence: !!meta?.evidence || !!it.protected, name: it.label };
        infoCheck();
        saved(at, state);
        return { collection: info.active, file: it.file };
      }
      if (dirty || !src.file) { await save(); if (dirty) throw new Error('The picture could not be saved.'); }
      return { collection: src.collection, file: src.file };
    },
    /* the whole session was left: Draw's and Story's kept work goes too (work put aside after a crash has its own name) */
    left: () => { void api.recoveryClear('edit'); void api.recoveryClear('draw'); void api.recoveryClear('story'); },
  }, {
    draw: async (host, base, kept) => {
      const { draw } = await import('../draw/draw');
      await draw(host, '', { base, name: src.name, back, shapes: kept });
    },
    story: async (host, pic) => {
      const { story } = await import('../story/story');
      await story(host, '', { pic, name: src.name, back });
    },
  }, shapes);
  onClose(() => { life.abort(); ro.disconnect(); clearInterval(keep); });
  wireModeSwitch(main.querySelector<HTMLElement>('.ed-top')!);
  function back(): void { void go(src.collection ? 'collect' : 'home', src.collection); }
  setTool(tool);
  fit(); zoomFit();
  renderSide();
  void ph.load(keptPhoto).then(async () => {
    if (keptOverlay?.startsWith('data:image/png;base64,')) {
      const img = new Image(); img.src = keptOverlay;
      await img.decode().catch(() => undefined);
      const c = canvas(img.naturalWidth || 1, img.naturalHeight || 1); c.getContext('2d')!.drawImage(img, 0, 0);
      overlay = c; overlayAt = ph.bounds();
    }
    ph.renderPanel(); ph.renderStrip(true); paint(); zoomFit();
    const edits = ph.state().list.length > 0;
    if ((edits || keptMarks.length) && !src.recovered) toast(edits ? 'Your edits are back: change any of them' : 'Your marks can still be moved and changed');
  });
}
