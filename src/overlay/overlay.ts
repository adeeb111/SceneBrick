// The capture overlay: the frozen screen of one monitor. Drag a region (or click a window); the drawing tools sit down
// its right side, the actions along its bottom. Keyboard: Ctrl+C (or a double-click) copies, Enter saves to the
// collection, Ctrl+S saves as a file, Esc cancels, Ctrl+Z undoes a mark, L takes the last region again, C copies the
// colour under the mouse. Shift+drag adds another area; they come out as one picture.
import { accentColor, announce } from '../ui/dom';
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText, type FrameInfo } from '../api';
import { icons } from '../ui/icons';
import { COLORS, COLOR_NAMES, lineHigh, movable, MARKER, textDrop, shifted, markBox, cut, drawMarks, fitText, pngNow, pngOf, readyPng, weight, type Mark, type Tool } from '../core/marks';
import { hiddenIn, join, type Area } from '../core/areas';

type Rect = { x: number; y: number; w: number; h: number };
type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

interface Host { addEventListener?(type: 'sharedbufferreceived', f: (e: { getBuffer(): ArrayBuffer; additionalData: FrameInfo }) => void): void; releaseBuffer(b: ArrayBuffer): void }

/** A loaded overlay, hidden, waits for the next capture of its monitor (it is reloaded after each one). */
export async function armed(m: number): Promise<void> {
  let started = false;
  const go = () => {
    if (started) return;
    started = true;
    void overlay(m);
  };
  /* the quick way: the picture comes in memory shared with the app, ready to draw, with what there is to know about it */
  const host = (window as unknown as { chrome?: { webview?: Host } }).chrome?.webview;
  host?.addEventListener?.('sharedbufferreceived', e => {
    const buf = e.getBuffer(), done = () => host.releaseBuffer(buf);
    if (started) { done(); return; }
    started = true;
    document.body.className = 'overlay';
    void begin(m, e.additionalData, new Uint8ClampedArray(buf), done);
  });
  await listen<number>('capture-go', e => { if (e.payload === m) go(); });
  if (await api.captureArmed(m)) go();
}

async function overlay(m: number): Promise<void> {
  document.body.className = 'overlay';
  /* both at once: the key was pressed a moment ago and every millisecond shows */
  const got = await Promise.all([api.captureInfo(m), api.captureFrame(m)]).catch(() => null);
  /* over before this page had it (Esc on the freeze screen): it loads again and waits for the next one */
  if (!got) { location.reload(); return; }
  const [info, raw] = got;
  await begin(m, info, new Uint8ClampedArray(raw.buffer, raw.byteOffset + 8, info.w * info.h * 4), () => undefined);
}

async function begin(m: number, info: FrameInfo, px: Uint8ClampedArray<ArrayBuffer>, done: () => void): Promise<void> {
  try { await start(m, info, px, done); } catch (e) { toast(errText(e), true); void api.captureCancel(info.gen); }
}

