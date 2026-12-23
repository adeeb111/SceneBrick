// A table read from a picture, on the clipboard so a spreadsheet or a document takes it as a table.
import { toCheck, worthCopying, type Word } from './ocr';
import { wordsToTsv } from './extras';
import { toRows } from './compare';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/* a plain number is left a number; anything else is marked as text, or a spreadsheet turns 1/1/2 into a date and 007 into 7 */
const NUMBER = /^-?(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/;

/** How a number is written, so 7.10 does not come out as 7.1. */
const shape = (c: string) => `${c.includes(',') ? '#\\,##0' : '0'}${c.includes('.') ? `\\.${'0'.repeat(c.length - c.indexOf('.') - 1)}` : ''}`;

export function rowsOf(tsv: string): string[][] {
  return tsv.split('\n').filter(l => l.trim()).map(l => l.split('\t').map(c => c.trim()));
}
export function tableHtml(rows: string[][]): string {
  const wide = Math.max(0, ...rows.map(r => r.length));
  return `<table>${rows.map(r => `<tr>${Array.from({ length: wide }, (_, i) => r[i] ?? '').map(c => (NUMBER.test(c) ? (/\.\d*0$/.test(c) ? `<td style="mso-number-format:'${shape(c)}'">${c}</td>` : `<td>${c}</td>`) : `<td style="mso-number-format:'\\@'">${esc(c)}</td>`)).join('')}</tr>`).join('')}</table>`;
}

const RULE = /^[|¦│┃‖]+|[|¦│┃‖]+$/g;
/** The table's drawn lines, which the reader takes for "|": a bar alone is no cell, and one stuck to a word is cut off.
 *  Left in, a bar between two columns stood under neither, and the table ended after its first row. */
export function noRules(words: Word[]): Word[] {
  return words.flatMap(w => {
    const s = w.s.replace(/^[|¦│┃‖]+/, ''), lead = w.s.length - s.length, t = s.replace(RULE, '');
    if (!t) return [];
    if (t === w.s) return [w];
    const per = w.w / w.s.length;
    return [{ ...w, s: t, x: w.x + lead * per, w: t.length * per }];
  });
}

/** Only the words of the table: the longest run of rows whose cells stand under each other. A whole window has menus and
 *  headings around it that are no part of it. All the words when there is no such run. */
export function tableWords(read: Word[]): Word[] {
  const words = noRules(read), rows = toRows(words), under = (p: { x: number; w: number }, q: { x: number; w: number }) => p.x < q.x + q.w && q.x < p.x + p.w;
  let best = { from: 0, to: 0, size: 0 };
  for (let from = 0; from < rows.length; from++) {
    if (rows[from].cells.length < 2) continue;
    /* the columns so far, as wide as their widest cell */
    const cols = rows[from].cells.map(c => ({ x: c.x, w: c.w }));
    let to = from, size = cols.length, full = 1;
    for (let i = from + 1; i < rows.length; i++) {
      const r = rows[i], hits = r.cells.map(c => cols.filter(k => under(c, k)));
      /* far below: another part of the window. A cell across two columns, or in none: not a row of this table */
      if (r.y - (rows[to].y + rows[to].h) > Math.max(r.h, rows[to].h) * 3 || hits.some(h => h.length !== 1)) break;
      if (r.cells.length > 1) full++;
      r.cells.forEach((c, k) => { const col = hits[k][0], x2 = Math.max(col.x + col.w, c.x + c.w); col.x = Math.min(col.x, c.x); col.w = x2 - col.x; });
      to = i; size += r.cells.length;
    }
    /* one lone line under it (a caption) is not a row */
    while (to > from && rows[to].cells.length < 2) { to--; size--; }
    if (full > 1 && size > best.size) best = { from, to, size };
  }
  if (!best.size) return words;
  const top = rows[best.from].y, end = rows[best.to].y + rows[best.to].h, cells = rows.slice(best.from, best.to + 1).flatMap(r => r.cells);
  const x1 = Math.min(...cells.map(c => c.x)), x2 = Math.max(...cells.map(c => c.x + c.w));
  return words.filter(w => { const y = w.y + w.h / 2; return y >= top && y <= end && w.x + w.w > x1 - 1 && w.x < x2 + 1; });
}

/** Copies the table in these words (read with minConf 0) and says which cells to check; null when they are not one (fewer than two columns or rows). */
export async function copyTable(read: Word[]): Promise<{ rows: number; cols: number; check: string } | null> {
  const words = tableWords(worthCopying(read, true)), tsv = wordsToTsv(words), rows = rowsOf(tsv), cols = Math.max(0, ...rows.map(r => r.length));
  if (rows.length < 2 || cols < 2) return null;
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob([rows.map(r => r.join('\t')).join('\n')], { type: 'text/plain' }),
    'text/html': new Blob([tableHtml(rows)], { type: 'text/html' }),
  })]);
  return { rows: rows.length, cols, check: toCheck(words) };
}
