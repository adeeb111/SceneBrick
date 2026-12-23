// Story: turn screenshots and drawings into scenes, then into an MP4, a GIF, a storyboard or subtitles.
// Left: the scenes. Middle: the picture, where you set the start and end views and draw marks that appear in turn.
// Right: the scene's caption, length and easing. Play previews it all.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { announce, esc, ask, dialog, accentColor, keepFocus } from '../ui/dom';
import { guardLeave, job, settings } from '../studio/studio';
import { isLive, isShown, registerStory, pictureForStory, modeSwitch, wireModeSwitch, onClose } from '../studio/workspace';
import { hit } from '../livedraw/ink';
import { fileBase } from '../core/names';
import { COLORS, COLOR_NAMES, lineHigh, MARKER, drawCursorRing, drawMarks, markBox, shifted, weight, type Mark } from '../core/marks';
import { FULL, MAX_SCENES, newStory, sid, drawScene, toSrt, totalSeconds, sanitizeStory, type Scene, type Story, type View, type Ease, type Transition } from './model';
import { makeVideo, makeGif, makeFrames, makeHtml, drawAt } from './video';
import { toSheet } from '../core/export';
import { boxesIn, clickIn, guideOf, staleOk, type Guide } from '../core/guide';
import { pickFromCollect } from '../studio/picker';
import { hasFiles, importDropped, droppedFiles } from '../studio/drop';

type Mode = 'from' | 'to' | 'arrow' | 'box' | 'marker' | 'pen' | 'num';

/** Story opened from Edit on one picture: it starts as one scene, and follows the picture as it changes. */
export interface StoryOnPicture { pic: ImageBitmap; name: string; back: () => void }
const LIVE = '@live';
/** Removes scenes that still point at the picture open in Edit (never a real file); returns how many. */
function dropLive(st: Story): number {
  const n = st.scenes.length;
  st.scenes = st.scenes.filter(s => s.ref?.file !== LIVE);
  return n - st.scenes.length;
}

export async function story(main: HTMLElement, arg: string, onPic?: StoryOnPicture): Promise<void> {
  let st = newStory();
  let where: { collection: string; label: string } | null = null;
  if (arg === 'recover') {
    const r = JSON.parse(await api.recoveryRead('story'));
    st = sanitizeStory(r.st); where = r.where ?? null;
    /* scenes of a picture that was open in Edit and never saved: that picture is gone */
    const lost = dropLive(st);
    if (lost) toast(`${lost} scene${lost === 1 ? '' : 's'} of an unsaved picture left out.`, true);
  } else if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), label = arg.slice(i + 1).replace(/\.png$/i, '');
    const json = await api.sceneRead(collection, label);
    if (json) { try { const d = JSON.parse(json); if (d.kind === 'story' && Array.isArray(d.scenes)) { st = sanitizeStory(d); where = { collection, label }; if (d.scenes.length > MAX_SCENES) toast(`Only the first ${MAX_SCENES} scenes were opened.`, true); } } catch { toast('That story could not be read.', true); } }
  }
  if (onPic) {
    st.title = `${onPic.name.replace(/\.\w+$/, '') || 'Picture'} story`;
    st.scenes.push({ id: sid(), kind: 'picture', ref: { collection: '', file: LIVE }, title: '', caption: '', seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });
  }
  /* left while it loaded: a newer page is shown now, and must not be taken over */
  if (!main.isConnected) return;
  run(main, st, where, arg === 'recover', onPic);
}

