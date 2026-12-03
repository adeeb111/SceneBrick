import { describe, it, expect } from 'vitest';
import { classify, findPrivate } from '../src/core/private';
import { wordsToText, type Word } from '../src/core/ocr';

const w = (s: string, x: number, line = 0): Word => ({ s, x, y: line * 20, w: s.length * 8, h: 14, c: 90, line });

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
  it('finds secrets the way they are written', () => {
    const one = (s: string) => findPrivate([w(s, 0)]).map(x => x.kind);
    expect(one('password=Winter2025')).toEqual(['secret']);
    expect(one('psk=Summer2024!')).toEqual(['secret']);
    expect(one('key:abc123')).toEqual(['secret']);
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
  it('keeps columns when turning words back into text', () => {
    const t = wordsToText([w('Port', 0), w('Up', 200), w('1/1/1', 0, 1), w('Yes', 200, 1)]);
    expect(t.split('\n')[0]).toMatch(/^Port {3,}Up$/);
  });
});
