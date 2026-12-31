// Studio: the full workspace behind the tray. A narrow icon bar on the left, one page at a time on the right.
import { linux, os } from '../core/os';
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText, written, type Settings } from '../api';
import { icons } from '../ui/icons';
import { el, esc, dialog, applyLook, closeDialogs } from '../ui/dom';
import { endSession, closePage } from './workspace';
import { hasFiles, importDropped, firstPicture, holdDropped, droppedFiles, ownDrag } from './drop';
let drops = 0;

export type Page = 'home' | 'collect' | 'edit' | 'draw' | 'story' | 'automate' | 'batch' | 'settings' | 'recycle' | 'tutorial' | 'incident' | 'ask';
const NAV: [Page, string, string][] = [
  ['home', icons.home, 'Home'], ['collect', icons.collect, 'Collect'], ['ask', icons.ask, 'Ask'], ['edit', icons.edit, 'Edit'], ['draw', icons.draw, 'Draw'],
  ['story', icons.story, 'Story'], ['batch', icons.batch, 'Batch'], ['automate', icons.automate, 'Automate'],
];

export let settings: Settings;
let main: HTMLElement;
let current: Page = 'home';
let routeArg = '';

export function applyTheme(): void {
  applyLook(settings.theme, settings.accent || 'teal');
}

/* what takes a capture now: the key chosen, or the one used while another app has it */
let keys: string[] = [];
/** What the person does in Windows' settings, for a Store copy (it can't change them itself). */
export const PS_HAND = os('Turn it off there, then sign out and in once.', 'Add a key there that runs: scenebrick --capture');
export const captureKey = () => (keys[0] ?? (settings.hotkey || 'PrintScreen')).replace('PrintScreen', 'Print Screen');
/** On Wayland there may be no key at all until the desktop has one for SceneBrick. */
const noKey = () => linux && !keys.length;
export const askKeys = async () => { keys = await api.captureKeys().catch(() => []); };

/* saves run one after another, so two quick changes cannot overwrite each other */
let saving: Promise<unknown> = Promise.resolve();
export function saveSettings(patch: Partial<Settings>): Promise<void> {
  const run = saving.catch(() => undefined).then(async () => {
    /* start from what is saved now, so a change made elsewhere (the active collection, Steps) is not undone */
    const now = await api.settings().catch(() => settings);
    const next = { ...now, ...patch };
    /* the page's copy changes only once the save worked */
    await api.setSettings(next);
    settings = next;
    applyTheme();
  });
  saving = run;
  return run;
}

/* A page with unsaved work registers a check; leaving it then asks first. */
let leaveCheck: (() => boolean) | null = null, onLeave: (() => void) | null = null, saveFirst: (() => Promise<void>) | null = null, unsaved: () => string = () => 'They are';
/** `save`: the page's own Save, offered when it is left with unsaved work. `what`: what is not saved ("The story is"). */
export function guardLeave(check: (() => boolean) | null, left?: () => void, save?: () => Promise<void>, what?: () => string): void { unsaved = what ?? (() => 'They are'); leaveCheck = check; onLeave = left ?? null; saveFirst = save ?? null; }
/** Asks about unsaved work. True: go on (it was saved, or may be lost). */
async function mayLeave(closing = false): Promise<boolean> {
  const save = saveFirst, check = leaveCheck;
  const r = await dialog(save ? 'Save your changes?' : closing ? 'Close without saving?' : 'Leave without saving?',
    `<p style="margin:0" ${closing ? 'data-closing' : ''}>${save ? `${unsaved()} not saved yet.` : 'What is not done yet will be lost.'}</p>`,
    save ? [['', 'Stay'], ['leave', "Don't save"], ['save', 'Save', 'primary']] : [['leave', closing ? 'Close' : 'Leave'], ['', 'Stay', 'primary']]);
  if (r?.value === 'save') {
    await save!();
    /* cancelled, or it could not be saved: its own message says why, and nothing is lost */
    return !check?.();
  }
  if (r?.value !== 'leave') return false;
  onLeave?.();
  return true;
}

/* exports and recipes that are running: closing Studio would end them */
let jobs = 0;
export function working(): () => void { jobs++; return () => { jobs--; }; }
export async function job<T>(run: () => Promise<T>): Promise<T> { const over = working(); try { return await run(); } finally { over(); } }

