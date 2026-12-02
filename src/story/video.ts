// Making the video on this PC with WebView2's own encoder (WebCodecs): H.264 in an MP4 where the PC supports it,
// otherwise VP9 in a WebM; and GIFs with a small encoder. Adapted from PDFBrick's story video.
import { drawScene, type Story } from './model';

const FPS = 30, FADE = 0.5;
export interface VideoResult { bytes: Uint8Array; ext: 'mp4' | 'webm' | 'gif' }

async function pickCodec(W: number, H: number, bitrate: number) {
  const tries = [{ codec: 'avc1.640028', ext: 'mp4' as const }, { codec: 'avc1.4d0028', ext: 'mp4' as const }, { codec: 'avc1.42001f', ext: 'mp4' as const },
    { codec: 'vp09.00.40.08', ext: 'webm' as const }, { codec: 'vp8', ext: 'webm' as const }];
  if (typeof VideoEncoder === 'undefined') throw new Error('This PC cannot make videos here. Update Microsoft Edge WebView2.');
  for (const t of tries) {
    const config: VideoEncoderConfig = { codec: t.codec, width: W, height: H, bitrate, framerate: FPS, ...(t.ext === 'mp4' ? { avc: { format: 'avc' as const } } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, ext: t.ext }; } catch { /* try the next */ }
  }
  throw new Error('No video format is available on this PC.');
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
    const local = time - starts[i], sc = st.scenes[i];
    drawScene(g, sc, W, H, st.theme, local / sc.seconds, await pics(i));
    if (i + 1 < st.scenes.length && local > sc.seconds - FADE) {
      g.globalAlpha = (local - (sc.seconds - FADE)) / FADE;
      drawScene(g, st.scenes[i + 1], W, H, st.theme, 0, await pics(i + 1));
      g.globalAlpha = 1;
    }
    await frame(canvas, time, f);
    if (f % 10 === 0) { progress(f / total); await new Promise(r => setTimeout(r, 0)); }
  }
  progress(1);
}

export async function makeVideo(st: Story, pics: (i: number) => Promise<ImageBitmap | null>, progress: (f: number) => void, cancelled: () => boolean): Promise<VideoResult> {
  if (!st.scenes.length) throw new Error('Add a scene first.');
  const [W, H] = st.size === '720p' ? [1280, 720] : [1920, 1080];
  const { config, ext } = await pickCodec(W, H, st.size === '720p' ? 5_000_000 : 8_000_000);
  let muxer: { addVideoChunk(c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata): void; finalize(): void };
  let target: { buffer: ArrayBuffer };
  if (ext === 'mp4') {
    const m = await import('mp4-muxer');
    const tg = new m.ArrayBufferTarget();
    muxer = new m.Muxer({ target: tg, video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
    target = tg;
  } else {
    const m = await import('webm-muxer');
    const tg = new m.ArrayBufferTarget();
    muxer = new m.Muxer({ target: tg, video: { codec: config.codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8', width: W, height: H, frameRate: FPS } });
    target = tg;
  }
  let failed: Error | null = null;
  const enc = new VideoEncoder({ output: (c, meta) => muxer.addVideoChunk(c, meta), error: e => { failed = e as Error; } });
  enc.configure(config);
  try {
    await frames(st, W, H, FPS, pics, async (c, time, f) => {
      if (failed) throw failed;
      const vf = new VideoFrame(c, { timestamp: Math.round(time * 1e6), duration: Math.round(1e6 / FPS) });
      enc.encode(vf, { keyFrame: f % (FPS * 2) === 0 });
      vf.close();
      if (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 0));
    }, progress, cancelled);
    await enc.flush();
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
