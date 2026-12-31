// Collect: the screenshots folder as instant-photo cards. Each card shows the picture with its name (ss1, ss2 … or the
// name you gave it) and date on the white strip. Click to select, double-click to open, drag to reorder.
import { api, toast, errText, type Item, type LibInfo, type Meta } from '../api';
import { os } from '../core/os';
import { icons } from '../ui/icons';
import { el, esc, when, dialog, ask, blobUrl, trackDialog, trapTab } from '../ui/dom';
import { settings, saveSettings, go, toggleSteps, captureKey, keyNote } from './studio';
import { onClose } from './workspace';
import { exportDialog } from './exporter';
import { drawCursorRing, weight } from '../core/marks';
import type { Word } from '../core/ocr';
import { hasFiles, importDropped, droppedFiles, ownDrag } from './drop';
import { matches as found, takenAt, NO_APP } from '../core/find';
import { zoned } from '../core/time';

let urls: string[] = [];
let query = '';
/* the program and the days back the page is narrowed to */
let app = '', days = 0;
const matches = (it: Item) => found(it, { q: query, app, days });
const selected = new Set<string>();
let shownName = '', activeThen = '';
/* one keyboard handler for the page: each refresh replaces it instead of adding another */
let pageKeys: ((e: KeyboardEvent) => void) | null = null;
/* set while a delete or a join runs, so a second press does not do it twice */
let busy = false;

/** The thumbnails of the page shown, and what watches them; let go on each refresh and when the page is left. */
let thumbsIo: IntersectionObserver | null = null, hooked = false;
function dropThumbs(): void {
  thumbsIo?.disconnect(); thumbsIo = null;
  urls.forEach(URL.revokeObjectURL); urls = [];
}

