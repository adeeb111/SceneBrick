// What an AI app points at, on one monitor. It must never pass for the person's own drawing or for SceneBrick's own
// words: a dashed line with a light edge, every text in the same marked box, and the app's name above it all. Names and
// texts come from outside, so they are only ever set as text.
import type { LiveGuide } from '../api';
import { icons } from '../ui/icons';

const NS = 'http://www.w3.org/2000/svg';

export function showGuides(box: HTMLElement, list: LiveGuide[], w: number, h: number): void {
  /* the same ones: nothing is drawn again */
  const key = list.map(g => g.id).join();
  if (box.dataset.ids === key) return;
  box.dataset.ids = key;
  box.replaceChildren();
  if (!list.length) return;
  const k = innerWidth / w, u = Math.max(1, Math.sqrt(w * h) / 1440);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const shape = (tag: string, a: Record<string, string | number>, cls = 'gd-line') => {
    /* twice: a light edge under the colour, so it shows on any screen */
    for (const c of cls === 'gd-line' ? ['gd-edge', 'gd-line'] : [cls]) {
      const s = document.createElementNS(NS, tag);
      for (const [n, v] of Object.entries({ ...a, class: c, 'stroke-width': c === 'gd-edge' ? 7 * u : 4 * u, 'stroke-dasharray': c === 'gd-line' && !('d' in a && a.tip) ? `${12 * u} ${8 * u}` : 'none' })) if (n !== 'tip') s.setAttribute(n, String(v));
      svg.append(s);
    }
  };
  /* one dark sheet with a hole for each light, so two of them don't darken each other */
  const lights = list.filter(g => g.kind === 'spotlight');
  if (lights.length) shape('path', { d: `M0 0H${w}V${h}H0Z${lights.map(g => `M${g.x} ${g.y}v${g.h}h${g.w}v${-g.h}Z`).join('')}` }, 'gd-dim');
  box.append(svg);

  const note = (g: LiveGuide, x: number, y: number) => {
    const t = document.createElement('div');
    t.className = 'gd-note';
    t.textContent = g.text;
    box.append(t);
    /* no room beside a point: on its other side, not over it */
    if ((g.kind === 'pointer' || g.kind === 'step') && x * k + t.offsetWidth > innerWidth - 4) x = 2 * g.x - x - t.offsetWidth / k;
    /* whole on the screen, whatever was asked for */
    t.style.left = `${Math.max(4, Math.min(x * k, innerWidth - t.offsetWidth - 4))}px`;
    t.style.top = `${Math.max(4, Math.min(y * k, innerHeight - t.offsetHeight - 4))}px`;
  };
  for (const g of list) {
    const { x, y } = g;
    let tx = x, ty = y + g.h + 10 * u;
    if (g.kind === 'pointer') { shape('circle', { cx: x, cy: y, r: 22 * u }); shape('circle', { cx: x, cy: y, r: 4 * u }, 'gd-dot'); tx = x + 30 * u; ty = y + 14 * u; }
    if (g.kind === 'region' || g.kind === 'spotlight') shape('rect', { x, y, width: g.w, height: g.h, rx: 4 * u });
    if (g.kind === 'arrow') {
      const a = Math.atan2(g.h, g.w), hx = x + g.w, hy = y + g.h, r = 22 * u, p = (d: number) => `${hx - r * Math.cos(a + d)} ${hy - r * Math.sin(a + d)}`;
      shape('path', { d: `M${x} ${y}L${hx} ${hy}` });
      shape('path', { d: `M${p(0.45)}L${hx} ${hy}L${p(-0.45)}`, tip: 1 });
      /* beside its start, on the side away from the tip */
      tx = x + (g.w > 0 ? -10 * u : 10 * u); ty = y + (g.h > 0 ? -44 * u : 12 * u);
    }
    if (g.kind === 'step') {
      const n = document.createElement('div');
      n.className = 'gd-step'; n.textContent = String(g.n);
      n.style.left = `${x * k}px`; n.style.top = `${y * k}px`;
      box.append(n);
      tx = x + 26 * u; ty = y - 14 * u;
    }
    if (g.kind === 'text') ty = y;
    if (g.text) note(g, tx, ty);
  }
  const from = document.createElement('div');
  from.className = 'gd-from';
  from.innerHTML = `${icons.spark}<span></span>`;
  from.querySelector('span')!.textContent = `From ${[...new Set(list.map(g => g.from))].join(', ')}`;
  box.append(from);
}

/** The X beside the name, a window of its own as nothing else here takes clicks. */
export async function livefrom(): Promise<void> {
  const { api } = await import('../api');
  document.body.className = 'live livefrom';
  document.body.innerHTML = `<button title="Hide (Esc)" aria-label="Hide what the AI app shows">${icons.close}</button>`;
  document.body.addEventListener('click', () => void api.liveFromClose());
}
