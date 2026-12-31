// Screen video, no sound: pick a screen or window, pick the frame (free, reel, square or wide), count down, record,
// pause when needed, stop. Pieces go straight to a file each second, so long takes don't fill memory. MP4 where
// WebView2 can, otherwise WebM. Windows shows its own "sharing" border the whole time. On Linux ffmpeg records (record.rs):
// the picking, the countdown and the bar are the same.
import { zoned } from '../core/time';
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { dialog, esc } from '../ui/dom';
import { linux } from '../core/os';

type Box = { x: number; y: number; w: number; h: number };
type Frame = 'free' | 'reel' | 'square' | 'wide';
const RATIO: Record<Frame, number> = { free: 0, reel: 9 / 16, square: 1, wide: 16 / 9 };
const FRAMES: [Frame, string][] = [['free', 'Free'], ['reel', 'Reel 9:16'], ['square', 'Square 1:1'], ['wide', 'Wide 16:9']];

let rec: { state: string; stop: () => void } | null = null;
/* from the click on Record until the video is saved: a second click can't start a second take */
let busy = false;

export async function recordClip(): Promise<void> {
  if (rec) { if (rec.state !== 'inactive') rec.stop(); return; }
  if (busy) return;
  if (linux) {
    busy = true;
    try { await takeLinux(); } catch (e) { toast(errText(e), true); } finally { busy = false; }
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) return toast('Screen recording is not available on this PC.', true);
  busy = true;
  try { await take(); } finally { busy = false; }
}

async function take(): Promise<void> {
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60, cursor: 'always' } as MediaTrackConstraints, audio: false }); }
  /* cancelled in Windows' picker: nothing to say; anything else is said, or the tile seemed to do nothing */
  catch (e) { if ((e as DOMException)?.name !== 'NotAllowedError') toast(`The screen could not be recorded: ${(e as Error)?.message || e}`, true); return; }
  const src = stream.getVideoTracks()[0];
  const stopAll = () => stream.getTracks().forEach(t => t.stop());
  let pick: Awaited<ReturnType<typeof pickArea>>;
  try { pick = await pickArea(stream); } catch (e) { stopAll(); throw e; }
  /* Windows' "Stop sharing" during the picker or the countdown ends the take before it starts */
  if (!pick || src.readyState !== 'live') { stopAll(); return; }
  const cropped = crop(stream, pick.box, pick.fps);
  if (!(await countdown(src)) || src.readyState !== 'live') { cropped.stop(); stopAll(); return; }
  const s = src.getSettings();
  const size = pick.box ? { w: pick.box.w & ~1, h: pick.box.h & ~1 } : { w: s.width ?? 1920, h: s.height ?? 1080 };
  await record(stream, cropped, size);
}

/** The same on Linux: pick a monitor when there are more, pick the part on a picture of it, count down, record. */
async function takeLinux(): Promise<void> {
  const screens = await api.recScreens();
  let on = screens.find(s => s.primary) ?? screens[0];
  if (!on) throw new Error('No monitor answered.');
  if (screens.length > 1) {
    const r = await dialog('Which screen?', '', [['', 'Cancel'], ...screens.map((s, i): [string, string, string?] => [String(s.m), `${i + 1}: ${s.w} × ${s.h}`, s.m === on.m ? 'primary' : undefined])]);
    if (!r?.value) return;
    on = screens.find(s => String(s.m) === r.value) ?? on;
  }
  const url = URL.createObjectURL(new Blob([await api.recStill(on.m) as BlobPart], { type: 'image/jpeg' }));
  const img = new Image();
  let pick: Awaited<ReturnType<typeof pickOn>>;
  try { img.src = url; await img.decode(); const wins = await api.recWindows(on.m).catch(() => []); pick = await pickOn(img, img.naturalWidth, img.naturalHeight, wins.map(([x, y, w, h]) => ({ x, y, w, h }))); } finally { URL.revokeObjectURL(url); }
  if (!pick || !(await countdown())) return;
  const b = pick.box ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  await api.recStart(on.m, b, pick.fps);
  await new Promise<void>(done => {
    let over = false, was = Promise.resolve();
    const state = { state: 'recording', stop: () => void stop() };
    const bar = recBar({ w: b.w & ~1, h: b.h & ~1 }, () => state.state === 'recording', state.stop, async () => {
      const go = state.state !== 'recording';
      state.state = go ? 'recording' : 'paused';
      /* one after the other, and one that failed doesn't hold up the next */
      const mine = was.catch(() => undefined).then(() => (go ? api.recResume() : api.recPause()));
      was = mine;
      try { await mine; } catch (e) { if (!over) { toast(errText(e), true); void stop(); } }
      return state.state === 'recording';
    });
    rec = state;
    /* one that ended by itself (a full disk, a monitor gone) is said and saved */
    const look = setInterval(() => { if (state.state === 'recording') void was.catch(() => undefined).then(() => (state.state === 'recording' ? api.recLook() : 0)).catch(e => { toast(errText(e), true); void stop(); }); }, 2000);
    const stop = async () => {
      if (over) return;
      over = true; state.state = 'inactive';
      clearInterval(look); bar();
      try {
        await was.catch(() => undefined);
        await api.recStop();
        const saved = await api.clipFinish(`video ${zoned(Date.now()).slice(0, 16).replace(/[ :]/g, '-')}`);
        toast(saved.kept ? `Kept in ${saved.path}` : 'Video saved');
      } catch (e) { toast(errText(e), true); }
      finally { rec = null; done(); }
    };
  });
}

