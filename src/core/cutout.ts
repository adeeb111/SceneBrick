// AI background removal, on this PC: the U²-Net small model (Apache-2.0, 4.6 MB, shipped inside the app) run by ONNX
// Runtime (MIT). Both load only the first time someone asks for a cut-out. The result is a new layer marked as edited:
// generated alpha is never presented as the original picture.
let session: Promise<import('onnxruntime-web').InferenceSession> | null = null;

async function load() {
  const ort = await import('onnxruntime-web/wasm');
  const base = new URL('./ai/', location.href).href;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const model = await (await fetch(`${base}u2netp.onnx`)).arrayBuffer();
  return ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
}

const S = 320;

/** A mask for the main subject: alpha 0..255 at the picture's own size. */
export async function subjectMask(src: CanvasImageSource & { width: number; height: number }): Promise<ImageData> {
  /* a load that failed (a file missing, memory short) is tried again next time rather than failing for good */
  session ??= load().catch(e => { session = null; throw e; });
  const s = await session;
  const ort = await import('onnxruntime-web/wasm');
  const c = new OffscreenCanvas(S, S), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, S, S);
  const px = g.getImageData(0, 0, S, S).data;
  let max = 1;
  for (let i = 0; i < px.length; i += 4) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  const input = new Float32Array(3 * S * S);
  for (let i = 0; i < S * S; i++) for (let ch = 0; ch < 3; ch++) input[ch * S * S + i] = (px[i * 4 + ch] / max - mean[ch]) / std[ch];
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, S, S]) });
  const pred = out[s.outputNames[0]].data as Float32Array;
  let lo = Infinity, hi = -Infinity;
  for (const v of pred) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const m = new ImageData(S, S);
  for (let i = 0; i < S * S; i++) { const a = Math.round(((pred[i] - lo) / Math.max(1e-6, hi - lo)) * 255); m.data[i * 4 + 3] = a; }
  const small = new OffscreenCanvas(S, S); small.getContext('2d')!.putImageData(m, 0, 0);
  const W = src.width, H = src.height;
  const big = new OffscreenCanvas(W, H), bg = big.getContext('2d')!;
  bg.imageSmoothingQuality = 'high';
  bg.drawImage(small, 0, 0, W, H);
  return bg.getImageData(0, 0, W, H);
}
