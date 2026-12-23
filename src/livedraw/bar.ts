// Live Draw's toolbar: a small window of its own, so it works while the drawing windows let clicks through. Its window is
// always exactly as big as what it shows. It can shrink to one button, by hand or by itself when it is not used.
import { listen } from '@tauri-apps/api/event';
import { api, errText, type LiveView } from '../api';
import { COLORS, COLOR_NAMES as NAMES } from '../core/marks';
import { icons } from '../ui/icons';
import { esc, keepFocus } from '../ui/dom';

const TOOLS: [string, string, string][] = [
  ['pen', icons.pen, 'Pen'], ['marker', icons.marker, 'Highlighter'], ['arrow', icons.arrow, 'Arrow'], ['box', icons.box, 'Box'], ['ellipse', icons.ellipse, 'Ellipse'],
  ['text', icons.text, 'Text'], ['num', icons.num, 'Numbered steps'], ['laser', icons.laser, 'Laser: a trail that fades'], ['eraser', icons.eraser, 'Eraser: takes one drawing away'],
];
const INK: [number, string][] = [[0, 'Keep'], [2, '2 s'], [5, '5 s'], [10, '10 s']];
const WIDTHS: [number, string][] = [[0.6, 'Thin'], [1, 'Medium'], [2, 'Thick']];
const MINUTES = [1, 5, 10, 15, 30, 60];
/** Not used for this long (ms), it shrinks when that is on; and how long a message stays. */
const IDLE = 4000, SAID = 3500;

