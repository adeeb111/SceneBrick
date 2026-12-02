// TopoDraw's network kit pieces (Ring, Spine-leaf, 4G EPC, 5G SA, E1 over MPLS, Teleprotection ...) as drawing items:
// devices with their names, and lines of the right link type with the standard interface names on them.
import { NET_KIT, type KitPiece } from './netkit-data';
import { uid, emptyPage, type DBox, type DLink } from './model';
import type { Clip } from './mermaid';

export { NET_KIT };
export const kitPiece = (id: string) => NET_KIT.find(k => k.id === id);

/** A piece laid out around (cx, cy), shrunk to fit within maxW by maxH if it is wider than that. */
export function kitClip(piece: KitPiece, cx: number, cy: number, maxW: number, maxH: number): Clip {
  const xs = piece.nodes.map(n => n[3]), ys = piece.nodes.map(n => n[4]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min(1, (maxW - 110) / Math.max(1, x1 - x0), (maxH - 110) / Math.max(1, y1 - y0));
  const X = (x: number) => cx + (x - (x0 + x1) / 2) * k, Y = (y: number) => cy + (y - (y0 + y1) / 2) * k;
  // a piece shrunk to fit a small page keeps its words readable but smaller, so they crowd less
  const fs = k < 0.75 ? 8.5 : 10, fi = k < 0.75 ? 8 : 9, p = emptyPage(), ids = new Map<string, string>();
  for (const [key, kind, name, x, y] of piece.nodes) {
    const id = uid('DB:'); ids.set(key, id);
    const b: DBox = kind === 'router'
      ? { id, text: name, shape: 'router', x: X(x), y: Y(y), w: Math.round(96 * Math.max(0.8, k)), h: Math.round(36 * Math.max(0.85, k)), color: '#1F5FD6', fs }
      : { id, text: name, shape: 'box', icon: kind, x: X(x), y: Y(y), w: 36, h: 36, color: '#1F5FD6', fs: fi };
    p.boxes.push(b);
  }
  for (const [a, b, label, o = {}] of piece.links) {
    const A = ids.get(a), B = ids.get(b);
    if (!A || !B) continue;
    const l: DLink = { id: uid('DL:'), a: A, b: B, ...(label ? { label } : {}) };
    if (o.lt) l.lt = o.lt;
    else if (o.kind === 'wireless') { l.radio = true; l.color = '#1F5FD6'; }
    else if (o.kind === 'flow2' || o.kind === 'flow') { l.lt = 'tun'; l.arrow = o.kind === 'flow2' ? 'both' : 'to'; }
    else { l.color = '#3F4652'; l.width = 1.5; }
    p.links.push(l);
  }
  return { kind: 'pdfbrick-drawing', page: p };
}
