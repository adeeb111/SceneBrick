import { wordCleaner } from '../src/core/blackout';
import { captionTitle, noteLines } from '../src/core/names';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { headingOf, mdText, toMarkdownZip, toSheet, type Shot, type Template } from '../src/core/export';
import { fakeContext, at, type Call } from './fakecanvas';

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

describe('captions off', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('writes no part of a caption, the heading included', async () => {
    const { unzipSync, strFromU8 } = await import('fflate');
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 6, close: () => undefined }));
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return fakeContext().g; } async convertToBlob() { return new Blob([new Uint8Array([1])]); } });
    const shot: Shot = { label: 'ss1', caption: 'Internal use only\nand this', created: 0, sha256: '', w: 8, h: 6, cursor: null, bytes: new Uint8Array([1]) };
    const md = async (template: Template, captions: boolean, numbered: boolean) => strFromU8(unzipSync(await toMarkdownZip([shot], { title: 'T', template, captions, rings: false, numbered }))['README.md']);
    for (const t of ['howto', 'bug', 'case', 'lesson'] as Template[]) for (const n of [true, false]) {
      expect(await md(t, false, n)).not.toMatch(/Internal|and this/);
      expect(await md(t, true, n)).toMatch(/Internal use only[^]*and this/);
    }
  });
});

describe('contact sheet', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('fills the whole background when a long sheet is drawn smaller', async () => {
    const sheets: { width: number; height: number; calls: Call[] }[] = [];
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 600, close: () => undefined }));
    vi.stubGlobal('OffscreenCanvas', class {
      calls: Call[]; g: unknown;
      constructor(public width: number, public height: number) { const f = fakeContext(); this.g = f.g; this.calls = f.calls; sheets.push(this); }
      getContext() { return this.g; }
      async convertToBlob() { return new Blob([new Uint8Array([1])]); }
    });
    const shot: Shot = { label: 'ss1', caption: '', created: 0, sha256: '', w: 800, h: 600, cursor: null, bytes: new Uint8Array([1]) };
    await toSheet(Array.from({ length: 40 }, () => shot), 1, false);
    const sheet = sheets[sheets.length - 1];
    /* 40 rows are taller than a picture may be, so the sheet is scaled down */
    expect(sheet.height).toBeLessThan(16920);
    const bg = sheet.calls.find(c => c.op === 'fillRect')!;
    const [x2, y2] = at(bg.m, (bg.args[0] as number) + (bg.args[2] as number), (bg.args[1] as number) + (bg.args[3] as number));
    expect(x2).toBeGreaterThanOrEqual(sheet.width);
    expect(y2).toBeGreaterThanOrEqual(sheet.height);
  });
});

describe('a caption', () => {
  it('that is only a note is not made the heading', () => {
    expect([captionTitle('\nPress the button'), noteLines('\nPress the button')]).toEqual(['', ['Press the button']]);
    expect([captionTitle(' Open Settings \n\nThe gear'), noteLines(' Open Settings \n\nThe gear')]).toEqual(['Open Settings', ['The gear']]);
    const shot = { label: 'ss3', caption: '\nPress the button' } as never;
    expect(headingOf({ title: '', template: 'howto', captions: true, rings: false, numbered: true }, 1)(0, shot)).toBe('Step 1');
    expect(headingOf({ title: '', template: 'case', captions: true, rings: false, numbered: true }, 1)(0, shot)).toBe('1. ss3');
  });
});

describe('words beside blacked-out pictures', () => {
  it('lose what was covered in any of them', async () => {
    const clean = await wordCleaner(['bluehorse7'], { mcp_words: 'Acme Bakery' });
    expect(clean('Sign in with bluehorse7')).not.toContain('bluehorse7');
    expect(clean('Router 10.20.30.40')).not.toContain('10.20.30.40');
    expect(clean('Ticket for Acme Bakery')).not.toContain('Acme');
    expect(clean('Open Settings')).toBe('Open Settings');
  });
});
