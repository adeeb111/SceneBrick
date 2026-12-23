// One picture open in Edit, Draw and Story at once. Switching hands the picture across and keeps each side's work as
// it was (tools, zoom, undo, edits, scenes): the sides not shown are parked off the page, not closed. Edit holds the
// picture and its photo edits; Draw holds shapes, arrows and text on top of it; Story makes scenes from the result.
// Saving the picture from Edit or Draw saves edits and drawing together.
import { guardLeave } from './studio';
import { toast, errText } from '../api';

export type Kind = 'edit' | 'draw' | 'story';
/** `dx`, `dy`: how far Draw's shapes have to move to stay on what they cover (a frame was added, removed or changed). */
export interface Base { src: string; w: number; h: number; dx: number; dy: number }
export interface EditSide {
  /** The picture with its photo edits (and frame), as Draw's background. */
  base(): Promise<Base>;
  /** The finished picture (edits and Draw's shapes), for Story. */
  full(): Promise<ImageBitmap>;
  /** Draw's shapes as a picture of the same size, shown on top in Edit and saved with it; null for none. */
  setOverlay(c: HTMLCanvasElement | null, changed: boolean): void;
  /** Draw's shapes as they are (not a picture), kept beside the saved picture so they open again as shapes. */
  setShapes(json: string | null): void;
  /** Draw's shapes as Edit has them now (undo can bring them back). */
  shapes(): string | null;
  dirty(): boolean;
  save(): Promise<void>;
  /** Saves the picture into a collection (if it is not in one yet) and says where, so a story can point at it. */
  saveForStory(): Promise<{ collection: string; file: string }>;
  left(): void;
}
export interface DrawSide {
  setBase(b: Base): void;
  overlay(): Promise<HTMLCanvasElement | null>;
  shapes(): string | null;
  dirty(): boolean;
  /** Something was drawn since the shapes were last handed to Edit. */
  fresh(): boolean;
  /** What was last handed to Edit is saved; anything drawn since is not. */
  markSaved(): void;
}
export interface StorySide {
  setPicture(b: ImageBitmap): void;
  dirty(): boolean;
  save(): Promise<void>;
}
export interface Openers {
  draw(host: HTMLElement, base: Base, shapes: string | null): Promise<void>;
  story(host: HTMLElement, pic: ImageBitmap): Promise<void>;
}

type Side<T> = { host: HTMLElement; api: T };
/** Draw's shapes and their picture go to Edit together. */
async function handOver(edit: EditSide, draw: DrawSide): Promise<void> {
  edit.setShapes(draw.shapes());
  edit.setOverlay(await draw.overlay(), draw.dirty());
}
let session: { main: HTMLElement; edit: Side<EditSide>; draw: Side<DrawSide> | null; story: Side<StorySide> | null; showing: Kind; open: Openers; shapes: string | null } | null = null;
/* pages parked while another side is shown: they stay alive (their listeners check isLive) */
const parked = new Set<Element>();
let busy = false;
/* a second Save while one runs waits for it: handing over again would count as a new change (and in Evidence the
   next Save would write a second edited copy) */
let drawSaving: Promise<void> | null = null;

/** True while a page is shown, or parked in the session; false once it has been closed. */
export const isLive = (el: Element) => el.isConnected || [...parked].some(p => p.contains(el));
/** True only while it is the page being shown (keys of a parked page wait). */
export const isShown = (el: Element) => el.isConnected;

/** Edit opened a picture: it can now switch to Draw and Story. */
export function startEdit(main: HTMLElement, host: HTMLElement, api: EditSide, open: Openers, shapes: string | null = null): void {
  endSession();
  session = { main, edit: { host, api }, draw: null, story: null, showing: 'edit', open, shapes };
  guard();
}

/** Draw or Story, opened from Edit, tells the session how to talk to it. */
export function registerDraw(api: DrawSide): void { if (session?.draw) session.draw.api = api; }
export function registerStory(api: StorySide): void { if (session?.story) session.story.api = api; }

/** Unsaved work on any side asks before leaving; leaving ends the session. */
function guard(): void {
  guardLeave(() => !!session && (session.edit.api.dirty() || !!session.draw?.api.dirty() || !!session.story?.api.dirty()),
    () => { session?.edit.api.left(); endSession(); }, saveAll, () => {
      const story = !!session?.story?.api.dirty(), pic = !!session && (session.edit.api.dirty() || !!session.draw?.api.dirty());
      return story && pic ? 'The picture and its story are' : story ? 'The story is' : 'They are';
    });
}

