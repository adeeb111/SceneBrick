// What is drawn on one monitor in Live Draw, without a page: adding, erasing, undo, and ink that goes by itself.
import type { Mark, Tool, Ctx } from '../core/marks';
import { drawMark } from '../core/marks';

export interface Drawn extends Mark {
  id: number;
  /** When it was drawn (ms), and how many seconds it stays; 0 keeps it. */
  born: number; life: number;
  /** The highlighter: a wide pen the desktop shows through. */
  wide?: boolean;
}

/** The last part of its life, in which a drawing fades (ms). */
export const FADE = 700;
/** The highlighter is this many pens wide. */
export const WIDE = 5;

/** How solid a drawing is now: 1, then falling to 0 at the end of its life. */
export function alpha(m: Drawn, now: number): number {
  return m.life ? Math.max(0, Math.min(1, (m.born + m.life * 1000 - now) / FADE)) : 1;
}

export function paint(g: Ctx, m: Drawn, lw: number, now: number): void {
  const a = alpha(m, now);
  if (!a) return;
  g.save();
  g.globalAlpha = a * (m.wide ? 0.42 : 1);
  drawMark(g, m, m.wide ? lw * WIDE : lw);
  g.restore();
}

/** The distance from a point to the line a-b. */
function off(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Whether the eraser at x, y touches a drawing. Boxes and ellipses are touched on their line, not inside. */
export function hit(m: Mark & { wide?: boolean }, x: number, y: number, lw: number): boolean {
  lw *= m.k ?? 1;
  const near = lw * 2.5;
  const l = Math.min(m.x, m.x2), t = Math.min(m.y, m.y2), r = Math.max(m.x, m.x2), b = Math.max(m.y, m.y2);
  const by: Partial<Record<Tool, () => boolean>> = {
    pen: () => {
      const p = m.pts ?? [], reach = near + (m.wide ? (lw * WIDE) / 2 : 0);
      return p.some((a, i) => off(x, y, ...a, ...(p[i + 1] ?? a)) <= reach);
    },
    arrow: () => off(x, y, m.x, m.y, m.x2, m.y2) <= near + lw,
    box: () => [[l, t, r, t], [r, t, r, b], [r, b, l, b], [l, b, l, t]].some(([a, c, d, e]) => off(x, y, a, c, d, e) <= near),
    ellipse: () => {
      const rx = Math.max(1, (r - l) / 2), ry = Math.max(1, (b - t) / 2);
      return Math.abs(Math.hypot((x - l - rx) / rx, (y - t - ry) / ry) - 1) * Math.min(rx, ry) <= near;
    },
    marker: () => x >= l && x <= r && y >= t && y <= b,
    num: () => Math.hypot(x - m.x, y - m.y) <= lw * 5.5 + lw,
    text: () => {
      const size = lw * 8, lines = (m.text ?? '').split('\n'), w = Math.max(...lines.map(s => s.length)) * size * 0.58;
      return x >= m.x - lw && y >= m.y - lw && x <= m.x + w + lw && y <= m.y + lines.length * size * 1.25 + lw;
    },
  };
  return by[m.t]?.() ?? false;
}

export class Ink {
  marks: Drawn[] = [];
  /* what Undo takes back: a drawing made (its number), or drawings erased */
  private steps: (number | Drawn[])[] = [];
  private last = 0;

  add(m: Mark & { wide?: boolean }, life: number, now: number): Drawn {
    const d: Drawn = { ...m, id: ++this.last, born: now, life };
    this.marks.push(d);
    this.steps.push(d.id);
    return d;
  }

  /** Takes away the topmost drawing at x, y. */
  erase(x: number, y: number, lw: number): Drawn | null {
    const i = this.marks.findLastIndex(m => hit(m, x, y, lw));
    if (i < 0) return null;
    const [gone] = this.marks.splice(i, 1);
    this.steps.push([gone]);
    return gone;
  }

  /** True when there was something. */
  clear(): boolean {
    if (!this.marks.length) return false;
    this.steps.push(this.marks);
    this.marks = [];
    return true;
  }

  /** Takes the last step back. False when nothing changed: that drawing had already gone by itself. */
  undo(now: number): boolean {
    const s = this.steps.pop();
    if (typeof s === 'number') {
      const n = this.marks.length;
      this.marks = this.marks.filter(m => m.id !== s);
      return this.marks.length < n;
    }
    if (!s) return false;
    /* back where they were, and ink that fades gets its time again */
    this.marks = [...this.marks, ...s.map(m => ({ ...m, born: now }))].sort((a, b) => a.id - b.id);
    return true;
  }

  /** Lets go of ink that is over. Answers when to paint again: 0 next frame (something is fading), null never. */
  tick(now: number): number | null {
    this.marks = this.marks.filter(m => alpha(m, now) > 0);
    const live = this.marks.filter(m => m.life).map(m => m.born + m.life * 1000 - FADE - now);
    return live.length ? Math.max(0, Math.min(...live)) : null;
  }

  /** The number after the highest step shown. */
  nextNum(): number { return Math.max(0, ...this.marks.map(m => (m.t === 'num' ? m.n ?? 0 : 0))) + 1; }
}

/** "4:05" for what is left of a countdown; "0:00" when it is over. */
export function left(end: number, now: number): string {
  const s = Math.max(0, Math.ceil((end - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
