import { describe, expect, it } from 'vitest';
import { sizeOf, ticks } from '../pi/src/film';
import { bounds, pageOf, svgOf } from '../pi/src/draw';
import { apart, hits } from '../pi/src/read';
import { toPrims } from '../src/core/draw/display';
import type { Word } from '../src/core/ocr';

const word = (s: string, x: number, line = 0): Word => ({ s, x, y: line * 20, w: s.length * 8, h: 12, c: 90, line });

describe('the engine for the Pi', () => {
  it('shows each picture when it came', () => {
    expect(ticks(3, 10, 5)).toEqual([0, 1, 2, 2, 2]);
    expect(ticks(3, 10, 6, [1000, 1100, 1400])).toEqual([0, 1, 1, 1, 2, 2]);
  });
  it('makes films a phone can show', () => {
    expect(sizeOf({}, 720, 1280)).toEqual({ w: 720, h: 1280 });
    expect(sizeOf({}, 1440, 2560)).toEqual({ w: 720, h: 1280 });
    expect(sizeOf({}, 101, 201)).toEqual({ w: 102, h: 202 });
    expect(() => sizeOf({ width: 300 }, 720, 1280)).toThrow(/both/);
  });
  it('gives each box its own colour and icon, also when two have the same words', () => {
    const p = pageOf({ boxes: [{ id: 'a', text: 'Phone', color: '#FF0000' }, { id: 'b', text: 'Router', icon: 'router' }, { id: 'c', text: 'Phone', color: '#00FF00' }], links: [{ from: 'c', to: 'b' }, { from: 'b', to: 'a', color: '#0000FF' }] });
    const by = new Map(p.boxes.map(b => [b.id, b]));
    expect(by.get(p.links[0].a)!.color).toBe('#00FF00');
    expect(by.get(p.links[1].b)!.color).toBe('#FF0000');
    expect(by.get(p.links[0].b)!.icon).toBe('router');
    expect(p.links[1].color).toBe('#0000FF');
  });
  it('keeps all of a drawing on the paper, and its words out of the markup', () => {
    const page = pageOf({ boxes: ['<b>&"one"', 'two'], links: [{ from: '<b>&"one"', to: 'two' }] }), b = bounds(toPrims(page));
    expect(b.w).toBeGreaterThan(100);
    const { svg, w, h } = svgOf(page, { width: 400, height: 0, theme: 'dark', paper: '#0B1624', font: 'Inter' });
    expect(w).toBe(400); expect(h).toBeGreaterThan(10);
    expect(svg).toContain('&lt;b&gt;&amp;&quot;one&quot;');
    expect(svg).not.toContain('data-id');
  });
  it('keeps lines between the same boxes apart, and off the boxes between', () => {
    const lines = (o: object) => { const page = pageOf(o as never), { svg } = svgOf(page, { width: 700, height: 0, theme: 'light', paper: '#FFFFFF', font: 'Inter' }); return [...svg.matchAll(/ d="(M[^"]*)"[^>]*fill="none"/g)].map(m => m[1]); };
    const two = lines({ boxes: ['A', 'B'], links: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }] });
    expect(two.filter(d => d.split('L').length > 5).length).toBeGreaterThanOrEqual(2);
    expect(lines({ boxes: ['A', 'B', 'C'], links: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A' }] }).some(d => d.split('L').length > 5)).toBe(true);
  });
  it('writes letters that can be read on their box', () => {
    const of = (box: object, paper: string) => svgOf(pageOf({ boxes: [box] } as never), { width: 300, height: 0, theme: 'light', paper, font: 'Inter' }).svg;
    expect(of({ text: 'a', fill: '#000000' }, '#FFFFFF')).toMatch(/<text[^>]*#F1F4F9/);
    expect(of({ text: 'a', fill: '#FFF4C2' }, '#000000')).toMatch(/<text[^>]*#16181D/);
  });
  it('keeps long names whole, and takes a flowchart as people write it', () => {
    const p = pageOf({ boxes: ['The living room temperature and humidity sensor by the window that faces north'] });
    expect(toPrims(p).filter(q => q.t === 'text').map(q => (q as { s: string }).s).join(' ')).toMatch(/north$/);
    expect(pageOf({ mermaid: '```mermaid\nflowchart\nA[One]:::big ----> B{Two}\n```' }).links).toHaveLength(1);
  });
  it('says what is wrong with a command', () => {
    expect(() => pageOf({})).toThrow(/one of these/);
    expect(() => pageOf({ boxes: [{ text: 'a', icon: 'nonsense' }] })).toThrow(/router/);
    expect(() => pageOf({ boxes: ['a'], links: [{ from: 'a', to: 'z' }] })).toThrow(/no box "z"/);
  });
  it('finds words with a misread letter, and only then', () => {
    const l = [word('Everything', 0), word('gets', 90), word('through.', 130), word('Intemet', 0, 1)];
    expect(hits(l, 'gets through')).toMatchObject([{ exact: true, text: 'gets through.' }]);
    expect(hits(l, 'internet')).toHaveLength(0);
    expect(hits(l, 'everythimg')).toMatchObject([{ exact: false }]);
    expect(hits(l, 'ge ts')).toHaveLength(0);
    expect(hits([word('Homemap', 0)], 'home map')).toHaveLength(1);
    /* a number is right or it is another number */
    expect(hits([word('9:30', 0), word('7:00', 90)], '9:00')).toHaveLength(0);
    expect(apart('router', 'rooter', 2)).toBe(1);
  });
});
