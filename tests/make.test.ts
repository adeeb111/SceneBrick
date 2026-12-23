import { describe, expect, it } from 'vitest';
import type { Item } from '../src/api';
import { cropOf, marksOf, pictureIn, storyOf } from '../src/agent/make';
import { sanitizeStory } from '../src/story/model';

const item = (num: number, file: string) => ({ num, file, w: 1000, h: 500, cursor: null }) as unknown as Item;
const items = [item(1, 'ss1.png'), item(2, 'My shot.png'), item(3, 'My')];

describe('What an AI app makes from pictures', () => {
  it('reads marks in the picture\'s own pixels, and keeps what is to be covered apart', () => {
    const { marks, covers } = marksOf(['box 10,20,30,40', 'step 5,5', 'step 6,6,7', 'step 8,8', 'arrow 1,2,3,4', 'cover 100,100,5000,50'], 1000, 500);
    expect(marks.map(m => m.t)).toEqual(['box', 'num', 'num', 'num', 'arrow']);
    expect(marks.filter(m => m.t === 'num').map(m => m.n)).toEqual([1, 7, 8]);
    expect(marks[0]).toMatchObject({ x: 10, y: 20, x2: 40, y2: 60 });
    expect(covers).toEqual([{ x: 100, y: 100, w: 900, h: 50 }]);
  });
  it('refuses what does not fit', () => {
    for (const l of ['button 1,1,2,2', 'constructor 1,1,2,2', 'box 1,1', 'box 1, 1, 2, 2', 'box 2000,1,5,5', 'arrow 1,1,5000,5', 'step 1,1,100', 'text 1,1', 'box', '']) expect(() => marksOf([l], 1000, 500), l).toThrow();
    expect(() => cropOf([0, 0, 0, 5], 1000, 500)).toThrow();
    expect(cropOf(undefined, 1000, 500)).toBeUndefined();
  });
  it('finds a picture whose name holds spaces', () => {
    expect(pictureIn('picture My shot.png Open it', items)).toMatchObject({ item: { num: 2 }, name: 'My shot.png', rest: ' Open it' });
    expect(pictureIn('picture #1 Open it', items)?.item.num).toBe(1);
    expect(pictureIn('picture ss1.pngx', items)).toBeNull();
  });
  it('makes a story that opens as it was made', () => {
    const st = storyOf('T', ['card Hello there', 'picture ss1.png Press Save', 'zoom 900,400,50,50', 'box 900,400,50,50', 'picture #2 Done'], items);
    expect(st.scenes.map(s => [s.kind, s.title || s.caption, s.marks.length])).toEqual([['text', 'Hello there', 0], ['picture', 'Press Save', 1], ['picture', 'Done', 0]]);
    const v = st.scenes[1].to;
    expect(v.w).toBe(v.h); expect(v.x + v.w).toBeLessThanOrEqual(1); expect(v.y + v.h).toBeLessThanOrEqual(1);
    expect(sanitizeStory(JSON.parse(JSON.stringify(st)))).toEqual(JSON.parse(JSON.stringify(st)));
    for (const l of [['card x'], ['zoom 1,1,5,5'], ['picture no.png x'], ['picture ss1.png x', 'spotlight 1,1,5,5']]) expect(() => storyOf('T', l, items)).toThrow();
  });
});