/** Leaves the page as going to another one does, and waits until what was typed is on the disk. */
async function letGo(): Promise<void> {
  (document.activeElement as HTMLElement | null)?.blur?.();
  closeDialogs(); endSession(); closePage();
  await written();
}

/** Turns Steps on or off. Turned off after a few steps, it offers the tutorial made from them: true when the
 *  person took it (the page is now the tutorial). */
export async function toggleSteps(): Promise<boolean> {
  const on = !settings.steps;
  /* when this run of Steps began: read before turning it off (turned off anywhere else, the mark is cleared) */
  let from = 0;
  try { from = on ? 0 : Number(localStorage.getItem('steps.from')) || 0; } catch { /* no storage: no offer */ }
  await api.setSteps(on);
  settings.steps = on;
  try { if (on) localStorage.setItem('steps.from', String(Date.now())); else localStorage.removeItem('steps.from'); } catch { /* as above */ }
  if (on || !from) return false;
  const info = await api.info();
  const n = (await api.items(info.active).catch(() => null))?.items.filter(i => i.created >= from && i.cursor && !i.missing).length ?? 0;
  if (n < 2) return false;
  const r = await dialog(`${n} steps captured`, `<p>Make them a tutorial? Titles come from your clicks; repeats are found.</p>`, [['', 'Not now'], ['ok', 'Make the tutorial', 'primary']]);
  if (r?.value !== 'ok') return false;
  await go('tutorial', info.active);
  return true;
}

