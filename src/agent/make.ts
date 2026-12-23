// What an AI app makes from pictures: marks on a copy of one, and a story from several. Both come as short lines, the same
// way show_on_screen takes them ("box 120,80,300,40 Press this"), in the picture's own pixels.
import type { Item } from '../api';
import type { Box } from '../core/compare';
import { fitText, MARKER, weight, type Mark } from '../core/marks';
import { FULL, newStory, sid, type Scene, type Story, type View } from '../story/model';

const RED = '#e5484d', MOST_TEXT = 200;
const KINDS = 'box x,y,width,height; circle x,y,width,height; highlight x,y,width,height; magnify x,y,width,height; cover x,y,width,height (black); spotlight x,y,width,height (dims the rest, not in a story); arrow x,y,tipx,tipy; step x,y or x,y,number; text x,y';
const wrong = (line: string, why: string): never => { throw new Error(`"${line.slice(0, 60)}": ${why}`); };
/** Text on one line, without signs that hide or turn it around. */
const plain = (t: string, most: number) => t.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/ {2,}/g, ' ').trim().slice(0, most);
const split = (line: string): [kind: string, first: string, rest: string] => { const m = /^\s*(\S+)\s*(\S*)\s*([\s\S]*)$/.exec(line); return m ? [m[1], m[2], m[3]] : ['', '', '']; };
const numbers = (line: string, t: string): number[] => {
  const v = t.split(',').map(n => (/^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN));
  return v.every(Number.isFinite) ? v : wrong(line, 'after the kind come its numbers, with commas and no spaces: box 120,80,300,40 Press this');
};
function area(line: string, v: number[], W: number, H: number): Box {
  if (v.length !== 4 || v[2] < 1 || v[3] < 1) wrong(line, 'those numbers do not fit. It takes x,y,width,height');
  if (v[0] < 0 || v[1] < 0 || v[0] >= W || v[1] >= H) wrong(line, `that is outside the picture, which is ${W} x ${H} pixels`);
  return { x: v[0], y: v[1], w: Math.min(v[2], W - v[0]), h: Math.min(v[3], H - v[1]) };
}

/** One line as marks (a box with words is a box and a text). `step` counts on from the last one. */
function markOf(line: string, W: number, H: number, step: { n: number }, lw: number, view: Box): Mark[] {
  const [kind, nums, rest] = split(line), text = plain(rest, MOST_TEXT), size = lw * 8, gap = lw * 3;
  const say = (x: number, y: number, up?: number): Mark[] => {
    if (!text) return [];
    const at = (v: number) => fitText({ t: 'text', color: RED, x, y: v, x2: x, y2: v, text }, view, size);
    const m = at(y), high = m.text!.split('\n').length * size * 1.25;
    /* no room under it: over it */
    return [up !== undefined && y + high > view.y + view.h && up - high >= view.y ? at(up - high) : m];
  };
  const boxes: Record<string, [Mark['t'], string]> = { box: ['box', RED], circle: ['ellipse', RED], highlight: ['marker', MARKER], magnify: ['magnify', RED], cover: ['redact', '#1d1f29'], spotlight: ['spot', RED] };
  if (Object.hasOwn(boxes, kind)) {
    const b = area(line, numbers(line, nums), W, H), [t, color] = boxes[kind];
    return [{ t, color, x: b.x, y: b.y, x2: b.x + b.w, y2: b.y + b.h }, ...say(b.x, b.y + b.h + gap, b.y - gap)];
  }
  if (kind !== 'arrow' && kind !== 'step' && kind !== 'text') return wrong(line, `the kinds are ${KINDS}`);
  const v = numbers(line, nums), on = (x: number, y: number) => x >= 0 && y >= 0 && x <= W && y <= H;
  if (kind === 'arrow' ? v.length !== 4 : kind === 'step' ? v.length !== 2 && !(v.length === 3 && Number.isInteger(v[2]) && v[2] > 0 && v[2] < 100) : v.length !== 2) wrong(line, `those numbers do not fit. ${KINDS}`);
  if (!on(v[0], v[1]) || (kind === 'arrow' && !on(v[2], v[3]))) wrong(line, `that is outside the picture, which is ${W} x ${H} pixels`);
  const [x, y] = v;
  if (kind === 'arrow') return [{ t: 'arrow', color: RED, x, y, x2: v[2], y2: v[3] }, ...(v[3] > y ? say(x, y - gap - size * 1.25) : say(x, y + gap))];
  if (kind === 'text') return text ? say(x, y) : wrong(line, 'say which text');
  step.n = v[2] ?? step.n + 1;
  const r = lw * 5.5, right = x < view.x + view.w * 0.7;
  return [{ t: 'num', color: RED, x, y, x2: x, y2: y, n: step.n }, ...(right ? say(x + r + gap, y - size * 0.6) : say(x, y + r + gap, y - r - gap))];
}