export async function collect(main: HTMLElement, arg: string): Promise<void> {
  dropThumbs();
  if (!hooked) { hooked = true; onClose(() => { hooked = false; dropThumbs(); if (pageKeys) { removeEventListener('keydown', pageKeys); pageKeys = null; } }); }
  const info = await api.info();
  /* back to the one looked at last, unless new pictures came into the active one meanwhile */
  const now = `${info.active}/${info.collections.find(c => c.name === info.active)?.count}`;
  const name = arg || (now === activeThen && info.collections.some(c => c.name === shownName) ? shownName : info.active);
  activeThen = now;
  const aiOn = await api.aiMode().then(m => m !== 'off', () => false);
  const meta = await api.items(name);
  /* a selection belongs to one collection: ss1 here is not ss1 there */
  if (name !== shownName) { selected.clear(); shownName = name; query = ''; app = ''; days = 0; }
  const here = new Set(meta.items.map(i => i.file));
  for (const f of [...selected]) if (!here.has(f)) selected.delete(f);
  const apps = [...new Set(meta.items.map(i => i.shot?.app || NO_APP))].sort((a, b) => a.localeCompare(b));
  if (app && !apps.includes(app)) app = '';
  main.innerHTML = `<div class="page">${meta.items.length ? cardSprite() : ''}
    ${cloudWarning(info)}
    <div class="row" style="margin-bottom:4px"><h1 style="margin:0">${esc(name)}</h1>
      ${meta.evidence ? `<span class="chip on" title="Evidence: originals are never changed or cleaned up">${icons.lock} Evidence</span>` : ''}
      ${meta.ai && !meta.evidence && aiOn ? `<button class="chip on" data-a="ai" title="AI apps can see this collection. Change it in Settings">${icons.spark} AI apps can see this</button>` : ''}
      ${meta.evidence || meta.items.some(i => i.protected) ? `<button class="btn ghost" data-a="verify" title="Check every original against its recorded SHA-256, and the history">${icons.check} Verify</button>` : ''}
      <span class="spacer"></span>
      <select class="pick" aria-label="Collection">${info.collections.map(c => `<option ${c.name === name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}${info.collections.some(c => c.name === name) ? '' : `<option selected>${esc(name)}</option>`}</select>
      <button class="btn" data-a="new">${icons.plus} New</button>
    </div>
    <p class="sub">${meta.items.length} picture${meta.items.length === 1 ? '' : 's'}${name === info.active ? ' · new captures go here' : ''}</p>
    <div class="row cl-bar">
      <b data-sel class="cl-n" role="status"></b>
      ${name === info.active ? '' : `<button class="btn" data-none data-a="active">${icons.check} Capture into this</button>`}
      <button class="btn" data-none data-a="add" title="Add pictures from this PC, such as photos your phone sent">${icons.import} Add</button>
      <button class="btn" data-a="export" ${meta.items.length ? '' : 'disabled'}>${icons.export} Export</button>
      <button class="btn" data-a="phone" ${meta.items.length ? '' : 'disabled'} title="${os('Send to phone: Nearby sharing, Phone Link, Mail and other apps', 'Shows the files in their folder, to send from there')}">${icons.phone} <span class="wd">Send</span></button>
      <button class="btn" data-sel data-a="compare" title="Select two pictures to compare">${icons.compare} <span class="wd">Compare</span></button>
      <button class="btn" data-sel data-a="stitch" title="Join overlapping screenshots top to bottom">${icons.stitch} <span class="wd">Stitch</span></button>
      <button class="btn" data-sel data-a="batch" title="The same steps for all of them: resize, watermark, black out private info">${icons.batch} <span class="wd">Batch</span></button>
      ${meta.evidence ? '' : `<button class="btn" data-sel data-a="move" title="Move to another collection">${icons.folder} <span class="wd">Move</span></button>`}
      <button class="btn" data-a="tutorial" ${meta.items.length ? '' : 'disabled'} title="Turn these pictures into a step-by-step tutorial">${icons.guide} <span class="wt">Tutorial</span></button>
      <button class="btn" data-a="incident">${icons.flag} <span class="wt">Incident</span></button>
      <button class="btn" data-sel data-a="delsel" title="Delete (Delete)">${icons.trash} <span class="wd">Delete</span></button>
      <button class="btn ghost" data-sel data-a="clear" title="Select nothing (Esc)" aria-label="Select nothing">${icons.close}</button>
      <button class="btn ${settings.steps ? 'on' : ''}" data-none data-a="steps" aria-pressed="${!!settings.steps}" title="Every capture becomes a numbered step of a guide">${icons.steps} ${settings.steps ? 'Steps are on' : 'Record steps'}</button>
      <select data-none data-more data-menu aria-label="More" style="width:92px"><option value="">More…</option><option value="folder">Open folder</option><optgroup label="Sort"><option value="sort:name">By name</option><option value="sort:old">Oldest first</option><option value="sort:new">Newest first</option></optgroup><option value="pack">Save as a project file</option><option value="evidence">${meta.evidence ? 'Stop protecting new pictures…' : 'Make this Evidence…'}</option><option value="rename">Rename this collection</option><option value="delete">Delete this collection</option></select>
      <span class="row cl-view" style="margin-left:auto;flex-wrap:nowrap;gap:2px"><button class="btn ghost ${settings.scatter ? '' : 'on'}" data-a="neat" title="Neat" aria-label="Neat" aria-pressed="${!settings.scatter}">${icons.grid}</button>
      <button class="btn ghost ${settings.scatter ? 'on' : ''}" data-a="scatter" title="Scatter" aria-label="Scatter" aria-pressed="${!!settings.scatter}">${icons.scatter}</button>
      <button class="btn ghost" data-a="recycle" title="Recycle bin" aria-label="Recycle bin${info.recycled ? ` (${info.recycled})` : ''}">${icons.bin} ${info.recycled || ''}</button></span>
    </div>
    <div class="row" style="margin-top:12px"><input type="search" class="find" aria-label="Search" placeholder="Search names, captions, programs and the text in pictures" style="flex:1;max-width:460px" value="${esc(query)}">
      ${apps.length > 1 ? `<select data-k="app" aria-label="Program"><option value="">Any program</option>${apps.map(a => `<option value="${esc(a)}" ${a === app ? 'selected' : ''}>${a === NO_APP ? 'Not known' : esc(a)}</option>`).join('')}</select>` : ''}
      <select data-k="days" aria-label="When">${[[0, 'Any time'], [1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days'], [365, 'Last year']].map(([d, l]) => `<option value="${d}" ${d === days ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn ghost" data-a="seen" ${meta.items.length ? '' : 'disabled'} title="Pictures that look alike, and errors that came back">${icons.seen} Seen before</button>
      <button class="btn ghost" data-a="readall" title="Read the text in every picture so search finds it">${icons.ocr} Read all</button></div>
    <p class="sub other" style="margin:10px 0 0" hidden></p>
    <div class="surface ${settings.scatter ? 'scatter' : ''}">
      ${meta.items.length ? `<div class="cards">${meta.items.map(card(meta)).join('')}</div><p class="sub nohit" ${meta.items.some(matches) && !unreadNow(meta) ? 'hidden' : ''}>${noHit(meta)}</p>`
        : `<div class="empty">${icons.collect}<p>No pictures yet. Press ${esc(captureKey())}, drag over what you want, press Enter.</p><button class="btn primary" data-a="shoot">${icons.region} Take a screenshot</button><div class="ps-note"></div></div>`}
    </div></div>`;
  wire(main, name, meta);
  void keyNote(main.querySelector('.ps-note'));
  updateSel(main);
  loadThumbs(main, name, meta.items);
}

/** Nothing found: pictures whose text was not read yet may still hold the words. */
const unreadNow = (meta: Meta) => (query.trim() ? meta.items.filter(i => i.text == null && !i.missing).length : 0);
function noHit(meta: Meta): string {
  const n = unreadNow(meta);
  return n ? `${meta.items.some(matches) ? '' : 'Nothing found. '}The text in ${n} picture${n === 1 ? ' is' : 's is'} not read yet. <button class="btn" data-a="readall">${icons.ocr} Read ${n === 1 ? 'it' : 'them'}</button>` : 'No picture here matches.';
}

function cloudWarning(info: LibInfo): string {
  if (!info.cloud || info.cloud_ok) return '';
  return `<div class="warn" style="margin-bottom:14px">${icons.open}<span>This folder syncs to the cloud, so every screenshot uploads too.</span>
    <span class="spacer"></span><button class="btn" data-a="pickroot">Pick another folder</button><button class="btn ghost" data-a="keepcloud">Keep it here</button></div>`;
}

/* The card icons are drawn once per page and each card points at them: 2,000 cards each holding copies of every
   icon made a big collection slow to open. */
const CARD_ICONS = ['lock', 'copy', 'edit', 'out', 'more', 'check'] as const;
const ic = Object.fromEntries(CARD_ICONS.map(k => [k, `<svg><use href="#cic-${k}"/></svg>`])) as Record<typeof CARD_ICONS[number], string>;
const cardSprite = () => `<svg class="cic" aria-hidden="true" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden">${CARD_ICONS.map(k => {
  const svg = icons[k];
  /* the icon's own look (viewBox, stroke) moves onto the symbol, so each card's copy is only a pointer */
  return `<symbol id="cic-${k}"${svg.slice(4, svg.indexOf('>'))}>${svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'))}</symbol>`;
}).join('')}</svg>`;

/* what the last Verify found changed, until the program closes */
const bad = new Set<string>();
const card = (meta: Meta) => (it: Item) => `<div class="card ${selected.has(it.file) ? 'sel' : ''} ${it.missing ? 'missing' : ''}" ${matches(it) ? '' : 'hidden'} draggable="true" tabindex="0" role="button" aria-pressed="${selected.has(it.file)}" aria-label="${esc(it.label)}" data-f="${esc(it.file)}">
  <div class="ph"></div><span class="tick">${ic.check}</span>
  <div class="strip">${bad.has(`${it.sha256} ${it.file}`) ? '<span class="lock" style="color:var(--danger)">Changed</span>' : (it.protected || (meta.evidence && !it.edited)) && !it.sha256 ? '<b class="lock" style="color:var(--danger)" title="Not recorded: put into the folder by hand, without a SHA-256">?</b>' : it.protected || (meta.evidence && !it.edited) ? `<span class="lock" title="Evidence original: never changed">${ic.lock}</span>` : meta.evidence ? `<span class="lock" title="Edited copy, not an original">${ic.edit}</span>` : ''}<span class="lbl" title="${esc(it.label)}">${esc(it.label)}</span><span class="dt">${it.missing ? 'Missing' : esc(when(takenAt(it)))}</span></div>
  <div class="acts"><button tabindex="-1" data-c="dragout" title="Drag out to another app or a folder" aria-label="Drag out: ${esc(it.label)}">${ic.out}</button><button tabindex="-1" data-c="copy" title="Copy" aria-label="Copy: ${esc(it.label)}">${ic.copy}</button><button tabindex="-1" data-c="edit" title="Edit" aria-label="Edit: ${esc(it.label)}">${ic.edit}</button><button tabindex="-1" data-c="more" title="More" aria-label="More: ${esc(it.label)}" aria-haspopup="menu">${ic.more}</button></div></div>`;

function loadThumbs(main: HTMLElement, name: string, items: Item[]): void {
  thumbsIo?.disconnect();
  /* three at a time, the one that came into view last first: scrolling far down does not wait for all above it */
  const wait: Element[] = [];
  let lanes = 0;
  const lane = async () => {
    lanes++;
    for (let c = wait.pop(); c; c = wait.pop()) {
      try {
        const bytes = await api.read(name, (c as HTMLElement).dataset.f!, true);
        /* the page was refreshed or left meanwhile */
        if (thumbsIo !== io) return;
        const u = blobUrl(bytes, 'image/jpeg');
        urls.push(u);
        (c.querySelector('.ph') as HTMLElement).style.backgroundImage = `url("${u}")`;
      } catch (e) { if (errText(e) === 'damaged') c.querySelector('.ph')!.innerHTML = '<span class="sub" style="display:grid;place-items:center;height:100%;margin:0">Damaged file</span>'; /* one removed outside the app stays blank */ }
    }
    lanes--;
  };
  const io = thumbsIo = new IntersectionObserver(entries => {
    const seen = entries.filter(en => en.isIntersecting).map(en => en.target);
    seen.forEach(c => io.unobserve(c));
    wait.push(...seen.reverse());
    while (lanes < 3 && wait.length) void lane();
  }, { root: main.closest('main'), rootMargin: '300px' });
  /* one pass over the cards (a search per picture made a big collection slow to open) */
  const cards = new Map<string, Element>();
  main.querySelectorAll<HTMLElement>('.card').forEach(c => { if (!cards.has(c.dataset.f!)) cards.set(c.dataset.f!, c); });
  items.forEach(it => { const c = cards.get(it.file); if (c) io.observe(c); });
}

function wire(main: HTMLElement, name: string, meta: Meta): void {
  /* refreshed only while this collection is still shown: a late answer must not pull the person back from another page */
  const rerender = () => (stillShown(name) ? go('collect', name) : Promise.resolve());
  /* a refresh rebuilds the page: the focus goes back to the same button instead of falling to the page */
  const again = async (a: string) => { await rerender(); document.querySelector<HTMLElement>(`.page [data-a="${a}"]`)?.focus(); };
  const find = main.querySelector<HTMLInputElement>('.find')!;
  /* the cards the search shows; also after the viewer closes, as a caption typed there may now match or not */
  const applyFind = () => {
    const shown = new Set(meta.items.filter(matches).map(i => i.file));
    main.querySelectorAll<HTMLElement>('.card').forEach(c => { c.hidden = !shown.has(c.dataset.f!); });
    const none = main.querySelector<HTMLElement>('.nohit');
    if (none) { none.innerHTML = noHit(meta); none.hidden = shown.size > 0 && !unreadNow(meta); }
    void elsewhere();
    let dropped = false;
    for (const f of [...selected]) if (!shown.has(f)) { selected.delete(f); dropped = true; }
    if (dropped) updateSel(main);
  };
  /* the words can stand in another collection: said, with a button that goes there */
  const elsewhere = async () => {
    const box = main.querySelector<HTMLElement>('.other')!, q = query.trim();
    if (!q) { box.hidden = true; return; }
    const hits: [string, number][] = [];
    for (const c of (await api.info()).collections) {
      if (c.name === name || !c.count) continue;
      const n = (await api.items(c.name).catch(() => null))?.items.filter(i => found(i, { q, app: '', days: 0 })).length ?? 0;
      if (q !== query.trim() || !main.isConnected) return;
      if (n) hits.push([c.name, n]);
    }
    box.innerHTML = `Also in ${hits.map(([c, n]) => `<button class="btn" data-other="${esc(c)}">${esc(c)} · ${n}</button>`).join(' ')}`;
    box.hidden = !hits.length;
  };
  main.querySelector('.other')!.addEventListener('click', e => {
    const to = (e.target as HTMLElement).closest<HTMLElement>('[data-other]')?.dataset.other;
    if (!to) return;
    /* the search goes along */
    selected.clear(); shownName = to; app = ''; days = 0;
    void go('collect', to);
  });
  /* once typing pauses: every key would search the text of every picture */
  let typed: ReturnType<typeof setTimeout> | undefined;
  find.addEventListener('input', () => { query = find.value; clearTimeout(typed); typed = setTimeout(() => { if (main.isConnected) applyFind(); }, 120); });
  main.querySelector('[data-k="app"]')?.addEventListener('change', e => { app = (e.target as HTMLSelectElement).value; applyFind(); });
  main.querySelector('[data-k="days"]')!.addEventListener('change', e => { days = Number((e.target as HTMLSelectElement).value); applyFind(); });
  /* nothing the viewer changes (only captions, saved as typed) is on a card: the page is not rebuilt when it closes. One
     made meanwhile (a new capture) has the captions from before */
  const afterViewer = async () => { if (stillShown(name)) { if (main.isConnected) applyFind(); else await go('collect', name); } };
  main.querySelector<HTMLSelectElement>('.pick')!.addEventListener('change', e => go('collect', (e.target as HTMLSelectElement).value));
  /* the pictures an action is for: the selected ones, else the ones the search shows; a missing original is left out */
  const chosen = () => meta.items.filter(i => !i.missing && (selected.size ? selected.has(i.file) : matches(i)));
  /* one thing done with one picture: from its buttons or from its menu */
  const run = async (cardEl: HTMLElement, c: string): Promise<void> => {
    const f = cardEl.dataset.f!, it = meta.items.find(i => i.file === f)!;
    try {
      if (c === 'copy') { await api.copy(await api.read(name, f)); return toast(`${it.label} copied`); }
      if (c === 'ocr') {
        toast('Reading…');
        const { readWords, toCheck, wordsToText, worthCopying } = await import('../core/ocr');
        const words = worthCopying(await readWords(new Blob([await api.read(name, f) as BlobPart]), settings.ocr_lang || 'eng', 0)), text = wordsToText(words);
        if (!text.trim()) return toast('No text found.');
        await api.copyText(text);
        return toast(`Text of ${it.label} copied${toCheck(words)}`);
      }
      if (c === 'table') {
        toast('Reading…');
        const { readWords } = await import('../core/ocr');
        const { copyTable } = await import('../core/table');
        const got = await copyTable(await readWords(new Blob([await api.read(name, f) as BlobPart]), settings.ocr_lang || 'eng', 0), api.copyText);
        return toast(got ? `Table copied: ${got.rows} rows, ${got.cols} columns${got.check}` : 'No table found.');
      }
      if (c === 'pin') return void api.pinBytes(await api.read(name, f));
      if (c === 'phone') return void sendToPhone(name, selected.has(f) ? [...selected] : [f]);
      if (c === 'open') return void viewer(name, meta, f, afterViewer);
      if (c === 'move') {
        if (busy) return;
        busy = true;
        if (!selected.has(f)) { selected.clear(); selected.add(f); updateSel(main); }
        try { if (await moveTo(name, meta)) await rerender(); } finally { busy = false; }
        return;
      }
      if (c === 'edit') return await openEdit(name, it);
      if (c === 'rename') {
        const n = await ask('Rename', 'Name', it.label);
        if (n && n !== it.label) {
          const done = await api.rename(name, f, n);
          await rerender();
          document.querySelector<HTMLElement>(`.card[data-f="${CSS.escape(done.file)}"]`)?.focus();
          return;
        }
        cardEl.focus();
        return;
      }
      if (c === 'delete') return void remove(name, meta, selected.has(f) ? [...selected] : [f]);
    } catch (err) { toast(errText(err), true); }
  };
  const menuOf = (cd: HTMLElement, x: number, y: number) => cardMenu(cd, x, y, meta.evidence || !!meta.items.find(i => i.file === cd.dataset.f)?.protected, c => void run(cd, c));
  /* a right click has the same menu; the browser's own (Back, Reload) never shows here */
  main.querySelector('.page')!.addEventListener('contextmenu', e => {
    if ((e.target as HTMLElement).closest('input')) return;
    e.preventDefault();
    const cd = (e.target as HTMLElement).closest<HTMLElement>('.card');
    /* the menu is for this picture: a selection it is not part of goes, so it is plain what Delete will take */
    if (cd && selected.size && !selected.has(cd.dataset.f!)) { selected.clear(); selected.add(cd.dataset.f!); updateSel(main); }
    if (cd) menuOf(cd, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
  });
  main.querySelector('.page')!.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    try {
      if (a === 'new') {
        const r = await dialog('New collection', `<input type="text" style="width:100%" name="n" aria-label="Name" placeholder="Name, e.g. Case 123">
          <label class="row" style="margin-top:10px"><input type="checkbox" name="ev" ${settings.default_mode === 'evidence' ? 'checked' : ''}> ${icons.lock} Evidence: originals can never be changed</label>`, [['', 'Cancel'], ['ok', 'Create', 'primary']]);
        if (r?.value !== 'ok') return;
        const n = r.root.querySelector<HTMLInputElement>('[name="n"]')!.value.trim();
        if (!/[\p{L}\p{N}]/u.test(n)) return toast('Give the collection a name with letters or numbers.', true);
        const made = await api.newCollection(n, r.root.querySelector<HTMLInputElement>('[name="ev"]')!.checked);
        await api.setActive(made);
        return go('collect', made);
      }
      if (a === 'shoot') return void api.captureStart('region');
      if (a === 'active') { await api.setActive(name); toast(`New captures go into ${name}`); return rerender(); }
      if (a === 'steps') {
        if (busy) return;
        busy = true;
        let left = false;
        try { left = await toggleSteps(); } finally { busy = false; }
        if (!left) return await again(a);
        return;
      }
      if (a === 'ai') return go('settings');
      if (a === 'batch') { const { toBatch } = await import('../batch/batch'); toBatch(name, meta.items.filter(i => selected.has(i.file) && !i.missing)); return go('batch'); }
      if (a === 'compare' || a === 'verify') {
        /* a double-click opens it once */
        if (busy) return;
        busy = true;
        try {
          if (a === 'verify') return await verify(name);
          const two = meta.items.filter(i => selected.has(i.file));
          const { compareView } = await import('../incident/compare');
          const { addToIncident } = await import('../incident/incident');
          return await compareView(name, two, c => addToIncident(name, two, c));
        } finally { busy = false; }
      }
      if (a === 'incident') {
        if (busy) return;
        const some = meta.items.filter(i => selected.has(i.file) && !i.missing);
        if (!some.length) return go('incident', name);
        busy = true;
        try { await (await import('../incident/incident')).addToIncident(name, some); } finally { busy = false; }
        return;
      }
      if (a === 'seen') {
        if (busy) return;
        busy = true;
        try {
          const { repeatsView } = await import('../incident/repeats');
          const pick = await repeatsView(name, meta);
          if (!pick || !stillShown(name)) return;
          query = find.value = ''; app = ''; days = 0;
          main.querySelectorAll<HTMLSelectElement>('[data-k]').forEach(s => { s.selectedIndex = 0; });
          selected.clear(); pick.forEach(f => selected.add(f));
          applyFind(); updateSel(main);
          main.querySelector('.card.sel')?.scrollIntoView({ block: 'nearest' });
          return;
        } finally { busy = false; }
      }
      if (a === 'readall') return void readAll(name, meta);
      if (a === 'tutorial') { if (selected.size) await useOnly(name, meta, selected); return go('tutorial', name); }
      if (a === 'stitch') { if (busy) return; busy = true; try { toast('Joining…'); const some = meta.items.filter(i => selected.has(i.file)), slim = Math.min(...some.map(i => i.w)); const it = await api.stitch(name, some.map(i => i.file)); toast(`Joined into ${it.label}${some.some(i => i.w > slim) ? `, cut to the narrowest one's width (${slim} px)` : ''}`); selected.clear(); return rerender(); } finally { busy = false; } }
      if (a === 'move') { if (busy) return; busy = true; try { if (await moveTo(name, meta)) return await rerender(); } finally { busy = false; } return; }
      if (a === 'phone') return void sendToPhone(name, chosen().map(i => i.file));
      if (a === 'add') {
        const paths = await api.pick('picture', true);
        if (!paths.length) return;
        /* pictures saved before a bad one stay: the page is refreshed either way */
        try { const added = await api.importFiles(name, paths); toast(`${added.length} added`); } catch (err) { toast(errText(err), true); }
        return rerender();
      }
      if (a === 'recycle') return go('recycle', name);
      if (a === 'neat' || a === 'scatter') { await saveSettings({ scatter: a === 'scatter' }); return await again(a); }
      if (a === 'delsel') return void remove(name, meta, [...selected]);
      if (a === 'clear') { selected.clear(); updateSel(main); return; }
      if (a === 'export') {
        const files = chosen();
        if (!files.length) return toast('Nothing to export here.');
        return void exportDialog(name, files);
      }
      if (a === 'pickroot') {
        const [dir] = await api.pick('folder');
        if (dir) { await api.setRoot(dir); return go('collect'); }
        return;
      }
      if (a === 'keepcloud') { await saveSettings({ cloud_ok: true }); return rerender(); }
    } catch (err) { return toast(errText(err), true); }

    const cardEl = t.closest<HTMLElement>('.card');
    if (!cardEl) return;
    const f = cardEl.dataset.f!, c = t.closest<HTMLElement>('[data-c]')?.dataset.c;
    if (c === 'more') { const b = t.closest('[data-c]')!.getBoundingClientRect(); return menuOf(cardEl, b.left, b.bottom + 4); }
    if (c) return void run(cardEl, c);
    const me = e as MouseEvent;
    if (me.ctrlKey || me.metaKey) { if (selected.has(f)) selected.delete(f); else selected.add(f); }
    else if (me.shiftKey && selected.size) {
      /* from one card to the other as they are shown: a picture the search or a filter hides is never picked with them,
         or Delete would take pictures nobody saw */
      const files = meta.items.filter(matches).map(i => i.file);
      const last = files.indexOf([...selected].pop()!), at = files.indexOf(f);
      files.slice(Math.min(last, at), Math.max(last, at) + 1).forEach(x => selected.add(x));
    } else { const only = selected.size === 1 && selected.has(f); selected.clear(); if (!only) selected.add(f); }
    updateSel(main);
  });
  main.querySelector('[data-more]')?.addEventListener('change', e => {
    const s = e.target as HTMLSelectElement, v = s.value;
    s.value = '';
    const done = v === 'pack' ? packProject(name) : v === 'folder' ? api.openFolder(name) : v === 'rename' ? renameThis(name) : v === 'delete' ? deleteThis(name, meta) : v === 'evidence' ? protect(name, meta) : v.startsWith('sort:') ? arrange(name, meta.items.map(i => i.file), sorted(meta.items, v.slice(5)), v === 'sort:new' ? 'Newest first' : 'Sorted', v === 'sort:new', !!meta.newest) : null;
    void done?.catch(err => toast(errText(err), true));
  });
  /* what the first press was on: the page may have moved under the mouse before the second */
  let pressed = '';
  main.querySelector('.page')!.addEventListener('mousedown', e => { if ((e as MouseEvent).detail < 2) pressed = (e.target as HTMLElement).closest<HTMLElement>('.card')?.dataset.f ?? ''; });
  main.querySelector('.page')!.addEventListener('dblclick', e => {
    const f = (e.target as HTMLElement).closest('.card') && pressed;
    if (f && !(e.target as HTMLElement).closest('[data-c]')) void viewer(name, meta, f, afterViewer);
  });
  /* drag to reorder */
  let dragging = '';
  /* listened for once on the grid, not four times on each card */
  const cardOf = (ev: Event) => (ev.target instanceof Element ? ev.target.closest<HTMLElement>('.card') : null);
  const grid = main.querySelector<HTMLElement>('.cards');
  /* the grip on a card drags the picture (or every selected one) out of the app: Windows takes the mouse from here.
     It starts once the mouse has moved with the button held: one that starts after the button is up drops at once. */
  let out: { x: number; y: number; f: string; cd: HTMLElement } | null = null;
  /* while the button is down on the grip the card is not draggable, so the page never starts moving it instead */
  const release = () => { if (out) { out.cd.draggable = true; out = null; } };
  grid?.addEventListener('pointerdown', ev => {
    const grip = (ev.target as HTMLElement).closest('[data-c="dragout"]');
    const cd = grip && cardOf(ev);
    if (!cd || ev.button !== 0) return;
    ev.preventDefault();
    out = { x: ev.clientX, y: ev.clientY, f: cd.dataset.f!, cd };
    cd.draggable = false;
    /* the release then comes back here wherever the mouse is */
    grid.setPointerCapture(ev.pointerId);
  });
  const dragOut = () => {
    if (!out) return;
    const f = out.f;
    release();
    const all = selected.has(f) ? meta.items.filter(i => selected.has(i.file) && !i.missing).map(i => i.file) : [f], files = all.slice(0, 100);
    if (all.length > 100) toast(`Dragging the first 100 of ${all.length}: more is too much at once.`, true);
    ownDrag(true);
    void api.dragItems(name, files).catch(e => { ownDrag(false); toast(errText(e), true); });
  };
  grid?.addEventListener('pointermove', ev => {
    if (out && (ev.buttons & 1) && Math.hypot(ev.clientX - out.x, ev.clientY - out.y) > 5) dragOut();
  });
  grid?.addEventListener('pointerup', release);
  grid?.addEventListener('pointercancel', release);
  grid?.addEventListener('dragstart', ev => {
    /* the grip is for dragging out, not for moving the card. The event names the card, not the grip, so it goes by
       where the button went down; the page's own drag starting also means the mouse has moved */
    if (out) { ev.preventDefault(); dragOut(); return; }
    const cd = cardOf(ev); if (cd) { dragging = cd.dataset.f!; cd.classList.add('drag'); }
  });
  grid?.addEventListener('dragend', ev => { cardOf(ev)?.classList.remove('drag'); dragging = ''; });
  grid?.addEventListener('dragover', ev => { if (cardOf(ev)) ev.preventDefault(); });
  grid?.addEventListener('drop', async ev => {
    const cd = cardOf(ev);
    if (!cd || hasFiles(ev)) return;
    ev.preventDefault();
    const to = cd.dataset.f!, from = dragging;
    dragging = '';
    if (!from || from === to) return;
    /* it takes the place of the card it was dropped on: after that one when it comes from before it */
    const was = meta.items.map(i => i.file), files = was.filter(x => x !== from);
    files.splice(files.indexOf(to) + (was.indexOf(from) < was.indexOf(to) ? 1 : 0), 0, from);
    await arrange(name, was, files, 'Moved').catch(e => toast(errText(e), true));
  });
  /* pictures dropped from Explorer join the collection shown */
  main.addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
  main.addEventListener('drop', async ev => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    const files = droppedFiles(ev);
    const got = await importDropped(files, name);
    /* one message, so a file that failed is not hidden by the count */
    if (got.length) { toast(got.length < files.length ? `${got.length} added, ${files.length - got.length} could not be added` : `${got.length} added`, got.length < files.length); void rerender(); }
  });
  if (pageKeys) removeEventListener('keydown', pageKeys);
  pageKeys = function onKey(ev: KeyboardEvent) {
    if (!document.body.contains(main) || location.hash.slice(1).split('/')[0] !== 'collect') { removeEventListener('keydown', onKey); pageKeys = null; return; }
    if ((ev.target as HTMLElement).closest('input,textarea,select,.dlg') || document.querySelector('.viewer,.dlg-back')) return;
    const focused = (ev.target as HTMLElement).closest<HTMLElement>('.card');
    if (focused && ev.target === focused && (ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      const f = focused.dataset.f!;
      if (ev.key === 'Enter') return void viewer(name, meta, f, afterViewer);
      if (selected.has(f)) selected.delete(f); else selected.add(f);
      return updateSel(main);
    }
    if (focused && ev.target === focused && (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) { ev.preventDefault(); const b = focused.getBoundingClientRect(); return menuOf(focused, b.left + 20, b.top + 20); }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'z' && back?.name === name) { ev.preventDefault(); return void takeBack(); }
    if (ev.key === 'Escape' && selected.size) { selected.clear(); return updateSel(main); }
    if (focused && ev.target === focused && ev.key.startsWith('Arrow')) { ev.preventDefault(); return moveFocus(main, focused, ev.key); }
    if (focused && ev.target === focused && ev.key === 'F2') { ev.preventDefault(); return void run(focused, 'rename'); }
    if (ev.key === 'Delete' && selected.size) void remove(name, meta, [...selected]);
    /* Ctrl+A picks what the search shows, not pictures hidden by it */
    if (ev.ctrlKey && ev.key.toLowerCase() === 'a') { ev.preventDefault(); meta.items.filter(matches).forEach(i => selected.add(i.file)); updateSel(main); }
  };
  addEventListener('keydown', pageKeys);
}

/** Whether Collect still shows `name`: work that finishes late refreshes the page only then. */
const stillShown = (name: string) => location.hash.slice(1).split('/')[0] === 'collect' && shownName === name;

/** The arrow keys move between the cards shown, by position: left and right in order, up and down to the nearest card in the next row. */
function moveFocus(main: HTMLElement, from: HTMLElement, key: string): void {
  const cards = [...main.querySelectorAll<HTMLElement>('.card:not([hidden])')];
  const i = cards.indexOf(from);
  let to: HTMLElement | undefined;
  if (key === 'ArrowRight') to = cards[i + 1];
  else if (key === 'ArrowLeft') to = cards[i - 1];
  else {
    const r = from.getBoundingClientRect(), down = key === 'ArrowDown';
    let best = Infinity;
    for (const c of cards) {
      const q = c.getBoundingClientRect();
      if (down ? q.top <= r.top + 4 : q.top >= r.top - 4) continue;
      const d = Math.abs(q.top - r.top) * 4 + Math.abs(q.left - r.left);
      if (d < best) { best = d; to = c; }
    }
  }
  to?.focus();
  to?.scrollIntoView({ block: 'nearest' });
}

/** What a right click on a picture (or its "…", or the menu key) offers, in words. */
const MENU: [string, string, string][] = [['open', icons.collect, 'Open'], ['edit', icons.edit, 'Edit'], ['copy', icons.copy, 'Copy'], ['rename', icons.rename, 'Rename'],
  ['ocr', icons.ocr, 'Copy the text in it'], ['table', icons.table, 'Copy a table in it'], ['pin', icons.pin, 'Pin on the screen'], ['phone', icons.phone, 'Send'], ['move', icons.folder, 'Move'], ['delete', icons.trash, 'Delete']];
function cardMenu(cd: HTMLElement, x: number, y: number, evidence: boolean, pick: (c: string) => void): void {
  document.querySelector('.menu')?.remove();
  const m = el(`<div class="menu" role="menu">${MENU.filter(([id]) => id !== 'move' || !evidence).map(([id, ic, t]) => `<button role="menuitem" tabindex="-1" data-m="${id}">${ic}<span>${t}</span></button>`).join('')}</div>`);
  document.body.append(m);
  m.style.left = `${Math.max(4, Math.min(x, innerWidth - m.offsetWidth - 4))}px`;
  m.style.top = `${Math.max(4, Math.min(y, innerHeight - m.offsetHeight - 4))}px`;
  const all = [...m.querySelectorAll<HTMLElement>('button')];
  const close = (back: boolean) => { m.remove(); removeEventListener('pointerdown', out, true); removeEventListener('blur', gone); if (back && cd.isConnected) cd.focus(); };
  const out = (e: Event) => { if (!m.contains(e.target as Node)) close(false); }, gone = () => close(false);
  addEventListener('pointerdown', out, true); addEventListener('blur', gone);
  m.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-m]'); if (b) { close(true); pick(b.dataset.m!); } });
  m.addEventListener('contextmenu', e => e.preventDefault());
  m.addEventListener('keydown', e => {
    e.stopPropagation();
    const i = all.indexOf(document.activeElement as HTMLElement), to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); return close(true); }
    if (to !== null) { e.preventDefault(); all[(to + all.length) % all.length].focus(); }
  });
  all[0].focus();
}

/** Marks the selected cards and puts the count on the buttons that act on a selection. */
function updateSel(main: HTMLElement): void {
  main.querySelectorAll<HTMLElement>('.card').forEach(x => { const on = selected.has(x.dataset.f!); x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); });
  /* one bar, the same height with and without a selection, so nothing jumps under the mouse */
  const n = selected.size;
  main.querySelector('.cl-bar')?.classList.toggle('some', !!n);
  main.querySelectorAll<HTMLElement>('.cl-bar [data-sel]').forEach(b => { b.hidden = !n; });
  main.querySelectorAll<HTMLElement>('.cl-bar [data-none]').forEach(b => { b.hidden = !!n; });
  const count = main.querySelector<HTMLElement>('.cl-n'), off = (a: string, no: boolean) => { const b = main.querySelector<HTMLButtonElement>(`.cl-bar [data-a="${a}"]`); if (b) b.disabled = no; };
  if (count) count.textContent = n ? `${n} selected` : '';
  off('compare', n !== 2); off('stitch', n < 2);
  const inc = main.querySelector<HTMLElement>('[data-a="incident"]');
  if (inc) inc.title = n ? 'Tell what happened with these pictures' : 'The incidents in this collection';
}

/** The selected pictures to another collection. True: something moved. */
async function moveTo(name: string, meta: Meta): Promise<boolean> {
  const files = meta.items.filter(i => selected.has(i.file) && !i.missing).map(i => i.file), others = (await api.info()).collections.filter(c => c.name !== name);
  if (!files.length) return false;
  /* an incident holds pictures of its own collection only */
  const [{ incidentsOf }, { itemOf }] = await Promise.all([import('../incident/incident'), import('../core/incident')]);
  const inUse = (await incidentsOf(name).catch(() => [])).filter(i => i.shots.some(s => { const it = itemOf(meta.items, s); return it && files.includes(it.file); }));
  const r = await dialog(`Move ${files.length} picture${files.length === 1 ? '' : 's'}`, `<label class="col"><span>To</span><select data-to>${others.map(c => `<option value="${esc(c.name)}">${esc(c.name)}${c.evidence ? ' (Evidence)' : ''}</option>`).join('')}<option value="">New collection…</option></select></label>
    <p class="sub" style="margin:8px 0 0">Screenshots take the next numbers there. In Evidence they become protected originals.</p>${inUse.length ? `<div class="warn" style="margin-top:8px">Used in ${inUse.length === 1 ? `the incident “${esc(inUse[0].title)}”` : `${inUse.length} incidents`}: missing there once moved.</div>` : ''}`, [['', 'Cancel'], ['ok', 'Move', 'primary']]);
  if (r?.value !== 'ok') return false;
  let to = r.root.querySelector<HTMLSelectElement>('[data-to]')!.value;
  if (!to) {
    const n = await ask('New collection', 'Name, e.g. Case 123');
    if (!n) return false;
    if (!/[\p{L}\p{N}]/u.test(n)) { toast('Give the collection a name with letters or numbers.', true); return false; }
    to = await api.newCollection(n, false);
  }
  const before = new Set((await api.items(to)).items.map(i => i.file)), order = meta.items.map(i => i.file);
  const n = await api.move(name, to, files);
  selected.clear();
  const there = await api.items(to);
  /* Evidence keeps what it was given: that cannot be taken back */
  back = there.evidence || !n ? null : { name, run: async () => {
    try {
      const mine = there.items.filter(i => !before.has(i.file)).map(i => i.file), now = new Set((await api.items(name)).items.map(i => i.file));
      const got = await api.move(to, name, mine), came = (await api.items(name)).items.filter(i => !now.has(i.file)).map(i => i.file), gone = files.filter(f => !now.has(f));
      /* back in their places, under the new numbers they get */
      await api.reorder(name, order.map(f => (now.has(f) ? f : came[gone.indexOf(f)])).filter(Boolean));
      toast(`${got} back`);
    } catch (e) { toast(errText(e), true); }
    if (stillShown(name)) await go('collect', name);
  } };
  toast(n < files.length ? `${n} moved to ${to}. ${files.length - n} stayed: Evidence is never moved.` : `${n} moved to ${to}`, n < files.length, back ? { label: 'Undo', run: () => void takeBack() } : undefined);
  return true;
}

/** Evidence on or off for a collection, each asked first. */
async function protect(name: string, meta: Meta): Promise<void> {
  const r = await (meta.evidence
    ? dialog('Stop protecting new pictures?', '<p style="margin:0">Pictures already here stay protected. New ones are edited in place, and clean-up may move old ones to the Recycle bin.</p>', [['', 'Cancel'], ['ok', 'Stop', 'primary']])
    : dialog('Make this an Evidence collection?', '<p style="margin:0">Every picture here becomes a protected original with its SHA-256 recorded. Switching back later does not unprotect them.</p>', [['', 'Cancel'], ['ok', 'Make Evidence', 'primary']]));
  if (r?.value !== 'ok') return;
  await api.setEvidence(name, !meta.evidence);
  if (stillShown(name)) await go('collect', name);
}

async function renameThis(name: string): Promise<void> {
  const n = await ask('Rename collection', 'Name', name);
  if (!n || n === name) return;
  const now = await api.renameCollection(name, n);
  toast(`Renamed to ${now}`);
  return go('collect', now);
}

/** Its pictures go to the Recycle bin first; Evidence is never deleted. */
async function deleteThis(name: string, meta: Meta): Promise<void> {
  if (meta.evidence || meta.items.some(i => i.protected)) return toast('Evidence is kept, so this collection can’t be deleted.', true);
  const n = meta.items.length;
  const r = await dialog(`Delete ${name}?`, `<p style="margin:0">${n ? `Its ${n} picture${n === 1 ? ' goes' : 's go'} to the Recycle bin, where ${n === 1 ? 'it can' : 'they can'} be restored. ` : ''}Its incidents and tutorial are deleted for good.</p>`, [['', 'Cancel'], ['ok', 'Delete', 'primary']]);
  if (r?.value !== 'ok') return;
  if (n) await api.remove(name, meta.items.map(i => i.file));
  await api.deleteCollection(name);
  toast(`${name} deleted. New captures go into ${(await api.info()).active}.`);
  return go('collect');
}

/** Every original checked against the SHA-256 recorded when it was taken, and the history's chain of lines. A change
 *  shows that something was altered; it cannot say who did it or when. */
async function verify(name: string): Promise<void> {
  toast('Checking…');
  const [v, meta, hist] = await Promise.all([api.verify(name), api.items(name), api.history(name).catch(() => [])]), copies = meta.items.filter(i => i.edited && !i.missing).length;
  const shas = new Map(meta.items.map(i => [i.file, i.sha256]));
  const had = bad.size;
  meta.items.forEach(i => bad.delete(`${i.sha256} ${i.file}`)); v.changed.forEach(f => bad.add(`${shas.get(f)} ${f}`));
  const ok = !v.changed.length && !v.missing.length && !v.unrecorded.length && !v.broken_at;
  const list = (t: string, xs: string[]) => (xs.length ? `<p style="margin:6px 0 0">${t}: ${xs.map(esc).join(', ')}</p>` : '');
  const lost = v.deleted ?? [];
  /* what is gone or was never recorded does not match either */
  const all = v.checked + v.missing.length + v.unrecorded.length;
  const shown = dialog(!ok ? 'Something changed' : lost.length ? `All here match, ${lost.length} deleted` : copies ? 'All match' : 'All originals match', `<div class="row">${ok ? icons.check : icons.lock}<b>${v.checked - v.changed.length} of ${all} match</b>${copies ? `<span class="sub" style="margin:0">${copies} of them edited cop${copies === 1 ? 'y' : 'ies'}, the rest originals</span>` : ''}</div>
    <div class="bar" style="width:100%;margin-top:6px"><i style="width:${all ? ((v.checked - v.changed.length) / all) * 100 : 100}%"></i></div>
    ${list('Deleted by someone using SceneBrick', lost)}${list('Changed since taken', v.changed)}${list('Missing from the folder', v.missing)}${list('No SHA-256 recorded, so not checked', v.unrecorded)}
    <p style="margin:8px 0 0">History: ${v.lines} line${v.lines === 1 ? '' : 's'}, ${v.broken_at ? `changed at line ${v.broken_at}` : 'unbroken'}${v.unreadable ? `, ${v.unreadable} unreadable` : ''}.</p>
    ${hist.length ? `<details style="margin-top:4px"><summary>Show the history</summary><div class="vf-hist" tabindex="0">${[...hist].reverse().slice(0, 500).map(h => `<div>${esc(h.at ? zoned(h.at) : '')} · ${esc(h.action)}${h.file ? ` · ${esc(h.file)}` : ''}</div>`).join('')}</div></details>` : ''}
    ${v.fingerprint ? `<div class="row" style="margin-top:8px">${icons.lock}<span>Fingerprint <code title="${v.fingerprint}">${v.fingerprint.slice(0, 16)}</code></span><button class="btn ghost" data-copyfp title="Copy the whole fingerprint">${icons.copy} Copy</button></div>
    <p class="sub" style="margin:4px 0 0">It changes with each new history line. Keep it outside this PC: if no line was added and it differs later, the history was rewritten.</p>` : ''}
    <p class="sub" style="margin:8px 0 0">This shows whether files or history changed after they were recorded. It does not prove who took them or when.</p>`,
    [['ok', 'OK', 'primary']]);
  document.querySelector('.dlg [data-copyfp]')?.addEventListener('click', () => void api.copyText(v.fingerprint).then(() => toast('Fingerprint copied'), err => toast(errText(err), true)));
  await shown;
  /* the cards show it at once */
  if (location.hash.startsWith('#collect') && (v.changed.length || had)) void go('collect', name);
}

/** Windows' Share panel with the pictures: Nearby sharing, Phone Link, Mail. Evidence pictures are the originals, so
 *  the person confirms first. */
const sendQuiet = () => { try { return localStorage.getItem('send.noask') === '1'; } catch { return false; } };
async function sendToPhone(name: string, files: string[]): Promise<void> {
  const meta = await api.items(name), some = new Set(files);
  /* an original stays one after the collection is switched back */
  if (meta.evidence || meta.items.some(i => i.protected && some.has(i.file))) {
    const ok = await dialog('Send originals?', `<p style="margin:0">These are Evidence originals, not redacted copies. Export a redacted copy first if needed.</p>`,
      [['', 'Cancel'], ['ok', 'Send', 'primary']]);
    if (ok?.value !== 'ok') return;
  }
  else if (!sendQuiet()) {
    const ok = await dialog('Send as they are?', `<p style="margin:0">Private info in ${files.length === 1 ? 'this picture' : 'these pictures'} is not blacked out. Export makes a copy with it blacked out.</p>
      <label class="row" style="margin-top:10px"><input type="checkbox" name="quiet"> Don't ask again</label>`, [['', 'Cancel'], ['export', 'Export a copy'], ['ok', 'Send', 'primary']]);
    if (ok?.value === 'export') return void exportDialog(name, meta.items.filter(i => some.has(i.file) && !i.missing));
    if (ok?.value !== 'ok') return;
    if (ok.root.querySelector<HTMLInputElement>('[name="quiet"]')!.checked) try { localStorage.setItem('send.noask', '1'); } catch { /* asked again next time */ }
  }
  if (files.length > 100) toast(`Sending the first 100 of ${files.length}. Select the rest and send them after.`, true);
  try { await api.share(name, files.slice(0, 100)); }
  catch (err) { toast(errText(err), true); }
}