export async function go(page: Page, arg = ''): Promise<void> {
  const same = page === current && arg === routeArg;
  /* a batch is running: its page keeps its progress and its Stop button (pictures sent to it are added there) */
  if (same && page === 'batch' && leaveCheck?.()) return;
  /* Edit, Draw and Story open their picture again even at the same address (a file opened twice): ask first */
  if ((!same || page === 'edit' || page === 'draw' || page === 'story') && leaveCheck?.()) {
    if (!(await mayLeave())) {
      document.querySelectorAll<HTMLButtonElement>('.side button[data-p]').forEach(b => b.classList.toggle('on', b.dataset.p === current));
      return;
    }
  }
  leaveCheck = null; onLeave = null; saveFirst = null;
  if (!same) { closeDialogs(); endSession(); }
  current = page; routeArg = arg;
  /* each part is encoded, so a name with % or # can't break the address */
  history.replaceState(null, '', `#${page}${arg ? `/${arg.split('/').map(encodeURIComponent).join('/')}` : ''}`);
  /* Tutorial, incidents and the Recycle bin belong to Collect, so Collect stays lit there */
  const lit = page === 'tutorial' || page === 'recycle' || page === 'incident' ? 'collect' : page;
  document.querySelectorAll<HTMLButtonElement>('.side button[data-p]').forEach(b => {
    b.classList.toggle('on', b.dataset.p === lit);
    if (b.dataset.p === lit) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  return render(same);
}

/* Each page's code loads the first time it is opened; a later navigation wins over a slower earlier one. */
let renderSeq = 0;
/* the last thing used was the keyboard, not the mouse */
let keyed = false;
addEventListener('keydown', () => { keyed = true; }, true);
addEventListener('pointerdown', () => { keyed = false; }, true);
export async function render(keepScroll = false): Promise<void> {
  const top = keepScroll ? main.scrollTop : 0;
  const seq = ++renderSeq;
  const stale = () => seq !== renderSeq;
  /* each render gets its own host: a slow earlier page that finishes late writes into a host no longer shown */
  const host = el('<div class="host"></div>');
  let page: Page = current, from = '';
  try {
    if (current === 'home') { main.replaceChildren(host); await home(host); if (!stale()) main.scrollTop = top; return; }
    if (current === 'edit' && !routeArg) { main.replaceChildren(host); return editStart(host); }
    page = current; const arg = routeArg; from = arg;
    const run = page === 'collect' ? (await import('./collect')).collect
      : page === 'recycle' ? (await import('./recycle')).recycleBin
      : page === 'settings' ? (await import('./settings')).settingsPage
      : page === 'draw' ? (await import('../draw/draw')).draw
      : page === 'story' ? (await import('../story/story')).story
      : page === 'automate' ? (await import('../automate/automate')).automate
      : page === 'batch' ? (await import('../batch/batch')).batch
      : page === 'tutorial' ? (await import('../tutorial/tutorial')).tutorial
      : page === 'incident' ? (await import('../incident/incident')).incident
      : page === 'ask' ? (await import('../ask/ask')).ask
      : page === 'edit' ? (await import('../edit/editor')).editor
      : null;
    if (stale()) return;
    if (!run) { main.replaceChildren(host); return home(host); }
    /* the old page stays up until the new one is ready, so a refresh does not flash */
    const old = [...main.children];
    /* editors measure their canvas while starting, so they are shown at once */
    const swap = page === 'collect' || page === 'recycle' || page === 'settings' || page === 'automate' || page === 'batch' || page === 'tutorial' || page === 'incident' || page === 'ask';
    if (swap) { host.hidden = true; main.append(host); } else { main.replaceChildren(host); old.length = 0; }
    closePage();
    await run(host, arg);
    if (stale()) { host.remove(); return; }
    old.forEach(o => o.remove());
    host.hidden = false;
    main.scrollTop = top;
    /* what had the focus went with the old page: the keyboard goes on from this page's title, not from the window's top */
    if (keyed && (!document.activeElement || document.activeElement === document.body)) {
      const h = host.querySelector<HTMLElement>('h1') ?? host.querySelector<HTMLElement>('button');
      if (h?.tagName === 'H1') h.tabIndex = -1;
      h?.focus({ preventScroll: true });
    }
  } catch (e) {
    /* a page's code that did not load: said plainly, not as the browser's message with its address */
    const t = errText(e);
    toast(/dynamically imported module|Importing a module script failed/i.test(t) ? `Couldn't open ${page[0].toUpperCase()}${page.slice(1)}. Try again.` : t, true);
    /* a page that could not open (a damaged picture) does not leave an empty page behind */
    if (!stale() && current !== 'home') void (page === 'edit' && from.includes('/') ? go('collect', from.slice(0, from.indexOf('/'))) : go('home'));
  }
}

export async function studio(): Promise<void> {
  /* another program can hold the settings file for a moment */
  settings = await api.settings().catch(() => new Promise<Settings>((ok, no) => setTimeout(() => api.settings().then(ok, no), 1000)));
  await askKeys();
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  const root = document.getElementById('app')!;
  root.className = 'studio';
  root.innerHTML = `<nav class="side"><span class="logo">${icons.logo}</span>
    ${NAV.map(([p, ic, label]) => `<button data-p="${p}" title="${label}">${ic}<span>${label}</span></button>`).join('')}
    <span class="grow"></span><button data-p="settings" title="Settings">${icons.settings}<span>Settings</span></button>
    <button data-q="quit" title="Quit SceneBrick (stops the tray too)">${icons.close}<span>Quit</span></button></nav><main class="main"></main>`;
  main = root.querySelector('main')!;
  root.querySelector('nav')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-p]');
    if (b) go(b.dataset.p as Page);
    if ((e.target as HTMLElement).closest('[data-q="quit"]')) void quit();
  });
  await listen<string>('route', e => routeFrom(e.payload));
  await listen<string>('toast', e => toast(e.payload));
  /* closed while kept ready: a page with nothing unsaved is let go, so the hidden window holds no pictures */
  await listen('parked', () => { if (current !== 'home' && !leaveCheck?.()) void go('home'); });
  /* the window's X: asks first when there is unsaved work */
  await listen('closing', async () => {
    if (document.querySelector('.dlg [data-closing]')) return void api.studioClose(false);
    /* a text box still being typed in counts from here on */
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!leaveCheck?.() && !jobs) { await letGo(); return void api.studioClose(true); }
    void api.studioClose(false);
    if (!leaveCheck?.()) {
      const r = await dialog('Still working', '<p style="margin:0" data-closing>An export or a recipe is still running. Closing Studio stops it.</p>', [['', 'Stay'], ['leave', 'Close', 'primary']]);
      if (r?.value === 'leave') { await letGo(); void api.studioClose(true); }
      return;
    }
    if (await mayLeave(true)) { await letGo(); void api.studioClose(true); }
  });
  await listen('open-files', async () => { const f = await api.startFiles().catch(() => [] as string[]); if (f[0]) void openFile(f[0]); });
  /* a picture dropped where no page takes it goes into the active collection; nothing dropped ever opens as a page */
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  /* our own drag out is over: drops count again (a moment later, as the drop itself may still be on its way) */
  await listen('drag-done', () => void setTimeout(() => ownDrag(false), 300));
  addEventListener('drop', async e => {
    if (!hasFiles(e) || e.defaultPrevented) return;
    e.preventDefault();
    const files = droppedFiles(e), many = files.length > 1;
    /* Batch takes them into its list */
    if (current === 'batch') { main.querySelector('.host')?.dispatchEvent(new CustomEvent('batch-drop', { detail: files })); return; }
    /* on Edit (or Home, for one picture) it opens in Edit; anywhere else it joins the active collection */
    if (current === 'edit' || (current === 'home' && !many)) {
      const f = firstPicture(files);
      if (f) { holdDropped(f); void go('edit', `dropped:${++drops}`); }
      return;
    }
    /* Collect: into the collection shown, wherever on the page it is dropped */
    const coll = current === 'collect' && routeArg ? routeArg : (await api.info()).active;
    const got = await importDropped(files, coll);
    if (!got.length) return;
    /* one message, so a file that failed is not hidden by the count */
    const left = files.length - got.length;
    toast(left ? `${got.length} added to ${coll}, ${left} could not be added` : `${got.length} added to ${coll}`, left > 0);
    if (current === 'collect' || current === 'home') void render();
  });
  /* minimized: the page is drawn again once, when it is looked at */
  let stale = false;
  const refresh = () => { if (document.hidden) { stale = true; return; } stale = false; if (current === 'collect' || current === 'home') void render(); };
  document.addEventListener('visibilitychange', () => { if (stale && !document.hidden) refresh(); });
  await listen('library-changed', refresh);
  await listen<boolean>('steps-changed', e => {
    settings.steps = e.payload;
    /* turned off outside Studio: the next offer counts only from the next time it is turned on here */
    if (!e.payload) { try { localStorage.removeItem('steps.from'); } catch { /* no storage */ } }
    if (current === 'collect' || current === 'home') void render();
  });
  addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'n') void api.captureStart('region');
  });
  const files = await api.startFiles().catch(() => [] as string[]);
  if (files[0]) void openFile(files[0]); else routeFrom(location.hash.slice(1));
  /* messages from while Studio was closed (a capture that could not be saved, …) */
  /* in one: a second message takes the first one's place */
  const notices = await api.takeNotices().catch(() => [] as string[]);
  /* the first question first, then what there is to say */
  if (!settings.job) await firstRun();
  if (notices.length) toast(notices.join(' '), true);
  void import('./tools').then(m => m.offerRecovery());
}

