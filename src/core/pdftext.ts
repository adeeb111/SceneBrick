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
const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯ᄀ-ᇿ㄰-㆏＀-￯]/;
const KANA = /[぀-ヿ]/;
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
/** Control characters no font draws (they would show as "?"); tabs and line breaks stay, they are spaces to the wrap. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
export const pdfText = (s: string) => s.replace(CONTROL, '');

export type FontLoader = (name: string) => Promise<Uint8Array>;
interface Face { pdf: PDFFont; has: (cp: number) => boolean; east?: boolean }
interface Parsed { hasGlyphForCodePoint(cp: number): boolean }
export interface TextKit {
  /** Lines of text no wider than `width`; a word too long for one line is broken. */
  wrap(t: string, size: number, bold: boolean, width: number): string[];
  draw(page: PDFPage, line: string, x: number, y: number, size: number, bold: boolean, color: RGB): void;
}

export const needsUnicode = (t: string) => !WIN_ANSI.test(t.replace(/\s/g, ' '));

/** Lines no wider than `max`, given a width function for any piece of text. A word wider than a line (a long link or
 *  hash) is broken where it has to be: the break is first guessed from each letter's own width, then found exactly with
 *  a binary search over a piece about one line long, so a word of thousands of letters costs a few measures per line. */
export function wrapText(t: string, max: number, width: (t: string) => number): string[] {
  const lines: string[] = [];
  const space = width(' ');
  let line = '', lw = 0;
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const ww = width(word);
    if (line && lw + space + ww <= max) { line += ` ${word}`; lw += space + ww; continue; }
    if (line) lines.push(line);
    if (ww <= max) { line = word; lw = ww; continue; }
    const ch = Array.from(word), cw = ch.map(width);
    let i = 0;
    for (;;) {
      /* the guess: as many letters as fit by their own widths */
      let j = i, acc = 0;
      while (j < ch.length && acc + cw[j] <= max) acc += cw[j++];
      if (j === ch.length) {
        const rest = ch.slice(i).join(''), rw = width(rest);
        if (rw <= max) { line = rest; lw = rw; break; }
      }
      /* the exact break: the longest piece that fits, at least one letter */
      let lo = i + 1, hi = Math.min(ch.length, j + Math.ceil((j - i) / 4) + 2);
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (width(ch.slice(i, mid).join('')) <= max) lo = mid; else hi = mid - 1;
      }
      if (lo === ch.length) { line = ch.slice(i).join(''); lw = width(line); break; }
      lines.push(ch.slice(i, lo).join(''));
      i = lo;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function textKit(pdf: PDFDocument, allText: string, load?: FontLoader): Promise<TextKit> {
  const all = pdfText(allText);
  const { StandardFonts } = await import('pdf-lib');
  const helv = await pdf.embedFont(StandardFonts.Helvetica), helvB = await pdf.embedFont(StandardFonts.HelveticaBold);
  const std = (f: PDFFont): Face => ({ pdf: f, has: cp => WIN_ANSI.test(String.fromCodePoint(cp)) });
  let reg: Face[] = [std(helv)], bld: Face[] = [std(helvB)];
  if (load && needsUnicode(all)) {
    /* the font library's shaper for Bengali, Hindi and other Indic scripts needs this helper as a global */
    await import('regenerator-runtime/runtime.js');
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    /* each font is read once: the PDF library is handed the copy already read to find out which letters it has */
    const parsed = new Map<Uint8Array, unknown>();
    /* handed a whole ArrayBuffer, the font library uses it as it is; handed a byte array, it copies it a byte at a time */
    const whole = (b: Uint8Array) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as unknown as Buffer;
    pdf.registerFontkit({ create: (b: Uint8Array) => parsed.get(b) ?? fontkit.create(whole(b)) } as unknown as typeof fontkit);
    const files = new Map<string, Promise<Uint8Array>>();
    const opened = new Map<string, Promise<{ bytes: Uint8Array; fk: Parsed } | null>>();
    const open = (n: string) => {
      let p = opened.get(n);
      if (!p) {
        p = (async () => {
          try {
            const [file, idx] = n.split('#');
            if (!files.has(file)) files.set(file, load(file));
            const bytes = fontOfCollection(await files.get(file)!, Number(idx ?? 0));
            /* the PDF library cannot cut down CFF-outline fonts cleanly, so only TrueType ones are used */
            if (new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) === 0x4f54544f) return null;
            const fk = fontkit.create(whole(bytes));
            parsed.set(bytes, fk);
            return { bytes, fk: fk as unknown as Parsed };
          } catch { return null; /* a font not on this PC is skipped */ }
        })();
        opened.set(n, p);
      }
      return p;
    };
    const embedded = new Map<string, Promise<PDFFont>>();
    /* every letter of the text, and the plain ones that numbers, dates and headings use */
    const cps = new Set(Array.from(`${all.replace(/\s/g, ' ')} 0123456789:.,·-()#`, c => c.codePointAt(0)!));
    /** The fonts the text actually uses, in order: a font is read only when a letter is missing from the ones before it.
     *  Chinese, Japanese and Korean letters look in their own fonts first, so the others are not read just for them. */
    const faces = async (base: string[], extra: string[]) => {
      const names = [...base, ...extra], used = new Set<number>();
      const plain = names.map((_, i) => i), east = [...extra.map((_, i) => base.length + i), ...base.map((_, i) => i)];
      for (const cp of cps) {
        for (const i of CJK.test(String.fromCodePoint(cp)) ? east : plain) {
          const f = await open(names[i]);
          if (f?.fk.hasGlyphForCodePoint(cp)) { used.add(i); break; }
        }
      }
      const out: Face[] = [];
      for (const i of [...used].sort((a, b) => a - b)) {
        const f = (await open(names[i]))!;
        if (!embedded.has(names[i])) embedded.set(names[i], pdf.embedFont(f.bytes, { subset: true }));
        try { out.push({ pdf: await embedded.get(names[i])!, has: cp => f.fk.hasGlyphForCodePoint(cp), east: i >= base.length }); } catch { /* skipped */ }
      }
      return out;
    };
    const cjk = CJK.test(all);
    const r = await faces(REGULAR, cjk ? cjkFonts(all, false) : []);
    const b = await faces(BOLD, cjk ? cjkFonts(all, true) : []);
    /* with the PC's fonts, they draw everything (one look), and Helvetica is the last resort */
    if (r.length) { reg = [...r, std(helv)]; bld = [...(b.length ? b : r), std(helvB)]; }
  }
  /* which font draws a letter is worked out once per letter */
  const pick = [new Map<number, Face | null>(), new Map<number, Face | null>()];
  const faceOf = (cp: number, bold: boolean) => {
    const m = pick[bold ? 1 : 0];
    let f = m.get(cp);
    if (f === undefined) {
      const fs = bold ? bld : reg, east = CJK.test(String.fromCodePoint(cp));
      f = (east ? fs.find(x => x.east && x.has(cp)) : undefined) ?? fs.find(x => x.has(cp)) ?? null;
      m.set(cp, f);
    }
    return f;
  };
  /** Splits text into runs that one font can draw; letters no font has become "?". */
  const runs = (t: string, bold: boolean): { t: string; f: PDFFont }[] => {
    const fs = bold ? bld : reg, out: { t: string; f: PDFFont }[] = [];
    for (const ch of t) {
      const face = faceOf(ch.codePointAt(0)!, bold);
      const f = face?.pdf ?? fs[fs.length - 1].pdf, c = face ? ch : '?';
      const last = out[out.length - 1];
      if (last && last.f === f) last.t += c; else out.push({ t: c, f });
    }
    return out;
  };
  /* widths grow with the size, so they are measured at size 1 and scaled; words and letters are kept for the next line */
  const known = [new Map<string, number>(), new Map<string, number>()];
  const width = (t: string, bold: boolean) => {
    const m = known[bold ? 1 : 0];
    let w = m.get(t);
    if (w === undefined) {
      w = runs(t, bold).reduce((s, r) => s + r.f.widthOfTextAtSize(r.t, 1), 0);
      if (t.length <= 64) { if (m.size > 20000) m.clear(); m.set(t, w); }
    }
    return w;
  };
  return {
    wrap: (t, size, bold, max) => wrapText(pdfText(t), max / size, s => width(s, bold)),
    draw(page, line, x, y, size, bold, color) {
      const rs = runs(pdfText(line), bold);
      rs.forEach((r, i) => {
        page.drawText(r.t, { x, y, size, font: r.f, color });
        if (i < rs.length - 1) x += width(r.t, bold) * size;
      });
    },
  };
}
