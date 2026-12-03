import { describe, it, expect } from 'vitest';
import { drawScene, toSrt, newStory, FULL, type Scene } from '../src/story/model';
import { fakeContext } from './fakecanvas';

const scene = (caption: string, kind: Scene['kind'] = 'picture', title = ''): Scene =>
  ({ id: 'a', kind, title, caption, seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });

describe('story', () => {
  it('wraps a long picture caption to two lines ending in …', () => {
    const { g, calls } = fakeContext();
    const W = 1280, H = 720;
    drawScene(g as never, scene('Open the panel and choose the network you want to change before you save it '.repeat(6).trim()), W, H, 'dark', 1, { width: 1600, height: 900 } as ImageBitmap);
    const text = calls.filter(c => c.op === 'fillText').map(c => c.args as [string, number, number, number]);
    expect(text.length).toBe(2);
    expect(text[1][0].endsWith('…')).toBe(true);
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
