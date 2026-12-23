import { describe, it, expect } from 'vitest';
import { drawScene, moveStory, sanitizeStory, toSrt, newStory, FULL, MAX_SCENES, type Scene } from '../src/story/model';
import { drawAt } from '../src/story/video';
import { at, fakeContext } from './fakecanvas';

const scene = (caption: string, kind: Scene['kind'] = 'picture', title = ''): Scene =>
  ({ id: 'a', kind, title, caption, seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });

describe('story', () => {
  it('wraps a long picture caption to five smaller lines, then ends in …', () => {
    const { g, calls } = fakeContext();
    const W = 1280, H = 720;
    drawScene(g as never, scene('Open the panel and choose the network you want to change before you save it '.repeat(16).trim()), W, H, 'dark', 1, { width: 1600, height: 900 } as ImageBitmap);
    const text = calls.filter(c => c.op === 'fillText').map(c => c.args as [string, number, number, number]);
    expect(text.length).toBe(5);
    expect(text[4][0].endsWith('…')).toBe(true);
    /* never squeezed: each line fits as measured at its own size */
    const size = Number(/(\d+(\.\d+)?)px/.exec(String(g.font))![1]);
    for (const [s] of text) expect(s.length * size * 0.5).toBeLessThanOrEqual(W * 0.92);
    expect(text[0][2]).toBeLessThan(text[1][2]);
  });
  it('types a short caption on one line', () => {
    const { g, calls } = fakeContext();
    drawScene(g as never, scene('Click Save'), 1280, 720, 'light', 0.1, { width: 1600, height: 900 } as ImageBitmap);
    const text = calls.filter(c => c.op === 'fillText').map(c => c.args[0] as string);
    expect(text).toHaveLength(1);
    expect('Click Save'.startsWith(text[0])).toBe(true);
    expect(text[0].length).toBeLessThan('Click Save'.length);
  });
  it('keeps subtitles whole when a caption has blank lines', () => {
    const st = newStory();
    st.scenes.push(scene('one\r\n\r\n  \ntwo'), scene('next'), scene('Title', 'text', 'Card'));
    const srt = toSrt(st);
    expect(srt).toContain('00:00:00,000 --> 00:00:04,000\none\ntwo\n');
    /* cues are split by one blank line each, never inside a cue */
    expect(srt.split('\n\n')).toHaveLength(3);
    expect(srt).not.toContain('\r');
  });
});

describe('a story keeps what it holds', () => {
  it('opens every scene and mark it was saved with, up to the most it can be given', () => {
    const st = newStory();
    const mark = { t: 'box' as const, color: '#e5484d', x: 1, y: 1, x2: 5, y2: 5 };
    for (let i = 0; i < 501; i++) st.scenes.push({ ...scene(`${i}`), marks: i ? [] : Array.from({ length: 501 }, () => mark) });
    const back = sanitizeStory(JSON.parse(JSON.stringify(st)));
    expect([back.scenes.length, back.scenes[0].marks.length]).toEqual([501, 501]);
    expect(sanitizeStory({ scenes: Array.from({ length: MAX_SCENES + 1 }, () => ({})) }).scenes).toHaveLength(MAX_SCENES);
  });
  it('points at its pictures in the collection it was brought into', () => {
    const ref = (collection: string, file: string) => ({ kind: 'picture', ref: { collection, file } });
    const j = JSON.stringify({ kind: 'story', scenes: [ref('Lab', 'ss1.png'), ref('Lab', 'gone.png'), ref('Other', 'ss1.png'), { kind: 'text' }] });
    const got = JSON.parse(moveStory(j, 'Lab', 'Lab (imported)', f => (f === 'ss1.png' ? 'ss1 (imported).png' : undefined))).scenes.map((x: { ref?: unknown }) => x.ref);
    expect(got).toEqual([{ collection: 'Lab (imported)', file: 'ss1 (imported).png' }, { collection: 'Lab (imported)', file: '' }, { collection: 'Lab (imported)', file: '' }, undefined]);
    /* a drawing, or a damaged file, stays as it is */
    for (const x of ['{"kind":"drawing"}', 'not json']) expect(moveStory(x, 'Lab', 'B', () => 'x')).toBe(x);
  });
  it('is drawn where the screen and a slide put it', async () => {
    const img = { width: 1600, height: 900 } as ImageBitmap;
    const still = fakeContext();
    (still.g.scale as (x: number, y: number) => void)(2, 2); (still.g.translate as (x: number, y: number) => void)(100, 50);
    drawScene(still.g as never, scene(''), 1600, 900, 'dark', 1, img);
    const pic = still.calls.find(c => c.op === 'drawImage')!;
    expect(at(pic.m, 0, 0)).toEqual([200, 100]);
    expect(at(pic.m, 1600, 900)).toEqual([3400, 1900]);
    /* halfway through a slide the next picture stands half a screen to the right */
    const { g, calls } = fakeContext(), st = newStory();
    st.scenes.push({ ...scene(''), trans: 'slide' }, scene(''));
    await drawAt(g as never, st, 0, 3.75, 1600, 900, async () => img);
    const [a, b] = calls.filter(c => c.op === 'drawImage');
    expect(at(a.m, 0, 0)[0]).toBeCloseTo(0); expect(at(b.m, 0, 0)[0]).toBeCloseTo(800);
  });
});
