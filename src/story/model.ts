// A story: scenes made from screenshots, drawings or text cards. Each scene has a camera that moves from one view to
// another (zoom and pan, with easing), marks that draw themselves in one after another (arrows, boxes, highlights,
// and pen paths that work as motion paths), a caption typed in like a reel, and an optional ring where the mouse was.
import { RING, drawMarks, drawCursorRing, weight, type Mark, type Ctx } from '../core/marks';

export interface View { x: number; y: number; w: number; h: number }  /* 0..1 of the picture */
export type Ease = 'linear' | 'ease' | 'in' | 'out';
export type Transition = 'fade' | 'cut' | 'slide';
export interface Scene {
  id: string; kind: 'picture' | 'text';
  ref?: { collection: string; file: string };
  title: string; caption: string; seconds: number; ease: Ease;
  from: View; to: View; marks: Mark[]; cursor?: [number, number] | null;
  /** How the next scene comes in. */
  trans?: Transition;
}
export interface Story { v: 1; kind: 'story'; title: string; size: '720p' | '1080p'; theme: 'light' | 'dark'; scenes: Scene[]; voice?: { name: string; data: string }; /** false: private info is left readable in exports */ hide?: false }

/** The most scenes and marks a scene: the same when a story is made, saved and opened. */
export const MAX_SCENES = 5000, MAX_MARKS = 5000;

export const FULL: View = { x: 0, y: 0, w: 1, h: 1 };
export const newStory = (title = 'Story'): Story => ({ v: 1, kind: 'story', title, size: '1080p', theme: 'dark', scenes: [] });
let n = 0;
export const sid = () => `S${Date.now().toString(36)}${(n++).toString(36)}`;

export function ease(t: number, e: Ease): number {
  const c = Math.max(0, Math.min(1, t));
  if (e === 'in') return c * c;
  if (e === 'out') return 1 - (1 - c) * (1 - c);
  if (e === 'ease') return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
  return c;
}
const lerp = (a: View, b: View, t: number): View => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

/** The part of a mark shown at progress p (0..1): lines and paths grow, shapes appear whole. */
function partial(m: Mark, p: number): Mark | null {
  if (p <= 0) return null;
  if (p >= 1) return m;
  if (m.t === 'arrow' || m.t === 'pen') {
    if (m.pts && m.pts.length > 1) return { ...m, pts: m.pts.slice(0, Math.max(2, Math.ceil(m.pts.length * p))) };
    return { ...m, x2: m.x + (m.x2 - m.x) * p, y2: m.y + (m.y2 - m.y) * p };
  }
  if (m.t === 'marker' || m.t === 'box') return { ...m, x2: m.x + (m.x2 - m.x) * p };
  return m;
}

