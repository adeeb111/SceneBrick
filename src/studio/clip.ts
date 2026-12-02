// Screen video, no sound: pick a screen or window, pick the frame (free, reel, square or wide), count down, record,
// pause when needed, stop. Pieces go straight to a file each second, so long takes don't fill memory. MP4 where
// WebView2 can, otherwise WebM. Windows shows its own "sharing" border the whole time.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';

type Box = { x: number; y: number; w: number; h: number };
type Frame = 'free' | 'reel' | 'square' | 'wide';
const RATIO: Record<Frame, number> = { free: 0, reel: 9 / 16, square: 1, wide: 16 / 9 };
const FRAMES: [Frame, string][] = [['free', 'Free'], ['reel', 'Reel 9:16'], ['square', 'Square 1:1'], ['wide', 'Wide 16:9']];

let rec: MediaRecorder | null = null;

export async function recordClip(): Promise<void> {
  if (rec) { rec.stop(); return; }
  if (!navigator.mediaDevices?.getDisplayMedia) return toast('Screen recording is not available on this PC.', true);
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60, cursor: 'always' } as MediaTrackConstraints, audio: false }); }
  catch { return; }
  const pick = await pickArea(stream);
  if (!pick) { stream.getTracks().forEach(t => t.stop()); return; }
  const cropped = crop(stream, pick.box, pick.fps);
  if (!(await countdown())) { cropped.stop(); stream.getTracks().forEach(t => t.stop()); return; }
  const s = stream.getVideoTracks()[0].getSettings();
  const size = pick.box ? { w: pick.box.w & ~1, h: pick.box.h & ~1 } : { w: s.width ?? 1920, h: s.height ?? 1080 };
  await record(stream, cropped, size);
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
function countdown(): Promise<boolean> {
  return new Promise(res => {
    const el = document.createElement('div');
    el.className = 'countdown';
    document.body.append(el);
    let n = 3;
    const show = () => { el.textContent = String(n); };
    show();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(false); };
    const t = setInterval(() => { n--; if (n === 0) end(true); else show(); }, 1000);
    const end = (go: boolean) => { clearInterval(t); el.remove(); removeEventListener('keydown', key); res(go); };
    addEventListener('keydown', key);
  });
}

async function record(source: MediaStream, cropped: { stream: MediaStream; stop: () => void }, size: { w: number; h: number }): Promise<void> {
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
  const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const { w: width, h: height } = size;
  const bits = Math.min(16_000_000, Math.max(4_000_000, Math.round((width * height) / (1920 * 1080) * 10_000_000)));
  try { await api.clipBegin(ext); } catch (e) { cropped.stop(); source.getTracks().forEach(t => t.stop()); return toast(errText(e), true); }
  rec = new MediaRecorder(cropped.stream, { mimeType: type, videoBitsPerSecond: bits });
  let writing: Promise<void> = Promise.resolve(), failed = '';
  rec.ondataavailable = e => {
    if (!e.data.size) return;
    const piece = e.data;
    writing = writing.then(async () => {
      if (failed) return;
      try { await api.clipAppend(new Uint8Array(await piece.arrayBuffer())); }
      catch (err) { failed = errText(err); rec?.state !== 'inactive' && rec?.stop(); }
    });
  };
  const bar = document.createElement('div');
  bar.className = 'recbar';
  bar.innerHTML = `<span class="dot"></span><b>0:00</b><span class="sz">${width} × ${height}</span>
    <button class="btn" data-r="pause" title="Pause" aria-label="Pause">${icons.pause}</button>
    <button class="btn primary" data-r="stop">${icons.stop} Stop</button>`;
  document.body.append(bar);
  let shown = 0, last = Date.now();
  const tick = setInterval(() => {
    if (rec?.state === 'recording') { shown += Date.now() - last; }
    last = Date.now();
    const s = Math.floor(shown / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
    bar.querySelector('b')!.textContent = hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  }, 250);
  bar.addEventListener('click', e => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('[data-r]')?.dataset.r;
    if (!rec) return;
    if (r === 'stop') rec.stop();
    if (r === 'pause') {
      const pb = bar.querySelector<HTMLElement>('[data-r="pause"]')!;
      if (rec.state === 'recording') { rec.pause(); bar.classList.add('paused'); pb.innerHTML = icons.play; pb.title = 'Resume'; pb.setAttribute('aria-label', 'Resume'); }
      else if (rec.state === 'paused') { rec.resume(); bar.classList.remove('paused'); pb.innerHTML = icons.pause; pb.title = 'Pause'; pb.setAttribute('aria-label', 'Pause'); }
    }
  });
  source.getVideoTracks()[0].addEventListener('ended', () => rec && rec.state !== 'inactive' && rec.stop());
  rec.onstop = async () => {
    clearInterval(tick); bar.remove(); cropped.stop();
    source.getTracks().forEach(t => t.stop());
    rec = null;
    await writing;
    if (failed) { await api.clipAbort(); return toast(failed, true); }
    try {
      const p = await api.clipFinish(`video ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}`);
      if (p) toast('Video saved');
    } catch (e) { toast(errText(e), true); }
  };
  rec.start(1000);
}

/** The first frame, full window: choose a frame shape and drag the part to record. Resolves with the box (video
 *  pixels; undefined for the whole picture) and the frame rate, or null when cancelled. */
async function pickArea(stream: MediaStream): Promise<{ box: Box | undefined; fps: number } | null> {
  const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play();
  await new Promise(r => setTimeout(r, 200));
  const vw = v.videoWidth, vh = v.videoHeight;
  return new Promise(res => {
    const back = document.createElement('div');
    back.className = 'viewer';
    back.innerHTML = `<div class="clip-pick">
      <div class="row">${FRAMES.map(([f, l]) => `<button class="chip ${f === 'free' ? 'on' : ''}" data-f="${f}">${l}</button>`).join('')}
        <span class="spacer"></span>
        <select class="fps" aria-label="Frames per second"><option value="30">30 fps</option><option value="60">60 fps</option></select></div>
      <div style="position:relative"><canvas></canvas><div class="box"></div></div>
      <div class="row"><span class="hint">Drag the part to record. No sound is recorded.</span><span class="spacer"></span>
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
      let bx = (e.clientX - r.left) * k(), by = (e.clientY - r.top) * k();
      let w = Math.abs(bx - a[0]), h = Math.abs(by - a[1]);
      const ratio = RATIO[frame];
      if (ratio) { if (w / h > ratio) w = h * ratio; else h = w / ratio; bx = a[0] + Math.sign(bx - a[0] || 1) * w; by = a[1] + Math.sign(by - a[1] || 1) * h; }
      const x = Math.max(0, Math.min(a[0], bx)), y = Math.max(0, Math.min(a[1], by));
      w = Math.min(w, vw - x); h = Math.min(h, vh - y);
      sel = w > 16 && h > 16 ? { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : whole();
      draw(sel);
    };
    c.onpointerup = () => { a = null; };
    const fps = () => Number(back.querySelector<HTMLSelectElement>('.fps')!.value);
    const done = (go: boolean) => { back.remove(); removeEventListener('keydown', key); v.srcObject = null; res(go ? { box: sel, fps: fps() } : null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
    addEventListener('keydown', key);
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
