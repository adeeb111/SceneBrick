// Quick view: one picture from the PC in a small window of its own. The picture is an <img>, so Windows decodes it
// on the graphics card, and zoom and pan only move it (nothing is redrawn). The pictures either side are read ahead
// for instant flips; only those three are held. Keys: ← → next, wheel or + − zoom, double-click fit / actual size,
// R turn (view only), Ctrl+C copy, E edit, Delete to the Recycle Bin, F11 full screen, Esc close.
import { os } from '../core/os';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';

export async function viewer(): Promise<void> {
  document.body.className = 'viewer-win';
  const win = getCurrentWindow();
  document.body.innerHTML = `<div class="vw-stage"><img class="vw-img" alt="" draggable="false"><p class="vw-msg" hidden></p></div>
    <div class="vw-bar" role="toolbar" aria-label="Picture">
      <button data-a="prev" title="Previous (←)" aria-label="Previous">${icons.prev}</button>
      <span class="vw-pos"></span>
      <button data-a="next" title="Next (→)" aria-label="Next">${icons.next}</button>
      <span class="sep"></span>
      <button data-a="fit" title="Fit or actual size (double-click)" aria-label="Fit or actual size">${icons.fit}</button>
      <button data-a="turn" title="Turn (R): view only" aria-label="Turn">${icons.turn}</button>
      <button data-a="copy" title="Copy (Ctrl+C)" aria-label="Copy">${icons.copy}</button>
      <button data-a="text" title="Copy the text in it (T)" aria-label="Copy the text in it">${icons.ocr}</button>
      <button data-a="edit" title="Edit (E)" aria-label="Edit" class="primary">${icons.edit}</button>
      <button data-a="del" title="${os('Move to the Recycle Bin', 'Move to the Trash')} (Delete)" aria-label="${os('Move to the Recycle Bin', 'Move to the Trash')}">${icons.trash}</button>
      <span class="vw-info"></span>
    </div>
    <div class="vw-ask" hidden><span>${os('Move to the Recycle Bin', 'Move to the Trash')}?</span><label><input type="checkbox" class="vw-noask"> Don't ask again</label>
      <button data-a="yes" class="primary">${icons.trash} Delete</button><button data-a="no">Cancel</button></div>`;
  const img = document.querySelector<HTMLImageElement>('.vw-img')!, stage = document.querySelector<HTMLElement>('.vw-stage')!;
  const msg = document.querySelector<HTMLElement>('.vw-msg')!, bar = document.querySelector<HTMLElement>('.vw-bar')!;
  const ask = document.querySelector<HTMLElement>('.vw-ask')!;
  const store = (k: string, v?: string) => { try { if (v !== undefined) localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };

  let path = '', list: string[] = [], asked = 0;
  /* the picture shown and its neighbours, as object URLs; anything else is let go */
  const urls = new Map<string, Promise<string>>();
  const load = (p: string) => {
    let u = urls.get(p);
    if (!u) { u = api.viewRead(p).then(b => URL.createObjectURL(new Blob([b as BlobPart]))); urls.set(p, u); u.catch(() => urls.delete(p)); }
    return u;
  };
  const keepOnly = (keep: string[]) => {
    for (const [p, u] of urls) if (!keep.includes(p)) { urls.delete(p); void u.then(URL.revokeObjectURL, () => undefined); }
  };

  /* view: zoom 0 = fit the window */
  let zoom = 0, turn = 0, px = 0, py = 0;
  const fitScale = () => {
    const sw = stage.clientWidth, sh = stage.clientHeight, side = turn % 180 !== 0;
    const w = side ? img.naturalHeight : img.naturalWidth, h = side ? img.naturalWidth : img.naturalHeight;
    return w && h ? Math.min(1, sw / w, sh / h) : 1;
  };
  const place = () => {
    const k = zoom || fitScale();
    if (!zoom) { px = 0; py = 0; }
    img.style.transform = `translate(-50%, -50%) translate(${px}px, ${py}px) rotate(${turn}deg) scale(${k})`;
    stage.classList.toggle('zoomed', !!zoom);
  };

  async function show(p: string, from = 0): Promise<void> {
    path = p; zoom = 0; turn = 0;
    msg.hidden = true;
    const name = p.split(/[\\/]/).pop() ?? p;
    void win.setTitle(name);
    try {
      const u = await load(p);
      if (path !== p) return;
      img.src = u;
      await img.decode();
      if (path !== p) return;
      img.hidden = false;
      place();
      document.querySelector('.vw-info')!.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
      /* how long from the double-click to a picture on screen: kept here only, shown in Settings */
      if (from) { const ms = Date.now() - from, l = JSON.parse(store('view.speed') ?? '[]') as number[]; if (ms > 0 && ms < 60_000) store('view.speed', JSON.stringify([...l, ms].slice(-200))); }
    } catch (e) {
      if (path !== p) return;
      img.hidden = true; img.removeAttribute('src');
      msg.hidden = false; msg.textContent = `${name} can't be shown. ${errText(e)}`;
      document.querySelector('.vw-info')!.textContent = '';
    }
    await neighbours();
  }

  async function neighbours(): Promise<void> {
    if (!list.length) list = await api.startSiblings(path).catch(() => [path]);
    if (!list.includes(path)) list = [path, ...list];
    const i = list.indexOf(path), n = list.length;
    document.querySelector('.vw-pos')!.textContent = n > 1 ? `${i + 1} of ${n}` : '';
    const near = n > 1 ? [list[(i + 1) % n], list[(i - 1 + n) % n]] : [];
    keepOnly([path, ...near]);
    for (const p of near) void load(p).catch(() => undefined);
  }

  const step = (d: number) => { if (list.length > 1) { const i = list.indexOf(path); void show(list[(i + d + list.length) % list.length]); } };

  async function copy(): Promise<void> {
    /* a picture that could not be shown has nothing to copy: said plainly, not as the browser's words */
    if (img.hidden || !img.naturalWidth || !img.naturalHeight) { toast('Nothing to copy.', true); return; }
    try {
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      c.getContext('2d')!.drawImage(img, 0, 0);
      const blob = c.convertToBlob({ type: 'image/png' });
      blob.catch(() => undefined);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('Copied');
    } catch (e) { toast(errText(e), true); }
  }

  /* the text in the picture, read here on this PC (the reader loads only the first time) */
  let reading = false;
  async function copyText(): Promise<void> {
    if (reading || img.hidden) return;
    reading = true;
    toast('Reading…');
    try {
      const { readWords, toCheck, wordsToText, worthCopying } = await import('../core/ocr');
      const s = await api.settings().catch(() => null);
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      c.getContext('2d')!.drawImage(img, 0, 0);
      const words = worthCopying(await readWords(c, s?.ocr_lang || 'eng', 0)), text = wordsToText(words);
      if (!text.trim()) return toast('No text found here.');
      await navigator.clipboard.writeText(text);
      toast(`${text.split(/\s+/).length} words copied${toCheck(words)}`);
    } catch (e) { toast(errText(e), true); }
    finally { reading = false; }
  }

  async function remove(): Promise<void> {
    ask.hidden = true;
    const gone = path;
    try { await api.viewTrash(gone); } catch (e) { return toast(errText(e), true); }
    toast(os('Moved to the Recycle Bin', 'Moved to the Trash'));
    const i = list.indexOf(gone);
    list = list.filter(p => p !== gone);
    void urls.get(gone)?.then(URL.revokeObjectURL, () => undefined);
    urls.delete(gone);
    if (!list.length) return void win.close();
    void show(list[Math.min(i, list.length - 1)]);
  }
  const askDelete = () => {
    if (store('view.noask') === '1') return void remove();
    ask.hidden = false;
    ask.querySelector<HTMLButtonElement>('[data-a="yes"]')!.focus();
  };

  const act = (a: string) => {
    if (a === 'prev') step(-1);
    if (a === 'next') step(1);
    if (a === 'fit') { zoom = zoom ? 0 : 1; place(); }
    if (a === 'turn') { turn = (turn + 90) % 360; place(); }
    if (a === 'copy') void copy();
    if (a === 'text') void copyText();
    if (a === 'edit') void api.viewEdit(path).catch(e => toast(errText(e), true));
    if (a === 'del') askDelete();
    if (a === 'yes') { if (ask.querySelector<HTMLInputElement>('.vw-noask')!.checked) store('view.noask', '1'); void remove(); }
    if (a === 'no') ask.hidden = true;
  };
  document.body.addEventListener('click', e => { const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a; if (a) act(a); });

  addEventListener('keydown', e => {
    if (!ask.hidden) {
      if (e.key === 'Escape') ask.hidden = true;
      /* Enter answers Delete even when the box or Cancel has the focus... unless Cancel is the one pressed */
      if (e.key === 'Enter' && !(document.activeElement as HTMLElement | null)?.matches('[data-a="no"]')) { e.preventDefault(); act('yes'); }
      return;
    }
    const k = e.key.toLowerCase();
    /* Space presses the button it is on */
    if (k === ' ' && (e.target as HTMLElement).closest?.('button')) return;
    if (k === 'arrowright' || k === 'pagedown' || k === ' ') { e.preventDefault(); step(1); }
    else if (k === 'arrowleft' || k === 'pageup') { e.preventDefault(); step(-1); }
    else if (k === 'home' && list.length) void show(list[0]);
    else if (k === 'end' && list.length) void show(list[list.length - 1]);
    else if (e.ctrlKey && k === 'c') { e.preventDefault(); void copy(); }
    else if (k === 'e' && !e.ctrlKey) act('edit');
    else if (k === 'r' && !e.ctrlKey) act('turn');
    else if (k === 't' && !e.ctrlKey) act('text');
    else if (k === 'delete') askDelete();
    else if (k === '0') { zoom = 0; place(); }
    else if (k === '1') { zoom = 1; place(); }
    else if (k === '+' || k === '=') { zoom = Math.min(16, (zoom || fitScale()) * 1.25); place(); }
    else if (k === '-') { zoom = Math.max(0.05, (zoom || fitScale()) / 1.25); place(); }
    else if (k === 'f11') { e.preventDefault(); void win.isFullscreen().then(f => win.setFullscreen(!f)); }
    else if (k === 'escape') void win.isFullscreen().then(f => (f ? win.setFullscreen(false) : win.close()));
  });

  /* wheel zoom about the mouse; drag to pan when zoomed */
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const was = zoom || fitScale(), k = Math.max(0.05, Math.min(16, was * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const r = stage.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
    px = mx - (mx - px) * (k / was); py = my - (my - py) * (k / was);
    zoom = k; place();
  }, { passive: false });
  let drag: { x: number; y: number; px: number; py: number } | null = null;
  /* at fit size, dragging the picture takes the file to another app or a folder; it starts only once the mouse has
     moved, so a click or a double-click never starts one (a drag that starts after the button is up drops at once) */
  let out: { x: number; y: number } | null = null;
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (zoom) { drag = { x: e.clientX, y: e.clientY, px, py }; stage.setPointerCapture(e.pointerId); return; }
    if (e.target === img && path) { e.preventDefault(); out = { x: e.clientX, y: e.clientY }; }
  });
  stage.addEventListener('pointermove', e => {
    if (drag) { px = drag.px + e.clientX - drag.x; py = drag.py + e.clientY - drag.y; place(); return; }
    if (out && (e.buttons & 1) && Math.hypot(e.clientX - out.x, e.clientY - out.y) > 5) {
      out = null;
      void api.dragFile(path).catch(err => toast(errText(err), true));
    }
  });
  stage.addEventListener('pointerup', () => { drag = null; out = null; });
  /* a file dropped here is never opened as a page */
  for (const t of ['dragover', 'drop']) addEventListener(t, e => e.preventDefault());
  stage.addEventListener('dblclick', () => act('fit'));
  addEventListener('resize', () => { if (!zoom) place(); });

  /* the bar shows while the mouse moves and hides 2 s after it stops (no fade) */
  let idle: ReturnType<typeof setTimeout> | undefined;
  const wake = () => { bar.classList.remove('off'); clearTimeout(idle); idle = setTimeout(() => { if (!bar.matches(':hover') && !bar.contains(document.activeElement)) bar.classList.add('off'); }, 2000); };
  addEventListener('pointermove', wake); addEventListener('keydown', wake); wake();

  /* the same window shows the next picture opened from Windows */
  /* the same window shows the next picture opened from Windows; the picture waits in the app, so one opened while this
     page was still loading is not lost. Reopening reads it again: it may have changed on disk. */
  const take = async () => {
    const t = await api.viewTake().catch(() => null);
    if (!t) return false;
    list = []; keepOnly([]); asked = t[1];
    await show(t[0], asked);
    return true;
  };
  await listen('view-open', () => void take());
  if (!await take() && !path) { msg.hidden = false; msg.textContent = 'No picture to show.'; }
}
