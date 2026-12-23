import { describe, it, expect } from 'vitest';
import { fitSize, cropBox, outName, extFor, sanitizePresets, collectionLabel, freeLabel, newStep } from '../src/core/batch';

describe('Batch sizes', () => {
  it('fits inside the box and never grows', () => {
    expect(fitSize(4000, 3000, 1920, 0)).toEqual({ w: 1920, h: 1440 });
    expect(fitSize(4000, 3000, 0, 1000)).toEqual({ w: 1333, h: 1000 });
    expect(fitSize(4000, 3000, 1000, 1000)).toEqual({ w: 1000, h: 750 });
    expect(fitSize(800, 600, 1920, 1080)).toEqual({ w: 800, h: 600 });
    expect(fitSize(800, 600, 0, 0)).toEqual({ w: 800, h: 600 });
  });
  it('crops the largest centred box of the shape', () => {
    expect(cropBox(1600, 900, '1:1')).toEqual({ x: 350, y: 0, w: 900, h: 900 });
    expect(cropBox(900, 1600, '1:1')).toEqual({ x: 0, y: 350, w: 900, h: 900 });
    expect(cropBox(1000, 1000, '16:9')).toEqual({ x: 0, y: 218, w: 1000, h: 563 });
    expect(cropBox(1920, 1080, '16:9')).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(cropBox(1920, 1080, '9:16')).toEqual({ x: 656, y: 0, w: 608, h: 1080 });
  });
});

describe('Batch names', () => {
  const day = new Date(2026, 11, 5);
  it('fills the pattern', () => {
    expect(outName('{name}', 'holiday.JPG', 1, 3, 'jpg', day)).toBe('holiday.jpg');
    expect(outName('{n}-{name}-web', 'a.png', 7, 120, 'webp', day)).toBe('007-a-web.webp');
    expect(outName('{date} {name}', 'x.png', 1, 1, 'png', day)).toBe('2026-12-05 x.png');
  });
  it('never makes a name Windows refuses', () => {
    expect(outName('a/b:c*?', 'x.png', 1, 1, 'png', day)).toBe('a_b_c_.png');
    expect(outName('   ', 'x.png', 1, 1, 'png', day)).toBe('x.png');
    expect(outName('{name}', '..png', 1, 1, 'png', day)).toBe('picture.png');
  });
  it('keeps the kind when asked to', () => {
    expect(extFor('same', 'a.JPEG')).toBe('jpg');
    expect(extFor('same', 'a.webp')).toBe('webp');
    expect(extFor('same', 'a.bmp')).toBe('png');
    expect(extFor('jpeg', 'a.png')).toBe('jpg');
  });
});

describe('Batch presets from the settings file', () => {
  it('keeps only well-formed steps and clamps numbers', () => {
    const [p] = sanitizePresets([{ name: 'Web', steps: [{ kind: 'resize', w: 99999, h: -5 }, { kind: 'evil' }, { kind: 'crop', ratio: '7:3' }, { kind: 'watermark', text: 'x'.repeat(200), opacity: 9 }], out: { format: 'gif', quality: 3 } }]);
    expect(p.steps).toEqual([{ kind: 'resize', w: 16000, h: 0 }, { kind: 'crop', ratio: '1:1' }, { kind: 'watermark', text: 'x'.repeat(80), pos: 'br', opacity: 1 }]);
    expect(p.out).toEqual({ to: 'folder', format: 'same', quality: 1, name: '{name}' });
    expect(sanitizePresets('nope')).toEqual([]);
    expect(sanitizePresets([null, 3, 'x'])).toEqual([]);
  });
});

describe('a name in a collection', () => {
  it('never takes a capture number or a name SceneBrick uses itself', () => {
    expect(['ss1', 'SS12', 'Tutorial', 'ss1-web', 'holiday'].map(collectionLabel)).toEqual(['ss1 (batch)', 'SS12 (batch)', 'Tutorial (batch)', 'ss1-web', 'holiday']);
  });
});

describe('freeLabel', () => {
  it('numbers a taken label, without case, within 80 characters', () => {
    const used = new Set<string>();
    expect([freeLabel('holiday', used), freeLabel('Holiday', used), freeLabel('holiday', used)]).toEqual(['holiday', 'Holiday (2)', 'holiday (3)']);
    const long = 'x'.repeat(100);
    expect(freeLabel(long, used)).toHaveLength(80);
    expect(freeLabel(long, used)).toBe('x'.repeat(76) + ' (2)');
  });
});

describe('Look step', () => {
  it('is kept whole in a preset, with its edits checked', () => {
    const [p] = sanitizePresets([{ id: 'p', name: 'P', steps: [{ kind: 'look', id: 'warm', name: 'Warm', list: [{ kind: 'tune', tune: { warmth: 400 } }, { kind: 'nope' }] }], out: {} }]);
    expect(p.steps).toHaveLength(1);
    const s = p.steps[0];
    expect(s.kind).toBe('look');
    if (s.kind === 'look') { expect(s.list).toHaveLength(1); expect(s.list[0]).toMatchObject({ kind: 'tune', tune: { warmth: 100 } }); }
    expect(newStep('look')).toEqual({ kind: 'look', id: '', name: '', list: [] });
  });
});
