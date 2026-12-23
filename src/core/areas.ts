// Several areas of one screen as one picture, in the order they were picked.
import { cut, type Mark } from './marks';

export interface Area { r: { x: number; y: number; w: number; h: number }; marks: Mark[] }
const GAP = 12;

/** Where each area goes: side by side when they stand beside each other on the screen, else one under the other. */
export function layOut(areas: Pick<Area, 'r'>[]): { w: number; h: number; at: [number, number][] } {
  const rs = areas.map(a => a.r);
  const top = Math.max(...rs.map(r => r.y)), low = Math.min(...rs.map(r => r.y + r.h));
  /* beside each other: they share at least half of the lowest one's height, and none is over another */
  const apart = rs.every((a, i) => rs.every((b, j) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x));
  const across = rs.length > 1 && apart && low - top >= Math.min(...rs.map(r => r.h)) / 2;
  let x = 0, y = 0;
  const at = rs.map(r => { const p: [number, number] = [x, y]; if (across) x += r.w + GAP; else y += r.h + GAP; return p; });
  return across ? { w: x - GAP, h: Math.max(...rs.map(r => r.h)), at } : { w: Math.max(...rs.map(r => r.w)), h: y - GAP, at };
}

/** An area with the black-outs of all of them: what is hidden in one stays hidden where another shows the same place. */
export const hiddenIn = (areas: Area[], a: Area): Mark[] => [...a.marks, ...areas.filter(b => b !== a).flatMap(b => b.marks.filter(m => m.t === 'redact'))];

export function join(src: CanvasImageSource, areas: Area[]): OffscreenCanvas {
  const { w, h, at } = layOut(areas);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  areas.forEach((a, i) => { const one = cut(src, a.r, hiddenIn(areas, a)); g.drawImage(one, ...at[i]); one.width = one.height = 0; });
  return c;
}
