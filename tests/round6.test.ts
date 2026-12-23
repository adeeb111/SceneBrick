/* What the sixth round of first-time testers found. */
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { copyOf, manifest, toPptx } from '../src/core/extras';
import { privateTyped } from '../src/core/incident';
import { edgePoint } from '../src/core/draw/geometry';
import type { DBox } from '../src/core/draw/model';
import { byNumber } from '../src/ask/pictures';
import type { Item } from '../src/api';

const item = (n: number, more: Partial<Item> = {}): Item => ({ file: `ss${n}.png`, label: `ss${n}`, num: n, renamed: false, created: 1, sha256: '', w: 10, h: 10, caption: '', cursor: null, ...more });

describe('round 6', () => {
  it('a hash stands beside its own file, names are cleaned, and what is not listed is said', async () => {
    const b = [new Uint8Array([1]), new Uint8Array([2])];
    const pics = [item(3, { label: 'Mail of a@b.example' }), item(5, { shot: { taken: 86400000, app: '', version: '', scale: 1, how: 'region' } })].map((i, k) => ({ ...i, bytes: b[k] }));
    const [out] = await manifest('Case a@b.example', true, pics, 5, [], t => t.replace('a@b.example', '[hidden]'));
    const j = JSON.parse(strFromU8(out));
    expect(j.pictures.map((p: { file: string }) => p.file)).toEqual(['ss3.png', 'ss5.png']);
    expect(j.pictures[0].sha256_now).toMatch(/^4bf5122f/);
    expect(j.pictures[1].sha256_now).toMatch(/^dbc1b4c9/);
    expect(j.pictures[0].taken).toBe(null);
    expect(j.pictures[1].taken).toMatch(/^19/);
    expect(j.not_listed).toMatch(/^3 pictures/);
    expect(strFromU8(out)).not.toContain('a@b.example');
  });
  it('an edited copy is followed back to its original through its saves', () => {
    const h = [{ at: 1, action: 'edited copy of', file: 'ss2.png', sha256: 'aa', before: 'oo' }, { at: 2, action: 'edited copy updated', file: 'ss6.png', sha256: 'bb', before: 'aa' }, { at: 3, action: 'edited copy updated', file: 'ss6.png', sha256: 'cc', before: 'bb' }];
    expect(copyOf({ sha256: 'cc', edited: true }, h)).toEqual({ file: 'ss2.png', made: 1, last: 3 });
    expect(copyOf({ sha256: 'cc' }, h)).toBe(null);
  });
  it('account and insurance numbers go out of typed text, the rest of the sentence stays', () => {
    expect(privateTyped('Account 00451277889 closed. SIN 046 454 286 on file.')).toEqual(['00451277889', '046 454 286']);
    expect(privateTyped('Account number 4512 was frozen by Anna. The refund of $310 was paid on 3 December.')).toEqual(['4512']);
    expect(privateTyped('Order 10250 of 2026-12-02 for $8,002.10, log 20261223143000')).toEqual([]);
  });
  it('the rest of a caption stands on the slide too', async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    if (typeof OffscreenCanvas === 'undefined') return;
    const z = unzipSync(await toPptx([{ ...item(1), caption: 'Open it\nPress Save first', bytes: png }], 'T', () => 'Open it', false));
    expect(strFromU8(z['ppt/slides/slide2.xml'])).toContain('Press Save first');
  });
  it('a line meets a decision on its slanted side', () => {
    const b = { shape: 'diamond', x: 0, y: 0, w: 100, h: 100 } as DBox, p = edgePoint(b, { x: 200, y: 200 });
    expect(p).toEqual({ x: 25, y: 25 });
  });
  it('a question about a number is answered with its line, or that no picture has it', () => {
    const all = [item(1, { text: '10250 Fabrikam 2026-12-02 $8,002.10 Failed\nrtr-ott-02 Gi0/2 10.0.2.0/30\nfw-01 Tel/2 VLAN 20' }), item(2, { text: '10250 Fabrikam 2026-12-02 $8,002.10 Shipped\nrtr-ott-01 GiO/1 10.0.1.0/30' })].map(i => ({ collection: 'A', item: i }));
    expect(byNumber(all, 'What is the status of order 10250')).toMatchObject({ kind: 'answer', text: 'The newest picture first:\n10250 Fabrikam 2026-12-02 $8,002.10 Shipped (ss2)\n10250 Fabrikam 2026-12-02 $8,002.10 Failed (ss1)' });
    expect(byNumber(all, 'What is the IP address of rtr-ott-02')).toMatchObject({ text: 'rtr-ott-02 Gi0/2 10.0.2.0/30' });
    expect(byNumber(all, 'What is the VLAN on Te1/2')).toMatchObject({ text: 'fw-01 Tel/2 VLAN 20' });
    expect(byNumber(all, 'How many times did error 10250 occur')).toMatchObject({ text: '10250 is on 2 pictures.' });
    expect(byNumber(all, 'What is the total of order 99999')).toMatchObject({ kind: 'say', text: 'No picture has 99999.' });
    expect(byNumber(all, 'What happened in 2026')).toBe(null);
    expect(byNumber(all, 'What is port 3389 used for')).toBe(null);
  });
});
