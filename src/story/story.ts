// Story: turn screenshots and drawings into scenes, then into an MP4, a GIF, a storyboard or subtitles.
// Left: the scenes. Middle: the picture, where you set the start and end views and draw marks that appear in turn.
// Right: the scene's caption, length and easing. Play previews it all.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { esc, ask, blobUrl } from '../ui/dom';
import { COLORS, drawMarks, weight, type Mark } from '../core/marks';
import { FULL, newStory, sid, drawScene, toSrt, totalSeconds, type Scene, type Story, type View, type Ease, type Transition } from './model';
import { makeVideo, makeGif, makeFrames, makeHtml, drawAt } from './video';
import { toSheet } from '../core/export';

type Mode = 'from' | 'to' | 'arrow' | 'box' | 'marker' | 'pen' | 'num';

export async function story(main: HTMLElement, arg: string): Promise<void> {
  let st = newStory();
  let where: { collection: string; label: string } | null = null;
  if (arg === 'recover') {
    const r = JSON.parse(await api.recoveryRead('story'));
    st = r.st; where = r.where ?? null;
  } else if (arg.includes('/')) {
    const i = arg.indexOf('/');
    const collection = arg.slice(0, i), label = arg.slice(i + 1).replace(/\.png$/i, '');
    const json = await api.sceneRead(collection, label);
    if (json) { try { const d = JSON.parse(json); if (d.kind === 'story' && Array.isArray(d.scenes)) { st = d; where = { collection, label }; } } catch { toast('That story could not be read.', true); } }
  }
  run(main, st, where);
}

