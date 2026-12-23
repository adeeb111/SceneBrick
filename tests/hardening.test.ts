import { describe, it, expect, vi } from 'vitest';
import { parseMermaid, mermaidClip, inlineLabels } from '../src/core/draw/mermaid';
import { sanitizePage } from '../src/core/draw/model';
import { toPrims, toSvg } from '../src/core/draw/display';

vi.mock('../src/studio/studio', () => ({ go: () => undefined }));
vi.mock('../src/ui/dom', () => ({ dialog: async () => null, esc: (s: string) => s, when: () => '' }));
vi.mock('../src/api', () => ({ api: {}, toast: () => undefined, errText: String }));

/** Runs `f` and says how long it took; an error (a refused flowchart) counts as done. */
const timed = (f: () => unknown) => { const t = performance.now(); try { f(); } catch { /* refused: pasted as text */ } return performance.now() - t; };
/* before the fix these took 25-55 s; the limit leaves room for a busy machine */
const LIMIT = 5000;
const draw = (src: string) => mermaidClip(parseMermaid(src), 0, 0);

describe('Mermaid never freezes the page', { timeout: 60000 }, () => {
  it('a long reversed chain is laid out quickly, or refused', () => {
    const lines = ['graph TD'];
    for (let i = 1500; i > 0; i--) lines.push(`n${i} --> n${i - 1}`);
    expect(timed(() => draw(lines.join('\n')))).toBeLessThan(LIMIT);
    expect(() => draw(lines.join('\n'))).toThrow(/too big/);
    const ok = ['graph TD'];
    for (let i = 450; i > 0; i--) ok.push(`n${i} --> n${i - 1}`);
    let depth = 0;
    expect(timed(() => { depth = new Set(draw(ok.join('\n')).page.boxes.map(b => Math.round(b.y))).size; })).toBeLessThan(LIMIT);
    expect(depth).toBe(451);
  });
  it('a 19,990-line chain does not overflow the stack', () => {
    const lines = ['graph LR'];
    for (let i = 0; i < 19990; i++) lines.push(`a${i} --> a${i + 1}`);
    expect(timed(() => draw(lines.join('\n')))).toBeLessThan(LIMIT);
  });
  it('crafted lines finish quickly', () => {
    for (const line of ['-- a '.repeat(20000), '-. '.repeat(30000), '== '.repeat(30000), `A -. ${' '.repeat(1990)}`, `A --${' '.repeat(1990)}`, ('-. ' + ' '.repeat(40)).repeat(45), ('-- a' + ' '.repeat(40)).repeat(45), `${'A & '.repeat(400)}B --> ${'C & '.repeat(400)}D`]) {
      expect(timed(() => draw(`graph TD\n${line}`))).toBeLessThan(LIMIT);
    }
  });
  it('labels on links still read the same', () => {
    const g = parseMermaid('graph TD\nA -- yes --> B\nB -. maybe .-> C\nC == sure ==> D');
    expect(g.edges.map(e => e.label)).toEqual(['yes', 'maybe', 'sure']);
    /* the one-pass reader finds exactly what the old patterns found */
    const old = (s: string) => s.replace(/--\s+([^-|>][^|>]*?)\s+-->/g, '-->|$1|').replace(/-\.\s+(.+?)\s+\.->/g, '-.->|$1|').replace(/==\s+(.+?)\s+==>/g, '==>|$1|');
    const now = (s: string) => inlineLabels(inlineLabels(inlineLabels(s, '--', '-->', '-->', '-|>', '|>'), '-.', '.->', '-.->', '', ''), '==', '==>', '==>', '', '');
    const parts = ['-', '.', '>', '|', '=', ' ', ' ', 'a', 'b', '--', '-->', '-.', '.->', '==', '==>'];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let k = 0; k < 20000; k++) {
      let s = '';
      for (let i = rnd(12); i >= 0; i--) s += parts[rnd(parts.length)];
      expect(now(s), JSON.stringify(s)).toBe(old(s));
    }
  });
});

