// One monitor of Live Draw: a clear page over the live desktop, in that monitor's own pixels. From the bottom: the still
// (while frozen), the drawings, what is being drawn now, the light round the pointer or the lens, the countdown, and what
// an AI app points at. The state comes from the Rust side (livedraw.rs), the same for every monitor and the toolbar.
import { listen } from '@tauri-apps/api/event';
import { api, type LiveView } from '../api';
import { weight, type Mark } from '../core/marks';
import { Ink, left, paint, type Drawn } from './ink';
import { showGuides } from './guides';
import { shownLines } from '../ui/dom';

/** The laser's trail (ms), and how long "Time is up" stays. */
const TRAIL = 600, OVER = 15_000;

export async function livedraw(m: number): Promise<void> {
  document.body.className = 'live';
  document.body.innerHTML = '<canvas class="lv-still" hidden></canvas><canvas class="lv-ink"></canvas><canvas class="lv-now"></canvas><canvas class="lv-lens" hidden></canvas><div class="lv-spot" hidden></div><div class="lv-guides"></div><div class="lv-timer" role="timer" hidden></div>';
  const $ = <T extends HTMLElement>(c: string) => document.querySelector<T>(`.lv-${c}`)!;
  const stillCv = $<HTMLCanvasElement>('still'), inkCv = $<HTMLCanvasElement>('ink'), nowCv = $<HTMLCanvasElement>('now'), lensCv = $<HTMLCanvasElement>('lens');
  const spot = $('spot'), clock = $('timer'), guideBox = $('guides');

  const queue: LiveView[] = [];
  let view: LiveView | null = null;
  const take = (v: LiveView) => { if (view) update(v); else queue.push(v); };
  /* only what is meant for this monitor: without a target a page hears what every other one is told */
  const mine = { target: `livedraw-${m}` };
  await listen<LiveView>('livedraw', e => take(e.payload), mine);
  await listen<string>('livedraw-do', e => { if (view) act(e.payload); }, mine);
  await listen<[number, number] | null>('livedraw-at', e => { if (view && !drag) { at = e.payload; follow(); } }, mine);

  const start = await api.liveReady(m);
  const { w, h } = start.screen!;
  /* a page that only shows what an AI app points at needs no canvas: two of a 4K screen are 66 MB */
  const room = (v: LiveView) => { if (v.person && inkCv.width !== w) for (const c of [inkCv, nowCv]) { c.width = w; c.height = h; } };
  for (const c of [inkCv, nowCv]) c.width = c.height = 1;
  const g = inkCv.getContext('2d')!, gn = nowCv.getContext('2d')!;
  const lw = weight(w, h), ink = new Ink();
  /* page pixels in one of the monitor's */
  const k = () => innerWidth / w;
  const spotOf = (e: { clientX: number; clientY: number }): [number, number] => [e.clientX / k(), e.clientY / k()];

  /* where the mouse is, null when it is on another monitor */
  let at: [number, number] | null = null;
  let drag: (Mark & { wide?: boolean }) | null = null, erasing = false;
  let trail: { x: number; y: number; t: number }[] = [];
  let text: ((keep: boolean) => void) | null = null;

  /* ---------- painting: only when something changed, or while something fades ---------- */
  let frame = 0, later = 0;
  const repaint = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
  function draw(): void {
    const now = Date.now();
    clearTimeout(later);
    const next = ink.tick(now);
    g.clearRect(0, 0, w, h);
    for (const d of ink.marks) paint(g, d, lw, now);
    if (next === 0) repaint();
    else if (next !== null) later = window.setTimeout(repaint, next);
    if (view!.lens) lens();
  }
  let topFrame = 0;
  const retop = () => { topFrame ||= requestAnimationFrame(() => { topFrame = 0; top(); }); };
  function top(): void {
    gn.clearRect(0, 0, w, h);
    if (drag) paint(gn, { ...drag, k: view!.width, id: 0, born: 0, life: 0 } as Drawn, lw, 0);
    const now = performance.now();
    trail = trail.filter(p => now - p.t < TRAIL);
    if (laser() && at) {
      gn.save();
      gn.strokeStyle = gn.fillStyle = view!.color; gn.lineCap = 'round';
      for (let i = 1; i < trail.length; i++) {
        const a = 1 - (now - trail[i].t) / TRAIL;
        gn.globalAlpha = a * 0.7; gn.lineWidth = lw * 1.6 * a;
        gn.beginPath(); gn.moveTo(trail[i - 1].x, trail[i - 1].y); gn.lineTo(trail[i].x, trail[i].y); gn.stroke();
      }
      gn.globalAlpha = 0.3; gn.beginPath(); gn.arc(at[0], at[1], lw * 2.2, 0, 7); gn.fill();
      gn.globalAlpha = 1; gn.beginPath(); gn.arc(at[0], at[1], lw, 0, 7); gn.fill();
      gn.restore();
      if (trail.length) retop();
    }
  }
  const laser = () => view!.draw && view!.tool === 'laser';

  /* ---------- the light and the lens ---------- */
  function follow(): void {
    const v = view!;
    spot.hidden = !v.spot;
    if (v.spot) {
      /* the mouse is on another monitor: all of this one is dim */
      const r = at ? v.spot_r * innerHeight : 0, [x, y] = at ?? [-9, -9];
      spot.style.width = spot.style.height = `${2 * r}px`;
      spot.style.transform = `translate(${x * k() - r}px, ${y * k() - r}px)`;
    }
    lens();
  }
  function lens(): void {
    const v = view!, on = v.lens && v.frozen > 0 && !!at && stillNo === v.frozen;
    lensCv.hidden = !on;
    if (!on) return;
    const d = Math.round(h * 0.34), src = d / v.zoom, [x, y] = at!;
    if (lensCv.width !== d) { lensCv.width = lensCv.height = d; lensCv.style.width = lensCv.style.height = `${d * k()}px`; }
    lensCv.style.transform = `translate(${(x - d / 2) * k()}px, ${(y - d / 2) * k()}px)`;
    const gl = lensCv.getContext('2d')!;
    gl.clearRect(0, 0, d, d);
    gl.save();
    gl.beginPath(); gl.arc(d / 2, d / 2, d / 2 - 2, 0, 7); gl.clip();
    gl.imageSmoothingQuality = 'high';
    /* the still can have another size than the monitor says */
    const sx = stillCv.width / w, sy = stillCv.height / h;
    gl.drawImage(stillCv, (x - src / 2) * sx, (y - src / 2) * sy, src * sx, src * sy, 0, 0, d, d);
    for (const c of [inkCv, nowCv]) gl.drawImage(c, x - src / 2, y - src / 2, src, src, 0, 0, d, d);
    gl.restore();
    gl.strokeStyle = '#fff'; gl.lineWidth = 4; gl.beginPath(); gl.arc(d / 2, d / 2, d / 2 - 2, 0, 7); gl.stroke();
  }

  let stillNo = 0;
  async function still(): Promise<void> {
    const want = view!.frozen;
    if (want === stillNo) return;
    stillNo = want;
    /* let go of: a 4K screen is 33 MB */
    if (!want) { stillCv.hidden = true; stillCv.width = stillCv.height = 0; return; }
    try {
      const b = await api.liveStill(m);
      if (view!.frozen !== want) return;
      const d = new DataView(b.buffer, b.byteOffset), sw = d.getUint32(0, true), sh = d.getUint32(4, true);
      stillCv.width = sw; stillCv.height = sh;
      stillCv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.buffer, b.byteOffset + 8, sw * sh * 4) as Uint8ClampedArray<ArrayBuffer>, sw, sh), 0, 0);
      stillCv.hidden = false;
      follow();
    } catch { if (view!.frozen === want) void api.liveSet({ freeze: false }); }
  }

  /* ---------- the countdown ---------- */
  let ticking = 0;
  function timer(): void {
    clearTimeout(ticking);
    const v = view!, now = Date.now(), over = v.timer_end - now;
    clock.hidden = !v.timer_end || v.timer_on !== m || over < -OVER;
    if (clock.hidden) { if (v.timer_end && v.timer_on === m) void api.liveSet({ timer: 0 }); return; }
    clock.classList.toggle('over', over <= 0);
    clock.textContent = over > 0 ? left(v.timer_end, now) : 'Time is up';
    /* at the turn of the next second */
    ticking = window.setTimeout(timer, over > 0 ? (over % 1000 || 1000) + 5 : OVER + over + 5);
  }

  function update(v: LiveView): void {
    const was = view;
    view = v;
    room(v);
    if (was && was.draw && !v.draw) finish();
    if (was && was.tool !== v.tool) text?.(true);
    document.body.classList.toggle('board', v.board);
    document.body.dataset.tool = v.draw ? v.tool : 'mouse';
    if (!laser()) trail = [];
    void still();
    follow();
    timer();
    showGuides(guideBox, v.guides.filter(x => x.monitor === m), w, h);
    retop();
  }

  /* ---------- drawing ---------- */
  const did = () => void api.liveDid(m);
  function add(mark: Mark & { wide?: boolean }): void { ink.add({ ...mark, k: view!.width }, view!.ink, Date.now()); did(); repaint(); }
  /** Puts down what is being drawn or typed. */
  function finish(): void {
    text?.(true);
    erasing = false;
    const d = drag;
    drag = null;
    if (d) {
      const small = Math.hypot(d.x2 - d.x, d.y2 - d.y) < lw;
      /* a click with the pen is a dot; a click with a shape is nothing */
      if (d.t === 'pen') { if (d.pts!.length === 1) d.pts!.push([d.x + 0.1, d.y]); add(d); } else if (!small) add(d);
    }
    retop();
  }
  /* all the way from where the eraser was: a quick swipe jumps over a line */
  let wiped: [number, number] = [0, 0];
  const wipe = (p: [number, number], from = wiped) => {
    const n = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / (lw * 2)));
    for (let i = 1; i <= n; i++) if (ink.erase(from[0] + (p[0] - from[0]) * i / n, from[1] + (p[1] - from[1]) * i / n, lw)) { did(); repaint(); }
    wiped = p;
  };

  function type(p: [number, number]): void {
    const inp = document.createElement('div'), color = view!.color, size = view!.width;
    inp.className = 'ov-text'; inp.contentEditable = 'true'; inp.setAttribute('role', 'textbox'); inp.setAttribute('aria-label', 'Text');
    inp.style.left = `${p[0] * k()}px`; inp.style.top = `${p[1] * k()}px`; inp.style.color = color; inp.style.fontSize = `${lw * 8 * view!.width * k()}px`;
    document.body.append(inp);
    setTimeout(() => inp.focus(), 0);
    text = keep => {
      /* once: taking it away also blurs it */
      text = null;
      /* broken where it was broken on the screen */
      const said = shownLines(inp);
      inp.remove();
      if (keep && said) ink.add({ k: size, t: 'text', color, x: p[0], y: p[1], x2: p[0], y2: p[1], text: said }, view!.ink, Date.now()), did(), repaint();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); text?.(true); } });
    inp.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? ''); });
    inp.addEventListener('blur', () => text?.(true));
    inp.addEventListener('pointerdown', e => e.stopPropagation());
  }

  document.body.addEventListener('pointerdown', e => {
    const v = view!;
    if (!v.draw || e.button !== 0) return;
    /* a click beside open text puts it down; with the text tool the next text starts there */
    if (text) { e.preventDefault(); text(true); if (v.tool !== 'text') return; }
    const p = at = spotOf(e), [x, y] = p;
    if (v.tool === 'laser') return;
    if (v.tool === 'text') { e.preventDefault(); return type(p); }
    if (v.tool === 'num') {
      add({ t: 'num', color: v.color, x, y, x2: x, y2: y, n: v.num });
      /* at once, so two quick clicks don't get the same number */
      v.num++;
      return void api.liveSet({ num: v.num });
    }
    document.body.setPointerCapture(e.pointerId);
    if (v.tool === 'eraser') { erasing = true; return wipe(p, p); }
    const wide = v.tool === 'marker', pen = wide || v.tool === 'pen';
    drag = { t: pen ? 'pen' : (v.tool as 'arrow' | 'box' | 'ellipse'), color: v.color, x, y, x2: x, y2: y, wide, pts: pen ? [[x, y]] : undefined };
    retop();
  });
  addEventListener('pointermove', e => {
    if (!view!.draw) return;
    at = spotOf(e);
    if (drag) {
      [drag.x2, drag.y2] = at;
      /* every place the mouse was, not one a frame: quick curves stay round */
      if (drag.pts) { const all = e.getCoalescedEvents(); for (const c of all.length ? all : [e]) drag.pts.push(spotOf(c)); }
      retop();
    } else if (erasing) wipe(at);
    if (laser()) { trail.push({ x: at[0], y: at[1], t: performance.now() }); retop(); }
    if (view!.spot || view!.lens) follow();
  });
  addEventListener('pointerup', e => { if (e.button === 0 && (drag || erasing)) finish(); });
  addEventListener('pointercancel', () => { if (drag || erasing) finish(); });
  document.documentElement.addEventListener('pointerleave', () => { if (view!.draw && !drag) { at = null; follow(); retop(); } });
  addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('wheel', e => {
    const v = view!, turn = Math.max(-3, Math.min(3, e.deltaY / (e.deltaMode ? 3 : 100)));
    if (e.ctrlKey) e.preventDefault();
    /* kept here at once, so quick turns add up before the answer comes back */
    if (v.spot) { v.spot_r = Math.max(0.04, Math.min(0.6, v.spot_r * 1.12 ** -turn)); void api.liveSet({ spot_r: v.spot_r }); }
    if (v.lens) { v.zoom = Math.max(2, Math.min(4, v.zoom - turn * 0.25)); void api.liveSet({ zoom: v.zoom }); }
    follow();
  }, { passive: false });
  addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (text) return text(true);
      if (drag) { drag = null; return retop(); }
      return void api.liveSet({ draw: false });
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'z' && !text && view!.draw) { e.preventDefault(); void api.liveAct('undo'); }
  });

  function act(what: string): void {
    /* the screen is about to be saved: nothing that only follows the mouse may be in it */
    if (what === 'away') { if (!drag) { at = null; trail = []; follow(); retop(); } return; }
    if (what === 'undo') {
      const had = ink.marks;
      if (!ink.undo(Date.now())) return void api.liveAct('undo');
      /* a step's number is free again; steps that came back are counted on from. The other monitors may have some too */
      const gone = had.find(x => x.t === 'num' && !ink.marks.some(y => y.id === x.id));
      if (gone) void api.liveSet({ num: gone.n });
      else if (had.length < ink.marks.length && ink.nextNum() > view!.num) void api.liveSet({ num: ink.nextNum() });
    }
    if (what === 'clear') { text?.(false); if (ink.clear()) did(); }
    repaint();
  }

  update(start.view);
  for (const v of queue) update(v);
}
