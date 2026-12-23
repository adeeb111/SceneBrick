// Where a text an AI app waits for stands among the words read from the screen. Whole words only: waiting for
// "connected" is not over while the screen says "Disconnected".
import type { Word } from '../core/ocr';
import { bare, places } from '../core/match';

export function textAt(words: Word[], want: string): [number, number, number, number][] {
  if (bare(want).length < 2) throw new Error('Give a text with at least two letters or digits.');
  let text = '';
  const at = words.map(w => { const from = text ? text.length + 1 : 0; text += (text ? ' ' : '') + w.s; return { w, from, to: text.length }; });
  const letter = (i: number) => i >= 0 && i < text.length && /[\p{L}\p{N}]/u.test(text[i]);
  return places(text, [want]).filter(([from, to]) => !letter(from - 1) && !letter(to)).map(([from, to]) => {
    const on = at.filter(a => a.from < to && a.to > from).map(a => a.w);
    const x = Math.min(...on.map(w => w.x)), y = Math.min(...on.map(w => w.y));
    return [x, y, Math.max(...on.map(w => w.x + w.w)) - x, Math.max(...on.map(w => w.y + w.h)) - y];
  });
}
