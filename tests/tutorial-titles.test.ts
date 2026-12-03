/* @vitest-environment happy-dom */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Word } from '../src/core/ocr';

const toasts: string[] = [];
const captions: [string, string][] = [];
const api = {
  info: async () => ({ active: 'C' }),
  items: async () => ({ items: [{ file: 'a.png', label: 'ss1', caption: '', cursor: [12, 30], w: 400, h: 300 }] }),
  sceneRead: async () => null,
  sceneWrite: async () => undefined,
  read: async () => new Uint8Array([1]),
  caption: async (_c: string, f: string, s: string) => { captions.push([f, s]); },
};
vi.mock('../src/api', () => ({ api, toast: (s: string) => { toasts.push(s); }, errText: String }));
vi.mock('../src/studio/studio', () => ({ settings: {} }));
vi.mock('../src/ui/icons', () => ({ icons: new Proxy({}, { get: () => '' }) }));
vi.mock('../src/core/marks', () => ({ drawCursorRing: () => undefined, weight: () => 1 }));
/* the words come when the test says, so it can type while they are read */
let release: (ws: Word[]) => void = () => undefined;
const reads: number[] = [];
vi.mock('../src/core/ocr', () => ({
  readWords: (_src: unknown, _lang: string, minConf = 35) => { reads.push(minConf); return new Promise<Word[]>(r => { release = r; }); },
}));

const { tutorial } = await import('../src/tutorial/tutorial');
const word = (s: string, x: number, line: number, c = 90): Word => ({ s, x, y: line * 30, w: s.length * 8, h: 14, c, line });
const done = () => vi.waitFor(() => expect(toasts.some(t => /suggested|No words/.test(t))).toBe(true));

describe('suggested titles', () => {
  let main: HTMLElement;
  beforeEach(async () => {
    toasts.length = 0; captions.length = 0; reads.length = 0;
    main = document.createElement('div'); document.body.replaceChildren(main);
    await tutorial(main, 'C');
  });
  it('reads every word for private things and titles only from sure ones', async () => {
    main.querySelector<HTMLElement>('[data-a="titles"]')!.click();
    await vi.waitFor(() => expect(reads.length).toBe(1));
    expect(reads[0]).toBe(0);
    release([word('Save', 0, 1), word('xq', 40, 1, 12)]);
    await done();
    expect(captions).toEqual([['a.png', 'Click “Save”']]);
  });
  it('keeps a title typed while the words were read', async () => {
    main.querySelector<HTMLElement>('[data-a="titles"]')!.click();
    await vi.waitFor(() => expect(reads.length).toBe(1));
    const box = main.querySelector<HTMLInputElement>('[data-k="title"]')!;
    box.focus(); box.value = 'Mine';
    release([word('Save', 0, 1)]);
    await done();
    expect(captions.map(c => c[1])).not.toContain('Click “Save”');
    expect(main.querySelector<HTMLInputElement>('[data-k="title"]')!.value).toBe('Mine');
  });
});
