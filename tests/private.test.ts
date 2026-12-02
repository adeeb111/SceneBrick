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
  it('keeps columns when turning words back into text', () => {
    const t = wordsToText([w('Port', 0), w('Up', 200), w('1/1/1', 0, 1), w('Yes', 200, 1)]);
    expect(t.split('\n')[0]).toMatch(/^Port {3,}Up$/);
  });
});
