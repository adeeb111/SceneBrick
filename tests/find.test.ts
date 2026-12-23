import { describe, it, expect } from 'vitest';
import { alike, errorsIn, lookOf, matches, repeats, takenAt, type Ref } from '../src/core/find';
import type { Item } from '../src/api';

const day = 86_400_000, now = new Date(2026, 11, 21, 15).getTime();
const item = (p: Partial<Item>): Item => ({ file: 'a.png', label: 'a', num: 1, renamed: false, created: now, sha256: '', w: 1280, h: 800, caption: '', cursor: null, ...p });
const from = (app: string, taken = now, version = '') => ({ taken, app, version, scale: 1, how: 'region' });
const ref = (text: string, app: string, ago = 0, version = ''): Ref => ({ collection: 'C', item: item({ text, shot: from(app, now - ago * day, version) }) });

describe('find', () => {
  it('goes by when the screen was grabbed, else by when it was saved', () => {
    expect(takenAt(item({ shot: from('x', 5) }))).toBe(5);
    expect(takenAt(item({ shot: null, created: 7 }))).toBe(7);
  });
  it('narrows by program, day and words together', () => {
    const i = item({ label: 'ss4', text: 'Link down', shot: from('console', now - 2 * day) });
    expect(matches(i, { q: 'link DOWN', app: 'console', days: 7 }, now)).toBe(true);
    expect(matches(i, { q: '', app: 'other', days: 0 }, now)).toBe(false);
    expect(matches(i, { q: '', app: '', days: 1 }, now)).toBe(false);
    expect(matches(i, { q: 'console', app: '', days: 0 }, now)).toBe(true);
    expect(matches(item({}), { q: '', app: '?', days: 1 }, now)).toBe(true);
  });
  it('knows the same message about another port or address', () => {
    const k = (t: string) => errorsIn(t).map(e => e.key);
    expect(k('Failed to open port 1/1/2 on 10.0.0.1')).toEqual(k('failed to open port 1/1/7 on 10.9.9.9'));
    expect(k('Error 0x8007OOO5 while saving')).toEqual(k('error 0x80070005 while closing'));
    expect(k('Error code: 5005')).toEqual(['n:5005']);
    expect(k('Status: 200 OK\nEvent 1024 logged')).toEqual([]);
    expect(k('Request failed, status 503')).toContain('n:503');
    expect(k('Port 1/1/1 Up Up\nMTU 1500\nBUILD_TYPE_FAST')).toEqual([]);
  });
  it('keeps programs apart, lists versions, and puts the first time first', () => {
    const g = repeats([ref('error 5005', 'a', 1, '2.0'), ref('error 5005', 'a', 9, '1.0'), ref('error 5005', 'b'), ref('all good', 'a')]);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ app: 'a', versions: ['2.0', '1.0'] });
    expect(takenAt(g[0].seen[0].item)).toBe(now - 9 * day);
  });
  it('groups pictures that look alike, not ones of another size', () => {
    const grey = (f: (x: number, y: number) => number) => lookOf(Array.from({ length: 272 }, (_, i) => f(i % 17, Math.floor(i / 17))));
    const a = grey((x, y) => (x * 37 + y * 91) % 200), near = grey((x, y) => (x === 3 && y === 3 ? 255 : (x * 37 + y * 91) % 200)), other = grey((x, y) => (x * 11 + y * 53) % 200);
    const g = alike([{ item: item({ file: '1' }), look: a }, { item: item({ file: '2', created: now + 1 }), look: near }, { item: item({ file: '3' }), look: other }, { item: item({ file: '4', w: 640 }), look: a }]);
    expect(g.map(s => s.map(i => i.file))).toEqual([['1', '2']]);
  });
});
