import { describe, it, expect } from 'vitest';
import { mdText, noteLines } from '../src/core/export';

describe('Markdown text', () => {
  it('shows user text as typed', () => {
    expect(mdText('# x')).toBe('\\# x');
    expect(mdText('<script>alert(1)</script>')).toBe('&lt;script&gt;alert\\(1\\)&lt;/script&gt;');
    expect(mdText('ss1]')).toBe('ss1\\]');
    expect(mdText('- item')).toBe('\\- item');
    expect(mdText('1. first')).toBe('1\\. first');
    expect(mdText('a*b*_c_')).toBe('a\\*b\\*\\_c\\_');
    expect(mdText('bell\u0007here')).toBe('bellhere');
    expect(mdText('Wi-Fi café')).toBe('Wi-Fi café');
  });
  it('keeps a note on its own lines', () => {
    expect(noteLines('Title\nfirst line\n\n  second line ')).toEqual(['first line', 'second line']);
    expect(noteLines('Title only')).toEqual([]);
  });
});
