import { describe, it, expect } from 'vitest';
import { align, areas, changedPixels, compare, faded, popups, toRows, valueChanges, type Pixels } from '../src/core/compare';
import type { Word } from '../src/core/ocr';

/* text as the reader gives it, ten pixels a character, each row's words on their own reader line (as with columns) */
let ln = 0;
const row = (y: number, cells: [string, number][], c = 92): Word[] => cells.flatMap(([s, x]) => { let at = x; return s.split(' ').map(p => { const w = { s: p, x: at, y, w: p.length * 10, h: 16, c, line: ln++ }; at += p.length * 10 + 8; return w; }); });
const table = (oper: string, dy = 0, c = 92) => [
  ...row(20 + dy, [['Port', 20], ['Admin', 160], ['Oper', 300]]), ...row(60 + dy, [['1/1/1', 20], ['Up', 160], ['Up', 300]]), ...row(100 + dy, [['1/1/2', 20], ['Up', 160], [oper, 300]], c)];
/* a page with a mark for every word: the mark depends on the word, so another word has other pixels */
function page(ws: Word[], w = 420, h = 200, back = 240): Pixels {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++) data.fill(back, i * 4, i * 4 + 3);
  for (const t of ws) [...t.s].forEach((chr, n) => { for (let b = 0; b < 8; b++) if ((chr.charCodeAt(0) >> b) & 1) for (let y = 0; y < 2; y++) for (let x = 0; x < 7; x++) { const i = ((t.y + b * 2 + y) * w + t.x + n * 10 + x) * 4; data[i] = data[i + 1] = data[i + 2] = back > 128 ? 20 : 235; } });
  return { data, w, h };
}
const run = (wa: Word[], wb: Word[], ig = []) => compare(page(wa), page(wb), wa, wb, ig);

