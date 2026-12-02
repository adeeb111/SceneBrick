// TopoDraw's link types (topogram's network kit, DGLT): what a line between two boxes carries - a physical link, a LAG,
// an IGP adjacency, an LSP, a service tunnel, the 4G/5G interfaces and the TDM circuits. Each has its own colour, dash
// and weight; a double one is a wide band in its colour with a white line down the middle, a curved one bows away
// from the straight path so it reads as riding on top of the links under it. Ported with Adeeb's permission; 'tun'
// stands in for TopoDraw's flow line. A wireless link is not a type: it is DLink.radio, drawn as waves.
import type { DLink, DPage } from './model';

export type LinkGroup = 'Packet' | 'Mobile' | 'TDM';
export interface LinkType { id: string; name: string; color: string; dash: '' | 'dash' | 'dot'; width: number; group: LinkGroup; double?: boolean; curved?: boolean }

const T = (id: string, name: string, color: string, dash: LinkType['dash'], width: number, group: LinkGroup, double = false, curved = false): LinkType =>
  ({ id, name, color, dash, width, group, ...(double ? { double } : {}), ...(curved ? { curved } : {}) });

export const LINK_TYPES: LinkType[] = [
  T('phys', 'Physical', '#5F5E5A', '', 2, 'Packet'), T('lag', 'LAG', '#378ADD', '', 2, 'Packet', true), T('igp', 'IS-IS / OSPF', '#1D9E75', 'dot', 2, 'Packet'),
  T('lsp', 'LSP', '#D4537E', 'dash', 2.5, 'Packet', false, true), T('svc', 'Service tunnel', '#534AB7', 'dash', 2, 'Packet'), T('tun', 'Tunnel over the path', '#534AB7', 'dash', 2, 'Packet', false, true),
  T('s1c', 'S1-MME / N2', '#D4537E', 'dash', 2, 'Mobile'), T('mob', 'S1-U / N3', '#BA7517', '', 3, 'Mobile'), T('x2', 'X2 / Xn', '#378ADD', 'dot', 2.5, 'Mobile'),
  T('s5', 'S5 / S8', '#BA7517', '', 2, 'Mobile'), T('sgi', 'SGi / N6', '#5F5E5A', '', 2.5, 'Mobile'), T('sat', 'Satellite', '#7F77DD', '', 2.5, 'Mobile', false, true),
  T('e1', 'E1 / T1', '#BA7517', '', 3.5, 'TDM'), T('ds0', 'DS0 / timeslots', '#BA7517', 'dot', 2.5, 'TDM'), T('ser', 'Serial RS-232 / V.35', '#888780', '', 2, 'TDM'),
  T('c37', 'C37.94 optical', '#D85A30', '', 2, 'TDM', true), T('pw', 'Pseudowire (Cpipe)', '#534AB7', 'dash', 2.5, 'TDM', false, true), T('clk', 'Clock / timing', '#1D9E75', 'dash', 2, 'TDM'),
];
export const LINK_GROUPS: LinkGroup[] = ['Packet', 'Mobile', 'TDM'];
const BY = new Map(LINK_TYPES.map(t => [t.id, t]));
export const linkType = (id: string | undefined) => (id ? BY.get(id) : undefined);

/** The types used on a page, in table order: what its legend lists. */
export const usedTypes = (p: DPage) => LINK_TYPES.filter(t => p.links.some(l => l.lt === t.id));

/** A link with its type's look applied; a colour the user picked for this one line still wins. */
export function styled(l: DLink): { color?: string; width?: number; dash?: DLink['dash']; double?: boolean; curved?: boolean } {
  const t = linkType(l.lt);
  if (!t) return { color: l.color, width: l.width, dash: l.dash };
  // what the user set on this one line wins over its type's look
  return { color: l.color || t.color, width: l.width ?? t.width, dash: l.dash || t.dash, double: t.double, curved: t.curved && l.curve !== 'elbow' };
}

/** A straight path bowed into a gentle curve (TopoDraw's curvedCW, roundness .22), as points a PDF can draw too. */
export function bow(a: { x: number; y: number }, b: { x: number; y: number }, k = 0.22) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
  const c = { x: mx - dy * k, y: my + dx * k };
  return Array.from({ length: 17 }, (_, i) => { const t = i / 16, u = 1 - t; return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }; });
}