function run(main: HTMLElement, st: Story, startWhere: { collection: string; label: string } | null): void {
  let where = startWhere;
  let cur = 0, mode: Mode = 'from', color = COLORS[0], onion = false;
  const cache = new Map<string, ImageBitmap | null>();
  const pic = async (s: Scene | undefined): Promise<ImageBitmap | null> => {
    if (!s?.ref) return null;
    const key = `${s.ref.collection}/${s.ref.file}`;
    if (!cache.has(key)) cache.set(key, await api.read(s.ref.collection, s.ref.file).then(b => createImageBitmap(new Blob([b as BlobPart]))).catch(() => null));
    return cache.get(key)!;
  };
  const picAt = (i: number) => pic(st.scenes[i]);

  main.innerHTML = `<div class="sy">
    <div class="sy-top row"><b class="sy-title">${esc(st.title)}</b><button class="btn ghost" data-a="rename" title="Rename" aria-label="Rename">${icons.text}</button><span class="spacer"></span>
      <select data-a="size"><option value="1080p" ${st.size === '1080p' ? 'selected' : ''}>1080p</option><option value="720p" ${st.size === '720p' ? 'selected' : ''}>720p</option></select>
      <select data-a="theme"><option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light</option></select>
      <button class="btn" data-a="play">${icons.story} Play</button>
      <select data-a="export"><option value="">Export…</option><option value="mp4">Video (MP4)</option><option value="gif">GIF</option><option value="board">Storyboard picture</option><option value="html">Web page</option><option value="frames">Picture frames (zip)</option><option value="srt">Subtitles (.srt)</option></select>
      <button class="btn" data-a="voice" title="Add a voiceover (MP3, WAV, M4A)">${icons.story} ${st.voice ? 'Voice ✓' : 'Voice'}</button>
      <button class="btn primary" data-a="save">${icons.save} Save</button></div>
    <div class="sy-body">
      <div class="sy-list"><div class="sy-scenes"></div>
        <div class="row" style="padding:8px;gap:4px"><button class="btn" data-a="addpic">${icons.plus} Pictures</button><button class="btn" data-a="addtext">${icons.text} Text</button></div></div>
      <div class="sy-mid">
        <div class="sy-modes row">${([['from', 'Start view'], ['to', 'End view'], ['arrow', 'Arrow'], ['box', 'Box'], ['marker', 'Highlight'], ['pen', 'Path'], ['num', 'Step']] as [Mode, string][])
          .map(([m, l]) => `<button class="chip" data-m="${m}">${l}</button>`).join('')}
          <span class="spacer"></span>${COLORS.slice(0, 4).map(c => `<button class="chip" data-c="${c}" title="Colour" style="padding:4px 8px"><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${c}"></span></button>`).join('')}
          <button class="chip" data-a="undomark" title="Remove the last mark" aria-label="Remove the last mark">${icons.undo}</button><label class="row" title="Show the scene before, faintly"><input type="checkbox" data-a="onion"> Onion</label></div>
        <div class="sy-stage"><canvas class="sy-cv"></canvas></div>
        <input type="range" class="sy-scrub" min="0" max="1000" value="1000" title="Preview this scene at a moment">
        <div class="sy-time"></div>
      </div>
      <div class="sy-props"></div>
    </div></div>`;
  ensureStyle();
  const cv = main.querySelector<HTMLCanvasElement>('.sy-cv')!, g = cv.getContext('2d')!;
  const stage = main.querySelector<HTMLElement>('.sy-stage')!;
  const scrub = main.querySelector<HTMLInputElement>('.sy-scrub')!;
  const props = main.querySelector<HTMLElement>('.sy-props')!;
  const list = main.querySelector<HTMLElement>('.sy-scenes')!;

  /* ---------- the picture with its views and marks (editing), or the scene as it plays (scrubbing) ---------- */
  let fit = { k: 1, dx: 0, dy: 0 };
  let live: Mark | null = null, dragView: { a: [number, number] } | null = null, tempView: View | null = null;
  async function paint(): Promise<void> {
    const r = stage.getBoundingClientRect();
    cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio;
    cv.style.width = `${r.width}px`; cv.style.height = `${r.height}px`;
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const s = st.scenes[cur];
    if (!s) { g.fillStyle = '#8a8fa3'; g.font = '15px "Segoe UI"'; g.textAlign = 'center'; g.fillText('Add pictures or a text card to start.', r.width / 2, r.height / 2); return; }
    const t = Number(scrub.value) / 1000;
    const img = await pic(s);
    if (s.kind === 'text' || !img || t < 1) {
      /* the scene as it will play, at the scrubbed moment */
      const W = r.width, H = (r.width * 9) / 16 > r.height ? r.height : (r.width * 9) / 16, w2 = (H * 16) / 9;
      g.save(); g.translate((r.width - w2) / 2, (r.height - H) / 2);
      drawScene(g, s, w2, H, st.theme, t, img);
      g.restore(); void W;
      return;
    }
    const k = Math.min((r.width - 20) / img.width, (r.height - 20) / img.height);
    fit = { k, dx: (r.width - img.width * k) / 2, dy: (r.height - img.height * k) / 2 };
    g.save(); g.translate(fit.dx, fit.dy); g.scale(k, k);
    if (onion && cur > 0) {
      const prev = await pic(st.scenes[cur - 1]);
      if (prev) { g.globalAlpha = 0.25; g.drawImage(prev, 0, 0, img.width, img.height); g.globalAlpha = 1; }
    }
    g.globalAlpha = onion && cur > 0 ? 0.85 : 1;
    g.drawImage(img, 0, 0);
    g.globalAlpha = 1;
    drawMarks(g, live ? [...s.marks, live] : s.marks, weight(img.width, img.height), img);
    const vr = (v: View, c: string, dash: number[]) => { g.setLineDash(dash.map(d => d / k)); g.strokeStyle = c; g.lineWidth = 3 / k; g.strokeRect(v.x * img.width, v.y * img.height, v.w * img.width, v.h * img.height); };
    vr(mode === 'from' && tempView ? tempView : s.from, '#868cec', [8, 6]);
    vr(mode === 'to' && tempView ? tempView : s.to, '#30a46c', []);
    g.setLineDash([]);
    g.restore();
    g.fillStyle = 'rgba(20,22,36,.8)'; g.fillRect(8, 8, 220, 24);
    g.fillStyle = '#fff'; g.font = '12px "Segoe UI"'; g.textAlign = 'left';
    g.fillText('Dashed: start view · solid: end view', 16, 24);
  }
  const toPic = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - fit.dx) / fit.k, (e.clientY - r.top - fit.dy) / fit.k] as [number, number]; };
  cv.addEventListener('pointerdown', async e => {
    const s = st.scenes[cur]; const img = await pic(s);
    if (!s || !img) return;
    scrub.value = '1000';
    cv.setPointerCapture(e.pointerId);
    const p = toPic(e);
    if (mode === 'from' || mode === 'to') { dragView = { a: p }; return; }
    if (mode === 'num') { s.marks.push({ t: 'num', color, x: p[0], y: p[1], x2: p[0], y2: p[1], n: s.marks.filter(m => m.t === 'num').length + 1 }); void paint(); return; }
    live = { t: mode, color: mode === 'marker' ? '#ffe14d' : color, x: p[0], y: p[1], x2: p[0], y2: p[1], pts: mode === 'pen' ? [p] : undefined };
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
    if (live) { live.x2 = p[0]; live.y2 = p[1]; if (live.pts) live.pts.push(p); void paint(); }
  });
  cv.addEventListener('pointerup', () => {
    const s = st.scenes[cur];
    if (dragView && tempView && s) { if (mode === 'from') s.from = tempView; else s.to = tempView; }
    else if (dragView && s) { if (mode === 'from') s.from = { ...FULL }; else s.to = { ...FULL }; }
    if (live && s && (Math.hypot(live.x2 - live.x, live.y2 - live.y) > 3 || (live.pts?.length ?? 0) > 2)) s.marks.push(live);
    dragView = null; tempView = null; live = null;
    void paint(); renderList();
  });

  /* ---------- scene list and properties ---------- */
  function renderList(): void {
    list.innerHTML = st.scenes.map((s, i) => `<div class="sy-item ${i === cur ? 'on' : ''}" data-i="${i}" draggable="true">
      <canvas width="160" height="90"></canvas><span>${i + 1}. ${esc(s.kind === 'text' ? s.title || 'Text' : s.caption || s.ref?.file || '')}</span><em>${s.seconds}s</em></div>`).join('')
      || '<p class="sub" style="padding:10px">No scenes yet.</p>';
    st.scenes.forEach((s, i) => {
      const c = list.querySelector<HTMLCanvasElement>(`[data-i="${i}"] canvas`)!;
      void pic(s).then(img => drawScene(c.getContext('2d')!, s, 160, 90, st.theme, 1, img));
    });
    renderProps();
  }
  function renderTimeline(): void {
    const el = main.querySelector<HTMLElement>('.sy-time')!, total = Math.max(0.1, totalSeconds(st));
    el.innerHTML = st.scenes.map((s, i) => `<button data-ti="${i}" class="${i === cur ? 'on' : ''}" style="flex:${s.seconds}" title="${i + 1}: ${s.seconds}s">${i + 1}</button>`).join('')
      + (st.voice ? `<i title="Voiceover: ${esc(st.voice.name)}"></i>` : '');
    void total;
  }
  function renderProps(): void {
    renderTimeline();
    const s = st.scenes[cur];
    if (!s) { props.innerHTML = `<p class="sub">Total ${totalSeconds(st).toFixed(1)} s</p>`; return; }
    props.innerHTML = `<h3>Scene ${cur + 1}</h3>
      ${s.kind === 'text' ? `<label>Title<input type="text" data-p="title" value="${esc(s.title)}"></label>` : ''}
      <label>Caption<textarea rows="3" data-p="caption" placeholder="Typed in at the bottom">${esc(s.caption)}</textarea></label>
      <label>Seconds <input type="range" min="1" max="15" step="0.5" value="${s.seconds}" data-p="seconds"> <b>${s.seconds}</b></label>
      <label>Into the next scene <select data-p="trans">${([['fade', 'Fade'], ['slide', 'Slide'], ['cut', 'Cut']] as [Transition, string][]).map(([v, l]) => `<option value="${v}" ${(s.trans ?? 'fade') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Camera moves <select data-p="ease">${([['ease', 'Smooth'], ['linear', 'Steady'], ['in', 'Speeds up'], ['out', 'Slows down']] as [Ease, string][]).map(([v, l]) => `<option value="${v}" ${s.ease === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${s.cursor !== undefined ? `<label class="row"><input type="checkbox" data-p="cursor" ${s.cursor ? 'checked' : ''}> Mouse ring</label>` : ''}
      <div class="row"><button class="btn" data-s="up">↑</button><button class="btn" data-s="down">↓</button><button class="btn" data-s="dup">Copy</button><button class="btn" data-s="resetview">Full view</button><button class="btn danger" data-s="del">${icons.trash}</button></div>
      <p class="sub">${s.marks.length} mark${s.marks.length === 1 ? '' : 's'} · total ${totalSeconds(st).toFixed(1)} s</p>`;
  }
  let savedCursor = new Map<string, [number, number]>();
  props.addEventListener('input', e => {
    const t = e.target as HTMLInputElement, s = st.scenes[cur];
    if (!s) return;
    if (t.dataset.p === 'caption') s.caption = t.value;
    if (t.dataset.p === 'title') s.title = t.value;
    if (t.dataset.p === 'seconds') { s.seconds = Number(t.value); t.nextElementSibling!.textContent = t.value; }
    if (t.dataset.p === 'ease') s.ease = t.value as Ease;
    if (t.dataset.p === 'trans') s.trans = t.value as Transition;
    if (t.dataset.p === 'cursor') { if (t.checked) s.cursor = savedCursor.get(s.id) ?? s.cursor ?? null; else { if (s.cursor) savedCursor.set(s.id, s.cursor); s.cursor = null; } }
    void paint();
  });
  props.addEventListener('change', () => renderList());
  props.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-s]')?.dataset.s, s = st.scenes[cur];
    if (!a || !s) return;
    if (a === 'up' && cur > 0) { [st.scenes[cur - 1], st.scenes[cur]] = [st.scenes[cur], st.scenes[cur - 1]]; cur--; }
    if (a === 'down' && cur < st.scenes.length - 1) { [st.scenes[cur + 1], st.scenes[cur]] = [st.scenes[cur], st.scenes[cur + 1]]; cur++; }
    if (a === 'dup') { st.scenes.splice(cur + 1, 0, { ...JSON.parse(JSON.stringify(s)), id: sid() }); cur++; }
    if (a === 'resetview') { s.from = { ...FULL }; s.to = { ...FULL }; }
    if (a === 'del') { st.scenes.splice(cur, 1); cur = Math.max(0, cur - 1); }
    renderList(); void paint();
  });
  main.querySelector('.sy-time')!.addEventListener('click', e => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-ti]')?.dataset.ti;
    if (i !== undefined) { cur = Number(i); scrub.value = '0'; renderList(); void paint(); }
  });
  list.addEventListener('click', e => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
    if (i !== undefined) { cur = Number(i); scrub.value = '1000'; renderList(); void paint(); }
  });
  let dragI = -1;
  list.addEventListener('dragstart', e => { dragI = Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i ?? -1); });
  list.addEventListener('dragover', e => e.preventDefault());
  list.addEventListener('drop', e => {
    const to = Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
    if (dragI < 0 || to < 0 || dragI === to) return;
    const [s] = st.scenes.splice(dragI, 1); st.scenes.splice(to, 0, s); cur = to; renderList(); void paint();
  });

  /* ---------- adding scenes ---------- */
  /* the picker needs live content, so it is built by hand instead of through dialog() */
  async function pickPictures(): Promise<void> {
    const info = await api.info();
    let coll = info.active;
    const back = document.createElement('div');
    back.className = 'dlg-back';
    back.innerHTML = `<div class="dlg" style="width:min(820px,94vw)"><h2>Add pictures</h2>
      <select style="width:100%">${info.collections.map(c => `<option ${c.name === coll ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <div class="sy-pick"></div><div class="row"><span class="sub" style="margin:0">Click to choose, in order.</span><span class="spacer"></span>
      <button class="btn" data-v="cancel">Cancel</button><button class="btn" data-v="all">Add all</button><button class="btn primary" data-v="ok">Add</button></div></div>`;
    document.body.append(back);
    const grid = back.querySelector<HTMLElement>('.sy-pick')!;
    let items: Item[] = [];
    const chosen: string[] = [];
    const fill = async () => {
      items = (await api.items(coll)).items;
      grid.innerHTML = items.map(it => `<button data-f="${esc(it.file)}"><img alt=""><span>${esc(it.label)}</span><b></b></button>`).join('');
      for (const it of items) api.read(coll, it.file, true).then(b => { const im = grid.querySelector<HTMLImageElement>(`[data-f="${CSS.escape(it.file)}"] img`); if (im) im.src = blobUrl(b, 'image/jpeg'); }).catch(() => undefined);
    };
    await fill();
    back.querySelector('select')!.addEventListener('change', async e => { coll = (e.target as HTMLSelectElement).value; chosen.length = 0; await fill(); });
    grid.addEventListener('click', e => {
      const f = (e.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f;
      if (!f) return;
      const i = chosen.indexOf(f);
      if (i >= 0) chosen.splice(i, 1); else chosen.push(f);
      grid.querySelectorAll<HTMLElement>('[data-f]').forEach(b => { const k = chosen.indexOf(b.dataset.f!); b.classList.toggle('on', k >= 0); b.querySelector('b')!.textContent = k >= 0 ? String(k + 1) : ''; });
    });
    const v = await new Promise<string>(res => back.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]'); if (b) res(b.dataset.v!); if (e.target === back) res('cancel'); }));
    back.remove();
    if (v === 'cancel') return;
    const files = v === 'all' ? items.map(i => i.file) : chosen;
    for (const f of files) {
      const it = items.find(x => x.file === f)!;
      st.scenes.push({ id: sid(), kind: 'picture', ref: { collection: coll, file: f }, title: '', caption: it.caption.split('\n')[0] ?? '', seconds: 4, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [], cursor: it.cursor ?? undefined });
    }
    cur = Math.max(0, st.scenes.length - files.length);
    renderList(); void paint();
  }

  /* ---------- playing ---------- */
  let playing = false;
  async function play(): Promise<void> {
    if (playing) { playing = false; return; }
    playing = true;
    const r = stage.getBoundingClientRect();
    const H = Math.min(r.height, (r.width * 9) / 16), W = (H * 16) / 9;
    const start = performance.now();
    const total = totalSeconds(st);
    const audio = st.voice ? new Audio(st.voice.data) : null;
    void audio?.play().catch(() => undefined);
    while (playing) {
      const t = (performance.now() - start) / 1000;
      if (t >= total) break;
      let acc = 0, i = 0;
      while (i < st.scenes.length - 1 && t >= acc + st.scenes[i].seconds) acc += st.scenes[i++].seconds;
      g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      g.clearRect(0, 0, r.width, r.height);
      g.translate((r.width - W) / 2, (r.height - H) / 2);
      await drawAt(g, st, i, t - acc, W, H, picAt);
      await new Promise(requestAnimationFrame);
    }
    playing = false;
    audio?.pause();
    void paint();
  }

  /* ---------- export and save ---------- */
  async function exportAs(kind: string): Promise<void> {
    if (!st.scenes.length) return toast('Add a scene first.');
    const name = where?.label ?? st.title;
    try {
      if (kind === 'html') { const p = await api.saveFile(await makeHtml(st, picAt), `${name}.html`); if (p) toast('Saved'); return; }
      if (kind === 'frames') { toast('Making frames…'); const p = await api.saveFile(await makeFrames(st, picAt, 10, () => undefined, () => false), `${name} frames.zip`); if (p) toast('Saved'); return; }
      if (kind === 'srt') { const p = await api.saveFile(new TextEncoder().encode(toSrt(st)), `${name}.srt`); if (p) toast('Saved'); return; }
      if (kind === 'board') {
        const shots = [];
        for (const [i, s] of st.scenes.entries()) {
          const c = new OffscreenCanvas(1280, 720);
          drawScene(c.getContext('2d')!, s, 1280, 720, st.theme, 1, await picAt(i));
          const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
          shots.push({ label: `${i + 1}. ${s.kind === 'text' ? s.title : s.caption}`.slice(0, 40), caption: '', created: 0, sha256: '', w: 1280, h: 720, cursor: null, bytes });
        }
        const p = await api.saveFile(await toSheet(shots, 3, false, st.title), `${name} storyboard.png`); if (p) toast('Saved'); return;
      }
      let stop = false;
      const bar = document.createElement('div'); bar.className = 'toast'; bar.innerHTML = 'Making the video… <span>0%</span> <button class="btn" style="margin-left:8px;padding:2px 8px">Stop</button>';
      document.body.append(bar);
      bar.querySelector('button')!.onclick = () => { stop = true; };
      const prog = (f: number) => { bar.querySelector('span')!.textContent = `${Math.round(f * 100)}%`; };
      try {
        const out = kind === 'gif' ? await makeGif(st, picAt, prog, () => stop) : await makeVideo(st, picAt, prog, () => stop);
        bar.remove();
        const p = await api.saveFile(out.bytes, `${name}.${out.ext}`);
        if (p) toast(`Saved ${p.split(/[\\/]/).pop()}`);
      } finally { bar.remove(); }
    } catch (e) { const m = errText(e); toast(m === 'cancelled' ? 'Stopped' : m, m !== 'cancelled'); }
  }
  async function save(): Promise<void> {
    try {
      if (!where) { const info = await api.info(); where = { collection: info.active, label: st.title }; }
      const c = new OffscreenCanvas(1280, 720);
      if (st.scenes[0]) drawScene(c.getContext('2d')!, st.scenes[0], 1280, 720, st.theme, 1, await picAt(0));
      const poster = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      const item = await api.saveNamed(where.collection, where.label, poster);
      await api.sceneWrite(where.collection, item.label, JSON.stringify(st));
      where.label = item.label;
      void api.recoveryClear('story');
      toast(`Saved in ${where.collection}`);
    } catch (e) { toast(errText(e), true); }
  }

  main.querySelector('.sy')!.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.m) { mode = b.dataset.m as Mode; main.querySelectorAll<HTMLElement>('[data-m]').forEach(x => x.classList.toggle('on', x.dataset.m === mode)); scrub.value = '1000'; void paint(); }
    if (b.dataset.c) color = b.dataset.c;
    const a = b.dataset.a;
    if (a === 'addpic') await pickPictures();
    if (a === 'addtext') { const t = await ask('Text card', 'Title'); if (t !== null) { st.scenes.splice(cur + (st.scenes.length ? 1 : 0), 0, { id: sid(), kind: 'text', title: t, caption: '', seconds: 3, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] }); cur = Math.min(st.scenes.length - 1, cur + (st.scenes.length > 1 ? 1 : 0)); renderList(); void paint(); } }
    if (a === 'voice') {
      if (st.voice) { const k = await (await import('../ui/dom')).dialog('Voiceover', `<p style="margin:0">${esc(st.voice.name)}</p>`, [['', 'Keep'], ['rm', 'Remove', 'danger']]); if (k?.value === 'rm') { st.voice = undefined; b.innerHTML = `${icons.story} Voice`; renderTimeline(); } return; }
      const { open } = await import('@tauri-apps/plugin-dialog');
      const f = await open({ title: 'Voiceover', filters: [{ name: 'Sound', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus'] }] });
      if (typeof f !== 'string') return;
      try {
        const bytes = await api.readAudio(f);
        const type = f.toLowerCase().endsWith('.wav') ? 'audio/wav' : f.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : f.toLowerCase().endsWith('.ogg') || f.toLowerCase().endsWith('.opus') ? 'audio/ogg' : 'audio/mp4';
        const data = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsDataURL(new Blob([bytes as BlobPart], { type })); });
        st.voice = { name: f.split(/[\\/]/).pop()!, data };
        b.innerHTML = `${icons.story} Voice ✓`; renderTimeline();
        toast('Voiceover added. Play hears it; MP4 and WebM carry it.');
      } catch (err) { toast(errText(err), true); }
    }
    if (a === 'undomark') { st.scenes[cur]?.marks.pop(); void paint(); renderProps(); }
    if (a === 'play') await play();
    if (a === 'save') await save();
    if (a === 'rename') { const t = await ask('Story name', 'Name', st.title); if (t) { st.title = t; main.querySelector('.sy-title')!.textContent = t; } }
  });
  main.querySelector('.sy-top')!.addEventListener('change', e => {
    const s = e.target as HTMLSelectElement;
    if (s.dataset.a === 'size') st.size = s.value as Story['size'];
    if (s.dataset.a === 'theme') { st.theme = s.value as Story['theme']; renderList(); void paint(); }
    if (s.dataset.a === 'export') { const v = s.value; s.value = ''; if (v) void exportAs(v); }
  });
  main.querySelector('[data-a="onion"]')!.addEventListener('change', e => { onion = (e.target as HTMLInputElement).checked; void paint(); });
  scrub.addEventListener('input', () => void paint());
  let lastKept = '';
  const keep = setInterval(() => {
    if (!document.body.contains(cv)) return clearInterval(keep);
    const now = JSON.stringify(st);
    if (now !== lastKept && st.scenes.length) { lastKept = now; void api.recoveryWrite('story', JSON.stringify({ where, st })); }
  }, 30_000);
  const ro = new ResizeObserver(() => { if (!document.body.contains(cv)) return ro.disconnect(); void paint(); });
  ro.observe(stage);
  main.querySelector<HTMLElement>('[data-m="from"]')!.classList.add('on');
  renderList(); void paint();
  savedCursor = new Map();
}

let styled = false;
function ensureStyle(): void {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.sy{display:grid;grid-template-rows:auto 1fr;height:100vh}
  .sy-top{padding:8px 12px;background:var(--panel);border-bottom:1px solid var(--line);gap:6px}
  .sy-body{display:grid;grid-template-columns:200px 1fr 260px;min-height:0}
  .sy-list{background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0}
  .sy-scenes{overflow:auto;flex:1;padding:8px;display:flex;flex-direction:column;gap:8px}
  .sy-item{border:2px solid transparent;border-radius:8px;cursor:pointer;font-size:12px;position:relative}
  .sy-item canvas{width:100%;border-radius:6px;display:block}.sy-item.on{border-color:var(--accent2)}
  .sy-item span{display:block;padding:3px 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sy-item em{position:absolute;top:4px;right:6px;font-style:normal;background:rgba(20,22,36,.75);color:#fff;padding:1px 5px;border-radius:5px;font-size:11px}
  .sy-mid{display:grid;grid-template-rows:auto 1fr auto auto;min-width:0;padding:8px;gap:6px}
  .sy-modes{gap:4px}.sy-stage{position:relative;min-height:0;background:var(--panel2);border-radius:10px}.sy-cv{display:block;touch-action:none}
  .sy-scrub{width:100%}.sy-time{display:flex;gap:2px;height:26px;position:relative}
  .sy-time button{min-width:18px;border:0;border-radius:4px;background:var(--panel2);color:var(--ink2);font-size:11px;cursor:pointer}.sy-time button.on{background:var(--accent);color:var(--on-accent)}
  .sy-time i{position:absolute;left:0;right:0;bottom:-5px;height:3px;background:#30a46c;border-radius:2px}
  .sy-props{background:var(--panel);border-left:1px solid var(--line);padding:12px;display:flex;flex-direction:column;gap:10px;overflow:auto}
  .sy-props label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--ink2)}.sy-props label.row{flex-direction:row}
  .sy-props h3{margin:0;font-size:15px}
  .sy-pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;max-height:55vh;overflow:auto}
  .sy-pick button{border:2px solid transparent;border-radius:8px;background:var(--panel2);padding:4px;cursor:pointer;position:relative;font-size:12px}
  .sy-pick button.on{border-color:var(--accent2)}.sy-pick img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:5px;display:block}
  .sy-pick b{position:absolute;top:6px;left:6px;background:var(--accent);color:var(--on-accent);border-radius:50%;min-width:20px;height:20px;line-height:20px;font-size:11px}
  .sy-pick b:empty{display:none}`;
  document.head.append(s);
}
