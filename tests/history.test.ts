import { describe, it, expect } from 'vitest';
import { History, BUDGET, type LayerLike } from '../src/edit/history';

/* layers with stand-in canvases: only their size is read, so no pixels are made */
const cv = (w: number, h: number) => ({ width: w, height: h }) as HTMLCanvasElement;
const layer = (w = 3000, h = 3000): LayerLike => ({ c: cv(w, h), mask: null, marks: [], visible: true, opacity: 1 });

describe('edit undo', () => {
  it('a new layer is a step that keeps the layers themselves, not copies', () => {
    const h = new History<LayerLike>();
    const base = layer();
    const layers = [base];
    const s = h.orderStep(layers, base);
    layers.push(layer());
    h.weigh(s, layers);
    expect(h.push(s)).toBe(true);
    expect(s.kind).toBe('order');
    if (s.kind !== 'order') return;
    expect(s.layers[0].layer).toBe(base);
    expect(s.layers.length).toBe(1);
    /* nothing it alone keeps alive */
    expect(s.bytes).toBeLessThan(1024);
  });

  it('twenty new layers on a big picture stay far under the budget', () => {
    const h = new History<LayerLike>();
    const layers = [layer()];
    for (let i = 0; i < 20; i++) {
      const s = h.orderStep(layers, layers[0]);
      layers.push(layer());
      h.weigh(s, layers);
      h.push(s);
    }
    expect(h.undo.length).toBe(20);
    expect(h.undo.reduce((t, x) => t + x.bytes, 0)).toBeLessThan(64 * 1024);
  });

  it('a deleted layer is counted, since only the step keeps it', () => {
    const h = new History<LayerLike>();
    const a = layer(100, 100), b = layer(100, 100);
    b.mask = cv(100, 100);
    const layers = [a, b];
    const s = h.orderStep(layers, b);
    layers.splice(1, 1);
    h.weigh(s, layers);
    expect(s.bytes).toBe(64 + 100 * 100 * 4 * 2);
    /* a mask taken off is kept by the step too */
    const m = h.orderStep(layers, a);
    a.mask = cv(100, 100);
    h.weigh(m, layers);
    expect(m.bytes).toBe(64);
    const n = h.orderStep(layers, a);
    a.mask = null;
    h.weigh(n, layers);
    expect(n.bytes).toBe(64 + 100 * 100 * 4);
  });

  it('a step bigger than the budget is not kept, and empties undo', () => {
    const h = new History<LayerLike>();
    const small = layer(10, 10);
    const s = h.orderStep([small], small);
    h.weigh(s, [small]);
    h.push(s);
    h.redo.push(s);
    const before = h.cur, changes = h.changes;
    const huge = [layer(12000, 12000), layer(12000, 12000)];
    /* returned before any copy is made (there is no document here to make one) */
    const d = h.docStep(huge, 12000, 12000, huge[0]);
    expect(d).toBeNull();
    expect(h.push(d)).toBe(false);
    expect(h.undo.length).toBe(0);
    expect(h.redo.length).toBe(0);
    expect(h.cur).not.toBe(before);
    expect(h.changes).toBe(changes + 1);
    /* a step over the budget by its own count is refused as well */
    const big = h.orderStep([small], small);
    big.bytes = BUDGET + 1;
    expect(h.push(big)).toBe(false);
    expect(h.undo.length).toBe(0);
  });

  it('old steps go first once the budget is passed; the newest stays', () => {
    const h = new History<LayerLike>();
    const l = layer(10, 10);
    for (let i = 0; i < 5; i++) {
      const s = h.orderStep([l], l);
      s.bytes = BUDGET / 2;
      h.push(s);
    }
    expect(h.undo.length).toBe(2);
    expect(h.undo.reduce((t, x) => t + x.bytes, 0)).toBeLessThanOrEqual(BUDGET);
  });

  it('undo back to the state before a step gives its number again', () => {
    const h = new History<LayerLike>();
    const l = layer(10, 10);
    const start = h.cur;
    const s = h.orderStep([l], l);
    h.push(s);
    const other = h.orderStep([l], l);
    h.undo.pop();
    h.moved(s, other);
    expect(h.cur).toBe(start);
  });
});