export async function switchTo(kind: Kind): Promise<void> {
  const s = session;
  if (!s || s.showing === kind || busy) return;
  busy = true;
  try {
    /* Draw's shapes always go back to Edit first: Edit holds the picture */
    if (s.showing === 'draw' && s.draw) {
      /* a save from Draw still running ends first, so its shapes are not handed over again as a new change */
      if (drawSaving) await drawSaving.catch(() => undefined);
      if (session !== s) return;
      await handOver(s.edit.api, s.draw.api);
    }
    const from = s.showing === 'edit' ? s.edit.host : s.showing === 'draw' ? s.draw!.host : s.story!.host;
    if (kind === 'edit') { park(from); unpark(s.main, s.edit.host); }
    if (kind === 'draw') {
      const base = await s.edit.api.base();
      /* the session may have ended while waiting (another page opened): nothing more to do */
      if (session !== s) return;
      park(from);
      if (s.draw) { unpark(s.main, s.draw.host); s.draw.api.setBase(base); }
      else {
        const host = fresh(s.main);
        s.draw = { host, api: { setBase: () => undefined, overlay: async () => null, shapes: () => null, dirty: () => false, fresh: () => false, markSaved: () => undefined } };
        await s.open.draw(host, base, s.edit.api.shapes());
        if (session !== s) return;
      }
    }
    if (kind === 'story') {
      const pic = await s.edit.api.full();
      if (session !== s) { pic.close(); return; }
      park(from);
      if (s.story) { unpark(s.main, s.story.host); s.story.api.setPicture(pic); }
      else {
        const host = fresh(s.main);
        s.story = { host, api: { setPicture: () => undefined, dirty: () => false, save: async () => undefined } };
        await s.open.story(host, pic);
        if (session !== s) return;
      }
    }
    s.showing = kind;
    document.querySelectorAll<HTMLButtonElement>('.side button[data-p]').forEach(b => b.classList.toggle('on', b.dataset.p === kind));
    guard();
  } finally { busy = false; }
}

/** Edit turned, cropped or resized the picture: Draw's shapes are in Edit now as pixels, so Draw starts again on the
 *  new picture instead of handing back shapes in the old places. */
export function pictureReshaped(): void {
  const s = session;
  if (!s?.draw || s.showing === 'draw') return;
  parked.delete(s.draw.host);
  s.draw.host.remove();
  s.draw = null;
}

/** Everything unsaved of this picture: with Draw's shapes, and the story made from it. */
async function saveAll(): Promise<void> {
  const s = session;
  if (!s) return;
  if (s.draw?.api.dirty()) await saveFromDraw();
  else if (s.edit.api.dirty()) await s.edit.api.save();
  if (s.story?.api.dirty()) await s.story.api.save();
}

/** Save from Draw: its shapes go to Edit first, and Edit saves the picture with both. */
export function saveFromDraw(): Promise<void> {
  const s = session;
  if (!s?.draw) return Promise.resolve();
  drawSaving ??= (async () => {
    await handOver(s.edit.api, s.draw!.api);
    await s.edit.api.save();
  })().finally(() => { drawSaving = null; });
  return drawSaving;
}

/** Before Edit keeps a copy for after a crash: what was drawn since goes into it. */
export async function syncDraw(): Promise<void> {
  const s = session;
  if (s?.draw && s.showing === 'draw' && !busy && !drawSaving && s.draw.api.fresh()) await handOver(s.edit.api, s.draw.api);
}

/** Story is saving: the picture is saved first, so the story can point at it. */
export async function pictureForStory(): Promise<{ collection: string; file: string }> {
  const s = session;
  if (!s) throw new Error('The picture is closed.');
  /* (shown, Draw has the newest shapes; parked, Edit has had them since, and undo there may have changed them) */
  if (s.draw && s.showing === 'draw') await handOver(s.edit.api, s.draw.api);
  return s.edit.api.saveForStory();
}

/** Edit saved the picture: Draw's shapes went with it, so Draw has nothing unsaved either. */
export function savedBoth(): void { session?.draw?.api.markSaved(); }

/** The mode switch (Edit | Draw | Story) shown in each side's top bar. */
export function modeSwitch(on: Kind): string {
  const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const b = (k: Kind, label: string, icon: string) => `<button data-mode="${k}" aria-pressed="${k === on}" title="${label}">${ic(icon)} <span>${label}</span></button>`;
  return `<div class="seg" role="group" aria-label="Mode">${b('edit', 'Edit', '<path d="M4 20l1-5L16 4l4 4L9 19z"/>')}${b('draw', 'Draw', '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M10 6.5h4a2 2 0 012 2V14"/>')}${b('story', 'Story', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>')}</div>`;
}
/** Wires a mode switch: a click on another mode switches to it. */
export function wireModeSwitch(root: HTMLElement): void {
  root.addEventListener('click', e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')?.dataset.mode as Kind | undefined;
    if (k) void switchTo(k).catch(err => toast(errText(err), true));
  });
}

function fresh(main: HTMLElement): HTMLElement {
  const host = document.createElement('div'); host.className = 'host';
  main.replaceChildren(host);
  return host;
}
function park(el: HTMLElement): void { parked.add(el); el.remove(); }
function unpark(main: HTMLElement, el: HTMLElement): void { parked.delete(el); main.replaceChildren(el); }

/* what the open pages undo when they close: window listeners, timers, observers and pictures. Run when the session
   ends (leaving the page, or another picture opening), not when a side is only parked. */
let closers: (() => void)[] = [];
export function onClose(fn: () => void): void { closers.push(fn); }


export function endSession(): void {
  session = null;
  parked.clear();
  closePage();
}
/** The page shown lets go of its pictures and listeners: it closes, or is about to be built again. */
export function closePage(): void {
  const run = closers;
  closers = [];
  for (const fn of run) { try { fn(); } catch { /* one page failing to tidy up must not stop the others */ } }
}
