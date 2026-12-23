import { describe, expect, it } from 'vitest';
import type { Word } from '../src/core/ocr';
import { textAt } from '../src/agent/wait';

const words = (t: string) => t.split(' ').map((s, n) => ({ s, x: n * 100, y: 10, w: 90, h: 20 }) as unknown as Word);

describe('A text an AI app waits for', () => {
  it('is found as whole words, whatever its case and punctuation', () => {
    expect(textAt(words('Backup: job finished.'), 'Job finished')).toEqual([[100, 10, 190, 20]]);
    expect(textAt(words('Disconnected'), 'connected')).toEqual([]);
    expect(textAt(words('Unfinished job'), 'finished job')).toEqual([]);
    expect(textAt(words('1100% 100%'), '100%')).toEqual([[100, 10, 90, 20]]);
    expect(textAt(words('Done and Done'), 'done')).toHaveLength(2);
    expect(textAt([], 'done')).toEqual([]);
  });
  it('has to be a text', () => { for (const t of ['', '!', 'a']) expect(() => textAt(words('a b'), t)).toThrow(); });
});