async function start(m: number, info: FrameInfo, px: Uint8ClampedArray<ArrayBuffer>, done: () => void): Promise<void> {
  const pw = info.w, ph = info.h;
  /* both canvases live in plain memory: on the graphics chip every capture left some 8 MB behind that never came back */
  const pic = new OffscreenCanvas(pw, ph);
  const pg = pic.getContext('2d', { willReadFrequently: true })!;
  pg.putImageData(new ImageData(px, pw, ph), 0, 0);
  done();
  const shot = pic;

  const cv = document.createElement('canvas');
  cv.className = 'ov-canvas';
  document.body.append(cv);
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  addEventListener('pagehide', () => { pic.width = pic.height = cv.width = cv.height = 0; });
  /* read every time: the window is moved onto its monitor after loading, and that monitor's scale can differ */
  let dpr = devicePixelRatio || 1;
  let k = 1, s0 = 1;
  const fit = () => {
    dpr = devicePixelRatio || 1;
    cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
    /* the page's size is in whole points, so at some scales it comes out a pixel off: the whole screen would be resized
       on every repaint */
    if (Math.abs(cv.width - pw) <= 2 && Math.abs(cv.height - ph) <= 2) { cv.width = pw; cv.height = ph; }
    k = innerWidth / pw; s0 = cv.width / innerWidth;
  };
  fit();

  let stage: 'pick' | 'edit' = 'pick';
  let sel: Rect | null = null;
  let hoverWin: Rect | null = null;
  /* the magnifier starts where the mouse is (or stays hidden until it moves) */
  let mouse = info.cursor ? { x: info.cursor[0], y: info.cursor[1] } : { x: -1, y: -1 };
  let drag: { from: { x: number; y: number }; h?: Handle; start?: Rect; mark?: Mark; moved: boolean; outside?: boolean; carry?: Mark; was?: Mark } | null = null;
  /* the region and marks a new drag replaced, so Ctrl+Z can bring them back */
  let replaced: { sel: Rect; marks: Mark[] } | null = null;
  let rest: ReturnType<typeof setTimeout> | undefined;
  /* set while a text box is open: commits what was typed */
  let openText: (() => void) | null = null;
  const commitText = () => openText?.();
  const marks: Mark[] = [];
  /* the areas picked before this one, each with its own marks */
  const parts: Area[] = [];
  /* the black-outs Find private info made, and where: undo takes them back one by one */
  const priv: { to: Mark[]; m: Mark }[] = [];
  let tool: Tool | 'ruler' | null = null;
  let color = COLORS[0];
  /* small, medium or large marks: kept for next time. Text and numbers are smaller than in Edit, so they don't cover a dialog */
  const SIZES: [string, number][] = [['S', 0.7], ['M', 1], ['L', 1.5]];
  let big = 1;
  const kOf = (t: Tool) => big * (t === 'text' || t === 'num' ? 0.7 : 1);
  let ruler: { x: number; y: number; x2: number; y2: number } | null = null;

  /* within a pixel of the screen's edge counts as the edge, so a drag to the edge takes the last row and column */
  const snap = (v: number, max: number) => { const c = Math.max(0, Math.min(max, v)); return c >= max - Math.max(1, 1 / k) ? max : c; };
  const toPic = (e: MouseEvent) => ({ x: snap(e.clientX / k, pw), y: snap(e.clientY / k, ph) });
  const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect =>
    ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  /* whole picture pixels, so the saved picture is the screen's own pixels, never resampled */
  const clip = (r: Rect): Rect => {
    const x = Math.min(pw - 1, Math.max(0, Math.round(r.x))), y = Math.min(ph - 1, Math.max(0, Math.round(r.y)));
    return { x, y, w: Math.max(1, Math.min(pw, Math.round(r.x + r.w)) - x), h: Math.max(1, Math.min(ph, Math.round(r.y + r.h)) - y) };
  };
  /** Drawings go along when the selection is moved; a black-out stays on what it hides (Adeeb). */
  const shiftMarks = (dx: number, dy: number) => {
    if (!dx && !dy) return;
    for (const mk of marks) {
      if (mk.t === 'redact') continue;
      mk.x += dx; mk.x2 += dx; mk.y += dy; mk.y2 += dy;
      if (mk.pts) mk.pts = mk.pts.map(([a, b]) => [a + dx, b + dy] as [number, number]);
    }
  };
  const inSel = (p: { x: number; y: number }) => !!sel && p.x >= sel.x && p.y >= sel.y && p.x <= sel.x + sel.w && p.y <= sel.y + sel.h;
  const winAt = (p: { x: number; y: number }): Rect | null => {
    const w = info.windows.find(r => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h);
    return w ? clip(w) : null;
  };

  const sizeEl = document.createElement('div'); sizeEl.className = 'ov-size'; sizeEl.hidden = true;
  const loupe = document.createElement('div'); loupe.className = 'ov-loupe';
  const lc = document.createElement('canvas'); lc.width = 11; lc.height = 11;
  const ltext = document.createElement('div');
  loupe.append(lc, ltext);
  const hint = document.createElement('div'); hint.className = 'ov-hint';
  const tools = document.createElement('div'); tools.className = 'ov-tools'; tools.hidden = true;
  const side = document.createElement('div'); side.className = 'ov-tools ov-side'; side.hidden = true;
  side.setAttribute('role', 'toolbar'); side.setAttribute('aria-label', 'Mark up');
  tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', 'Actions');
  /* a mouse click does not leave the focus on a toolbar button, so Enter still takes the picture; Tab still reaches them */
  for (const bar of [tools, side]) bar.addEventListener('pointerdown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
  document.body.append(sizeEl, loupe, hint, tools, side);
  /* the last tool and colour come back next time, so a run of shots needs no clicks to mark up */
  const store = (k: string, v?: string): string | null => { try { if (v !== undefined) localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };
  /* only the colour carries over: a tool left on would make the next double-click draw instead of copy */
  const remember = () => { store('ov.color', color); };
  const savedColor = store('ov.color');
  big = SIZES[Number(store('ov.size') ?? 1)]?.[1] ?? 1;
  if (savedColor && COLORS.includes(savedColor)) color = savedColor;
  /* the hint is for the first few captures only; after that the screen stays clear */
  const seen = Number(store('ov.hints') ?? 0);
  if (m === 0) store('ov.hints', String(seen + 1));
  const setHint = () => {
    hint.hidden = seen >= 3 && !info.steps && info.mode !== 'window';
    hint.textContent = info.mode === 'window' ? 'Click a window · Esc cancels'
      : parts.length ? 'Drag the next area · Esc: enough'
      : seen >= 3 ? 'Steps are on' : `Drag a region or click a window · Tab: next window · Enter: ${hoverWin ? 'this window' : 'whole screen'}${info.last ? ' · L: last region' : ''} · Esc cancels`;
  };
  setHint();

  const hex = (x: number, y: number) => {
    const d = pg.getImageData(Math.min(pw - 1, Math.floor(x)), Math.min(ph - 1, Math.floor(y)), 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  };

  /* at most one repaint per screen refresh, however fast the mouse sends moves; when only the magnifier follows the
     mouse, the screen itself is not drawn again */
  let queued = false, loupeOnly = true;
  function draw(onlyLoupe = false): void {
    if (!onlyLoupe) loupeOnly = false;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (loupeOnly) drawLoupe(); else paint(); loupeOnly = true; });
  }
  const accent = accentColor();

  function paint(): void {
    if ((devicePixelRatio || 1) !== dpr) fit();
    g.setTransform(s0, 0, 0, s0, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(shot, 0, 0, pw * k, ph * k);
    /* the areas picked before, lit and numbered; under the one being picked now, so its edge stays clear */
    const every = areas();
    const lit = () => parts.forEach((p, i) => {
      const { x, y, w, h } = p.r;
      g.save();
      g.beginPath(); g.rect(x * k, y * k, w * k, h * k); g.clip();
      g.drawImage(shot, 0, 0, pw * k, ph * k);
      g.scale(k, k); drawMarks(g, hiddenIn(every, p), weight(w, h), shot, p.r);
      g.restore();
      g.strokeStyle = accent; g.lineWidth = 1.5; g.strokeRect(x * k + 0.5, y * k + 0.5, w * k - 1, h * k - 1);
      g.fillStyle = accent; g.fillRect(x * k, y * k, 20, 20);
      g.fillStyle = '#fff'; g.font = '600 12px "Segoe UI", sans-serif'; g.textAlign = 'center'; g.fillText(String(i + 1), x * k + 10, y * k + 14); g.textAlign = 'start';
    });
    const r = sel ?? (drag && !drag.h && drag.moved ? norm(drag.from, mouse) : hoverWin);
    g.fillStyle = 'rgba(8,10,20,0.45)';
    if (r) {
      const s = { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k };
      g.beginPath(); g.rect(0, 0, innerWidth, innerHeight); g.rect(s.x, s.y + s.h, s.w, -s.h); g.fill('evenodd');
      lit();
      g.save();
      g.beginPath(); g.rect(s.x, s.y, s.w, s.h); g.clip();
      g.scale(k, k);
      const mine = [...marks, ...parts.flatMap(p => p.marks.filter(q => q.t === 'redact'))];
      const all = drag?.mark ? [...mine, drag.mark] : mine;
      drawMarks(g, all, weight(r.w, r.h), shot, r);
      g.restore();
      g.strokeStyle = accent; g.lineWidth = 1.5; g.setLineDash(sel ? [] : [5, 4]);
      g.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1); g.setLineDash([]);
      if (sel && stage === 'edit') {
        g.fillStyle = accent;
        for (const [hx, hy] of handlePts(s)) g.fillRect(hx - 4, hy - 4, 8, 8);
      }
      sizeEl.hidden = false;
      sizeEl.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
      sizeEl.style.left = `${Math.max(4, s.x)}px`;
      sizeEl.style.top = `${s.y > 26 ? s.y - 24 : s.y + 6}px`;
    } else {
      g.fillRect(0, 0, innerWidth, innerHeight);
      lit();
      sizeEl.hidden = true;
    }
    if (ruler) {
      g.strokeStyle = '#f2a33a'; g.lineWidth = 2; g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(ruler.x * k, ruler.y * k); g.lineTo(ruler.x2 * k, ruler.y2 * k); g.stroke(); g.setLineDash([]);
      const d = Math.hypot(ruler.x2 - ruler.x, ruler.y2 - ruler.y);
      sizeEl.hidden = false;
      sizeEl.textContent = `${Math.round(d)} px  (${Math.round(Math.abs(ruler.x2 - ruler.x))} × ${Math.round(Math.abs(ruler.y2 - ruler.y))})`;
      sizeEl.style.left = `${ruler.x2 * k + 12}px`; sizeEl.style.top = `${ruler.y2 * k + 12}px`;
    }
    drawLoupe();
  }

  function drawLoupe(): void {
    /* only while choosing the edge of something: a drag, or measuring */
    const show = ((stage === 'pick' && !!drag) || tool === 'ruler') && mouse.x >= 0;
    loupe.hidden = !show;
    if (!show) return;
    /* in plain memory: a tiny canvas on the graphics card would take the whole screenshot there with it */
    const lg = lc.getContext('2d', { willReadFrequently: true })!;
    lg.imageSmoothingEnabled = false;
    lg.fillStyle = '#000'; lg.fillRect(0, 0, 11, 11);
    lg.drawImage(shot, Math.floor(mouse.x) - 5, Math.floor(mouse.y) - 5, 11, 11, 0, 0, 11, 11);
    ltext.innerHTML = `<span>${Math.floor(mouse.x)}, ${Math.floor(mouse.y)}</span><span>${hex(mouse.x, mouse.y)}</span>`;
    const sx = mouse.x * k, sy = mouse.y * k;
    loupe.style.left = `${sx + 150 > innerWidth ? sx - 140 : sx + 20}px`;
    loupe.style.top = `${sy + 165 > innerHeight ? sy - 160 : sy + 20}px`;
  }
  /* a crosshair over the middle pixel */
  const cross = document.createElement('i');
  cross.style.cssText = 'position:absolute;left:54px;top:54px;width:12px;height:12px;border:1px solid #fff;box-shadow:0 0 0 1px #000;pointer-events:none';
  loupe.style.position = 'fixed';
  loupe.append(cross);

  function handlePts(s: Rect): [number, number][] {
    const { x, y, w, h } = s;
    return [[x, y], [x + w / 2, y], [x + w, y], [x + w, y + h / 2], [x + w, y + h], [x + w / 2, y + h], [x, y + h], [x, y + h / 2]];
  }
  function handleAt(px: number, py: number): Handle | null {
    if (!sel) return null;
    const s = { x: sel.x * k, y: sel.y * k, w: sel.w * k, h: sel.h * k };
    /* the middle of a small selection moves it: there the handles reach in only a quarter of its size */
    const e = Math.min(9, s.w / 4, s.h / 4);
    if (e < 9 && px > s.x + e && py > s.y + e && px < s.x + s.w - e && py < s.y + s.h - e) return 'move';
    const names: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const hp = handlePts(s);
    for (let i = 0; i < 8; i++) if (Math.abs(px - hp[i][0]) < 9 && Math.abs(py - hp[i][1]) < 9) return names[i];
    if (px > s.x && py > s.y && px < s.x + s.w && py < s.y + s.h) return 'move';
    return null;
  }

  function choose(r: Rect): void {
    sel = clip(r);
    /* a window that blocks screenshots (DRM video, some banking and work apps) comes out black */
    const d = pg.getImageData(Math.round(sel.x), Math.round(sel.y), Math.max(1, Math.round(sel.w)), Math.max(1, Math.round(sel.h))).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 64) if (d[i] < 6 && d[i + 1] < 6 && d[i + 2] < 6) dark++;
    if (sel.w * sel.h > 4000 && dark / (d.length / 64) > 0.97) toast('This looks black: the window may block screenshots (protected content).', true);
    stage = 'edit';
    readyPng();
    hint.hidden = true;
    menu = null;
    showTools();
    draw();
  }

  /* Two strips that hug the selection: the drawing tools down its right side (one click each, colour and undo at the
     end) and the actions along its bottom (Copy first). Rarer actions open from "…". */
  let menu: 'more' | 'color' | null = null;
  const TOOLS: [Tool | 'ruler', string, string][] = [
    ['pen', icons.pen, 'Pen (P)'], ['arrow', icons.arrow, 'Arrow (A)'], ['box', icons.box, 'Box (B)'], ['ellipse', icons.ellipse, 'Circle (O)'],
    ['marker', icons.marker, 'Highlight (H)'], ['text', icons.text, 'Text (T)'], ['num', icons.num, 'Numbered step (N)'],
    ['redact', icons.redact, 'Black out, for good (X)'], ['magnify', icons.magnify, 'Magnify (Z)'],
  ];
  const MORE: [string, string, string][] = [
    ['more-area', icons.plus, 'Add an area (Shift+drag)'], ['table', icons.table, 'Copy as a table'], ['qr', icons.qr, 'Read a QR code'], ['pintext', icons.text, 'Pin the text'], ['live', icons.live, 'Live pin: keeps up'],
    ['private', icons.lock, 'Find private info'], ['ruler', icons.ruler, 'Measure (M)'],
    ['scroll', icons.scrolldown, 'Scrolling capture'], ['saveas', icons.doc, 'Save as file… (Ctrl+S)'],
  ];
  const ACTS: [string, string, string][] = [
    ['copy', icons.copy, 'Copy (Ctrl+C, or double-click)'], ['ocr', icons.ocr, 'Copy the text in it (Ctrl+Shift+C)'], ['tray', icons.save, 'Save to collection (Enter)'], ['pin', icons.pin, 'Pin on screen'],
    ['edit', icons.edit, 'Edit in Studio'],
  ];
  const btn = (attr: string, id: string, ic: string, tip: string, cls = '') => `<button ${attr}="${id}" title="${tip}" aria-label="${tip}" class="${cls}">${ic}</button>`;
  function showTools(): void {
    if (!sel) return;
    /* rebuilding drops the focus: put it back on the same button */
    const f = document.activeElement as HTMLElement | null;
    const keyOf = f && (tools.contains(f) || side.contains(f)) ? ['menu', 'tool', 'color', 'act'].find(a => f.dataset[a] !== undefined) : undefined;
    const back = f && keyOf ? `[data-${keyOf}="${f.dataset[keyOf]}"]` : '';
    const opener = (id: 'more' | 'color') => `aria-haspopup="true" aria-expanded="${menu === id}" data-menu`;
    const ci = COLORS.indexOf(color);
    side.innerHTML = TOOLS.map(([id, ic, tip]) => btn('data-tool', id, ic, tip, tool === id ? 'on' : '').replace('<button', `<button aria-pressed="${tool === id}"`)).join('')
      + `<button ${opener('color')}="color" title="Colour: ${COLOR_NAMES[ci] ?? ''}" aria-label="Colour: ${COLOR_NAMES[ci] ?? ''}" class="${menu === 'color' ? 'open' : ''}"><span class="sw" style="background:${color}"></span></button>`
      + (menu === 'color' ? `<div class="ov-menu ov-colors">${COLORS.map((c, i) => `<button data-color="${c}" title="${COLOR_NAMES[i]}" aria-label="${COLOR_NAMES[i]}" aria-pressed="${c === color}" class="${c === color ? 'on' : ''}"><span class="sw" style="background:${c}"></span></button>`).join('')}<span class="sep"></span>${SIZES.map(([n, v], i) => `<button data-size="${i}" title="Size ${n}" aria-label="Size ${n}" aria-pressed="${v === big}" class="${v === big ? 'on' : ''}"><b>${n}</b></button>`).join('')}</div>` : '')
      + '<span class="sep"></span>' + btn('data-act', 'undo', icons.undo, 'Undo (Ctrl+Z). Redo: Ctrl+Y');
    tools.innerHTML = ACTS.map(([id, ic, tip]) => btn('data-act', id, ic, tip, id === 'tray' ? 'primary' : '')).join('')
      + btn(opener('more'), 'more', icons.more, 'More: another area, table, QR code, pin the text, live pin, private info, measure, scrolling, save as file', menu === 'more' ? 'open' : '')
      + (menu === 'more' ? `<div class="ov-menu ov-list">${MORE.map(([id, ic, tip]) => `<button data-${id === 'ruler' ? 'tool' : 'act'}="${id}" title="${tip}">${ic}<span>${tip}</span></button>`).join('')}</div>` : '')
      + '<span class="sep"></span>' + btn('data-act', 'cancel', icons.close, 'Close (Esc)');
    tools.hidden = side.hidden = false;
    if (back) (tools.querySelector<HTMLElement>(back) ?? side.querySelector<HTMLElement>(back))?.focus();
    place();
    const m = tools.querySelector<HTMLElement>('.ov-menu');
    /* the menu opens below the row, or above it when the screen ends first */
    if (m) {
      const t = tools.getBoundingClientRect(), below = innerHeight - t.bottom - 14, over = t.top - 14, up = m.offsetHeight > below && over > below;
      m.classList.toggle('up', up);
      /* a small screen: the list scrolls rather than run off it */
      m.style.maxHeight = `${Math.max(80, up ? over : below)}px`;
    }
  }

  function place(): void {
    if (!sel) return;
    const s = { x: sel.x * k, y: sel.y * k, w: sel.w * k, h: sel.h * k };
    const clampX = (v: number, w: number) => Math.max(8, Math.min(innerWidth - w - 8, v));
    const clampY = (v: number, h: number) => Math.max(8, Math.min(innerHeight - h - 8, v));
    /* actions: under the selection, ending at its right edge; above it when the screen ends; inside it as a last resort */
    const tw = tools.offsetWidth || 260, th = tools.offsetHeight || 48;
    let top = s.y + s.h + 8;
    if (top + th > innerHeight - 8) top = s.y - th - 8;
    if (top < 8) top = s.y + s.h - th - 8;
    tools.style.left = `${clampX(s.x + s.w - tw, tw)}px`; tools.style.top = `${clampY(top, th)}px`;
    /* tools: down the right side, ending at the selection's bottom; on the left side, or inside, when there is no room */
    const sw = side.offsetWidth || 48, sh = side.offsetHeight || 480;
    let left = s.x + s.w + 8;
    if (left + sw > innerWidth - 8) left = s.x - sw - 8;
    if (left < 8) left = s.x + s.w - sw - 8;
    const sl = clampX(left, sw), tl = clampX(s.x + s.w - tw, tw), tt = clampY(top, th);
    let st = clampY(s.y + s.h - sh, sh);
    /* both inside the selection (a whole-screen capture): the tools end above the actions, never on top of them */
    const free = (x: number, y: number) => x >= 8 && x + sw <= innerWidth - 8 && y >= 8 && y + sh <= innerHeight - 8 && !(x < tl + tw && tl < x + sw && y < tt + th && tt < y + sh);
    /* a small area near an edge: beside the actions, when there is no room above or below them */
    const at = [[sl, st], [sl, tt - sh - 8], [sl, tt + th + 8], [tl + tw + 8, st], [tl - sw - 8, st]].find(([x, y]) => free(x, y)) ?? [sl, Math.max(8, tt - sh - 8)];
    st = at[1];
    side.style.left = `${at[0]}px`; side.style.top = `${st}px`;
  }

  /* the colour list opens beside the colour button, on whichever side has room */
  const sideMenu = () => {
    const m = side.querySelector<HTMLElement>('.ov-menu');
    if (m) m.classList.toggle('left', side.getBoundingClientRect().right + m.offsetWidth + 8 > innerWidth);
  };

  for (const bar of [tools, side]) {
    bar.addEventListener('mousedown', e => e.stopPropagation());
    bar.addEventListener('dblclick', e => e.stopPropagation());
    bar.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      commitText();
      if (b.dataset.size) { big = SIZES[Number(b.dataset.size)][1]; store('ov.size', b.dataset.size); menu = null; showTools(); return; }
      if (b.dataset.menu) { menu = menu === b.dataset.menu ? null : b.dataset.menu as 'more' | 'color'; showTools(); sideMenu(); if (menu && !e.detail) document.querySelector<HTMLElement>('.ov-menu button')?.focus(); return; }
      if (b.dataset.tool) { const t = b.dataset.tool as Tool | 'ruler'; tool = tool === t ? null : t; ruler = null; menu = null; remember(); showTools(); draw(); if (!e.detail && tool) { (document.activeElement as HTMLElement | null)?.blur(); tellTool(); } }
      if (b.dataset.color) { color = b.dataset.color; menu = null; remember(); showTools(); }
      if (b.dataset.act) { if (menu) { menu = null; showTools(); } void act(b.dataset.act); }
    });
  }

  /** Keeps this area and lets the person pick another. */
  function nextArea(): void {
    steps = [];
    if (!sel || reading || finishing) return;
    commitText();
    parts.push({ r: sel, marks: marks.splice(0) });
    sel = null; stage = 'pick'; tool = null; ruler = null; menu = null; replaced = null; hoverWin = null;
    tools.hidden = side.hidden = true;
    setHint(); hint.hidden = false;
    draw();
  }
  /** Back to the area picked before; what is picked now is dropped. */
  function lastArea(): void {
    steps = [];
    if (reading || finishing) return;
    /* a new drag had only replaced this one: that is what comes back */
    if (replaced) { bringBack(); return; }
    const p = parts.pop();
    if (!p) return;
    marks.splice(0, marks.length, ...p.marks);
    sel = p.r; stage = 'edit'; hint.hidden = true; menu = null; replaced = null;
    showTools(); draw();
  }
  function bringBack(): void {
    steps = [];
    if (!replaced) return;
    sel = replaced.sel; marks.splice(0, marks.length, ...replaced.marks); replaced = null; stage = 'edit'; hint.hidden = true;
    showTools(); draw();
  }
  const areas = (): Area[] => [...parts, ...(sel ? [{ r: sel, marks }] : [])];
  /** What will be saved: this area, or all of them joined. */
  const result = () => (parts.length ? join(pic, areas()) : cut(pic, sel!, marks));
  /** The same to read text from: black-outs stay, so what is hidden is not read; drawn marks would only be in the way. */
  const toRead = () => join(pic, areas().map(a => ({ ...a, marks: a.marks.filter(q => q.t === 'redact') })));

  let finishing = false;
  /* set while text is being read: saving now would leave out the black-outs that are about to be added */
  let reading = false;
  let scrollWarned = false;
  /* what undo took, to bring back; good only while the marks are as undo left them */
  type Step = { m: Mark; n: number; dx: number; dy: number; at?: number };
  const taken: { m: Mark; last?: Mark; sel: Rect | null; step?: Step }[] = [];
  /* marks moved or deleted, with how many marks there were then: undo takes them back in their turn */
  let steps: Step[] = [], touched: Mark | null = null;
  /** Takes back the last move or deletion, if nothing was drawn after it. */
  function stepBack(): boolean {
    steps = steps.filter(s => s.n <= marks.length);
    const s = steps[steps.length - 1];
    if (!s || s.n !== marks.length) return false;
    steps.pop();
    if (s.at !== undefined) marks.splice(s.at, 0, s.m); else Object.assign(s.m, shifted(s.m, -s.dx, -s.dy));
    taken.push({ m: s.m, last: marks[marks.length - 1], sel, step: s });
    return true;
  }
  async function act(a: string): Promise<void> {
    /* on its way out: the picture and what is said about it must stay the same */
    if (finishing && a !== 'cancel') return;
    commitText();
    /* a key pressed with the mouse still down: what is being drawn (a black-out) counts, as it shows on screen */
    if (stage === 'edit') letGo();
    if (reading && a !== 'cancel') { toast('Still reading the text. Try again in a moment.', true); return; }
    if (a === 'undo') {
      while (priv.length && !priv[priv.length - 1].to.includes(priv[priv.length - 1].m)) priv.pop();
      const p = priv[priv.length - 1];
      if (stepBack()) { /* done */ }
      else if (marks.length) { const m = marks.pop()!; taken.push({ m, last: marks[marks.length - 1], sel }); }
      /* a black-out that Find private info put in an area picked before */
      else if (p) { p.to.splice(p.to.indexOf(p.m), 1); priv.pop(); }
      else if (replaced) bringBack();
      else lastArea();
      draw();
      return;
    }
    if (a === 'redo') {
      const t = taken.pop();
      if (t && t.sel === sel && t.last === marks[marks.length - 1]) {
        if (!t.step) marks.push(t.m);
        else { if (t.step.at !== undefined) marks.splice(t.step.at, 1); else Object.assign(t.m, shifted(t.m, t.step.dx, t.step.dy)); steps.push(t.step); }
        draw();
      } else taken.length = 0;
      return;
    }
    if (a === 'more-area') { nextArea(); return; }
    if (a === 'cancel') { await api.captureCancel(info.gen); return; }
    if (['ocr', 'private', 'table', 'qr', 'pintext'].includes(a)) { if (sel) await readText(a); return; }
    /* a scrolling capture grabs the live screen: black-outs could not be kept, so the private text would be saved */
    if (a === 'scroll' && marks.some(x => x.t === 'redact')) { toast('Black-outs cannot be kept in a scrolling capture. Use Copy or Save instead.', true); return; }
    if (a === 'scroll' && marks.length && !scrollWarned) { scrollWarned = true; toast('Marks are not kept in a scrolling capture. Pick it again to go on.'); return; }
    /* a live pin and a scrolling capture show the live screen: one area, with nothing drawn on it */
    if ((a === 'scroll' || a === 'live') && parts.length) { toast('That works with one area only.', true); return; }
    if (a === 'live' && marks.length) { toast('A live pin can\'t keep marks or black-outs. Undo them first, or use Pin.', true); return; }
    if (!sel || finishing) return;
    finishing = true;
    try {
      /* arrows, boxes and text stay movable in Edit: the picture without them is kept beside the saved one */
      const free = !parts.length && ['save', 'tray', 'edit'].includes(a) ? movable(marks, weight(sel.w, sel.h)) : [], r = sel;
      const under = free.length ? cut(pic, r, marks.filter(q => !free.includes(q))) : null;
      if (under) {
        /* before the capture ends: this page is loaded anew then. As plain pixels, so nobody waits for a second PNG */
        const px = under.getContext('2d')!.getImageData(0, 0, under.width, under.height);
        under.width = under.height = 0;
        /* the picture is saved in any case; its marks only can't be moved then */
        await api.captureMarks(info.gen, free.map(q => shifted(q, -r.x, -r.y)), px).catch(() => undefined);
      }
      const png = await pngNow(result()).catch(() => pngOf(result()));
      const cur = !parts.length && info.pointing !== false && info.cursor && info.cursor[0] >= sel.x && info.cursor[1] >= sel.y && info.cursor[0] < sel.x + sel.w && info.cursor[1] < sel.y + sel.h
        ? `${Math.round(info.cursor[0] - sel.x)},${Math.round(info.cursor[1] - sel.y)}` : '';
      await api.captureFinish(png, {
        'x-action': a, 'x-gen': String(info.gen), 'x-monitor': String(m),
        'x-region': [sel.x, sel.y, sel.w, sel.h].map(Math.round).join(','), 'x-areas': areas().map(p => [p.r.x, p.r.y, p.r.w, p.r.h].map(Math.round).join(',')).join(';'), 'x-cursor': info.steps ? cur : '',
      });
    } catch (e) {
      finishing = false;
      toast(errText(e), true);
    }
  }

  /** Reads the selection's text: copies it, or suggests black-outs for anything private (undo removes them). */
  async function readText(a: string): Promise<void> {
    if (!sel) return;
    /* the area read is fixed now: black-outs land where the text was read, even if the selection moves meanwhile */
    const r0 = { ...sel }, m0 = marks;
    reading = true;
    toast('Reading…');
    try {
      /* what is blacked out stays unread: see toRead */
      if (a === 'qr') {
        const { readQr } = await import('../core/qr');
        const said = await readQr(toRead());
        return said ? showQr(said) : toast('No QR code found here.');
      }
      const { readWords, toCheck, wordsToText, worthCopying } = await import('../core/ocr');
      if (a === 'table') {
        const { copyTable } = await import('../core/table');
        const got = await copyTable(await readWords(toRead(), info.ocr_lang || 'eng', 0));
        return toast(got ? `Table copied: ${got.rows} rows, ${got.cols} columns${got.check}` : 'No table found here.');
      }
      if (a === 'ocr' || a === 'pintext') {
        const words = worthCopying(await readWords(toRead(), info.ocr_lang || 'eng', 0)), text = wordsToText(words);
        if (!text.trim()) return toast('No text found here.');
        if (a === 'pintext') { await api.pinText(text); return void api.captureCancel(info.gen); }
        await navigator.clipboard.writeText(text);
        return toast(`${text.split(/\s+/).length} words copied${toCheck(words)}`);
      }
      const { privateFinder, lookToo } = await import('../core/blackout'), find = await privateFinder({ ocr_lang: info.ocr_lang, mcp_words: info.words });
      let n = 0;
      /* each area on its own, so every black-out lands on the area it was found in */
      for (const { r, marks: to } of [...parts, { r: r0, marks: m0 }]) {
        /* read a little past the frame, so a line its edge cuts through can still be read */
        const x = Math.max(0, r.x - 24), y = Math.max(0, r.y - 24), wide = { x, y, w: Math.min(pic.width, r.x + r.w + 24) - x, h: Math.min(pic.height, r.y + r.h + 24) - y };
        const c = cut(pic, wide, []);
        const found = (await find(c as OffscreenCanvas)).map(f => ({ ...f, x: f.x + x - r.x, y: f.y + y - r.y })).filter(f => f.x < r.w && f.y < r.h && f.x + f.w > 0 && f.y + f.h > 0);
        c.width = c.height = 0;
        for (const f of found) {
          const m: Mark = { t: 'redact', color: '#1d1f29', x: r.x + f.x, y: r.y + f.y, x2: r.x + f.x + f.w, y2: r.y + f.y + f.h };
          to.push(m); priv.push({ to, m });
        }
        n += found.length;
      }
      if (!n) return toast(`Nothing private found. ${lookToo(find)}`);
      draw();
      toast(`${n} blacked out. ${lookToo(find)} Ctrl+Z takes one back.`);
    } catch (e) { toast(errText(e), true); }
    finally { reading = false; }
  }

  /** What a QR code says, before anything is done with it. */
  function showQr(said: string): void {
    document.querySelector('.ov-qr')?.remove();
    const box = document.createElement('div');
    box.className = 'ov-qr'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'QR code');
    const web = /^https?:\/\//i.test(said);
    box.innerHTML = `<p></p><div class="row">${web ? `<button class="btn primary" data-q="open">${icons.link} Open in browser</button>` : ''}<button class="btn" data-q="copy">${icons.copy} Copy</button><button class="btn ghost" data-q="close">Close</button></div>`;
    box.querySelector('p')!.textContent = said;
    for (const t of ['mousedown', 'dblclick'] as const) box.addEventListener(t, e => e.stopPropagation());
    box.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') box.remove(); });
    box.addEventListener('click', async e => {
      const q = (e.target as HTMLElement).closest<HTMLElement>('[data-q]')?.dataset.q;
      try {
        if (q === 'copy') { await navigator.clipboard.writeText(said); toast('Copied'); }
        if (q === 'open') { await api.openLink(said); void api.captureCancel(info.gen); }
        if (q) box.remove();
      } catch (err) { toast(errText(err), true); }
    });
    document.body.append(box);
    box.querySelector<HTMLElement>('button')?.focus();
  }

  /** `old`: text already there, opened again. */
  function textAt(p: { x: number; y: number }, old?: Mark): void {
    const inp = document.createElement('div');
    const r = sel, k8 = old?.k ?? kOf('text'), col = old?.color ?? color, size = r ? weight(r.w, r.h) * 8 * k8 : 18, drop = textDrop({}, size) * k;
    inp.className = 'ov-text'; inp.contentEditable = 'true';
    inp.style.left = `${p.x * k}px`; inp.style.top = `${p.y * k + drop}px`; inp.style.color = col;
    if (r) { inp.style.fontSize = `${size * k}px`; inp.style.maxWidth = `${Math.max(size * 8, r.x + r.w - p.x) * k}px`; }
    document.body.append(inp);
    if (old) { inp.innerText = old.text ?? ''; marks.splice(marks.indexOf(old), 1); draw(); }
    setTimeout(() => { inp.focus(); if (old) getSelection()?.selectAllChildren(inp), getSelection()?.collapseToEnd(); }, 0);
    /* near the bottom the box moves up as it grows, to where the text will stand */
    if (r) inp.addEventListener('input', () => { inp.style.top = `${Math.max(r.y * k, Math.min(p.y * k, (r.y + r.h) * k - inp.offsetHeight)) + drop}px`; });
    let ended = false;
    const done = (keep: boolean) => {
      /* Enter and the blur that follows must not add the text twice */
      if (ended) return;
      ended = true;
      openText = null;
      const text = inp.innerText.trim();
      inp.remove();
      if (keep && text) { const m: Mark = { t: 'text', color: col, x: p.x, y: p.y, x2: p.x, y2: p.y, text, k: k8 }; marks.push(r ? fitText(m, r, size) : m); draw(); }
    };
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); }
      /* Esc ends the typing and keeps the text: Ctrl+Z takes it away */
      if (e.key === 'Escape') done(true);
    });
    inp.addEventListener('blur', () => done(true));
    openText = () => done(true);
    inp.addEventListener('mousedown', e => e.stopPropagation());
  }

  /** The mark at a point, the last drawn first. A black-out stays put: moving it would uncover what it hides. */
  function markAt(p: { x: number; y: number }, only?: Mark['t']): Mark | null {
    if (!sel) return null;
    const lw = weight(sel.w, sel.h), near = lw * 3;
    return marks.findLast(m => {
      if (m.t === 'redact' || (only && m.t !== only)) return false;
      const b = markBox(m, lw);
      if (p.x < b.x - near || p.y < b.y - near || p.x > b.x + b.w + near || p.y > b.y + b.h + near) return false;
      if (m.t !== 'arrow') return true;
      const dx = m.x2 - m.x, dy = m.y2 - m.y, u = Math.max(0, Math.min(1, ((p.x - m.x) * dx + (p.y - m.y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(p.x - m.x - u * dx, p.y - m.y - u * dy) < near;
    }) ?? null;
  }

  cv.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    commitText();
    const p = toPic(e);
    /* nothing moves while text is read: what is found belongs to the areas as they are */
    if (reading || finishing) return;
    if (e.shiftKey && stage === 'edit' && sel && (!tool || !inSel(p))) nextArea();
    if (stage === 'pick') { drag = { from: p, moved: false }; return; }
    if (tool === 'ruler') { ruler = { x: p.x, y: p.y, x2: p.x, y2: p.y }; drag = { from: p, moved: false }; return; }
    const h = handleAt(e.clientX, e.clientY);
    /* the handles resize even while a tool is picked; marks start only inside the selection */
    if (h && h !== 'move' && sel) { drag = { from: p, h, start: { ...sel }, moved: false }; return; }
    if (tool && sel && inSel(p)) {
      /* a text or a number is moved, not covered by another */
      const old = tool === 'text' || tool === 'num' ? markAt(p, tool) : null;
      if (old) { drag = { from: p, moved: false, carry: old, was: { ...old } }; return; }
      if (tool === 'num') { marks.push({ t: 'num', color, k: kOf('num'), x: p.x, y: p.y, x2: p.x, y2: p.y, n: areas().flatMap(q => q.marks).filter(x => x.t === 'num').length + 1 }); draw(); return; }
      if (tool === 'text') return textAt(p);
      drag = { from: p, moved: false, mark: { t: tool, k: kOf(tool), color: tool === 'marker' && color === COLORS[0] ? MARKER : color, x: p.x, y: p.y, x2: p.x, y2: p.y, pts: tool === 'pen' ? [[p.x, p.y]] : undefined } };
      return;
    }
    /* with no tool on, a mark under the mouse moves; elsewhere the whole area does */
    const on = !tool && sel && inSel(p) ? markAt(p) : null;
    if (on) { drag = { from: p, moved: false, carry: on, was: { ...on } }; return; }
    if (h && sel && !tool) { drag = { from: p, h, start: { ...sel }, moved: false }; return; }
    /* outside the selection: a drag starts a new one; a stray click changes nothing (marks and black-outs stay) */
    drag = { from: p, moved: false, outside: true };
  });

  addEventListener('mousemove', e => {
    mouse = toPic(e);
    /* the button went up where this page could not see it (on the freeze screen, as this one took over): the drag ends */
    if (drag && !(e.buttons & 1)) letGo();
    if (drag) follow();
    else if (stage === 'pick') {
      /* a window lights up once the mouse rests on it, so starting a drag never flashes a window first */
      clearTimeout(rest);
      const now = winAt(mouse), was = hoverWin;
      const same = !!now && !!was && now.x === was.x && now.y === was.y && now.w === was.w && now.h === was.h;
      if (!same && was) { hoverWin = null; setHint(); draw(); }
      if (!same && now) rest = setTimeout(() => { if (stage === 'pick' && !drag) { hoverWin = winAt(mouse); setHint(); draw(); } }, 120);
      return draw(true);
    } else {
      const h = handleAt(e.clientX, e.clientY);
      cv.style.cursor = h && h !== 'move' ? `${h}-resize` : tool ? 'crosshair' : h === 'move' ? 'move' : 'crosshair';
      /* nothing on screen follows the mouse here (no drag, no magnifier): skip the repaint */
      if (tool !== 'ruler') return;
    }
    draw();
  });
  /** The drag, up to where the mouse is now. */
  function follow(): void {
    if (!drag) return;
    const far = Math.hypot(mouse.x - drag.from.x, mouse.y - drag.from.y) * k;
    /* a click with a shaky hand is still a click: a new area needs a clear drag */
    if (far > (stage === 'pick' ? 8 : 3)) drag.moved = true;
    /* a new selection replaces the old one; with marks on it, only a clear drag does, and Ctrl+Z brings them back */
    if (drag.outside && stage === 'edit' && sel && far > (marks.length ? 12 : 3)) {
      /* kept also with no marks when there are other areas, so Esc finds this one again */
      const told = marks.length > 0;
      replaced = told || parts.length ? { sel, marks: marks.splice(0) } : null;
      if (told) toast('New region. Ctrl+Z brings the old one back.');
      stage = 'pick'; sel = null; tools.hidden = side.hidden = true; hint.hidden = true; menu = null; ruler = null;
    }
    if (drag.carry && drag.was) { if (drag.moved) Object.assign(drag.carry, shifted(drag.was, mouse.x - drag.from.x, mouse.y - drag.from.y)); }
    else if (ruler) { ruler.x2 = mouse.x; ruler.y2 = mouse.y; }
    else if (drag.mark) {
      drag.mark.x2 = mouse.x; drag.mark.y2 = mouse.y;
      if (sel) lineHigh(drag.mark, drag.from.y, weight(sel.w, sel.h));
      const lp = drag.mark.pts?.at(-1);
      if (drag.mark.pts && (!lp || Math.abs(lp[0] - mouse.x) + Math.abs(lp[1] - mouse.y) >= 1)) drag.mark.pts.push([mouse.x, mouse.y]);
    } else if (drag.h && drag.start && sel) {
      const dx = mouse.x - drag.from.x, dy = mouse.y - drag.from.y, s = drag.start;
      let { x, y, w, h } = s;
      if (drag.h === 'move') {
        /* moving keeps the size, and the marks go with the selection */
        const was = sel;
        sel = clip({ x: Math.max(0, Math.min(pw - w, s.x + dx)), y: Math.max(0, Math.min(ph - h, s.y + dy)), w, h });
        shiftMarks(sel.x - was.x, sel.y - was.y);
      } else {
        if (drag.h.includes('w')) { x = s.x + dx; w = s.w - dx; }
        if (drag.h.includes('e')) w = s.w + dx;
        if (drag.h.includes('n')) { y = s.y + dy; h = s.h - dy; }
        if (drag.h.includes('s')) h = s.h + dy;
        sel = clip(norm({ x, y }, { x: x + w, y: y + h }));
      }
      place();
    }
  }

  /* double-click inside the selection: copy and close (with no tool picked, so it never ends a drawing) */
  cv.addEventListener('dblclick', e => { if (stage === 'edit' && !tool && sel && inSel(toPic(e))) void act('copy'); });

  /* the button can come up further on than the last move said (a quick drag): that last piece counts too */
  addEventListener('mouseup', e => {
    if (drag) { const p = toPic(e); if (p.x !== mouse.x || p.y !== mouse.y) { mouse = p; follow(); } }
    letGo();
  });
  function letGo(): void {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.outside && !d.moved) return;
    if (stage === 'pick') {
      hoverWin = winAt(mouse);
      const w = hoverWin, l = parts[parts.length - 1]?.r;
      if (d.moved && info.mode !== 'window') choose(norm(d.from, mouse));
      /* a double-click on a window picks it once */
      else if (w && l && w.x === l.x && w.y === l.y && w.w === l.w && w.h === l.h) lastArea();
      else if (w) choose(w);
      else if (parts.length) draw();
      else if (info.mode !== 'window') choose({ x: 0, y: 0, w: pw, h: ph });
      return;
    }
    /* pressed, not moved: the text opens again */
    if (d.carry?.t === 'text' && tool === 'text' && !d.moved) return textAt({ x: d.carry.x, y: d.carry.y }, d.carry);
    if (d.carry && d.was) { touched = d.carry; if (d.moved) { taken.length = 0; steps.push({ m: d.carry, n: marks.length, dx: d.carry.x - d.was.x, dy: d.carry.y - d.was.y }); } }
    if (d.mark && (d.moved || d.mark.t === 'pen')) { marks.push(d.mark); touched = d.mark.t === 'redact' ? null : d.mark; }
    draw();
  }

  /* Keyboard: everything basic works without a mouse. Enter takes the window under the mouse (or the whole screen),
     arrows move the selection, Ctrl+arrows resize it (Shift: 10 pixels at a time), Tab walks the toolbar. */
  let byKey: Mark | null = null, told = 0, moused = false, toolTold = false;
  addEventListener('mousedown', () => { moused = true; }, true);
  /** Which key draws with the tool: shown once to whoever works without the mouse, read out always. */
  function tellTool(): void {
    const text = tool === 'ruler' ? 'Drag to measure' : 'Space adds it, Enter saves the picture';
    if (!moused && !toolTold) { toolTold = true; toast(text); } else announce(text);
  }
  /* Tab in the first step goes through the open windows; Enter takes the one shown */
  let winNo = -1;
  addEventListener('keydown', e => {
    const key = e.key.toLowerCase();
    const onButton = (e.target as HTMLElement).closest('button');
    const qr = document.querySelector('.ov-qr');
    if (e.key === 'Escape' && qr) { qr.remove(); return; }
    if ((reading || finishing) && e.key !== 'Escape') { e.preventDefault(); return; }
    if (e.key === 'Escape' && menu) { menu = null; showTools(); return; }
    if (e.key === 'Escape' && stage === 'pick' && (parts.length || replaced)) { drag = null; lastArea(); return; }
    /* nothing drawn yet: one Esc ends it, whatever tool is on. Once this key is dealt with: the page reloads, and one
       that goes in the middle of a key press can swallow the first key of the next capture */
    if (e.key === 'Escape') { if (tool && marks.length) { tool = null; ruler = null; showTools(); draw(); } else setTimeout(() => void api.captureCancel(info.gen)); return; }
    /* an open menu has the arrows: they never move a mark behind it */
    if (menu && /^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) {
      e.preventDefault();
      const all = [...document.querySelectorAll<HTMLElement>('.ov-menu button')], i = all.indexOf(document.activeElement as HTMLElement), back = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : i < 0 ? (back ? all.length - 1 : 0) : (i + (back ? -1 : 1) + all.length) % all.length]?.focus();
      return;
    }
    if (stage === 'pick') {
      if (e.ctrlKey && key === 'z' && (replaced || parts.length)) { e.preventDefault(); drag = null; lastArea(); return; }
      if (e.key === 'Tab' && info.windows.length) {
        e.preventDefault();
        const n = info.windows.length;
        winNo = winNo < 0 ? (e.shiftKey ? n - 1 : 0) : (winNo + (e.shiftKey ? n - 1 : 1)) % n;
        hoverWin = info.windows[winNo]; setHint(); draw(); announce(`${info.windows[winNo].title || info.windows[winNo].app}, ${winNo + 1} of ${n}. Enter takes it`); return;
      }
      if (key === 'l' && info.last) { const [x, y, w, h] = info.last; choose({ x, y, w, h }); }
      if (key === 'c' && !e.ctrlKey) {
        const h = hex(mouse.x, mouse.y);
        void navigator.clipboard.writeText(h).then(() => toast(`${h} copied`), err => toast(errText(err), true));
      }
      if (e.key === 'Enter') {
        if (info.mode === 'window') { if (hoverWin) choose(hoverWin); }
        else if (hoverWin || !parts.length) choose(hoverWin ?? { x: 0, y: 0, w: pw, h: ph });
      }
      return;
    }
    /* Enter or Space on a focused toolbar button presses that button, not "Add to tray" */
    if (onButton && (e.key === 'Enter' || e.key === ' ')) return;
    /* Space puts the tool's mark in the middle; the arrows then move it, and Ctrl+arrows size it */
    if (e.key === ' ' && sel && tool && tool !== 'ruler') {
      e.preventDefault();
      const c = { x: sel.x + sel.w / 2, y: sel.y + sel.h / 2 }, w = sel.w / 8, h = sel.h / 8;
      if (tool === 'text') return textAt(c);
      const flat = tool === 'num';
      byKey = { t: tool, k: kOf(tool), color: tool === 'marker' && color === COLORS[0] ? MARKER : color, x: flat ? c.x : c.x - w, y: flat ? c.y : c.y - h, x2: flat ? c.x : c.x + w, y2: flat ? c.y : c.y + h,
        ...(flat ? { n: areas().flatMap(q => q.marks).filter(x => x.t === 'num').length + 1 } : {}), ...(tool === 'pen' ? { pts: [[c.x - w, c.y], [c.x + w, c.y]] as [number, number][] } : {}) };
      marks.push(byKey); draw();
      if (told < 1) { told++; toast('Arrows move it, Ctrl+arrows size it, Enter saves'); } else announce('Added');
      return;
    }
    if (tool && byKey && marks.includes(byKey) && key.startsWith('arrow')) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 2, dx = key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0, dy = key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0;
      Object.assign(byKey, e.ctrlKey && !byKey.pts ? { x2: byKey.x2 + dx, y2: byKey.y2 + dy } : shifted(byKey, dx, dy));
      draw(); return;
    }
    if (sel && key.startsWith('arrow')) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      const dx = key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0, dy = key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0;
      const was = sel;
      sel = e.ctrlKey ? clip({ x: sel.x, y: sel.y, w: Math.max(8, sel.w + dx), h: Math.max(8, sel.h + dy) })
        : clip({ x: Math.max(0, Math.min(pw - sel.w, sel.x + dx)), y: Math.max(0, Math.min(ph - sel.h, sel.y + dy)), w: sel.w, h: sel.h });
      if (!e.ctrlKey) shiftMarks(sel.x - was.x, sel.y - was.y);
      place(); draw();
      return;
    }
    if (e.ctrlKey && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); void act('redo'); return; }
    if (e.ctrlKey && key === 'z') { e.preventDefault(); void act('undo'); return; }
    if (e.ctrlKey && e.shiftKey && key === 'c') { e.preventDefault(); void act('ocr'); return; }
    if (e.ctrlKey && key === 'c') { e.preventDefault(); void act('copy'); return; }
    if (e.ctrlKey && key === 's') { e.preventDefault(); void act('saveas'); return; }
    if (e.key === 'Enter') { e.preventDefault(); void act('tray'); return; }
    /* the mark clicked, moved or drawn last */
    if (e.key === 'Delete' && !drag) { const i = touched ? marks.indexOf(touched) : -1; if (i >= 0) { e.preventDefault(); marks.splice(i, 1); taken.length = 0; steps.push({ m: touched!, n: marks.length, dx: 0, dy: 0, at: i }); touched = null; draw(); } return; }
    const map: Record<string, Tool | 'ruler'> = { z: 'magnify', a: 'arrow', b: 'box', o: 'ellipse', n: 'num', t: 'text', h: 'marker', x: 'redact', p: 'pen', m: 'ruler' };
    if (!e.ctrlKey && map[key]) { /* its key again keeps it: typing T for a second note must not turn it off. Esc or its button does */
      if (onButton) (e.target as HTMLElement).blur();
      tool = map[key]; ruler = null; remember(); showTools(); draw(); if (tool) tellTool(); }
  });
  addEventListener('resize', () => { fit(); place(); draw(); });
  /* right-click cancels only before any mark; after that it just puts the tool down */
  addEventListener('contextmenu', e => {
    e.preventDefault();
    if (!marks.length && !openText && !replaced && !parts.length) { void api.captureCancel(info.gen); return; }
    if (tool) { tool = null; ruler = null; showTools(); draw(); }
  });

  paint();
  if (info.mode === 'screen') { choose({ x: 0, y: 0, w: pw, h: ph }); paint(); }
  /* painted before the window is shown, so it never flashes blank */
  const press = await api.captureReady(m, info.gen);
  /* a press made on the freeze screen carries on here: a drag started early still counts */
  if (press && stage === 'pick') {
    const ev = (type: string, x: number, y: number) =>
      new MouseEvent(type, { clientX: x * k, clientY: y * k, button: 0, buttons: type === 'mouseup' ? 0 : 1, bubbles: true });
    cv.dispatchEvent(ev('mousedown', press.x, press.y));
    if (press.up) { dispatchEvent(ev('mousemove', ...press.up)); dispatchEvent(ev('mouseup', ...press.up)); }
  }
  /* how long from the key to a painted screen: kept here only (the last 200), shown in Settings */
  /* one sample per capture: only the first screen's overlay keeps it */
  if (info.pressed && m === 0) {
    const keep = (key: string, ms: number) => {
      const list = JSON.parse(store(key) ?? '[]') as number[];
      if (ms >= 0 && ms < 60_000) store(key, JSON.stringify([...list, ms].slice(-200)));
    };
    keep('ov.speed', Date.now() - info.pressed);
    if (info.grabbed) keep('ov.grab', info.grabbed - info.pressed);
  }
}
