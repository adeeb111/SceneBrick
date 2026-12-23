// The photo side of Edit: the edit list (Auto, Tune, Curves, Brush, Frame), Looks, Before/after and the live
// preview. The picture's layers are never changed by these edits: they are drawn over a copy at screen size while
// working, and at full size only when saving.
import { toast } from '../api';
import { ask, esc } from '../ui/dom';
import { settings, saveSettings } from '../studio/studio';
import {
  adjId, allLooks as looksOf, applyPixels, lookAuto, autoAdj, cloneList, drawFrame, flatCurves, frameBox, frameOf, newAdj, parseCube, render, sanitizeList, zeroTune,
  FRAME_DEFAULT, type Adj, type Curve, type Look,
} from '../core/look/engine';
import { adjustHtml, curvesWidget, drawHistogram, num } from './adjust';

export interface PhotoHost {
  W(): number; H(): number;
  /** The layers as they show now (a stroke in progress included), drawn into ctx already scaled to the picture. */
  drawLayers(ctx: CanvasRenderingContext2D): void;
  /** The layers flattened, at most `max` pixels on the long side (for Auto and the Looks' small pictures). */
  small(max: number): HTMLCanvasElement;
  repaint(): void;
  /** Called before a change, so it can be undone. */
  snap(): void;
  /** Called after a change. */
  changed(): void;
  brushSize(): number;
  /** The panel was drawn again: another edit may be picked. */
  panel?(): void;
  /** Fit the view again (the frame changed what is shown). */
  refit(): void;
}

type Cache = { key: string; out: HTMLCanvasElement; before: HTMLCanvasElement; rs: number; ox: number; oy: number };

const STEPS = [0.25, 0.35, 0.5, 0.7, 1];

