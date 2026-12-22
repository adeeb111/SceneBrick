// A table read from a picture, on the clipboard so a spreadsheet or a document takes it as a table.
import { toCheck, worthCopying, type Word } from './ocr';
import { wordsToTsv } from './extras';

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

/** Copies the table in these words (read with minConf 0) and says which cells to check; null when they are not one (fewer than two columns or rows). */
export async function copyTable(read: Word[]): Promise<{ rows: number; cols: number; check: string } | null> {
  const words = worthCopying(read, true), tsv = wordsToTsv(words), rows = rowsOf(tsv), cols = Math.max(0, ...rows.map(r => r.length));
  if (rows.length < 2 || cols < 2) return null;
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob([rows.map(r => r.join('\t')).join('\n')], { type: 'text/plain' }),
    'text/html': new Blob([tableHtml(rows)], { type: 'text/html' }),
  })]);
  return { rows: rows.length, cols, check: toCheck(words) };
}
