// Private details taken out of copies that leave: covered in the pictures, and out of the words beside them. Used by
// Export, Tutorial and Automate, so all three hide the same things. The original is never changed.
import type { Finding } from './private';

export type Found = { x: number; y: number; w: number; h: number; text?: string } | Finding;
export type Finder = (c: OffscreenCanvas) => Promise<Found[]>;

/** Finds private details in a picture: IPs, emails, tokens, keys (read with OCR) and QR codes. */
export async function privateFinder(lang: string): Promise<Finder> {
  const [{ readWords }, { findPrivate }, { findQr }] = await Promise.all([import('./ocr'), import('./private'), import('./qr')]);
  return async c => [...findPrivate(await readWords(c, lang, 0)), ...await findQr(c)];
}

/** Covers them on this canvas. `texts` is what they said. */
export async function cover(c: OffscreenCanvas, find: Finder): Promise<{ n: number; texts: string[] }> { return coverThese(c, await find(c)); }
export async function coverThese(c: OffscreenCanvas, found: Found[]): Promise<{ n: number; texts: string[] }> {
  if (!found.length) return { n: 0, texts: [] };
  const { drawMarks, weight } = await import('./marks');
  drawMarks(c.getContext('2d')!, found.map(f => ({ t: 'redact' as const, color: '#1d1f29', x: f.x, y: f.y, x2: f.x + f.w, y2: f.y + f.h })), weight(c.width, c.height), c);
  return { n: found.length, texts: found.map(f => f.text ?? '').filter(Boolean) };
}

/** The same for a picture's bytes, as a new PNG; nothing found: the bytes as they were. */
export async function blackout(bytes: Uint8Array, find: Finder): Promise<{ bytes: Uint8Array; n: number; texts: string[] }> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close();
  const { n, texts } = await cover(c, find);
  return n ? { bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), n, texts } : { bytes, n, texts };
}

/** Takes what was covered in the pictures, and anything private itself, out of a title, a note or a name. Made once
 *  every picture has been read: a password found in the last one may stand in the first one's caption. */
export async function wordCleaner(texts: Iterable<string>): Promise<(t: string) => string> {
  const [{ scrub }, { forms }] = await Promise.all([import('./incident'), import('./match')]);
  const all = [...new Set([...texts].flatMap(forms))];
  return t => scrub(t, all);
}
