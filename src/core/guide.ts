// What a collection's guide says about its pictures: its title, the pictures left out, and for each picture the
// black-outs, the click and the part to show, as the person set them in Tutorial. Story and Export follow it too.
import { api, type Item } from '../api';

export type Box = [x: number, y: number, w: number, h: number];
export interface Guide { kind: 'tutorial'; v: 1; title: string; skip: string[]; zoom: boolean; hide: boolean;
  /** steps already given a suggested title on opening */
  tried: string[];
  /** the black-outs as the person left them, for this picture only */
  own: Record<string, { sha: string; boxes: Box[]; w?: number; h?: number }>;
  click: Record<string, [number, number] | null>;
  /** the picture's size when the click was set: cropped since, the place is not known any more */
  size: Record<string, [number, number]>;
  /** the part of the picture a step shows */
  part: Record<string, { sha: string; box: Box; w?: number; h?: number }> }
export const GUIDE = 'Tutorial';

const nums = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(x => typeof x === 'number' && isFinite(x));
const plain = <T,>(o: Record<string, T> | undefined, good: (v: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => good(v)));
const names = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

/** Never fails: a damaged file, or a damaged part of it, counts as none. */
export async function guideOf(collection: string): Promise<Guide> {
  const fresh: Guide = { kind: 'tutorial', v: 1, title: collection, skip: [], zoom: true, hide: true, tried: [], own: {}, click: {}, size: {}, part: {} };
  try {
    const j = JSON.parse((await api.sceneRead(collection, GUIDE)) ?? 'null');
    if (j?.kind !== 'tutorial') return fresh;
    return { ...fresh, ...j, title: typeof j.title === 'string' && j.title ? j.title : collection, skip: names(j.skip), tried: names(j.tried),
      own: plain(j.own as Guide['own'], v => !!v && Array.isArray(v.boxes) && v.boxes.every(b => nums(b, 4))),
      click: plain(j.click as Guide['click'], v => v === null || nums(v, 2)),
      size: plain(j.size as Guide['size'], v => nums(v, 2)),
      part: plain(j.part as Guide['part'], v => !!v && nums(v.box, 4) && v.box[2] > 9 && v.box[3] > 9) };
  } catch { return fresh; }
}
/** Set for this picture, or for it before a change that kept its size (an arrow, a blur): what was set still fits. */
const fits = (o: { sha: string; w?: number; h?: number } | undefined, it: Item) => !!o && (o.sha === it.sha256 || (o.w === it.w && o.h === it.h));
/** Where a picture shows its click: where the person put it, else where the mouse was. */
export function clickIn(g: Guide, it: Item): [number, number] | null {
  const c = g.click[it.file], z = g.size[it.file];
  return c === undefined ? it.cursor ?? null : z && (z[0] !== it.w || z[1] !== it.h) ? null : c;
}
export const boxesIn = (g: Guide, it: Item): Box[] | null => { const o = g.own[it.file]; return fits(o, it) ? o.boxes : null; };
export const partIn = (g: Guide, it: Item): Box | null => { const o = g.part[it.file]; return fits(o, it) ? o.box : null; };
/** Asked before anything leaves with such a picture. True: go on. */
export async function staleOk(g: Guide, items: Item[]): Promise<boolean> {
  const old = items.filter(it => staleIn(g, it));
  if (!old.length) return true;
  const { dialog, esc } = await import('../ui/dom');
  const r = await dialog('Black-outs are gone', `<p style="margin:0">${esc(old.map(i => i.label).join(', '))} ${old.length === 1 ? 'was' : 'were'} cropped or resized after you blacked something out. Open ${old.length === 1 ? 'it' : 'them'} in Tutorial and black it out again.</p>`,
    [['', 'Stop', 'primary'], ['ok', 'Export anyway']]);
  return r?.value === 'ok';
}
/** The black-outs drawn on this picture no longer fit: it was cropped or resized since. */
export const staleIn = (g: Guide, it: Item): boolean => !!g.own[it.file]?.boxes.length && !boxesIn(g, it);
