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
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';
  const chunks: Blob[] = [];
  rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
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
    clearInterval(tick); bar.remove();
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
