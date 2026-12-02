import { describe, it, expect } from 'vitest';
import { emptyPage } from '../src/core/draw/model';
import { toPrims, toSvg } from '../src/core/draw/display';
import { NET_KIT, kitClip } from '../src/core/draw/netkit';
import { parseMermaid, mermaidClip } from '../src/core/draw/mermaid';
import { deviceGroups, packsFor } from '../src/core/draw/device-sets';

describe('draw core', () => {
  it('draws every network kit piece', () => {
    for (const k of NET_KIT) {
      const c = kitClip(k, 400, 300, 800, 600);
      const p = { ...emptyPage(), boxes: c.page.boxes, links: c.page.links };
      expect(toSvg(toPrims(p)).length).toBeGreaterThan(100);
    }
  });
  it('carries no product names', () => {
    const text = JSON.stringify(NET_KIT) + JSON.stringify(deviceGroups(packsFor('network'), true));
    expect(text).not.toMatch(/\bSAR\b|SAR-|Nokia|\bNSP\b|7705|7750|IXR/);
  });
  it('turns Mermaid into boxes', () => {
    const c = mermaidClip(parseMermaid('graph LR\nA[PC] --> B[Router]'), 0, 0);
    expect(c.page.boxes.length).toBe(2);
    expect(c.page.links.length).toBe(1);
  });
  it('shows the job pack first', () => {
    expect(deviceGroups(packsFor('network'))[0][0]).toMatch(/Network/);
    expect(deviceGroups(packsFor('developer'))[0][0]).toBe('Software');
    expect(deviceGroups(packsFor('teacher'))[0][0]).toBe('Everyday');
  });
});