/** The tutorial made from the pictures selected: the others stay in its list, not used. */
async function useOnly(name: string, meta: Meta, some: Set<string>): Promise<void> {
  let t: Record<string, unknown> = { kind: 'tutorial', v: 1, title: name, zoom: true, hide: true };
  try { const j = JSON.parse((await api.sceneRead(name, 'Tutorial')) ?? 'null'); if (j?.kind === 'tutorial') t = j; } catch { /* a damaged one starts fresh */ }
  await api.sceneWrite(name, 'Tutorial', JSON.stringify({ ...t, skip: meta.items.filter(i => !some.has(i.file)).map(i => i.file) }));
}

/** How many scenes of a story show pictures of other collections. */
function scenesOutside(json: string | null, name: string): number {
  if (!json) return 0;
  try { const d = JSON.parse(json); return d.kind === 'story' && Array.isArray(d.scenes) ? d.scenes.filter((s: { ref?: { collection?: string } }) => s?.ref?.collection && s.ref.collection !== name).length : 0; } catch { return 0; }
}

/** The whole collection in one file (pictures, captions, drawings and stories) to open on another PC. It carries the
 *  originals and anything hidden in drawings, so the person is told before it is made. */
async function packProject(name: string): Promise<void> {
  /* as it is on the disk now, not as it was when the page was drawn */
  const meta = await api.items(name);
  const ok = await dialog('Save as a project file', `<p style="margin:0">The file holds every original picture${meta.evidence ? ' (unredacted, with their SHA-256 and history)' : ''}, captions, drawings, stories and incidents. Share it only with people who may see all of it.</p>`,
    [['', 'Cancel'], ['ok', 'Save', 'primary']]);
  if (ok?.value !== 'ok') return;
  const { strToU8 } = await import('fflate');
  const files: Record<string, Uint8Array> = { 'collection.json': strToU8(JSON.stringify({ app: 'SceneBrick', v: 1, name, evidence: meta.evidence, items: meta.items, history: meta.evidence ? await api.history(name) : [] }, null, 1)) };
  /* what is not there is fine; what is there and can't be read is told before anything is saved */
  const bad: string[] = [];
  const { PROJECT_FILE, PROJECT_MAX } = await import('../core/zip');
  const pack = async (label: string) => {
    try { const s = await api.sceneRead(name, label); if (s) files[`scenes/${label}.scene`] = strToU8(s); return s; } catch { bad.push(`${label} (editable file)`); return null; }
  };
  let outside = 0;
  for (const it of meta.items) {
    try { if (it.missing) throw new Error('missing'); const b = await api.read(name, it.file); if (b.length >= PROJECT_FILE) throw new Error('too big'); files[`pictures/${it.file}`] = b; } catch { bad.push(it.label); continue; }
    /* bigger than a project may be when it is opened: said now, not on the other PC */
    if (Object.values(files).reduce((t, b) => t + b.length, 0) > PROJECT_MAX) return toast('This collection is too big for one project file (about 1 GB). Move some pictures to another collection first.', true);
    outside += scenesOutside(await pack(it.label), name);
    toast(`Packing ${Object.keys(files).length - 1}…`);
  }
  /* incidents and the tutorial's settings belong to the collection, not to one picture */
  await pack('Incidents'); await pack('Tutorial');
  if (bad.length || outside) {
    const go = await dialog('Not everything is in it', `${bad.length ? `<p style="margin:0">Could not be read: ${esc(bad.slice(0, 8).join(', '))}${bad.length > 8 ? ` and ${bad.length - 8} more` : ''}.</p>` : ''}
      ${outside ? `<p style="margin:0">${outside} story scene${outside === 1 ? ' uses a picture' : 's use pictures'} from another collection. ${outside === 1 ? 'It does' : 'They do'} not come along.</p>` : ''}`, [['', 'Cancel'], ['ok', 'Save without', 'primary']]);
    if (go?.value !== 'ok') return;
  }
  const { zipAsync } = await import('../core/zip');
  const p = await api.saveFile(await zipAsync(files, 0), `${name}.scenebrick`);
  if (p) toast(bad.length || outside ? 'Project saved, not complete' : 'Project saved', !!(bad.length || outside));
}