const kept = (k: string, v?: string) => { try { if (v !== undefined) localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };

export async function livebar(): Promise<void> {
  document.body.className = 'live livebar';
  const root = document.createElement('div');
  root.className = 'lb';
  document.body.append(root);
  let view: LiveView | null = null, panel = '', small = false, hide = kept('live.hide') === '1', said = '', idle = 0, over = false;

  /* where a button was pressed: until the mouse moves on there are no tips. One left open when the toolbar hides for a
     picture would be in the picture, and on Linux it kept the program busy for good */
  let pressed: { x: number; y: number } | null = null;
  const b = (a: string, icon: string, tip: string, on?: boolean, more = '') =>
    `<button data-a="${a}"${pressed ? '' : ` title="${esc(tip)}"`} aria-label="${esc(tip)}"${on === undefined ? '' : ` aria-pressed="${on}"`}${more}>${icon}</button>`;
  const panels: Record<string, (v: LiveView) => string> = {
    color: v => `<div class="lb-row" role="group" aria-label="Colour">${COLORS.map((c, i) => b(`color:${c}`, `<i class="sw" style="background:${c}"></i>`, NAMES[i], v.color === c)).join('')}<span class="sep"></span>${WIDTHS.map(([w, l]) => b(`width:${w}`, `<i class="sw" style="width:${6 + w * 6}px;height:${6 + w * 6}px;background:currentColor"></i>`, l, v.width === w)).join('')}<span class="sep"></span><span>Ink stays</span>${INK.map(([s, l]) => b(`ink:${s}`, l, s ? `Drawings go after ${s} seconds` : 'Drawings stay', v.ink === s, ' class="word"')).join('')}</div>`,
    timer: v => `<div class="lb-row"><span>Countdown, minutes</span>${MINUTES.map(n => b(`timer:${n}`, String(n), `${n} ${n === 1 ? 'minute' : 'minutes'}`, undefined, ' class="word"')).join('')}${v.timer_end ? b('timer:0', 'Stop', 'Stop the countdown', undefined, ' class="word"') : ''}</div>`,
  };
  function draw(): void {
    const v = view!;
    const tool = TOOLS.find(t => t[0] === v.tool) ?? TOOLS[0];
    keepFocus(root, () => {
      root.classList.toggle('small', small);
      root.innerHTML = small ? b('grow', v.draw ? tool[1] : icons.mouse, v.draw ? 'Drawing. Show the tools' : 'Show the tools', v.draw)
        : `<div class="lb-row main"><span class="grip" title="Drag to move">${icons.dragout}</span>${b('mouse', icons.mouse, 'Mouse: use your programs, the drawings stay (Esc)', !v.draw)}<span class="sep"></span>
        ${TOOLS.map(([t, i, n]) => b(`tool:${t}`, i, n, v.draw && v.tool === t)).join('')}
        ${b('panel:color', `<i class="sw" style="background:${v.color}"></i>`, 'Colour, thickness, and how long ink stays', undefined, ` aria-expanded="${panel === 'color'}"`)}<span class="sep"></span>
        ${b('undo', icons.undo, 'Undo (Ctrl+Z)')}${b('clear', icons.trash, 'Clear all drawings')}<span class="sep"></span>
        ${b('spot', icons.spot, v.draw ? 'Spotlight: scroll to resize it' : 'Spotlight', v.spot)}${b('board', icons.box2, v.board ? 'Back to the live screen' : 'White board', v.board)}${b('freeze', icons.freeze, v.frozen ? 'Back to the live screen' : 'Freeze the screen', v.frozen > 0)}${b('lens', icons.magnify, v.frozen ? 'Magnifier: scroll to zoom' : 'Magnifier: freeze the screen first', v.lens, v.frozen ? '' : ' disabled')}
        ${b('panel:timer', icons.timer, 'Countdown', undefined, ` aria-expanded="${panel === 'timer'}"`)}${b('capture', icons.save, 'Save this screen with the drawings')}<span class="sep"></span>
        ${b('hide', icons.autohide, 'Shrink when not used', hide)}${b('shrink', icons.shrink, 'Shrink')}${b('close', icons.close, 'Close Live Draw')}</div>
        ${panel ? panels[panel](v) : ''}${said ? `<div class="lb-row said" role="status">${esc(said)}</div>` : ''}`;
    });
    void api.barFit(Math.ceil(root.offsetWidth), Math.ceil(root.offsetHeight));
  }
  const rest = () => {
    clearTimeout(idle);
    if (hide && !small && !over && !panel && !said) idle = window.setTimeout(() => { small = true; draw(); }, IDLE);
  };
  const grow = () => { if (small) { small = false; draw(); } };

  let quiet = 0;
  function say(t: string): void {
    said = t; small = false; draw();
    clearTimeout(quiet);
    quiet = window.setTimeout(() => { said = ''; draw(); rest(); }, SAID);
  }
  const start: LiveView[] = [];
  const update = (v: LiveView) => {
    if (!view) return void start.push(v);
    const same = JSON.stringify({ ...view, guides: 0, num: 0, spot_r: 0, zoom: 0 }) === JSON.stringify({ ...v, guides: 0, num: 0, spot_r: 0, zoom: 0 });
    view = v;
    if (!same) draw();
  };
  await listen<LiveView>('livedraw', e => update(e.payload), { target: 'livebar' });
  await listen<string>('livedraw-said', e => { if (e.payload) say(e.payload); }, { target: 'livebar' });

  view = (await api.barReady()).view;
  for (const v of start) view = v;
  draw();
  rest();
  /* as it was last time */
  const color = kept('live.color'), ink = kept('live.ink'), width = kept('live.width');
  if (color || ink || width) void api.liveSet({ ...(color ? { color } : {}), ...(ink ? { ink: Number(ink) } : {}), ...(width ? { width: Number(width) } : {}) });

  /* moved by its handle, or by the whole of it when small: there a press without a move opens it */
  let from: { x: number; y: number; moved: boolean } | null = null, dragged = false;
  root.addEventListener('pointerdown', e => {
    dragged = false;
    pressed = { x: e.screenX, y: e.screenY };
    root.querySelectorAll('[title]').forEach(t => t.removeAttribute('title'));
    if (e.button !== 0 || !(small || (e.target as HTMLElement).closest('.grip'))) return;
    from = { x: e.screenX, y: e.screenY, moved: false };
    root.setPointerCapture(e.pointerId);
    void api.barDrag('start');
  });
  root.addEventListener('pointermove', e => {
    if (!from && pressed && Math.hypot(e.screenX - pressed.x, e.screenY - pressed.y) > 12) { pressed = null; draw(); }
    if (!from) return;
    from.moved ||= Math.hypot(e.screenX - from.x, e.screenY - from.y) > 4;
    if (from.moved) void api.barDrag('move');
  });
  const drop = () => { if (!from) return; dragged = from.moved; from = null; void api.barDrag(dragged ? 'end' : 'move'); if (small && !dragged) { grow(); dragged = true; } };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);
  document.documentElement.addEventListener('pointerenter', () => { over = true; clearTimeout(idle); });
  document.documentElement.addEventListener('pointerleave', () => { over = false; rest(); });
  addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('keydown', e => { if (e.key === 'Escape') void api.liveSet({ draw: false }); });

  root.addEventListener('click', async e => {
    const [a, val] = ((e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a ?? '').split(':');
    if (!a || dragged) return;
    const v = view!;
    try {
      if (a === 'tool') { panel = ''; await api.liveSet({ tool: val }); }
      if (a === 'mouse') { panel = ''; await api.liveSet({ draw: false }); }
      if (a === 'color') { kept('live.color', val); await api.liveSet({ color: val }); }
      if (a === 'ink') { kept('live.ink', val); await api.liveSet({ ink: Number(val) }); }
      if (a === 'width') { kept('live.width', val); await api.liveSet({ width: Number(val) }); }
      if (a === 'board') await api.liveSet({ board: !v.board });
      if (a === 'timer') { panel = ''; await api.liveSet({ timer: Number(val) }); }
      if (a === 'spot') await api.liveSet({ spot: !v.spot });
      if (a === 'freeze') await api.liveSet({ freeze: !v.frozen });
      if (a === 'lens') await api.liveSet({ lens: !v.lens });
      if (a === 'panel') { panel = panel === val ? '' : val; draw(); }
      if (a === 'undo' || a === 'clear' || a === 'capture' || a === 'close') await api.liveAct(a);
      if (a === 'hide') { hide = !hide; kept('live.hide', hide ? '1' : '0'); say(hide ? 'Shrinks when you don’t use it' : 'Stays open'); }
      if (a === 'shrink') { small = true; panel = ''; draw(); }
      if (a === 'grow') grow();
    } catch (err) { say(errText(err)); }
    if (a === 'timer') draw();
  });
}
