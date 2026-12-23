import { describe, it, expect, vi, afterEach } from 'vitest';
import { emptyPage, movePage, sanitizePage, type DPage } from '../src/core/draw/model';
import { toPrims, toSvg } from '../src/core/draw/display';
import { drawLook, LOOKS } from '../src/core/draw/looks';
import { fakeContext, at } from './fakecanvas';

/* drawLook makes its own canvas: the fake one stands in */
function withCanvas() {
  const f = fakeContext();
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => f.g }) });
  return f;
}

describe('draw looks', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const page = (): DPage => ({ ...emptyPage(),
    boxes: [{ id: 'B', text: '', shape: 'box', x: 100, y: 50, w: 80, h: 20, rot: 90 }],
    notes: [{ id: 'N', text: 'remember me', x: 10, y: 120 }] });

  it('turns a turned box round its centre', async () => {
    const { calls } = withCanvas();
    await drawLook(page(), 300, 200, LOOKS[0], 1);
    /* the box outline, 80 wide and 20 high, stands upright round its centre (100, 50) once turned 90° */
    const pts = calls.filter(c => c.op === 'moveTo' || c.op === 'quadraticCurveTo').filter(c => Math.abs(c.m[1]) > 0.5)
      .map(c => at(c.m, c.args[c.args.length - 2] as number, c.args[c.args.length - 1] as number));
    expect(pts.length).toBeGreaterThan(4);
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(28);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(70);
    expect(Math.abs((Math.max(...xs) + Math.min(...xs)) / 2 - 100)).toBeLessThan(4);
    expect(Math.abs((Math.max(...ys) + Math.min(...ys)) / 2 - 50)).toBeLessThan(4);
  });
  it('hides under a cover what the drawing hides', async () => {
    for (const look of LOOKS) {
      const f = withCanvas(), fills: string[] = [];
      const g = new Proxy(f.g, { get: (t, k: string) => (k === 'fill' ? () => { fills.push(String(t.fillStyle)); } : k === 'stroke' ? () => { fills.push(`line ${t.lineWidth}`); } : t[k]), set: (t, k: string, v) => { t[k] = v; return true; } });
      vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => g }) });
      await drawLook({ ...emptyPage(), boxes: [{ id: 'B', text: '', shape: 'box', x: 100, y: 50, w: 80, h: 20 }], ink: [{ id: 'K', kind: 'marker', col: '#16181D', pts: [[0, 0, 12], [50, 0, 12]] }] }, 300, 200, look, 1);
      expect(fills[0], look.id).toBe(`rgb(${look.paper.join(',')})`);
      expect(fills, look.id).toContain('line 24');
      vi.unstubAllGlobals();
    }
  });
  it('leaves the notes layer out when it is hidden', async () => {
    const shown = withCanvas();
    await drawLook(page(), 300, 200, LOOKS[0], 1);
    expect(shown.calls.some(c => c.op === 'fillText' && c.args[0] === 'remember me')).toBe(true);
    vi.unstubAllGlobals();
    const hidden = withCanvas();
    await drawLook(page(), 300, 200, LOOKS[0], 1, { notes: false });
    expect(hidden.calls.some(c => c.op === 'fillText' && c.args[0] === 'remember me')).toBe(false);
  });
});

describe('a drawing on a picture whose frame changed', () => {
  it('moves everything but the picture itself', () => {
    const p: DPage = { ...emptyPage(), boxes: [{ id: 'B', text: '', shape: 'box', x: 10, y: 20, w: 8, h: 8 }], ink: [{ id: 'K', kind: 'pen', col: '#16181D', pts: [[1, 2, 3]] }],
      pics: [{ id: 'base', x: 0, y: 0, w: 5, h: 5, src: '' }, { id: 'P', x: 1, y: 1, w: 5, h: 5, src: '' }] };
    movePage(p, 100, 50, 'base');
    expect([p.boxes[0].x, p.boxes[0].y, p.ink[0].pts[0], p.pics[0].x, p.pics[1].x]).toEqual([110, 70, [101, 52, 3], 0, 101]);
  });
});

describe('damaged drawing files', () => {
  it('keeps a line label only as words and its middle shift only as a number', () => {
    const boxes = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }, { id: 'b', x: 50, y: 40, w: 10, h: 10 }];
    const p = sanitizePage({ boxes, links: [
      { id: 'l1', a: 'a', b: 'b', label: { s: 1 } },
      { id: 'l2', a: 'a', b: 'b', label: 5, curve: 'elbow', em: 'q' },
      { id: 'l3', a: 'a', b: 'b', label: 'x'.repeat(900), em: 12 },
    ] });
    expect(p.links[0].label).toBeUndefined();
    expect(p.links[1].label).toBeUndefined();
    expect(p.links[1].em).toBeUndefined();
    expect(p.links[2].label).toHaveLength(500);
    expect(p.links[2].em).toBe(12);
    const svg = toSvg(toPrims(p, { notes: true }));
    expect(svg).not.toContain('NaN');
  });
});
