/* @vitest-environment happy-dom */
import { describe, it, expect } from 'vitest';
import { sanitizeHtml } from '../src/core/sanitize';
import { region, maskBounds, goodQuad, inside } from '../src/edit/pixels';
import { elbowRoute, straightRoute, edgePoint, smooth } from '../src/core/draw/geometry';
import { bbOf, type DBox } from '../src/core/draw/model';

describe('pasted rich text is cleaned', () => {
  it('drops scripts, events, remote pictures and bad links', () => {
    const out = sanitizeHtml('<p onclick="x()">Hi<script>alert(1)</script></p><img src="http://evil/x.png"><a href="javascript:alert(1)">go</a><object data="x"></object>');
    expect(out).toBe('<p>Hi</p>go');
  });
  it('keeps safe styles and web links only when asked', () => {
    expect(sanitizeHtml('<a href="https://ex.org" target="_blank">x</a>', true)).toBe('<a href="https://ex.org">x</a>');
    expect(sanitizeHtml('<a href="https://ex.org">x</a>')).toBe('x');
    const st = sanitizeHtml('<span style="color: red; background: url(http://x); position: fixed">t</span>');
    expect(st).toContain('color:red'); expect(st).not.toMatch(/url\(|position/);
    expect(sanitizeHtml('<font face="Arial" color="#f00">w</font>')).toContain('font-family');
  });
  it('keeps embedded pictures but not their events', () => {
    const out = sanitizeHtml('<img src="data:image/png;base64,AAAA" onerror="x()" alt="a">');
    expect(out).toBe('<img src="data:image/png;base64,AAAA" alt="a">');
  });
});

describe('pixel helpers', () => {
  const pic = (w: number, h: number, f: (x: number, y: number) => number) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y), i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    return d;
  };
  it('fills only the connected area of the same colour', () => {
    /* a white picture split by a black wall at x = 5 */
    const d = pic(10, 6, x => (x === 5 ? 0 : 255));
    const r = region(d, 10, 6, 1, 1, 10);
    expect(r.reduce((s, v) => s + v, 0)).toBe(5 * 6);
    expect(r[7]).toBe(0);
    expect(region(d, 10, 6, -1, 0, 10).some(Boolean)).toBe(false);
  });
  it('stays inside a selection', () => {
    const d = pic(4, 4, () => 255), limit = new Uint8ClampedArray(4 * 4 * 4);
    limit[3] = limit[7] = 255;
    expect(region(d, 4, 4, 0, 0, 0, limit).reduce((s, v) => s + v, 0)).toBe(2);
  });
  it('finds the box around a mask, or none', () => {
    const d = new Uint8ClampedArray(8 * 8 * 4);
    expect(maskBounds(d, 8, 8)).toBeNull();
    d[(2 * 8 + 3) * 4 + 3] = 255; d[(5 * 8 + 6) * 4 + 3] = 255;
    expect(maskBounds(d, 8, 8)).toEqual({ x: 3, y: 2, w: 4, h: 4 });
  });
  it('accepts only untwisted four-corner shapes', () => {
    expect(goodQuad([[0, 0], [100, 0], [100, 100], [0, 100]])).toBe(true);
    expect(goodQuad([[0, 0], [100, 100], [100, 0], [0, 100]])).toBe(false);
    expect(goodQuad([[0, 0], [1, 0], [1, 1]])).toBe(false);
    expect(inside(0, 0, 1, 1) && !inside(1, 0, 1, 1)).toBe(true);
  });
});

describe('line routes in Draw', () => {
  const box = (id: string, x: number, y: number, shape: DBox['shape'] = 'box'): DBox => ({ id, text: '', shape, x, y, w: 80, h: 40 });
  it('a straight line ends on the box edges', () => {
    const r = straightRoute(box('a', 0, 0), box('b', 200, 0), {});
    expect(r.pts[0]).toEqual({ x: 40, y: 0 });
    expect(r.pts[1]).toEqual({ x: 160, y: 0 });
    expect(edgePoint(box('c', 0, 0, 'circle'), { x: 0, y: 100 }).y).toBeCloseTo(20);
  });
  it('a right-angle line goes round a box in the way', () => {
    const A = box('a', 0, 0), B = box('b', 400, 0), mid = box('m', 200, 0);
    const r = elbowRoute(A, B, {}, [bbOf(mid)]);
    const m = bbOf(mid);
    for (let i = 1; i < r.pts.length; i++) {
      const p = r.pts[i - 1], q = r.pts[i];
      const through = Math.max(p.x, q.x) > m.left + 2 && Math.min(p.x, q.x) < m.right - 2 && Math.max(p.y, q.y) > m.top + 2 && Math.min(p.y, q.y) < m.bottom - 2;
      expect(through).toBe(false);
    }
    for (let i = 1; i < r.pts.length; i++) expect(r.pts[i].x === r.pts[i - 1].x || r.pts[i].y === r.pts[i - 1].y).toBe(true);
  });
  it('smoothing keeps the ends and leaves short strokes alone', () => {
    const p: [number, number, number][] = [[0, 0, 2], [10, 5, 2], [20, 0, 2], [30, 5, 2], [40, 0, 2]];
    const s = smooth(p, 'low');
    expect(s[0]).toEqual(p[0]); expect(s[4]).toEqual(p[4]);
    expect(s[2][1]).toBeCloseTo(10 / 3, 1);
    expect(smooth(p.slice(0, 3), 'high')).toEqual(p.slice(0, 3));
  });
});
