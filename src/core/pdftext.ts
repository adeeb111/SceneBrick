// Text for PDFs in any script the PC has a font for. The built-in PDF fonts only know Western European letters; when
// the text needs more (Bengali, Greek, Arabic, symbols), Windows' own fonts are embedded (only the letters used), and
// each run of text is drawn in the first font that has it. Without those fonts, unknown letters become "?" as before.
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';

/** Fonts tried in order: the main one, then fonts for other scripts. Bold uses the bold file where there is one.
 *  "file.ttc#1" is the second font in a collection. Windows 11 keeps Nirmala in one collection, Windows 10 in two files;
 *  whichever is missing is skipped. */
const REGULAR = ['segoeui.ttf', 'Nirmala.ttf', 'Nirmala.ttc', 'seguisym.ttf'];
const BOLD = ['segoeuib.ttf', 'NirmalaB.ttf', 'Nirmala.ttc#1', 'seguisym.ttf'];
/** Chinese, Japanese and Korean fonts are large, so they are read only when the text has those letters. */
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\u1100-\u11ff\u3130-\u318f\uff00-\uffef]/;
const KANA = /[\u3040-\u30ff]/;
const cjkFonts = (t: string, bold: boolean) => {
  const zh = bold ? 'msyhbd.ttc' : 'msyh.ttc', ja = bold ? 'YuGothB.ttc' : 'YuGothM.ttc', ko = bold ? 'malgunbd.ttf' : 'malgun.ttf';
  /* Japanese text keeps Japanese letter shapes for the Chinese characters it shares */
  return KANA.test(t) ? [ja, zh, ko] : [zh, ja, ko];
};

/** One font of a .ttc collection as a single font file, which the PDF library can embed. */
export function fontOfCollection(bytes: Uint8Array, index = 0): Uint8Array {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0) !== 0x74746366) return bytes;
  if (index >= v.getUint32(8)) throw new Error('No such font in the collection.');
  const at = v.getUint32(12 + 4 * index), n = v.getUint16(at + 4);
  const tables = Array.from({ length: n }, (_, i) => {
    const r = at + 12 + i * 16;
    return { rec: r, off: v.getUint32(r + 8), len: v.getUint32(r + 12) };
  });
  const head = 12 + n * 16;
  const size = tables.reduce((s, t) => s + ((t.len + 3) & ~3), head);
  const out = new Uint8Array(size), o = new DataView(out.buffer);
  out.set(bytes.subarray(at, at + head), 0);
  let pos = head;
  tables.forEach((t, i) => {
    out.set(bytes.subarray(t.off, t.off + t.len), pos);
    o.setUint32(12 + i * 16 + 8, pos);
    pos += (t.len + 3) & ~3;
  });
  return out;
}
export const firstOfCollection = (bytes: Uint8Array) => fontOfCollection(bytes, 0);
const WIN_ANSI = /^[\x20-\x7e\xa0-\xff‘’‚“”„–—…•€™†‡‰ŒœŠšŸŽžƒˆ˜‹›]*$/;

export type FontLoader = (name: string) => Promise<Uint8Array>;
interface Face { pdf: PDFFont; has: (cp: number) => boolean }
export interface TextKit {
  /** Lines of text no wider than `width`; a word too long for one line is broken. */
  wrap(t: string, size: number, bold: boolean, width: number): string[];
  draw(page: PDFPage, line: string, x: number, y: number, size: number, bold: boolean, color: RGB): void;
}

export const needsUnicode = (t: string) => !WIN_ANSI.test(t.replace(/\s/g, ' '));

export async function textKit(pdf: PDFDocument, all: string, load?: FontLoader): Promise<TextKit> {
  const { StandardFonts } = await import('pdf-lib');
  const helv = await pdf.embedFont(StandardFonts.Helvetica), helvB = await pdf.embedFont(StandardFonts.HelveticaBold);
  const std = (f: PDFFont): Face => ({ pdf: f, has: cp => WIN_ANSI.test(String.fromCodePoint(cp)) });
  let reg: Face[] = [std(helv)], bld: Face[] = [std(helvB)];
  if (load && needsUnicode(all)) {
    /* the font library's shaper for Bengali, Hindi and other Indic scripts needs this helper as a global */
    await import('regenerator-runtime/runtime.js');
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    pdf.registerFontkit(fontkit);
    const faces = async (names: string[]) => {
      const out: Face[] = [];
      for (const n of names) {
        try {
          const [file, idx] = n.split('#');
          const bytes = fontOfCollection(await load(file), Number(idx ?? 0));
          /* the PDF library cannot cut down CFF-outline fonts cleanly, so only TrueType ones are used */
          if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) === 0x4f54544f) continue;
          const fk = fontkit.create(bytes as unknown as Buffer) as unknown as { hasGlyphForCodePoint(cp: number): boolean };
          out.push({ pdf: await pdf.embedFont(bytes, { subset: true }), has: cp => fk.hasGlyphForCodePoint(cp) });
        } catch { /* a font not on this PC is skipped */ }
      }
      return out;
    };
    const cjk = CJK.test(all);
    const r = await faces(cjk ? [...REGULAR, ...cjkFonts(all, false)] : REGULAR);
    const b = await faces(cjk ? [...BOLD, ...cjkFonts(all, true)] : BOLD);
    /* with the PC's fonts, they draw everything (one look), and Helvetica is the last resort */
    if (r.length) { reg = [...r, std(helv)]; bld = [...(b.length ? b : r), std(helvB)]; }
  }
  /** Splits text into runs that one font can draw; letters no font has become "?". */
  const runs = (t: string, bold: boolean): { t: string; f: PDFFont }[] => {
    const fs = bold ? bld : reg, out: { t: string; f: PDFFont }[] = [];
    for (const ch of t) {
      const cp = ch.codePointAt(0)!;
      const face = fs.find(f => f.has(cp));
      const f = face?.pdf ?? fs[fs.length - 1].pdf, c = face ? ch : '?';
      const last = out[out.length - 1];
      if (last && last.f === f) last.t += c; else out.push({ t: c, f });
    }
    return out;
  };
  const width = (t: string, size: number, bold: boolean) => runs(t, bold).reduce((w, r) => w + r.f.widthOfTextAtSize(r.t, size), 0);
  return {
    wrap(t, size, bold, max) {
      const lines: string[] = [];
      let line = '';
      for (const word of t.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (width(next, size, bold) <= max) { line = next; continue; }
        if (line) lines.push(line);
        /* a word wider than the line (a long link or hash) is broken where it has to be */
        let w = word;
        while (width(w, size, bold) > max) {
          let k = w.length;
          while (k > 1 && width(w.slice(0, k), size, bold) > max) k--;
          lines.push(w.slice(0, k)); w = w.slice(k);
        }
        line = w;
      }
      if (line) lines.push(line);
      return lines;
    },
    draw(page, line, x, y, size, bold, color) {
      for (const r of runs(line, bold)) {
        page.drawText(r.t, { x, y, size, font: r.f, color });
        x += r.f.widthOfTextAtSize(r.t, size);
      }
    },
  };
}
