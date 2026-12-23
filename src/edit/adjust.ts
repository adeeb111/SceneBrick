// The Adjust panel of Edit, as markup and one small widget: the edit list (Auto, Tune, Curves, Brush, Frame, Details,
// Vignette, Grain, LUT), the
// chosen edit's controls, and the curves editor. Edit owns the list and calls back here to draw it.
import { esc } from '../ui/dom';
import { icons } from '../ui/icons';
import { TUNE_KEYS, curveLut, type Adj, type Curve, type Tune } from '../core/look/engine';

const svg = (d: string, w = 16) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const AI = {
  auto: svg('<path d="M4 20L15 9"/><path d="M14 4v2M18 6l-1 1M20 10h-2M17 14l-1-1M11 5l-1-1"/>'),
  tune: svg('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  curves: svg('<path d="M4 20C10 20 10 4 20 4"/><rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="2 3"/>'),
  brush: svg('<path d="M14 4l6 6-8 8-6-6z"/><path d="M6 12c-2 0-3 2-3 4s-1 4-1 4 4 0 6-2 2-4 2-4"/>'),
  frame: svg('<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="7" y="7" width="10" height="10" rx="1.5"/>'),
  details: svg('<path d="M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"/>'),
  vignette: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><ellipse cx="12" cy="12" rx="5" ry="3.5"/>'),
  grain: svg('<circle cx="6" cy="7" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="18" cy="8" r="1"/><circle cx="8" cy="13" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="6" cy="19" r="1"/><circle cx="12" cy="18" r="1"/><circle cx="18" cy="17" r="1"/>'),
  lut: svg('<path d="M12 3a9 9 0 100 18 9 9 0 000-18z"/><path d="M12 3v18M3.5 9h17M3.5 15h17"/>'),
  grip: svg('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>', 14),
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M3 3l18 18M10.6 5.1A10 10 0 0112 5c6 0 10 7 10 7a17 17 0 01-3.2 3.9M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 005.4-1.6"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>', 20),
  split: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/>'),
};
export const FRAME_BGS = ['#dde3ec', '#ffffff', '#e3ece5', '#f3e9dc', '#d9e9e7', '#1d1f29'];

const NAMES: Record<Adj['kind'], string> = { auto: 'Auto', tune: 'Tune', curves: 'Curves', brush: 'Brush', frame: 'Frame', details: 'Details', vignette: 'Vignette', grain: 'Grain', lut: 'LUT' };
export const adjName = (a: Adj) => (a.kind === 'lut' ? `LUT · ${a.lut.name}` : a.look ? `${NAMES[a.kind]} · ${a.look.startsWith('u') ? 'my look' : a.look}` : a.kind === 'brush' ? `Brush · ${a.name}` : a.kind === 'auto' ? `Auto · ${a.screenshot ? 'screenshot' : 'photo'}` : NAMES[a.kind]);

/** One slider. `unit` shows after the number ('%'), or a sign is shown for a −100..100 range. */
const one = (k: string, label: string, v: number, min: number, max: number, unit = '') =>
  `<label class="ad-sl"><span>${label}<b data-val="${k}">${unit ? `${Math.round(v)}${unit}` : num(v)}</b></span><input type="range" min="${min}" max="${max}" step="1" value="${Math.round(v)}" data-k="${k}" data-unit="${unit}" aria-label="${label}"></label>`;
export const num = (v: number) => (v > 0 ? `+${Math.round(v)}` : v < 0 ? `−${Math.round(-v)}` : '0');

function sliders(t: Tune, scope: string): string {
  return TUNE_KEYS.map(([k, l]) => `<label class="ad-sl"><span>${l}<b data-val="${scope}.${k}">${num(t[k])}</b></span>
    <input type="range" min="-100" max="100" step="1" value="${Math.round(t[k])}" data-k="${scope}.${k}" aria-label="${l}"></label>`).join('');
}

function frameControls(f: NonNullable<Extract<Adj, { kind: 'frame' }>['frame']>, scope: string): string {
  return `<div class="ad-row" role="group" aria-label="Background">${FRAME_BGS.map(c => `<button class="ad-sw" data-k="${scope}.bg" data-v="${c}" aria-label="Background ${c}" aria-pressed="${f.bg === c}" style="background:${c}"></button>`).join('')}</div>
    <label class="ad-sl"><span>Padding<b data-val="${scope}.pad">${Math.round(f.pad)}%</b></span><input type="range" min="0" max="20" step="1" value="${f.pad}" data-k="${scope}.pad" aria-label="Padding"></label>
    <label class="ad-sl"><span>Corners<b data-val="${scope}.radius">${Math.round(f.radius)}</b></span><input type="range" min="0" max="40" step="1" value="${f.radius}" data-k="${scope}.radius" aria-label="Corners"></label>
    <label class="row"><input type="checkbox" data-k="${scope}.shadow" ${f.shadow ? 'checked' : ''}> Shadow</label>
    <label class="row"><input type="checkbox" data-k="${scope}.window" ${f.window ? 'checked' : ''}> Window bar</label>`;
}

/** The whole Adjust tab. `sel` is the chosen edit's id. */
export function adjustHtml(list: Adj[], sel: string | null): string {
  const a = list.find(x => x.id === sel) ?? null;
  const rows = list.map((x, i) => `<div class="ad-item ${x.id === sel ? 'on' : ''} ${x.on ? '' : 'off'}" data-id="${x.id}">
      <span class="ad-grip" data-act="grip" title="Drag to move" aria-hidden="true">${AI.grip}</span>
      <button class="ad-pick" data-act="pick" aria-pressed="${x.id === sel}" title="Alt+Up or Down moves it, Delete removes it">${AI[x.kind]}<span>${esc(adjName(x))}</span></button>
      ${x.kind === 'auto' ? `<span class="ad-amt" aria-hidden="true"><i style="width:${x.amount}%"></i></span>` : ''}
      <button class="ad-ic" data-act="eye" aria-label="${x.on ? 'Hide' : 'Show'} ${esc(adjName(x))}" aria-pressed="${!x.on}">${x.on ? AI.eye : AI.eyeOff}</button>
      <button class="ad-ic" data-act="del" aria-label="Remove ${esc(adjName(x))}">${icons.close.replace('<svg', '<svg width="14" height="14"')}</button>
      <span class="ad-n" aria-hidden="true">${i + 1}</span></div>`).join('');
  let body = '';
  if (a?.kind === 'auto') {
    body = `<label class="ad-sl"><span>Strength<b data-val="amount">${Math.round(a.amount)}%</b></span><input type="range" min="0" max="100" step="1" value="${a.amount}" data-k="amount" aria-label="Strength"></label>
      <div class="ad-row" role="group" aria-label="Picture kind"><button class="btn ${a.screenshot ? '' : 'primary'}" data-act="kind" data-v="photo" aria-pressed="${!a.screenshot}">Photo</button><button class="btn ${a.screenshot ? 'primary' : ''}" data-act="kind" data-v="shot" aria-pressed="${a.screenshot}">Screenshot</button></div>
      ${a.screenshot && a.frame ? frameControls(a.frame, 'frame') : ''}
      <details ${a.screenshot ? '' : 'open'}><summary>Light and colour</summary>${sliders(a.tune, 'tune')}</details>`;
  } else if (a?.kind === 'tune' || a?.kind === 'brush') {
    body = (a.kind === 'brush' ? `<p class="ad-tip">${AI.brush} Paint where this applies. Alt or right-click wipes. [ and ] size.</p>` : '') + sliders(a.tune, 'tune');
  } else if (a?.kind === 'curves') {
    body = `<div class="ad-row" role="group" aria-label="Channel">${(['rgb', 'r', 'g', 'b'] as const).map(c => `<button class="btn ${c === 'rgb' ? 'primary' : ''}" data-act="chan" data-v="${c}" aria-pressed="${c === 'rgb'}">${c === 'rgb' ? 'All' : c.toUpperCase()}</button>`).join('')}</div>
      <canvas class="ad-curve" width="256" height="256" tabindex="0" aria-label="Curve. Drag points; click adds one; double-click removes. Arrow keys move the chosen point."></canvas>`;
  } else if (a?.kind === 'frame') body = frameControls(a.frame, 'frame');
  else if (a?.kind === 'details') body = one('sharpen', 'Sharpen', a.sharpen, 0, 100, '%') + one('clarity', 'Clarity', a.clarity, -100, 100);
  else if (a?.kind === 'vignette') body = one('amount', 'Amount', a.amount, -100, 100) + one('size', 'Size', a.size, 0, 100, '%') + one('soft', 'Softness', a.soft, 0, 100, '%');
  else if (a?.kind === 'grain') body = one('amount', 'Amount', a.amount, 0, 100, '%') + one('size', 'Size', a.size, 0, 100, '%');
  else if (a?.kind === 'lut') body = one('amount', 'Strength', a.amount, 0, 100, '%') + `<p class="ad-tip">${AI.lut} ${a.lut.size}×${a.lut.size}×${a.lut.size}</p>`;
  return `<div class="ad-head"><b>Adjustments</b>${list.length ? `<span class="ad-count">${list.length}</span>` : ''}<span class="spacer"></span>
      <select data-act="add" aria-label="Add an adjustment"><option value="">Add…</option><option value="tune">Tune</option><option value="curves">Curves</option><option value="brush">Brush (one area)</option><option value="details">Details</option><option value="frame">Frame</option><optgroup label="More"><option value="lut">LUT file (.cube)…</option><option value="vignette">Vignette</option><option value="grain">Grain</option></optgroup></select></div>
    <div class="ad-list">${rows || `<p class="ad-tip">${AI.auto} Press Auto, pick a look, or add an adjustment.</p>`}</div>
    ${a ? `<div class="ad-body"><div class="ad-title"><b>${esc(adjName(a))}</b><span class="spacer"></span><button class="btn ghost" data-act="reset">Reset</button></div>${body}</div>` : ''}
    <div class="ad-hist" aria-hidden="true"></div>`;
}

/** Draws a 32-bar tone chart into the panel's .ad-hist. */
export function drawHistogram(host: HTMLElement, bins: Uint32Array | null): void {
  const el = host.querySelector<HTMLElement>('.ad-hist');
  if (!el || !bins) return;
  const max = Math.max(1, ...bins);
  el.innerHTML = [...bins].map(v => `<i style="height:${Math.max(2, Math.round((v / max) * 100))}%"></i>`).join('');
}

/** The curves editor: drag a point, click to add one, double-click to remove, arrows move the chosen point. */
export function curvesWidget(cv: HTMLCanvasElement, get: () => Curve, set: (c: Curve, done: boolean) => void): void {
  const g = cv.getContext('2d')!;
  let active = -1, dragging = false;
  const ink = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#0b7a75';
  const line = getComputedStyle(document.documentElement).getPropertyValue('--line').trim() || '#e1e4ec';
  const draw = () => {
    const pts = get();
    g.clearRect(0, 0, 256, 256);
    g.strokeStyle = line; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 256); g.moveTo(0, i * 64); g.lineTo(256, i * 64); g.stroke(); }
    g.beginPath(); g.moveTo(0, 256); g.lineTo(256, 0); g.stroke();
    const lut = curveLut(pts);
    g.strokeStyle = ink; g.lineWidth = 2; g.beginPath();
    for (let x = 0; x < 256; x++) { const y = 255 - lut[x]; if (x) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
    pts.forEach(([x, y], i) => { g.fillStyle = i === active ? ink : '#fff'; g.strokeStyle = ink; g.lineWidth = 2; g.beginPath(); g.arc(x, 255 - y, 5, 0, Math.PI * 2); g.fill(); g.stroke(); });
  };
  const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / r.width) * 255), Math.round(255 - ((e.clientY - r.top) / r.height) * 255)] as [number, number]; };
  const hit = (p: [number, number]) => get().findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 10);
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId); cv.focus();
    const p = at(e);
    active = hit(p);
    if (active < 0) { const pts = [...get(), p].sort((a, b) => a[0] - b[0]); active = pts.findIndex(q => q === p); set(pts, false); }
    dragging = true; draw();
  });
  cv.addEventListener('pointermove', e => {
    if (!dragging || active < 0) return;
    const pts = get().map(q => [...q] as [number, number]), p = at(e);
    const lo = active > 0 ? pts[active - 1][0] + 1 : 0, hi = active < pts.length - 1 ? pts[active + 1][0] - 1 : 255;
    pts[active] = [Math.max(lo, Math.min(hi, p[0])), Math.max(0, Math.min(255, p[1]))];
    set(pts, false); draw();
  });
  const up = () => { if (dragging) { dragging = false; set(get(), true); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('dblclick', e => {
    const i = hit(at(e as PointerEvent)), pts = get();
    if (i > 0 && i < pts.length - 1) { set(pts.filter((_, k) => k !== i), true); active = -1; draw(); }
  });
  cv.addEventListener('keydown', e => {
    const pts = get().map(q => [...q] as [number, number]);
    if (e.key === 'Tab' || !pts.length) return;
    if (active < 0) active = 0;
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowUp') pts[active][1] = Math.min(255, pts[active][1] + step);
    else if (e.key === 'ArrowDown') pts[active][1] = Math.max(0, pts[active][1] - step);
    else if (e.key === 'ArrowLeft' && e.altKey) active = Math.max(0, active - 1);
    else if (e.key === 'ArrowRight' && e.altKey) active = Math.min(pts.length - 1, active + 1);
    else if (e.key === 'ArrowLeft') pts[active][0] = Math.max(active ? pts[active - 1][0] + 1 : 0, pts[active][0] - step);
    else if (e.key === 'ArrowRight') pts[active][0] = Math.min(active < pts.length - 1 ? pts[active + 1][0] - 1 : 255, pts[active][0] + step);
    else return;
    e.preventDefault(); e.stopPropagation();
    set(pts, true); draw();
  });
  draw();
}
