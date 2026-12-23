import { describe, it, expect } from 'vitest';
import type { Item } from '../src/api';
import { answer, type Ask } from '../src/agent/answers';

const item = (num: number, file: string, text: string, app = 'console'): Item => ({ num, file, label: file.replace('.png', ''), caption: '', text, sha256: `s${num}`, w: 10, h: 10, created: 1000 * num,
  shot: { taken: 1000 * num, app, version: '', scale: 1, how: 'region' } } as unknown as Item);
const ask = (items: Item[], args: Record<string, unknown>, told: string | null = null, words = ''): Ask =>
  ({ hide: true, words, lang: 'eng', folders: [{ name: 'Lab', items, told, drafts: [] }], texts: items.map(i => i.text ?? ''), args, now: 1e6, salt: 'pepper' });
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

  it('gives no picture with a hand-made cover once another program changed it', async () => {
    const inc = JSON.stringify({ kind: 'incidents', v: 1, list: [{ id: 'i1', title: 'T', made: 1, shots: [{ file: 'ss1.png', sha: 's1', num: 1, masks: [{ x: 1, y: 1, w: 4, h: 4 }] }] }] });
    await expect(answer('get_picture', ask([item(1, 'ss1.png', 'x')], {}, inc), async () => new Uint8Array([1]))).rejects.toThrow('hidden');
  });

  it('answers to a number only, where that is how a picture is told of', async () => {
    const items = [item(1, 'Bakery.png', 'x'), item(2, 'ss2.png', 'y')];
    const say = (args: Record<string, unknown>) => answer('named', { ...ask(items, args), words: 'Bakery' }, none);
    await expect(say({ file: 'Bakery.png' })).rejects.toThrow('There is no picture Bakery.png there.');
    await expect(say({ pictures: ['ss2.png', 'Bakery.png'] })).rejects.toThrow('no picture');
    const ip = (args: Record<string, unknown>) => answer('named', ask([item(3, '192.168.10.1.png', 'x')], args), none);
    await expect(ip({ file: '192.168.10.1.png' })).rejects.toThrow('no picture');
    await ip({ file: '#3' });
    await say({ file: '#1' }); await say({ file: 'ss2.png' });
  });

  it('does not let a hidden program name be found by guessing at it', async () => {
    const items = [item(1, 'ss1.png', 'all fine', 'Bakery tool')];
    const found = async (query: string) => ((await answer('find', ask(items, { query }, null, 'Bakery'), none)).data.pictures as unknown[]).length;
    expect([await found('bak'), await found('fine')]).toEqual([0, 1]);
  });

  it('keeps covered what the person covered in another incident', async () => {
    const value = { kind: 'value', state: 'ask', sure: true, label: 'Gate', column: '', before: 'north77', after: 'south88', la: null, lb: null, a: { x: 1, y: 1, w: 3, h: 3 }, b: { x: 1, y: 1, w: 3, h: 3 } };
    const shot = (n: number, masks: unknown[]) => ({ file: `ss${n}.png`, sha: `s${n}`, num: n, masks });
    const told = (masks: unknown[]) => JSON.stringify({ kind: 'incidents', v: 1, list: [
      { id: 'a1', title: 'One', made: 5, shots: [shot(1, masks)] },
      { id: 'b2', title: 'Two', made: 6, shots: [shot(1, []), shot(2, [])], comparisons: [{ a: 'ss1.png', b: 'ss2.png', sa: 's1', sb: 's2', made: 6, share: 0.1, ignored: 0, doubt: '', masks: [], by: null, finds: [value] }] }] });
    const read = async (masks: unknown[]) => JSON.stringify((await answer('read_incident', ask([item(1, 'ss1.png', 'x'), item(2, 'ss2.png', 'y')], { id: 'b2' }, told(masks)), none)).data);
    expect(await read([])).toContain('north77');
    const hidden = await read([{ x: 0, y: 0, w: 9, h: 9 }]);
    expect(hidden).not.toContain('north77');
    expect(hidden).toContain('south88');
  });

  it('hides a picture that was edited after a part of it was covered, until it is looked over again', async () => {
    const now = { ...item(1, 'ss1.png', 'north gate'), sha256: 'edited' };
    const got = (await answer('find', ask([now], { query: 'north' }, incident([{ x: 0, y: 0, w: 2, h: 2 }])), none)).data.pictures as unknown[];
    expect(got).toEqual([]);
    await expect(answer('get_picture', ask([now], {}, incident([{ x: 0, y: 0, w: 2, h: 2 }])), () => Promise.resolve(new Uint8Array()))).rejects.toThrow('changed after a part of it was covered');
  });

  type Got = { pictures: { file: string }[]; more: number; next?: string };
  const files = (g: Got) => g.pictures.map(p => p.file);
  const get = async (kind: string, items: Item[], args: Record<string, unknown>, words = '') => (await answer(kind, ask(items, args, null, words), none)).data as unknown as Got;

  it('gives long lists in parts, and none is missed or told twice when pictures come and go', async () => {
    let items = Array.from({ length: 60 }, (_, k) => item(k + 1, `ss${k + 1}.png`, 'error 5005'));
    const one = await get('find', items, { query: 'error' });
    expect([one.pictures.length, one.more, files(one)[24]]).toEqual([25, 35, 'ss36.png']);
    /* a new one, and the very last one told is deleted */
    items = [...items.filter(i => i.num !== 36), item(61, 'ss61.png', 'error 5005')];
    const two = await get('find', items, { query: 'error', cursor: one.next });
    expect([files(two)[0], files(two)[24], two.more]).toEqual(['ss35.png', 'ss11.png', 10]);
    const three = await get('find', items, { query: 'error', cursor: two.next });
    expect([three.pictures.length, three.more, three.next]).toEqual([10, 0, undefined]);
    const many = Array.from({ length: 101 }, (_, k) => item(k + 1, `ss${k + 1}.png`, ''));
    const a = await get('list_pictures', many, {});
    expect([a.pictures.length, files(await get('list_pictures', many, { cursor: a.next }))]).toEqual([100, ['ss1.png']]);
  });

  it('pages through pictures with the same time and no number', async () => {
    const items = Array.from({ length: 70 }, (_, k) => ({ ...item(0, `photo ${k}.png`, 'error 5005'), created: 5000, shot: undefined }) as unknown as Item);
    const all: string[] = [];
    let cursor: string | undefined;
    do { const g: Got = await get('find', items, { query: 'error', ...(cursor ? { cursor } : {}) }); all.push(...files(g)); cursor = g.next; } while (cursor);
    expect([all.length, new Set(all).size]).toEqual([70, 70]);
  });

  it('takes a cursor only for the question it was given for, and it tells nothing private', async () => {
    const items = Array.from({ length: 30 }, (_, k) => item(k + 1, `Bakery ${k + 1}.png`, 'error 5005'));
    const { next } = await get('find', items, { query: 'error' }, 'Bakery');
    expect(next).toMatch(/^\d+\.\d+\.[0-9a-f]{12}\.[0-9a-f]{16}$/);
    for (const args of [{ query: 'err', cursor: next }, { query: 'error', days: 2, cursor: next }, { query: 'error', cursor: '25' }, { query: 'error', cursor: `9${next}` }])
      await expect(get('find', items, args, 'Bakery')).rejects.toThrow('does not fit this question');
    await expect(get('list_pictures', items, { query: 'error', cursor: next }, 'Bakery')).rejects.toThrow('does not fit');
    const other = { ...ask(items, { query: 'error', cursor: next }, null, 'Bakery'), salt: 'other' };
    await expect(answer('find', other, none)).rejects.toThrow('does not fit');
  });

  it('gives incidents and errors that came back in parts too', async () => {
    const told = JSON.stringify({ kind: 'incidents', v: 1, list: Array.from({ length: 130 }, (_, k) => ({ id: `i${k}`, title: `T${k}`, made: 1000 + k })) });
    const read = async (args: Record<string, unknown>) => (await answer('read_incident', ask([], args, told), none)).data as unknown as { incidents: { id: string }[]; more: number; next?: string };
    const a = await read({}), b = await read({ cursor: a.next });
    expect([a.incidents[0].id, a.more, b.incidents.length, b.incidents[29].id, b.next]).toEqual(['i129', 30, 30, 'i0', undefined]);
    const items = Array.from({ length: 50 }, (_, k) => item(k + 1, `ss${k + 1}.png`, `error ${5000 + (k % 25)}`));
    const errors = async (args: Record<string, unknown>) => (await answer('find', ask(items, { repeated: true, ...args }), none)).data as unknown as { errors: { error: string }[]; next?: string };
    const x = await errors({}), y = await errors({ cursor: x.next });
    expect(new Set([...x.errors, ...y.errors].map(e => e.error)).size).toBe(25);
    expect([x.errors.length, y.errors.length, y.next]).toEqual([20, 5, undefined]);
    /* one not told yet is seen again between the parts: it is still told, and a new one waits for the next question */
    const last = y.errors[4].error, more = [...items, { ...item(51, 'ss51.png', last), created: 2e6, shot: { ...items[0].shot!, taken: 2e6 } }, ...[52, 53].map(n => ({ ...item(n, `ss${n}.png`, 'error 9999'), created: 2e6 }))];
    const z = (await answer('find', { ...ask(more, { repeated: true, cursor: x.next }), now: 3e6 }, none)).data as unknown as { errors: { error: string }[] };
    expect(z.errors.map(e => e.error).sort()).toEqual(y.errors.map(e => e.error).sort());
  });

  it('says what changed, and what it can not know', async () => {
    const items = [{ ...item(1, 'Bakery.png', 'x'), caption: 'pw password=hunter22' }, item(2, 'ss2.png', 'y')];
    const base = { folder: 0, file: null, num: 0, incident: null, when: 0 };
    const changes = [{ ...base, what: ['edited', 'captioned'], file: 'Bakery.png' }, { ...base, what: ['removed'], num: 7, when: 5000 }, { ...base, what: ['removed'] }, { ...base, what: ['changed'], incident: 'a1' }, { ...base, what: ['removed'], incident: 'zz' }];
    const get = async (by: string, more = 0) => (await answer('changes_since', ask(items, { by, since: 1000, changes, new: [0], more }, incident([]), 'Bakery'), none)).data as unknown as { pictures: Record<string, unknown>[]; incidents: Record<string, unknown>[]; known: string; hint?: string; not_in_mark: string[] };
    const got = await get('mark', 4);
    expect(got.pictures.map(p => [p.change, p.file])).toEqual([[['edited', 'captioned'], '#1'], [['removed'], '#7'], [['removed'], null]]);
    expect(got.incidents.map(i => [i.change, i.id, i.title])).toEqual([[['changed'], 'a1', 'Link lost'], [['removed'], 'zz', undefined]]);
    expect(JSON.stringify(got)).not.toMatch(/bakery|hunter22/i);
    expect([got.hint, got.not_in_mark]).toEqual(['There is more: ask again with this mark.', ['Lab']]);
    expect((await get('time')).known).toContain('is not known');
  });
});