/** A file from Open with, the right-click menu or a double-click: projects become collections, pictures open in Edit. */
async function openFile(path: string): Promise<void> {
  if (path.toLowerCase().endsWith('.scenebrick')) { const { openProject } = await import('./tools'); return openProject(path); }
  if (path.toLowerCase().endsWith('.scene')) { go('home'); return toast('Open drawings and stories from their collection in Collect.', true); }
  go('edit', `file:${path}`);
}

function routeFrom(r: string): void {
  const [p, ...rest] = r.split('/');
  const page = (['home', 'collect', 'edit', 'draw', 'story', 'automate', 'batch', 'settings', 'recycle', 'tutorial', 'incident', 'ask'].includes(p) ? p : 'home') as Page;
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  go(page, rest.map(dec).join('/'));
}

function editStart(main: HTMLElement): void {
  main.innerHTML = `<div class="page"><h1>Edit</h1><p class="sub">Open a picture, drop one anywhere here, start blank, or pick one in Collect.</p><div class="tiles">
    <button class="tile" data-a="open">${icons.open}<b>Open a picture</b><span>PNG, JPG, BMP, GIF, WebP</span></button>
    <button class="tile" data-a="blank">${icons.plus}<b>Blank canvas</b><span>1280 × 800</span></button>
    <button class="tile" data-a="collect">${icons.collect}<b>From Collect</b><span>Your screenshots</span></button></div></div>`;
  main.querySelector('.tiles')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    /* its own address, so leaving it (even for Edit's start) asks first when there is unsaved work */
    if (a === 'blank') return void go('edit', `blank:${++drops}`);
    if (a === 'collect') return go('collect');
    if (a === 'open') {
      const [f] = await api.pick('picture');
      if (f) go('edit', `file:${f}`);
    }
  });
}