/** The bar while recording: the time, Pause and Stop. Returns what takes it away. */
function recBar(size: { w: number; h: number }, running: () => boolean, stop: () => void, pause: () => boolean | Promise<boolean>): () => void {
  const bar = document.createElement('div');
  bar.className = 'recbar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span class="dot"></span><b aria-live="off">0:00</b><span class="sz">${esc(`${size.w} × ${size.h}`)}</span>
    <button class="btn" data-r="pause" title="Pause" aria-label="Pause">${icons.pause}</button>
    <button class="btn primary" data-r="stop">${icons.stop} Stop</button>`;
  document.body.append(bar);
  bar.querySelector<HTMLButtonElement>('[data-r="stop"]')!.focus();
  let shown = 0, last = Date.now();
  const tick = setInterval(() => {
    if (running()) shown += Date.now() - last;
    last = Date.now();
    const sec = Math.floor(shown / 1000), hh = Math.floor(sec / 3600), mm = Math.floor(sec / 60) % 60, ss = String(sec % 60).padStart(2, '0');
    bar.querySelector('b')!.textContent = hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  }, 250);
  bar.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]')?.dataset.r;
    if (b === 'stop') stop();
    if (b === 'pause') {
      const pb = bar.querySelector<HTMLElement>('[data-r="pause"]')!, on = await pause();
      bar.classList.toggle('paused', !on);
      pb.innerHTML = on ? icons.pause : icons.play;
      pb.title = on ? 'Pause' : 'Resume';
      pb.setAttribute('aria-label', pb.title);
    }
  });
  return () => { clearInterval(tick); bar.remove(); };
}

/** The part of the picture to keep, as its own video track. Frames are cropped as they arrive, so the video keeps going
 *  while Studio is minimised. Older engines fall back to drawing on a canvas. */
function crop(stream: MediaStream, box: Box | undefined, fps: number): { stream: MediaStream; stop: () => void } {
  const src = stream.getVideoTracks()[0];
  void src.applyConstraints({ frameRate: fps }).catch(() => undefined);
  if (!box) return { stream, stop: () => undefined };
  const w = box.w & ~1, h = box.h & ~1, x = box.x & ~1, y = box.y & ~1;
  const W = window as unknown as { MediaStreamTrackProcessor?: new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
    MediaStreamTrackGenerator?: new (o: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> } };
  if (W.MediaStreamTrackProcessor && W.MediaStreamTrackGenerator) {
    const proc = new W.MediaStreamTrackProcessor({ track: src });
    const gen = new W.MediaStreamTrackGenerator({ kind: 'video' });
    const ctrl = new AbortController();
    /* each frame is drawn into a frame-sized canvas: cropping by visibleRect alone leaves encoders repeating frame one */
    const oc = new OffscreenCanvas(w, h), og = oc.getContext('2d')!;
    void proc.readable.pipeThrough(new TransformStream<VideoFrame, VideoFrame>({
      transform(frame, out) {
        try {
          og.drawImage(frame, x, y, w, h, 0, 0, w, h);
          out.enqueue(new VideoFrame(oc, { timestamp: frame.timestamp }));
        } finally { frame.close(); }
      },
    })).pipeTo(gen.writable, { signal: ctrl.signal }).catch(() => undefined);
    return { stream: new MediaStream([gen]), stop: () => { ctrl.abort(); gen.stop(); } };
  }
  const v = document.createElement('video'); v.srcObject = stream; v.muted = true; void v.play();
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const t = setInterval(() => g.drawImage(v, x, y, w, h, 0, 0, w, h), 1000 / fps);
  return { stream: c.captureStream(fps), stop: () => clearInterval(t) };
}

/** 3, 2, 1 in the middle of Studio, so the first second of the video is not the click on Record. Esc cancels. */
function countdown(src?: MediaStreamTrack): Promise<boolean> {
  return new Promise(res => {
    const el = document.createElement('div');
    el.className = 'countdown';
    document.body.append(el);
    let n = 3;
    const show = () => { el.textContent = String(n); };
    show();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(false); };
    const t = setInterval(() => { n--; if (n === 0) end(true); else show(); }, 1000);
    const end = (go: boolean) => { clearInterval(t); el.remove(); removeEventListener('keydown', key); src?.removeEventListener('ended', stopped); res(go); };
    const stopped = () => end(false);
    src?.addEventListener('ended', stopped);
    addEventListener('keydown', key);
  });
}

/** Records until Stop, the end of sharing, or a write failure. Whatever was written is always offered for saving. */
async function record(source: MediaStream, cropped: { stream: MediaStream; stop: () => void }, size: { w: number; h: number }): Promise<void> {
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
  const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const { w: width, h: height } = size;
  const bits = Math.min(16_000_000, Math.max(4_000_000, Math.round((width * height) / (1920 * 1080) * 10_000_000)));
  const stopAll = () => { cropped.stop(); source.getTracks().forEach(t => t.stop()); };
  try { await api.clipBegin(ext); } catch (e) { stopAll(); return toast(errText(e), true); }
  let r: MediaRecorder;
  try { r = new MediaRecorder(cropped.stream, { mimeType: type, videoBitsPerSecond: bits }); r.start(1000); }
  catch (e) { stopAll(); await api.clipAbort().catch(() => undefined); return toast(`Recording could not start: ${errText(e)}`, true); }
  rec = r;
  let writing: Promise<void> = Promise.resolve(), failed = '', wrote = 0;
  r.ondataavailable = e => {
    if (!e.data.size) return;
    const piece = e.data;
    writing = writing.then(async () => {
      if (failed) return;
      try { await api.clipAppend(new Uint8Array(await piece.arrayBuffer())); wrote++; }
      catch (err) { failed = errText(err); if (r.state !== 'inactive') r.stop(); }
    });
  };
  const bar = recBar({ w: width, h: height }, () => r.state === 'recording', () => { if (r.state !== 'inactive') r.stop(); }, () => {
    if (r.state === 'recording') r.pause(); else if (r.state === 'paused') r.resume();
    return r.state !== 'paused';
  });
  source.getVideoTracks()[0].addEventListener('ended', () => { if (r.state !== 'inactive') r.stop(); });
  await new Promise<void>(done => {
    r.onstop = async () => {
      bar(); stopAll();
      rec = null;
      /* whatever happens below, the recorder is free again afterwards */
      try {
        await writing;
        if (failed) toast(failed, true);
        if (!wrote) { await api.clipAbort().catch(() => undefined); return; }
        const saved = await api.clipFinish(`video ${zoned(Date.now()).slice(0, 16).replace(/[ :]/g, '-')}`);
        toast(saved.kept ? `Kept in ${saved.path}` : 'Video saved');
      } catch (e) { toast(errText(e), true); }
      finally { done(); }
    };
  });
}

/** The first frame, full window: choose a frame shape and drag the part to record. Resolves with the box (video
 *  pixels; undefined for the whole picture) and the frame rate, or null when cancelled. */
async function pickArea(stream: MediaStream): Promise<{ box: Box | undefined; fps: number } | null> {
  const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play();
  await new Promise(r => setTimeout(r, 200));
  return pickOn(v, v.videoWidth, v.videoHeight).finally(() => { v.srcObject = null; });
}

/** `wins`: windows on it, the top one first; a click on one picks it. */
function pickOn(v: CanvasImageSource, vw: number, vh: number, wins: Box[] = []): Promise<{ box: Box | undefined; fps: number } | null> {
  return new Promise(res => {
    const back = document.createElement('div');
    back.className = 'viewer';
    back.innerHTML = `<div class="clip-pick">
      <div class="row">${FRAMES.map(([f, l]) => `<button class="chip ${f === 'free' ? 'on' : ''}" data-f="${f}">${l}</button>`).join('')}
        <span class="spacer"></span>
        <select class="fps" aria-label="Frames per second"><option value="30">30 fps</option><option value="60">60 fps</option></select></div>
      <div style="position:relative"><canvas></canvas><div class="box"></div></div>
      <div class="row"><span class="hint">Drag the part to record${wins.length ? ', click a window' : ''}, or use the arrows (Ctrl+arrows: size). No sound.</span><span class="spacer"></span>
        <button class="btn" data-v="cancel">Cancel</button><button class="btn primary" data-v="ok">${icons.record} Record</button></div></div>`;
    document.body.append(back);
    const c = back.querySelector('canvas')!; c.width = vw; c.height = vh; c.getContext('2d')!.drawImage(v, 0, 0);
    const boxEl = back.querySelector<HTMLElement>('.box')!;
    let frame: Frame = 'free', a: [number, number] | null = null, sel: Box | undefined;
    const k = () => vw / c.getBoundingClientRect().width;
    /* the biggest box of the chosen shape, centred: what "the whole picture" means for a reel or a square */
    const whole = (): Box | undefined => {
      const r = RATIO[frame];
      if (!r) return undefined;
      const w = Math.min(vw, Math.round(vh * r)), h = Math.min(vh, Math.round(vw / r));
      return { x: Math.round((vw - w) / 2), y: Math.round((vh - h) / 2), w, h };
    };
    const draw = (b: Box | undefined) => {
      if (!b) { boxEl.style.display = 'none'; return; }
      const s = 1 / k();
      Object.assign(boxEl.style, { display: 'block', left: `${b.x * s}px`, top: `${b.y * s}px`, width: `${b.w * s}px`, height: `${b.h * s}px` });
    };
    const setFrame = (f: Frame) => {
      frame = f;
      back.querySelectorAll<HTMLElement>('[data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === f));
      sel = whole(); draw(sel);
    };
    c.onpointerdown = e => { const r = c.getBoundingClientRect(); a = [(e.clientX - r.left) * k(), (e.clientY - r.top) * k()]; c.setPointerCapture(e.pointerId); };
    c.onpointermove = e => {
      if (!a) return;
      const r = c.getBoundingClientRect();
      /* the pointer is kept inside the picture first, so a drag past an edge stops at the edge */
      const bx0 = Math.max(0, Math.min(vw, (e.clientX - r.left) * k())), by0 = Math.max(0, Math.min(vh, (e.clientY - r.top) * k()));
      const sx = Math.sign(bx0 - a[0] || 1), sy = Math.sign(by0 - a[1] || 1);
      let w = Math.abs(bx0 - a[0]), h = Math.abs(by0 - a[1]);
      const ratio = RATIO[frame];
      if (ratio) {
        if (w / Math.max(h, 1) > ratio) w = h * ratio; else h = w / ratio;
        /* still keep the shape if the room in that direction runs out */
        const roomW = sx > 0 ? vw - a[0] : a[0], roomH = sy > 0 ? vh - a[1] : a[1];
        const f = Math.min(1, roomW / Math.max(w, 1), roomH / Math.max(h, 1));
        w *= f; h *= f;
      }
      const x = sx > 0 ? a[0] : a[0] - w, y = sy > 0 ? a[1] : a[1] - h;
      sel = w > 16 && h > 16 ? { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : whole();
      draw(sel);
    };
    c.onpointerup = e => {
      const at = a, r = c.getBoundingClientRect();
      a = null;
      if (!at || RATIO[frame] || Math.hypot((e.clientX - r.left) * k() - at[0], (e.clientY - r.top) * k() - at[1]) > 6) return;
      const win = wins.find(q => at[0] >= q.x && at[1] >= q.y && at[0] < q.x + q.w && at[1] < q.y + q.h);
      if (win) { sel = win; draw(sel); }
    };
    const fps = () => Number(back.querySelector<HTMLSelectElement>('.fps')!.value);
    const done = (go: boolean) => { back.remove(); removeEventListener('keydown', key); res(go ? { box: sel, fps: fps() } : null); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') done(false);
      /* Enter on a focused button or list presses that, not Record */
      if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button,select')) done(true);
      /* without a mouse: arrows move the box, Ctrl+arrows resize it (the shape is kept), Shift goes faster */
      if (e.key.startsWith('Arrow') && !(e.target as HTMLElement).closest('select')) {
        e.preventDefault();
        const step = e.shiftKey ? 64 : 16, ratio = RATIO[frame];
        const b = sel ?? whole() ?? { x: Math.round(vw / 4), y: Math.round(vh / 4), w: Math.round(vw / 2), h: Math.round(vh / 2) };
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        let { x, y, w, h } = b;
        if (e.ctrlKey) {
          w = Math.max(32, Math.min(vw - x, w + (dx || (ratio ? dy * ratio : 0))));
          h = ratio ? Math.round(w / ratio) : Math.max(32, Math.min(vh - y, h + dy));
          if (y + h > vh) { h = vh - y; if (ratio) w = Math.round(h * ratio); }
        } else { x = Math.max(0, Math.min(vw - w, x + dx)); y = Math.max(0, Math.min(vh - h, y + dy)); }
        sel = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
        draw(sel);
      }
    };
    addEventListener('keydown', key);
    back.querySelector<HTMLElement>('[data-v="ok"]')!.focus();
    back.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      const f = t.closest<HTMLElement>('[data-f]')?.dataset.f as Frame | undefined;
      if (f) return setFrame(f);
      const b = t.closest<HTMLElement>('[data-v]')?.dataset.v;
      if (b === 'cancel') done(false);
      if (b === 'ok') done(true);
    });
  });
}
