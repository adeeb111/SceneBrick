// What was still open after the seventh round.
import { describe, expect, it } from 'vitest';
import { unread, type Word } from '../src/core/ocr';
import { classify, findPrivate } from '../src/core/private';
import { lookToo, type Finder } from '../src/core/blackout';
import { movable, safeMarks, type Mark } from '../src/core/marks';

const word = (s: string, x: number, y: number, more: Partial<Word> = {}): Word => ({ s, x, y, w: s.length * 8, h: 12, c: 90, line: y, ...more });

describe('what was still open', () => {
  it('finds writing that was not read, and only that', () => {
    const w = 320, h = 80, px = new Uint8ClampedArray(w * h * 4).fill(255);
    const text = (x0: number, y0: number) => { for (let y = y0; y < y0 + 12; y++) for (let x = x0; x < x0 + 120; x++) if (x % 6 < 3) px.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3); };
    text(16, 10); text(16, 50);
    const got = unread(px, w, h, [word('read', 16, 10, { w: 120 })]);
    expect(got).toHaveLength(1); expect(got[0].y).toBeGreaterThan(35); expect(unread(px, w, h, [])).toHaveLength(2);
  });
  it('covers a place it could not read in a column of private details, not elsewhere', () => {
    const rows = [0, 1, 2, 3].map(i => word(`anna${i}@contoso.example`, 200, i * 30));
    const spot = word('?', 200, 120, { w: 170, c: 10, unsure: true }), far = word('?', 600, 300, { w: 170, c: 10, unsure: true });
    const got = findPrivate([...rows, spot, far]);
    expect(got.some(b => b.y <= 121 && b.y + b.h >= 130)).toBe(true); expect(got.some(b => b.x > 500)).toBe(false);
  });
  it('knows a key with a letter read as a sign, and leaves names and paths', () => {
    expect(classify('ghp_5CL7QEr9Zz)3eGa7BsEeXW6Q')).toBe('token'); expect(classify('ghp=vEcEABnuRNdbRNyTA8vA8TIx')).toBe('token');
    for (const s of ['getElementsByClassName()', 'src/core/drawMarksOnTop.ts', 'IntersectionObserverEntry[]', '2026-12-23T10:44:12.120Z']) expect(classify(s), s).toBeNull();
  });
  it('says how many places it could not read', () => {
    const f = (n: number) => Object.assign(async () => [], { unread: n }) as unknown as Finder;
    expect(lookToo(f(2))).toContain('2 places'); expect(lookToo(f(1))).toContain('1 place '); expect(lookToo(f(0))).toContain('can miss');
  });
  it('keeps marks movable only when they hide nothing', () => {
    const m = (t: Mark['t']): Mark => ({ t, color: '#f00', x: 1, y: 2, x2: 3, y2: 4 });
    expect(movable([m('arrow'), m('redact'), m('pen'), m('box')], 3).map(x => x.t)).toEqual(['box']);
    expect(movable([m('arrow'), m('text')], 3)).toHaveLength(2);
    expect(movable([{ ...m('arrow'), x: 500, x2: 600 }, m('redact')], 3)).toHaveLength(1); expect(movable([{ ...m('arrow'), x: 500, x2: 600 }, m('spot')], 3)).toEqual([]);
    expect(safeMarks([m('box'), { ...m('box'), x: NaN }, m('redact'), null, { t: 'x' }])).toEqual([m('box')]);
    expect(safeMarks('no')).toEqual([]);
  });
});