/** The newest six pictures of these collections, as small pictures that open in Edit. */
async function newest(main: HTMLElement, names: string[]): Promise<void> {
  const box = main.querySelector<HTMLElement>('.shots'), items = (await Promise.all(names.map(async name => (await api.items(name).catch(() => null))?.items.filter(i => !i.missing).map(i => ({ ...i, name })) ?? []))).flat().sort((a, b) => b.created - a.created).slice(0, 6);
  if (!box || !items.length) return;
  box.innerHTML = items.map(i => `<button data-a="shot" data-c="${esc(i.name)}" data-f="${esc(i.file)}" title="Edit ${esc(i.label)} (${esc(i.name)})"><span></span>${esc(i.label)}</button>`).join('');
  box.hidden = false;
  for (const b of box.querySelectorAll<HTMLElement>('button')) {
    const bytes = await api.read(b.dataset.c!, b.dataset.f!, true).catch(() => null);
    if (!main.isConnected) return;
    if (!bytes) continue;
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })), img = new Image();
    img.alt = '';
    img.onload = img.onerror = () => URL.revokeObjectURL(u);
    img.src = u;
    b.firstElementChild!.append(img);
  }
}

/** Says where the pages name the key that Windows' own tool still has it, with the way to take it. */
export async function keyNote(at: HTMLElement | null): Promise<void> {
  if (!at || (!linux && captureKey() !== 'Print Screen') || settings.hotkey !== 'PrintScreen') return;
  const ps = await api.printScreen().catch(() => null);
  if (!ps?.windows || !at.isConnected) return;
  at.innerHTML = `<span class="hk-note">${icons.capture} ${os("Windows' own capture tool has Print Screen.", "Your desktop's own screenshot tool has Print Screen.")} ${ps.by_hand ? PS_HAND + ' ' : ''}<button class="btn">${ps.by_hand ? os("Open Windows' settings", 'Open the key settings') : 'Use it here'}</button></span>`;
  at.querySelector('button')!.addEventListener('click', async () => {
    try { await api.printScreenTake(); if (ps.by_hand) return; at.innerHTML = ''; toast(os('Sign out and in once, then Print Screen opens SceneBrick', 'Print Screen opens SceneBrick')); } catch (e) { toast(errText(e), true); }
  });
}

