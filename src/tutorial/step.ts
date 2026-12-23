// A step's picture, large: what will be blacked out in the exported copy can be added to or taken away, and the place
// to click can be shown. The picture itself is never changed.
import { drawCursorRing, drawMarks, weight } from '../core/marks';
import { icons } from '../ui/icons';
import { dialog, esc } from '../ui/dom';

import type { Box } from '../core/guide';

export interface StepLook { boxes: Box[]; click: [number, number] | null; /** the part of the picture this step shows; null: all of it */ part: Box | null }
export const touch = (a: Box, b: Box) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];

/** Null when it was closed without Save. `find` reads the picture while the dialog is open already. */
export async function stepDialog(title: string, bmp: ImageBitmap, look: StepLook, find: (() => Promise<Box[]>) | null): Promise<StepLook | null> {
  let boxes = look.boxes.slice(), click = look.click, part = look.part, tool: 'hide' | 'click' | 'part' = 'hide', drag: Box | null = null, from: [number, number] | null = null;
  const asked = dialog(title, `<div class="row tu-tools">
      <button class="btn on" data-k="hide" aria-pressed="true">${icons.redact} Black out</button>
      <button class="btn" data-k="click" aria-pressed="false">${icons.region} Show the click</button>
      <button class="btn" data-k="part" aria-pressed="false">${icons.crop} Show a part</button>
      <span class="sub tu-say" role="status" style="margin:0"></span></div>
    <canvas class="tu-big" width="${bmp.width}" height="${bmp.height}" tabindex="0" role="application" aria-label="${esc(title)}. Enter adds a black box or shows the click, arrows move it, Ctrl+arrows size it, Delete removes it."></canvas>`, [['', 'Cancel'], ['ok', 'Save', 'primary']]);
  const root = [...document.querySelectorAll<HTMLElement>('.dlg')].at(-1)!;
  root.classList.add('tu-dlg');
  const cv = root.querySelector<HTMLCanvasElement>('.tu-big')!, say = root.querySelector<HTMLElement>('.tu-say')!, g = cv.getContext('2d')!;
  let reading = !!find, open = true;
  /* Ctrl+Z here takes back the last box, click or part */
  const was: [Box[], typeof click, typeof part][] = [];
  const note = () => { was.push([boxes.slice(), click, part]); };
  root.addEventListener('keydown', e => {
    if (!e.ctrlKey || e.key.toLowerCase() !== 'z') return;
    e.preventDefault(); e.stopPropagation();
    const w = was.pop();
    if (w) { [boxes, click, part] = w; paint(); }
  });
  const paint = () => {
    g.drawImage(bmp, 0, 0);
    const lw = weight(bmp.width, bmp.height);
    drawMarks(g, (drag && tool === 'hide' ? [...boxes, drag] : boxes).map(([x, y, w, h]) => ({ t: 'redact' as const, color: '#1d1f29', x, y, x2: x + w, y2: y + h })), lw, bmp);
    if (click) drawCursorRing(g as unknown as OffscreenCanvasRenderingContext2D, click[0], click[1], lw);
    const cutTo = tool === 'part' && drag ? drag : part;
    if (cutTo) { g.fillStyle = 'rgba(16,18,28,0.55)'; g.beginPath(); g.rect(0, 0, bmp.width, bmp.height); g.rect(...cutTo); g.fill('evenodd'); }
    say.textContent = tool === 'part' ? (part ? 'Only this part is shown, larger. Click to show all of it.' : 'Drag over the part to show, larger.') : reading ? 'Looking for private info…' : tool === 'hide' ? 'Drag to black out. Click a black box to remove it.' : click ? 'Click the ring to remove it, or another place to move it.' : 'Click the place to show.';
  };
  const at = (e: PointerEvent): [number, number] => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(bmp.width, (e.clientX - r.left) * bmp.width / r.width)), Math.max(0, Math.min(bmp.height, (e.clientY - r.top) * bmp.height / r.height))]; };
  root.querySelectorAll<HTMLElement>('[data-k]').forEach(b => b.addEventListener('click', () => {
    tool = b.dataset.k as typeof tool;
    root.querySelectorAll<HTMLElement>('[data-k]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    paint();
  }));
  cv.addEventListener('pointerdown', e => {
    if (e.button) return;
    const p = at(e), r = 14 * bmp.width / cv.getBoundingClientRect().width;
    if (tool === 'click') { note(); click = click && Math.hypot(click[0] - p[0], click[1] - p[1]) < r ? null : [Math.round(p[0]), Math.round(p[1])]; return paint(); }
    cv.setPointerCapture(e.pointerId); from = p;
  });
  cv.addEventListener('pointermove', e => {
    if (!from) return;
    const p = at(e);
    drag = [Math.round(Math.min(from[0], p[0])), Math.round(Math.min(from[1], p[1])), Math.round(Math.abs(p[0] - from[0])), Math.round(Math.abs(p[1] - from[1]))];
    paint();
  });
  /* without a mouse: Enter adds one in the middle, the arrows move it, Ctrl+arrows size it, Delete takes it away */
  cv.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'z') return;
    if (e.key === 'Enter' || e.key === 'Delete' || e.key.startsWith('Arrow')) note();
    const s = (e.shiftKey ? 40 : 8), dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
    const box = boxes.at(-1), W = bmp.width, H = bmp.height, keep = (v: number, top: number) => Math.max(0, Math.min(top, v));
    const whole: Box = [Math.round(W * 0.2), Math.round(H * 0.2), Math.round(W * 0.6), Math.round(H * 0.6)];
    if (tool === 'part' && (e.key === 'Enter' || e.key === 'Delete')) part = e.key === 'Enter' ? whole : null;
    else if (tool === 'part' && (dx || dy)) { if (part) part = e.ctrlKey ? [part[0], part[1], Math.max(40, Math.min(W - part[0], part[2] + dx)), Math.max(40, Math.min(H - part[1], part[3] + dy))] : [keep(part[0] + dx, W - part[2]), keep(part[1] + dy, H - part[3]), part[2], part[3]]; }
    else if (e.key === 'Enter') {
      if (tool === 'click') click = [Math.round(W / 2), Math.round(H / 2)];
      else boxes.push([Math.round(W * 0.4), Math.round(H * 0.45), Math.round(W * 0.2), Math.round(H * 0.1)]);
    } else if (e.key === 'Delete') { if (tool === 'click') click = null; else boxes.pop(); }
    else if (dx || dy) {
      if (tool === 'click') { if (click) click = [keep(click[0] + dx, W), keep(click[1] + dy, H)]; }
      else if (box) boxes[boxes.length - 1] = e.ctrlKey ? [box[0], box[1], Math.max(8, box[2] + dx), Math.max(8, box[3] + dy)] : [keep(box[0] + dx, W - box[2]), keep(box[1] + dy, H - box[3]), box[2], box[3]];
    } else return;
    e.preventDefault(); e.stopPropagation(); paint();
  });
  const up = () => {
    if (!from) return;
    note();
    if (tool === 'part') { part = drag && drag[2] > 30 && drag[3] > 30 ? drag : null; from = null; drag = null; return paint(); }
    if (drag && drag[2] > 5 && drag[3] > 5) boxes.push(drag);
    else { const p = from, i = boxes.findLastIndex(b => p[0] >= b[0] && p[0] <= b[0] + b[2] && p[1] >= b[1] && p[1] <= b[1] + b[3]); if (i >= 0) boxes.splice(i, 1); }
    from = null; drag = null; paint();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  paint();
  cv.focus();
  /* what it finds is added to a box drawn while it was looking */
  void find?.().then(b => { if (open) { boxes = [...b, ...boxes]; for (const w of was) w[0] = [...b, ...w[0]]; reading = false; paint(); } }, () => { if (open) { reading = false; paint(); say.textContent = "Couldn't read this picture. Drag to black out."; } });
  const done = find ? root.querySelector<HTMLButtonElement>('.primary') : null;
  if (done) { done.disabled = true; const t = setInterval(() => { if (!reading || !open) { done.disabled = false; clearInterval(t); } }, 100); }
  const v = await asked;
  open = false;
  return v?.value === 'ok' ? { boxes, click, part } : null;
}