describe('compare', () => {
  it('finds nothing between identical pictures', () => {
    const r = run(table('Up'), table('Up'));
    expect(r.finds).toEqual([]); expect(r.share).toBe(0); expect(r.doubt).toBe('');
  });
  it('ties a port that went down to its row, its column and its pixels', () => {
    const r = run(table('Up'), table('Down'));
    expect(r.finds).toHaveLength(1);
    expect(r.finds[0]).toMatchObject({ kind: 'value', label: '1/1/2', column: 'Oper', before: 'Up', after: 'Down', sure: true });
    expect(r.finds[0].b).toMatchObject({ x: 300, y: 100 });
  });
  it('asks when the text was read with doubt', () => {
    expect(run(table('Up'), table('Down', 0, 50)).finds[0].sure).toBe(false);
  });
  it('is not sure when the port itself was read differently', () => {
    const misread = table('Down').map(w => (w.s === '1/1/2' ? { ...w, s: '11/2' } : w));
    expect(run(table('Up'), misread).finds.filter(f => f.kind === 'value' && f.after === 'Down').every(f => !f.sure)).toBe(true);
  });
  it('is not sure when one picture was scaled to the other', () => {
    const [a, b] = [table('Up'), table('Down')];
    expect(compare(page(a), page(b), a, b, [], undefined, true, true).finds.every(f => !f.sure)).toBe(true);
  });
  it('does not call moved content a change', () => {
    const r = run(table('Up'), table('Up', 30));
    expect(r.by).toEqual({ x: 0, y: 30 });
    expect(r.finds).toEqual([]);
  });
  it('still sees the port when the content moved too', () => {
    const r = run(table('Up'), table('Down', 30));
    expect(r.finds.filter(f => f.kind === 'value')).toMatchObject([{ label: '1/1/2', before: 'Up', after: 'Down' }]);
  });
  it('drops a word that was only read differently: the pixels are the same', () => {
    const p = page(table('Up'));
    expect(compare(p, p, table('Up'), table('Uo')).finds).toEqual([]);
  });
  it('shows a change of one pixel', () => {
    const a = page(table('Up')), b = page(table('Up'));
    b.data.fill(0, 4 * (150 * 420 + 200), 4 * (150 * 420 + 200) + 3);
    const r = compare(a, b, table('Up'), table('Up'));
    expect(r.finds).toMatchObject([{ kind: 'area', sure: false, a: { x: 200, y: 150, w: 1, h: 1 } }]);
  });
  it('keeps signs, decimals and units as they are', () => {
    const f = valueChanges(row(10, [['Rx power:', 10], ['-3.10 dBm', 200]]), row(10, [['Rx power:', 10], ['-31.0 dBm', 200]]));
    expect(f).toMatchObject([{ label: 'Rx power', before: '-3.10 dBm', after: '-31.0 dBm' }]);
  });
  it('splits "Label: value" with no gap', () => {
    expect(toRows(row(10, [['State: Up', 10]]))[0].cells.map(c => c.s)).toEqual(['State:', 'Up']);
  });
  it('does not guess between two rows with the same label', () => {
    const two = (p: string, q: string) => [...row(10, [['eth', 10], [p, 200]]), ...row(50, [['eth', 10], [q, 200]])];
    expect(valueChanges(two('Up', 'Up'), two('Down', 'Up')).every(f => !f.sure)).toBe(true);
  });
  it('lists a line that is gone, for review', () => {
    expect(run(table('Up'), table('Up').slice(0, 6)).finds).toMatchObject([{ before: '1/1/2 Up Up', after: '', sure: false }]);
  });
  it('leaves out what is ignored, and says how much that is', () => {
    const r = compare(page(table('Up')), page(table('Down')), table('Up'), table('Down'), [{ x: 290, y: 90, w: 60, h: 30 }]);
    expect(r.finds).toEqual([]);
    expect(r.ignored).toBeCloseTo((60 * 30) / (420 * 200), 5);
  });
  it('says so when the pictures are too different, and is sure of nothing', () => {
    const r = compare(page(table('Up')), page(table('Down'), 420, 200, 20), table('Up'), table('Down'));
    expect(r.doubt).not.toBe('');
    expect(r.finds).toMatchObject([{ label: '1/1/2', after: 'Down', sure: false }]);
  });
  it('compares only the text of pictures with different shapes', () => {
    const r = compare(page(table('Up')), page(table('Down'), 600, 200), table('Up'), table('Down'), [], { x: 0, y: 0 }, false);
    expect(r.finds.every(f => f.kind === 'value' && !f.sure)).toBe(true);
  });
  /* the cases a review found (21 December) */
  it('a value only read differently is no change, even where a wider column moved it aside', () => {
    const rx = (x: number, read: string) => [row(60, [['wan-1', 20], ['Up', 160], ['-3.10', x]]), row(60, [['wan-1', 20], ['Up', 160], [read, x]])];
    const [a] = rx(300, ''), [b, bRead] = rx(309, '-310.');
    expect(compare(page(a), page(b), a, bRead).finds.filter(f => f.kind === 'value')).toEqual([]);
  });
  it('lists lines a scroll brought in and took away', () => {
    const log = (from: number) => Array.from({ length: 6 }, (_, i) => row(10 + i * 30, [[`${'abcdefghij'[from + i].repeat(4)} event`, 20]])).flat();
    const v = run(log(0), log(2)).finds.filter(f => f.kind === 'value');
    expect(v.filter(f => !f.after).map(f => f.before)).toEqual(['aaaa event', 'bbbb event']);
    expect(v.filter(f => !f.before).map(f => f.after)).toEqual(['gggg event', 'hhhh event']);
  });
  it('is not lined up by sliding the change out of the picture', () => {
    const one = row(10, [['Console ready', 20]]), more = [...one, ...[1, 2, 3, 4, 5].flatMap(n => row(10 + n * 30, [[`${'klmnop'[n].repeat(5)} started`, 20]]))];
    const r = run(one, more);
    expect(r.by).toEqual({ x: 0, y: 0 });
    expect(r.finds.filter(f => f.kind === 'value' && !f.before)).toHaveLength(5);
  });
  it('a new column is new, not a change of the one beside it', () => {
    const t = (cols: [string, number][][]) => cols.flatMap((c, i) => row(20 + i * 40, c));
    const a = t([[['Port', 20], ['Admin', 120], ['Oper', 220]], [['1/1/1', 20], ['Up', 120], ['Up', 220]]]);
    const b = t([[['Port', 20], ['Admin', 120], ['Mtu', 220], ['Oper', 320]], [['1/1/1', 20], ['Up', 120], ['1500', 220], ['Up', 320]]]);
    expect(run(a, b).finds.filter(f => f.kind === 'value' && f.label === '1/1/1')).toMatchObject([{ column: 'Mtu', before: '', after: '1500' }]);
  });
  it('a label misread in one picture still finds its row', () => {
    const b = table('Down').map(w => (w.s === '1/1/2' ? { ...w, s: 'VAV2]', c: 60 } : w));
    expect(compare(page(table('Up')), page(table('Down')), table('Up'), b).finds.filter(f => f.kind === 'value')).toMatchObject([{ label: '1/1/2', before: 'Up', after: 'Down' }]);
  });
  it('gathers changes that touch and keeps far ones apart', () => {
    const map = new Uint8Array(200 * 100); map[0] = map[10] = map[99 * 200 + 199] = 1;
    expect(areas(map, 200, 100)).toHaveLength(2);
  });
  it('stays put when a small change is all there is', () => {
    expect(align(page(table('Up')), page(table('Down')))).toEqual({ x: 0, y: 0 });
    expect(changedPixels(page(table('Up')), page(table('Up')), { x: 0, y: 0 }).changed).toBe(0);
  });
  /* what the PC test found (23 December) */
  /* a window's title bar: a title and three buttons, `dark` how strong they are drawn, on a page with a table */
  const win = (dark: number, light = 0): Pixels => {
    const p = page(table('Up'), 420, 200);
    const put = (x: number, y: number, w: number, h: number, c: [number, number, number]) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) p.data.set(c, (j * 420 + i) * 4); };
    for (const x of [30, 330, 360, 390]) put(x, 2, x === 30 ? 60 : 10, 1, [dark, dark, dark]), put(x, 8, x === 30 ? 60 : 10, 2, [dark, dark, dark]);
    if (light) put(150, 3, 8, 8, light === 1 ? [30, 170, 60] : [200, 40, 40]);
    return p;
  };
  it('a title bar that went grey is one change, not one for each button', () => {
    const r = compare(win(20), win(150), table('Up'), table('Up'));
    expect(r.finds).toHaveLength(1);
    expect(r.finds[0]).toMatchObject({ kind: 'area', label: '2 places, only fainter or darker' });
    expect(r.finds[0].a).toMatchObject({ x: 30, w: 370 });
  });
  it('a fade never hides another digit, a line gone from a chart or a light that stayed on', () => {
    const grey = (p: Pixels, x: number, y: number, w: number, h: number, c: number) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) p.data.set([c, c, c], (j * p.w + i) * 4); };
    const box = { x: 0, y: 0, w: 200, h: 16 }, at = { x: 0, y: 0 };
    const blank = (w: number, h: number): Pixels => ({ data: new Uint8ClampedArray(w * h * 4).fill(240), w, h });
    const text = (c: number, last: number) => { const p = blank(200, 16); for (let n = 0; n < 24; n++) grey(p, 4 + n * 8, 3, 2 + n % 3, 10, c); grey(p, 194, last, 4, 2, c); return p; };
    expect(faded(text(20, 3), text(150, 3), box, at)).toBe(true);
    expect(faded(text(20, 3), text(150, 9), box, at)).toBe(false);
    /* gone from a panel that isn't quite even, or a black box put on white: not a fade */
    const flat = (at: (x: number, y: number) => number): Pixels => { const w = box.x + box.w, h = box.y + box.h, data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) data.fill(at(i % w, Math.floor(i / w)), i * 4, i * 4 + 4); return { data, w, h }; };
    const near = (x: number, y: number) => 200 + (x * 7 + y * 13) % 4;
    expect(faded(flat((x, y) => (x % 9 < 3 && y % 11 < 6 ? 60 : near(x, y))), flat(near), box, at)).toBe(false);
    expect([faded(flat(() => 255), flat(() => 0), box, at), faded(flat(() => 200), flat(() => 230), box, at)]).toEqual([false, true]);
    /* three of the lights in a row go dark: three cards, and none over a light that stayed on */
    const leds = (off: number[]) => { const p = blank(420, 40); for (let n = 0; n < 14; n++) grey(p, 10 + n * 28, 15, 10, 10, off.includes(n) ? 200 : 60); return p; };
    expect(compare(leds([]), leds([2, 7, 12]), null, null).finds.map(f => f.a!.w)).toEqual([10, 10, 10]);
  });
  it('a light that changed colour in that bar stays a change of its own', () => {
    const f = compare(win(20, 1), win(150, 2), table('Up'), table('Up')).finds;
    expect(f.map(x => x.label).sort()).toEqual(['', 'Only fainter or darker', 'Only fainter or darker']);
    expect(f.find(x => !x.label)?.a).toMatchObject({ x: 150, y: 3, w: 8, h: 8 });
  });
  it('fainter text read differently is no change of text', () => {
    const a = table('Up'), faint = page(a);
    for (let i = 0; i < faint.data.length; i++) if (faint.data[i] === 20) faint.data[i] = 130;
    expect(compare(page(a), faint, a, table('Uo')).finds.filter(f => f.kind === 'value')).toEqual([]);
  });
  it('never names a value after another value', () => {
    const col = (s: string[]) => s.flatMap((t, i) => row(10 + i * 30, [[t, 200]]));
    expect(valueChanges(col(['up', 'up', 'up']), col(['up', 'down', 'up'])).filter(f => f.label === 'up')).toEqual([]);
    expect(valueChanges(row(10, [['up', 20], ['up', 200]]), row(10, [['up', 20], ['down', 200]]))).toMatchObject([{ label: '', before: 'up', after: 'down' }]);
    /* two headings of the same name: no name, not the value above them */
    const two = (v: string) => ['Admin', 'Enabled', 'State', 'Up', 'State', v].flatMap((t, i) => row(10 + i * 30, [[t, 20], [`${'klmnop'[i].repeat(5)} note`, 200]]));
    expect(valueChanges(two('Up'), two('Down'))).toMatchObject([{ label: '', before: 'Up', after: 'Down' }]);
    /* the heading over it is found past other values */
    const t = (v: string) => [...row(10, [['State', 20], ['Note', 200]]), ...row(40, [['up', 20], ['first line', 200]]), ...row(70, [[v, 20], ['second line', 200]]), ...row(100, [['up', 20], ['third line', 200]])];
    expect(valueChanges(t('up'), t('down'))).toMatchObject([{ label: 'State', before: 'up', after: 'down' }]);
  });
});

