import { describe, it, expect } from 'vitest';
import { Ink, alpha, hit, left, FADE, type Drawn } from '../src/livedraw/ink';

const pen = (x: number, y: number, x2: number, y2: number) => ({ t: 'pen' as const, color: '#e5484d', x, y, x2, y2, pts: [[x, y], [x2, y2]] as [number, number][] });
const shape = (t: 'box' | 'ellipse' | 'arrow', x: number, y: number, x2: number, y2: number) => ({ t, color: '#e5484d', x, y, x2, y2 });

describe('Live Draw ink', () => {
  it('erases the topmost drawing under the pointer, one at a time, and undo brings it back in its place', () => {
    const ink = new Ink();
    ink.add(pen(0, 0, 100, 0), 0, 0);
    ink.add(pen(0, 2, 100, 2), 0, 0);
    ink.add(pen(0, 90, 100, 90), 0, 0);
    expect(ink.erase(50, 1, 5)?.id).toBe(2);
    expect(ink.marks.map(m => m.id)).toEqual([1, 3]);
    expect(ink.erase(50, 50, 5)).toBeNull();
    expect(ink.undo(0)).toBe(true);
    expect(ink.marks.map(m => m.id)).toEqual([1, 2, 3]);
  });

  it('undoes a clear at once, then each drawing', () => {
    const ink = new Ink();
    ink.add(pen(0, 0, 9, 0), 0, 0); ink.add(pen(0, 0, 9, 0), 0, 0);
    expect(ink.clear()).toBe(true);
    expect(ink.clear()).toBe(false);
    ink.undo(0); expect(ink.marks.length).toBe(2);
    ink.undo(0); ink.undo(0); expect(ink.marks.length).toBe(0);
    expect(ink.undo(0)).toBe(false);
  });

  it('fades ink at the end of its time, keeps the rest, and only asks to paint again when needed', () => {
    const ink = new Ink();
    ink.add(pen(0, 0, 9, 0), 0, 1000);
    expect(ink.tick(1e9)).toBeNull();
    const d = ink.add(pen(0, 0, 9, 0), 2, 1000);
    expect(ink.tick(1000)).toBe(2000 - FADE);
    expect(alpha(d, 1500)).toBe(1);
    expect(ink.tick(3000 - FADE / 2)).toBe(0);
    expect(alpha(d, 3000 - FADE / 2)).toBeCloseTo(0.5);
    expect(ink.tick(3000)).toBeNull();
    expect(ink.marks.map(m => m.id)).toEqual([1]);
    /* its step is over too: the caller goes on to the one before */
    expect(ink.undo(3000)).toBe(false);
    expect(ink.undo(3000)).toBe(true);
  });

  it('gives erased ink its time again when it comes back', () => {
    const ink = new Ink();
    ink.add(pen(0, 0, 9, 0), 2, 0);
    ink.erase(5, 0, 5); ink.undo(60_000);
    expect(ink.tick(60_000)).toBeGreaterThan(0);
  });

  it('touches a shape on its line, not inside it', () => {
    const on = (m: object, x: number, y: number) => hit(m as Drawn, x, y, 4);
    expect(on(shape('box', 100, 100, 0, 0), 0, 50)).toBe(true);
    expect(on(shape('box', 0, 0, 100, 100), 50, 50)).toBe(false);
    expect(on(shape('ellipse', 0, 0, 200, 100), 100, 1)).toBe(true);
    expect(on(shape('ellipse', 0, 0, 200, 100), 100, 50)).toBe(false);
    expect(on(shape('arrow', 0, 0, 100, 100), 50, 52)).toBe(true);
    expect(on(shape('arrow', 0, 0, 100, 100), 90, 10)).toBe(false);
  });

  it('counts the next step from what is there', () => {
    const ink = new Ink(), num = (n: number) => ink.add({ t: 'num', color: '#fff', x: 0, y: 0, x2: 0, y2: 0, n }, 0, 0);
    expect(ink.nextNum()).toBe(1);
    num(1); num(4);
    expect(ink.nextNum()).toBe(5);
  });

  it('writes what is left of a countdown', () => {
    expect(left(300_000, 0)).toBe('5:00');
    expect(left(65_000, 200)).toBe('1:05');
    expect(left(5, 90)).toBe('0:00');
  });
});
