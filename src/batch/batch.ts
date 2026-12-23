// Batch: many pictures through the same steps (resize, crop, turn, watermark, black out private info), out as PNG,
// JPEG or WebP into a folder or a new collection. One picture at a time, so a run of thousands holds one picture in
// memory; it can be stopped between pictures. Originals are only read. Results never write over a file and carry
// pixels only. Step lists can be kept as presets.
import { lookToo, privateFinder, wordCleaner, type Finder } from '../core/blackout';
import { api, toast, errText, type Item } from '../api';
import { pickFromCollect } from '../studio/picker';
import { icons } from '../ui/icons';
import { esc, size, ask } from '../ui/dom';
import { settings, saveSettings, guardLeave } from '../studio/studio';
import { onClose } from '../studio/workspace';
import { allLooks, type Adj } from '../core/look/engine';

/* an edit without its id (ids are made new each time a look is used), to compare two looks' edits */
const strip = (a: Adj) => ({ ...a, id: '' });
import { applySteps, collectionLabel, encode, extFor, freeLabel, outName, newStep, sanitizePresets, STEP_NAMES, type Output, type Preset, type Step, type Ratio, type Corner } from '../core/batch';

type Source = { name: string; path?: string; file?: File; /** a picture in a collection */ at?: { collection: string; file: string } };
type Result = { name: string; to: string; before: number; after: number; err?: string };

/* kept while Studio is open, so leaving the page and coming back keeps the list and the steps */
const state: { inputs: Source[]; steps: Step[]; out: Output } = {
  inputs: [], steps: [newStep('resize')],
  out: { to: 'folder', dir: '', format: 'jpeg', quality: 0.85, name: '{name}' },
};
const MAX = 5000;
const keyOf = (s: Source) => (s.at ? `@${s.at.collection}/${s.at.file}` : s.path ?? `${s.name}:${s.file?.size}`);
const inCollect = (coll: string, items: Item[]): Source[] => items.map(i => ({ name: `${i.label}.png`, at: { collection: coll, file: i.file } }));
/** Pictures of a collection, put on the list before the page opens (Collect's Batch button). */
export function toBatch(coll: string, items: Item[]): void {
  const seen = new Set(state.inputs.map(keyOf));
  state.inputs.push(...inCollect(coll, items).filter(s => !seen.has(keyOf(s))).slice(0, MAX - state.inputs.length));
}