function run(main: HTMLElement, st: Story, startWhere: { collection: string; label: string } | null, recovered: boolean, onPic?: StoryOnPicture): void {
  let where = startWhere;
  /* the picture open in Edit: scenes of it show it as it is now, also after the story points at its saved file */
  let livePic = onPic?.pic ?? null, liveKey = `/${LIVE}`;
  /* unsaved means different from what was last saved (or opened) */
  let savedJson = recovered ? '' : JSON.stringify(st);
  const dirty = () => JSON.stringify(st) !== savedJson;
  /** How many of `n` new scenes still fit: a story never holds more than it can be opened with again. */
  const room = (n: number): number => {
    const left = Math.max(0, MAX_SCENES - st.scenes.length);
    if (n > left) toast(`A story holds ${MAX_SCENES} scenes at most.`, true);
    return Math.min(n, left);
  };
  let markFrom = 0;
  let cur = 0, mode: Mode = 'from', color = COLORS[0], onion = false;
  /* full pictures are kept only for the scenes around the one shown (a small cache, most recent last); the promise is
     kept, so the stage and Play asking at once decode a picture only once */
  const cache = new Map<string, Promise<ImageBitmap | null>>();
  const KEEP = 4;
  const keyOf = (s: Scene | undefined) => (s?.ref ? `${s.ref.collection}/${s.ref.file}` : '');
  const decode = (ref: NonNullable<Scene['ref']>) => api.read(ref.collection, ref.file).then(b => createImageBitmap(new Blob([b as BlobPart]))).catch(() => null);
  const pic = async (s: Scene | undefined): Promise<ImageBitmap | null> => {
    if (!s?.ref || (closed && !exporting)) return null;
    const key = keyOf(s);
    /* an export runs on a copy made before this picture was saved: it still asks for it by its old name */
    if (livePic && (key === liveKey || s.ref.file === LIVE)) return livePic;
    let p = cache.get(key);
    if (p) cache.delete(key);
    else p = decode(s.ref);
    cache.set(key, p);
    trim();
    return p;
  };
  /* everything that draws a picture draws it as soon as its promise is done, so an evicted one is closed a task later */
  const trim = () => {
    if (cache.size <= KEEP) return;
    const near = new Set([cur - 1, cur, cur + 1].map(i => keyOf(st.scenes[i])));
    for (const [k, p] of cache) {
      if (cache.size <= KEEP) break;
      if (near.has(k)) continue;
      cache.delete(k);
      void p.then(b => { if (b) setTimeout(() => b.close(), 0); });
    }
  };
  /* pictures replaced or closed while a video is made or played are freed when it ends, not while it draws them */
  let retired: ImageBitmap[] = [], closed = false;
  const busyDrawing = () => playing || exporting;
  const release = (b: ImageBitmap | null) => { if (!b) return; if (busyDrawing()) retired.push(b); else b.close(); };
  const freeAll = () => {
    cache.forEach(p => void p.then(release));
    cache.clear(); release(livePic); livePic = null;
  };
  const settle = () => {
    if (busyDrawing()) return;
    retired.forEach(b => b.close()); retired = [];
    if (closed) freeAll();
  };
  const picAt = (i: number) => pic(st.scenes[i]);

  main.innerHTML = `<div class="sy">
    <div class="sy-top row">${onPic ? `<button class="btn ghost" data-a="back" title="Back" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>${modeSwitch('story')}` : ''}<b class="sy-title">${esc(st.title)}</b><button class="btn ghost" data-a="rename" title="Rename" aria-label="Rename">${icons.rename}</button><span class="spacer"></span>
      <button class="btn ghost" data-a="undo" title="Undo (Ctrl+Z)" aria-label="Undo (Ctrl+Z)">${icons.undo}</button><button class="btn ghost" data-a="redo" title="Redo (Ctrl+Y)" aria-label="Redo (Ctrl+Y)">${icons.redo}</button>
      <select data-a="size" aria-label="Video size"><option value="1080p" ${st.size === '1080p' ? 'selected' : ''}>1080p</option><option value="720p" ${st.size === '720p' ? 'selected' : ''}>720p</option></select>
      <select data-a="theme" aria-label="Theme"><option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light</option></select>
      <button class="btn" data-a="play">${icons.play} Play</button>
      <select data-a="export" data-menu aria-label="Export"><option value="">Export…</option><option value="mp4">Video (MP4)</option><option value="gif">GIF</option><option value="board">Storyboard picture</option><option value="html">Web page</option><option value="frames">Picture frames (zip)</option><option value="srt">Subtitles (.srt)</option></select>
      <button class="btn ${st.hide === false ? '' : 'on'}" data-a="hide" aria-pressed="${st.hide !== false}" title="Black out IPs, emails, card numbers, passwords and QR codes in what you export">${icons.lock} <span class="wd">Hide private info</span></button>
      <button class="btn" data-a="voice" title="Add a voiceover (MP3, WAV, M4A)">${icons.voice} <span class="wd">${st.voice ? 'Voice ✓' : 'Voice file'}</span></button>
      <button class="btn primary" data-a="save">${icons.save} Save</button></div>
    <div class="sy-body">
      <div class="sy-list"><div class="sy-scenes"></div>
        <div class="row" style="padding:8px;gap:4px"><button class="btn" data-a="addpic">${icons.plus} Pictures</button><button class="btn" data-a="addtext">${icons.text} Text</button></div></div>
      <div class="sy-mid">
        <div class="sy-modes row">${([['from', 'Start view'], ['to', 'End view'], ['arrow', 'Arrow', icons.arrow], ['box', 'Box', icons.box], ['marker', 'Highlight', icons.marker], ['pen', 'Path', icons.pen], ['num', 'Step', icons.num]] as [Mode, string, string?][])
          .map(([m, l, ic]) => `<button class="chip" data-m="${m}" aria-pressed="${m === 'from'}"${ic ? ` title="${l}" aria-label="${l}"` : ''}>${ic ?? l}</button>`).join('')}
          <span class="spacer"></span><span class="sy-cols row">${COLORS.map((c, i) => `<button class="chip ${i ? '' : 'on'}" data-c="${c}" aria-pressed="${!i}" title="${COLOR_NAMES[i]}" aria-label="${COLOR_NAMES[i]}" style="padding:4px 8px"><span class="sy-sw" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${c}"></span></button>`).join('')}</span>
          <button class="chip" data-a="undomark" title="Remove the last mark" aria-label="Remove the last mark">${icons.undo}</button><label class="row" title="Show the scene before, faintly"><input type="checkbox" data-a="onion"> Show previous scene</label></div>
        <div class="sy-stage"><canvas class="sy-cv" tabindex="0" role="application" aria-label="Scene. Enter adds the chosen mark, arrows move it or the view, Ctrl+arrows size it, Delete removes the last mark."></canvas></div>
        <input type="range" class="sy-scrub" min="0" max="1000" value="0" title="Drag to look through the story" aria-label="Look through the story">
        <div class="sy-time"></div>
      </div>
      <div class="sy-props"></div>
    </div></div>`;
  const cv = main.querySelector<HTMLCanvasElement>('.sy-cv')!, g = cv.getContext('2d')!;
  const stage = main.querySelector<HTMLElement>('.sy-stage')!;
  const scrub = main.querySelector<HTMLInputElement>('.sy-scrub')!;
  /** Where the picked scene is shown: 0 its start, 1 its end, where its picture, views and marks are changed. */
  let moment = 1;
  /** Shows that moment; the bar runs over the whole story, as the blocks under it do. */
  function setMoment(t: number): void {
    moment = t;
    const before = st.scenes.slice(0, cur).reduce((a, s) => a + s.seconds, 0), total = Math.max(0.1, totalSeconds(st));
    scrub.value = String(Math.round(((before + Math.min(t, 0.98) * (st.scenes[cur]?.seconds ?? 0)) / total) * 1000));
  }
  const props = main.querySelector<HTMLElement>('.sy-props')!;
  const list = main.querySelector<HTMLElement>('.sy-scenes')!;

  /* ---------- the picture with its views and marks (editing), or the scene as it plays (scrubbing) ---------- */
  let fit = { k: 1, dx: 0, dy: 0 };
  /* where the picture sits on the stage when it is edited; set before a mark is placed, also when a preview was shown */
  const fitTo = (img: ImageBitmap) => {
    const r = stage.getBoundingClientRect();
    const k = Math.min((r.width - 20) / img.width, (r.height - 20) / img.height);
    return (fit = { k, dx: (r.width - img.width * k) / 2, dy: (r.height - img.height * k) / 2 });
  };
  /* the mark last drawn or clicked: Delete and the arrows are for it */
  let chosen: Mark | null = null, carry: { was: Mark; from: [number, number] } | null = null;
  const swapMark = (s: Scene, to: Mark) => { const i = s.marks.indexOf(chosen!); if (i >= 0) s.marks[i] = chosen = to; };
  let live: Mark | null = null, dragView: { a: [number, number] } | null = null, tempView: View | null = null;
  /* many moves in one frame make one paint */
  /* callers that wait for a paint get the one already on its way, not a promise that is done before it is drawn */
  let painting: Promise<void> | null = null;
  function paint(): Promise<void> {
    return painting ??= new Promise(res => requestAnimationFrame(() => { painting = null; void paintNow().finally(res); }));
  }
  async function paintNow(): Promise<void> {
    const r = stage.getBoundingClientRect();
    /* the canvas is resized only when the stage changed size; resizing it on every move would reallocate it */
    const pw = Math.round(r.width * devicePixelRatio), ph = Math.round(r.height * devicePixelRatio);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`; }
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const s = st.scenes[cur];
    if (!s) { g.fillStyle = getComputedStyle(cv).color; g.font = '15px "Segoe UI"'; g.textAlign = 'center'; g.fillText('Add pictures or text to start.', r.width / 2, r.height / 2); return; }
    const t = moment;
    const img = await pic(s);
    /* the story closed while the picture was read: its pictures are freed */
    if (closed || (img && !img.width)) return;
    if (s.kind === 'text' || !img || t < 1) {
      /* the scene as it will play, at the scrubbed moment */
      const W = r.width, H = (r.width * 9) / 16 > r.height ? r.height : (r.width * 9) / 16, w2 = (H * 16) / 9;
      g.save(); g.translate((r.width - w2) / 2, (r.height - H) / 2);
      drawScene(g, s, w2, H, st.theme, t, img);
      g.restore(); void W;
      return;
    }
    const { k } = fitTo(img);
    g.save(); g.translate(fit.dx, fit.dy); g.scale(k, k);
    if (onion && cur > 0) {
      const prev = await pic(st.scenes[cur - 1]);
      if (closed || !img.width) { g.restore(); return; }
      if (prev?.width) { g.globalAlpha = 0.25; g.drawImage(prev, 0, 0, img.width, img.height); g.globalAlpha = 1; }
    }
    g.globalAlpha = onion && cur > 0 ? 0.85 : 1;
    g.drawImage(img, 0, 0);
    g.globalAlpha = 1;
    drawMarks(g, live ? [...s.marks, live] : s.marks, weight(img.width, img.height), img);
    if (s.cursor) drawCursorRing(g as unknown as OffscreenCanvasRenderingContext2D, s.cursor[0], s.cursor[1], weight(img.width, img.height));
    const on = !live && chosen && s.marks.includes(chosen) ? markBox(chosen, weight(img.width, img.height)) : null, by = 6 / k;
    if (on) { g.setLineDash([4 / k, 3 / k]); g.strokeStyle = accentColor(); g.lineWidth = 1.5 / k; g.strokeRect(on.x - by, on.y - by, on.w + 2 * by, on.h + 2 * by); }
    const vr = (v: View, c: string, dash: number[]) => { g.setLineDash(dash.map(d => d / k)); g.strokeStyle = c; g.lineWidth = 3 / k; g.strokeRect(v.x * img.width, v.y * img.height, v.w * img.width, v.h * img.height); };
    vr(mode === 'from' && tempView ? tempView : s.from, accentColor(), [8, 6]);
    vr(mode === 'to' && tempView ? tempView : s.to, '#30a46c', []);
    g.setLineDash([]);
    g.restore();
    g.fillStyle = 'rgba(20,22,36,.8)'; g.fillRect(8, 8, 220, 24);
    g.fillStyle = '#fff'; g.font = '12px "Segoe UI"'; g.textAlign = 'left';
    g.fillText('Dashed: start view · solid: end view', 16, 24);
  }
  const toPic = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - fit.dx) / fit.k, (e.clientY - r.top - fit.dy) / fit.k] as [number, number]; };
  cv.addEventListener('pointerdown', async e => {
    if (dragView || live || carry || playing) return;
    cv.setPointerCapture(e.pointerId);
    const s = st.scenes[cur]; const img = await pic(s);
    if (!s || !img || playing) return;
    setMoment(1);
    fitTo(img);
    const p = toPic(e);
    if (mode === 'from' || mode === 'to') { dragView = { a: p }; return; }
    /* pressed on a mark: that one is picked and moves with the mouse */
    const lw = weight(img.width, img.height), old = s.marks.findLast(m => hit(m, p[0], p[1], lw));
    if (old) { chosen = old; carry = { was: old, from: p }; void paint(); return; }
    if (mode === 'num') { s.marks.push(chosen = { t: 'num', color, x: p[0], y: p[1], x2: p[0], y2: p[1], n: Math.max(0, ...s.marks.map(m => (m.t === 'num' ? m.n ?? 0 : 0))) + 1 }); void paint(); return; }
    markFrom = p[1];
    live = { t: mode, color: mode === 'marker' ? MARKER : color, x: p[0], y: p[1], x2: p[0], y2: p[1], pts: mode === 'pen' ? [p] : undefined };
  });
  cv.addEventListener('pointermove', async e => {
    const s = st.scenes[cur]; const img = await pic(s);
    if (!img) return;
    const p = toPic(e);
    if (dragView) {
      /* views keep the video's 16:9 shape so the camera never stretches the picture */
      const ar = (16 / 9) * (img.height / img.width);
      let w = Math.abs(p[0] - dragView.a[0]) / img.width; let h = w / ar;
      w = Math.min(1, Math.max(0.05, w)); h = Math.min(1, w / ar);
      const x = Math.max(0, Math.min(1 - w, Math.min(dragView.a[0], p[0]) / img.width)), y = Math.max(0, Math.min(1 - h, Math.min(dragView.a[1], p[1]) / img.height));
      tempView = { x, y, w, h }; void paint(); return;
    }
    if (carry) { swapMark(s, shifted(carry.was, p[0] - carry.from[0], p[1] - carry.from[1])); void paint(); return; }
    if (live) { live.x2 = p[0]; live.y2 = p[1]; lineHigh(live, live.t === 'marker' ? markFrom : live.y, weight(img.width, img.height)); if (live.pts) live.pts.push(p); void paint(); }
  });
  const end = (e: PointerEvent) => {
    const s = st.scenes[cur];
    const keep = e.type === 'pointerup';
    if (keep && dragView && tempView && s) { if (mode === 'from') s.from = tempView; else s.to = tempView; }
    else if (keep && dragView && s) { if (mode === 'from') s.from = { ...FULL }; else s.to = { ...FULL }; }
    if (keep && live && s && (Math.hypot(live.x2 - live.x, live.y2 - live.y) > 3 || (live.pts?.length ?? 0) > 2)) s.marks.push(chosen = live);
    carry = null; dragView = null; tempView = null; live = null;
    void paint(); renderList();
  };
  cv.addEventListener('pointerup', end);
  /* without a mouse, as in Edit: Enter puts the chosen mark in the middle; the arrows move it, or the start or end view */
  cv.addEventListener('keydown', async e => {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, s = st.scenes[cur];
    if (!(dx || dy || e.key === 'Enter' || e.key === 'Delete') || !s || s.kind !== 'picture' || playing || live || dragView) return;
    e.preventDefault(); e.stopPropagation();
    const img = await pic(s);
    if (!img || closed) return;
    setMoment(1);
    const step = e.shiftKey ? 0.05 : 0.01, W = img.width, H = img.height, view = mode === 'from' || mode === 'to';
    if (view && (dx || dy)) {
      /* the view keeps the video's shape, so one size changes both */
      const v = s[mode as 'from' | 'to'], ar = (16 / 9) * (H / W), w = Math.max(0.05, Math.min(1, 1 / ar, v.w + (e.ctrlKey ? (dx || dy) * step : 0))), h = Math.min(1, w * ar);
      s[mode as 'from' | 'to'] = { w, h, x: Math.max(0, Math.min(1 - w, v.x + (e.ctrlKey ? 0 : dx * step))), y: Math.max(0, Math.min(1 - h, v.y + (e.ctrlKey ? 0 : dy * step))) };
    } else if (e.key === 'Enter' && view) s[mode as 'from' | 'to'] = { ...FULL };
    else if (e.key === 'Enter') {
      const w = W / 10, h = H / 10, flat = mode === 'num', m: Mark = { t: mode as Mark['t'], color: mode === 'marker' ? MARKER : color, x: flat ? W / 2 : W / 2 - w, y: flat ? H / 2 : H / 2 - h, x2: flat ? W / 2 : W / 2 + w, y2: flat ? H / 2 : H / 2 + h };
      if (flat) m.n = s.marks.filter(q => q.t === 'num').length + 1;
      if (mode === 'pen') m.pts = [[m.x, H / 2], [m.x2, H / 2]];
      s.marks.push(chosen = m);
    } else if (e.key === 'Delete') { const i = chosen ? s.marks.indexOf(chosen) : -1; s.marks.splice(i < 0 ? s.marks.length - 1 : i, 1); chosen = null; }
    else if (s.marks.length) {
      const m = chosen && s.marks.includes(chosen) ? chosen : (chosen = s.marks.at(-1)!), a = dx * step * W, b = dy * step * H;
      swapMark(s, e.ctrlKey && !m.pts && m.t !== 'num' ? { ...m, x2: m.x2 + a, y2: m.y2 + b } : shifted(m, a, b));
    }
    void paint(); renderList();
    announce(view ? `${mode === 'from' ? 'Start' : 'End'} view ${Math.round(s[mode as 'from' | 'to'].w * 100)}% of the picture` : `${s.marks.length} mark${s.marks.length === 1 ? '' : 's'}`);
  });
  cv.addEventListener('pointercancel', end);

  /* ---------- scene list and properties ---------- */
  /* a picture deleted or moved outside the story: said in the list, not just an empty frame */
  const itemHtml = (s: Scene, i: number, miss: boolean) => `<div class="sy-item ${i === cur ? 'on' : ''}" data-i="${i}" draggable="true" tabindex="0" role="button" aria-current="${i === cur}" aria-label="Scene ${i + 1}">
      <canvas width="160" height="90"></canvas><span>${i + 1}. ${esc(s.kind === 'text' ? s.title || 'Text' : s.caption || (s.ref?.file === LIVE ? 'This picture' : s.ref?.file.replace(/\.[a-z0-9]+$/i, '')) || '')}${miss ? ' <b class="sy-miss">· Picture missing</b>' : ''}</span><em>${s.seconds}s</em></div>`;
  /* each scene's list item and small picture, kept between renders: only an item whose text changed is rebuilt (its
     small picture moves into it), and a small picture is drawn again only when what it shows changed */
  type Entry = { el: HTMLElement; html: string; look: string; drawn: string; want: string; miss: boolean };
  let entries = new Map<string, Entry>();
  let liveGen = 0;
  const lookOf = (s: Scene) => JSON.stringify([s.kind, s.ref, s.title, s.caption, s.from, s.to, s.marks, s.cursor, st.theme, s.ref?.file === LIVE || keyOf(s) === liveKey ? liveGen : 0]);
  /* small pictures are drawn two at a time, each from a full picture freed straight after */
  const thumbJobs: (() => Promise<void>)[] = [];
  let thumbsRunning = 0;
  const pump = () => {
    while (thumbsRunning < 2 && thumbJobs.length && !closed) {
      const job = thumbJobs.shift()!; thumbsRunning++;
      void job().catch(() => undefined).finally(() => { thumbsRunning--; pump(); });
    }
  };
  const drawThumb = (e: Entry, s: Scene, look: string) => async () => {
    const c = e.el.querySelector('canvas');
    if (closed || !c?.isConnected || e.look !== look) return;
    const key = keyOf(s), cached = cache.get(key);
    const own = s.kind === 'picture' && !!s.ref && !(livePic && key === liveKey) && !cached;
    const img = s.kind !== 'picture' || !s.ref ? null : livePic && key === liveKey ? livePic : await (cached ?? decode(s.ref));
    try {
      /* the story closed or the scene changed while the picture was read */
      if (closed || !c.isConnected || e.look !== look || (img && !img.width)) return;
      drawScene(c.getContext('2d')!, s, 160, 90, st.theme, 1, img);
      e.drawn = look;
      if (s.kind === 'picture' && !img && !e.miss) { e.miss = true; renderList(); }
    } finally { if (own) img?.close(); }
  };
  function renderList(): void {
    if (playing && !st.scenes.length) { playing = false; playBtn.innerHTML = `${icons.play} Play`; }
    if (!st.scenes.length) {
      entries = new Map();
      list.innerHTML = '<p class="sub" style="padding:10px">No scenes yet.</p>';
      return renderProps();
    }
    const next = new Map<string, Entry>(), els: HTMLElement[] = [];
    st.scenes.forEach((s, i) => {
      let id = s.id;
      while (next.has(id)) id += '+';
      let e = entries.get(id);
      const look = lookOf(s);
      if (e && e.look !== look) e.miss = false;
      const html = itemHtml(s, i, !!e?.miss);
      if (!e || e.html !== html) {
        const t = document.createElement('template');
        t.innerHTML = html.trim();
        const el = t.content.firstElementChild as HTMLElement;
        /* the small picture already drawn moves into the new item */
        if (e) { el.querySelector('canvas')!.replaceWith(e.el.querySelector('canvas')!); if (e.el.isConnected) e.el.replaceWith(el); }
        e = { el, html, look: e?.look ?? '', drawn: e?.drawn ?? '', want: e?.want ?? '', miss: !!e?.miss };
      }
      e.look = look;
      if (e.drawn !== look && e.want !== look) { e.want = look; thumbJobs.push(drawThumb(e, s, look)); }
      next.set(id, e); els.push(e.el);
    });
    entries = next;
    /* only a change in order (or in which scenes there are) puts the items in again */
    const now = list.children;
    if (now.length !== els.length || els.some((el, i) => now[i] !== el)) list.replaceChildren(...els);
    pump();
    renderProps();
  }
  function renderTimeline(): void {
    const el = main.querySelector<HTMLElement>('.sy-time')!, total = Math.max(0.1, totalSeconds(st));
    el.innerHTML = st.scenes.map((s, i) => `<button data-ti="${i}" class="${i === cur ? 'on' : ''}" style="flex:${s.seconds};min-width:24px" title="${i + 1}: ${s.seconds}s">${i + 1}</button>`).join('')
      + (st.voice ? `<i title="Voiceover: ${esc(st.voice.name)}"></i>` : '');
    void total;
  }
  /* undo: the scenes as they were before each change (a few kB each; pictures are only named in them) */
  const undone: string[] = [], redone: string[] = [];
  const asNow = () => JSON.stringify({ scenes: st.scenes, title: st.title, theme: st.theme, size: st.size });
  let before: string | null = null;
  function keepStep(): void {
    const now = asNow();
    if (before !== null && now !== before) { undone.push(before); redone.length = 0; if (undone.length > 200) undone.shift(); }
    before = now; undoButtons();
  }
  function undoButtons(): void {
    main.querySelector<HTMLButtonElement>('[data-a="undo"]')!.disabled = !undone.length;
    main.querySelector<HTMLButtonElement>('[data-a="redo"]')!.disabled = !redone.length;
  }
  function takeBack(from: string[], to: string[]): void {
    if (playing) return;
    /* a caption being typed is a step of its own */
    keepStep();
    const s = from.pop();
    if (!s) return;
    to.push(before!); before = s;
    Object.assign(st, JSON.parse(s));
    cur = Math.max(0, Math.min(cur, st.scenes.length - 1)); setMoment(1);
    main.querySelector('.sy-title')!.textContent = st.title;
    main.querySelector<HTMLSelectElement>('[data-a="theme"]')!.value = st.theme;
    main.querySelector<HTMLSelectElement>('[data-a="size"]')!.value = st.size;
    renderList(); void paint();
  }
  function renderProps(): void {
    keepStep();
    keepFocus(props, propsNow);
  }
  function propsNow(): void {
    renderTimeline();
    main.querySelectorAll<HTMLButtonElement>('.sy-top [data-a="play"], .sy-top [data-a="export"], .sy-top [data-a="save"]').forEach(b => { b.disabled = !st.scenes.length && (b.dataset.a !== 'save' || !where); });
    const s = st.scenes[cur];
    /* a text card has no picture to mark or to move over */
    main.querySelectorAll<HTMLButtonElement>('[data-m], .sy-modes [data-c], [data-a="undomark"]').forEach(b => { b.disabled = s?.kind !== 'picture'; });
    if (!s) { props.innerHTML = `<p class="sub">Total ${totalSeconds(st).toFixed(1)} s</p>`; return; }
    props.innerHTML = `<h3>Scene ${cur + 1}</h3>
      ${s.kind === 'text' ? `<label>Title<input type="text" data-p="title" value="${esc(s.title)}"></label>` : ''}
      <label>Caption<textarea rows="3" data-p="caption" placeholder="Typed in at the bottom">${esc(s.caption)}</textarea></label>
      <label>Seconds <input type="range" min="0.5" max="60" step="0.5" value="${s.seconds}" data-p="seconds"> <input type="number" min="0.5" max="60" step="0.1" value="${s.seconds}" data-p="secs" aria-label="Seconds" style="width:68px"></label>
      <label>Into the next scene <select data-p="trans">${([['fade', 'Fade'], ['slide', 'Slide'], ['cut', 'Cut']] as [Transition, string][]).map(([v, l]) => `<option value="${v}" ${(s.trans ?? 'fade') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Camera moves <select data-p="ease">${([['ease', 'Smooth'], ['linear', 'Steady'], ['in', 'Speeds up'], ['out', 'Slows down']] as [Ease, string][]).map(([v, l]) => `<option value="${v}" ${s.ease === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${s.cursor !== undefined ? `<label class="row"><input type="checkbox" data-p="cursor" ${s.cursor ? 'checked' : ''}> Mouse ring</label>` : ''}
      <div class="row"><button class="btn" data-s="up" aria-label="Move scene up" title="Move scene up">↑</button><button class="btn" data-s="down" aria-label="Move scene down" title="Move scene down">↓</button><button class="btn" data-s="dup">Copy</button><button class="btn" data-s="resetview">Full view</button><button class="btn danger" data-s="del" aria-label="Delete scene" title="Delete scene">${icons.trash}</button></div>
      <p class="sub">${s.marks.length} mark${s.marks.length === 1 ? '' : 's'} · total ${totalSeconds(st).toFixed(1)} s</p>`;
  }
  let savedCursor = new Map<string, [number, number]>();
  props.addEventListener('input', e => {
    const t = e.target as HTMLInputElement, s = st.scenes[cur];
    if (!s) return;
    if (t.dataset.p === 'caption') s.caption = t.value;
    if (t.dataset.p === 'title') s.title = t.value;
    if (t.dataset.p === 'seconds') { s.seconds = Number(t.value); (t.nextElementSibling as HTMLInputElement).value = t.value; }
    if (t.dataset.p === 'secs' && Number(t.value) >= 0.5 && Number(t.value) <= 60) s.seconds = Math.round(Number(t.value) * 10) / 10;
    if (t.dataset.p === 'ease') s.ease = t.value as Ease;
    if (t.dataset.p === 'trans') s.trans = t.value as Transition;
    if (t.dataset.p === 'cursor') { if (t.checked) s.cursor = savedCursor.get(s.id) ?? s.cursor ?? null; else { if (s.cursor) savedCursor.set(s.id, s.cursor); s.cursor = null; } }
    void paint();
  });
  props.addEventListener('change', e => {
    const t = e.target as HTMLInputElement, s = st.scenes[cur];
    /* past the limits: the nearest one, not what was typed on the way */
    if (t.dataset.p === 'secs' && s) { s.seconds = Math.round(Math.min(60, Math.max(0.5, Number(t.value) || s.seconds)) * 10) / 10; t.value = String(s.seconds); (t.previousElementSibling as HTMLInputElement).value = t.value; void paint(); }
    renderList();
  });
  props.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-s]')?.dataset.s, s = st.scenes[cur];
    if (!a || !s) return;
    if (a === 'up' && cur > 0) { [st.scenes[cur - 1], st.scenes[cur]] = [st.scenes[cur], st.scenes[cur - 1]]; cur--; }
    if (a === 'down' && cur < st.scenes.length - 1) { [st.scenes[cur + 1], st.scenes[cur]] = [st.scenes[cur], st.scenes[cur + 1]]; cur++; }
    if (a === 'dup' && room(1)) { st.scenes.splice(cur + 1, 0, { ...JSON.parse(JSON.stringify(s)), id: sid() }); cur++; }
    if (a === 'resetview') { s.from = { ...FULL }; s.to = { ...FULL }; }
    if (a === 'del') { st.scenes.splice(cur, 1); cur = Math.max(0, cur - 1); }
    if (a !== 'resetview') setMoment(1);
    renderList(); void paint();
  });
  main.querySelector('.sy-time')!.addEventListener('click', e => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-ti]')?.dataset.ti;
    if (i !== undefined) { cur = Number(i); setMoment(0); renderList(); void paint(); }
  });
  const pickScene = (i: number, focus = false) => {
    cur = i; setMoment(1); renderList(); void paint();
    if (focus) list.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus();
  };
  list.addEventListener('click', e => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
    if (i !== undefined) pickScene(Number(i));
  });
  /* the scene list by keyboard: Enter or Space picks, Up and Down move between scenes, Alt+Up/Down reorders, Delete removes */
  list.addEventListener('keydown', e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!el) return;
    const i = Number(el.dataset.i);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return pickScene(i, true); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j < 0 || j >= st.scenes.length) return;
      if (e.altKey) { [st.scenes[i], st.scenes[j]] = [st.scenes[j], st.scenes[i]]; }
      return pickScene(j, true);
    }
    if (e.key === 'Delete') { e.preventDefault(); st.scenes.splice(i, 1); pickScene(Math.max(0, Math.min(i, st.scenes.length - 1)), true); }
  });
  let dragI = -1;
  list.addEventListener('dragstart', e => { dragI = Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i ?? -1); });
  list.addEventListener('dragend', () => { dragI = -1; });
  list.addEventListener('dragover', e => e.preventDefault());
  list.addEventListener('drop', e => {
    const to = Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
    const from = dragI; dragI = -1;
    if (hasFiles(e) || from < 0 || to < 0 || from === to) return;
    e.preventDefault();
    const [s] = st.scenes.splice(from, 1); st.scenes.splice(to, 0, s); cur = to; setMoment(1); renderList(); void paint();
  });

  /* pictures dropped from Explorer join the story's collection (or the active one) and become scenes at the end */
  const root = main.querySelector<HTMLElement>('.sy')!;
  root.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  root.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const files = droppedFiles(e);
    const coll = where?.collection || (await api.info()).active;
    const got = await importDropped(files, coll);
    if (!got.length) return;
    for (const it of got.slice(0, room(got.length))) st.scenes.push({ id: sid(), kind: 'picture', ref: { collection: coll, file: it.file }, title: '', caption: '', seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });
    cur = Math.max(0, st.scenes.length - got.length); setMoment(1);
    renderList(); void paint();
    /* when some files were left out, their message stays instead */
    if (got.length === files.length) toast(`${got.length} scene${got.length === 1 ? '' : 's'} added`);
  });

  /* ---------- adding scenes ---------- */
  /* the picker needs live content, so it is built by hand instead of through dialog() */
  let picking = false;
  async function pickPictures(): Promise<void> {
    /* a double-click opens it once */
    if (picking) return;
    picking = true;
    try { await picker(); } finally { picking = false; }
  }
  async function picker(): Promise<void> {
    const got = await pickFromCollect();
    if (!got) return;
    const { coll, items } = got;
    const guide = await guideOf(coll);
    for (const it of items.slice(0, room(items.length))) {
      st.scenes.push({ id: sid(), kind: 'picture', ref: { collection: coll, file: it.file }, title: '', caption: it.caption.split('\n')[0] ?? '', seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [], cursor: clickIn(guide, it) ?? undefined });
    }
    cur = Math.max(0, st.scenes.length - items.length); setMoment(1);
    renderList(); void paint();
  }

  /* ---------- playing ---------- */
  let playing = false;
  /* each Play gets its own number: a loop from an earlier Play (stopped, then started again) ends at its next frame */
  let playId = 0;
  const playBtn = main.querySelector<HTMLElement>('[data-a="play"]')!;
  async function play(): Promise<void> {
    if (playing) { playing = false; playBtn.innerHTML = `${icons.play} Play`; return; }
    playing = true;
    const me = ++playId;
    playBtn.innerHTML = `${icons.stop} Stop`; const wasAt = cur; let shown = -1, ended = false;
    (document.activeElement as HTMLElement | null)?.closest('.sy-props') && (document.activeElement as HTMLElement).blur();
    const r = stage.getBoundingClientRect();
    const H = Math.min(r.height, (r.width * 9) / 16), W = (H * 16) / 9;
    /* what the export hides is hidden here too. Read once for the same pictures */
    let safe: Awaited<ReturnType<typeof hidePrivate>> | null = null;
    if (st.hide !== false && st.scenes.some(s => s.kind === 'picture')) {
      const off = () => !playing || me !== playId || closed || !st.scenes.length;
      const of = JSON.stringify([st.scenes.map(s => s.ref), liveGen, settings.mcp_words]);
      try {
        if (hiddenOf !== of) { hiddenBoxes = undefined; safe = await hidePrivate(structuredClone(st), true, undefined, off); if (!off()) { hiddenBoxes = safe.found; hiddenOf = of; } }
        else safe = await hidePrivate(structuredClone(st), true, hiddenBoxes);
        document.querySelectorAll('.toast').forEach(t => { if (t.textContent?.startsWith('Checking for')) t.remove(); });
      } catch (e) { toast(errText(e), true); }
      if (!playing || me !== playId || closed) { safe?.free(); if (me === playId && !closed) { playing = false; playBtn.innerHTML = `${icons.play} Play`; } return; }
    }
    const start = performance.now();
    const audio = st.voice ? new Audio(st.voice.data) : null;
    void audio?.play().catch(() => undefined);
    try {
      /* switching to Edit or Draw stops it (and the voiceover); scenes changed while it plays are followed each frame */
      while (playing && me === playId && isShown(cv) && st.scenes.length) {
        const t = (performance.now() - start) / 1000;
        if (t >= totalSeconds(st)) { ended = true; break; }
        let acc = 0, i = 0;
        while (i < st.scenes.length - 1 && t >= acc + st.scenes[i].seconds) acc += st.scenes[i++].seconds;
        /* the list, the timeline and the slider follow what plays */
        if (i !== shown) { shown = cur = i; renderList(); }
        setMoment(Math.min(1, (t - acc) / st.scenes[i].seconds));
        g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
        g.clearRect(0, 0, r.width, r.height);
        g.translate((r.width - W) / 2, (r.height - H) / 2);
        await drawAt(g, st, i, t - acc, W, H, k => (safe ? safe.pic(st.scenes[k]) : picAt(k)));
        await new Promise(requestAnimationFrame);
      }
    } finally {
      audio?.pause();
      /* a newer Play is running: it owns the button and the picture */
      if (me === playId) {
        playing = false;
        playBtn.innerHTML = `${icons.play} Play`;
        /* played to its end: back to the scene it started from. Stopped: at the scene it stopped at */
        if (ended) cur = Math.min(wasAt, Math.max(0, st.scenes.length - 1));
        setMoment(1);
        if (!closed) renderList();
        safe?.free();
        settle();
        if (!closed) void paint();
      }
    }
  }

  /* ---------- export and save ---------- */
  /** Reads every picture first, takes what is private out of this copy's words, and gives the pictures with it covered.
   *  Only a few covered pictures are kept at once. */
  let hiddenOf = '', hiddenBoxes: Map<string, import('../core/blackout').Found[]> | undefined;
  async function hidePrivate(now: Story, read: boolean, known?: typeof hiddenBoxes, stop: () => boolean = () => false, asking = false) {
    const { privateFinder, coverThese, wordCleaner } = await import('../core/blackout');
    const found = known ?? new Map<string, import('../core/blackout').Found[]>();
    let count = 0;
    const hid = new Set<string>(), done = new Map<string, Promise<ImageBitmap>>();
    const sheet = (b: ImageBitmap) => { const c = new OffscreenCanvas(b.width, b.height); c.getContext('2d')!.drawImage(b, 0, 0); return c; };
    const each = new Map(now.scenes.filter(s => read && s.kind === 'picture' && s.ref).map(s => [keyOf(s), s]));
    if (each.size && !known) {
      const find = await privateFinder(settings);
      const guides = new Map<string, Guide>(), lists = new Map<string, Item[]>();
      let n = 0;
      for (const [k, s] of each) {
        if (stop()) break;
        toast(`Checking for private details ${++n} of ${each.size}…`);
        const b = await pic(s);
        if (!b) continue;
        const f = await find(sheet(b));
        f.forEach(x => x.text && hid.add(x.text));
        /* a black-out drawn on this picture in Tutorial covers it here too */
        const r = s.ref!;
        if (r.collection && !guides.has(r.collection)) { guides.set(r.collection, await guideOf(r.collection)); lists.set(r.collection, (await api.items(r.collection).catch(() => null))?.items ?? []); }
        const it = lists.get(r.collection)?.find(x => x.file === r.file);
        if (it && asking && !await staleOk(guides.get(r.collection)!, [it])) throw new Error('cancelled');
        if (it) f.push(...(boxesIn(guides.get(r.collection)!, it) ?? []).map(([x, y, w, h]) => ({ x, y, w, h })));
        count += f.length;
        if (f.length) found.set(k, f);
      }
    }
    const clean = await wordCleaner(hid, settings);
    now.title = clean(now.title);
    for (const s of now.scenes) { s.title = clean(s.title); s.caption = clean(s.caption); for (const m of s.marks) if (m.text) m.text = clean(m.text); }
    const close = (p: Promise<ImageBitmap>) => void p.then(b => setTimeout(() => b.close(), 0), () => undefined);
    return {
      count, found, clean,
      pic: async (s: Scene | undefined): Promise<ImageBitmap | null> => {
        const k = keyOf(s), f = found.get(k);
        if (!f) return pic(s);
        let p = done.get(k);
        if (p) done.delete(k);
        else {
          const b = await pic(s);
          if (!b) return null;
          const c = sheet(b);
          p = coverThese(c, f).then(() => createImageBitmap(c));
        }
        done.set(k, p);
        if (done.size > 3) { const [old, q] = done.entries().next().value!; done.delete(old); close(q); }
        return p;
      },
      free: () => { done.forEach(close); done.clear(); },
    };
  }
  const exportAs = (kind: string) => job(() => makeFile(kind));
  async function makeFile(kind: string): Promise<void> {
    if (!st.scenes.length) return toast('Add a scene first.');
    let name = where?.label ?? st.title;
    if (kind === 'srt' && !toSrt(st).trim()) return toast('No captions to export.');
    if (exporting) return toast('An export is still running');
    let covered: { free: () => void } | null = null;
    /* pictures are still read when the page is left while it runs */
    exporting = true;
    try {
      /* scenes whose picture is gone would export as empty frames: said until the person exports anyway */
      if (kind !== 'srt' && !warnedMissing) {
        /* one at a time: only a few full pictures are kept at once */
        let gone = 0;
        for (const s of st.scenes) if (s.kind === 'picture' && !(await pic(s))) gone++;
        if (gone) {
          const d = await dialog('Picture missing', `<p style="margin:0">${gone} scene${gone === 1 ? ' has' : 's have'} no picture and will be empty.</p>`, [['', 'Cancel'], ['go', 'Export', 'primary']]);
          if (d?.value !== 'go') return;
          warnedMissing = true;
        }
      }
      /* the story as it is now: scenes changed or removed while it is made don't change it halfway */
      const now = structuredClone(st), safe = now.hide === false ? null : await hidePrivate(now, kind !== 'srt', undefined, undefined, true);
      const told = safe?.count ? `. ${safe.count} private detail${safe.count === 1 ? '' : 's'} blacked out` : '';
      if (safe) covered = safe;
      if (safe) name = fileBase(safe.clean(name), 'Story');
      const nowPic = (i: number) => (safe ? safe.pic(now.scenes[i]) : pic(now.scenes[i]));
      if (kind === 'html') { const p = await api.saveFile(await makeHtml(now, nowPic), `${name}.html`); if (p) toast(`Saved${told}`); return; }

      if (kind === 'srt') { const p = await api.saveFile(new TextEncoder().encode(toSrt(now)), `${name}.srt`); if (p) toast(`Saved${told}`); return; }
      if (kind === 'board') {
        const shots = [];
        for (const [i, s] of now.scenes.entries()) {
          const c = new OffscreenCanvas(1280, 720);
          drawScene(c.getContext('2d')!, s, 1280, 720, now.theme, 1, await nowPic(i));
          const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
          shots.push({ label: `${i + 1}. ${s.kind === 'text' ? s.title : s.caption.split('\n')[0]}`, caption: '', created: 0, sha256: '', w: 1280, h: 720, cursor: null, bytes });
        }
        const p = await api.saveFile(await toSheet(shots, 3, false, now.title), `${name} storyboard.png`); if (p) toast(`Saved${told}`); return;
      }
      let stop = false;
      /* a progress line of its own (.keep), so other messages do not remove it */
      const bar = document.createElement('div'); bar.className = 'toast keep'; bar.setAttribute('role', 'status');
      bar.innerHTML = `${kind === 'frames' ? 'Making frames' : kind === 'gif' ? 'Making the GIF' : 'Making the video'}… <span>0%</span> <button class="btn" style="padding:2px 8px">Stop</button>`;
      document.body.append(bar);
      bar.querySelector('button')!.onclick = () => { stop = true; };
      const prog = (f: number) => { bar.querySelector('span')!.textContent = `${Math.round(f * 100)}%`; };
      try {
        if (kind === 'frames') {
          const zip = await makeFrames(now, nowPic, 10, prog, () => stop);
          bar.remove();
          const p = await api.saveFile(zip, `${name} frames.zip`); if (p) toast(`Saved${told}`);
          return;
        }
        const out = kind === 'gif' ? await makeGif(now, nowPic, prog, () => stop) : await makeVideo(now, nowPic, prog, () => stop);
        bar.remove();
        const p = await api.saveFile(out.bytes, `${name}.${out.ext}`);
        if (p) toast(`Saved ${p.split(/[\\/]/).pop()}${told}`);
      } finally { bar.remove(); }
    } catch (e) { const m = errText(e); toast(m === 'cancelled' ? 'Stopped' : m, m !== 'cancelled'); }
    finally { covered?.free(); exporting = false; settle(); }
  }
  let exporting = false, saving = false, warnedMissing = false;
  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    try {
      /* a scene of the picture open in Edit points at its saved file, so the picture is saved first */
      if (onPic && st.scenes.some(x => x.ref?.file === LIVE || `${x.ref?.collection}/${x.ref?.file}` === liveKey)) {
        const at = await pictureForStory();
        for (const x of st.scenes) if (x.ref && (x.ref.file === LIVE || `${x.ref.collection}/${x.ref.file}` === liveKey)) x.ref = { ...at };
        liveKey = `${at.collection}/${at.file}`;
      }
      /* '@live' is never written into a saved story */
      const lost = dropLive(st);
      if (lost) { cur = Math.min(cur, Math.max(0, st.scenes.length - 1)); renderList(); void paint(); }
      /* nothing in it, and never saved: an empty file is no story */
      if (!where && !st.scenes.length) return void toast('Add a scene first.');
      let to = where;
      if (!to) {
        /* a first save takes a name not used yet in the collection: "Story", then "Story 2" … */
        /* beside its picture, when it was made from one */
        to = { collection: (onPic && st.scenes.find(x => x.ref)?.ref?.collection) || (await api.info()).active, label: st.title };
      }
      const json = JSON.stringify(st);
      /* the story is written first: if its poster cannot be made, the work is still kept */
      to = { collection: to.collection, label: await api.sceneWrite(to.collection, to.label, json, where ? undefined : 'next') };
      where = to;
      const c = new OffscreenCanvas(1280, 720);
      if (st.scenes[0]) drawScene(c.getContext('2d')!, st.scenes[0], 1280, 720, st.theme, 1, await picAt(0));
      const poster = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      const item = await api.saveNamed(to.collection, to.label, poster);
      if (item.label !== to.label) await api.sceneWrite(to.collection, item.label, json);
      where = { collection: to.collection, label: item.label };
      savedJson = json;
      if (!dirty()) void api.recoveryClear('story');
      toast(`Saved in ${where.collection}${lost ? `. ${lost} scene${lost === 1 ? '' : 's'} of an unsaved picture left out.` : ''}`, !!lost);
    } catch (e) { toast(errText(e), true); }
    finally { saving = false; }
  }

  main.querySelector('.sy')!.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.m) { mode = b.dataset.m as Mode; main.querySelectorAll<HTMLElement>('[data-m]').forEach(x => { x.classList.toggle('on', x.dataset.m === mode); x.setAttribute('aria-pressed', String(x.dataset.m === mode)); }); setMoment(1); void paint(); }
    if (b.dataset.c) { color = b.dataset.c; main.querySelectorAll<HTMLElement>('[data-c]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); }
    const a = b.dataset.a;
    if (a === 'addpic') await pickPictures();
    if (a === 'addtext' && room(1)) { const t = await ask('Text card', 'Title'); if (t !== null) { st.scenes.splice(cur + (st.scenes.length ? 1 : 0), 0, { id: sid(), kind: 'text', title: t, caption: '', seconds: 3, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] }); cur = Math.min(st.scenes.length - 1, cur + (st.scenes.length > 1 ? 1 : 0)); renderList(); void paint(); } }
    if (a === 'voice') {
      if (st.voice) { const k = await dialog('Voiceover', `<p style="margin:0">${esc(st.voice.name)}</p>`, [['', 'Keep'], ['rm', 'Remove', 'danger']]); if (k?.value === 'rm') { st.voice = undefined; b.innerHTML = `${icons.voice} Voice file`; renderTimeline(); } return; }
      const [f] = await api.pick('audio');
      if (!f) return;
      try {
        const bytes = await api.readAudio(f);
        const type = f.toLowerCase().endsWith('.wav') ? 'audio/wav' : f.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : f.toLowerCase().endsWith('.ogg') || f.toLowerCase().endsWith('.opus') ? 'audio/ogg' : 'audio/mp4';
        const data = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(new Blob([bytes as BlobPart], { type })); });
        st.voice = { name: f.split(/[\\/]/).pop()!, data };
        b.innerHTML = `${icons.voice} Voice ✓`; renderTimeline();
        toast('Voiceover added. Play hears it; MP4 and WebM carry it.');
      } catch (err) { toast(errText(err), true); }
    }
    if (a === 'hide') { if (st.hide === false) delete st.hide; else st.hide = false; b.classList.toggle('on', st.hide !== false); b.setAttribute('aria-pressed', String(st.hide !== false)); }
    if (a === 'undomark' && !playing) { st.scenes[cur]?.marks.pop(); void paint(); renderProps(); }
    if (a === 'undo') takeBack(undone, redone);
    if (a === 'redo') takeBack(redone, undone);
    if (a === 'play') await play();
    if (a === 'save') await save();
    if (a === 'back') onPic?.back();
    if (a === 'rename') { const t = await ask('Story name', 'Name', st.title); if (t) { st.title = t; main.querySelector('.sy-title')!.textContent = t; keepStep(); } }
  });
  main.querySelector('.sy-top')!.addEventListener('change', e => {
    const s = e.target as HTMLSelectElement;
    if (s.dataset.a === 'size') st.size = s.value as Story['size'];
    if (s.dataset.a === 'theme') { st.theme = s.value as Story['theme']; renderList(); void paint(); }
    if (s.dataset.a === 'export') { const v = s.value; s.value = ''; if (v) void exportAs(v); }
  });
  main.querySelector('[data-a="onion"]')!.addEventListener('change', e => { onion = (e.target as HTMLInputElement).checked; void paint(); });
  scrub.addEventListener('input', () => {
    if (!st.scenes.length) return;
    let at = (Number(scrub.value) / 1000) * totalSeconds(st), i = 0;
    while (i < st.scenes.length - 1 && at >= st.scenes[i].seconds) at -= st.scenes[i++].seconds;
    if (i !== cur) { cur = i; renderList(); }
    moment = Math.min(1, at / st.scenes[i].seconds);
    void paint();
  });
  let lastKept = '';
  const keepNow = () => {
    const now = JSON.stringify(st);
    if (now !== lastKept && now !== savedJson && st.scenes.length) { lastKept = now; void api.recoveryWrite('story', JSON.stringify({ where, st })).catch(() => { lastKept = ''; }); }
  };
  const keep = setInterval(() => { if (!isLive(cv)) return clearInterval(keep); keepNow(); }, 30_000);
  const life = new AbortController();
  const onHide = () => { if (!isLive(cv)) return removeEventListener('visibilitychange', onHide); if (document.hidden) keepNow(); };
  addEventListener('visibilitychange', onHide, { signal: life.signal });
  addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 's' && isShown(cv) && !document.querySelector('.dlg-back')) { e.preventDefault(); main.querySelector<HTMLElement>('.sy-top [data-a="save"]')?.click(); return; }
    if (k === 'escape' && playing && isShown(cv)) { e.preventDefault(); void play(); return; }
    if (!e.ctrlKey || (k !== 'z' && k !== 'y') || !isShown(cv) || document.querySelector('.dlg-back') || (e.target as HTMLElement).matches?.('textarea,input[type=text],input[type=number]')) return;
    e.preventDefault();
    if (k === 'y' || e.shiftKey) takeBack(redone, undone); else takeBack(undone, redone);
  }, { signal: life.signal });
  if (onPic) {
    wireModeSwitch(main.querySelector<HTMLElement>('.sy-top')!);
    registerStory({
      setPicture: b => { release(livePic); livePic = b; liveGen++; renderList(); void paint(); },
      dirty: () => dirty(),
      save,
    });
  } else guardLeave(() => isLive(cv) && dirty(), () => void api.recoveryClear('story'), save);
  /* when the story closes, its decoded pictures are freed (after an export still running ends) */
  const shut = () => { if (closed) return; closed = true; thumbJobs.length = 0; ro.disconnect(); clearInterval(keep); life.abort(); playing = false; settle(); };
  const ro = new ResizeObserver(() => {
    if (!isLive(cv)) return shut();
    if (isShown(cv)) void paint();
  });
  ro.observe(stage);
  onClose(shut);
  main.querySelector<HTMLElement>('[data-m="from"]')!.classList.add('on');
  renderList(); void paint();
  savedCursor = new Map();
}
