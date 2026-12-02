// Text for PDFs in any script the PC has a font for. The built-in PDF fonts only know Western European letters; when
// the text needs more (Bengali, Greek, Arabic, symbols), Windows' own fonts are embedded (only the letters used), and
// each run of text is drawn in the first font that has it. Without those fonts, unknown letters become "?" as before.
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';

/** Fonts tried in order: the main one, then fonts for other scripts. Bold uses the bold file where there is one. */
const REGULAR = ['segoeui.ttf', 'Nirmala.ttf', 'seguisym.ttf'];
const BOLD = ['segoeuib.ttf', 'NirmalaB.ttf', 'seguisym.ttf'];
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
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    pdf.registerFontkit(fontkit);
    const faces = async (names: string[]) => {
      const out: Face[] = [];
      for (const n of names) {
        try {
          const bytes = await load(n);
          const fk = fontkit.create(bytes as unknown as Buffer) as unknown as { hasGlyphForCodePoint(cp: number): boolean };
          out.push({ pdf: await pdf.embedFont(bytes, { subset: true }), has: cp => fk.hasGlyphForCodePoint(cp) });
        } catch { /* a font not on this PC is skipped */ }
      }
      return out;
    };
    const r = await faces(REGULAR), b = await faces(BOLD);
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