/** Reads the text in every picture that has not been read yet, so search can find words inside screenshots. */
let reading = false;
async function readAll(name: string, meta: Meta): Promise<void> {
  if (reading) return toast('Already reading');
  const todo = meta.items.filter(i => i.text == null);
  if (!todo.length) return toast('Every picture is already searchable.');
  reading = true;
  let done = 0, failed = 0;
  /* kept in batches: each write goes through the whole collection's list */
  let got: { file: string; sha: string; text: string }[] = [], last = Date.now();
  const keep = async () => {
    const now = got;
    got = []; last = Date.now();
    if (!now.length) return;
    const kept = new Set(await api.setTexts(name, now).catch(() => [] as string[]));
    for (const t of now) { const it = todo.find(i => i.file === t.file); if (it && kept.has(t.file)) it.text = t.text; else failed++; }
  };
  try {
    const { readWords, twoByTwo, wordsToText, worthCopying } = await import('../core/ocr');
    await twoByTwo(todo, async it => {
      toast(`Reading ${++done} of ${todo.length}…`);
      try {
        const text = wordsToText(worthCopying(await readWords(new Blob([await api.read(name, it.file) as BlobPart]), settings.ocr_lang || 'eng', 0)));
        got.push({ file: it.file, sha: it.sha256, text });
      } catch { failed++; }
      if (got.length >= 25 || Date.now() - last > 10_000) await keep();
    });
    await keep();
  } finally { reading = false; }
  toast(failed ? `${todo.length - failed} now searchable, ${failed} could not be read` : `${todo.length} picture${todo.length === 1 ? '' : 's'} now searchable`, failed > 0);
  /* refresh only if the person is still looking at this collection */
  if (location.hash.slice(1).split('/')[0] === 'collect' && shownName === name) go('collect', name);
}

