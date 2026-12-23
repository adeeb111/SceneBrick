// The last look before pictures leave: each one as it will go out, one after another. A drag blacks out more, a click on
// a black box takes it away. Nothing here changes the pictures in the collection.
import { drawCursorRing, drawMarks, weight } from '../core/marks';
import { icons } from '../ui/icons';
import { dialog, esc } from '../ui/dom';

export interface Box { x: number; y: number; w: number; h: number; text?: string }
export interface Leaving { label: string; bytes: Uint8Array; boxes: Box[]; /** the click ring the document gets */ ring?: [number, number] | null }

/** Changes `boxes` as the person decides. False: they stopped, so nothing is exported. */
export async function lookOver(pics: Leaving[], go: string): Promise<boolean> {
  let at = 0, bmp: ImageBitmap | null = null, from: { x: number; y: number } | null = null, drag: Box | null = null, turn = 0;
  const asked = dialog('This is what leaves', `<div class="row tu-tools"><button class="btn" data-k="-1" aria-label="Previous picture" title="Previous picture">${icons.prev}</button><b data-n role="status"></b><button class="btn" data-k="1" aria-label="Next picture" title="Next picture">${icons.next}</button>
      <span class="sub" style="margin:0">Drag to black out more. Click a black box to remove it.</span></div>
    <canvas class="tu-big" aria-label="Picture"></canvas><p class="sub" style="margin:6px 0 0">Names and addresses can be missed: look for them yourself.</p>`, [['', 'Cancel'], ['ok', go, 'primary']]);
  const root = [...document.querySelectorAll<HTMLElement>('.dlg')].at(-1)!;
  root.classList.add('tu-dlg');
  const cv = root.querySelector<HTMLCanvasElement>('.tu-big')!, g = cv.getContext('2d')!;
  const paint = () => {
    if (!bmp) return;
    g.drawImage(bmp, 0, 0);
    drawMarks(g, (drag ? [...pics[at].boxes, drag] : pics[at].boxes).map(b => ({ t: 'redact' as const, color: '#1d1f29', x: b.x, y: b.y, x2: b.x + b.w, y2: b.y + b.h })), weight(cv.width, cv.height), bmp);
    const ring = pics[at].ring;
    if (ring) drawCursorRing(g as unknown as OffscreenCanvasRenderingContext2D, ring[0], ring[1], weight(cv.width, cv.height));
  };
  const show = async (i: number) => {
    const mine = ++turn;
    at = i;
    root.querySelector('[data-n]')!.innerHTML = `${esc(pics[i].label)} · ${i + 1} of ${pics.length}`;
    root.querySelectorAll<HTMLButtonElement>('[data-k]').forEach(b => { b.disabled = b.dataset.k === '1' ? i === pics.length - 1 : !i; });
    const next = await createImageBitmap(new Blob([pics[i].bytes as BlobPart]));
    if (mine !== turn) return next.close();
    bmp?.close(); bmp = next;
    cv.width = bmp.width; cv.height = bmp.height;
    paint();
  };
  const where = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(cv.width, (e.clientX - r.left) * cv.width / r.width)), y: Math.max(0, Math.min(cv.height, (e.clientY - r.top) * cv.height / r.height)) }; };
  root.querySelectorAll<HTMLElement>('[data-k]').forEach(b => b.addEventListener('click', () => void show(at + Number(b.dataset.k))));
  cv.addEventListener('pointerdown', e => { if (e.button) return; cv.setPointerCapture(e.pointerId); from = where(e); });
  cv.addEventListener('pointermove', e => {
    if (!from) return;
    const p = where(e);
    drag = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
    paint();
  });
  const up = () => {
    if (!from) return;
    const p = from, list = pics[at].boxes;
    if (drag && drag.w > 5 && drag.h > 5) list.push(drag);
    else { const i = list.findLastIndex(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); if (i >= 0) list.splice(i, 1); }
    from = null; drag = null; paint();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  void show(0);
  const r = await asked;
  turn++;
  (bmp as ImageBitmap | null)?.close();
  return r?.value === 'ok';
}
