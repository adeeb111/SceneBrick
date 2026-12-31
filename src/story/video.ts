// Making the video on this PC with WebView2's own encoder (WebCodecs): H.264 in an MP4 where the PC supports it,
// otherwise VP9 in a WebM; and GIFs with a small encoder. Adapted from PDFBrick's story video.
import { os } from '../core/os';
import { drawScene, type Story } from './model';

const NO_VIDEO = os('This PC cannot make videos here. Run Windows Update, then try again.', 'This computer has no video parts yet. Install GStreamer\'s plugins (bad, ugly and libav) with your package manager.');

const FPS = 30, FADE = 0.5;
export interface VideoResult { bytes: Uint8Array; ext: 'mp4' | 'webm' | 'gif' }

async function pickCodec(W: number, H: number, bitrate: number) {
  const tries = [{ codec: 'avc1.640028', ext: 'mp4' as const }, { codec: 'avc1.4d0028', ext: 'mp4' as const }, { codec: 'avc1.42001f', ext: 'mp4' as const },
    { codec: 'vp09.00.40.08', ext: 'webm' as const }, { codec: 'vp8', ext: 'webm' as const }];
  if (typeof VideoEncoder === 'undefined') throw new Error(NO_VIDEO);
  for (const t of tries) {
    const config: VideoEncoderConfig = { codec: t.codec, width: W, height: H, bitrate, framerate: FPS, ...(t.ext === 'mp4' ? { avc: { format: 'avc' as const } } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, ext: t.ext }; } catch { /* try the next */ }
  }
  throw new Error(os('No video format is available on this PC.', NO_VIDEO));
}

/** One moment of the story, with the move into the next scene (fade, cut or slide) in its last half second. */
export async function drawAt(g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, st: Story, i: number, local: number, W: number, H: number, pics: (i: number) => Promise<ImageBitmap | null>): Promise<void> {
  const sc = st.scenes[i];
  /* the scene can be deleted while Play draws it */
  if (!sc) return;
  drawScene(g, sc, W, H, st.theme, local / sc.seconds, await pics(i));
  const trans = sc.trans ?? 'fade';
  const next = st.scenes[i + 1];
  if (trans === 'cut' || !next || local <= sc.seconds - FADE) return;
  const k = (local - (sc.seconds - FADE)) / FADE;
  g.save();
  if (trans === 'slide') { g.translate(W * (1 - k), 0); g.beginPath(); g.rect(0, 0, W, H); g.clip(); }
  else g.globalAlpha = k;
  drawScene(g, next, W, H, st.theme, 0, await pics(i + 1));
  g.restore();
}

/** Walks every frame of the story: calls `frame` with a drawn canvas and the time. */
async function frames(st: Story, W: number, H: number, fps: number, pics: (i: number) => Promise<ImageBitmap | null>,
  frame: (c: OffscreenCanvas, time: number, index: number) => Promise<void> | void, progress: (f: number) => void, cancelled: () => boolean): Promise<void> {
  const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d')!;
  const starts: number[] = []; let acc = 0;
  for (const s of st.scenes) { starts.push(acc); acc += s.seconds; }
  const total = Math.round(acc * fps);
  for (let f = 0; f < total; f++) {
    if (cancelled()) throw new Error('cancelled');
    const time = f / fps;
    let i = starts.findIndex((s0, k) => time >= s0 && time < s0 + st.scenes[k].seconds); if (i < 0) i = st.scenes.length - 1;
    const local = time - starts[i];
    await drawAt(g, st, i, local, W, H, pics);
    await frame(canvas, time, f);
    if (f % 10 === 0) { progress(f / total); await new Promise(r => setTimeout(r, 0)); }
  }
  progress(1);
}