/* the last delete, move or sort, so Undo (or Ctrl+Z) can take it back */
let back: { name: string; run: () => Promise<void> } | null = null;
async function takeBack(): Promise<void> { const b = back; back = null; await b?.run(); }
const sorted = (items: Item[], by: string): string[] => [...items].sort((a, b) => (by === 'name' ? a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }) : (by === 'old' ? 1 : -1) * (takenAt(a) - takenAt(b)))).map(i => i.file);
/** Another order for the pictures; guides and stories follow it too, so it says so and can be taken back. */
async function arrange(name: string, was: string[], files: string[], said: string, newest?: boolean, had = false): Promise<void> {
  const put = async (list: string[], first?: boolean) => { await api.reorder(name, list, first); if (stillShown(name)) await go('collect', name); };
  await put(files, newest);
  back = { name, run: async () => { try { await put(was, newest === undefined ? undefined : had); toast('Back as it was'); } catch (e) { toast(errText(e), true); } } };
  toast(`${said}, in the tutorial too`, false, { label: 'Undo', run: () => void takeBack() });
}
async function undoDelete(g: { name: string; files: string[] }): Promise<void> {
  try {
    /* the newest of each name: an older one deleted before stays where it is */
    const bin = (await api.recycle()).filter(x => x.collection === g.name).sort((a, b) => b.deleted - a.deleted);
    const ids = g.files.map(f => bin.find(x => x.item.file === f)?.id).filter((x): x is string => !!x);
    for (const id of ids) await api.restore(id);
    toast(ids.length ? `${ids.length} back` : 'It is not in the Recycle bin any more.', !ids.length);
  } catch (e) { toast(errText(e), true); }
  if (stillShown(g.name)) await go('collect', g.name);
}

