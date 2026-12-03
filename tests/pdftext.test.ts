import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { textKit, needsUnicode, firstOfCollection, fontOfCollection, wrapText, pdfText } from '../src/core/pdftext';

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const CJK_TTC = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc';
const WIN = `${process.env.WINDIR ?? 'C:/Windows'}/Fonts/`;
const winFonts = async (n: string) => new Uint8Array(readFileSync(WIN + n));

describe('pdf text', () => {
  it('knows when the PDF fonts are not enough', () => {
    expect(needsUnicode('Café – “quoted” €5')).toBe(false);
    expect(needsUnicode('Ελληνικά')).toBe(true);
    expect(needsUnicode('বাংলা')).toBe(true);
  });
  it('without system fonts, unknown letters become ? and nothing fails', async () => {
    const pdf = await PDFDocument.create();
    const kit = await textKit(pdf, 'Ελληνικά');
    const page = pdf.addPage();
    kit.draw(page, 'Ελλη abc', 10, 10, 12, false, { type: 'RGB', red: 0, green: 0, blue: 0 } as never);
    expect((await pdf.save()).length).toBeGreaterThan(500);
  });
  it.skipIf(!existsSync(FONT))('with a system font, other scripts are embedded and long words wrap', async () => {
    const pdf = await PDFDocument.create();
    const kit = await textKit(pdf, 'Ελληνικά', async n => { if (n === 'segoeui.ttf') return new Uint8Array(readFileSync(FONT)); throw new Error('none'); });
    const page = pdf.addPage();
    kit.draw(page, 'Γεια σου κόσμε', 10, 10, 12, false, { type: 'RGB', red: 0, green: 0, blue: 0 } as never);
    const lines = kit.wrap('a'.repeat(300), 10, false, 200);
    expect(lines.length).toBeGreaterThan(1);
    const bytes = await pdf.save({ useObjectStreams: false });
    expect(new TextDecoder('latin1').decode(bytes)).toContain('DejaVu');
  });
  it.skipIf(!existsSync(CJK_TTC))('Chinese, Japanese and Korean come from a font collection', async () => {
    const ttc = new Uint8Array(readFileSync(CJK_TTC));
    expect(new DataView(firstOfCollection(ttc).buffer).getUint32(0)).not.toBe(0x74746366);
    const asked: string[] = [];
    const pdf = await PDFDocument.create();
    const text = '設定を開く 打开设置 설정 열기';
    const kit = await textKit(pdf, text, async n => { asked.push(n); if (n === 'YuGothM.ttc') return ttc; throw new Error('none'); });
    /* the Japanese font comes first, and the Chinese one is not read at all when the Japanese one has every letter */
    expect(asked).toContain('YuGothM.ttc');
    if (asked.includes('msyh.ttc')) expect(asked.indexOf('YuGothM.ttc')).toBeLessThan(asked.indexOf('msyh.ttc'));
    const page = pdf.addPage();
    kit.draw(page, text, 10, 10, 12, false, { type: 'RGB', red: 0, green: 0, blue: 0 } as never);
    const bytes = await pdf.save({ useObjectStreams: false });
    expect(new TextDecoder('latin1').decode(bytes)).toContain('WenQuanYi');
  });
  it('picks a later font out of a collection', () => {
    const one = (tag: number, body: number) => [0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...[tag >> 24, tag >> 16 & 255, tag >> 8 & 255, tag & 255], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, body];
    /* a collection of two one-table fonts: header, two offsets, then each font's directory */
    const head = [0x74, 0x74, 0x63, 0x66, 0, 1, 0, 0, 0, 0, 0, 2, 0, 0, 0, 20, 0, 0, 0, 48];
    const a = one(0x41414141, 0), b = one(0x42424242, 0);
    const bytes = new Uint8Array([...head, ...a.slice(0, 28), ...b.slice(0, 28), 1, 2, 3, 4]);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(20 + 24, 76); dv.setUint32(48 + 24, 76);
    expect(new DataView(fontOfCollection(bytes, 1).buffer).getUint32(12)).toBe(0x42424242);
    expect(new DataView(fontOfCollection(bytes, 0).buffer).getUint32(12)).toBe(0x41414141);
    expect(() => fontOfCollection(bytes, 2)).toThrow();
  });
  it.skipIf(!existsSync(WIN + 'segoeui.ttf'))('Windows fonts: Bengali, Greek and CJK show real letters, regular and bold', async () => {
    const pdf = await PDFDocument.create();
    const text = 'সেটিংস খুলুন Ελληνικά 設定を開く 打开设置 설정 열기';
    const kit = await textKit(pdf, text, winFonts);
    const page = pdf.addPage();
    const black = { type: 'RGB', red: 0, green: 0, blue: 0 } as never;
    kit.draw(page, text, 10, 10, 12, false, black);
    kit.draw(page, text, 10, 40, 12, true, black);
    const raw = new TextDecoder('latin1').decode(await pdf.save({ useObjectStreams: false }));
    expect(raw).toContain('NirmalaUI');
    expect(raw).toContain('NirmalaUI-Bold');
    expect(raw).toMatch(/YuGothic|YaHei/);
    expect(raw).toContain('MalgunGothic');
  }, 60_000);
  it('a word of thousands of letters is broken quickly, a few measures per line', () => {
    let calls = 0;
    /* a fake width: every letter is 10 wide, measured letter by letter like a real font */
    const width = (t: string) => { calls++; return Array.from(t).length * 10; };
    const word = Array.from({ length: 3000 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('');
    const t0 = performance.now();
    const lines = wrapText(`Plain ${word} end`, 455, width);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(lines[0]).toBe('Plain');
    expect(lines.slice(1, -1).every(l => Array.from(l).length === 45)).toBe(true);
    expect(lines.join('').replace(/^Plain|end$/g, '').replace(/ /g, '')).toBe(word);
    expect(lines[lines.length - 1]).toMatch(/ end$/);
    expect(calls).toBeLessThan(3000 + 67 * 12 + 10);
  });
  it('a long word never loses or splits a letter, even when nothing fits', () => {
    expect(wrapText('😀😀😀', 5, t => Array.from(t).length * 10)).toEqual(['😀', '😀', '😀']);
    expect(wrapText('aaaa bb', 25, t => t.length * 10)).toEqual(['aa', 'aa', 'bb']);
    expect(wrapText('  ', 100, t => t.length)).toEqual([]);
  });
  it('control characters are dropped, not drawn as ?', async () => {
    expect(pdfText('a\u0000b\u0007c\u001bd\uFFFEe\uFFFF\u000Bf\tg\nh')).toBe('abcdef\tg\nh');
    const pdf = await PDFDocument.create();
    const kit = await textKit(pdf, 'show\u001b[0m done');
    expect(kit.wrap('show\u001b[0m\u0007 done', 12, false, 500)).toEqual(['show[0m done']);
  });
  it('plain text never asks for the large fonts', async () => {
    const asked: string[] = [];
    await textKit(await PDFDocument.create(), 'Ελληνικά', async n => { asked.push(n); throw new Error('none'); });
    expect(asked.some(n => /^(msyh|YuGoth)/.test(n))).toBe(false);
  });
});
