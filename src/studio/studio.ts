// Studio: the full workspace behind the tray. A narrow icon bar on the left, one page at a time on the right.
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText, type Settings } from '../api';
import { icons } from '../ui/icons';
import { el, esc, dialog } from '../ui/dom';
import { collect } from './collect';
import { recycleBin } from './recycle';
import { settingsPage } from './settings';
import { editor } from '../edit/editor';
import { draw } from '../draw/draw';
import { story } from '../story/story';
import { automate } from '../automate/automate';

export type Page = 'home' | 'collect' | 'edit' | 'draw' | 'story' | 'automate' | 'settings' | 'recycle';
const NAV: [Page, string, string][] = [
  ['home', icons.home, 'Home'], ['collect', icons.collect, 'Collect'], ['edit', icons.edit, 'Edit'], ['draw', icons.draw, 'Draw'],
  ['story', icons.story, 'Story'], ['automate', icons.automate, 'Automate'],
];

export let settings: Settings;
let main: HTMLElement;
let current: Page = 'home';
let routeArg = '';

export function applyTheme(): void {
  const t = settings.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  /* start from what is saved now, so a change made elsewhere (the active collection, Steps) is not undone */
  const now = await api.settings().catch(() => settings);
  settings = { ...now, ...patch };
  await api.setSettings(settings);
  applyTheme();
}

export function go(page: Page, arg = ''): void {
  current = page; routeArg = arg;
  history.replaceState(null, '', `#${page}${arg ? `/${arg}` : ''}`);
  document.querySelectorAll<HTMLButtonElement>('.side button[data-p]').forEach(b => b.classList.toggle('on', b.dataset.p === page));
  void render();
}

export async function render(): Promise<void> {
  main.scrollTop = 0;
  try {
    if (current === 'home') return home();
    if (current === 'collect') return await collect(main, routeArg);
    if (current === 'recycle') return await recycleBin(main);
    if (current === 'settings') return await settingsPage(main);
    if (current === 'draw') return await draw(main, routeArg);
    if (current === 'story') return await story(main, routeArg);
    if (current === 'automate') return await automate(main);
    if (current === 'edit') return routeArg ? await editor(main, routeArg) : editStart();
    return home();
  } catch (e) {
    toast(errText(e), true);
  }
}

export async function studio(): Promise<void> {
  settings = await api.settings();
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
  await listen('open-files', async () => { const f = await api.startFiles().catch(() => [] as string[]); if (f[0]) void openFile(f[0]); });
  await listen('library-changed', () => { if (current === 'collect' || current === 'home') void render(); });
  await listen<boolean>('steps-changed', e => { settings.steps = e.payload; if (current === 'collect' || current === 'home') void render(); });
  addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'n') void api.captureStart('region');
  });
  const files = await api.startFiles().catch(() => [] as string[]);
  if (files[0]) void openFile(files[0]); else routeFrom(location.hash.slice(1));
  if (!settings.job) void firstRun();
  else void import('./tools').then(m => m.offerRecovery());
}

/** A file from Open with, the right-click menu or a double-click: projects become collections, pictures open in Edit. */
async function openFile(path: string): Promise<void> {
  if (path.toLowerCase().endsWith('.scenebrick')) { const { openProject } = await import('./tools'); return openProject(path); }
  if (path.toLowerCase().endsWith('.scene')) { go('home'); return toast('Open drawings and stories from their collection in Collect.', true); }
  go('edit', `file:${path}`);
}

function routeFrom(r: string): void {
  const [p, ...rest] = r.split('/');
  const page = (['home', 'collect', 'edit', 'draw', 'story', 'automate', 'settings', 'recycle'].includes(p) ? p : 'home') as Page;
  go(page, rest.map(decodeURIComponent).join('/'));
}

function editStart(): void {
  main.innerHTML = `<div class="page"><h1>Edit</h1><p class="sub">Open a picture, start blank, or pick one in Collect.</p><div class="tiles">
    <button class="tile" data-a="open">${icons.open}<b>Open a picture</b><span>PNG, JPG, BMP, GIF, WebP</span></button>
    <button class="tile" data-a="blank">${icons.plus}<b>Blank canvas</b><span>1280 × 800</span></button>
    <button class="tile" data-a="collect">${icons.collect}<b>From Collect</b><span>Your screenshots</span></button></div></div>`;
  main.querySelector('.tiles')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'blank') return void editor(main, '');
    if (a === 'collect') return go('collect');
    if (a === 'open') {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const f = await open({ title: 'Open a picture', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp', 'ico'] }] });
      if (typeof f === 'string') go('edit', `file:${f}`);
    }
  });
}

