// Short screen clips: pick a screen or window, record, stop. Saved as MP4 where WebView2 can, otherwise WebM.
// Nothing records until the person picks what to share, and Windows shows its own "sharing" border the whole time.
import { api, toast, errText } from '../api';

let rec: MediaRecorder | null = null;

export async function recordClip(): Promise<void> {
  if (rec) { rec.stop(); return; }
  if (!navigator.mediaDevices?.getDisplayMedia) return toast('Screen recording is not available on this PC.', true);
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false }); }
  catch { return; }
  /* pick the part to keep on the first frame: drag a box, or Enter for all of it */
  const region = await pickArea(stream);
  if (region === null) { stream.getTracks().forEach(t => t.stop()); return; }
  let recStream: MediaStream = stream;
  let drawLoop = 0;
  if (region) {
    const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play();
    const c = document.createElement('canvas'); c.width = region.w & ~1; c.height = region.h & ~1;
    const g = c.getContext('2d')!;
    const step = () => { g.drawImage(v, region.x, region.y, c.width, c.height, 0, 0, c.width, c.height); drawLoop = requestAnimationFrame(step); };
    step();
    recStream = c.captureStream(30);
  }
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
  const chunks: Blob[] = [];
  rec = new MediaRecorder(recStream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const bar = document.createElement('div');
  bar.className = 'toast';
  bar.innerHTML = '<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#e5484d;margin-right:8px"></span>Recording <b>0:00</b> <button class="btn" style="margin-left:10px;padding:2px 10px">Stop</button>';
  document.body.append(bar);
  const t0 = Date.now();
  const tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); bar.querySelector('b')!.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s >= 600) rec?.stop(); }, 500);
  bar.querySelector('button')!.onclick = () => rec?.stop();
  stream.getVideoTracks()[0].addEventListener('ended', () => rec?.state === 'recording' && rec.stop());
  rec.onstop = async () => {
    clearInterval(tick); bar.remove(); cancelAnimationFrame(drawLoop);
    stream.getTracks().forEach(t => t.stop());
    rec = null;
    const blob = new Blob(chunks, { type });
    const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
    try {
      const p = await api.saveFile(new Uint8Array(await blob.arrayBuffer()), `clip ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.${ext}`);
      if (p) toast('Clip saved');
    } catch (e) { toast(errText(e), true); }
  };
  rec.start(1000);
}

/** The first frame, full window: drag the part to record. Resolves with the box (video pixels), undefined for the
 *  whole thing, or null when cancelled. */
async function pickArea(stream: MediaStream): Promise<{ x: number; y: number; w: number; h: number } | undefined | null> {
  const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play();
  await new Promise(r => setTimeout(r, 200));
  const vw = v.videoWidth, vh = v.videoHeight;
  return new Promise(res => {
    const back = document.createElement('div');
    back.className = 'viewer';
    back.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;color:#fff"><span>Drag the part to record, or press Enter for all of it. Esc cancels.</span>
      <div style="position:relative"><canvas style="max-width:90vw;max-height:78vh;display:block;cursor:crosshair"></canvas><div class="box" style="position:absolute;border:2px solid #868cec;background:rgba(134,140,236,.12);display:none"></div></div>
      <div class="row"><button class="btn" data-v="cancel">Cancel</button><button class="btn" data-v="all">Whole</button><button class="btn primary" data-v="ok">Record</button></div></div>`;
    document.body.append(back);
    const c = back.querySelector('canvas')!; c.width = vw; c.height = vh; c.getContext('2d')!.drawImage(v, 0, 0);
    const box = back.querySelector<HTMLElement>('.box')!;
    let a: [number, number] | null = null, sel: { x: number; y: number; w: number; h: number } | undefined;
    const k = () => vw / c.getBoundingClientRect().width;
    c.onpointerdown = e => { const r = c.getBoundingClientRect(); a = [e.clientX - r.left, e.clientY - r.top]; c.setPointerCapture(e.pointerId); };
    c.onpointermove = e => {
      if (!a) return;
      const r = c.getBoundingClientRect(), b: [number, number] = [e.clientX - r.left, e.clientY - r.top];
      const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
      Object.assign(box.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      sel = w > 8 && h > 8 ? { x: Math.round(x * k()), y: Math.round(y * k()), w: Math.round(w * k()), h: Math.round(h * k()) } : undefined;
    };
    c.onpointerup = () => { a = null; };
    const done = (r: typeof sel | null) => { back.remove(); removeEventListener('keydown', key); v.srcObject = null; res(r); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') done(sel); };
    addEventListener('keydown', key);
    back.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]')?.dataset.v; if (b === 'cancel') done(null); if (b === 'all') done(undefined); if (b === 'ok') done(sel); });
  });
}
