import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createMindBot, replyText } from 'mindbot';
import { around, docOf, own, pathOf, type Here } from '../src/ask/pictures';
import { HOWTO } from '../src/ask/howto';
import { hideKeys, keysIn } from '../src/core/incident';
import type { Ref } from '../src/core/find';

const DAY = 86400000, NOW = new Date(2026, 11, 21, 15).getTime();
const pic = (collection: string, n: number, text: string | null, app = 'console', ago = 1): Ref => ({ collection, item: { file: `ss${n}.png`, label: `ss${n}`, num: n, renamed: false, created: NOW - ago * DAY, sha256: '', w: 9, h: 9, caption: '', cursor: null, text, shot: { taken: NOW - ago * DAY, app, version: '1', scale: 1, how: 'region' } } });
const LAB = [pic('Lab', 1, 'Port 1/1/2 Up', 'console', 9), pic('Lab', 2, 'Port 1/1/2 Down', 'console', 3), pic('Lab', 3, 'Backup failed: error 5005\nhost store04', 'backup', 5), pic('Lab', 4, 'Backup stopped, error 5005', 'backup', 0), pic('Trip', 1, 'Booking reference QX7RT2', 'browser', 1), pic('Trip', 2, null, 'browser', 2)];
const here: Here = { active: 'Trip', now: NOW, compare: async (a, b) => ({ lines: [`${pathOf(a)} > ${pathOf(b)}`], unsure: 0, places: 0 }) };
const ask = async (t: string, all = LAB) => { const r = await own(all, t, here); return r ? replyText(r) : null; };

describe('Ask: what SceneBrick answers itself', () => {
  it('lists pictures by word, program and day', async () => {
    expect(await ask('show me screenshots with error 5005')).toMatch(/^2 pictures with “error 5005”/);
    expect(await ask('which pictures mention store04?')).toMatch(/^1 picture with “store04”/);
    expect(await ask('find backup screenshots from the last 2 days')).toMatch(/^1 picture/);
    expect(await ask('list pictures from the browser')).toMatch(/^2 pictures from browser/);
    expect(await ask('show me pictures in Lab')).toMatch(/^4 pictures in Lab/);
    expect(await ask('show me screenshots from yesterday')).toMatch(/^1 picture/);
  });
  it('says what it has not read instead of only saying no', async () => {
    expect(await ask('which screenshot shows a zebra?')).toBe('No picture with “zebra”. 1 picture not read yet (Collect, Read all).');
  });
  it('counts, finds the last one and errors that came back', async () => {
    expect(await ask('how many screenshots do I have?')).toBe('6 pictures in 2 collections.');
    expect(await ask('how many pictures from backup?')).toMatch(/^2 pictures from backup/);
    expect(await ask('what did I capture last?')).toMatch(/^ss4,/);
    expect(await ask('which errors came back?')).toMatch(/error 5005: 2 times in backup/i);
  });
  it('counts what a question means, and knows months, years and weeks', async () => {
    expect(await ask('how many screenshots contain error 5005?')).toMatch(/^2 pictures with “error 5005”/);
    expect(await ask('how many pictures have store04')).toMatch(/^1 picture with “store04”/);
    const n = async (q: string) => Number((await ask(`how many pictures ${q}`))!.split(' ')[0]);
    expect([await n('did I take this year'), await n('in December'), await n('in the last two weeks'), await n('from the last 1 week')]).toEqual([6, 6, 6, 5]);
    expect([await n('in November'), await n('last year'), await n('in 2025'), await n('in December 2025'), await n('about backup in 2026')]).toEqual([0, 0, 0, 0, 2]);
  });
  it('compares two named pictures of one collection, the older first', async () => {
    expect(await ask('what changed between ss2 and ss1?')).toMatch(/^Trip\/ss2.png > Trip\/ss1.png/);
    expect(await ask('compare ss3 and ss4')).toMatch(/^Lab\/ss3.png > Lab\/ss4.png/);
    expect(await ask('compare ss3 and ss99')).toMatch(/no two pictures/);
  });
  it('keeps to the collection a question names, and knows a renamed picture by its number', async () => {
    expect(await ask('compare ss1 and ss2 in Lab')).toMatch(/^Lab\/ss1.png > Lab\/ss2.png/);
    expect(await ask('compare ss1 and ss99 in Lab')).toMatch(/no two pictures/);
    const all = LAB.map(r => (r.collection === 'Trip' && r.item.num === 1 ? { ...r, item: { ...r.item, file: 'Ticket.png', label: 'Ticket', renamed: true } } : r));
    expect(await ask('what changed between ss2 and ss1?', all)).toMatch(/Trip\/Ticket.png/);
  });
  it('takes weeks and months from the calendar', async () => {
    /* NOW is Monday 21 December 2026, 15:00 */
    const at = (m: number, d: number, n: number): Ref => { const p = pic('Cal', n, 'x'); const t = new Date(2026, m, d, 12).getTime(); return { ...p, item: { ...p.item, created: t, shot: { ...p.item.shot!, taken: t } } }; };
    const all = [at(10, 30, 1), at(11, 1, 2), at(11, 13, 3), at(11, 14, 4), at(11, 20, 5), at(11, 21, 6)];
    for (const [q, n] of [['this month', 5], ['last month', 1], ['this week', 1], ['last week', 2], ['yesterday', 1], ['today', 1], ['the last 2 days', 2], ['the past week', 2]] as const)
      expect(await ask(`how many screenshots from ${q}?`, all), q).toMatch(new RegExp(`^${n} picture`));
  });
  it('tells no password in its own lists', async () => {
    const all = [pic('Lab', 1, 'Login failed for admin with password Tiger77x now', 'web', 2), pic('Lab', 2, 'Login failed for admin with password Tiger77x now', 'web', 1)];
    const r = await ask('which errors came back?', all);
    expect(r).toContain('[hidden]');
    expect(r).not.toContain('Tiger77x');
  });
  it('takes no question about something else for a list', async () => {
    for (const t of ['show me how to take a screenshot', 'can you show me how to pin a screenshot', 'get the text from a screenshot', 'list the IP addresses in my screenshots',
      'what does the error message on ss3 say again?', 'how do I see whether an error happened before?']) expect(await ask(t), t).toBeNull();
  });
  it('counts and lists the newest as they are asked for', async () => {
    expect(await ask('how many screenshots are in Lab?')).toMatch(/^4 pictures in Lab/);
    expect(await ask('how many screenshots do I have in total?')).toBe('6 pictures in 2 collections.');
    expect(await ask('how many pictures are from today')).toMatch(/^1 picture/);
    expect(await ask('show me the last 3 screenshots')).toMatch(/^The newest 3 pictures/);
    expect(await ask('show me the last screenshot')).toMatch(/^ss4,/);
  });
  it('leaves everything else to MindBot', async () => {
    for (const t of ['what is the booking reference?', 'which host did the backup fail on?', 'how do I compare two screenshots?', 'how do I export pictures from a collection?', 'hi', 'what changed?']) expect(await ask(t), t).toBeNull();
  });
});

