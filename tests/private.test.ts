import { describe, it, expect } from 'vitest';
import { classify, findPrivate } from '../src/core/private';
import { wordsToText, type Word } from '../src/core/ocr';

const w = (s: string, x: number, line = 0): Word => ({ s, x, y: line * 20, w: s.length * 8, h: 14, c: 90, line });

/** A line of words, spaced as on a page. */
const line = (t: string) => { let x = 0; return t.split(' ').map(q => { const n = w(q, x); x += q.length * 8 + 8; return n; }); };

describe('private things', () => {
  it('knows single words', () => {
    expect(classify('192.168.1.10')).toBe('ip');
    expect(classify('10.0.0.1/24,')).toBe('ip');
    expect(classify('999.1.1.1')).toBe(null);
    expect(classify('2001:db8::1')).toBe('ip');
    expect(classify('12:30:45')).toBe(null);
    expect(classify('00:1a:2b:3c:4d:5e')).toBe('mac');
    expect(classify('adeeb@example.com')).toBe('email');
    expect(classify('4111111111111111')).toBe('card');
    expect(classify('eyJhbGciOiJIUzI1NiJ9abc123')).toBe('token');
    expect(classify('NS2241F0123')).toBe('serial');
    expect(classify('Interface')).toBe(null);
    expect(classify('https://x.io/a?token=abc')).toBe('url');
  });
  it('finds a secret after its label and a split phone number', () => {
    const ws = [w('password:', 0), w('hunter22', 90), w('call', 0, 1), w('+1', 40, 1), w('613', 60, 1), w('555', 90, 1), w('0199', 120, 1)];
    const f = findPrivate(ws);
    expect(f.map(x => x.kind)).toEqual(['secret', 'phone']);
    expect(f[0].text).toBe('hunter22');
  });
  it('finds secrets in commands, scripts and connection strings', () => {
    const texts = (s: string) => { let x = 0; return findPrivate(s.split(' ').map(t => { const n = w(t, x); x += t.length * 8 + 8; return n; })).map(f => f.text); };
    expect(texts('login --password hunter')).toEqual(['hunter']);
    expect(texts('-Token abc123')).toEqual(['abc123']);
    expect(texts('$env:DB_PASSWORD="Winter25"')).toHaveLength(1);
    expect(texts('Server=db1;User=sa;Password=hunter22;Encrypt=yes')).toHaveLength(1);
    expect(texts('{"user":"bob","token":"abc123"}')).toHaveLength(1);
    expect(texts('postgres://bob:hunter22@db1/app')).toHaveLength(1);
    expect(texts('https://example.com/help - see page')).toEqual([]);
    expect(texts('Server=db1;Encrypt=yes')).toEqual([]);
  });
  it('takes the whole column under a Password heading, and no other column', () => {
    const row = (cells: string[], line: number) => cells.map((c, i) => w(c, i * 160, line));
    const t = [...row(['User', 'Password', 'Role'], 0), ...row(['bob', 'hunter', 'admin'], 1), ...row(['eve', 'letmein', 'guest'], 2), ...row(['Total', '', ''], 9).slice(0, 1)];
    expect(findPrivate(t).map(f => f.text)).toEqual(['hunter', 'letmein']);
    /* in a sentence it heads nothing */
    expect(findPrivate([w('The', 0), w('password', 32), w('page', 104), w('Open', 0, 1), w('settings', 40, 1)])).toEqual([]);
  });
  it('finds secrets the way they are written', () => {
    const one = (s: string) => findPrivate([w(s, 0)]).map(x => x.kind);
    expect(one('password=Winter2025')).toEqual(['secret']);
    expect(one('psk=Summer2024!')).toEqual(['secret']);
    expect(one('key:abc123')).toEqual(['secret']);
    /* the names Windows gives screenshots and videos */
    for (const t of ['Screenshot 2026-12-23 140533', '2026-12-23-140533', 'video 2026-12-23-14-05']) expect(findPrivate(line(t)), t).toEqual([]);
    expect(findPrivate(line('2026-12-23 613 555 1234')).map(f => f.text)).toEqual(['613 555 1234']);
    expect(one('613-555-1234')).toEqual(['phone']);
    expect(one('+16135551234')).toEqual(['phone']);
    expect(one('<john@x.com>')).toEqual(['email']);
    expect(one("'10.0.0.1'")).toEqual(['ip']);
    expect(one('ip=10.0.0.1')).toEqual(['ip']);
    expect(classify('https://x.io/cb?access_token=abc')).toBe('url');
    expect(classify('https://s3.aws/x?X-Amz-Signature=ff')).toBe('url');
  });
  it('leaves ordinary words and file names alone', () => {
    const kinds = (ws: Word[]) => findPrivate(ws).map(x => x.kind);
    expect(kinds([w('the', 0), w('key', 30), w('point', 60)])).toEqual([]);
    expect(kinds([w('Pin', 0), w('on', 30), w('screen', 60)])).toEqual([]);
    expect(classify('screenshot-2026-12-01-final.png')).toBe(null);
    expect(classify('/home/user/projects/scene2')).toBe(null);
    expect(kinds([w('PSK', 0), w('hunter22', 40)])).toEqual(['secret']);
  });
  it('hides every word of a value after a label', () => {
    const texts = (ws: Word[]) => findPrivate(ws).map(x => x.text);
    expect(texts([w('password:', 0), w('correct', 90), w('horse', 160), w('battery', 220), w('staple', 290)])).toEqual(['correct horse battery staple']);
    expect(texts([w('Password', 0), w('is', 80), w('hunter22', 100)])).toEqual(['hunter22']);
    expect(texts([w('PIN', 0), w('4821', 40)])).toEqual(['4821']);
    expect(texts([w('pin', 0), w('=', 30), w('4821', 45)])).toEqual(['4821']);
    expect(texts([w('API', 0), w('key', 35), w('abc123def', 70)])).toEqual(['abc123def']);
    expect(texts([w('password=correct', 0), w('horse', 140)])).toEqual(['password=correct horse']);
    /* the next line and a far column are not part of the value */
    expect(texts([w('token:', 0), w('abc', 60), w('Status', 400), w('next', 0, 1)])).toEqual(['abc']);
  });
  it('leaves sentences about passwords and keys alone', () => {
    const kinds = (ws: Word[]) => findPrivate(ws).map(x => x.kind);
    expect(kinds([w('Password', 0), w('is', 80), w('required', 100)])).toEqual([]);
    expect(kinds([w('The', 0), w('key', 30), w('is', 60), w('to', 80), w('save', 100)])).toEqual([]);
    expect(kinds([w('Change', 0), w('password', 60), w('to', 140), w('continue', 160)])).toEqual([]);
    expect(kinds([w('Pin', 0), w('to', 30), w('taskbar', 60)])).toEqual([]);
  });
  it('finds labels inside longer names', () => {
    /* a line of words as OCR gives them: x from the left, 8 points a letter */
    const line = (s: string, ln = 0) => { let x = 0; return s.split(' ').map(t => { const r = w(t, x, ln); x += t.length * 8 + 8; return r; }); };
    const texts = (s: string) => findPrivate(line(s)).map(x => x.text);
    expect(texts('DB_PASSWORD=hunter22')).toEqual(['DB_PASSWORD=hunter22']);
    expect(texts('MYSQL_ROOT_PASSWORD=hunter22')).toEqual(['MYSQL_ROOT_PASSWORD=hunter22']);
    expect(texts('POSTGRES_PASSWORD: hunter22')).toEqual(['hunter22']);
    expect(texts('user_password: hunter22')).toEqual(['hunter22']);
    expect(texts('newPassword: hunter22')).toEqual(['hunter22']);
    expect(texts('admin_pass=hunter22')).toEqual(['admin_pass=hunter22']);
    expect(texts('Password1: hunter22')).toEqual(['hunter22']);
    expect(texts('X-Api-Key: abcd1234')).toEqual(['abcd1234']);
    expect(texts('PIN code: 4821')).toEqual(['4821']);
    expect(texts('PIN-Code: 4821')).toEqual(['4821']);
    expect(texts('CVV: 123')).toEqual(['123']);
    expect(texts('Exp 12/26 CVV 123')).toEqual(['123']);
    expect(texts('Verification code: 482193')).toEqual(['482193']);
    expect(texts('session=abcdef0123456789')).toEqual(['session=abcdef0123456789']);
    expect(texts('Authorization: Basic dXNlcjpwYXNz')).toEqual(['Basic dXNlcjpwYXNz']);
    expect(texts('Authorization: Bearer abcdef1234567890xyz')).toEqual(['Bearer abcdef1234567890xyz']);
    expect(texts('Password secret123')).toEqual(['secret123']);
    expect(texts('Password — hunter22')).toEqual(['hunter22']);
    /* names that only look like labels stay clear */
    expect(texts('primaryKey: id')).toEqual([]);
    expect(texts('Code: 404')).toEqual([]);
    expect(texts('session=abcdef')).toEqual([]);
  });
  it('needs a digit or sign after a label with no ":" or "="', () => {
    const line = (s: string) => { let x = 0; return s.split(' ').map(t => { const r = w(t, x); x += t.length * 8 + 8; return r; }); };
    expect(findPrivate(line('Secret Santa party'))).toEqual([]);
    expect(findPrivate(line('Token ring network'))).toEqual([]);
    expect(findPrivate(line('Password hunter22')).map(x => x.text)).toEqual(['hunter22']);
  });
  it('pairs a label alone on its line with the value under it', () => {
    expect(findPrivate([w('Password', 0, 0), w('hunter22', 0, 1)]).map(x => x.text)).toEqual(['hunter22']);
    expect(findPrivate([w('API', 0, 0), w('token:', 32, 0), w('correct', 0, 1), w('horse', 64, 1)]).map(x => x.text)).toEqual(['correct horse']);
    /* not a hint under a heading, not a value far below or off to the side */
    expect(findPrivate([w('Password', 0, 0), w('Must', 0, 1), w('be', 40, 1), w('long', 60, 1)])).toEqual([]);
    expect(findPrivate([w('Password', 0, 0), w('hunter22', 0, 4)])).toEqual([]);
    expect(findPrivate([w('Password', 0, 0), w('hunter22', 300, 1)])).toEqual([]);
  });
  it('pairs a label with the value under it past a menu beside the form, however badly the value was read', () => {
    const at = (s: string, x: number, y: number, l: number, c = 90): Word => ({ s, x, y, w: s.length * 7, h: 11, c, line: l });
    const f = findPrivate([at('Card', 258, 225, 8), at('number', 294, 225, 8), at('Settings', 23, 244, 9), at('411M', 270, 257, 10, 7), at('1mm', 326, 257, 10, 7)]);
    expect(f.map(x => x.text)).toEqual(['411M 1mm']);
  });
  it('hides all of a card number before a comma, and labelled personal details', () => {
    const got = (t: string) => findPrivate(line(t)).map(f => f.text);
    expect(got('Refund to card 4539 1488 0343 6467, jane@bank.example')).toEqual(['4539 1488 0343 6467', 'jane@bank.example']);
    expect(got('Customer SSN 219-45-6783')).toEqual(['219-45-6783']);
    expect(got('Date of birth: 1984-02-11')).toEqual(['1984-02-11']);
    expect(got('Sort code: 20-00-00')).toEqual(['20-00-00']);
    expect(got('Expiry date: 11/28')).toEqual(['11/28']);
    expect(got('Customer name: Margaret Holloway')).toEqual(['Margaret Holloway']);
    expect(got('Billing address: 12 Mill Lane')).toEqual(['12 Mill Lane']);
    expect(findPrivate([w('Full', 0), w('name', 40), w('Margaret', 0, 1), w('Holloway', 72, 1)]).map(f => f.text)).toEqual(['Margaret Holloway']);
    /* sentences, file names and plain dates stay */
    for (const t of ['File name: report.txt', 'The customer name is shown here', 'Release date: 2026-12-24', 'Type your name to go on', 'Order 219-45']) expect(got(t), t).toEqual([]);
  });
  it('finds an IBAN, in groups or as one word', () => {
    const line = (s: string) => { let x = 0; return s.split(' ').map(t => { const r = w(t, x); x += t.length * 8 + 8; return r; }); };
    const f = findPrivate(line('IBAN DE89 3704 0044 0532 0130 00'));
    expect(f.map(x => [x.kind, x.text])).toEqual([['iban', 'DE89 3704 0044 0532 0130 00']]);
    expect(classify('DE89370400440532013000')).toBe('iban');
    expect(classify('GB82WEST12345698765432')).toBe('iban');
    /* the check digits must agree */
    expect(findPrivate(line('DE88 3704 0044 0532 0130 00')).map(x => x.kind)).not.toContain('iban');
  });
  it('hides a server and its address, also misread, and leaves error codes alone', () => {
    const line = (t: string, l = 0) => { let x = 0; return t.split(' ').map(q => { const r = w(q, x, l); x += q.length * 8 + 8; return r; }); };
    const got = (t: string) => findPrivate(line(t)).map(f => f.text);
    expect(got('The server db-prod-02 (10.4.17.22) did not answer.')).toEqual(['db-prod-02', '(10.4.17.22)']);
    expect(got('The server db-prod-02 (10.47.22) did not answer.')).toEqual(['db-prod-02', '(10.47.22)']);
    expect(got('ping 10.417.22')).toEqual(['10.417.22']);
    expect(got('Error code: ORD-5031')).toEqual([]);
    expect(got('Update 3.0.12 of 2026.12.23 is ready, see covid-19 and utf-8')).toEqual([]);
    expect(got('SN: ABC-12345')).toEqual(['ABC-12345']);
    expect(findPrivate([...line('Card number'), ...line('4111 1111 1111 1111', 1)]).length).toBe(1);
    /* thin digits the reader could not make out */
    expect(findPrivate([...line('Card number'), ...line('AMM Im', 1).map(x => ({ ...x, c: 5 }))]).length).toBe(1);
    expect(got('Order number is missing')).toEqual([]);
  });
  it('keeps columns when turning words back into text', () => {
    const t = wordsToText([w('Port', 0), w('Up', 200), w('1/1/1', 0, 1), w('Yes', 200, 1)]);
    expect(t.split('\n')[0]).toMatch(/^Port {3,}Up$/);
  });
});
