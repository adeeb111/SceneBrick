// Collect: the screenshots folder as instant-photo cards. Each card shows the picture with its name (ss1, ss2 … or the
// name you gave it) and date on the white strip. Click to select, double-click to open, drag to reorder.
import { api, toast, errText, type Item, type LibInfo, type Meta } from '../api';
import { icons } from '../ui/icons';
import { esc, when, size, dialog, ask, blobUrl } from '../ui/dom';
import { settings, saveSettings, go } from './studio';
import { exportDialog } from './exporter';
import { drawCursorRing, weight } from '../core/marks';

let urls: string[] = [];
const selected = new Set<string>();

export async function collect(main: HTMLElement, arg: string): Promise<void> {
  urls.forEach(URL.revokeObjectURL); urls = [];
  const info = await api.info();
  const name = arg || info.active;
  const meta = await api.items(name);
  for (const f of [...selected]) if (!meta.items.some(i => i.file === f)) selected.delete(f);
  const total = Math.max(1, info.bytes);
  const coll = info.collections.find(c => c.name === name);
  main.innerHTML = `<div class="page">
    ${cloudWarning(info)}
    <div class="row" style="margin-bottom:4px"><h1 style="margin:0">${esc(name)}</h1>
      ${meta.evidence ? `<span class="chip on" title="Evidence: originals are never changed or cleaned up">${icons.lock} Evidence</span>` : ''}
      <span class="spacer"></span>
      <select class="pick" aria-label="Collection">${info.collections.map(c => `<option ${c.name === name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}${info.collections.some(c => c.name === name) ? '' : `<option selected>${esc(name)}</option>`}</select>
      <button class="btn" data-a="new">${icons.plus} New</button>
    </div>
    <p class="sub">${meta.items.length} picture${meta.items.length === 1 ? '' : 's'}${name === info.active ? ' · new captures go here' : ''}</p>
    <div class="row">
      ${name === info.active ? '' : `<button class="btn" data-a="active">${icons.check} Capture into this</button>`}
      <button class="btn ${settings.steps ? 'primary' : ''}" data-a="steps">${icons.steps} Steps ${settings.steps ? 'on' : 'off'}</button>
      <button class="btn" data-a="export" ${meta.items.length ? '' : 'disabled'}>${icons.doc} Export${selected.size ? ` ${selected.size}` : ''}</button>
      <button class="btn" data-a="folder">${icons.folder} Open folder</button>
      <button class="btn" data-a="evidence">${icons.lock} ${meta.evidence ? 'Evidence' : 'Creative'}</button>
      <span class="spacer"></span>
      <button class="btn ghost ${settings.scatter ? '' : 'on'}" data-a="neat" title="Neat">${icons.grid}</button>
      <button class="btn ghost ${settings.scatter ? 'on' : ''}" data-a="scatter" title="Scatter">${icons.scatter}</button>
      <button class="btn ghost" data-a="recycle" title="Recycle bin">${icons.trash} ${info.recycled || ''}</button>
    </div>
    <div class="row" style="margin-top:10px;gap:10px" title="Space used by the screenshots folder">
      <div class="bar" style="width:160px"><i style="width:${Math.min(100, ((coll?.bytes ?? 0) / total) * 100).toFixed(1)}%"></i></div>
      <span class="sub" style="margin:0;font-size:12px">${size(coll?.bytes ?? 0)} of ${size(info.bytes)}</span>
    </div>
    <div class="surface ${settings.scatter ? 'scatter' : ''}">
      ${meta.items.length ? `<div class="cards">${meta.items.map(card(meta)).join('')}</div>`
        : `<div class="empty">${icons.collect}<p>No pictures yet. Press ${esc(settings.hotkey || 'Print Screen')} and choose Add to tray.</p></div>`}
    </div></div>`;
  wire(main, name, meta, info);
  loadThumbs(main, name, meta.items);
}

function cloudWarning(info: LibInfo): string {
  if (!info.cloud || info.cloud_ok) return '';
  return `<div class="warn" style="margin-bottom:14px">${icons.open}<span>This folder syncs to the cloud, so every screenshot uploads too.</span>
    <span class="spacer"></span><button class="btn" data-a="pickroot">Pick another folder</button><button class="btn ghost" data-a="keepcloud">Keep it here</button></div>`;
}

const card = (meta: Meta) => (it: Item) => `<div class="card ${selected.has(it.file) ? 'sel' : ''}" draggable="true" data-f="${esc(it.file)}">
  <div class="ph"></div>
  <div class="strip">${meta.evidence ? `<span class="lock" title="Evidence">${icons.lock}</span>` : ''}<span class="lbl" title="${esc(it.label)}">${esc(it.label)}</span><span class="dt">${esc(when(it.created))}</span></div>
  <div class="acts"><button data-c="copy" title="Copy">${icons.copy}</button><button data-c="ocr" title="Copy the text in it">${icons.ocr}</button><button data-c="pin" title="Pin on screen">${icons.pin}</button>
  <button data-c="edit" title="Edit">${icons.edit}</button><button data-c="rename" title="Rename">${icons.text}</button><button data-c="delete" title="Delete">${icons.trash}</button></div></div>`;

function loadThumbs(main: HTMLElement, name: string, items: Item[]): void {
  const io = new IntersectionObserver(async entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const f = (en.target as HTMLElement).dataset.f!;
      try {
        const u = blobUrl(await api.read(name, f, true), 'image/jpeg');
        urls.push(u);
        (en.target.querySelector('.ph') as HTMLElement).style.backgroundImage = `url("${u}")`;
      } catch { /* a picture removed outside the app: the card stays blank */ }
    }
  }, { root: main, rootMargin: '300px' });
  items.forEach(it => { const c = main.querySelector(`.card[data-f="${CSS.escape(it.file)}"]`); if (c) io.observe(c); });
}

function wire(main: HTMLElement, name: string, meta: Meta, info: LibInfo): void {
  const rerender = () => go('collect', name);
  main.querySelector<HTMLSelectElement>('.pick')!.addEventListener('change', e => go('collect', (e.target as HTMLSelectElement).value));
  main.querySelector('.page')!.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    try {
      if (a === 'new') {
        const n = await ask('New collection', 'Name, e.g. Case 123');
        if (!n) return;
        const ev = await dialog('Evidence or Creative?', `<p style="margin:0">Evidence keeps every original untouched, records each picture's SHA-256 and never cleans up. Creative lets you edit freely.</p>`,
          [['creative', 'Creative'], ['evidence', 'Evidence', 'primary']]);
        const made = await api.newCollection(n, ev?.value === 'evidence');
        await api.setActive(made);
        return go('collect', made);
      }
      if (a === 'active') { await api.setActive(name); toast(`New captures go into ${name}`); return rerender(); }
      if (a === 'steps') { await api.setSteps(!settings.steps); settings.steps = !settings.steps; return rerender(); }
      if (a === 'folder') return void api.openFolder(name);
      if (a === 'recycle') return go('recycle');
      if (a === 'neat' || a === 'scatter') { await saveSettings({ scatter: a === 'scatter' }); return rerender(); }
      if (a === 'evidence') {
        if (meta.evidence) {
          const r = await dialog('Switch to Creative?', '<p style="margin:0">Edits will then change pictures in place, and clean-up may move old ones to the Recycle bin.</p>', [['', 'Cancel'], ['ok', 'Switch', 'primary']]);
          if (r?.value !== 'ok') return;
        }
        await api.setEvidence(name, !meta.evidence);
        return rerender();
      }
      if (a === 'export') {
        const files = selected.size ? meta.items.filter(i => selected.has(i.file)) : meta.items;
        return void exportDialog(name, files);
      }
      if (a === 'pickroot') {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const dir = await open({ directory: true, title: 'Where should screenshots go?' });
        if (typeof dir === 'string') { await api.setRoot(dir); return go('collect'); }
        return;
      }
      if (a === 'keepcloud') { await saveSettings({ cloud_ok: true }); return rerender(); }
    } catch (err) { return toast(errText(err), true); }

    const cardEl = t.closest<HTMLElement>('.card');
    if (!cardEl) return;
    const f = cardEl.dataset.f!;
    const it = meta.items.find(i => i.file === f)!;
    const c = t.closest<HTMLElement>('[data-c]')?.dataset.c;
    try {
      if (c === 'copy') { await api.copy(await api.read(name, f)); return toast(`${it.label} copied`); }
      if (c === 'ocr') {
        toast('Reading…');
        const { readWords, wordsToText } = await import('../core/ocr');
        const text = wordsToText(await readWords(new Blob([await api.read(name, f) as BlobPart]), settings.ocr_lang || 'eng'));
        if (!text.trim()) return toast('No text found.');
        await navigator.clipboard.writeText(text);
        return toast(`Text of ${it.label} copied`);
      }
      if (c === 'pin') return void api.pinBytes(await api.read(name, f));
      if (c === 'edit') {
        const scene = await api.sceneRead(name, it.label).catch(() => null);
        return scene ? go('draw', `${name}/${it.label}`) : go('edit', `${name}/${f}`);
      }
      if (c === 'rename') {
        const n = await ask('Rename', 'Name', it.label);
        if (n && n !== it.label) { await api.rename(name, f, n); return rerender(); }
        return;
      }
      if (c === 'delete') return void remove(name, meta, selected.has(f) ? [...selected] : [f]);
    } catch (err) { return toast(errText(err), true); }
    const me = e as MouseEvent;
    if (me.ctrlKey || me.metaKey) { if (selected.has(f)) selected.delete(f); else selected.add(f); }
    else if (me.shiftKey && selected.size) {
      const files = meta.items.map(i => i.file);
      const last = files.indexOf([...selected].pop()!), at = files.indexOf(f);
      files.slice(Math.min(last, at), Math.max(last, at) + 1).forEach(x => selected.add(x));
    } else { const only = selected.size === 1 && selected.has(f); selected.clear(); if (!only) selected.add(f); }
    main.querySelectorAll<HTMLElement>('.card').forEach(x => x.classList.toggle('sel', selected.has(x.dataset.f!)));
    const ex = main.querySelector<HTMLElement>('[data-a="export"]');
    if (ex) ex.innerHTML = `${icons.doc} Export${selected.size ? ` ${selected.size}` : ''}`;
  });
  main.querySelector('.page')!.addEventListener('dblclick', e => {
    const f = (e.target as HTMLElement).closest<HTMLElement>('.card')?.dataset.f;
    if (f && !(e.target as HTMLElement).closest('[data-c]')) void viewer(name, meta, f, rerender);
  });
  /* drag to reorder */
  let dragging = '';
  main.querySelectorAll<HTMLElement>('.card').forEach(cd => {
    cd.addEventListener('dragstart', () => { dragging = cd.dataset.f!; cd.classList.add('drag'); });
    cd.addEventListener('dragend', () => cd.classList.remove('drag'));
    cd.addEventListener('dragover', ev => ev.preventDefault());
    cd.addEventListener('drop', async ev => {
      ev.preventDefault();
      const to = cd.dataset.f!;
      if (!dragging || dragging === to) return;
      const files = meta.items.map(i => i.file).filter(x => x !== dragging);
      files.splice(files.indexOf(to), 0, dragging);
      await api.reorder(name, files);
      rerender();
    });
  });
  addEventListener('keydown', function onKey(ev) {
    if (!document.body.contains(main) || location.hash.slice(1).split('/')[0] !== 'collect') return removeEventListener('keydown', onKey);
    if ((ev.target as HTMLElement).closest('input,textarea,select,.dlg')) return;
    if (ev.key === 'Delete' && selected.size) void remove(name, meta, [...selected]);
    if (ev.ctrlKey && ev.key.toLowerCase() === 'a') { ev.preventDefault(); meta.items.forEach(i => selected.add(i.file)); rerender(); }
  });
  void info;
}