describe('a drawing file cannot break the page', () => {
  const evil = { toString: 1 };
  it('objects where text belongs are dropped, and the page still draws', () => {
    const p = sanitizePage({
      boxes: [{ id: 'b', x: 0, y: 0, w: 80, h: 40, text: evil, shape: 'nope', icon: 'constructor', layer: 'x', go: 'x', props: { a: evil, b: 'ok', __proto__: 'x', rot: evil } },
        { id: 'c', x: 0, y: 0, w: 80, h: 40, text: 'c', icon: '__proto__', props: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, 'v'.repeat(900)])) }],
      texts: [{ id: 't', x: 0, y: 0, text: evil, mono: evil, live: evil }],
      notes: [{ id: 'n', x: 0, y: 0, text: evil }],
      tables: [{ id: 'tb', x: 0, y: 0, cols: [50], rows: [[evil], [5]], header: true }],
      covers: [{ id: 'cv', x: 0, y: 0, w: 5, h: 5, fill: evil }],
      ink: [{ id: 'k', kind: evil, col: '#000000', pts: [[0, 0, 1], [1, 1, 1]] }],
    });
    expect(p.boxes[0].text).toBe('');
    expect(p.boxes[0].shape).toBe('box');
    expect(p.boxes[0].props).toEqual({ b: 'ok' });
    expect(p.boxes[0].layer).toBeUndefined();
    expect(p.boxes[0].go).toBeUndefined();
    expect(Object.keys(p.boxes[1].props!).length).toBe(50);
    expect(p.boxes[1].props!.k0.length).toBe(500);
    expect(p.texts[0].text).toBe('');
    expect(p.texts[0].mono).toBeUndefined();
    expect(p.texts[0].live).toBeUndefined();
    expect(p.notes[0].text).toBe('');
    expect(p.tables[0].rows).toEqual([[''], ['5']]);
    expect(p.covers[0].fill).toBe('#FFFFFF');
    expect(p.ink[0].kind).toBe('pen');
    expect(() => toSvg(toPrims(p))).not.toThrow();
  });
  it('a box handed straight to the drawing code with odd fields still draws', () => {
    const p = { boxes: [{ id: 'b', x: 0, y: 0, w: 80, h: 40, text: 'x', shape: 'box', icon: 'constructor', props: { a: evil } }], texts: [], notes: [], links: [], ink: [], tables: [], pics: [], frames: [], covers: [] };
    expect(() => toSvg(toPrims(p as never))).not.toThrow();
  });
});

describe('a project file is read with care', async () => {
  const { moveTutorial, projectItems, wellFormed } = await import('../src/studio/tools');
  const pic = new Uint8Array([1, 2, 3]);
  it('one picture listed 100,000 times is brought in once', () => {
    const list = Array.from({ length: 100000 }, (_, i) => ({ file: 'a.png', label: `x${i}` }));
    const r = projectItems(list, { 'pictures/a.png': pic });
    expect(r.items.length).toBe(1);
    expect(r.missing).toBe(99999);
  });
  it('clicks and tutorial settings come along, checked', () => {
    const got = (cursor: unknown) => projectItems([{ file: 'a.png', label: 'a', cursor }], { 'pictures/a.png': pic }).items[0].cursor;
    expect(got([20, 30])).toEqual([20, 30]);
    for (const c of [null, [1], [1.5, 2], ['1', '2'], '1,2']) expect(got(c)).toBeUndefined();
    const t = JSON.parse(moveTutorial(JSON.stringify({ kind: 'tutorial', title: 'Guide', skip: ['a.png', 'gone.png'], tried: 5, zoom: false, extra: 1 }), f => (f === 'a.png' ? 'b.png' : '')));
    expect(t).toEqual({ kind: 'tutorial', v: 1, title: 'Guide', skip: ['b.png'], tried: [], zoom: false, hide: true });
    expect(moveTutorial('{"kind":"story"}', f => f) + moveTutorial('broken', f => f) + moveTutorial('null', f => f)).toBe('');
  });
  it('empty entries and broken labels are skipped or made safe', () => {
    const r = projectItems([null, 5, { file: 'a.png', label: 'ok\uD800' }, { file: 'b.png', label: 'ok\uD800' }, { file: 'c.png' }], { 'pictures/a.png': pic, 'pictures/b.png': pic, 'pictures/c.png': pic, 'scenes/ok\uD800.scene': pic });
    expect(r.items.map(i => i.label)).toEqual(['ok�', 'ok� (2)']);
    expect(r.missing).toBe(3);
    expect(r.items[0].scene).toBe(pic);
    for (const i of r.items) expect(() => encodeURIComponent(i.label)).not.toThrow();
    expect(wellFormed('a\uDC00b😀')).toBe('a�b😀');
  });
});

describe('a saved drawing', () => {
  it('keeps its links, both ends of them, when it is opened again', () => {
    const p = sanitizePage({ boxes: [{ id: 'DB:a', text: 'A', shape: 'box', x: 1, y: 1, w: 9, h: 9 }, { id: 'DB:b', text: 'B', shape: 'box', x: 90, y: 1, w: 9, h: 9 }],
      links: [{ id: 'DL:c', a: 'DB:a', b: 'DB:b', label: 'Gi0/1', lt: 'lag' }], texts: [{ id: 'DT:t', text: 'x', x: 1, y: 1, b: 'evil' }] });
    expect(p.links[0]).toMatchObject({ a: 'DB:a', b: 'DB:b', label: 'Gi0/1', lt: 'lag' });
    expect(p.texts[0].b).toBeUndefined();
  });
});
