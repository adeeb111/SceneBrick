// Undo for Edit. A step keeps either one layer (pixels, mask and marks) or the whole picture (for crop, turn, resize
// and straighten). Steps are dropped oldest first once they pass a memory budget, so a big picture cannot fill RAM.

export interface LayerLike { c: HTMLCanvasElement; mask: HTMLCanvasElement | null; marks: unknown[]; visible?: boolean; opacity?: number; blend?: GlobalCompositeOperation }
/** How a layer is shown: kept with whole-picture steps, since some (AI cut-out) hide the other layers. */
export type Look = { visible?: boolean; opacity?: number; blend?: GlobalCompositeOperation };
type LayerStep<L> = { kind: 'layer'; layer: L; data: ImageData; mask: ImageData | null; marks: unknown[] };
/** `geo`: Draw's shapes (as a picture, and as shapes) before a crop, turn or resize, which moves them too. */
type DocStep<L> = { kind: 'doc'; layers: { layer: L; c: HTMLCanvasElement; mask: HTMLCanvasElement | null; marks: unknown[]; look: Look }[]; w: number; h: number; active: L; brush: Map<string, HTMLCanvasElement>; geo?: Geo };
export type Geo = { overlay: HTMLCanvasElement | null; shapes: string | null; box: { x: number; y: number; w: number; h: number } };
/** The edit list (Adjust panel) as it was, with copies of its Brush masks. */
type ListStep = { kind: 'list'; list: string; masks: Map<string, HTMLCanvasElement> };
/** `at`: the state undoing this step goes back to (see `cur`). */
export type Step<L> = (LayerStep<L> | DocStep<L> | ListStep) & { bytes: number; at?: number };

const BUDGET = 600 * 1024 * 1024, MAX = 40;

export class History<L extends LayerLike> {
  undo: Step<L>[] = [];
  redo: Step<L>[] = [];
  /** Counts every change, so autosave can tell whether anything is new. */
  changes = 0;
  /** Which state the picture is in: a new number for each change, the old one again after undo, so Save can tell
   *  whether undo went back to what was saved. */
  cur = 0;
  private seq = 0;

  layerStep(l: L, w: number, h: number): Step<L> {
    const data = l.c.getContext('2d')!.getImageData(0, 0, w, h);
    const mask = l.mask ? l.mask.getContext('2d')!.getImageData(0, 0, w, h) : null;
    return { kind: 'layer', layer: l, data, mask, marks: [...l.marks], bytes: data.data.length + (mask?.data.length ?? 0) };
  }

  /** The whole picture, with copies of the Brush masks (they are cropped and turned with it). */
  docStep(layers: L[], w: number, h: number, active: L, brush: Map<string, HTMLCanvasElement> = new Map(), geo?: Geo): Step<L> {
    const copy = (c: HTMLCanvasElement | null) => {
      if (!c) return null;
      const n = document.createElement('canvas'); n.width = c.width; n.height = c.height;
      n.getContext('2d')!.drawImage(c, 0, 0);
      return n;
    };
    const all = layers.map(layer => ({ layer, c: copy(layer.c)!, mask: copy(layer.mask), marks: [...layer.marks], look: { visible: layer.visible, opacity: layer.opacity, blend: layer.blend } }));
    const kept = new Map([...brush].map(([id, c]) => [id, copy(c)!]));
    const bytes = all.reduce((t, x) => t + w * h * 4 * (x.mask ? 2 : 1), 0) + [...kept.values()].reduce((t, c) => t + c.width * c.height * 4, 0)
      + (geo?.overlay ? geo.overlay.width * geo.overlay.height * 4 : 0);
    return { kind: 'doc', layers: all, w, h, active, brush: kept, bytes, geo };
  }

  listStep(list: unknown, masks: Map<string, HTMLCanvasElement>): Step<L> {
    const copy = new Map<string, HTMLCanvasElement>();
    let bytes = 0;
    for (const [id, c] of masks) {
      const n = document.createElement('canvas'); n.width = c.width; n.height = c.height;
      n.getContext('2d')!.drawImage(c, 0, 0);
      copy.set(id, n); bytes += c.width * c.height * 4;
    }
    const json = JSON.stringify(list);
    return { kind: 'list', list: json, masks: copy, bytes: bytes + json.length };
  }

  push(s: Step<L>): void {
    s.at = this.cur; this.cur = ++this.seq;
    this.undo.push(s);
    this.redo.length = 0;
    this.changes++;
    let total = this.undo.reduce((t, x) => t + x.bytes, 0);
    while (this.undo.length > 1 && (this.undo.length > MAX || total > BUDGET)) total -= this.undo.shift()!.bytes;
  }

  /** Undo or redo took `off` from one list and put `back` on the other: the picture is in `off`'s state again. */
  moved(off: Step<L>, back: Step<L>): void { back.at = this.cur; this.cur = off.at ?? 0; }

  clear(): void { this.undo.length = 0; this.redo.length = 0; }
}
