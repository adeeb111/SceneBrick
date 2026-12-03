/* A 2D context that draws nothing and remembers what was asked of it, with the transform kept, for tests that check
   where things land. Text is measured as half its font size a character. */
export interface Call { op: string; args: unknown[]; m: [number, number, number, number, number, number] }

export function fakeContext(): { g: Record<string, unknown>; calls: Call[] } {
  const calls: Call[] = [];
  let m: Call['m'] = [1, 0, 0, 1, 0, 0];
  const stack: Call['m'][] = [];
  const mul = (a: Call['m'], b: Call['m']): Call['m'] => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const state: Record<string, unknown> = { font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1, lineWidth: 1, textAlign: 'start', textBaseline: 'alphabetic' };
  const own: Record<string, (...a: number[]) => unknown> = {
    save: () => { stack.push(m); },
    restore: () => { m = stack.pop() ?? [1, 0, 0, 1, 0, 0]; },
    scale: (x, y) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); },
    rotate: a => { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    setTransform: (a, b, c, d, e, f) => { m = [a, b, c, d, e, f]; },
    measureText: ((s: string) => ({ width: s.length * Number(/(\d+(\.\d+)?)px/.exec(String(state.font))?.[1] ?? 10) * 0.5 })) as never,
    setLineDash: () => undefined,
  };
  const g = new Proxy(state, {
    get: (t, k: string) => {
      if (k in own) return (...a: number[]) => { calls.push({ op: k, args: a, m }); return own[k](...a); };
      if (k in t) return t[k];
      return (...a: unknown[]) => { calls.push({ op: k, args: a, m }); };
    },
    set: (t, k: string, v) => { t[k] = v; return true; },
  });
  return { g, calls };
}

/** Where a point in drawing units lands on the canvas, under a remembered transform. */
export const at = (m: Call['m'], x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
