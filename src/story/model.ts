// A story: scenes made from screenshots, drawings or text cards. Each scene has a camera that moves from one view to
// another (zoom and pan, with easing), marks that draw themselves in one after another (arrows, boxes, highlights,
// and pen paths that work as motion paths), a caption typed in like a reel, and an optional ring where the mouse was.
import { drawMarks, drawCursorRing, weight, type Mark, type Ctx } from '../core/marks';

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
export interface Story { v: 1; kind: 'story'; title: string; size: '720p' | '1080p'; theme: 'light' | 'dark'; scenes: Scene[]; voice?: { name: string; data: string } }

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

/** Draws one frame of a scene at time t (0..1 of the scene) into W × H. */
export function drawScene(g: Ctx, s: Scene, W: number, H: number, theme: Story['theme'], t: number, img?: ImageBitmap | null): void {
  const bg = theme === 'dark' ? '#15161d' : '#f4f5f8', ink = theme === 'dark' ? '#eceef5' : '#161824';
  g.save();
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  if (s.kind === 'text' || !img) {
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `600 ${Math.round(H / 12)}px "Segoe UI", sans-serif`;
    g.globalAlpha = Math.min(1, t * 4);
    g.fillText(s.title || ' ', W / 2, H / 2 - (s.caption ? H / 14 : 0));
    if (s.caption) { g.font = `${Math.round(H / 26)}px "Segoe UI", sans-serif`; g.fillStyle = theme === 'dark' ? '#b6bacb' : '#4a4f63'; g.fillText(s.caption, W / 2, H / 2 + H / 14); }
    g.restore();
    return;
  }
  const iw = img.width, ih = img.height;
  const v = lerp(s.from, s.to, ease(t, s.ease));
  const sx = v.x * iw, sy = v.y * ih, sw = v.w * iw, sh = v.h * ih;
  const capH = s.caption ? Math.round(H * 0.13) : 0;
  const k = Math.min(W / sw, (H - capH) / sh);
  const dx = (W - sw * k) / 2, dy = (H - capH - sh * k) / 2;
  g.save();
  g.beginPath(); g.rect(dx, dy, sw * k, sh * k); g.clip();
  g.setTransform(k, 0, 0, k, dx - sx * k, dy - sy * k);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0);
  /* marks come in one after another over the middle of the scene */
  const lw = weight(iw, ih), n = s.marks.length;
  const shown = s.marks.map((m, i) => partial(m, (t - 0.12 - (i * 0.6) / Math.max(1, n)) / (0.6 / Math.max(1, n)))).filter((m): m is Mark => !!m);
  drawMarks(g, shown, lw, img);
  /* a pen path is a motion path: a dot travels along it while it draws */
  for (const m of shown) if (m.t === 'pen' && m.pts && m.pts.length > 1) {
    const [hx, hy] = m.pts[m.pts.length - 1];
    g.fillStyle = m.color; g.beginPath(); g.arc(hx, hy, lw * 3.2, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = lw * 0.8; g.stroke();
  }
  if (s.cursor) { g.globalAlpha = 0.5 + 0.5 * Math.sin(t * Math.PI * 6); drawCursorRing(g, s.cursor[0], s.cursor[1], lw); g.globalAlpha = 1; }
  g.restore();
  if (s.caption) {
    const shownText = s.caption.slice(0, Math.ceil(s.caption.length * Math.min(1, t * 2.2)));
    g.fillStyle = theme === 'dark' ? '#1d1f29' : '#ffffff';
    g.fillRect(0, H - capH, W, capH);
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `500 ${Math.round(capH * 0.36)}px "Segoe UI", sans-serif`;
    g.fillText(shownText, W / 2, H - capH / 2, W * 0.92);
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
    const text = s.kind === 'text' ? [s.title, s.caption].filter(Boolean).join('\n') : s.caption;
    if (text.trim()) out.push(`${++i}\n${ts(at)} --> ${ts(at + s.seconds)}\n${text}\n`);
    at += s.seconds;
  }
  return out.join('\n');
}