export async function makeVideo(st: Story, pics: (i: number) => Promise<ImageBitmap | null>, progress: (f: number) => void, cancelled: () => boolean): Promise<VideoResult> {
  if (!st.scenes.length) throw new Error('Add a scene first.');
  const [W, H] = st.size === '720p' ? [1280, 720] : [1920, 1080];
  const { config, ext } = await pickCodec(W, H, st.size === '720p' ? 5_000_000 : 8_000_000);
  let muxer: { addVideoChunk(c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata): void; addAudioChunk?(c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata): void; finalize(): void };
  let target: { buffer: ArrayBuffer };
  if (ext === 'mp4') {
    const m = await import('mp4-muxer');
    const tg = new m.ArrayBufferTarget();
    muxer = new m.Muxer({ target: tg, video: { codec: 'avc', width: W, height: H, frameRate: FPS }, ...(st.voice ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } } : {}), fastStart: 'in-memory' } as never);
    target = tg;
  } else {
    const m = await import('webm-muxer');
    const tg = new m.ArrayBufferTarget();
    muxer = new m.Muxer({ target: tg, video: { codec: config.codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8', width: W, height: H, frameRate: FPS }, ...(st.voice ? { audio: { codec: 'A_OPUS', numberOfChannels: 2, sampleRate: 48000 } } : {}) } as never);
    target = tg;
  }
  /* the voiceover, if any: decoded here and encoded as AAC (MP4) or Opus (WebM) */
  let audio: AudioBuffer | null = null;
  if (st.voice) {
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    audio = await ctx.decodeAudioData(await (await fetch(st.voice.data)).arrayBuffer()).catch(() => null);
    if (!audio) throw new Error('The voiceover file could not be read.');
  }
  const audioCodec = ext === 'mp4' ? 'mp4a.40.2' : 'opus';
  if (audio && (typeof AudioEncoder === 'undefined' || !(await AudioEncoder.isConfigSupported({ codec: audioCodec, sampleRate: audio.sampleRate, numberOfChannels: Math.min(2, audio.numberOfChannels), bitrate: 128000 })).supported)) {
    throw new Error(os('This PC cannot add sound to videos here. Export without the voiceover, or update WebView2.', NO_VIDEO));
  }
  let failed: Error | null = null;
  const enc = new VideoEncoder({ output: (c, meta) => muxer.addVideoChunk(c, meta), error: e => { failed = e as Error; } });
  enc.configure(config);
  /* the encoder works behind the drawing; when it falls behind, drawing waits for it instead of piling frames up */
  const room = () => new Promise<void>(res => {
    if (enc.encodeQueueSize <= 4 || enc.state !== 'configured') return res();
    const on = () => { if (enc.encodeQueueSize <= 4 || enc.state !== 'configured') { enc.removeEventListener('dequeue', on); res(); } };
    enc.addEventListener('dequeue', on);
  });
  try {
    await frames(st, W, H, FPS, pics, async (c, time, f) => {
      if (failed) throw failed;
      const vf = new VideoFrame(c, { timestamp: Math.round(time * 1e6), duration: Math.round(1e6 / FPS) });
      enc.encode(vf, { keyFrame: f % (FPS * 2) === 0 });
      vf.close();
      await room();
    }, progress, cancelled);
    await enc.flush();
    if (audio) await encodeAudio(audio, ext === 'mp4' ? 'mp4a.40.2' : 'opus', Math.min(audio.duration, frameSeconds(st)), (c, m) => muxer.addAudioChunk?.(c, m));
  } finally { if (enc.state !== 'closed') enc.close(); }
  if (failed) throw failed;
  muxer.finalize();
  return { bytes: new Uint8Array(target.buffer), ext };
}

/** A GIF at 10 frames a second, at most 960 pixels wide, one palette per frame. */
export async function makeGif(st: Story, pics: (i: number) => Promise<ImageBitmap | null>, progress: (f: number) => void, cancelled: () => boolean): Promise<VideoResult> {
  if (!st.scenes.length) throw new Error('Add a scene first.');
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const W = 960, H = 540, gif = GIFEncoder();
  await frames(st, W, H, 10, pics, c => {
    const d = c.getContext('2d')!.getImageData(0, 0, W, H).data;
    const palette = quantize(d, 256);
    gif.writeFrame(applyPalette(d, palette), W, H, { palette, delay: 100 });
  }, progress, cancelled);
  gif.finish();
  return { bytes: gif.bytes(), ext: 'gif' };
}

const frameSeconds = (st: Story) => st.scenes.reduce((t, s) => t + s.seconds, 0);

/** The voiceover, resampled to 48 kHz stereo and encoded in 20 ms pieces, cut to the video's length. */
async function encodeAudio(buf: AudioBuffer, codec: string, seconds: number, out: (c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata) => void): Promise<void> {
  const rate = 48000, len = Math.round(seconds * rate);
  const ctx = new OfflineAudioContext(2, len, rate);
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
  const r = await ctx.startRendering();
  let failed: Error | null = null;
  let made = 0;
  const enc = new AudioEncoder({ output: (c, m) => { try { out(c, m); made++; } catch (e) { failed ??= e as Error; } }, error: e => { failed = e as Error; } });
  enc.configure({ codec, sampleRate: rate, numberOfChannels: 2, bitrate: 128000 });
  /* AAC is made of pieces of 1024: others make some encoders start late, and then no sound gets into the file */
  const step = codec === 'opus' ? 960 : 1024, l = r.getChannelData(0), rr = r.getChannelData(1);
  for (let i = 0; i < len; i += step) {
    const n = Math.min(step, len - i), data = new Float32Array(n * 2);
    data.set(l.subarray(i, i + n), 0); data.set(rr.subarray(i, i + n), n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / rate) * 1e6), data });
    enc.encode(ad); ad.close();
    if (failed) throw failed;
  }
  await enc.flush(); enc.close();
  if (failed) throw failed;
  if (!made) throw new Error('The voice could not be put into the video.');
}