/* set while Steps is being turned on or off */
let stepping = false;
function home(main: HTMLElement): void {
  const tile = (a: string, ic: string, title: string, sub: string, cls = '') =>
    `<button class="tile ${cls}" data-a="${a}">${ic}<b>${esc(title)}</b><span>${esc(sub)}</span></button>`;
  main.innerHTML = `<div class="page"><h1>SceneBrick</h1><p class="sub">Capture. Create. Animate.</p>
    <div class="ps-note"></div><h3 class="group">Capture</h3>
    <div class="tiles eight">
      ${tile('live', icons.pen, 'Live Draw', settings.draw_hotkey ? `Draw on the screen: ${settings.draw_hotkey}` : 'Draw on the screen', 'lead')}
      ${tile('region', icons.region, 'Region', noKey() ? 'Drag over a part' : captureKey())}
      ${tile('window', icons.window, 'Window', 'Click a window')}
      ${tile('screen', icons.screen, 'Screen', 'The whole monitor')}
      ${tile('delay', icons.timer, 'In 3 seconds', 'Open a menu first')}
      ${tile('repeat', icons.repeat, 'Last region', 'Same spot again')}
      ${tile('desk', icons.desk, 'Desk', 'Newest pictures and pins')}
      ${tile('clip', icons.record, 'Screen video', 'Reel, square or wide')}
    </div>
    <h3 class="group">Create</h3>
    <div class="tiles six">
      ${tile('steps', icons.steps, settings.steps ? 'Steps are on' : 'Record steps', settings.steps ? 'Every capture is a step' : 'For a guide: captures are numbered')}
      ${tile('tutorial', icons.guide, 'Tutorial', 'A guide from your steps')}
      ${tile('draw', icons.draw, 'New drawing', 'Diagrams and notes')}
      ${tile('story', icons.story, 'New story', 'Scenes to a video')}
      ${tile('cli', icons.terminal, 'CLI to picture', 'Paste terminal output')}
      ${tile('project', icons.folder, 'Open project', '.scenebrick file')}
    </div><h3 class="group">Recent</h3><div class="shots" hidden></div><div class="row recent"></div></div>`;
  void keyNote(main.querySelector('.ps-note'));
  void api.info().then(info => {
    const el = main.querySelector('.recent');
    if (el) el.innerHTML = [...info.collections].sort((a, b) => Number(!!b.count) - Number(!!a.count)).slice(0, 8).map(c => `<button class="chip" data-a="recent" data-c="${esc(c.name)}">${c.evidence ? icons.lock.replace('<svg', '<svg width="12" height="12"') : ''} ${esc(c.name)} · ${c.count}</button>`).join('') || '<span class="sub">Nothing yet.</span>';
    return newest(main, [info.active, ...info.collections.filter(c => c.count && c.name !== info.active).map(c => c.name)].slice(0, 6));
  }).catch(() => undefined);
  main.querySelector('.page')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'region' || a === 'window' || a === 'screen') return void api.captureStart(a);
    if (a === 'delay') return void api.captureStart('region', 3);
    if (a === 'desk') return void api.deskOpen();
    if (a === 'live') return void api.liveOpen();
    if (a === 'cli') { const { cliToPicture } = await import('./tools'); return void cliToPicture(); }
    if (a === 'project') { const { openProject } = await import('./tools'); return void openProject(); }
    if (a === 'clip') { const { recordClip } = await import('./clip'); return void recordClip(); }
    if (a === 'shot') { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-f]')!; return void go('edit', `${b.dataset.c}/${b.dataset.f}`); }
    if (a === 'recent') return go('collect', (e.target as HTMLElement).closest<HTMLElement>('[data-c]')!.dataset.c!);
    if (a === 'repeat') return void api.repeatLast();
    if (a === 'steps') {
      /* a double-click turns it once */
      if (stepping) return;
      stepping = true;
      let left = false;
      try { left = await toggleSteps(); } finally { stepping = false; }
      if (left) return;
      if (settings.steps) toast('Steps are on: every capture is numbered');
      return void render();
    }
    go(a as Page);
  });
}

async function quit(): Promise<void> {
  if (leaveCheck?.() && !await mayLeave()) return;
  const pins = (await api.pinsList().catch(() => [])).length;
  const r = await dialog('Quit SceneBrick?', `${pins ? `<p style="margin:0 0 8px"><b>${pins} pin${pins === 1 ? ' closes and is' : 's close and are'} not kept.</b></p>` : ''}${jobs ? '<p style="margin:0 0 8px"><b>An export or a recipe is still running. Quitting stops it.</b></p>' : ''}<p style="margin:0">The tray icons close too, so ${esc(captureKey())} stops taking screenshots until you open SceneBrick again.</p>`,
    [['', 'Cancel'], ['ok', 'Quit', 'primary']]);
  if (r?.value === 'ok') { await letGo(); await api.quit(); }
}

const JOBS: [string, string][] = [['network', 'Network'], ['it', 'IT and office'], ['developer', 'Developer'], ['teacher', 'Teacher'], ['creator', 'Designer or creator'], ['everyday', 'Everyday']];

async function firstRun(): Promise<void> {
  const r = await dialog('What do you do?', `<p style="margin:0 0 8px">${noKey() ? 'SceneBrick is in the tray: a screenshot is one click away. A key for it is in Settings.' : `<b>${esc(captureKey())}</b> takes a screenshot, any time.`}</p><p class="sub" style="margin:0">For Draw: the icons for your work come first. You can change it in Settings.</p>
    <div class="row" style="margin-top:10px">${JOBS.map(([v, l]) => `<button class="chip" data-v="${v}">${esc(l)}</button>`).join('')}</div>`, [['everyday', 'Skip', 'primary']]);
  await saveSettings({ job: r?.value || 'everyday' });
}

export { el };
