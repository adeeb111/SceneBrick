import { describe, it, expect } from 'vitest';
import { applyTune, curveLut, analyse, zeroTune, sanitizeList, LOOKS, frameOf, frameBox, FRAME_DEFAULT, applyDetails, applyVignette, applyGrain, applyLut, parseCube, newAdj, allLooks } from '../src/core/look/engine';

const px = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y), i = (y * w + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
  return d;
};

describe('look engine', () => {
  it('a zero Tune changes nothing', () => {
    const d = px(8, 8, (x, y) => [x * 30, y * 30, 100]), before = d.slice();
    applyTune(d, zeroTune());
    expect([...d]).toEqual([...before]);
  });
  it('exposure brightens, and a mask limits it', () => {
    const d = px(2, 1, () => [100, 100, 100]);
    applyTune(d, { ...zeroTune(), exposure: 50 }, new Uint8ClampedArray([255, 0]));
    expect(d[0]).toBeGreaterThan(100);
    expect(d[4]).toBe(100);
  });
  it('a flat curve is the identity and curves never bend back', () => {
    const id = curveLut([[0, 0], [255, 255]]);
    expect([...id].every((v, i) => v === i)).toBe(true);
    const s = curveLut([[0, 0], [64, 40], [192, 220], [255, 255]]);
    for (let i = 1; i < 256; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1]);
  });
  it('Auto tells a screenshot from a photo', () => {
    const shot = px(200, 120, (x, y) => (y < 20 ? [240, 240, 245] : x < 40 ? [30, 32, 40] : [255, 255, 255]));
    expect(analyse(shot, 200, 120).screenshot).toBe(true);
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) % 60;
    const photo = px(200, 120, (x, y) => [60 + (x % 97) + rnd(), 50 + (y % 53) + rnd(), 40 + ((x + y) % 71) + rnd()]);
    const a = analyse(photo, 200, 120);
    expect(a.screenshot).toBe(false);
    expect(a.tune.exposure).toBeGreaterThan(0);
  });
  it('stored lists are cleaned, Looks are valid, frames have room', () => {
    const l = sanitizeList([{ kind: 'tune', tune: { exposure: 999 } }, { kind: 'evil' }, { kind: 'frame', frame: { bg: 'red;x', pad: 6 } }]);
    expect(l.length).toBe(2);
    expect((l[0] as { tune: { exposure: number } }).tune.exposure).toBe(100);
    expect(frameOf(l)?.bg).toBe(FRAME_DEFAULT.bg);
    expect(LOOKS().length).toBeGreaterThanOrEqual(6);
    const b = frameBox(1000, 500, FRAME_DEFAULT);
    expect(b.w).toBe(1120); expect(b.x).toBe(60);
  });
});

import { fontOf } from '../src/core/marks';
describe('text fonts', () => {
  it('only known fonts reach the canvas', () => {
    expect(fontOf('Georgia')).toBe('"Georgia", ');
    expect(fontOf('x", 99px evil')).toBe('');
    expect(fontOf(undefined)).toBe('');
  });
});

