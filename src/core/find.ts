// Finding captures again: when and in which program they were taken, pictures that look alike, and errors that came
// back. All of it is worked out from what the collections already hold; nothing new is stored.
import type { Item } from '../api';

/** When the screen was grabbed; when it was saved for pictures that don't say. */
export const takenAt = (it: Item) => it.shot?.taken || it.created;

export interface Filter { q: string; app: string; /** days back, 0 any time */ days: number }
export const NO_APP = '?';
export function matches(it: Item, f: Filter, now = Date.now()): boolean {
  if (f.app && (it.shot?.app || NO_APP) !== f.app) return false;
  if (f.days) { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (f.days - 1)); if (takenAt(it) < d.getTime()) return false; }
  const q = f.q.trim().toLowerCase();
  if (!q) return true;
  /* every word has to be there, in any order; "in quotes" is the exact words */
  const words = [...q.matchAll(/"([^"]+)"|(\S+)/g)].map(m => m[1] ?? m[2]);
  const said = [it.label, it.caption, it.shot?.app ?? '', it.shot?.version ?? '', it.text ?? ''].join('\n').toLowerCase();
  return words.every(w => said.includes(w));
}

/* ------------------------------------------------------------------ errors */
/* NAME_WITH_UNDERSCORES, 0x80070005, ERR-1234, "error code: 5005". Zero and O are read for each other in hex codes */
const CODES = [/\b0[xX][0-9A-Fa-fOo]{4,16}\b/g, /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, /\b[A-Z]{2,}-\d{3,}\b/g];
const NUMBERED = /\b(error|exception|exit|status|stop|event)(?:\s+(?:code|id|number))?\s*[:#=]?\s*(\d{3,6})\b/gi;
const BAD = /\b(error|errors|failed|failure|exception|denied|refused|timed out|timeout|unreachable|cannot|can't|unable|not found|invalid|crashed|fatal|panic)\b/i;
export interface Err { key: string; text: string; code: boolean }
/** The errors a picture's text names: codes, and lines that say something went wrong with their numbers, addresses and
 *  names in quotes taken out, so the same message about another port is the same message. */
export function errorsIn(text: string): Err[] {
  const out = new Map<string, Err>();
  const wrong = BAD.test(text);
  for (const line of text.split('\n')) {
    const l = line.replace(/\s+/g, ' ').trim();
    let had = false;
    /* codes count only where something went wrong: a settings page is full of NAMES_LIKE_THIS */
    if (wrong) for (const r of CODES) for (const [c] of l.matchAll(r)) { const k = /^0x/i.test(c) ? c.toLowerCase().replace(/o/g, '0') : c; if (k.length > 5) { out.set(`c:${k}`, { key: `c:${k}`, text: c, code: true }); had = true; } }
    for (const m of l.matchAll(NUMBERED)) {
      /* "status 200" is no error by itself */
      if (!wrong && /^(status|stop|event)$/i.test(m[1])) continue;
      const k = `n:${m[2]}`; out.set(k, { key: k, text: m[0], code: true }); had = true;
    }
    if (had || !BAD.test(l) || l.length < 12) continue;
    const norm = l.toLowerCase().replace(/"[^"]*"|'[^']{2,}'/g, '#').replace(/\S*[\d\\/@]\S*/g, '#').replace(/[^\p{L}# ]+/gu, ' ').replace(/(# ?)+/g, '# ').replace(/\s+/g, ' ').trim();
    if (norm.replace(/[# ]/g, '').length >= 10) out.set(`t:${norm}`, { key: `t:${norm}`, text: l, code: false });
  }
  return [...out.values()];
}

export interface Ref { collection: string; item: Item }
export interface Repeat { key: string; app: string; text: string; code: boolean; versions: string[]; seen: Ref[] }
/** The same error in two or more pictures, by program. The first and last are the ends of `seen`. */
export function repeats(all: Ref[]): Repeat[] {
  const m = new Map<string, Repeat>();
  for (const r of all) for (const e of errorsIn(r.item.text ?? '')) {
    const app = r.item.shot?.app ?? '', k = `${app.toLowerCase()}|${e.key}`;
    const g = m.get(k) ?? { key: k, app, text: e.text, code: e.code, versions: [], seen: [] };
    g.seen.push(r);
    const v = r.item.shot?.version;
    if (v && !g.versions.includes(v)) g.versions.push(v);
    m.set(k, g);
  }
  return [...m.values()].filter(g => g.seen.length > 1).map(g => ({ ...g, seen: g.seen.sort((a, b) => takenAt(a.item) - takenAt(b.item)) }))
    .sort((a, b) => takenAt(b.seen[b.seen.length - 1].item) - takenAt(a.seen[a.seen.length - 1].item));
}

/* ------------------------------------------------------------------ look-alikes */
/** A picture as 16 × 16 greys (from a 17 × 16 copy): whether each is brighter than the next. Small edits change little. */
export function lookOf(grey: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(256);
  /* a difference has to be visible: flat areas would otherwise be decided by noise */
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const d = grey[y * 17 + x] - grey[y * 17 + x + 1]; out[y * 16 + x] = d > 2 ? 1 : d < -2 ? 2 : 0; }
  return out;
}
export const apart = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const full = (a: Uint8Array) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
/** Pictures of nearly the same size that look nearly the same, in groups of two or more. */
export function alike(list: { item: Item; look: Uint8Array }[], near = 10): Item[][] {
  const left = [...list].sort((a, b) => takenAt(a.item) - takenAt(b.item)), out: Item[][] = [];
  while (left.length) {
    const a = left.shift()!, g = [a.item];
    for (let i = 0; i < left.length;) {
      const b = left[i], shape = Math.abs(a.item.w - b.item.w) <= a.item.w * 0.03 && Math.abs(a.item.h - b.item.h) <= a.item.h * 0.03;
      /* judged by the parts that hold something: two nearly blank windows are not alike for being blank */
      if (shape && apart(a.look, b.look) <= Math.min(near, Math.max(full(a.look), full(b.look)) * 0.15)) { g.push(b.item); left.splice(i, 1); } else i++;
    }
    if (g.length > 1) out.push(g);
  }
  return out;
}
