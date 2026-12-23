// Desk: the newest pictures, one drag away from any app, and the pins on the screen. A small window its key opens and
// closes; closed, it is gone.
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { api, errText, toast, type PinInfo } from '../api';
import { matches, takenAt, type Ref } from '../core/find';
import { applyLook, esc } from '../ui/dom';
import { icons } from '../ui/icons';

const MOST = 24;
const KIND = { picture: icons.capture, text: icons.text, live: icons.live };
const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : new Date(t).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' });
};

export async function desk(): Promise<void> {
  const s = await api.settings();
  applyLook(s.theme, s.accent || 'teal');
  document.body.className = 'desk';
  const b = (a: string, icon: string, tip: string, cls = '') => `<button class="btn ghost ${cls}" data-a="${a}" title="${tip}" aria-label="${tip}">${icon}</button>`;
  document.body.innerHTML = `<header>${icons.logo}<b>Desk</b><span class="spacer"></span>${b('capture', icons.capture, 'Take a screenshot')}${b('studio', icons.open, 'Open SceneBrick')}${b('close', icons.close, 'Close (Esc)')}</header>
    <section class="dk-pins"></section>
    <input type="search" class="dk-find" placeholder="Find in screenshots" aria-label="Find in screenshots"><main class="dk-grid"></main>`;
  const grid = document.querySelector<HTMLElement>('.dk-grid')!, pins = document.querySelector<HTMLElement>('.dk-pins')!, find = document.querySelector<HTMLInputElement>('.dk-find')!;
  const fail = (e: unknown) => toast(errText(e), true);

  let all: Ref[] = [], shown: Ref[] = [], urls: string[] = [], seq = 0;
  const refs = async (c: string): Promise<Ref[]> => (await api.items(c)).items.filter(i => !i.missing).map(item => ({ collection: c, item }));
  /** `only`: the collection that changed; none: any of them did. */
  async function load(only?: string): Promise<void> {
    const got = only ? [all.filter(r => r.collection !== only), await refs(only)] : await Promise.all((await api.info()).collections.map(c => refs(c.name)));
    all = got.flat().sort((x, y) => takenAt(y.item) - takenAt(x.item));
    await paint();
  }
  async function paint(): Promise<void> {
    const q = find.value.trim();
    const hit = q ? all.filter(r => matches(r.item, { q, app: '', days: 0 })) : all;
    shown = hit.slice(0, MOST);
    const same = !fill(grid, shown.length ? shown.map((r, i) => `<article data-i="${i}" data-sha="${r.item.sha256.slice(0, 12)}"><div class="dk-pic" title="Drag it into another app"><img alt="${esc(r.item.label)}" draggable="false"></div>
        <div class="row"><span>${esc(r.item.label)} · ${ago(takenAt(r.item))}</span><span class="spacer"></span>${b('copy', icons.copy, `Copy ${esc(r.item.label)}`)}${b('pin', icons.pin, `Pin ${esc(r.item.label)} on screen`)}${b('edit', icons.edit, `Edit ${esc(r.item.label)}`)}</div></article>`).join('')
      : `<p class="sub">${q ? `Nothing with “${esc(q)}”. Only text already read is searched.` : 'Your screenshots will be here.'}</p>`);
    /* the same pictures: theirs are there, or on their way */
    if (same) return;
    const my = ++seq;
    urls.forEach(URL.revokeObjectURL); urls = [];
    await Promise.all(shown.map(async (r, i) => {
      const png = await api.read(r.collection, r.item.file, true).catch(() => null);
      if (!png || my !== seq) return;
      const u = URL.createObjectURL(new Blob([png as BlobPart])); urls.push(u);
      grid.querySelector<HTMLImageElement>(`[data-i="${i}"] img`)!.src = u;
    }));
  }
  const was = new WeakMap<HTMLElement, string>();
  /** Fills a part again only when it changed, and leaves the keyboard on the button it was on. */
  function fill(box: HTMLElement, html: string): boolean {
    if (was.get(box) === html) return false;
    const f = document.activeElement as HTMLElement | null, row = f && box.contains(f) ? f.closest<HTMLElement>('[data-i],[data-id]') : null;
    const back = f && box.contains(f) && f.dataset.a ? `${row ? `[data-${row.dataset.i !== undefined ? 'i' : 'id'}="${row.dataset.i ?? row.dataset.id}"] ` : ''}[data-a="${f.dataset.a}"]` : '';
    box.innerHTML = html; was.set(box, html);
    if (back) box.querySelector<HTMLElement>(back)?.focus();
    return true;
  }
  let list: PinInfo[] = [];
  async function paintPins(): Promise<void> {
    list = await api.pinsList().catch(() => []);
    fill(pins, `<div class="row"><button class="btn" data-a="clip">${icons.pin} Pin what I copied</button></div>`
      + list.map(p => `<div class="row" data-id="${p.id}"><span class="dk-kind">${KIND[p.kind]}</span><span class="dk-name">${esc(p.text || 'Picture')}</span>${p.kind === 'live' ? '' : `<button class="btn ghost" data-a="through" aria-pressed="${p.through}" title="Clicks go through it" aria-label="Clicks go through it">${icons.through}</button><button class="btn ghost" data-a="group" aria-pressed="${p.group}" title="Moves together with the others" aria-label="Moves together with the others">${icons.link}</button>`}${b('unpin', icons.close, 'Close this pin')}</div>`).join(''));
  }

  document.querySelector('header')!.addEventListener('mousedown', e => { if (!(e.target as HTMLElement).closest('button')) void getCurrentWindow().startDragging(); });
  document.body.addEventListener('click', async e => {
    const t = e.target as HTMLElement, a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    if (!a) return;
    const r = shown[Number(t.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1)], id = Number(t.closest<HTMLElement>('[data-id]')?.dataset.id ?? 0), p = list.find(x => x.id === id);
    try {
      if (a === 'close') await api.deskClose();
      if (a === 'studio') { await api.openStudio(); await api.deskClose(); }
      /* gone first, so Desk is not in the picture */
      if (a === 'capture') { await api.captureStart('region'); await api.deskClose(); }
      if (a === 'clip') await api.pinClipboard();
      if (r && a === 'copy') { await api.copy(await api.read(r.collection, r.item.file)); toast('Copied'); }
      if (r && a === 'pin') await api.pinBytes(await api.read(r.collection, r.item.file));
      if (r && a === 'edit') await api.openStudio(`edit/${encodeURIComponent(r.collection)}/${encodeURIComponent(r.item.file)}`);
      if (p && a === 'unpin') await api.pinClose(p.id);
      if (p && (a === 'through' || a === 'group')) await api.pinSet(p.id, { [a]: !p[a] });
    } catch (err) { fail(err); }
  });
  /* a picture pulled a little way is handed to Windows, which carries it on to any app */
  let from: { x: number; y: number; r: Ref } | null = null;
  grid.addEventListener('pointerdown', e => {
    const r = (e.target as HTMLElement).closest('.dk-pic') ? shown[Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')!.dataset.i)] : undefined;
    from = r && e.button === 0 ? { x: e.clientX, y: e.clientY, r } : null;
  });
  addEventListener('pointermove', e => {
    if (!from || !(e.buttons & 1) || Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
    const r = from.r; from = null;
    void api.dragItems(r.collection, [r.item.file]).catch(fail);
  });
  addEventListener('pointerup', () => { from = null; });
  let typed: ReturnType<typeof setTimeout> | undefined;
  find.addEventListener('input', () => { clearTimeout(typed); typed = setTimeout(() => void paint(), 120); });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (find.value) { find.value = ''; void paint(); } else void api.deskClose();
  });
  /* one after the other, so an older answer never takes a newer one's place */
  let last = Promise.resolve();
  await listen<string | null>('library-changed', e => { last = last.then(() => load(e.payload || undefined)).catch(fail); });
  await listen('pins-changed', () => void paintPins());
  find.focus();
  last = last.then(() => load());
  await Promise.all([paintPins(), last]).catch(fail);
}