describe('details, vignette, grain and LUT', () => {
  const img = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => ({ data: px(w, h, f), width: w, height: h, colorSpace: 'srgb' } as ImageData);
  const cube = (n: number, f: (r: number, g: number, b: number) => [number, number, number] = (r, g, b) => [r, g, b]) => {
    let t = `TITLE "test"\n# a comment\nLUT_3D_SIZE ${n}\n`;
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) t += f(r / (n - 1), g / (n - 1), b / (n - 1)).join(' ') + '\n';
    return t;
  };

  it('sharpen and clarity leave a flat picture alone, and make an edge stronger', () => {
    const flat = img(40, 20, () => [120, 120, 120]);
    applyDetails(flat, 80, 60);
    expect(new Set(flat.data.filter((_, i) => i % 4 !== 3))).toEqual(new Set([120]));
    const edge = img(40, 20, x => (x < 20 ? [80, 80, 80] : [160, 160, 160]));
    applyDetails(edge, 100, 0);
    expect(edge.data[(10 * 40 + 19) * 4]).toBeLessThan(80);
    expect(edge.data[(10 * 40 + 20) * 4]).toBeGreaterThan(160);
  });

  it('a vignette leaves the middle and darkens the corners; above zero it lightens them', () => {
    const v = img(100, 60, () => [150, 150, 150]);
    applyVignette(v, -80, 50, 50);
    expect(v.data[(30 * 100 + 50) * 4]).toBe(150);
    expect(v.data[0]).toBeLessThan(80);
    const l = img(100, 60, () => [150, 150, 150]);
    applyVignette(l, 80, 50, 50);
    expect(l.data[0]).toBeGreaterThan(200);
  });

  it('grain is the same every time, and none at zero', () => {
    const a = img(30, 30, () => [128, 128, 128]), b = img(30, 30, () => [128, 128, 128]);
    applyGrain(a, 60, 20); applyGrain(b, 60, 20);
    expect([...a.data]).toEqual([...b.data]);
    expect(new Set(a.data.filter((_, i) => i % 4 !== 3)).size).toBeGreaterThan(10);
    const z = img(10, 10, () => [128, 128, 128]);
    applyGrain(z, 0, 50);
    expect(new Set(z.data.filter((_, i) => i % 4 !== 3))).toEqual(new Set([128]));
  });

  it('an identity .cube changes nothing; an inverting one inverts; strength blends', () => {
    const id = parseCube(cube(17), 'same.cube');
    expect(id).toMatchObject({ name: 'same', size: 17 });
    const d = px(16, 16, (x, y) => [x * 16, y * 16, (x * y) % 256]), before = d.slice();
    applyLut(d, id, 100);
    for (let i = 0; i < d.length; i++) expect(Math.abs(d[i] - before[i])).toBeLessThanOrEqual(1);
    const inv = parseCube(cube(9, (r, g, b) => [1 - r, 1 - g, 1 - b]), 'inv.cube');
    const e = px(1, 1, () => [200, 40, 0]);
    applyLut(e, inv, 100);
    expect([...e.slice(0, 3)].map(v => Math.round(v / 5) * 5)).toEqual([55, 215, 255]);
    const h = px(1, 1, () => [200, 40, 0]);
    applyLut(h, inv, 50);
    expect(Math.abs(h[0] - 128)).toBeLessThanOrEqual(2);
  });

  it('a large table is made 33 a side; bad files are refused', () => {
    expect(parseCube(cube(40), 'big.cube').size).toBe(33);
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0', 'x.cube')).toThrow(/3D/);
    expect(() => parseCube('LUT_3D_SIZE 4\n0 0 0', 'x.cube')).toThrow(/incomplete/);
    expect(() => parseCube('hello', 'x.cube')).toThrow();
  });

  it('reads the input range: DOMAIN_MAX 2 and LUT_3D_INPUT_RANGE', () => {
    const lines = (head: string, n: number) => { let t = head + `\nLUT_3D_SIZE ${n}\n`; for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) t += [r, g, b].map(v => Math.min(1, (v / (n - 1)) * 2)).join(' ') + '\n'; return t; };
    for (const head of ['DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2', 'LUT_3D_INPUT_RANGE 0 2']) {
      const l = parseCube(lines(head, 17), 'd.cube');
      const d = px(5, 1, x => { const v = [0, 64, 128, 200, 255][x]; return [v, v, v]; });
      applyLut(d, l, 100);
      expect([0, 4, 8, 12, 16].map(i => d[i])).toEqual([0, 64, 128, 200, 255].map(v => expect.closeTo(v, -0.5) as unknown as number));
    }
    expect(() => parseCube('0 0 0\nLUT_3D_SIZE 2', 'x.cube')).toThrow();
    expect(() => parseCube('LUT_1D_INPUT_RANGE 0 1\nLUT_3D_SIZE 2', 'x.cube')).toThrow(/3D/);
  });

  it('a table kept with padding characters is not used, and never breaks drawing', () => {
    const good = parseCube(cube(3), 'g.cube');
    expect(good.data).not.toMatch(/=/);
    const bad = { ...good, data: 'A'.repeat(good.data.length - 3) + '===' };
    expect(sanitizeList([{ kind: 'lut', lut: bad, amount: 50 }])).toEqual([]);
    const d = px(2, 2, () => [10, 20, 30]);
    expect(() => applyLut(d, { ...good, data: '!!!!' }, 100)).not.toThrow();
  });

  it('the preview matches the full size: grain is fainter when smaller than a pixel, sharpen gentler', () => {
    const spread = (d: Uint8ClampedArray) => { const v = [...d].filter((_, i) => i % 4 === 0); const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); };
    const full = img(400, 400, () => [128, 128, 128]), small = img(100, 100, () => [128, 128, 128]);
    applyGrain(full, 60, 0, 1); applyGrain(small, 60, 0, 0.25);
    /* the full size shown at a quarter: average each 4 × 4 block */
    const shown = new Uint8ClampedArray(100 * 100 * 4);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) { let t = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) t += full.data[((y * 4 + j) * 400 + x * 4 + i) * 4]; shown[(y * 100 + x) * 4] = t / 16; }
    expect(spread(small.data)).toBeLessThan(spread(shown) * 1.6);
    const e1 = img(40, 20, x => (x < 20 ? [80, 80, 80] : [160, 160, 160])), e2 = img(40, 20, x => (x < 20 ? [80, 80, 80] : [160, 160, 160]));
    applyDetails(e1, 100, 0, 1); applyDetails(e2, 100, 0, 0.25);
    expect(80 - e2.data[(10 * 40 + 19) * 4]).toBeLessThan(80 - e1.data[(10 * 40 + 19) * 4]);
  });

  it('kept edits are checked: a LUT with the wrong length is dropped, numbers stay in range', () => {
    const good = parseCube(cube(5), 'g.cube');
    const l = sanitizeList([
      { kind: 'lut', lut: good, amount: 500 },
      { kind: 'lut', lut: { ...good, data: good.data.slice(4) }, amount: 50 },
      { kind: 'lut', lut: { ...good, size: 99 }, amount: 50 },
      { kind: 'details', sharpen: -5, clarity: 300 },
      { kind: 'vignette', amount: -300, size: 50, soft: 'x' },
      { kind: 'grain', amount: 20, size: 1000 },
    ]);
    expect(l.map(a => a.kind)).toEqual(['lut', 'details', 'vignette', 'grain']);
    expect(l[0]).toMatchObject({ amount: 100 });
    expect(l[1]).toMatchObject({ sharpen: 0, clarity: 100 });
    expect(l[2]).toMatchObject({ amount: -100, soft: 0 });
    expect(l[3]).toMatchObject({ size: 100 });
  });

  it('new edits start at useful values, and saved looks join the built-in ones', () => {
    expect(newAdj('details')).toMatchObject({ kind: 'details', sharpen: 40 });
    expect(newAdj('vignette')).toMatchObject({ kind: 'vignette', amount: -40 });
    const looks = allLooks([{ id: 'u1', name: 'Mine', list: [{ kind: 'grain', amount: 30, size: 10 }] }, { name: 'no id' }, 7]);
    expect(looks.length).toBe(LOOKS().length + 1);
    expect(looks.at(-1)).toMatchObject({ id: 'u1', name: 'Mine' });
  });
});
