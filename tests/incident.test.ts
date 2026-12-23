import { describe, it, expect } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { privateTyped, buildPackage, checkPackage, leaks, hidesOf, openKey, newIncident, pngBlocks, readIncidents, report, scrub, secrets, toHide, writeIncidents, HIDDEN, type Hide, type Incident, itemOf, settle } from '../src/core/incident';
import type { Word } from '../src/core/ocr';

const line = (s: string, n: number): Word[] => { let x = 10; return s.split(' ').map(p => { const w = { s: p, x, y: n * 30, w: p.length * 10, h: 16, c: 90, line: n }; x += p.length * 10 + 8; return w; }); };
/* the smallest PNGs that hold: one pixel, and the same with a text note inside */
const block = (k: string, d: number[]) => { const b = new Uint8Array(12 + d.length); new DataView(b.buffer).setUint32(0, d.length); b.set(strToU8(k), 4); b.set(d, 8); return [...b]; };
const png = (...more: number[][]) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...block('IHDR', new Array(13).fill(0)), ...more.flat(), ...block('IDAT', [1]), ...block('IEND', [])]);
const pic = { png: png(), w: 400, h: 200, hides: [] as Hide[] };

function made(): Incident {
  const i = { ...newIncident('Port down at Acme Bakery', 1), observed: 'Port 1/1/2 went down.\nLogin was password: hunter22 on 10.20.30.40', idea: 'A bad cable at acme bakery', terms: 'Acme Bakery' };
  i.shots = ['a.png', 'b.png'].map(file => ({ file, sha: '', num: 0, role: 'problem' as const, note: 'Seen on 10.20.30.40', masks: [], shown: [] }));
  const f = { key: '', kind: 'value' as const, label: '1/1/2', column: 'Oper', before: 'Up', after: 'Down', a: { x: 300, y: 60, w: 20, h: 16 }, b: { x: 300, y: 60, w: 40, h: 16 }, sure: true };
  i.comparisons = [{ a: 'a.png', b: 'b.png', sa: '', sb: '', made: 1, share: 0.01, ignored: 0, doubt: '', masks: [], by: null, finds: [{ ...f, id: '1', state: 'yes' }, { ...f, id: '2', label: 'guess', state: 'ask' }, { ...f, id: '3', label: 'wrong', state: 'no' }] }];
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
    const h = toHide(words, [[], []], ['acme bakery']);
    expect(h[0].map(x => x.text)).toEqual(['10.20.30.40', 'Acme Bakery']);
    expect(h[1].length).toBeGreaterThan(0);
  });
  /* the review as the page does it: what is found, less what was uncovered, plus what was drawn */
  const review = (pics: string[][], own: string[] = [], shots: { shown?: string[]; masks?: string[] }[] = []) => {
    const words = pics.map(p => p.flatMap((s, n) => line(s, n)));
    const found = toHide(words, pics.map(() => []), own);
    const box = (i: number, s: string) => { const w = words[i].find(x => x.s === s)!; return { x: w.x, y: w.y, w: w.w, h: w.h }; };
    const state = pics.map((_, i) => ({ shown: (shots[i]?.shown ?? []).map(x => x.toLowerCase()), masks: (shots[i]?.masks ?? []).map(m => box(i, m)) }));
    const left = words.map((ws, i) => ws.filter(w => !hidesOf(found[i], state[i]).some(h => w.x < h.x + h.w && h.x < w.x + w.w && w.y < h.y + h.h && h.y < w.y + w.h)).map(w => w.s).join(' '));
    return { left, ...secrets(words, found, state, own) };
  };
  it('hides the password itself, however it was written beside its label', () => {
    for (const first of ['user password=hunter22 login', '"password": "hunter22",', 'Password is hunter22.', 'password: hunter22']) {
      const v = review([[first], ['then hunter22 was accepted']]);
      expect(v.left.join(' ')).not.toContain('hunter22');
      expect(scrub('used hunter22 today', v.secret, v.open)).toBe(`used ${HIDDEN} today`);
    }
  });
  it('text uncovered on purpose may be told, but not once it is covered by hand', () => {
    const a = review([['server 10.20.30.40 up']], [], [{ shown: ['10.20.30.40'] }]);
    expect(scrub('at 10.20.30.40', a.secret, a.open)).toBe('at 10.20.30.40');
    const b = review([['server 10.20.30.40 up']], [], [{ shown: ['10.20.30.40'], masks: ['10.20.30.40'] }]);
    expect(scrub('at 10.20.30.40', b.secret, b.open)).toBe(`at ${HIDDEN}`);
  });
  it('finds a name over a line end and written in other ways', () => {
    const v = review([['Welcome to Acme', 'Bakery today', 'www.AcmeBakery.com', 'ACME_BAKERY acme-bakery']], ['Acme Bakery']);
    expect(v.left[0].toLowerCase()).not.toMatch(/acme|bakery/);
    expect(scrub('Joe’s cafe\u0301 at acme:bakery', ["joe's café", 'Acme Bakery'])).toBe(`${HIDDEN} at ${HIDDEN}`);
  });
  it('keeps an own word covered when the email around it is uncovered', () => {
    expect(review([['mail jo@acmebakery.com now']], ['acmebakery'], [{ shown: ['jo@acmebakery.com'] }]).left[0]).not.toContain('acme');
  });
  it('keeps a short name covered by hand out of the notes, but not a common word or a part of another', () => {
    const v = review([['Bob is away']], [], [{ masks: ['Bob', 'is'] }]);
    expect(scrub('Bob called, it is bobbin', v.secret, v.open)).toBe(`${HIDDEN} called, it is bobbin`);
  });
  it('does not build a number out of separate ones', () => {
    expect(scrub('ports 10 20 30 40', ['10.20.30.40'])).toBe('ports 10 20 30 40');
  });
  it('takes secrets and private details out of notes', () => {
    expect(scrub('Ask Acme  Bakery', ['acme bakery'])).toBe(`Ask ${HIDDEN}`);
    expect(scrub('mail me at jo@example.com', [])).toBe(`mail me at ${HIDDEN}`);
    expect(scrub('at 10.0.0.1 now', [], ['10001'])).toBe('at 10.0.0.1 now');
  });
  it('hides values in what the person typed, never their instructions', () => {
    for (const s of ['Check every digit of the card number twice, because the program does not check it for you. Then click Save.', 'Password: ask your manager for it.', 'Card number is 16 digits long, on the front.', 'Open File > New'])
      expect(privateTyped(s)).toEqual([]);
    expect(privateTyped('Password: hunter22')).toEqual(['hunter22']);
    expect(privateTyped('Sign in, the password is Tr0ub4dor and wait for the menu')).toEqual(['Tr0ub4dor']);
    expect(privateTyped('Password: correct horse battery')).toEqual(['correct horse battery']);
    expect(privateTyped('Server 10.20.30.40, mail jo@example.com')).toHaveLength(2);
    expect(privateTyped('Card 4111 1111 1111 1111 is only a test')).toEqual(['4111 1111 1111 1111']);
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
    expect(leaks(['a [hidden] b'], ['hidden'])).toBe(false);
  });
  it('makes nothing when a secret is still in the text or a picture carries a note', async () => {
    const r = report(made(), () => 5, [pic, pic], []);
    await expect(buildPackage({ ...r, title: 'At "Acme & Sons"' }, ['acme & sons'])).rejects.toThrow('Nothing was saved');
    const noted = png(block('tEXt', [65, 0, 66]));
    expect(pngBlocks(noted)).toContain('tEXt');
    await expect(buildPackage({ ...r, pictures: r.pictures.map(p => ({ ...p, png: noted })) }, [])).rejects.toThrow('carries notes');
  });
  it('a common word to hide does not stop the package', async () => {
    const inc = { ...made(), title: 'Open case', observed: 'Picture title' }, sec = ['open', 'picture', 'title', '2026', 'width'];
    await expect(buildPackage(report(inc, () => 5, [pic, pic], sec), sec)).resolves.toBeTruthy();
  });
  it('sees a file listed twice, one with an odd name and one in a folder entry', async () => {
    const { zip } = await buildPackage(report(made(), () => 5, [pic, pic], []), []);
    const real = unzipSync(zip), forged = zipSync({ 'xeport.html': strToU8('forged'), '__xroto__': strToU8('x'), 'evil/': strToU8('x'), ...real });
    /* the same length, so the name can be changed in place */
    const bytes = Buffer.from(forged);
    for (const [a, b] of [['xeport.html', 'report.html'], ['__xroto__', '__proto__']]) for (let p = bytes.indexOf(a); p >= 0; p = bytes.indexOf(a)) bytes.write(b, p);
    const c = await checkPackage(new Uint8Array(bytes));
    expect(c.ok).toBe(false);
    expect(c.files.filter(f => f.state === 'extra').map(f => f.name).sort()).toEqual(['__proto__', 'evil/', 'report.html']);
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

describe('which picture an incident means', () => {
  const it_ = (file: string, num: number, sha256: string) => ({ file, num, sha256 });
  const shot = (file: string, num: number, sha: string) => ({ file, num, sha, role: 'other' as const, note: '', masks: [], shown: [] });
  const cmp = (a: string, b: string, sa: string, sb: string) => ({ a, b, sa, sb, made: 1, share: 1, ignored: 0, doubt: '', finds: [], masks: [], by: null });
  it('is known by its number, never by a name another picture took', () => {
    const inc = { shots: [shot('Before.png', 1, 'A')], comparisons: [] };
    expect(settle(inc, [it_('NewName.png', 1, 'A'), it_('Before.png', 2, 'B')])).toBe(true);
    expect(inc.shots[0].file).toBe('NewName.png');
  });
  it('is missing when only the name is left, and comes back when the picture does', () => {
    const inc = { shots: [shot('Before.png', 1, 'A')], comparisons: [] };
    settle(inc, [it_('Before.png', 2, 'B')]);
    expect(inc.shots[0].file).toBe('?Before.png');
    settle(inc, [it_('Before.png', 2, 'B'), it_('Before (restored).png', 1, 'A')]);
    expect(inc.shots[0].file).toBe('Before (restored).png');
  });
  it('keeps comparisons right when two pictures swapped names', () => {
    const inc = { shots: [shot('a.png', 1, 'A'), shot('b.png', 2, 'B')], comparisons: [cmp('a.png', 'b.png', 'A', 'B')] };
    settle(inc, [it_('b.png', 1, 'A'), it_('a.png', 2, 'B')]);
    expect([inc.shots[0].file, inc.shots[1].file, inc.comparisons[0].a, inc.comparisons[0].b]).toEqual(['b.png', 'a.png', 'b.png', 'a.png']);
  });
  it('stays the same picture after an edit', () => {
    expect(itemOf([it_('ss1.png', 1, 'edited')], shot('ss1.png', 1, 'A'))?.num).toBe(1);
    expect(itemOf([it_('photo.png', 0, 'edited')], shot('photo.png', 0, 'A'))?.file).toBe('photo.png');
  });
});

describe('QR codes', () => {
  it('uncovers one and leaves the others covered', () => {
    const qr = [{ x: 0, y: 0, w: 50, h: 50, text: 'QR code: https://example.org' }, { x: 200, y: 0, w: 50, h: 50, text: 'QR code: WIFI:S:home;P:secret;;' }];
    const [found] = toHide([[]], [qr], []);
    const left = hidesOf(found, { shown: [openKey(found[0])], masks: [] });
    expect(left.map(h => h.x)).toEqual([200]);
    expect(openKey(found[1])).not.toContain('secret');
    /* one left open in an older incident meant every code: covered again until it is looked over */
    expect(hidesOf(found, { shown: ['qr code'], masks: [] })).toHaveLength(2);
    /* the same code somewhere else in the picture is still the same one */
    expect(openKey(toHide([[]], [[{ ...qr[0], x: 90 }]], [])[0][0])).toBe(openKey(found[0]));
  });
});
