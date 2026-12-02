import { describe, it, expect } from 'vitest';
import { applyTune, curveLut, analyse, zeroTune, sanitizeList, LOOKS, frameOf, frameBox, FRAME_DEFAULT } from '../src/core/look/engine';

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
