// Perspective correction: four corners of a slanted page (or screen, or whiteboard) become a straight rectangle.
type P = [number, number];

/** Solves the 3x3 homography that maps the four `from` points onto the four `to` points. */
export function homography(from: P[], to: P[]): number[] {
  const A: number[][] = [], b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  /* Gaussian elimination with partial pivoting */
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = new Array(8).fill(0);
  for (let r = 7; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < 8; k++) s -= A[r][k] * h[k]; h[r] = s / A[r][r]; }
  return [...h, 1];
}

/** The quad (top-left, top-right, bottom-right, bottom-left) straightened into a w × h picture. */
export function straighten(src: ImageData, quad: P[]): ImageData {
  const d = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.round((d(quad[0], quad[1]) + d(quad[3], quad[2])) / 2), h = Math.round((d(quad[0], quad[3]) + d(quad[1], quad[2])) / 2);
  const H = homography([[0, 0], [w, 0], [w, h], [0, h]], quad);
  const out = new ImageData(Math.max(1, w), Math.max(1, h)), sd = src.data, od = out.data, SW = src.width, SH = src.height;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const z = H[6] * x + H[7] * y + H[8];
    const sx = (H[0] * x + H[1] * y + H[2]) / z, sy = (H[3] * x + H[4] * y + H[5]) / z;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    if (x0 < 0 || y0 < 0 || x0 >= SW - 1 || y0 >= SH - 1) continue;
    const i = (y0 * SW + x0) * 4, o = (y * w + x) * 4;
    for (let c = 0; c < 4; c++) {
      const top = sd[i + c] * (1 - fx) + sd[i + 4 + c] * fx, bot = sd[i + SW * 4 + c] * (1 - fx) + sd[i + SW * 4 + 4 + c] * fx;
      od[o + c] = top * (1 - fy) + bot * fy;
    }
  }
  return out;
}
