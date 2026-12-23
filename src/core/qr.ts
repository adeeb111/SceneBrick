// QR codes in a picture (a QR can carry a Wi-Fi password, a login link or a ticket): found so they can be blacked out.
import type { Finding } from './private';

/** What the first QR code in a picture says; empty when there is none. */
export async function readQr(src: OffscreenCanvas): Promise<string> {
  const { default: jsQR } = await import('jsqr');
  const d = src.getContext('2d')!.getImageData(0, 0, src.width, src.height);
  return jsQR(d.data, src.width, src.height)?.data ?? '';
}

export async function findQr(src: ImageBitmap | OffscreenCanvas | HTMLCanvasElement): Promise<Finding[]> {
  const { default: jsQR } = await import('jsqr');
  const c = new OffscreenCanvas(src.width, src.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src as CanvasImageSource, 0, 0);
  const out: Finding[] = [];
  /* one QR per pass; each one found is covered and the picture read again (up to 8) */
  for (let i = 0; i < 8; i++) {
    const d = g.getImageData(0, 0, c.width, c.height);
    const q = jsQR(d.data, c.width, c.height);
    if (!q) break;
    /* a table can look like a code to the reader. One that says nothing is none: one corner is wiped here and the rest looked through */
    if (!q.data.trim() && !q.binaryData.length) {
      const { topLeftCorner: a, bottomRightCorner: z } = q.location, s = Math.max(8, Math.hypot(z.x - a.x, z.y - a.y) / 5);
      g.fillStyle = '#fff'; g.fillRect(a.x - s / 4, a.y - s / 4, s, s);
      continue;
    }
    const xs = [q.location.topLeftCorner.x, q.location.topRightCorner.x, q.location.bottomLeftCorner.x, q.location.bottomRightCorner.x];
    const ys = [q.location.topLeftCorner.y, q.location.topRightCorner.y, q.location.bottomLeftCorner.y, q.location.bottomRightCorner.y];
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y, pad = Math.max(w, h) * 0.12;
    out.push({ kind: 'token', text: `QR code: ${q.data}`, words: [], x: x - pad, y: y - pad, w: w + 2 * pad, h: h + 2 * pad });
    g.fillStyle = '#fff'; g.fillRect(x - pad, y - pad, w + 2 * pad, h + 2 * pad);
  }
  return out;
}

/** The camera and place details a photo carries (EXIF), for the Info panel. Screenshots usually have none. */
export async function readExif(bytes: Uint8Array): Promise<[string, string][]> {
  const exifr = await import('exifr');
  const d = await exifr.parse(bytes, { gps: true, tiff: true, exif: true }).catch(() => null) as Record<string, unknown> | null;
  if (!d) return [];
  const keep: [string, string][] = [];
  const add = (k: string, label: string) => { if (d[k] != null && d[k] !== '') keep.push([label, d[k] instanceof Date ? (d[k] as Date).toLocaleString() : String(d[k])]); };
  add('Make', 'Camera maker'); add('Model', 'Camera'); add('DateTimeOriginal', 'Taken'); add('Software', 'Software'); add('Artist', 'Artist');
  if (typeof d.latitude === 'number' && typeof d.longitude === 'number') keep.push(['Place (GPS)', `${(d.latitude as number).toFixed(5)}, ${(d.longitude as number).toFixed(5)}`]);
  return keep;
}
