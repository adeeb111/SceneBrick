import { describe, it, expect } from 'vitest';
import { contrast, textDiff, wordsToTsv } from '../src/core/extras';
import { toSrt, newStory, ease } from '../src/story/model';
import type { Word } from '../src/core/ocr';

const w = (s: string, x: number, line: number): Word => ({ s, x, y: line * 20, w: s.length * 8, h: 14, c: 90, line });

describe('extras', () => {
  it('measures contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.6);
  });
  it('diffs text by line', () => {
    expect(textDiff('a\nb\nc', 'a\nc\nd')).toEqual({ gone: ['b'], added: ['d'] });
  });
  it('turns columns into tabs', () => {
    const t = wordsToTsv([w('Port', 0, 0), w('Admin', 200, 0), w('State', 248, 0), w('1/1/1', 0, 1), w('Up', 200, 1)]);
    expect(t.split('\n')[0]).toBe('Port\tAdmin State');
    expect(t.split('\n')[1]).toBe('1/1/1\tUp');
  });
  it('times subtitles to scenes', () => {
    const st = newStory();
    st.scenes.push({ id: 'a', kind: 'picture', title: '', caption: 'Open the panel', seconds: 4, ease: 'ease', from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0, y: 0, w: 1, h: 1 }, marks: [] });
    st.scenes.push({ id: 'b', kind: 'text', title: 'Done', caption: '', seconds: 2.5, ease: 'ease', from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0, y: 0, w: 1, h: 1 }, marks: [] });
    expect(toSrt(st)).toContain('00:00:04,000 --> 00:00:06,500');
    expect(ease(0.5, 'ease')).toBeCloseTo(0.5);
  });
});
