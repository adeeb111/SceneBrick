import { describe, it, expect } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildPackage, checkPackage, leaks, newIncident, pngBlocks, readIncidents, report, scrub, secrets, toHide, writeIncidents, HIDDEN, type Hide, type Incident } from '../src/core/incident';
import type { Word } from '../src/core/ocr';

const line = (s: string, n: number): Word[] => { let x = 10; return s.split(' ').map(p => { const w = { s: p, x, y: n * 30, w: p.length * 10, h: 16, c: 90, line: n }; x += p.length * 10 + 8; return w; }); };
/* the smallest PNGs that hold: one pixel, and the same with a text note inside */
const block = (k: string, d: number[]) => { const b = new Uint8Array(12 + d.length); new DataView(b.buffer).setUint32(0, d.length); b.set(strToU8(k), 4); b.set(d, 8); return [...b]; };
const png = (...more: number[][]) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...block('IHDR', new Array(13).fill(0)), ...more.flat(), ...block('IDAT', [1]), ...block('IEND', [])]);
const pic = { png: png(), w: 400, h: 200, hides: [] as Hide[] };

function made(): Incident {
  const i = { ...newIncident('Port down at Acme Bakery', 1), observed: 'Port 1/1/2 went down.\nLogin was password: hunter22 on 10.20.30.40', idea: 'A bad cable at acme bakery', terms: 'Acme Bakery' };
  i.shots = ['a.png', 'b.png'].map(file => ({ file, sha: '', role: 'problem' as const, note: 'Seen on 10.20.30.40', masks: [], shown: [] }));
  const f = { kind: 'value' as const, label: '1/1/2', column: 'Oper', before: 'Up', after: 'Down', a: { x: 300, y: 60, w: 20, h: 16 }, b: { x: 300, y: 60, w: 40, h: 16 }, sure: true };
  i.comparisons = [{ a: 'a.png', b: 'b.png', sa: '', sb: '', made: 1, share: 0.01, ignored: 0, doubt: '', finds: [{ ...f, id: '1', state: 'yes' }, { ...f, id: '2', label: 'guess', state: 'ask' }, { ...f, id: '3', label: 'wrong', state: 'no' }] }];
  return i;
}

describe('incident', () => {
  it('comes back as it was kept, and a damaged file gives none', () => {
    expect(readIncidents(writeIncidents([made()]))[0]).toMatchObject({ title: 'Port down at Acme Bakery', shots: [{ file: 'a.png' }, { file: 'b.png' }] });
    expect(readIncidents('{"kind":"incidents","list":[{"id":"../x"},{"id":"ok","shots":7,"comparisons":[null]}]}')).toMatchObject([{ id: 'ok', shots: [], comparisons: [] }]);
    expect(readIncidents('nonsense')).toEqual([]);
    expect(readIncidents(null)).toEqual([]);
  });
  it('hides a private detail everywhere it shows, and the words asked for', () => {
    const words = [[...line('server 10.20.30.40 ok', 0), ...line('Welcome to Acme Bakery today', 1)], line('from host=10.20.30.40; closed', 0)];
    const h = toHide(words, [[], []], 'acme bakery');
    expect(h[0].map(x => x.text)).toEqual(['10.20.30.40', 'Acme Bakery']);
    expect(h[1].length).toBeGreaterThan(0);
  });
  it('treats text left visible on purpose as not secret, and text under a drawn area as secret', () => {
    const words = [line('server 10.20.30.40 Zanzibar up', 0)];
    const h = toHide(words, [[]], '');
    expect(secrets(words, h, [[]], '')).toContain('10.20.30.40');
    expect(secrets(words, [[]], [['10.20.30.40']], '')).not.toContain('10.20.30.40');
    const z = words[0].find(w => w.s === 'Zanzibar')!;
    expect(secrets(words, [[{ ...z, text: '', by: 'hand' }]], [[]], '')).toEqual(['zanzibar']);
  });
  it('takes secrets and private details out of notes', () => {
    expect(scrub('Ask Acme  Bakery', ['acme bakery'])).toBe(`Ask ${HIDDEN}`);
    expect(scrub('mail me at jo@example.com', [])).toBe(`mail me at ${HIDDEN}`);
    expect(scrub('at 10.0.0.1 now', [], ['10.0.0.1'])).toBe('at 10.0.0.1 now');
  });
  it('tells only confirmed changes, and not one under a hidden area', () => {
    const r = report(made(), () => 5, [pic, pic], []);
    expect(r.changes).toMatchObject([{ from: 1, to: 2, label: '1/1/2', before: 'Up', after: 'Down' }]);
    const h = report(made(), () => 5, [pic, { ...pic, hides: [{ x: 290, y: 50, w: 100, h: 40 }] }], []);
    expect(h.changes[0]).toMatchObject({ before: 'Up', after: HIDDEN });
  });
  it('makes a package with no secret in any file', async () => {
    const inc = made(), sec = ['acme bakery', 'hunter22', '10.20.30.40'];
    const { zip } = await buildPackage(report(inc, () => 5, [pic, pic], sec), sec);
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(['manifest.json', 'pictures/01.png', 'pictures/02.png', 'report.html']);
    const all = Object.values(files).map(b => strFromU8(b)).join('\n');
    for (const s of [...sec, 'a.png', 'b.png']) expect(all.toLowerCase()).not.toContain(s);
    expect(all).toContain('A guess, not something the pictures show');
    expect(leaks(all, sec)).toEqual([]);
  });
  it('makes nothing when a secret is still in the text or a picture carries a note', async () => {
    const r = report(made(), () => 5, [pic, pic], []);
    await expect(buildPackage({ ...r, title: 'At "Acme & Sons"' }, ['acme & sons'])).rejects.toThrow('Nothing was saved');
    const noted = png(block('tEXt', [65, 0, 66]));
    expect(pngBlocks(noted)).toContain('tEXt');
    await expect(buildPackage({ ...r, pictures: r.pictures.map(p => ({ ...p, png: noted })) }, [])).rejects.toThrow('carries notes');
  });
  it('finds a changed, a missing and an added file', async () => {
    const { zip, fingerprint } = await buildPackage(report(made(), () => 5, [pic, pic], []), []);
    const good = await checkPackage(zip);
    expect(good).toMatchObject({ ok: true, fingerprint });
    const f = unzipSync(zip);
    f['report.html'] = strToU8('other'); delete f['pictures/02.png']; f['new.txt'] = strToU8('x');
    const c = await checkPackage(zipSync(f));
    expect(c.ok).toBe(false);
    expect(Object.fromEntries(c.files.map(x => [x.name, x.state]))).toEqual({ 'report.html': 'changed', 'pictures/01.png': 'match', 'pictures/02.png': 'missing', 'new.txt': 'extra' });
    await expect(checkPackage(strToU8('no'))).rejects.toThrow('not a SceneBrick package');
  });
});
