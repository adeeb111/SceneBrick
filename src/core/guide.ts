// What a collection's guide says about its pictures: its title, the pictures left out, and for each picture the
// black-outs, the click and the part to show, as the person set them in Tutorial. Story and Export follow it too.
import { api, type Item } from '../api';

export type Box = [x: number, y: number, w: number, h: number];
export interface Guide { kind: 'tutorial'; v: 1; title: string; skip: string[]; zoom: boolean; hide: boolean;
  /** steps already given a suggested title on opening */
  tried: string[];
  /** the black-outs as the person left them, for this picture only */
  own: Record<string, { sha: string; boxes: Box[] }>;
  click: Record<string, [number, number] | null>;
  /** the part of the picture a step shows */
  part: Record<string, { sha: string; box: Box }> }
export const GUIDE = 'Tutorial';

const nums = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every(x => typeof x === 'number' && isFinite(x));
const plain = <T,>(o: Record<string, T> | undefined, good: (v: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => good(v)));
const names = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

/** Never fails: a damaged file, or a damaged part of it, counts as none. */
export async function guideOf(collection: string): Promise<Guide> {
  const fresh: Guide = { kind: 'tutorial', v: 1, title: collection, skip: [], zoom: true, hide: true, tried: [], own: {}, click: {}, part: {} };
  try {
    const j = JSON.parse((await api.sceneRead(collection, GUIDE)) ?? 'null');
    if (j?.kind !== 'tutorial') return fresh;
    return { ...fresh, ...j, title: typeof j.title === 'string' && j.title ? j.title : collection, skip: names(j.skip), tried: names(j.tried),
      own: plain(j.own as Guide['own'], v => !!v && Array.isArray(v.boxes) && v.boxes.every(b => nums(b, 4))),
      click: plain(j.click as Guide['click'], v => v === null || nums(v, 2)),
      part: plain(j.part as Guide['part'], v => !!v && nums(v.box, 4) && v.box[2] > 9 && v.box[3] > 9) };
  } catch { return fresh; }
}
/** Where a picture shows its click: where the person put it, else where the mouse was. */
export const clickIn = (g: Guide, it: Item): [number, number] | null => (g.click[it.file] !== undefined ? g.click[it.file] : it.cursor ?? null);
export const boxesIn = (g: Guide, it: Item): Box[] | null => { const o = g.own[it.file]; return o && o.sha === it.sha256 ? o.boxes : null; };
export const partIn = (g: Guide, it: Item): Box | null => { const o = g.part[it.file]; return o && o.sha === it.sha256 ? o.box : null; };
