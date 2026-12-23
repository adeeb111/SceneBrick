// What the seventh round of first-time testers found.
import { describe, expect, it } from 'vitest';
import { joinReads, uneven, type Word } from '../src/core/ocr';
import { classify, findPrivate } from '../src/core/private';
import { privateTyped, reportPages, toHide, type Report } from '../src/core/incident';
import { linkRoute } from '../src/core/draw/display';
import type { DBox, DPage } from '../src/core/draw/model';

const line = (n: number, ...s: string[]): Word[] => { let x = 0; return s.map(t => { const w = { s: t, x, y: n * 20, w: t.length * 8, h: 12, c: 90, line: n }; x += w.w + 5; return w; }); };

describe('round 7', () => {
  it('an address the reader ran together with a port is still one; a ticket number is no secret', () => {
    expect(privateTyped('Gi0/110.0.1.0/30')).toHaveLength(1);
    expect(privateTyped('CHG0041873 and INC0098812, v1.2.3.4-beta, setup-2.0.0.0.exe')).toEqual([]);
  });
  it('two elbow lines to one box do not run over each other', () => {
    const box = (id: string, x: number, y: number) => ({ id, shape: 'box', x, y, w: 80, h: 40 }) as DBox;
    const p = { boxes: [box('a', 0, 0), box('b', 400, 0), box('c', 200, 300)], links: [{ id: '1', a: 'a', b: 'c', curve: 'elbow' }, { id: '2', a: 'b', b: 'c', curve: 'elbow' }], texts: [], notes: [], tables: [], pics: [], ink: [] } as unknown as DPage;
    const [m, n] = p.links.map(l => linkRoute(p, l)!.pts.at(-1)!);
    expect(m.y).toBe(n.y); expect(m.x).toBeLessThan(200); expect(n.x).toBeGreaterThan(200);
  });
  it('a dimmed part, or a dark bar on a light page, is read a second time; an even page is not', () => {
    const page = (f: (x: number, y: number) => number) => { const p = new Uint8ClampedArray(192 * 192 * 4); for (let i = 0; i < 192 * 192; i++) p.fill(f(i % 192, Math.floor(i / 192)), i * 4, i * 4 + 3); return p; };
    const ink = (x: number, y: number) => x % 8 < 2 && y % 16 < 8;
    expect(uneven(page((x, y) => (ink(x, y) ? 20 : 250)), 192, 192)).toBe(false);
    expect(uneven(page((x, y) => (y < 48 ? (ink(x, y) ? 240 : 30) : ink(x, y) ? 20 : 250)), 192, 192)).toBe(true);
    expect(uneven(page((x, y) => (y < 96 ? (ink(x, y) ? 10 : 100) : ink(x, y) ? 20 : 250)), 192, 192)).toBe(true);
  });
  it('a second reading adds what the first missed, in its place, and nothing twice', () => {
    const a = [...line(1, 'Orders'), ...line(3, 'Packed')], b = [...line(0, 'maria@x.com'), ...line(1, 'Orders'), ...line(2, '10.0.0.1')];
    expect(joinReads(a, b).map(w => [w.s, w.line])).toEqual([['maria@x.com', 0], ['Orders', 1], ['10.0.0.1', 2], ['Packed', 3]]);
    expect(joinReads(line(0, '1O.O.O.l'), line(0, '10.0.0.1'), x => !!classify(x.s)).map(w => w.s)).toEqual(['10.0.0.1']);
  });
  it('an email read as two words is hidden whole; a date read with a letter is left', () => {
    expect(findPrivate(line(0, '10247', 'buyer7', '@contoso.example', 'Packed')).map(f => f.text)).toEqual(['buyer7@contoso.example']);
    expect(classify('2026-12-O1')).toBe(null);
  });
  it('a name known from another picture goes with the surname after it', () => {
    const got = toHide([line(0, 'C:\\Users\\Maria\\log.txt'), line(0, 'Maria', 'Lopez', 'signed', 'in')], [[], []], []);
    expect(got[1].map(h => h.text)).toEqual(['Maria Lopez']);
  });
  it('the PDF says when it happened, as the page does', () => {
    const r = { title: 'T', closed: false, made: 0, changes: [], fields: [], guess: '', pictures: [{ role: 'other', at: '14:05', taken: 0, note: '', hidden: 0 }] } as unknown as Report;
    expect(reportPages(r).captions[0]).toContain('happened 14:05, picture taken');
  });
});