/** The marks for a copy of one picture; `crop` is the part that is kept. What is to be covered comes apart: it is burned
 *  in before anything is drawn. */
export function marksOf(lines: unknown, W: number, H: number, crop?: Box): { marks: Mark[]; covers: Box[] } {
  const list = (Array.isArray(lines) ? lines : []).filter((l): l is string => typeof l === 'string'), step = { n: 0 }, view = crop ?? { x: 0, y: 0, w: W, h: H };
  const all = list.flatMap(l => markOf(l, W, H, step, weight(view.w, view.h), view));
  return { marks: all.filter(m => m.t !== 'redact'), covers: all.filter(m => m.t === 'redact').map(m => ({ x: m.x, y: m.y, w: m.x2 - m.x, h: m.y2 - m.y })) };
}
export const cropOf = (v: unknown, W: number, H: number): Box | undefined => (Array.isArray(v) ? area(`area ${v.join(',')}`, v.map(Number), W, H) : undefined);

/** The part to move in on, with some room around it, in the picture's own shape. Never so close that
 *  it is not seen where it is. */
function near(b: Box, W: number, H: number): View {
  const k = Math.min(1, Math.max((b.w / W) * 1.25, (b.h / H) * 1.25, 0.45)), at = (mid: number) => Math.min(1 - k, Math.max(0, mid - k / 2));
  return { x: at((b.x + b.w / 2) / W), y: at((b.y + b.h / 2) / H), w: k, h: k };
}
/** Long enough to read. */
const seconds = (t: string) => Math.min(12, Math.max(4, Math.round(2 + t.split(/\s+/).length * 0.4)));

/** Which picture a scene's line begins with, by its file (which may hold spaces: the longest that fits) or its number. */
export function pictureIn(line: string, items: Item[]): { item: Item; name: string; rest: string } | null {
  const t = /^\s*picture\s+([\s\S]*)$/.exec(line)?.[1];
  if (t === undefined) return null;
  const fits = (n: string) => t.startsWith(n) && (t.length === n.length || /\s/.test(t[n.length]));
  const all = items.flatMap(item => [item.file, ...(item.num > 0 ? [`#${item.num}`] : [])].filter(fits).map(name => ({ item, name, rest: t.slice(name.length) })));
  return all.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

/** A story from its lines: "picture ss1.png What it shows" and "card Some words" each begin a scene; "zoom x,y,width,height"
 *  and marks belong to the picture above them. Its pictures' collection is filled in by door.rs. */
export function storyOf(title: string, lines: unknown, items: Item[]): Story {
  const st = newStory(title), step = { n: 0 };
  let on: { s: Scene; i: Item } | null = null;
  for (const line of (Array.isArray(lines) ? lines : []).filter((l): l is string => typeof l === 'string')) {
    const [kind, first, rest] = split(line);
    if (kind === 'card') {
      const words = plain(`${first} ${rest}`, 300) || wrong(line, 'say what the card says');
      on = null;
      st.scenes.push({ id: sid(), kind: 'text', title: words, caption: '', seconds: Math.max(3, seconds(words) - 1), ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });
    } else if (kind === 'picture') {
      const { item: i, rest: words } = pictureIn(line, items) ?? wrong(line, `there is no picture ${first} there`), caption = plain(words, 500);
      const s: Scene = { id: sid(), kind: 'picture', ref: { collection: '', file: i.file }, title: '', caption, seconds: seconds(caption), ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [], ...(i.cursor ? { cursor: i.cursor } : {}) };
      on = { s, i }; step.n = 0;
      st.scenes.push(s);
    } else if (!on) wrong(line, 'begin with a scene: picture ss1.png What it shows, or card Some words');
    else if (kind === 'zoom') on!.s.to = near(area(line, numbers(line, first), on!.i.w, on!.i.h), on!.i.w, on!.i.h);
    else if (kind === 'spotlight') wrong(line, 'a story has no spotlight. Use zoom');
    else on!.s.marks.push(...markOf(line, on!.i.w, on!.i.h, step, weight(on!.i.w, on!.i.h), { x: 0, y: 0, w: on!.i.w, h: on!.i.h }));
  }
  if (!st.scenes.some(s => s.kind === 'picture')) throw new Error('Give the story at least one picture: picture ss1.png What it shows');
  return st;
}
