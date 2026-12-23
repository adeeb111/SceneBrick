// The last look before pictures leave: each one as it will go out, one after another. A drag blacks out more, a click on
// a black box takes it away. Nothing here changes the pictures in the collection.
import { drawCursorRing, drawMarks, weight } from '../core/marks';
import { icons } from '../ui/icons';
import { announce, dialog, esc } from '../ui/dom';

export interface Box { x: number; y: number; w: number; h: number; text?: string }
export interface Leaving { label: string; bytes: Uint8Array; boxes: Box[]; /** the click ring the document gets */ ring?: [number, number] | null }

/** Changes `boxes` as the person decides. False: they stopped, so nothing is exported. */
export async function lookOver(pics: Leaving[], go: string): Promise<boolean> {
  let at = 0, bmp: ImageBitmap | null = null, from: { x: number; y: number } | null = null, drag: Box | null = null, turn = 0;
  const asked = dialog('This is what leaves', `<div class="row tu-tools"><button class="btn" data-k="-1" aria-label="Previous picture" title="Previous picture">${icons.prev}</button><b data-n role="status"></b><button class="btn" data-k="1" aria-label="Next picture" title="Next picture">${icons.next}</button>
      <span class="sub" style="margin:0">Drag to black out more. Click a black box to remove it.</span><span class="spacer"></span><button class="btn" data-big aria-pressed="false">${icons.region} Larger</button></div>
    <div class="tu-room"><canvas class="tu-big" tabindex="0" role="application" aria-label="Picture. Enter adds a black box, arrows move it, Ctrl+arrows size it, Delete removes it."></canvas></div><p class="sub" style="margin:6px 0 0">Names and addresses can be missed: look for them yourself.</p>`, [['', 'Cancel'], ['ok', go, 'primary']]);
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
  /* each one is looked at before they leave: until then the button goes to the next */
  const seen = new Set<number>(), ok = root.querySelector<HTMLButtonElement>('[data-v="ok"]')!;
  const left = () => pics.findIndex((_, i) => !seen.has(i));
  ok.addEventListener('click', e => { const n = left(); if (n < 0) return; e.preventDefault(); e.stopImmediatePropagation(); void show(n); }, true);
  const show = async (i: number) => {
    const mine = ++turn;
    at = i; seen.add(i);
    ok.textContent = left() < 0 ? go : 'Next picture';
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
  root.querySelector('[data-big]')!.addEventListener('click', e => {
    const b = e.currentTarget as HTMLElement, on = root.classList.toggle('big');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  });
  /* without a mouse, as in a tutorial step: Enter adds a box in the middle of what is shown, the arrows move it */
  cv.addEventListener('keydown', e => {
    if (!bmp) return;
    const s = e.shiftKey ? 40 : 8, dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
    const list = pics[at].boxes, b = list.at(-1), W = cv.width, H = cv.height;
    if (e.key === 'Enter') {
      const room = cv.parentElement!, r = cv.getBoundingClientRect(), v = room.getBoundingClientRect(), k = W / r.width;
      const cx = (Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2, cy = (Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2;
      list.push({ x: Math.round((cx - r.left) * k - W * 0.08), y: Math.round((cy - r.top) * k - H * 0.04), w: Math.round(W * 0.16), h: Math.round(H * 0.08) });
    } else if (e.key === 'Delete') list.pop();
    else if ((dx || dy) && b) {
      /* a new object: the box found by the reader is not changed for anyone else */
      list[list.length - 1] = e.ctrlKey ? { ...b, w: Math.max(8, b.w + dx), h: Math.max(8, b.h + dy) } : { ...b, x: Math.max(0, Math.min(W - b.w, b.x + dx)), y: Math.max(0, Math.min(H - b.h, b.y + dy)) };
    } else return;
    e.preventDefault(); e.stopPropagation(); paint();
    announce(`${list.length} black box${list.length === 1 ? '' : 'es'}`);
  });
  void show(0);
  const r = await asked;
  turn++;
  (bmp as ImageBitmap | null)?.close();
  return r?.value === 'ok';
}