export function photo(host: PhotoHost, panel: HTMLElement, strip: HTMLElement) {
  let list: Adj[] = [];
  const masks = new Map<string, HTMLCanvasElement>();
  const maskVer = new Map<string, number>();
  let sel: string | null = null, chan: 'rgb' | 'r' | 'g' | 'b' = 'rgb';
  let dirty = true, cache: Cache | null = null, bins: Uint32Array | null = null;
  let split = 0, holdBefore = false, dragSplit = false;
  let painting: { id: string; last: [number, number]; hide: boolean } | null = null;
  const selected = () => list.find(a => a.id === sel) ?? null;
  const W = () => host.W(), H = () => host.H();

  function maskCanvas(id: string): HTMLCanvasElement {
    let m = masks.get(id);
    if (!m || m.width !== W() || m.height !== H()) {
      const n = document.createElement('canvas'); n.width = W(); n.height = H();
      if (m) n.getContext('2d')!.drawImage(m, 0, 0, W(), H());
      masks.set(id, n); m = n;
    }
    return m;
  }
  /* a Brush mask at the size being drawn, as one alpha byte per pixel; kept until the mask or the size changes */
  const scaledMasks = new Map<string, { key: string; a: Uint8ClampedArray }>();
  function maskAt(a: Adj, w: number, h: number): Uint8ClampedArray | null {
    const m = masks.get(a.id);
    if (!m) return null;
    const key = `${w}x${h}#${maskVer.get(a.id) ?? 0}`, hit = scaledMasks.get(a.id);
    if (hit?.key === key) return hit.a;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(m, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, out = new Uint8ClampedArray(w * h);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3];
    scaledMasks.set(a.id, { key, a: out });
    return out;
  }

  function rebuild(rs: number, key: string): void {
    const pw = Math.max(1, Math.round(W() * rs)), ph = Math.max(1, Math.round(H() * rs));
    const before = document.createElement('canvas'); before.width = pw; before.height = ph;
    const bg = before.getContext('2d', { willReadFrequently: true })!;
    bg.scale(rs, rs); host.drawLayers(bg); bg.setTransform(1, 0, 0, 1, 0, 0);
    const img = bg.getImageData(0, 0, pw, ph);
    applyPixels(img, list, a => maskAt(a, pw, ph), rs);
    bins = new Uint32Array(32);
    for (let i = 0; i < img.data.length; i += 16) bins[Math.min(31, (0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) >> 3)]++;
    let out = document.createElement('canvas'); out.width = pw; out.height = ph;
    out.getContext('2d')!.putImageData(img, 0, 0);
    let ox = 0, oy = 0;
    const f = frameOf(list);
    if (f) {
      const b = frameBox(pw, ph, f, rs), fc = document.createElement('canvas'); fc.width = b.w; fc.height = b.h;
      drawFrame(fc, out, pw, ph, f, rs);
      out = fc; ox = b.x / rs; oy = b.y / rs;
    }
    cache = { key, out, before, rs, ox, oy };
    dirty = false;
    drawHistogram(panel, bins);
  }

  /** True when the edits change what is shown, so Edit draws through here. */
  const active = () => holdBefore || split > 0 || list.some(a => a.on);

  /** Draws the picture with its edits, in picture coordinates (the context is already zoomed and panned). */
  function draw(g: CanvasRenderingContext2D, zoom: number): void {
    /* a few fixed sizes, so zooming redoes the edits only when it crosses one, not on every wheel step */
    const cap = Math.min(1, 2400 / Math.max(W(), H()));
    const rs = Math.min(cap, STEPS.find(s => s >= zoom * devicePixelRatio) ?? 1);
    const key = `${W()}x${H()}@${rs}`;
    if (dirty || !cache || cache.key !== key) rebuild(rs, key);
    const c = cache!;
    if (holdBefore) { g.drawImage(c.before, 0, 0, W(), H()); return; }
    g.drawImage(c.out, -c.ox, -c.oy, c.out.width / c.rs, c.out.height / c.rs);
    if (split > 0) {
      const x = split * W();
      g.save(); g.beginPath(); g.rect(0, 0, x, H()); g.clip(); g.drawImage(c.before, 0, 0, W(), H()); g.restore();
      g.fillStyle = '#fff'; g.fillRect(x - 1 / zoom, 0, 2 / zoom, H());
      g.beginPath(); g.arc(x, H() / 2, 14 / zoom, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#161824'; g.lineWidth = 2 / zoom; g.beginPath();
      g.moveTo(x - 4 / zoom, H() / 2 - 5 / zoom); g.lineTo(x - 8 / zoom, H() / 2); g.lineTo(x - 4 / zoom, H() / 2 + 5 / zoom);
      g.moveTo(x + 4 / zoom, H() / 2 - 5 / zoom); g.lineTo(x + 8 / zoom, H() / 2); g.lineTo(x + 4 / zoom, H() / 2 + 5 / zoom); g.stroke();
    }
    /* the chosen Brush shows where it is painted */
    const a = selected();
    if (a?.kind === 'brush' && masks.has(a.id)) g.drawImage(tint(a, c.before.width, c.before.height), 0, 0, W(), H());
  }
  /* the Brush's painted area as a see-through tint, made again only when the mask or its size changes */
  let tinted: { key: string; c: HTMLCanvasElement } | null = null;
  function tint(a: Adj, w: number, h: number): HTMLCanvasElement {
    const key = `${a.id}:${w}x${h}#${maskVer.get(a.id) ?? 0}`;
    if (tinted?.key === key) return tinted.c;
    const m = maskAt(a, w, h)!, t = document.createElement('canvas');
    t.width = w; t.height = h;
    const tg = t.getContext('2d')!, id = tg.createImageData(w, h);
    for (let i = 0; i < m.length; i++) { id.data[i * 4] = 43; id.data[i * 4 + 1] = 179; id.data[i * 4 + 2] = 170; id.data[i * 4 + 3] = m[i] * 0.35; }
    tg.putImageData(id, 0, 0);
    tinted = { key, c: t };
    return t;
  }

  /* ---------- pointer: the Before/after divider, and painting a Brush ---------- */
  function down(p: { x: number; y: number }, e: PointerEvent, zoom: number): boolean {
    if (split > 0 && Math.abs(p.x - split * W()) * zoom < 14) { dragSplit = true; return true; }
    const a = selected();
    if (a?.kind !== 'brush') return false;
    host.snap();
    painting = { id: a.id, last: [p.x, p.y], hide: e.button === 2 || e.altKey };
    dab(p.x, p.y);
    return true;
  }
  function move(p: { x: number; y: number }): boolean {
    if (dragSplit) { split = Math.min(0.98, Math.max(0.02, p.x / W())); host.repaint(); return true; }
    if (!painting) return false;
    dab(p.x, p.y);
    return true;
  }
  function up(): boolean {
    if (dragSplit) { dragSplit = false; return true; }
    if (!painting) return false;
    painting = null; host.changed();
    return true;
  }
  function dab(x: number, y: number): void {
    const id = painting!.id, m = maskCanvas(id), g = m.getContext('2d')!, s = host.brushSize() * 2;
    g.save();
    g.globalCompositeOperation = painting!.hide ? 'destination-out' : 'source-over';
    g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round'; g.lineWidth = s;
    g.shadowColor = '#fff'; g.shadowBlur = s / 3;
    g.beginPath(); g.moveTo(painting!.last[0], painting!.last[1]); g.lineTo(x, y); g.stroke();
    g.restore();
    painting!.last = [x, y];
    maskVer.set(id, (maskVer.get(id) ?? 0) + 1);
    dirty = true; host.repaint();
  }
  const wantsPointer = () => selected()?.kind === 'brush' || split > 0;

  /* ---------- the list ---------- */
  /* a frame turned on or off changes what fits on screen */
  let framed = false;
  function commit(): void {
    dirty = true; host.changed(); host.repaint();
    const now = !!frameOf(list);
    if (now !== framed) { framed = now; host.refit(); }
  }
  function add(kind: Adj['kind']): void {
    if (kind === 'lut') return void addLut();
    if (kind === 'auto') return auto();
    host.snap();
    const a: Adj = kind === 'brush' ? { id: adjId(), on: true, kind: 'brush', tune: { ...zeroTune(), exposure: 20 }, name: `area ${list.filter(x => x.kind === 'brush').length + 1}` } : newAdj(kind);
    list.push(a); sel = a.id;
    if (kind === 'brush') toast('Paint where it should apply');
    renderPanel(); commit();
  }
  /* a .cube file, read here: nothing is uploaded and the file itself is not kept, only its table */
  function addLut(): void {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.cube';
    inp.addEventListener('change', async () => {
      const f = inp.files?.[0];
      if (!f) return;
      if (f.size > 12 * 1024 * 1024) return toast('That file is too big for a colour table.', true);
      try {
        toast('Reading the colour table…');
        const lut = parseCube(await f.text(), f.name);
        host.snap();
        const a: Adj = { id: adjId(), on: true, kind: 'lut', lut, amount: 100 };
        list.push(a); sel = a.id;
        renderPanel(); commit();
        toast(`Added ${lut.name}`);
      } catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
    });
    inp.click();
  }
  function auto(): void {
    const ex = list.find(a => a.kind === 'auto');
    if (ex) { sel = ex.id; renderPanel(); return; }
    host.snap();
    const c = host.small(1024), d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const a = autoAdj(d, c.width, c.height);
    /* one frame at a time: the frame already chosen stays */
    const framed = a.frame && list.some(x => x.kind === 'frame');
    if (framed) a.frame = null;
    list.unshift(a); sel = a.id;
    toast(framed ? 'Auto: light and colour set, your frame kept' : a.screenshot ? 'Auto: framed as a screenshot' : 'Auto: light and colour set');
    renderPanel(); commit();
  }
  function setKind(kind: 'photo' | 'shot'): void {
    const i = list.findIndex(a => a.id === sel);
    if (i < 0 || list[i].kind !== 'auto') return;
    host.snap();
    const c = host.small(1024), d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const a = autoAdj(d, c.width, c.height, kind);
    if (list.some(x => x.kind === 'frame')) a.frame = null;
    a.id = list[i].id; a.amount = (list[i] as Extract<Adj, { kind: 'auto' }>).amount;
    list[i] = a;
    renderPanel(); commit();
  }

  /* ---------- Looks ---------- */
  let lookOn = '';
  /* the built-in looks and the saved ones, made safe (Settings is a file anyone can edit) */
  const allLooks = () => looksOf(settings.looks);
  const saved = (): Look[] => allLooks().filter(l => l.id.startsWith('u'));
  function applyLook(id: string): void {
    host.snap();
    list = list.filter(a => !a.look);
    const look = allLooks().find(l => l.id === id);
    if (look) {
      const at = list.filter(a => a.kind === 'auto').length;
      const fresh: Adj[] = cloneList(look.list).map(a => ({ ...a, id: adjId(), look: id }));
      /* a saved look with Auto works out Auto again for this picture */
      for (const [k, a] of fresh.entries()) if (a.kind === 'auto') {
        const c = host.small(1024), d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        fresh[k] = lookAuto(a, autoAdj(d, c.width, c.height));
      }
      list.splice(at, 0, ...fresh.filter(a => a.kind !== 'auto' || !list.some(x => x.kind === 'auto')));
    }
    lookOn = id; sel = null;
    renderPanel(); renderStrip(false); commit();
  }
  async function saveLook(): Promise<void> {
    const keep = list.filter(a => a.kind !== 'brush');
    if (!keep.length) return toast('Make some edits first, then save them as a look.');
    const name = await ask('Save look', 'Name', 'My look');
    if (!name) return;
    const look = { id: `u${Date.now().toString(36)}`, name: name.slice(0, 30), list: cloneList(keep).map(a => ({ ...a, look: undefined })) };
    await saveSettings({ looks: [...saved(), look] });
    lookOn = look.id;
    renderStrip(true);
    toast(`Saved look ${look.name}`);
  }
  function renderStrip(thumbs: boolean): void {
    const looks = [{ id: '', name: 'Original', list: [] as Adj[] }, ...allLooks()];
    if (thumbs || !strip.childElementCount) {
      strip.innerHTML = looks.map(l => `<button class="ed-look ${l.id === lookOn ? 'on' : ''}" data-look="${esc(l.id)}" aria-pressed="${l.id === lookOn}"><canvas width="96" height="60"></canvas><span>${esc(l.name)}</span></button>`).join('')
        + `<button class="ed-look add" data-look="+" aria-label="Save these edits as a look"><span class="ed-look-plus" aria-hidden="true">+</span><span>Save look</span></button>`;
      const small = host.small(160), scale = small.width / W();
      const cvs = strip.querySelectorAll<HTMLCanvasElement>('[data-look] canvas');
      for (const [i, l] of looks.entries()) {
        const cv = cvs[i];
        /* drawn at the small picture's own scale, so grain and sharpening look as they will */
        const out = render(small, small.width, small.height, l.list.filter(a => a.kind !== 'auto'), undefined, scale);
        const g = cv.getContext('2d')!, k = Math.max(96 / out.width, 60 / out.height);
        g.drawImage(out, (96 - out.width * k) / 2, (60 - out.height * k) / 2, out.width * k, out.height * k);
      }
    } else strip.querySelectorAll<HTMLElement>('[data-look]').forEach(b => { const on = b.dataset.look === lookOn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  }
  strip.addEventListener('click', e => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-look]')?.dataset.look;
    if (id === '+') return void saveLook();
    if (id !== undefined) applyLook(id);
  });

  /* ---------- the panel ---------- */
  function renderPanel(): void {
    queueMicrotask(() => host.panel?.());
    panel.innerHTML = adjustHtml(list, sel);
    drawHistogram(panel, bins);
    const a = selected();
    const cv = panel.querySelector<HTMLCanvasElement>('.ad-curve');
    if (cv && a?.kind === 'curves') {
      let began = false;
      curvesWidget(cv, () => a.curves[chan], (c: Curve, done) => {
        if (!began) { host.snap(); began = true; }
        a.curves[chan] = c; dirty = true; host.repaint();
        if (done) { began = false; host.changed(); }
      });
      panel.querySelectorAll<HTMLElement>('[data-act="chan"]').forEach(b => { const on = b.dataset.v === chan; b.classList.toggle('primary', on); b.setAttribute('aria-pressed', String(on)); });
    }
  }
  /* one undo step per slider drag (or per key press on it), not one per pixel moved */
  let gesture = false;
  panel.addEventListener('pointerdown', e => { if ((e.target as HTMLElement).matches('input[type=range]')) { host.snap(); gesture = true; } });
  panel.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.matches('input[type=range]') && !gesture && e.key.startsWith('Arrow') || t.matches('input[type=range]') && ['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) { host.snap(); gesture = true; }
    const row = t.closest<HTMLElement>('.ad-item');
    if (row && t.matches('.ad-pick')) {
      const i = list.findIndex(a => a.id === row.dataset.id);
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault(); e.stopPropagation();
        const j = i + (e.key === 'ArrowUp' ? -1 : 1);
        if (j < 0 || j >= list.length) return;
        host.snap(); [list[i], list[j]] = [list[j], list[i]];
        renderPanel(); commit();
        panel.querySelector<HTMLElement>(`[data-id="${list[j].id}"] .ad-pick`)?.focus();
      } else if (e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); remove(list[i].id); panel.querySelector<HTMLElement>('.ad-pick')?.focus(); }
    }
  });
  /* drag an edit by its grip to change the order (Alt+Up or Down does the same from the keyboard) */
  let moving: { from: number; to: number } | null = null;
  const rowsOf = () => [...panel.querySelectorAll<HTMLElement>('.ad-item')];
  panel.addEventListener('pointerdown', e => {
    const grip = (e.target as HTMLElement).closest('.ad-grip'), row = grip?.closest<HTMLElement>('.ad-item');
    if (!row || e.button !== 0) return;
    e.preventDefault();
    const from = list.findIndex(a => a.id === row.dataset.id);
    if (from < 0) return;
    moving = { from, to: from };
    addEventListener('keydown', escMove, true);
    panel.setPointerCapture(e.pointerId);
    row.classList.add('moving');
  });
  panel.addEventListener('pointermove', e => {
    if (!moving) return;
    const rows = rowsOf();
    /* its place once taken out of the list: how many of the other edits sit above the pointer */
    const to = rows.filter((r, i) => i !== moving!.from && e.clientY > r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2).length;
    moving.to = to;
    rows.forEach((r, i) => { r.classList.toggle('drop-above', i === to && to < moving!.from); r.classList.toggle('drop-below', i === to && to > moving!.from); });
  });
  /* Escape lets go without moving anything: listened for only while a drag is on */
  const escMove = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !moving) return;
    e.preventDefault(); e.stopPropagation();
    moving = null; removeEventListener('keydown', escMove, true);
    rowsOf().forEach(r => r.classList.remove('moving', 'drop-above', 'drop-below'));
  };
  const endMove = () => {
    removeEventListener('keydown', escMove, true);
    if (!moving) return;
    const { from, to } = moving;
    moving = null;
    if (from === to) { rowsOf().forEach(r => r.classList.remove('moving', 'drop-above', 'drop-below')); return; }
    host.snap();
    const [a] = list.splice(from, 1);
    list.splice(to, 0, a);
    renderPanel(); commit();
  };
  panel.addEventListener('pointerup', endMove);
  panel.addEventListener('pointercancel', endMove);
  panel.addEventListener('change', e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.act === 'add') { const v = t.value as Adj['kind']; t.value = ''; if (v) add(v); return; }
    if (t.matches('input[type=range]')) { gesture = false; host.changed(); return; }
    if (t.matches('input[type=checkbox]')) { host.snap(); setKey(t.dataset.k!, (t as HTMLInputElement).checked); host.changed(); }
  });
  panel.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (!t.matches('input[type=range]') || !t.dataset.k) return;
    if (!gesture) { host.snap(); gesture = true; }
    setKey(t.dataset.k, Number(t.value));
    const shown = panel.querySelector(`[data-val="${t.dataset.k}"]`);
    if (shown) { const v = Number(t.value), k = t.dataset.k; shown.textContent = t.hasAttribute('data-unit') ? (t.dataset.unit ? `${v}${t.dataset.unit}` : num(v)) : k === 'amount' || k.endsWith('.pad') ? `${v}%` : k.endsWith('.radius') ? String(v) : num(v); }
    if (t.dataset.k === 'amount' && selected()?.kind === 'auto') { const bar = panel.querySelector<HTMLElement>(`[data-id="${sel}"] .ad-amt i`); if (bar) bar.style.width = `${t.value}%`; }
  });
  function setKey(k: string, v: number | boolean | string): void {
    const a = selected();
    if (!a) return;
    const [scope, key] = k.includes('.') ? k.split('.') : ['', k];
    /* a number of the edit itself (Auto's strength, Details, Vignette, Grain, LUT) */
    if (!scope && key in a && typeof (a as unknown as Record<string, unknown>)[key] === 'number') (a as unknown as Record<string, number>)[key] = Number(v);
    else if (scope === 'tune' && 'tune' in a) (a.tune as unknown as Record<string, number>)[key] = Number(v);
    else if (scope === 'frame') { const f = a.kind === 'frame' ? a.frame : a.kind === 'auto' ? a.frame : null; if (f) (f as unknown as Record<string, unknown>)[key] = v; }
    dirty = true; host.repaint();
  }
  function remove(id: string): void {
    host.snap();
    list = list.filter(a => a.id !== id); masks.delete(id); scaledMasks.delete(id);
    if (sel === id) sel = null;
    if (!list.some(a => a.look)) lookOn = '';
    renderPanel(); renderStrip(false); commit();
  }
  panel.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-act]');
    if (!b) {
      const sw = t.closest<HTMLElement>('.ad-sw');
      if (sw) { host.snap(); setKey(sw.dataset.k!, sw.dataset.v!); renderPanel(); host.changed(); }
      return;
    }
    const id = b.closest<HTMLElement>('.ad-item')?.dataset.id;
    const act = b.dataset.act;
    if (act === 'pick' && id) { sel = sel === id ? null : id; renderPanel(); host.repaint(); panel.querySelector<HTMLElement>(`[data-id="${id}"] .ad-pick`)?.focus(); }
    if (act === 'eye' && id) { host.snap(); const a = list.find(x => x.id === id)!; a.on = !a.on; renderPanel(); commit(); }
    if (act === 'del' && id) remove(id);
    if (act === 'kind') setKind(b.dataset.v as 'photo' | 'shot');
    if (act === 'chan') { chan = b.dataset.v as typeof chan; renderPanel(); }
    if (act === 'reset') {
      const a = selected();
      if (!a) return;
      host.snap();
      if (a.kind === 'tune' || a.kind === 'brush') a.tune = zeroTune();
      if (a.kind === 'curves') a.curves = flatCurves();
      if (a.kind === 'frame') a.frame = { ...FRAME_DEFAULT };
      if (a.kind === 'auto') a.amount = 80;
      if (a.kind === 'details' || a.kind === 'vignette' || a.kind === 'grain') Object.assign(a, { ...newAdj(a.kind), id: a.id, on: a.on, look: a.look });
      if (a.kind === 'lut') a.amount = 100;
      if (a.kind === 'brush') { masks.delete(a.id); scaledMasks.delete(a.id); maskVer.set(a.id, (maskVer.get(a.id) ?? 0) + 1); }
      renderPanel(); commit();
    }
  });

  return {
    active, draw, down, move, up, wantsPointer, auto, renderPanel, renderStrip,
    /** What is shown, in picture coordinates: larger than the picture when a frame is on. */
    bounds(): { x: number; y: number; w: number; h: number } {
      const f = frameOf(list);
      if (!f) return { x: 0, y: 0, w: W(), h: H() };
      const b = frameBox(W(), H(), f);
      return { x: -b.x, y: -b.y, w: b.w, h: b.h };
    },
    /** Something in the layers changed: draw the edits again. */
    invalidate(): void { dirty = true; },
    toggleSplit(): boolean { split = split > 0 ? 0 : 0.5; host.repaint(); return split > 0; },
    hold(on: boolean): void { if (holdBefore !== on) { holdBefore = on; host.repaint(); } },
    /** An Adjust brush is being painted: its size counts. */
    brushOn: (): boolean => selected()?.kind === 'brush',
    deselectBrush(): void { if (selected()?.kind === 'brush') { sel = null; renderPanel(); host.repaint(); } },
    /** The picture at full size with every edit, for Save and Copy. */
    output(full: HTMLCanvasElement): HTMLCanvasElement | OffscreenCanvas {
      if (!list.some(a => a.on)) return full;
      return render(full, full.width, full.height, list, a => maskAt(a, full.width, full.height));
    },
    /** For undo: the list and masks as they are now, and putting a kept state back. */
    state: () => ({ list, masks }),
    /** The picture was cropped, resized or turned: each Brush mask goes the same way (`fn` gets the mask at the old
     *  picture size and returns it at the new one). */
    reshape(fn: (m: HTMLCanvasElement) => HTMLCanvasElement): void {
      for (const [k, m] of masks) { masks.set(k, fn(m)); maskVer.set(k, (maskVer.get(k) ?? 0) + 1); }
      scaledMasks.clear(); dirty = true;
    },
    /** Undo of a crop or turn: the masks as they were with it. */
    putMasks(kept: Map<string, HTMLCanvasElement>): void {
      masks.clear(); scaledMasks.clear(); for (const [k, v] of kept) { masks.set(k, v); maskVer.set(k, (maskVer.get(k) ?? 0) + 1); }
      dirty = true;
    },
    restore(json: string, kept: Map<string, HTMLCanvasElement>): void {
      list = sanitizeList(JSON.parse(json));
      masks.clear(); scaledMasks.clear(); for (const [k, v] of kept) masks.set(k, v);
      for (const k of masks.keys()) maskVer.set(k, (maskVer.get(k) ?? 0) + 1);
      if (!list.some(a => a.id === sel)) sel = null;
      renderPanel(); dirty = true; host.repaint();
    },
    /** Kept for recovery: the list, and each Brush mask as a small PNG. */
    async save(): Promise<{ list: Adj[]; masks: Record<string, string> }> {
      const out: Record<string, string> = {};
      for (const [id, c] of masks) out[id] = c.toDataURL('image/png');
      return { list: cloneList(list), masks: out };
    },
    async load(v: { list?: unknown; masks?: Record<string, string> } | undefined): Promise<void> {
      if (!v) return;
      list = sanitizeList(v.list);
      for (const [id, url] of Object.entries(v.masks ?? {})) {
        if (!/^data:image\/png;base64,/.test(url)) continue;
        const img = new Image(); img.src = url;
        await img.decode().catch(() => undefined);
        const m = maskCanvas(id); m.getContext('2d')!.drawImage(img, 0, 0, W(), H());
      }
      renderPanel(); dirty = true;
    },
  };
}