async function remove(name: string, meta: Meta, files: string[]): Promise<void> {
  if (meta.evidence) {
    const r = await dialog('Delete evidence?', `<p style="margin:0">${files.length} picture${files.length === 1 ? '' : 's'} from an Evidence collection go to the Recycle bin. They stay there until you delete them there, and the history keeps a line about it.</p>`,
      [['', 'Cancel'], ['ok', 'Delete', 'primary']]);
    if (r?.value !== 'ok') return;
  }
  if (busy) return;
  busy = true;
  /* the card after the last one deleted (else the one before) takes the focus once the page is rebuilt */
  const order = meta.items.filter(matches).map(i => i.file), went = new Set(files);
  const last = Math.max(...files.map(f => order.indexOf(f)));
  const next = order.slice(last + 1).find(f => !went.has(f)) ?? order.slice(0, Math.max(0, last)).reverse().find(f => !went.has(f));
  try {
    await api.remove(name, files);
    back = { name, run: () => undoDelete({ name, files }) };
    toast(`${files.length} moved to the Recycle bin`, false, { label: 'Undo', run: () => void takeBack() });
  } catch (e) { toast(errText(e), true); }
  finally {
    busy = false;
    /* some may have gone before an error: the page shows what is really there */
    files.forEach(f => selected.delete(f));
    if (!stillShown(name)) return;
    await go('collect', name);
    const to = next && document.querySelector<HTMLElement>(`.card[data-f="${CSS.escape(next)}"]`);
    if (to) to.focus(); else document.querySelector<HTMLElement>('.page [data-a="add"]')?.focus();
  }
}