async function remove(name: string, meta: Meta, files: string[]): Promise<void> {
  if (meta.evidence) {
    const r = await dialog('Delete evidence?', `<p style="margin:0">${files.length} picture${files.length === 1 ? '' : 's'} from an Evidence collection go to the Recycle bin. You can restore them for 30 days.</p>`,
      [['', 'Cancel'], ['ok', 'Delete', 'primary']]);
    if (r?.value !== 'ok') return;
  }
  try {
    await api.remove(name, files);
    files.forEach(f => selected.delete(f));
    toast(`${files.length} moved to the Recycle bin`);
    go('collect', name);
  } catch (e) { toast(errText(e), true); }
}

/** A picture at full size, with its caption (Steps mode writes the step text here) and its SHA-256. */
async function viewer(name: string, meta: Meta, file: string, after: () => void): Promise<void> {
  let i = meta.items.findIndex(x => x.file === file);
  const v = document.createElement('div');
  v.className = 'viewer';
  document.body.append(v);
  let url = '';
  const show = async () => {
    const it = meta.items[i];
    URL.revokeObjectURL(url);
    const bytes = await api.read(name, it.file);
    let shown = bytes;
    if (it.cursor) {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0);
      drawCursorRing(g, it.cursor[0], it.cursor[1], weight(bmp.width, bmp.height));
      shown = new Uint8Array(await (await c.convertToBlob()).arrayBuffer());
    }
    url = blobUrl(shown);
    v.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px">
      <img src="${url}" alt="${esc(it.label)}">
      <div class="row" style="color:#fff;gap:12px"><b>${esc(it.label)}</b><span style="opacity:.7">${esc(when(it.created))} · ${it.w} × ${it.h}</span>
      ${it.sha256 ? `<span style="opacity:.5;font:11px ui-monospace,monospace" title="SHA-256 of the original">${it.sha256.slice(0, 16)}…</span>` : ''}</div>
      <textarea rows="2" style="width:min(700px,90vw)" placeholder="Caption: the first line is the step's title">${esc(it.caption)}</textarea>
      <div class="row"><button class="btn" data-v="prev">‹</button><button class="btn" data-v="next">›</button><button class="btn" data-v="close">Close</button></div></div>`;
    const ta = v.querySelector('textarea')!;
    ta.addEventListener('change', async () => { it.caption = ta.value; await api.caption(name, it.file, ta.value); });
  };
  const close = () => { URL.revokeObjectURL(url); v.remove(); removeEventListener('keydown', key); after(); };
  const key = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' && i < meta.items.length - 1) { i++; void show(); }
    if (e.key === 'ArrowLeft' && i > 0) { i--; void show(); }
  };
  addEventListener('keydown', key);
  v.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]')?.dataset.v;
    if (e.target === v || b === 'close') close();
    if (b === 'next' && i < meta.items.length - 1) { i++; void show(); }
    if (b === 'prev' && i > 0) { i--; void show(); }
  });
  await show();
}
