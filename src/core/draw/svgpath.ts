// SVG path data (M L H V C S Q T A Z, absolute and relative) as PDF path operators, for the device icons. Arcs become
// cubic curves (the SVG implementation notes' endpoint-to-centre conversion); quadratics become cubics.
import { moveTo, lineTo, appendBezierCurve, closePath, type PDFOperator } from 'pdf-lib';

export function pathOps(d: string): PDFOperator[] {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+(?:\.\d*)?|\.\d+)(?:e-?\d+)?/g) ?? [];
  const ops: PDFOperator[] = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, qx = 0, qy = 0, prev = '';
  const num = () => Number(toks[i++]);
  const more = () => i < toks.length && !/[a-zA-Z]/.test(toks[i]);
  const cubic = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number) => { ops.push(appendBezierCurve(x1, y1, x2, y2, ex, ey)); cx = x2; cy = y2; x = ex; y = ey; };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { ops.push(closePath()); x = sx; y = sy; prev = 'Z'; continue; }
    if (!more()) { i++; continue; }
    if (C === 'M') { x = num() + ox; y = num() + oy; sx = x; sy = y; ops.push(moveTo(x, y)); cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = num() + ox; y = num() + oy; ops.push(lineTo(x, y)); }
    else if (C === 'H') { x = num() + ox; ops.push(lineTo(x, y)); }
    else if (C === 'V') { y = num() + oy; ops.push(lineTo(x, y)); }
    else if (C === 'C') { const a = [num() + ox, num() + oy, num() + ox, num() + oy, num() + ox, num() + oy]; cubic(a[0], a[1], a[2], a[3], a[4], a[5]); }
    else if (C === 'S') {
      const r1x = prev === 'C' || prev === 'S' ? 2 * x - cx : x, r1y = prev === 'C' || prev === 'S' ? 2 * y - cy : y;
      const a = [num() + ox, num() + oy, num() + ox, num() + oy]; cubic(r1x, r1y, a[0], a[1], a[2], a[3]);
    } else if (C === 'Q' || C === 'T') {
      let px: number, py: number;
      if (C === 'Q') { px = num() + ox; py = num() + oy; } else { px = prev === 'Q' || prev === 'T' ? 2 * x - qx : x; py = prev === 'Q' || prev === 'T' ? 2 * y - qy : y; }
      const ex = num() + ox, ey = num() + oy;
      qx = px; qy = py;
      cubic(x + (2 / 3) * (px - x), y + (2 / 3) * (py - y), ex + (2 / 3) * (px - ex), ey + (2 / 3) * (py - ey), ex, ey);
    } else if (C === 'A') {
      const rx0 = num(), ry0 = num(), rot = num(), large = num(), sweep = num(), ex = num() + ox, ey = num() + oy;
      arc(x, y, rx0, ry0, rot, !!large, !!sweep, ex, ey).forEach(c => cubic(...c));
      x = ex; y = ey;
    } else { i++; continue; }
    prev = C;
  }
  return ops;
}

type Cub = [number, number, number, number, number, number];
function arc(x1: number, y1: number, rx: number, ry: number, deg: number, large: boolean, sweep: boolean, x2: number, y2: number): Cub[] {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = deg * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lam = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp, den = rx * rx * yp * yp + ry * ry * xp * xp;
  const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = co * rx * yp / ry, cyp = -co * ry * xp / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.ceil(Math.abs(dt) / (Math.PI / 2)), step = dt / n, k = (4 / 3) * Math.tan(step / 4), out: Cub[] = [];
  const pt = (t: number) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const dpt = (t: number) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  for (let s = 0; s < n; s++) {
    const a = t1 + s * step, b = a + step, [ax, ay] = pt(a), [bx, by] = pt(b), [dax, day] = dpt(a), [dbx, dby] = dpt(b);
    out.push([ax + k * dax, ay + k * day, bx - k * dbx, by - k * dby, bx, by]);
  }
  return out;
}