describe('Ask: MindBot over the pictures', () => {
  const big = [...LAB, ...Array.from({ length: 3000 }, (_, k) => pic('Big', k + 10, Array.from({ length: 40 }, (_, j) => `1/1/${j} Up Up 1514 netw null ${k}-${j}`).join('\n')))];
  const bot = createMindBot({ space: 'test', autoStudy: false, host: { name: 'SceneBrick', languages: ['en'], procedures: () => HOWTO, actsOnFiles: false } });
  const say = async (q: string) => replyText(await bot.respond(q, { docs: async () => [], attached: [], model: false, index: { around: async (t, o) => ({ docs: around(big, t, o?.files).map(docOf), corpus: null }), all: async () => big.map(docOf), size: () => big.length } }));
  it('gets the few likely pictures of thousands, quickly', () => {
    const t = performance.now(), got = around(big, 'what is the booking reference?');
    expect(pathOf(got[0])).toBe('Trip/ss1.png');
    expect(performance.now() - t).toBeLessThan(500);
    expect(around(big, 'is port 1/1/2 up?').length).toBeLessThanOrEqual(40);
  });
  it('answers from them, hides passwords, and tells how', async () => {
    expect(await say('what is the booking reference?')).toContain('QX7RT2');
    expect(await say('which host did the backup fail on?')).toContain('store04');
    for (const [q, w] of [['how do I take a screenshot?', 'Print Screen'], ['how do I compare two screenshots?', 'Compare'], ['how do I keep screenshots as evidence?', 'Evidence'], ['how do I pin a screenshot?', 'Pin']]) expect(await say(q), q).toContain(w);
    big.push(pic('Lab', 9, 'user admin password=hunter22'));
    expect(await say('what is the admin password?')).not.toContain('hunter22');
  }, 60000);
});

describe('what is a password', () => {
  it('is hidden wherever it stands; addresses and names stay', () => {
    expect(hideKeys('password: hunter22')).toBe('password: [hidden]');
    expect(hideKeys('host store04 at 10.0.0.1, admin@example.org')).toBe('host store04 at 10.0.0.1, admin@example.org');
    expect(hideKeys('then hunter22 was used', keysIn('password: hunter22'))).toBe('then [hidden] was used');
  });
});

describe('offline', () => {
  const files = (d: string): string[] => readdirSync(d).flatMap(n => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : /\.ts$/.test(n) ? [join(d, n)] : []));
  it('takes only the parts of MindBot that never leave the PC', () => {
    const used = new Set(files('src').flatMap(f => [...readFileSync(f, 'utf8').matchAll(/['"](mindbot(?:\/[\w-]+)?)['"]/g)].map(m => m[1])));
    expect([...used].sort()).toEqual(['mindbot', 'mindbot/terms', 'mindbot/ui']);
  });
});