/** A picture in Edit; a saved drawing or story in its own page. */
async function openEdit(name: string, it: Item): Promise<void> {
  const scene = await api.sceneRead(name, it.label).catch(() => null);
  if (!scene) return go('edit', `${name}/${it.file}`);
  let kind = '';
  try { kind = JSON.parse(scene).kind ?? ''; } catch { /* an unreadable .scene opens as a picture */ }
  return go(kind === 'story' ? 'story' : 'draw', `${name}/${it.label}`);
}

/** A picture at full size, with its caption (Steps writes the step text here) and its SHA-256. */
export async function viewer(name: string, meta: Meta, file: string, after: () => unknown): Promise<void> {
  /* the arrows walk the pictures the search shows */
  const list = meta.items.filter(x => matches(x) || x.file === file);
  let i = list.findIndex(x => x.file === file);
  const v = document.createElement('div');
  v.className = 'viewer';
  v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Picture');
  document.body.append(v);
  let url = '', seq = 0;
  const back = document.activeElement as HTMLElement | null;
  const show = async () => {
    const my = ++seq;
    const it = list[i];
    let bytes: Uint8Array;
    try { bytes = await api.read(name, it.file); } catch (err) {
      toast(errText(err), true);
      /* nothing shown yet (a missing original): no empty dark screen */
      if (my === seq && !v.querySelector('img')) void close();
      return;
    }
    if (my !== seq || !v.isConnected) return;
    let shown = bytes;
    if (it.cursor) {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0);
      drawCursorRing(g, it.cursor[0], it.cursor[1], weight(bmp.width, bmp.height));
      bmp.close();
      shown = new Uint8Array(await (await c.convertToBlob()).arrayBuffer());
      if (my !== seq || !v.isConnected) return;
    }
    URL.revokeObjectURL(url);
    url = blobUrl(shown);
    v.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px">
      <img src="${url}" alt="${esc(it.label)}">
      <div class="row" style="color:#fff;gap:12px"><b>${esc(it.label)}</b><span style="opacity:.7">${esc(when(takenAt(it)))} · ${it.w} × ${it.h}</span>
      ${it.sha256 ? `<span style="opacity:.5;font:11px ui-monospace,monospace" title="SHA-256 of the original">${it.sha256.slice(0, 16)}…</span>` : ''}</div>
      <textarea rows="2" style="width:min(700px,90vw)" aria-label="Caption" placeholder="Caption: the first line is the step's title">${esc(it.caption)}</textarea>
      <div class="info" style="color:#fff;font-size:12px;opacity:.85;max-width:700px"></div>
      <div class="row"><button class="btn" data-v="edit">${icons.edit} Edit</button><button class="btn" data-v="copy">${icons.copy} Copy</button><button class="btn" data-v="info">Info</button><button class="btn" data-v="prev" aria-label="Previous">‹</button><button class="btn" data-v="next" aria-label="Next">›</button><button class="btn" data-v="close">Close</button></div></div>`;
    v.setAttribute('aria-label', it.label);
    v.querySelector<HTMLElement>('[data-v="close"]')!.focus();
    const ta = v.querySelector('textarea')!;
    ta.addEventListener('change', () => void saveCaption(it, ta.value));
    /* the picture is there at once; the words searched for are outlined when they have been read */
    const q = query.trim().toLowerCase();
    if (!q || !q.split(/\s+/).some(w => (it.text ?? '').toLowerCase().includes(w))) return;
    const { wordsIn } = await import('../incident/compare');
    const parts = q.split(/\s+/), hits = (await wordsIn(bytes).catch(() => [] as Word[])).filter(w => parts.some(p => w.s.toLowerCase().includes(p)));
    const img = v.querySelector('img');
    if (my !== seq || !v.isConnected || !img || !hits.length) return;
    const box = el('<div class="hits"></div>');
    img.replaceWith(box);
    box.append(img, ...hits.map(w => { const m = document.createElement('i'); m.style.cssText = `left:${(w.x / it.w) * 100}%;top:${(w.y / it.h) * 100}%;width:${(w.w / it.w) * 100}%;height:${(w.h / it.h) * 100}%`; return m; }));
  };
  const saveCaption = (it: Item, text: string) => {
    if (text === it.caption) return Promise.resolve();
    const was = it.caption;
    it.caption = text;
    /* not saved: tried again when the picture is left */
    return api.caption(name, it.file, text).catch(err => { if (it.caption === text) it.caption = was; toast(errText(err), true); });
  };
  /* leaving the page closes it too, without refreshing Collect or taking the focus back there */
  const untrack = trackDialog(() => void close(false));
  const close = async (stay = true) => {
    /* a caption being typed is kept: Esc closes without the box ever firing "change" */
    const ta = v.querySelector('textarea'), open = list[i];
    if (ta && open && v.isConnected) void saveCaption(open, ta.value);
    seq++; URL.revokeObjectURL(url); v.remove(); removeEventListener('keydown', key); untrack();
    if (!stay) return;
    const f = list[i]?.file;
    await after();
    /* back to the card that was open, so the keyboard keeps its place */
    (document.querySelector<HTMLElement>(`.card[data-f="${CSS.escape(f ?? '')}"]`) ?? (back?.isConnected ? back : null))?.focus();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); void close(); return; }
    /* Tab stays in the viewer, as in a dialog */
    if (e.key === 'Tab') { trapTab(v, e); return; }
    if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' && i < list.length - 1) { i++; void show(); }
    if (e.key === 'ArrowLeft' && i > 0) { i--; void show(); }
  };
  addEventListener('keydown', key);
  v.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]')?.dataset.v;
    if (e.target === v || b === 'close') void close();
    if (b === 'next' && i < list.length - 1) { i++; void show(); }
    if (b === 'prev' && i > 0) { i--; void show(); }
    if (b === 'copy') { const it = list[i]; void api.read(name, it.file).then(x => api.copy(x)).then(() => toast(`${it.label} copied`), err => toast(errText(err), true)); }
    if (b === 'edit') { const it = list[i]; void close(false).then(() => openEdit(name, it)).catch(err => toast(errText(err), true)); }
    if (b === 'info') void (async () => {
      const it = list[i];
      const { readExif } = await import('../core/qr');
      const ex = await readExif(await api.read(name, it.file));
      const every = meta.evidence || it.protected || it.edited ? await api.history(name).catch(() => []) : [], hist = every.filter(h => h.file === it.file), { copyOf } = await import('../core/extras'), of = copyOf(it, every);
      const el = v.querySelector<HTMLElement>('.info')!;
      /* the picture makes room, so the details are on screen */
      v.classList.add('details');
      const { incidentsOf } = await import('../incident/incident'), { itemOf } = await import('../core/incident');
      const told = (await incidentsOf(name).catch(() => [])).filter(x => x.shots.some(s => itemOf([it], s)));
      if (list[i] !== it || !v.isConnected) return;
      const s = it.shot, HOW: Record<string, string> = { region: 'A region', window: 'A window', screen: 'The whole screen', repeat: 'Last region again', areas: 'Several areas, joined', scroll: 'Scrolling capture', livedraw: 'Live Draw' };
      const row = (k: string, x: string) => `<tr><th>${k}</th><td>${esc(x)}</td></tr>`;
      el.innerHTML = `<table class="passport">${it.edited ? row('Edited copy', of ? `Of ${of.file}` : 'Of a picture that is not recorded') : ''}${row('Taken', s?.taken ? zoned(s.taken) : 'Not known')}${row(s?.taken ? 'Saved' : 'Added', zoned(it.created))}${row('Program', s?.app ? `${s.app}${s.version ? ` ${s.version}` : ''}` : 'Not known')}
        ${row('Captured as', HOW[s?.how ?? ''] ?? 'Not known')}${row('Size', `${it.w} × ${it.h}${s?.scale ? `, display scale ${Math.round(s.scale * 100)}%` : ''}`)}${row('Collection', name)}${row('Text', it.text == null ? 'Not read yet' : it.text.trim() ? 'Read, searchable' : 'None found')}
        ${told.length ? row('Incidents', told.map(x => x.title).join(', ')) : ''}</table><div>SHA-256 ${esc(it.sha256 || 'not recorded')}</div>`
        + (ex.length ? `<div>${ex.map(([k, x]) => `${esc(k)}: ${esc(x)}`).join(' · ')}<br><i>Exports leave these details out.</i></div>` : '<div>No camera or place details in this picture.</div>')
        + (hist.length ? `<div>History: ${hist.map(h => `${esc(h.action)} ${new Date(h.at).toLocaleString()}`).join(' · ')}</div>` : '');
    })();
  });
  await show();
}
