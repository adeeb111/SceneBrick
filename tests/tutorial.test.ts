import { describe, it, expect, vi } from 'vitest';
import type { Word } from '../src/core/ocr';
import { findPrivate } from '../src/core/private';

vi.mock('../src/api', () => ({ api: {}, toast: () => undefined, errText: String }));
vi.mock('../src/studio/studio', () => ({ settings: {} }));
vi.mock('../src/ui/icons', () => ({ icons: {} }));
vi.mock('../src/ui/dom', () => ({ esc: (s: string) => s }));
vi.mock('../src/core/marks', () => ({ drawCursorRing: () => undefined, weight: () => 1 }));

const { fileBase } = await import('../src/core/names');
const { sceneCaption, titleWords, nearlySame } = await import('../src/tutorial/tutorial');

const w = (s: string, x: number, line = 0): Word => ({ s, x, y: line * 20, w: s.length * 8, h: 14, c: 90, line });

describe('tutorial', () => {
  it('keeps titles in any language as file names', () => {
    expect(fileBase('Настройка сети')).toBe('Настройка сети');
    expect(fileBase('設定を開く')).toBe('設定を開く');
    expect(fileBase('a<b>:c"d/e\\f|g?h*i')).toBe('a_b_c_d_e_f_g_h_i');
    expect(fileBase('tab\there.')).toBe('tab_here');
    expect(fileBase('CON')).toBe('_CON');
    expect(fileBase('  ')).toBe('Tutorial');
  });
  it('puts the note in the scene caption', () => {
    expect(sceneCaption(0, 'Open Settings', '')).toBe('1. Open Settings');
    expect(sceneCaption(1, 'Save', 'Then wait\nfor the tick')).toBe('2. Save · Then wait for the tick');
    expect(sceneCaption(2, '', 'Only a note')).toBe('3. Only a note');
    expect(sceneCaption(2, '', '')).toBe('Step 3');
  });
  it('never takes a title from private words or their line', () => {
    const all = [w('password:', 0), w('correct', 90), w('horse', 160), w('battery', 220), w('staple', 290), w('Sign', 0, 1), w('in', 40, 1)];
    const ok = titleWords(all, findPrivate(all)).map(x => x.s);
    expect(ok).toEqual(['Sign', 'in']);
    const pin = [w('PIN', 0), w('4821', 40), w('OK', 0, 1)];
    expect(titleWords(pin, findPrivate(pin)).map(x => x.s)).toEqual(['OK']);
  });
  it('never offers a value under its label as a title', () => {
    const all = [w('Open', 0, 0), w('Settings', 40, 0), w('Password', 0, 1), w('hunter22', 0, 2)];
    expect(titleWords(all, findPrivate(all)).map(x => x.s)).toEqual(['Open', 'Settings']);
  });
  it('tells a repeat from a changed field', () => {
    const W = 1024, H = 576;
    const a = { w: W, h: H, d: new Uint8Array(W * H).fill(240) };
    const same = { w: W, h: H, d: a.d.slice() };
    for (let p = 0; p < 10; p++) same.d[p * 7] = 230;
    expect(nearlySame(a, same)).toBe(true);
    /* a word typed in a field: about 40 × 8 pixels of dark text */
    const typed = { w: W, h: H, d: a.d.slice() };
    for (let y = 300; y < 308; y++) for (let x = 400; x < 440; x += 2) typed.d[y * W + x] = 30;
    expect(nearlySame(a, typed)).toBe(false);
    expect(nearlySame(a, { w: W, h: H - 1, d: new Uint8Array(W * (H - 1)).fill(240) })).toBe(false);
  });
});