function home(): void {
  const tile = (a: string, ic: string, title: string, sub: string, cls = '') =>
    `<button class="tile ${cls}" data-a="${a}">${ic}<b>${esc(title)}</b><span>${esc(sub)}</span></button>`;
  main.innerHTML = `<div class="page"><h1>SceneBrick</h1><p class="sub">Capture. Create. Animate.</p>
    <h3 class="group">Capture</h3>
    <div class="tiles">
      ${tile('region', icons.region, 'Region', (settings.hotkey || 'PrintScreen').replace('PrintScreen', 'Print Screen'), 'lead')}
      ${tile('window', icons.window, 'Window', 'Click a window')}
      ${tile('screen', icons.screen, 'Screen', 'The whole monitor')}
      ${tile('delay', icons.timer, 'In 3 seconds', 'Open a menu first')}
      ${tile('repeat', icons.repeat, 'Last region', 'Same spot again')}
      ${tile('clip', icons.record, 'Screen video', 'Reel, square or wide')}
    </div>
    <h3 class="group">Create</h3>
    <div class="tiles">
      ${tile('steps', icons.steps, settings.steps ? 'Steps mode is on' : 'Create a guide', settings.steps ? 'Every capture is a step' : 'Number every capture')}
      ${tile('draw', icons.draw, 'New drawing', 'Diagrams and notes')}
      ${tile('story', icons.story, 'New story', 'Scenes to a video')}
      ${tile('cli', icons.doc, 'CLI to picture', 'Paste terminal output')}
      ${tile('collect', icons.collect, 'Collection', 'Your screenshots')}
      ${tile('project', icons.folder, 'Open project', '.scenebrick file')}
    </div><h3 class="group">Recent</h3><div class="row recent"></div></div>`;
  void api.info().then(info => {
    const el = main.querySelector('.recent');
    if (el) el.innerHTML = info.collections.slice(0, 8).map(c => `<button class="chip" data-a="recent" data-c="${esc(c.name)}">${c.evidence ? icons.lock.replace('<svg', '<svg width="12" height="12"') : ''} ${esc(c.name)} · ${c.count}</button>`).join('') || '<span class="sub">Nothing yet.</span>';
  });
  main.querySelector('.page')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'region' || a === 'window' || a === 'screen') return void api.captureStart(a);
    if (a === 'delay') return void api.captureStart('region', 3);
    if (a === 'cli') { const { cliToPicture } = await import('./tools'); return void cliToPicture(); }
    if (a === 'project') { const { openProject } = await import('./tools'); return void openProject(); }
    if (a === 'clip') { const { recordClip } = await import('./clip'); return void recordClip(); }
    if (a === 'recent') return go('collect', (e.target as HTMLElement).closest<HTMLElement>('[data-c]')!.dataset.c!);
    if (a === 'repeat') { void api.repeatLast(); return toast('Taken into the tray'); }
    if (a === 'steps') { await api.setSteps(!settings.steps); settings.steps = !settings.steps; if (settings.steps) toast('Steps mode on: every capture is numbered'); return void render(); }
    go(a as Page);
  });
}

async function quit(): Promise<void> {
  const r = await dialog('Quit SceneBrick?', '<p style="margin:0">The tray icon closes too, so Print Screen stops taking screenshots until you open SceneBrick again.</p>',
    [['', 'Cancel'], ['ok', 'Quit', 'primary']]);
  if (r?.value === 'ok') await api.quit();
}

const JOBS: [string, string][] = [['network', 'Network'], ['it', 'IT and office'], ['developer', 'Developer'], ['teacher', 'Teacher'], ['creator', 'Designer or creator'], ['everyday', 'Everyday']];

async function firstRun(): Promise<void> {
  const r = await dialog('What do you do?', `<p class="sub" style="margin:0">Draw shows the icons for your work first. You can change it in Settings.</p>
    <div class="row" style="margin-top:10px">${JOBS.map(([v, l]) => `<button class="chip" data-v="${v}">${esc(l)}</button>`).join('')}</div>`, [['everyday', 'Skip']]);
  await saveSettings({ job: r?.value || 'everyday' });
}

export { el };