/** Text broken into lines no wider than maxW; a word too wide on its own is broken too. */
function wrapText(g: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (let w of para.split(/\s+/).filter(Boolean)) {
      while (g.measureText(w).width > maxW && w.length > 1) {
        let k = 1, hi = w.length - 1;
        while (k < hi) { const m = Math.ceil((k + hi) / 2); if (g.measureText(w.slice(0, m)).width <= maxW) k = m; else hi = m - 1; }
        if (line) { out.push(line); line = ''; }
        out.push(w.slice(0, k)); w = w.slice(k);
      }
      const t = line ? `${line} ${w}` : w;
      if (line && g.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

/** Lines that fit in maxLines: the size goes down to `min`, then the last line ends in "…". */
function fitLines(g: Ctx, text: string, weightCss: string, size: number, min: number, maxW: number, maxLines: number): { lines: string[]; size: number; cut: boolean } {
  const lo = Math.max(1, Math.round(min));
  let px = Math.max(lo, Math.round(size)), lines: string[] = [];
  for (;;) {
    g.font = `${weightCss} ${px}px "Segoe UI", sans-serif`;
    lines = wrapText(g, text, maxW);
    if (lines.length <= maxLines || px <= lo) break;
    px = Math.max(lo, Math.min(px - 1, Math.round(px * 0.9)));
  }
  const cut = lines.length > maxLines;
  if (cut) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = `${lines[maxLines - 1].replace(/\s*\S?$/, '')}…`; }
  return { lines, size: px, cut };
}

/** Draws one frame of a scene at time t (0..1 of the scene) into W × H. */
export function drawScene(g: Ctx, s: Scene, W: number, H: number, theme: Story['theme'], t: number, img?: ImageBitmap | null): void {
  const bg = theme === 'dark' ? '#15161d' : '#f4f5f8', ink = theme === 'dark' ? '#eceef5' : '#161824';
  g.save();
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  if (s.kind === 'text' || !img) {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.globalAlpha = Math.min(1, t * 4);
    /* long titles wrap, and shrink when they would take more than three lines */
    const maxW = W * 0.88;
    const title = s.title ? fitLines(g, s.title, '600', H / 12, H / 22, maxW, 3) : null;
    const cap = s.caption ? fitLines(g, s.caption, '400', H / 26, H / 34, maxW, 3) : null;
    const gap = title && cap ? H / 28 : 0;
    const th = title ? title.lines.length * title.size * 1.2 : 0, ch = cap ? cap.lines.length * cap.size * 1.3 : 0;
    let y = (H - th - gap - ch) / 2;
    if (title) {
      g.fillStyle = ink; g.font = `600 ${title.size}px "Segoe UI", sans-serif`;
      for (const l of title.lines) { g.fillText(l, W / 2, y + title.size * 0.6, maxW); y += title.size * 1.2; }
    }
    y += gap;
    if (cap) {
      g.fillStyle = theme === 'dark' ? '#b6bacb' : '#4a4f63'; g.font = `${cap.size}px "Segoe UI", sans-serif`;
      for (const l of cap.lines) { g.fillText(l, W / 2, y + cap.size * 0.65, maxW); y += cap.size * 1.3; }
    }
    g.restore();
    return;
  }
  const iw = img.width, ih = img.height;
  /* the camera arrives before the scene ends and rests there, so what it shows can be read */
  const v = lerp(s.from, s.to, ease(Math.min(1, t / 0.65), s.ease));
  const sx = v.x * iw, sy = v.y * ih, sw = v.w * iw, sh = v.h * ih;
  /* two lines at most, or up to five smaller ones on a taller strip for a long note; laid out once so the typing never reflows */
  let fit = s.caption ? fitLines(g, s.caption, '500', H * 0.047, H * 0.034, W * 0.92, 2) : null, capH = fit ? Math.round(H * 0.13) : 0;
  if (fit?.cut) { fit = fitLines(g, s.caption, '500', H * 0.034, H * 0.028, W * 0.92, 5); capH = Math.round(fit.size * 1.2 * fit.lines.length + H * 0.05); }
  const k = Math.min(W / sw, (H - capH) / sh);
  const dx = (W - sw * k) / 2, dy = (H - capH - sh * k) / 2;
  g.save();
  g.beginPath(); g.rect(dx, dy, sw * k, sh * k); g.clip();
  /* on top of the transform it is drawn under: a sharp screen, a slide coming in */
  g.translate(dx - sx * k, dy - sy * k); g.scale(k, k);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0);
  /* marks come in one after another over the middle of the scene */
  const lw = weight(iw, ih), n = s.marks.length;
  /* each is drawn in about half a second and then stays (a path takes longer), however long the scene is */
  const step = Math.min(0.6 / Math.max(1, n), 1.2 / s.seconds), first = Math.min(0.12, 0.5 / s.seconds);
  const shown = s.marks.map((m, i) => partial(m, (t - first - i * step) / Math.min(m.t === 'pen' ? 0.6 : 0.6 / Math.max(1, n), (m.t === 'pen' ? 2.5 : 0.6) / s.seconds))).filter((m): m is Mark => !!m);
  drawMarks(g, shown, lw, img);
  /* a pen path is a motion path: a dot travels along it while it draws */
  for (const m of shown) if (m.t === 'pen' && m.pts && m.pts.length > 1) {
    const [hx, hy] = m.pts[m.pts.length - 1];
    g.fillStyle = m.color; g.beginPath(); g.arc(hx, hy, lw * 3.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = lw * 0.8; g.stroke();
  }
  /* not where the view cuts it */
  const ring = lw * RING;
  if (s.cursor && s.cursor[0] - ring >= sx && s.cursor[0] + ring <= sx + sw && s.cursor[1] - ring >= sy && s.cursor[1] + ring <= sy + sh) { g.globalAlpha = 0.5 + 0.5 * Math.sin(t * Math.PI * 6); drawCursorRing(g, s.cursor[0], s.cursor[1], lw); g.globalAlpha = 1; }
  g.restore();
  if (fit) {
    g.fillStyle = theme === 'dark' ? '#1d1f29' : '#ffffff';
    g.fillRect(0, H - capH, W, capH);
    g.font = `500 ${fit.size}px "Segoe UI", sans-serif`;
    const total = fit.lines.reduce((a, l) => a + l.length, 0);
    let left = Math.ceil(total * Math.min(1, t * 2.2));
    const lh = fit.size * 1.2, y0 = H - capH / 2 - (lh * (fit.lines.length - 1)) / 2;
    g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (const [i, l] of fit.lines.entries()) {
      const part = l.slice(0, Math.max(0, left));
      left -= l.length;
      /* placed by the full line, so the words do not slide while they are typed */
      if (part) g.fillText(part, W / 2 - Math.min(W * 0.92, g.measureText(l).width) / 2, y0 + i * lh, W * 0.92);
    }
  }
  g.restore();
}

export const totalSeconds = (st: Story) => st.scenes.reduce((t, s) => t + s.seconds, 0);

/** Subtitles (.srt) from the captions, timed to the scenes. */
export function toSrt(st: Story): string {
  const ts = (s: number) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3.6e6), m = Math.floor(ms / 6e4) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  let at = 0, i = 0;
  const out: string[] = [];
  for (const s of st.scenes) {
    /* a blank line would end the cue early in a player */
    const text = (s.kind === 'text' ? [s.title, s.caption].filter(Boolean).join('\n') : s.caption).replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim();
    if (text) out.push(`${++i}\n${ts(at)} --> ${ts(at + s.seconds)}\n${text}\n`);
    at += s.seconds;
  }
  return out.join('\n');
}

/** A saved story brought into another collection: its scenes point at the pictures under their names there. `now` gives a
 *  picture's new file name; one that did not come in points at nothing, never at a picture that happens to have its name. */
export function moveStory(json: string, from: string, to: string, now: (file: string) => string | undefined): string {
  let d: { kind?: unknown; scenes?: unknown };
  try { d = JSON.parse(json); } catch { return json; }
  if (d?.kind !== 'story' || !Array.isArray(d.scenes)) return json;
  for (const s of d.scenes as { ref?: { collection?: unknown; file?: unknown } }[]) {
    /* another collection's pictures did not come along: this PC may have one of the same name, which is not it */
    if (s?.ref) s.ref = { collection: to, file: s.ref.collection === from ? now(String(s.ref.file)) ?? '' : '' };
  }
  return JSON.stringify(d);
}

/** A story read from a file or from recovery, made safe: anything missing gets a default, numbers stay in range, and
 *  the voiceover must be sound data. A damaged file then opens instead of breaking the page. */
export function sanitizeStory(d: unknown): Story {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const view = (v: unknown): View => {
    const x = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const w = num(x.w, 0.02, 1, 1), h = num(x.h, 0.02, 1, 1);
    return { x: num(x.x, 0, 1 - w, 0), y: num(x.y, 0, 1 - h, 0), w, h };
  };
  const TOOLS: Mark['t'][] = ['arrow', 'box', 'ellipse', 'num', 'text', 'marker', 'redact', 'pen', 'magnify'];
  const mark = (m: unknown): Mark | null => {
    const x = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
    if (!TOOLS.includes(x.t as Mark['t'])) return null;
    const pts = Array.isArray(x.pts) ? (x.pts as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && p.every(n => typeof n === 'number' && isFinite(n))).slice(0, 50_000).map(p => [p[0], p[1]] as [number, number]) : undefined;
    return { t: x.t as Mark['t'], color: /^#[0-9a-f]{3,8}$/i.test(str(x.color)) ? str(x.color) : '#e5484d', x: num(x.x, -1e6, 1e6, 0), y: num(x.y, -1e6, 1e6, 0), x2: num(x.x2, -1e6, 1e6, 0), y2: num(x.y2, -1e6, 1e6, 0),
      ...(typeof x.n === 'number' ? { n: num(x.n, 0, 999, 1) } : {}), ...(typeof x.text === 'string' ? { text: str(x.text, 500) } : {}), ...(typeof x.b === 'boolean' ? { b: x.b } : {}), ...(typeof x.i === 'boolean' ? { i: x.i } : {}), ...(typeof x.f === 'string' && x.f.length < 40 ? { f: x.f } : {}), ...(pts ? { pts } : {}) };
  };
  const scenes = (Array.isArray(o.scenes) ? o.scenes : []).slice(0, MAX_SCENES).map((v): Scene => {
    const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const ref = s.ref as Record<string, unknown> | undefined;
    const cursor = Array.isArray(s.cursor) && s.cursor.length === 2 && s.cursor.every(n => typeof n === 'number') ? s.cursor as [number, number] : s.cursor === null ? null : undefined;
    return {
      id: str(s.id, 40) || sid(), kind: s.kind === 'text' ? 'text' : 'picture',
      ...(ref && typeof ref.collection === 'string' && typeof ref.file === 'string' ? { ref: { collection: ref.collection, file: ref.file } } : {}),
      title: str(s.title, 300), caption: str(s.caption), seconds: num(s.seconds, 0.5, 60, 4),
      ease: (['linear', 'ease', 'in', 'out'] as Ease[]).includes(s.ease as Ease) ? s.ease as Ease : 'ease',
      from: view(s.from), to: view(s.to), marks: (Array.isArray(s.marks) ? s.marks : []).slice(0, MAX_MARKS).map(mark).filter((m): m is Mark => !!m),
      ...(cursor !== undefined ? { cursor } : {}),
      ...((['fade', 'cut', 'slide'] as Transition[]).includes(s.trans as Transition) ? { trans: s.trans as Transition } : {}),
    };
  });
  const voice = o.voice as Record<string, unknown> | undefined;
  return {
    v: 1, kind: 'story', title: str(o.title, 200) || 'Story', size: o.size === '720p' ? '720p' : '1080p', theme: o.theme === 'light' ? 'light' : 'dark', scenes, ...(o.hide === false ? { hide: false as const } : {}),
    ...(voice && typeof voice.data === 'string' && /^data:audio\/[\w.+-]+;base64,/.test(voice.data) ? { voice: { name: str(voice.name, 200) || 'Voiceover', data: voice.data } } : {}),
  };
}