export async function batch(main: HTMLElement): Promise<void> {
  let presets = sanitizePresets(settings.batch);
  let running = false, stop = false, started = 0, chosen = '';
  /* progress kept outside the page, so a redraw during a run shows it again */
  let done = 0, total = 0;
  const results: Result[] = [];
  guardLeave(() => running, () => { stop = true; });

  /* the looks to choose from. A preset keeps its look whole: when that look has since been changed or deleted, the
     kept one is shown as its own choice, so the name never stands for edits other than those that will run */
  const lookSel = (s: Extract<Step, { kind: 'look' }>) => {
    const looks = allLooks(settings.looks), same = looks.find(l => l.id === s.id && JSON.stringify(l.list.map(strip)) === JSON.stringify(s.list.map(strip)));
    const kept = s.id && !same ? `kept:${s.id}` : '';
    const opts: [string, string][] = [['', 'Choose a look'], ...looks.map(l => [l.id, l.name] as [string, string]), ...(kept ? [[kept, `${s.name} (kept)`] as [string, string]] : [])];
    return `<select data-k="look" aria-label="Look">${opts.map(([o, l]) => `<option value="${esc(o)}" ${o === (kept || s.id) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  };
  const stepHtml = (s: Step, i: number) => {
    const sel = (k: string, opts: [string, string][], v: string) => `<select data-k="${k}" aria-label="${k}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const body = s.kind === 'resize'
      ? `<label>Width <input type="number" min="0" max="16000" data-k="w" value="${s.w}" style="width:84px"></label><label>Height <input type="number" min="0" max="16000" data-k="h" value="${s.h}" style="width:84px"></label><span class="sub" style="margin:0">0 = any. Never made bigger.</span>`
      : s.kind === 'crop' ? sel('ratio', [['1:1', 'Square'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9 wide'], ['9:16', '9:16 tall']], s.ratio) + '<span class="sub" style="margin:0">From the middle.</span>'
        : s.kind === 'rotate' ? sel('turn', [['0', 'No turn'], ['90', 'Right'], ['180', 'Upside down'], ['270', 'Left']], String(s.turn)) + sel('flip', [['', 'No flip'], ['h', 'Mirror'], ['v', 'Flip over']], s.flip)
          : s.kind === 'look' ? lookSel(s) + '<span class="sub" style="margin:0">Made in Edit. Auto is set for each picture; a frame makes it larger.</span>'
          : s.kind === 'watermark' ? `<input type="text" data-k="text" value="${esc(s.text)}" maxlength="80" aria-label="Watermark text" style="width:180px">${sel('pos', [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'Middle']], s.pos)}<label>Strength <input type="range" min="0.1" max="1" step="0.05" data-k="opacity" value="${s.opacity}"></label>`
            : '<span class="sub" style="margin:0">IPs, emails, tokens and keys: read with OCR, slower. Always done first, wherever it stands here.</span>';
    return `<div class="bt-step" data-i="${i}"><b>${STEP_NAMES[s.kind]}</b><div class="row">${body}</div>
      <div class="row bt-move"><button class="btn ghost" data-a="up" title="Earlier" aria-label="Earlier" ${i ? '' : 'disabled'}>↑</button><button class="btn ghost" data-a="down" title="Later" aria-label="Later" ${i < state.steps.length - 1 ? '' : 'disabled'}>↓</button><button class="btn ghost" data-a="del" title="Remove" aria-label="Remove">${icons.trash}</button></div></div>`;
  };

  const preview = () => {
    const first = state.inputs[0]?.name ?? 'photo.png';
    return outName(state.out.name, first, 1, Math.max(1, state.inputs.length), state.out.to === 'collection' ? 'png' : extFor(state.out.format, first));
  };

  function draw(): void {
    const o = state.out, n = state.inputs.length;
    main.innerHTML = `<div class="page bt"><h1>Batch</h1><p class="sub">Change many picture files at once. Originals never change.</p>
      <div class="bt-grid">
        <section class="tile bt-in" style="cursor:default" aria-label="Pictures">
          <b>${icons.import} Pictures</b>
          <div class="row"><button class="btn" data-a="collect">${icons.collect} From Collect</button><button class="btn" data-a="files">${icons.plus} Add pictures</button><button class="btn" data-a="folder">${icons.folder} Add a folder</button>
          ${n ? `<button class="btn ghost" data-a="clear">${icons.close} Clear</button>` : ''}</div>
          <p class="bt-count">${n ? `<b>${n}</b> picture${n === 1 ? '' : 's'}` : 'None yet. Drop pictures anywhere here.'}</p>
          ${n ? `<ul class="bt-names">${state.inputs.slice(0, 6).map(s => `<li>${esc(s.name)}</li>`).join('')}${n > 6 ? `<li class="sub">and ${n - 6} more</li>` : ''}</ul>` : ''}
        </section>
        <section class="tile bt-steps" style="cursor:default" aria-label="Steps">
          <b>${icons.steps} Steps</b>
          ${state.steps.map(stepHtml).join('') || '<p class="sub" style="margin:0">No steps: pictures are only converted.</p>'}
          <select data-a="add" aria-label="Add a step"><option value="">+ Add a step</option>${(Object.keys(STEP_NAMES) as Step['kind'][]).map(k => `<option value="${k}">${STEP_NAMES[k]}</option>`).join('')}</select>
        </section>
        <section class="tile bt-out" style="cursor:default" aria-label="Results">
          <b>${icons.save} Results</b>
          <div class="row"><label><input type="radio" name="to" value="folder" ${o.to === 'folder' ? 'checked' : ''}> A folder</label><label><input type="radio" name="to" value="collection" ${o.to === 'collection' ? 'checked' : ''}> A new collection</label></div>
          ${o.to === 'folder' ? `<div class="row"><button class="btn" data-a="dir">${icons.folder} ${o.dir ? 'Change' : 'Pick a folder'}</button><span class="bt-dir" title="${esc(o.dir)}">${esc(o.dir || 'None picked')}</span></div>` : ''}
          ${o.to === 'collection' ? '<p class="sub" style="margin:0">Kept as PNG.</p>' : `<div class="row"><label>As <select data-o="format"><option value="same" ${o.format === 'same' ? 'selected' : ''}>Same kind</option><option value="jpeg" ${o.format === 'jpeg' ? 'selected' : ''}>JPEG</option><option value="webp" ${o.format === 'webp' ? 'selected' : ''}>WebP</option><option value="png" ${o.format === 'png' ? 'selected' : ''}>PNG</option></select></label>
          ${o.format === 'png' ? '' : `<label>Quality <input type="range" min="0.4" max="1" step="0.05" data-o="quality" value="${o.quality}"><span>${Math.round(o.quality * 100)}</span></label>`}</div>`}
          <label class="row">Names <input type="text" data-o="name" value="${esc(o.name)}" style="flex:1" aria-label="Name pattern"></label>
          <p class="sub" style="margin:0">{name} {n} {date} · <span class="bt-preview">${esc(preview())}</span></p>
          <p class="sub" style="margin:0">${icons.lock} Notes inside pictures (place, date, camera) are left out.</p>
        </section>
      </div>
      <div class="row bt-run">
        ${running ? `<button class="btn" data-a="stop">${icons.stop} Stop</button>` : `<button class="btn primary" data-a="run">${icons.play} Run</button>`}
        <span class="bar bt-bar" style="width:260px" ${running ? '' : 'hidden'}><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></span><span class="bt-prog sub" style="margin:0">${running ? `${Math.min(done + 1, total)} of ${total}` : ''}</span>
        <span class="spacer"></span>
        <select data-a="preset" aria-label="Presets"><option value="">Presets…</option>${presets.map(p => `<option value="${esc(p.id)}" ${p.id === chosen ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <button class="btn ghost" data-a="keep">${icons.plus} Keep as preset</button>
        ${presets.length ? `<button class="btn ghost" data-a="forget" title="Remove the chosen preset">${icons.trash}</button>` : ''}
      </div>
      <div class="bt-results"></div></div>`;
    showResults();
  }

  function showResults(): void {
    const box = main.querySelector('.bt-results');
    if (!box || !results.length) return;
    const ok = results.filter(r => !r.err), bad = results.filter(r => r.err);
    const before = ok.reduce((s, r) => s + r.before, 0), after = ok.reduce((s, r) => s + r.after, 0);
    const pct = before ? Math.round((after / before) * 100) : 100;
    /* failures first, then the last 100: a run of thousands stays a short page */
    const rows = [...bad, ...ok.slice(-100)];
    box.innerHTML = `<div class="row bt-sum"><b>${ok.length} done</b>${bad.length ? `<span class="bad">${bad.length} failed</span>` : ''}
      <span class="bar" style="width:160px" title="${pct}% of the size"><i style="width:${Math.min(100, pct)}%"></i></span><span class="sub" style="margin:0">${size(before)} → ${size(after)}</span></div>
      <table class="bt-table"><tbody>${rows.map(r => `<tr class="${r.err ? 'bad' : ''}"><td>${r.err ? icons.close : icons.check}</td><td>${esc(r.name)}</td><td>${r.err ? esc(r.err) : esc(r.to)}</td>
        <td>${r.err ? '' : `<span class="bar" style="width:80px"><i style="width:${Math.min(100, Math.round((r.after / Math.max(1, r.before)) * 100))}%"></i></span>`}</td><td class="sub">${r.err ? '' : size(r.after)}</td></tr>`).join('')}</tbody></table>`;
  }

  const add = (list: Source[]) => {
    const seen = new Set(state.inputs.map(keyOf));
    for (const s of list) if (state.inputs.length < MAX && !seen.has(keyOf(s))) state.inputs.push(s);
    if (list.length && state.inputs.length >= MAX) toast(`${MAX} pictures at most in one run.`, true);
    draw();
  };
  const fromPaths = (p: string[]) => p.map(path => ({ name: path.split(/[\\/]/).pop() ?? path, path }));

  async function run(): Promise<void> {
    if (running) return;
    if (!state.inputs.length) return toast('Add pictures first.');
    if (state.out.to === 'folder' && !state.out.dir) return toast('Pick a folder for the results.', true);
    if (state.steps.some(s => s.kind === 'look' && !s.list.length)) return toast('Choose a look for the Look step.', true);
    running = true; stop = false; results.length = 0; started = Date.now();
    const steps = state.steps.map(s => ({ ...s })), out = { ...state.out }, list = [...state.inputs];
    let target = '';
    const used = new Set<string>();
    done = 0; total = list.length;
    /* what was covered so far: it does not stand in a result's name either */
    const said = new Set<string>();
    let hidden = 0, finder: Finder | undefined;
    draw();
    try {
      if (out.to === 'collection') target = await api.newCollection(`Batch ${new Date().toLocaleDateString()}`, false);
      const find = steps.some(s => s.kind === 'private') ? await privateFinder(settings) : undefined;
      finder = find;
      const open = async (s: Source) => { const bytes = s.at ? await api.read(s.at.collection, s.at.file) : s.path ? await api.readStartFile(s.path) : new Uint8Array(await s.file!.arrayBuffer()); return { bytes, bmp: await createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: 'from-image' }) }; };
      const step = (i: number, what: string) => {
        /* looked up each time: a redraw during the run makes new ones */
        const prog = main.querySelector<HTMLElement>('.bt-prog'), bar = main.querySelector<HTMLElement>('.bt-bar > i');
        if (prog) prog.textContent = `${what}${i + 1} of ${list.length}`;
        bar?.setAttribute('style', `width:${Math.round((i / list.length) * 100)}%`);
      };
      /* every picture is read before the first name is made: what is private in the last one can stand in the first one's name */
      const known = new Map<Source, Awaited<ReturnType<Finder>>>();
      if (find && out.name.includes('{name}')) for (const [i, s] of list.entries()) {
        if (stop) break;
        step(i, 'Reading ');
        try {
          const { bmp } = await open(s), c = new OffscreenCanvas(bmp.width, bmp.height);
          c.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, 0, 0); bmp.close();
          const got = await find(c); c.width = c.height = 0;
          known.set(s, got); got.forEach(f => f.text && said.add(f.text));
        } catch { /* said when its turn comes below */ }
        if (i % 4 === 3) await new Promise(r => setTimeout(r, 0));
      }
      const clean = find ? await wordCleaner(said, settings) : undefined;
      for (const [i, s] of list.entries()) {
        if (stop) break;
        done = i;
        step(i, '');
        try {
          const { bytes, bmp } = await open(s);
          const c = await applySteps(bmp, steps, find && (async cv => { const got = known.get(s) ?? await find(cv); hidden += got.length; return got; }));
          bmp.close();
          /* a collection holds PNGs: made one straight away, not a JPEG first */
          const ext = out.to === 'collection' ? 'png' : extFor(out.format, s.name), own = clean ? `${clean(s.name.replace(/\.[^.]+$/, ''))}.${ext}` : s.name, name = outName(out.name, own, i + 1, list.length, ext);
          const enc = await encode(c, ext, out.quality);
          const to = out.to === 'folder' ? await api.batchWrite(out.dir, name, enc) : (await api.saveNamed(target, freeLabel(collectionLabel(name.replace(/\.\w+$/, '')), used), enc)).label;
          results.push({ name: s.name, to, before: bytes.length, after: enc.length });
        } catch (e) { results.push({ name: s.name, to: '', before: 0, after: 0, err: errText(e) }); }
        /* let the page draw and the Stop button be pressed between pictures */
        if (i % 4 === 3) { showResults(); await new Promise(r => setTimeout(r, 0)); }
      }
    } catch (e) { running = false; toast(errText(e), true); return draw(); }
    running = false;
    const bad = results.filter(r => r.err).length, ok = results.length - bad;
    const asked = steps.some(s => s.kind === 'private');
    toast(`${stop ? `Stopped: ${ok} done` : bad ? `${ok} done, ${bad} failed` : `${ok} done${out.to === 'collection' ? ` in ${target}` : ''}`}${asked ? `, ${hidden} private detail${hidden === 1 ? '' : 's'} blacked out. ${lookToo(finder)}` : ''}`, bad > 0);
    draw();
  }

  main.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a;
    if (!a) return;
    const i = Number((e.target as HTMLElement).closest<HTMLElement>('.bt-step')?.dataset.i ?? -1);
    if (a === 'collect') { const got = await pickFromCollect(); if (got) add(inCollect(got.coll, got.items)); return; }
    if (a === 'files') return add(fromPaths(await api.pick('picture', true)));
    if (a === 'folder') { const p = await api.pick('pictures-folder'); if (p.length) add(fromPaths(p)); else toast('No pictures in that folder.'); return; }
    if (a === 'clear') { state.inputs = []; results.length = 0; return draw(); }
    if (a === 'dir') { const [d] = await api.pick('output'); if (d) { state.out.dir = d; draw(); } return; }
    if (a === 'run') return run();
    /* a double-click on Run lands its second click on Stop: ignore that one */
    if (a === 'stop') { if (Date.now() - started > 400) stop = true; return; }
    if (a === 'up' && i > 0) [state.steps[i - 1], state.steps[i]] = [state.steps[i], state.steps[i - 1]];
    if (a === 'down' && i < state.steps.length - 1) [state.steps[i + 1], state.steps[i]] = [state.steps[i], state.steps[i + 1]];
    if (a === 'del') state.steps.splice(i, 1);
    if (a === 'keep') {
      const name = await ask('Keep as preset', 'Name', 'My preset');
      if (!name) return;
      const { dir: _dir, ...rest } = state.out;
      presets = [...presets, { id: Math.random().toString(36).slice(2, 10), name: name.slice(0, 60), steps: state.steps.map(s => ({ ...s })), out: rest }];
      try { await saveSettings({ batch: presets }); toast('Kept'); } catch (err) { toast(errText(err), true); }
    }
    if (a === 'forget') {
      const id = chosen;
      if (!id) return toast('Choose a preset first.');
      const had = presets;
      presets = presets.filter(p => p.id !== id);
      chosen = '';
      try {
        await saveSettings({ batch: presets });
        toast('Preset deleted', false, { label: 'Undo', run: () => { presets = had; chosen = id; void saveSettings({ batch: presets }).catch(err => toast(errText(err), true)); if (main.querySelector('.bt')) draw(); } });
      } catch (err) { toast(errText(err), true); }
    }
    draw();
  });

  main.addEventListener('change', e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.a === 'add' && t.value) { state.steps.push(newStep(t.value as Step['kind'])); return draw(); }
    if (t.dataset.a === 'preset') {
      chosen = t.value;
      const p = presets.find(x => x.id === t.value) as Preset | undefined;
      if (p) { state.steps = p.steps.map(s => ({ ...s })); state.out = { ...p.out, dir: state.out.dir }; }
      draw();
      return;
    }
    if (t instanceof HTMLInputElement && t.name === 'to') { state.out.to = t.value as Output['to']; return draw(); }
    if (t.dataset.o === 'format') { state.out.format = t.value as Output['format']; return draw(); }
  });
  /* typing and sliding update the steps without redrawing, so the field keeps its focus */
  main.addEventListener('input', e => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.o === 'quality') { state.out.quality = Number(t.value); t.nextElementSibling!.textContent = String(Math.round(state.out.quality * 100)); return; }
    if (t.dataset.o === 'name') { state.out.name = t.value; main.querySelector('.bt-preview')!.textContent = preview(); return; }
    const i = Number(t.closest<HTMLElement>('.bt-step')?.dataset.i ?? -1), s = state.steps[i], k = t.dataset.k;
    if (!s || !k) return;
    if (s.kind === 'resize' && (k === 'w' || k === 'h')) s[k] = Math.max(0, Math.min(16000, Math.round(Number(t.value) || 0)));
    if (s.kind === 'crop' && k === 'ratio') s.ratio = t.value as Ratio;
    if (s.kind === 'rotate' && k === 'turn') s.turn = Number(t.value) as 0 | 90 | 180 | 270;
    if (s.kind === 'rotate' && k === 'flip') s.flip = t.value as '' | 'h' | 'v';
    if (s.kind === 'watermark' && k === 'text') s.text = t.value.slice(0, 80);
    if (s.kind === 'watermark' && k === 'pos') s.pos = t.value as Corner;
    if (s.kind === 'watermark' && k === 'opacity') s.opacity = Number(t.value);
    if (s.kind === 'look' && k === 'look') {
      const l = allLooks(settings.looks).find(x => x.id === t.value);
      /* a look no longer listed (kept in a preset) stays as it was */
      if (l) Object.assign(s, { id: l.id, name: l.name, list: l.list });
      else if (!t.value) Object.assign(s, { id: '', name: '', list: [] });
      /* "kept:" is the preset's own copy: it stays as it is */
    }
  });
  /* pictures dropped on this page join the list (Studio sends them here instead of to a collection) */
  main.addEventListener('batch-drop', e => {
    const files = (e as CustomEvent<File[]>).detail.filter(f => /\.(png|jpe?g|bmp|gif|webp)$/i.test(f.name));
    if (!files.length) return toast('Drop PNG, JPEG, BMP, GIF or WebP pictures.', true);
    add(files.map(file => ({ name: file.name, file })));
  });

  /* pictures sent from Explorer (right-click > Batch with SceneBrick, or Send to) */
  const fromExplorer = async () => { const p = await api.batchTake().catch(() => [] as string[]); if (p.length) add(fromPaths(p)); };
  const { listen } = await import('@tauri-apps/api/event');
  const off = await listen('batch-files', () => void fromExplorer());
  onClose(off);
  draw();
  await fromExplorer();
}