describe('a window opened over the picture', () => {
  const W = 500, H = 300;
  const paint = (boxes: [number, number, number, number, number][]): Pixels => {
    const data = new Uint8ClampedArray(W * H * 4).fill(255);
    for (const [x, y, w, h, v] of boxes) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const k = (j * W + i) * 4; data[k] = data[k + 1] = data[k + 2] = v; }
    return { data, w: W, h: H };
  };
  const text: [number, number, number, number, number][] = [40, 90, 140, 190, 240].flatMap(y => [20, 200, 400].map((x): [number, number, number, number, number] => [x, y, 60, 12, 20]));
  const found = (a: Pixels, b: Pixels) => popups(a, b, { x: 0, y: 0 }, areas(changedPixels(a, b, { x: 0, y: 0 }).map, W, H));
  it('is found with its place, in the picture that has it', () => {
    /* a frame of one pixel, its bottom edge right through a line of text */
    const over = paint([...text, [120, 70, 220, 126, 180], [121, 71, 218, 124, 255], [150, 100, 90, 12, 20]]);
    expect(found(paint(text), over)).toMatchObject([{ top: 'b' }]);
    expect(found(over, paint(text))).toMatchObject([{ top: 'a' }]);
    const { box } = found(paint(text), over)[0];
    expect(Math.abs(box.x - 120) + Math.abs(box.y - 70)).toBeLessThan(5);
  });
  it('is not a table whose values changed', () => {
    expect(found(paint(text), paint(text.map(([x, y, w, h, v]) => [x === 200 ? 210 : x, y, x === 200 ? 90 : w, h, v])))).toEqual([]);
  });
});
