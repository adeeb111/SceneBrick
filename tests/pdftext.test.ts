import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { textKit, needsUnicode } from '../src/core/pdftext';

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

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
});