/** Every frame as a PNG, at `fps`, in a zip. Each frame goes into the zip as it is made, so only the zip is held. */
export async function makeFrames(st: Story, pics: (i: number) => Promise<ImageBitmap | null>, fps: number, progress: (f: number) => void, cancelled: () => boolean): Promise<Uint8Array> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const parts: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((err, data) => { if (err) failed = err; else parts.push(data); });
  await frames(st, 1280, 720, fps, pics, async (c, _t, f) => {
    if (failed) throw failed;
    const file = new ZipPassThrough(`frame-${String(f + 1).padStart(5, '0')}.png`);
    zip.add(file);
    file.push(new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), true);
  }, progress, cancelled);
  zip.end();
  if (failed) throw failed;
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A self-contained web page: each scene's last frame as a picture, with its caption, playing on its own. */
export async function makeHtml(st: Story, pics: (i: number) => Promise<ImageBitmap | null>): Promise<Uint8Array> {
  const shots: string[] = [];
  for (const [i, s] of st.scenes.entries()) {
    const c = new OffscreenCanvas(1280, 720);
    drawScene(c.getContext('2d')!, s, 1280, 720, st.theme, 1, await pics(i));
    const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
    shots.push(await new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsDataURL(b); }));
  }
  /* a text card is named by its title (the story's own for a card without one), a picture by its caption */
  const alt = (i: number) => { const s = st.scenes[i]; return (s.kind === 'text' ? s.title || st.title : s.caption || s.title) || `Scene ${i + 1}`; };
  const esc = (t: string) => t.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(st.title)}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>body{margin:0;background:${st.theme === 'dark' ? '#15161d' : '#f4f5f8'};font-family:Segoe UI,sans-serif;display:grid;place-items:center;min-height:100vh}
.s{position:relative;width:min(96vw,1280px);aspect-ratio:16/9}.s img{position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity .6s}.s img.on{opacity:1}
nav{display:flex;gap:8px;justify-content:center;margin-top:10px}button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid #888;background:transparent;color:${st.theme === 'dark' ? '#eee' : '#222'};cursor:pointer}</style>
<div><div class="s">${shots.map((u, i) => `<img src="${u}" alt="${esc(alt(i))}"${i ? '' : ' class="on"'}>`).join('')}</div>
<nav><button id="p" aria-label="Previous" title="Previous">‹</button><button id="t">Pause</button><button id="n" aria-label="Next" title="Next">›</button></nav></div>
<script>const im=[...document.querySelectorAll('.s img')],d=${JSON.stringify(st.scenes.map(s => s.seconds * 1000))};let i=0,run=true,t;
function go(k){im[i].classList.remove('on');i=(k+im.length)%im.length;im[i].classList.add('on');clearTimeout(t);if(run)t=setTimeout(()=>go(i+1),d[i]);}
p.onclick=()=>go(i-1);n.onclick=()=>go(i+1);document.onkeydown=e=>{if(e.key==='ArrowLeft')go(i-1);if(e.key==='ArrowRight')go(i+1);};document.getElementById('t').onclick=e=>{run=!run;e.target.textContent=run?'Pause':'Play';if(run)go(i);else clearTimeout(t);};t=setTimeout(()=>go(1),d[0]);</script></html>`;
  return new TextEncoder().encode(html);
}
