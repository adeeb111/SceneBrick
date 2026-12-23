// Private details taken out of copies that leave: covered in the pictures, and out of the words beside them. Used by
// Export, Tutorial and Automate, so all three hide the same things. The original is never changed.
import type { Finding } from './private';

export type Found = { x: number; y: number; w: number; h: number; text?: string } | Finding;
/** `unread`: how many places in the pictures so far look like text and could not be read. They are left as they are. */
export type Finder = ((c: OffscreenCanvas) => Promise<Found[]>) & { unread?: number };
/** What to say after hiding: that it is no promise, and where that is known. */
export const lookToo = (f?: Finder) => (f?.unread ? `${f.unread} place${f.unread === 1 ? '' : 's'} could not be read, so look too.` : 'It can miss some, so look too.');

/** What Settings says about hiding: the reading language, and the words that are always hidden, one a line. */
export interface Own { ocr_lang?: string; mcp_words?: string }
/** Finds private details in a picture: IPs, emails, tokens, keys (read with OCR) and QR codes. */
export async function privateFinder(s: Own): Promise<Finder> {
  const [{ readWords }, { toHide, ownTerms }, { findQr }] = await Promise.all([import('./ocr'), import('./incident'), import('./qr')]);
  const own = ownTerms(s.mcp_words ?? '');
  const find: Finder = async c => {
    const words = await readWords(c, s.ocr_lang || 'eng', 0, true), hide = toHide([words], [await findQr(c)], own)[0];
    find.unread = (find.unread ?? 0) + words.filter(w => w.unsure && !hide.some(h => w.x + w.w / 2 > h.x && w.x + w.w / 2 < h.x + h.w && w.y + w.h / 2 > h.y && w.y + w.h / 2 < h.y + h.h)).length;
    return hide.map(h => ({ x: h.x, y: h.y, w: h.w, h: h.h, text: h.key ? h.says : h.text }));
  };
  return find;
}

/** Covers them on this canvas. `texts` is what they said. */
export async function cover(c: OffscreenCanvas, find: Finder): Promise<{ n: number; texts: string[] }> { return coverThese(c, await find(c)); }
export async function coverThese(c: OffscreenCanvas, found: Found[]): Promise<{ n: number; texts: string[] }> {
  if (!found.length) return { n: 0, texts: [] };
  const { drawMarks, weight } = await import('./marks');
  drawMarks(c.getContext('2d')!, found.map(f => ({ t: 'redact' as const, color: '#1d1f29', x: f.x, y: f.y, x2: f.x + f.w, y2: f.y + f.h })), weight(c.width, c.height), c);
  return { n: found.length, texts: found.map(f => f.text ?? '').filter(Boolean) };
}

/** Takes what was covered in the pictures, and anything private itself, out of a title, a note or a name. Made once
 *  every picture has been read: a password found in the last one may stand in the first one's caption. */
export async function wordCleaner(texts: Iterable<string>, s: Own): Promise<(t: string) => string> {
  const [{ scrub, ownTerms, privateTyped }, { forms }] = await Promise.all([import('./incident'), import('./match')]);
  const all = [...new Set([...texts, ...ownTerms(s.mcp_words ?? '')].flatMap(forms))];
  return t => scrub(t, [...all, ...privateTyped(t)], [], false);
}
