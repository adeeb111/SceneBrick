// Pictures dropped on Studio from Explorer. The page gets their contents, never a path, and adds them to a collection
// as the next numbers (checked like every picture from outside). The original files are left where they are.
import { api, toast, errText, type Item } from '../api';

const PIC = /\.(png|jpe?g|bmp|gif|webp|ico)$/i;

/* set while a picture is being dragged out of Studio, so dropping it back on Studio does nothing */
let own = false;
export const ownDrag = (on: boolean): void => { own = on; };

/** Whether a drag carries files from outside (not a card or scene dragged inside the page, nor our own drag out). */
export const hasFiles = (e: DragEvent): boolean => !own && !!e.dataTransfer?.types.includes('Files');

/** The dropped files. Read them before any await: the browser empties the list once the drop handler returns. */
export const droppedFiles = (e: DragEvent): File[] => [...(e.dataTransfer?.files ?? [])];

/** Adds the dropped pictures to `collection`, in the order dropped; anything else is named in a message. */
export async function importDropped(files: File[], collection: string | Promise<string>): Promise<Item[]> {
  const pics = files.filter(f => PIC.test(f.name));
  if (!pics.length) { toast('Drop pictures: PNG, JPG, BMP, GIF or WebP.', true); return []; }
  /* said first, so an import error below stays on screen instead of being replaced */
  if (pics.length < files.length) toast(`${files.length - pics.length} not a picture, left out.`, true);
  const out: Item[] = [];
  for (const f of pics) {
    try { out.push(await api.importBytes(await collection, f.name, new Uint8Array(await f.arrayBuffer()))); } catch (err) { toast(errText(err), true); }
  }
  return out;
}

/** The first dropped picture, or null (with a message) when none is one. */
export function firstPicture(files: File[]): File | null {
  const f = files.find(x => PIC.test(x.name));
  if (!f) toast('Drop pictures: PNG, JPG, BMP, GIF or WebP.', true);
  return f ?? null;
}

/* a picture dropped on Edit waits here for the editor: it opens as an untitled copy, the file itself is never touched */
let held: File | null = null;
export const holdDropped = (f: File): void => { held = f; };
export const takeDropped = (): File | null => { const f = held; held = null; return f; };
