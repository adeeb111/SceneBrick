import { describe, it, expect } from 'vitest';
import { layOut } from '../src/core/areas';
import { rowsOf, tableHtml, tableWords } from '../src/core/table';
import { wordsToTsv } from '../src/core/extras';
import { toCheck, worthCopying, type Word } from '../src/core/ocr';

const r = (x: number, y: number, w: number, h: number) => ({ r: { x, y, w, h } });

describe('several areas as one picture', () => {
  it('puts areas side by side when they stand beside each other, else under each other in the order picked', () => {
    expect(layOut([r(0, 0, 100, 50), r(300, 10, 80, 50)])).toEqual({ w: 192, h: 50, at: [[0, 0], [112, 0]] });
    expect(layOut([r(0, 400, 100, 50), r(0, 0, 80, 60)])).toEqual({ w: 100, h: 122, at: [[0, 0], [0, 62]] });
    /* beside each other but at other heights: under each other */
    expect(layOut([r(0, 0, 100, 50), r(300, 300, 80, 50)]).h).toBe(112);
    expect(layOut([r(5, 5, 30, 20)])).toEqual({ w: 30, h: 20, at: [[0, 0]] });
  });
});

describe('a table from a picture', () => {
  const w = (s: string, x: number, y: number, line: number): Word => ({ s, x, y, w: s.length * 10, h: 16, c: 90, line });
  /* read column by column, as the reader often does: the lines are the columns */
  const port = [w('Port', 0, 0, 0), w('1/1/1', 0, 30, 1), w('1/1/2', 0, 60, 2), w('Admin', 200, 0, 3), w('Up', 200, 30, 4), w('Up', 200, 60, 5), w('Errors', 400, 0, 6), w('0', 450, 30, 7), w('12', 440, 60, 8)];
  it('keeps the rows, whatever order the text was read in, and numbers under their heading', () => {
    expect(rowsOf(wordsToTsv(port))).toEqual([['Port', 'Admin', 'Errors'], ['1/1/1', 'Up', '0'], ['1/1/2', 'Up', '12']]);
  });
  it('leaves an empty cell where a row has none', () => {
    expect(rowsOf(wordsToTsv([...port, w('1/1/3', 0, 90, 9), w('7', 450, 90, 10)]))[3]).toEqual(['1/1/3', '', '7']);
  });
  it('keeps a column that is mostly empty', () => {
    const head = [w('Port', 0, 0, 0), w('Admin', 200, 0, 0), w('Oper', 400, 0, 0), w('Error', 600, 0, 0)];
    const row = (n: number, ...c: string[]) => c.flatMap((s, i) => (s ? [w(s, i * 200, n * 30, n)] : []));
    expect(rowsOf(wordsToTsv([...head, ...row(1, '1/1/1', 'Up', 'Up'), ...row(2, '1/1/2', 'Up', 'Down', 'CRC'), ...row(3, '1/1/3', '', 'Up')])))
      .toEqual([['Port', 'Admin', 'Oper', 'Error'], ['1/1/1', 'Up', 'Up', ''], ['1/1/2', 'Up', 'Down', 'CRC'], ['1/1/3', '', 'Up', '']]);
  });
  it('marks what is not a plain number as text, so 1/1/2 is no date', () => {
    const h = tableHtml([['Port', 'In'], ['1/1/2', '1,204'], ['007', '<b>'], ['=1+1', '-3.5']]);
    expect(h).toContain("'\\@'\">1/1/2</td>");
    expect(h).toContain("'\\@'\">007</td>");
    expect(h).toContain("'\\@'\">=1+1</td>");
    expect(h).toContain('<td>1,204</td>');
    /* still a number, and written as it was */
    expect(tableHtml([['7.10', '1,204.50']])).toContain(`<td style="mso-number-format:'0\\.00'">7.10</td><td style="mso-number-format:'#\\,##0\\.00'">1,204.50</td>`);
    expect(h).toContain('<td>-3.5</td>');
    expect(h).toContain('&lt;b&gt;');
  });
  it('keeps cells the reader was unsure of, and says which to check', () => {
    const unsure = [...port.filter(x => x.s !== '1/1/2'), { ...w('1/1/72', 0, 60, 2), c: 7 }, { ...w('|', 600, 60, 9), c: 5 }];
    const kept = worthCopying(unsure, true);
    expect(rowsOf(wordsToTsv(kept))[2]).toEqual(['1/1/72', 'Up', '12']);
    expect(toCheck(kept)).toBe('. Check: 1/1/72');
    expect(toCheck(port)).toBe('');
    /* plain text keeps ports and addresses, not the specks around them */
    expect(worthCopying([{ ...w('10.0.0.1', 0, 0, 0), c: 9 }, { ...w('0', 90, 0, 0), c: 9 }, { ...w('ae', 120, 0, 0), c: 9 }]).map(x => x.s)).toEqual(['10.0.0.1']);
  });
});

describe('a table in a picture of a whole window', () => {
  it('leaves the menu, the heading and the words under it out', () => {
    const at = (s: string, x: number, line: number): Word => ({ s, x, y: line * 30, w: s.length * 8, h: 14, c: 90, line });
    const words = [at('File', 0, 0), at('Edit', 60, 0), at('View', 120, 0), at('Help', 700, 0), at('Ports', 200, 3), at('overview', 246, 3),
      at('Port', 200, 5), at('Admin', 400, 5), at('Oper', 600, 5), at('1/1/1', 200, 6), at('Up', 400, 6), at('Up', 600, 6), at('1/1/2', 200, 7), at('Up', 400, 7), at('Down', 600, 7),
      at('Last', 200, 9), at('refresh', 240, 9), at('today', 304, 9)];
    expect(rowsOf(wordsToTsv(tableWords(words)))).toEqual([['Port', 'Admin', 'Oper'], ['1/1/1', 'Up', 'Up'], ['1/1/2', 'Up', 'Down']]);
  });
  it('reads a table with drawn lines whole: the lines are no cells', () => {
    const at = (s: string, x: number, line: number): Word => ({ s, x, y: line * 55, w: s.length * 12, h: 20, c: 90, line });
    const grid = [['City', 'Month', 'Sales', 'Units'], ['Ottawa', 'March', '1250', '42'], ['Toronto', 'April', '3980', '117'], ['Montreal', 'May', '2075', '66'], ['Halifax', 'June', '815', '29']];
    /* as the reader gave it: a bar for each line between the columns, one at the edges, now and then stuck to a word */
    const words = grid.flatMap((r, line) => [
      at('|', 0, line), ...r.map((s, k) => at(line === 1 && k === 0 ? `|${s}` : s, 10 + k * 225 - (line === 1 && k === 0 ? 12 : 0), line)),
      ...[1, 2, 3].map(k => at('|', k * 225 - 8, line)), at(line === 2 ? '|' : '¦', 900, line),
    ]);
    expect(rowsOf(wordsToTsv(tableWords(words)))).toEqual(grid);
  });
});
