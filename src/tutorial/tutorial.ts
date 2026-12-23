// Tutorial Studio: a collection's screenshots as numbered steps to review, then one click to a PDF, Word document,
// video, web page or Markdown. Titles can be suggested from the words under each click; pictures that did not change
// are found; private info can be blacked out in every exported copy, and the click can get a zoomed callout. The
// originals are never changed: titles and notes are saved as the pictures' captions, everything else is applied to
// the exported copies only.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { esc } from '../ui/dom';
import { job, settings } from '../studio/studio';
import { onClose } from '../studio/workspace';
import { cut, drawCursorRing, weight } from '../core/marks';
import { coverThese, privateFinder, wordCleaner, type Finder } from '../core/blackout';
import { stepDialog, touch } from './step';
import { boxesIn, clickIn, GUIDE, guideOf, partIn, staleIn, staleOk, type Box } from '../core/guide';
import { fileBase } from '../core/names';
import { pickFromCollect } from '../studio/picker';
import { privateTyped } from '../core/incident';
import type { Shot } from '../core/export';
import type { Word } from '../core/ocr';
import type { Finding } from '../core/private';

export async function tutorial(main: HTMLElement, arg: string): Promise<void> {
  const info = await api.info();
  const coll = arg || info.active;
  const meta = await api.items(coll);
  const t = await guideOf(coll);
  const items = meta.items.filter(i => !i.missing);
  const clickOf = (it: Item) => clickIn(t, it), boxesOf = (it: Item) => boxesIn(t, it), partOf = (it: Item) => partIn(t, it);
  /* a repeat step's file, and the file of the step it repeats; shown with that step's number as used */
  const same = new Map<string, string>();
  const split = (c: string) => { const [a, ...b] = c.split('\n'); return [a ?? '', b.join('\n').trim()]; };
  const included = () => items.filter(i => !t.skip.includes(i.file));

  /** What the exports leave out of this step's own words, said beside them. */
  const hides = (it: Item) => { const p = t.hide ? privateTyped(it.caption) : []; return p.length ? `Hidden when exported: ${esc([...new Set(p)].join(', '))}` : ''; };
  const hint = (li: HTMLElement, it: Item) => { li.querySelector('[data-hides]')!.innerHTML = hides(it); };

  /** Draws the page again. What is being typed is kept and saved (typing fires no change until the box is left), and the
   *  keyboard stays where it was. */
  const render = () => {
    const on = document.activeElement as HTMLInputElement | null, f = on?.closest<HTMLElement>('.tu-step')?.dataset.f;
    const box = on && main.contains(on) && on.matches('.tu-title,.tu-step [data-k]') ? { at: f === undefined ? '.tu-title' : `.tu-step[data-f="${CSS.escape(f)}"] [data-k="${on.dataset.k}"]`, v: on.value, a: on.selectionStart, b: on.selectionEnd } : null;
    if (box && f !== undefined) void saveCaption(f);
    else if (box && (box.v.trim() || coll) !== t.title) { t.title = box.v.trim() || coll; void saveT(); }
    draw();
    const el = box && main.querySelector<HTMLInputElement>(box.at);
    if (el) { el.value = box.v; el.focus(); el.setSelectionRange(box.a, box.b); }
  };
  const draw = () => {
    const use = included(), n = use.length;
    main.innerHTML = `<div class="page tu">
      <div class="row tu-head"><input class="tu-title" type="text" value="${esc(t.title)}" aria-label="Tutorial title">
        <span class="spacer"></span>
        <select class="tu-export" data-menu aria-label="Export"><option value="">${'Export…'}</option><option value="pdf">PDF</option><option value="docx">Document (.docx)</option><option value="html">Web page</option><option value="mp4">Video</option><option value="slides">Slideshow (web page)</option><option value="md">Markdown</option></select></div>
      <div class="row tu-sub"><span>${n} of ${items.length} steps</span><div class="bar" style="width:120px"><i style="width:${items.length ? (n / items.length) * 100 : 0}%"></i></div>
        <span class="spacer"></span>
        <button class="btn" data-a="titles" title="Read the words under each click and suggest a title">${icons.ocr} Suggest titles</button>
        <button class="btn" data-a="dupes" title="Find steps where nothing changed">${icons.same} Find repeats</button>
        <button class="btn ${t.hide ? 'on' : ''}" data-a="hide" aria-pressed="${t.hide}" title="Black out IPs, emails, card numbers, passwords and QR codes in the exported copies. Click a picture to check them.">${icons.lock} Hide private info</button>
        <button class="btn ${t.zoom ? 'on' : ''}" data-a="zoom" aria-pressed="${t.zoom}" title="A zoomed bubble of where each click was">${icons.region} Zoom on clicks</button></div>
      ${items.length ? `<ol class="tu-steps">${items.map((it, i) => {
        const [title, note] = split(it.caption);
        const skip = t.skip.includes(it.file), num = use.indexOf(it) + 1;
        const of = skip ? `picture ${i + 1}, not used` : `step ${num}`;
        const prev = same.get(it.file), prevN = prev ? use.findIndex(x => x.file === prev) + 1 : 0;
        return `<li class="tu-step ${skip ? 'skip' : ''}" data-f="${esc(it.file)}">
          <span class="tu-n" aria-hidden="true">${skip ? '–' : num}</span>
          <button class="tu-open" data-a="look" title="Black out, show the click, or show only a part" aria-label="Open the picture of ${of}"><canvas class="tu-pic" width="320" height="200" aria-hidden="true"></canvas></button>
          <div class="tu-text">
            <input type="text" data-k="title" value="${esc(title)}" placeholder="Step title, e.g. Open Settings" aria-label="Title of ${of}">
            <textarea data-k="note" rows="2" placeholder="What to do or notice (optional)" aria-label="Note for ${of}">${esc(note)}</textarea>
            ${!skip && prevN ? `<button class="btn ghost tu-warn" data-a="unuse" title="Leave this step out">${icons.same} Same as step ${prevN}: skip it?</button>` : ''}
            ${t.hide && staleIn(t, it) ? '<button class="btn ghost tu-warn" data-a="look">Cropped or resized: black it out again</button>' : ''}
            <span class="tu-hint" data-hides>${hides(it)}</span>
            ${clickOf(it) ? '' : `<span class="tu-hint">${it.cursor && t.click[it.file] === null ? 'No click shown: the mouse was on nothing.' : 'No click here.'} Open the picture to show one.</span>`}
          </div>
          <div class="tu-acts">
            <button class="btn ghost" data-a="swap" aria-label="Use another picture for ${of}" title="Use another picture for this step">${icons.repeat}</button>
            <button class="btn ghost" data-a="up" aria-label="Move ${of} up" title="Move up" ${i ? '' : 'disabled'}>↑</button>
            <button class="btn ghost" data-a="down" aria-label="Move ${of} down" title="Move down" ${i < items.length - 1 ? '' : 'disabled'}>↓</button>
            <label class="row" title="Leave this step out"><input type="checkbox" data-a="skip" aria-label="Use ${skip ? `picture ${i + 1}` : `step ${num}`}" ${skip ? '' : 'checked'}> Use</label>
          </div></li>`;
      }).join('')}</ol>`
        : `<div class="empty">${icons.steps}<p>No pictures yet. Turn on Steps in Collect, then take a screenshot of each step.</p></div>`}
    </div>`;
    /* a step's small picture is read when it scrolls near; one read before is drawn again straight away */
    io.disconnect();
    main.querySelectorAll<HTMLCanvasElement>('.tu-pic').forEach((cv, i) => {
      const it = items[i], b = it && thumbs.get(it.file);
      if (b) drawThumb(cv, it, b);
      else if (it && b !== null) { byCanvas.set(cv, it); io.observe(cv); }
    });
  };

  /* each thumbnail is read once and kept as a small picture until the page is left; a toggle or a move redraws the
     page from these (null: it could not be read) */
  const thumbs = new Map<string, ImageBitmap | null>();
  const reading = new Map<string, Promise<ImageBitmap | null>>();
  const byCanvas = new WeakMap<Element, Item>();
  let left = false;
  const io = new IntersectionObserver(es => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const it = byCanvas.get(e.target);
      if (it) void thumb(it, e.target as HTMLCanvasElement);
    }
  }, { rootMargin: '400px 0px' });
  onClose(() => {
    left = true; io.disconnect();
    thumbs.forEach(b => b?.close()); thumbs.clear();
  });
  function drawThumb(cv: HTMLCanvasElement, it: Item, b: ImageBitmap): void {
    const g = cv.getContext('2d')!, k = Math.min(cv.width / b.width, cv.height / b.height);
    g.fillStyle = '#eef0f5'; g.fillRect(0, 0, cv.width, cv.height);
    const dx = (cv.width - b.width * k) / 2, dy = (cv.height - b.height * k) / 2;
    g.drawImage(b, dx, dy, b.width * k, b.height * k);
    /* the thumbnail is smaller than the picture: the click is scaled the same way */
    const s = it.w ? (b.width / it.w) * k : 0, at = clickOf(it);
    if (s && t.hide) { g.fillStyle = '#1d1f29'; for (const [x, y, w, h] of boxesOf(it) ?? []) g.fillRect(dx + x * s, dy + y * s, w * s, h * s); }
    const part = partOf(it);
    if (part && s) { g.strokeStyle = '#1d1f29'; g.lineWidth = 2; g.strokeRect(dx + part[0] * s, dy + part[1] * s, part[2] * s, part[3] * s); }
    if (at && s) drawCursorRing(g as unknown as OffscreenCanvasRenderingContext2D, dx + at[0] * s, dy + at[1] * s, 3);
  }
  async function thumb(it: Item, cv: HTMLCanvasElement): Promise<void> {
    let p = reading.get(it.file);
    if (!p) {
      p = (async () => {
        try {
          const full = await createImageBitmap(new Blob([await api.read(coll, it.file, true) as BlobPart]));
          /* kept no bigger than it is drawn */
          const k = Math.min(1, cv.width / full.width, cv.height / full.height);
          if (k >= 1) return full;
          const small = await createImageBitmap(full, { resizeWidth: Math.max(1, Math.round(full.width * k)), resizeHeight: Math.max(1, Math.round(full.height * k)), resizeQuality: 'medium' });
          full.close();
          return small;
        } catch { return null; /* a picture that cannot be read keeps a blank thumbnail */ }
      })();
      reading.set(it.file, p);
    }
    const b = await p;
    reading.delete(it.file);
    if (left) { b?.close(); return; }
    if (!thumbs.has(it.file)) thumbs.set(it.file, b);
    else if (thumbs.get(it.file) !== b) b?.close();
    const kept = thumbs.get(it.file);
    if (kept && cv.isConnected) drawThumb(cv, it, kept);
  }

  let moving = false;
  /* one Undo for everything on this page: the guide, the order and the words, as they were before each change */
  const state = () => JSON.stringify({ t, order: items.map(i => i.file), said: items.map(i => i.caption) });
  const undone: string[] = [], redone: string[] = [];
  let last = '';
  /** Called after a change: what was there before it can come back. */
  const changed = () => { const now = state(); if (last && now !== last) { undone.push(last); redone.length = 0; if (undone.length > 100) undone.shift(); } last = now; };
  async function takeBack(from: string[], to: string[]): Promise<void> {
    if (moving) return;
    changed();
    const was = from.pop();
    if (!was) return;
    to.push(state());
    document.querySelectorAll('.toast:not(.keep)').forEach(x => x.remove());
    const s = JSON.parse(was) as { t: typeof t; order: string[]; said: string[] };
    moving = true;
    try {
      Object.assign(t, s.t); await saveT();
      for (const [i, f] of s.order.entries()) { const it = items.find(x => x.file === f); if (it && it.caption !== s.said[i]) { it.caption = s.said[i]; await api.caption(coll, f, it.caption); } }
      if (items.some((x, i) => x.file !== s.order[i])) { items.sort((a, b) => s.order.indexOf(a.file) - s.order.indexOf(b.file)); same.clear(); await api.reorder(coll, items.map(x => x.file)); }
    } catch (e) { toast(errText(e), true); }
    moving = false; last = state();
    draw();
  }
  const saveT = () => api.sceneWrite(coll, GUIDE, JSON.stringify(t)).catch(e => toast(errText(e), true));
  /* titles and notes are the pictures' captions, so Collect, exports and Story all see them */
  const saveCaption = (file: string) => {
    const li = main.querySelector<HTMLElement>(`.tu-step[data-f="${CSS.escape(file)}"]`)!;
    const title = li.querySelector<HTMLInputElement>('[data-k="title"]')!.value.trim();
    const note = li.querySelector<HTMLTextAreaElement>('[data-k="note"]')!.value.trim();
    const it = items.find(i => i.file === file)!;
    it.caption = note ? `${title}\n${note}` : title;
    changed(); hint(li, it);
    return api.caption(coll, file, it.caption).catch(e => toast(errText(e), true));
  };

  main.addEventListener('change', e => {
    const el = e.target as HTMLElement;
    if (el.classList.contains('tu-title')) { t.title = (el as HTMLInputElement).value.trim() || coll; void saveT(); changed(); return; }
    const li = el.closest<HTMLElement>('.tu-step');
    if (li && el.matches('[data-k]')) void saveCaption(li.dataset.f!);
    if (li && el.matches('[data-a="skip"]')) {
      const f = li.dataset.f!;
      t.skip = (el as HTMLInputElement).checked ? t.skip.filter(x => x !== f) : [...t.skip, f];
      void saveT(); changed(); render();
      main.querySelector<HTMLElement>(`.tu-step[data-f="${CSS.escape(f)}"] [data-a="skip"]`)?.focus();
    }
    if (el.classList.contains('tu-export')) { const v = (el as HTMLSelectElement).value; (el as HTMLSelectElement).value = ''; if (v) void exportAs(v); }
  });
  async function move(file: string, a: 'up' | 'down'): Promise<void> {
    const i = items.findIndex(x => x.file === file), j = i + (a === 'up' ? -1 : 1);
    /* the second click of a double-click waits for nothing: one move at a time */
    if (moving || !items[i] || !items[j]) return;
    moving = true;
    [items[i], items[j]] = [items[j], items[i]];
    /* repeats compare neighbours: after a move they are found again */
    same.clear();
    await api.reorder(coll, items.map(x => x.file)).catch(err => toast(errText(err), true));
    moving = false;
    render();
    /* at the top (or the bottom) that button is off: the other one takes the focus */
    const now = `.tu-step[data-f="${CSS.escape(file)}"] `;
    (main.querySelector<HTMLElement>(`${now}[data-a="${a}"]:not(:disabled)`) ?? main.querySelector<HTMLElement>(`${now}[data-a="${a === 'up' ? 'down' : 'up'}"]`))?.focus();
    changed();
    toast('Moved, in Collect too', false, { label: 'Undo', run: () => void takeBack(undone, redone) });
  }
  const undoKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (!e.ctrlKey || (k !== 'z' && k !== 'y') || (e.target as HTMLElement).closest?.('input[type=text],textarea') || document.querySelector('.dlg-back')) return;
    e.preventDefault();
    void (k === 'y' || e.shiftKey ? takeBack(redone, undone) : takeBack(undone, redone));
  };
  addEventListener('keydown', undoKey);
  onClose(() => removeEventListener('keydown', undoKey));
  main.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]');
    if (!b) return;
    const a = b.dataset.a, li = b.closest<HTMLElement>('.tu-step');
    if ((a === 'up' || a === 'down') && li) await move(li.dataset.f!, a);
    if (a === 'hide' || a === 'zoom') { t[a] = !t[a]; void saveT(); changed(); render(); main.querySelector<HTMLElement>(`[data-a="${a}"]`)?.focus(); }
    if (a === 'unuse' && li) {
      const f = li.dataset.f!;
      if (!t.skip.includes(f)) t.skip = [...t.skip, f];
      void saveT(); changed(); render();
      main.querySelector<HTMLElement>(`.tu-step[data-f="${CSS.escape(f)}"] [data-a="skip"]`)?.focus();
    }
    if (a === 'look' && li) await look(items.find(x => x.file === li.dataset.f)!);
    if (a === 'swap' && li) await swap(li.dataset.f!);
    if (a === 'titles') await suggestTitles();
    if (a === 'dupes') await findRepeats();
  });

  /** Another picture for a step: it takes the step's place and words; the one it had stays in the collection, left out. */
  async function swap(file: string): Promise<void> {
    const got = await pickFromCollect({ coll, not: file });
    if (!got || left || moving) return;
    /* a capture made since the page opened is new here */
    if (!items.some(i => i.file === got.items[0].file)) items.push(got.items[0]);
    const old = items.find(i => i.file === file)!, now = items.find(i => i.file === got.items[0].file)!;
    moving = true;
    try {
      [old.caption, now.caption] = [now.caption, old.caption];
      await api.caption(coll, now.file, now.caption); await api.caption(coll, old.file, old.caption);
      items.splice(items.indexOf(now), 1); items.splice(items.indexOf(old), 0, now);
      same.clear(); await api.reorder(coll, items.map(x => x.file));
      if (!t.skip.includes(old.file)) t.skip = [...t.skip, old.file];
      t.skip = t.skip.filter(x => x !== now.file);
      await saveT();
    } catch (e) { toast(errText(e), true); }
    moving = false; changed(); draw();
    toast('Picture changed', false, { label: 'Undo', run: () => void takeBack(undone, redone) });
  }

  /** For each step with a recorded click, the words on the line under it become "Click …". Titles typed already stay.
   *  One run at a time: pressing the button while the run made on opening is going joins it. */
  let suggesting: Promise<void> | null = null;
  function suggestTitles(): Promise<void> {
    suggesting ??= readTitles().finally(() => { suggesting = null; });
    return suggesting;
  }
  async function readTitles(): Promise<void> {
    if (!items.length) return toast('No steps here yet.');
    const todo = items.filter(i => i.cursor && !split(i.caption)[0]);
    if (!todo.length) return toast('Every step with a click already has a title.');
    const { readWords } = await import('../core/ocr');
    let done = 0, got = 0, off = 0;
    for (const it of todo) {
      /* the page was left: stop, so nothing is written over a title typed later */
      if (!main.isConnected) return;
      toast(`Reading ${++done} of ${todo.length}…`);
      try {
        /* every word, however unsure, is checked for private things, as the export does; only sure words make a title */
        const read = readWords(new Blob([await api.read(coll, it.file) as BlobPart]), settings.ocr_lang || 'eng', 0);
        /* the page left while reading: let go of it at once, or every visit kept the one before in memory */
        const left = new Promise<null>(ok => {
          const iv = setInterval(() => { if (!main.isConnected) { clearInterval(iv); ok(null); } }, 500);
          const stop = () => clearInterval(iv);
          read.then(stop, stop);
        });
        const all = await Promise.race([read, left]);
        if (!all) return;
        /* read: not suggested again on opening, even if no title comes of it (one that could not be read is tried again) */
        if (!t.tried.includes(it.file)) t.tried.push(it.file);
        /* words that are private (or labelled so, like "password:") never go into a title: titles are plain text */
        const { findPrivate } = await import('../core/private');
        const priv = findPrivate(all), hidden = new Set(priv.flatMap(f => f.words));
        const words = titleWords(all, priv).filter(w => w.c >= 35);
        const [cx, cy] = it.cursor!;
        /* the word under the click, else the nearest one close by; then the rest of its line. A click on a private
           word, or on a line with one, gets no title: the person writes it. */
        const nearest = (ws: typeof all) => ws.map(w => ({ w, d: Math.hypot(Math.max(w.x - cx, 0, cx - (w.x + w.w)), Math.max(w.y - cy, 0, cy - (w.y + w.h))) })).filter(x => x.d < 24).sort((a, b) => a.d - b.d)[0];
        const near = nearest(all.filter(w => w.c >= 35 || hidden.has(w)));
        /* the mouse only rested there when the key was pressed: a ring on an empty spot would show a click nobody made */
        if (!near && t.click[it.file] === undefined) { t.click[it.file] = null; off++; }
        if (!near || !words.includes(near.w)) continue;
        const line = words.filter(w => w.line === near.w.line && Math.abs(w.x - near.w.x) < 260).sort((a, b) => a.x - b.x).map(w => w.s).join(' ').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!line) continue;
        const title = `Click “${line}”`;
        /* a title typed while the words were read is kept: the saved one, or one still in its box */
        const li = main.querySelector<HTMLElement>(`.tu-step[data-f="${CSS.escape(it.file)}"]`);
        const box = li?.querySelector<HTMLInputElement>('[data-k="title"]'), noteBox = li?.querySelector<HTMLTextAreaElement>('[data-k="note"]');
        if (split(it.caption)[0] || box?.value.trim()) continue;
        /* the saved caption read again just before writing: a title typed meanwhile (here or elsewhere) is kept */
        const now = (await api.items(coll)).items.find(i => i.file === it.file);
        if (!main.isConnected) return;
        if (now) it.caption = now.caption;
        if (split(it.caption)[0] || box?.value.trim()) continue;
        it.caption = [title, noteBox ? noteBox.value.trim() : split(it.caption)[1]].filter(Boolean).join('\n');
        if (box) box.value = title;
        await api.caption(coll, it.file, it.caption);
        got++;
      } catch { /* a picture that cannot be read keeps its empty title */ }
    }
    void saveT(); changed();
    if (!main.isConnected) return;
    toast((got ? `${got} title${got === 1 ? '' : 's'} suggested. Change any you like.` : 'No words found where the mouse was. Type a title for each step.')
      + (off ? ` ${off} ring${off === 1 ? '' : 's'} taken away: the mouse was on nothing there. Open a picture to show the click.` : ''));
    render();
  }

  /** Steps whose picture is the same as the step used before it (nothing changed on screen) are marked. One run at a
   *  time, as with titles. */
  let repeating: Promise<void> | null = null;
  function findRepeats(only?: Set<string>): Promise<void> {
    repeating ??= compareSteps(only).finally(() => { repeating = null; });
    return repeating;
  }
  /** `only`: just these steps and the ones beside them, or a long tutorial would read every picture as it opens. */
  async function compareSteps(only?: Set<string>): Promise<void> {
    same.clear();
    const use = included();
    if (!use.length) return toast('No steps here yet.');
    /* compared in grey at up to 1024 pixels wide, so one changed word in a field still counts as a change */
    const grey = async (it: Item): Promise<Gray> => {
      const b = await createImageBitmap(new Blob([await api.read(coll, it.file) as BlobPart]));
      const k = Math.min(1, 1024 / b.width), w = Math.max(1, Math.round(b.width * k)), h = Math.max(1, Math.round(b.height * k));
      const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(b, 0, 0, w, h); b.close();
      const d = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
      for (let p = 0; p < out.length; p++) out[p] = (d[p * 4] * 77 + d[p * 4 + 1] * 150 + d[p * 4 + 2] * 29) >> 8;
      return { w, h, d: out };
    };
    let prev: { file: string; g: Gray } | null = null;
    for (const [i, it] of use.entries()) {
      if (!main.isConnected) return;
      const near = (k: number) => !!use[k] && only!.has(use[k].file);
      if (only && !near(i) && !near(i - 1) && !near(i + 1)) { prev = null; continue; }
      toast(`Comparing ${i + 1} of ${use.length}…`);
      try {
        const g = await grey(it);
        if (prev && nearlySame(prev.g, g)) same.set(it.file, prev.file);
        prev = { file: it.file, g };
      } catch { prev = null; }
    }
    if (!main.isConnected) return;
    toast(same.size ? `${same.size} step${same.size === 1 ? ' looks' : 's look'} the same as the one before` : 'No repeats found.');
    render();
  }

  /** One step's picture as it goes out: private info blacked out (what it said goes into `hid`), the click ringed, and a
   *  zoomed bubble of it. */
  async function stepPicture(it: Item, find: Finder | null, hid: Set<string>, told: { n: number }): Promise<Uint8Array> {
    const bmp = await createImageBitmap(new Blob([await api.read(coll, it.file) as BlobPart]));
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0); bmp.close();
    if (find) {
      const own = boxesOf(it), found = await find(c);
      /* the person's own black-outs win; words under them still go out of the titles */
      const kept = own ? found.filter(f => own.some(b => touch(b, [f.x, f.y, f.w, f.h]))) : found;
      kept.forEach(f => f.text && hid.add(f.text));
      told.n += (own ?? found).length;
      await coverThese(c, own ? own.map(([x, y, w, h]) => ({ x, y, w, h })) : found);
    }
    const at = clickOf(it);
    if (at) {
      const [x, y] = at, lw = weight(c.width, c.height);
      if (t.zoom && !partOf(it)) callout(g, c, x, y, lw);
      drawCursorRing(g, x, y, lw);
    }
    const part = partOf(it);
    if (part) return new Uint8Array(await (await cut(c, { x: part[0], y: part[1], w: part[2], h: part[3] }, []).convertToBlob({ type: 'image/png' })).arrayBuffer());
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  }

  /** The step's picture, large, with its black-outs as they will be exported. */
  let looking = false;
  async function look(it: Item): Promise<void> {
    if (looking) return;
    looking = true;
    let bmp: ImageBitmap | null = null;
    try {
      const pic = bmp = await createImageBitmap(new Blob([await api.read(coll, it.file) as BlobPart]));
      const own = boxesOf(it), had = clickOf(it);
      const find = !own && t.hide ? async (): Promise<Box[]> => {
        const c = new OffscreenCanvas(pic.width, pic.height); c.getContext('2d')!.drawImage(pic, 0, 0);
        return (await (await privateFinder(settings))(c)).map(f => [f.x, f.y, f.w, f.h].map(Math.round) as Box);
      } : null;
      const r = await stepDialog(split(it.caption)[0] || it.label, pic, { boxes: own ?? [], click: had, part: partOf(it) }, find);
      if (!r || left) return;
      if (own || find || r.boxes.length) { t.own[it.file] = { sha: it.sha256, w: it.w, h: it.h, boxes: r.boxes }; if (r.boxes.length) t.hide = true; }
      if (String(r.click) !== String(had)) { t.click[it.file] = r.click; t.size[it.file] = [it.w, it.h]; }
      if (r.part) t.part[it.file] = { sha: it.sha256, w: it.w, h: it.h, box: r.part }; else delete t.part[it.file];
      void saveT(); changed(); render();
      main.querySelector<HTMLElement>(`.tu-step[data-f="${CSS.escape(it.file)}"] [data-a="look"]`)?.focus();
    } catch (e) { toast(errText(e), true); }
    finally { looking = false; bmp?.close(); }
  }

  let exporting = false;
  const exportAs = (kind: string) => job(() => makeFile(kind));
  async function makeFile(kind: string): Promise<void> {
    const steps = included();
    if (!steps.length) return toast('Use at least one step.');
    if (exporting) return toast('An export is still running');
    if (t.hide && !await staleOk(t, steps)) return;
    exporting = true;
    const pics = new Map<number, Promise<ImageBitmap>>();
    const bar = document.createElement('div'); bar.className = 'toast keep'; bar.setAttribute('role', 'status');
    document.body.append(bar);
    try {
      const shots: Shot[] = [], hid = new Set<string>(), find = t.hide ? await privateFinder(settings) : null, told = { n: 0 };
      for (const [i, it] of steps.entries()) {
        bar.textContent = `Preparing step ${i + 1} of ${steps.length}…`;
        const bytes = await stepPicture(it, find, hid, told);
        /* the ring is already drawn, so exports get no cursor of their own */
        shots.push({ label: it.label, caption: it.caption, created: it.created, sha256: it.sha256, w: partOf(it)?.[2] ?? it.w, h: partOf(it)?.[3] ?? it.h, cursor: null, bytes });
      }
      /* what is covered in a picture does not stand beside it, or beside another step, either */
      const clean = find ? await wordCleaner(hid, settings) : (s: string) => s;
      for (const s of shots) { s.caption = clean(s.caption); s.label = clean(s.label); }
      const title = clean(t.title), base = fileBase(title);
      const o = { title, template: 'howto' as const, captions: true, rings: false, numbered: true };
      let out: Uint8Array, name: string;
      if (kind === 'pdf') { const { toPdf } = await import('../core/export'); out = await toPdf(shots, o, api.systemFont); name = `${base}.pdf`; }
      else if (kind === 'docx') { const { toDocx } = await import('../core/export'); out = await toDocx(shots, o); name = `${base}.docx`; }
      else if (kind === 'html') { const { toPage } = await import('../core/export'); out = await toPage(shots, o); name = `${base}.html`; }
      else if (kind === 'md') { const { toMarkdownZip } = await import('../core/export'); out = await toMarkdownZip(shots, o); name = `${base}.zip`; }
      else {
        const st = await storyOf(title, shots, steps);
        /* scene 0 is the title card; scene i shows step i. Pictures are decoded when first drawn, and those of scenes
           already passed are let go: exports walk the scenes forward, needing a scene and the next at most. */
        const open = pics;
        const pic = (i: number): Promise<ImageBitmap | null> => {
          if (i < 1 || i > shots.length) return Promise.resolve(null);
          for (const [k, p] of open) if (k < i - 1) { open.delete(k); void p.then(b => b.close(), () => undefined); }
          let p = open.get(i);
          if (!p) { p = createImageBitmap(new Blob([shots[i - 1].bytes as BlobPart])); open.set(i, p); }
          return p;
        };
        const video = await import('../story/video');
        if (kind === 'slides') { out = await video.makeHtml(st, pic); name = `${base} slideshow.html`; }
        else {
          let stop = false;
          bar.innerHTML = 'Making the video… <span>0%</span> <button class="btn" style="padding:2px 8px">Stop</button>';
          bar.querySelector('button')!.onclick = () => { stop = true; };
          const r = await video.makeVideo(st, pic, f => { bar.querySelector('span')!.textContent = `${Math.round(f * 100)}%`; }, () => stop);
          out = r.bytes; name = `${base}.${r.ext}`;
        }
      }
      bar.remove();
      const p = await api.saveFile(out, name);
      if (p) toast(`Saved ${p.split(/[\\/]/).pop()}${told.n ? `. ${told.n} private detail${told.n === 1 ? '' : 's'} blacked out` : ''}`);
    } catch (e) { const m = errText(e); toast(m === 'cancelled' ? 'Stopped' : m, m !== 'cancelled'); }
    finally {
      bar.remove(); exporting = false;
      /* stopped or not, the step pictures are freed */
      for (const p of pics.values()) void p.then(b => b.close(), () => undefined);
    }
  }

  /** The steps as a story: a title card, then each step zooming in on its click, with its title typed in. */
  async function storyOf(name: string, shots: Shot[], steps: Item[]) {
    const { newStory, sid, FULL } = await import('../story/model');
    const st = newStory(name);
    st.theme = 'light';
    st.scenes.push({ id: sid(), kind: 'text', title: name, caption: `${steps.length} steps`, seconds: 2.5, ease: 'ease', from: { ...FULL }, to: { ...FULL }, marks: [] });
    shots.forEach((s, i) => {
      const it = steps[i], [title, note] = split(s.caption);
      /* the camera moves from the whole screen to the area around the click */
      let to = { ...FULL };
      /* the click where it stands in the part that is shown */
      const p = partOf(it) ?? [0, 0, it.w, it.h], c = clickOf(it), at = c && [c[0] - p[0], c[1] - p[1]];
      if (at && s.w && s.h && at[0] >= 0 && at[1] >= 0 && at[0] <= s.w && at[1] <= s.h) {
        /* a view keeps the video's 16:9 shape on the picture, as Story's own views do */
        const ar = (16 / 9) * (s.h / s.w);
        let w = 0.55, h = w / ar;
        if (h > 1) { h = 1; w = ar; }
        to = { x: Math.min(1 - w, Math.max(0, at[0] / s.w - w / 2)), y: Math.min(1 - h, Math.max(0, at[1] / s.h - h / 2)), w, h };
      }
      st.scenes.push({ id: sid(), kind: 'picture', ref: { collection: '', file: '' }, title: '', caption: sceneCaption(i, title, note), seconds: Math.min(14, Math.max(4, 1.5 + `${title} ${note}`.split(/\s+/).length / 3)), ease: 'ease', from: { ...FULL }, to, marks: [] });
    });
    return st;
  }

  render();
  changed();
  /* new steps with a click and no title get a suggested title, and repeats are found, as the page opens: each step is
     tried once (a title cleared on purpose is not suggested again) */
  const fresh = items.filter(i => i.cursor && !split(i.caption)[0] && !t.tried.includes(i.file));
  if (fresh.length) {
    t.tried = t.tried.filter(f => items.some(i => i.file === f));
    void suggestTitles().then(async () => { if (main.isConnected) await findRepeats(new Set(fresh.map(i => i.file))); });
  }
}

