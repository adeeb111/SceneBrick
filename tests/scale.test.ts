// Big pages stay quick, and the faster paths draw exactly what the plain ones did.
import { describe, it, expect } from 'vitest';
import { emptyPage, type DPage, type DBox, type DLink } from '../src/core/draw/model';
import { toPrims, toSvg, linkRoute, boxIndex } from '../src/core/draw/display';
import { when } from '../src/ui/dom';

function bigPage(n: number): DPage {
  const boxes: DBox[] = [], links: DLink[] = [];
  for (let i = 0; i < n; i++) boxes.push({ id: `b${i}`, text: `Box ${i}`, shape: 'box', x: 60 + (i % 60) * 120, y: 60 + Math.floor(i / 60) * 90, w: 90, h: 50 } as DBox);
  for (let i = 1; i < n; i += 2) links.push({ id: `l${i}`, a: `b${i - 1}`, b: `b${i}` } as DLink);
  return { ...emptyPage(), boxes, links };
}

describe('big drawings', () => {
  it('finds link ends through the index exactly as by searching, the first box of an id winning', () => {
    const p = bigPage(40);
    p.boxes.push({ ...p.boxes[3], x: 9999 });   /* a second box with the same id */
    const ix = boxIndex(p);
    expect(ix.get('b3')!.x).toBe(p.boxes[3].x);
    for (const l of [...p.links, { id: 'x', a: 'b2', b: 'b3', curve: 'elbow' } as DLink, { id: 'y', a: 'b5', b: 'nope' } as DLink])
      expect(linkRoute(p, l, ix)).toEqual(linkRoute(p, l));
  });
  it('bows curved twins to opposite sides, both directions alike', () => {
    const p = bigPage(4);
    p.links = [{ id: 'c1', a: 'b0', b: 'b1', lt: 'lsp' }, { id: 'c2', a: 'b1', b: 'b0', lt: 'lsp' }, { id: 'c3', a: 'b0', b: 'b1', lt: 'lsp' }] as DLink[];
    const mid = (id: string) => { const q = toPrims(p).find(x => x.id === id && x.t === 'poly') as { pts: { y: number }[] }; return q.pts[8].y; };
    const y0 = p.boxes[0].y;
    expect(Math.sign(mid('c1') - y0)).toBe(-Math.sign(mid('c2') - y0));
    expect(Math.abs(mid('c3') - y0)).toBeGreaterThan(Math.abs(mid('c1') - y0));
  });
  it('draws 3,000 boxes and 1,500 links quickly', () => {
    const p = bigPage(3000);
    toPrims(p);
    const t = performance.now();
    const svg = toSvg(toPrims(p));
    expect(performance.now() - t).toBeLessThan(1500);
    expect(svg).toContain('data-id="l2999"');
  });
  it('wraps a box\'s words the same each time (a kept wrap is never cut short by the next draw)', () => {
    const p = { ...emptyPage(), boxes: [{ id: 'w', text: 'one two three four five six seven eight nine ten eleven twelve', shape: 'box', x: 0, y: 0, w: 60, h: 30 } as DBox] };
    const a = toSvg(toPrims(p)), b = toSvg(toPrims(p));
    expect(b).toBe(a);
    p.boxes[0].h = 300;
    expect(toSvg(toPrims(p))).toContain('twelve');
  });
});

describe('drawing SVG stays valid XML', () => {
  it('drops control characters from pasted terminal text', () => {
    const bad = 'show port\u001b[0m done\u0001\u000b\u000c￾';
    const p = { ...emptyPage(), boxes: [{ id: 'b\u0002', text: bad, shape: 'box', x: 0, y: 0, w: 400, h: 60 } as DBox],
      texts: [{ id: 't', text: bad, x: 0, y: 100 }], notes: [{ id: 'n', text: bad, x: 0, y: 200 }],
      frames: [{ id: 'f', x: 0, y: 300, w: 100, h: 40, html: `<p>${bad}</p>` }] } as unknown as DPage;
    const svg = toSvg(toPrims(p));
    expect(svg).toContain('show port[0m done');
    expect(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(svg)).toBe(false);
  });
});

describe('dates on cards', () => {
  it('reads as before, with or without the year', () => {
    const d = new Date(), old = new Date(2001, 2, 4, 15, 7);
    const t = (x: Date) => x.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    expect(when(d.getTime())).toBe(`${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${t(d)}`);
    expect(when(old.getTime())).toBe(`${old.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${t(old)}`);
    expect(when(0)).toBe('');
  });
});
