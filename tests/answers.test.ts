import { describe, it, expect } from 'vitest';
import type { Item } from '../src/api';
import { answer, type Ask } from '../src/agent/answers';

const item = (num: number, file: string, text: string, app = 'console'): Item => ({ num, file, label: file.replace('.png', ''), caption: '', text, sha256: `s${num}`, w: 10, h: 10, created: 1000 * num,
  shot: { taken: 1000 * num, app, version: '', scale: 1, how: 'region' } } as unknown as Item);
const ask = (items: Item[], args: Record<string, unknown>, told: string | null = null, words = ''): Ask =>
  ({ hide: true, words, lang: 'eng', folders: [{ name: 'Lab', items, told, drafts: [] }], texts: items.map(i => i.text ?? ''), args, now: 1e6 });
const none = () => Promise.reject(new Error('no picture is needed'));
const incident = (masks: unknown[]) => JSON.stringify({ kind: 'incidents', v: 1, list: [{ id: 'a1', title: 'Link lost', made: 5, shots: [{ file: 'ss1.png', sha: 's1', num: 1, masks }] }] });

describe('What an AI app is told', () => {
  it('tells a picture by its number when its name holds a hidden word', async () => {
    const items = [item(1, 'Bakery router.png', 'error 5005'), item(2, 'ss2.png', 'all fine', 'Bakery tool')];
    for (const [kind, args] of [['list_pictures', {}], ['find', { query: 'error' }], ['find', { repeated: true }]] as const) {
      const out = JSON.stringify((await answer(kind, ask(items, args, null, 'Bakery'), none)).data);
      expect(out).not.toMatch(/bakery/i);
    }
    const got = (await answer('list_pictures', ask(items, {}, null, 'Bakery'), none)).data.pictures as { file: string }[];
    expect(got.map(p => p.file)).toEqual(['ss2.png', '#1']);
  });

  it('lists the newest first, whatever order the person gave the pictures', async () => {
    const items = [item(3, 'ss3.png', ''), item(1, 'ss1.png', ''), item(2, 'ss2.png', '')];
    const got = (await answer('list_pictures', ask(items, {}), none)).data.pictures as { file: string }[];
    expect(got.map(p => p.file)).toEqual(['ss3.png', 'ss2.png', 'ss1.png']);
  });

  it('does not search the text of a picture partly covered by hand', async () => {
    const items = [item(1, 'ss1.png', 'error 5005 on the north gate')];
    const found = async (masks: unknown[]) => ((await answer('find', ask(items, { query: 'north' }, incident(masks)), none)).data.pictures as unknown[]).length;
    expect(await found([])).toBe(1);
    expect(await found([{ x: 0, y: 0, w: 5, h: 5 }])).toBe(0);
  });

  it('names the pictures of an incident the same way', async () => {
    const got = (await answer('read_incident', ask([item(1, 'ss1.png', 'x')], { id: 'a1' }, incident([])), none)).data;
    expect((got.pictures as { file: string }[])[0].file).toBe('ss1.png');
  });
});