/** Where the bubble goes: beside the click, on the emptiest place, so it covers nothing the reader needs. Null: no room. */
export function emptiest(W: number, H: number, x: number, y: number, a: number, r: number, gap: number, busy: (x: number, y: number) => number): [number, number] | null {
  let best: [number, number] | null = null, least = Infinity;
  for (const far of [1, 1.5, 2.2]) for (let k = 0; k < 16; k++) {
    const d = (a + r + gap) * far, cx = x + Math.cos(k * Math.PI / 8) * d, cy = y + Math.sin(k * Math.PI / 8) * d;
    if (cx - r < 0 || cx + r > W || cy - r < 0 || cy + r > H) continue;
    /* what it would cover; a place close by, and to the right, wins between equals */
    let n = far * 0.02 + (Math.cos(k * Math.PI / 8) < 0 ? 0.005 : 0);
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) if (i * i + j * j <= 16) n += busy(cx + (i / 4) * r, cy + (j / 4) * r) / 49;
    if (n < least) { least = n; best = [cx, cy]; }
  }
  return best;
}

/** How much there is to see around a point (0: one plain colour), from a small grey copy of the picture. */
function detail(src: OffscreenCanvas): (x: number, y: number) => number {
  const k = Math.min(1, 480 / Math.max(src.width, src.height)), w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, step = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  return (x, y) => {
    let lo = 255, hi = 0;
    for (let j = -step; j <= step; j++) for (let i = -step; i <= step; i++) {
      const p = (Math.max(0, Math.min(h - 1, Math.round(y * k) + j)) * w + Math.max(0, Math.min(w - 1, Math.round(x * k) + i))) * 4, v = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
    return (hi - lo) / 255;
  };
}

/** A round, 2x zoomed bubble of the area around the click, on an empty place near it, with a line back to it. */
function callout(g: OffscreenCanvasRenderingContext2D, src: OffscreenCanvas, x: number, y: number, lw: number): void {
  const W = src.width, H = src.height, a = Math.max(40, Math.min(W, H) * 0.07), r = a * 1.7;
  const at = emptiest(W, H, x, y, a, r, lw * 6, detail(src));
  if (!at) return;
  const [cx, cy] = at, far = Math.hypot(cx - x, cy - y), ux = (cx - x) / far, uy = (cy - y) / far;
  const snap = new OffscreenCanvas(W, H); snap.getContext('2d')!.drawImage(src, 0, 0);
  g.save();
  g.strokeStyle = accent(); g.lineWidth = lw * 1.2;
  g.beginPath(); g.moveTo(x + ux * a * 0.6, y + uy * a * 0.6); g.lineTo(cx - ux * r, cy - uy * r); g.stroke();
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.save(); g.clip();
  g.fillStyle = '#fff'; g.fillRect(cx - r, cy - r, r * 2, r * 2);
  g.drawImage(snap, x - r / 2, y - r / 2, r, r, cx - r, cy - r, r * 2, r * 2);
  g.restore();
  g.shadowColor = 'rgba(10,12,24,.3)'; g.shadowBlur = lw * 4;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  g.restore();
}

/** The chosen accent colour (Settings), for the callout in exported pictures. */
function accent(): string {
  try { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#0b7a75'; } catch { return '#0b7a75'; }
}

/** A step's caption in the video and web page: its number and title, then its note on the same line. */
export function sceneCaption(i: number, title: string, note: string): string {
  const said = [title, note.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' · ');
  return said ? `${i + 1}. ${said}` : `Step ${i + 1}`;
}

const LABEL = /^\W*(pass(word|wd|code|phrase)?|pwd|pin|key|secret|token|psk|otp|api[-_]?key)\W*([:=].*)?$/i;

/** The words a suggested title may use: none that are private, labels of private things, or on a line with either. */
export function titleWords(all: Word[], priv: Finding[]): Word[] {
  const hit = (w: Word) => priv.some(f => w.x < f.x + f.w && w.x + w.w > f.x && w.y < f.y + f.h && w.y + w.h > f.y);
  const lines = new Set<number>();
  for (const f of priv) for (const w of f.words) lines.add(w.line);
  for (const w of all) if (hit(w)) lines.add(w.line);
  return all.filter(w => !lines.has(w.line) && !LABEL.test(w.s));
}

export interface Gray { w: number; h: number; d: Uint8Array }

/** Two grey pictures are the same when they are the same size and almost no pixel differs by more than a little:
 *  at most 1 in 20 000, so a caret blink or noise passes but a typed word does not. */
export function nearlySame(a: Gray, b: Gray): boolean {
  if (a.w !== b.w || a.h !== b.h) return false;
  const limit = Math.floor(a.d.length / 20000);
  let n = 0;
  for (let p = 0; p < a.d.length; p++) if (Math.abs(a.d[p] - b.d[p]) > 24 && ++n > limit) return false;
  return true;
}
