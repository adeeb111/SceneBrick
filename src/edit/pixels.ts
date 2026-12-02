// Pixel work for Edit that needs no editor state: canvases, flood fill, magic select and mask outlines.

export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

export async function pngOf(c: HTMLCanvasElement): Promise<Uint8Array> {
  const b = await new Promise<Blob>((res, rej) => c.toBlob(x => (x ? res(x) : rej(new Error('The picture is too big to save.'))), 'image/png'));
  return new Uint8Array(await b.arrayBuffer());
}

/** True when (x, y) is a pixel of a w × h picture. A click outside the picture does nothing. */
export const inside = (x: number, y: number, w: number, h: number) => x >= 0 && y >= 0 && x < w && y < h;

/**
 * Every pixel connected to (x, y) whose colour is within `tol` of the one clicked. `limit` (alpha > 0) keeps the
 * region inside a selection. Returns one byte per pixel, 1 where the region is. Scanline fill: no huge stack.
 */
export function region(d: Uint8ClampedArray, w: number, h: number, x: number, y: number, tol: number, limit?: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(w * h);
  x = Math.floor(x); y = Math.floor(y);
  if (!inside(x, y, w, h)) return out;
  const i0 = (y * w + x) * 4;
  const r = d[i0], g = d[i0 + 1], b = d[i0 + 2], a = d[i0 + 3];
  const t = tol * tol * 3;
  const ok = (p: number) => {
    if (out[p]) return false;
    const k = p * 4;
    if (limit && !limit[k + 3]) return false;
    const dr = d[k] - r, dg = d[k + 1] - g, db = d[k + 2] - b, da = d[k + 3] - a;
    return dr * dr + dg * dg + db * db + da * da <= t;
  };
  const stack = [x, y];
  while (stack.length) {
    const sy = stack.pop()!, sx = stack.pop()!;
    let lx = sx;
    const row = sy * w;
    if (!ok(row + lx)) continue;
    while (lx > 0 && ok(row + lx - 1)) lx--;
    let rx = sx;
    while (rx < w - 1 && ok(row + rx + 1)) rx++;
    for (let px = lx; px <= rx; px++) out[row + px] = 1;
    for (const ny of [sy - 1, sy + 1]) {
      if (ny < 0 || ny >= h) continue;
      let open = false;
      for (let px = lx; px <= rx; px++) {
        const can = ok(ny * w + px);
        if (can && !open) { stack.push(px, ny); open = true; } else if (!can) open = false;
      }
    }
  }
  return out;
}

/** The smallest box around the pixels of a mask (alpha > 0), or null when it is empty. */
export function maskBounds(d: Uint8ClampedArray, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (!d[row + x * 4 + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** A four-corner shape is usable for straightening when it is not twisted and not tiny. */
export function goodQuad(q: [number, number][]): boolean {
  if (q.length !== 4) return false;
  let sign = 0, area = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-6) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
    area += ax * by - bx * ay;
  }
  return Math.abs(area / 2) >= 64;
}
