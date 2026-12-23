// Choosing pictures from a collection, for Story and Batch. The list needs live pictures, so it is built by hand instead of
// through dialog().
import { api, type Item } from '../api';
import { blobUrl, esc, trackDialog, trapTab } from '../ui/dom';

/** Pictures chosen from a collection, in the order they were clicked. Null: none. `one`: one other picture of this collection. */
export async function pickFromCollect(one?: { coll: string; not: string }): Promise<{ coll: string; items: Item[] } | null> {
  const info = await api.info();
  let coll = one?.coll ?? info.active;
  const urls: string[] = [];
  const before = document.activeElement as HTMLElement | null;
  const back = document.createElement('div');
  back.className = 'dlg-back';
  back.innerHTML = `<div class="dlg" style="width:min(820px,94vw)"><h2>${one ? 'Use another picture' : 'Add pictures'}</h2>
    <select ${one ? 'hidden' : ''} style="width:100%" aria-label="Collection">${info.collections.map(c => `<option ${c.name === coll ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <div class="sy-pick"></div><div class="row"><span class="sub" style="margin:0">${one ? 'It takes over the title, the note and the place. This one is left out.' : 'Click to choose, in order.'}</span><span class="spacer"></span>
    <button class="btn" data-v="cancel">Cancel</button>${one ? '' : '<button class="btn" data-v="all">Add all</button>'}<button class="btn primary" data-v="ok">${one ? 'Use' : 'Add'}</button></div></div>`;
  document.body.append(back);
  const grid = back.querySelector<HTMLElement>('.sy-pick')!;
  let items: Item[] = [];
  const chosen: string[] = [];
  const fill = async () => {
    items = (await api.items(coll)).items.filter(i => i.file !== one?.not);
    urls.splice(0).forEach(URL.revokeObjectURL);
    grid.innerHTML = items.map(it => `<button data-f="${esc(it.file)}" aria-pressed="false"><img alt=""><span>${esc(it.label)}</span><b></b></button>`).join('');
    const from = coll;
    for (const it of items) api.read(coll, it.file, true).then(b => {
      const im = grid.querySelector<HTMLImageElement>(`[data-f="${CSS.escape(it.file)}"] img`);
      if (!im || from !== coll || !back.isConnected) return;
      const u = blobUrl(b, 'image/jpeg'); urls.push(u); im.src = u;
    }).catch(() => undefined);
  };
  await fill();
  back.querySelector('select')!.addEventListener('change', async e => { coll = (e.target as HTMLSelectElement).value; chosen.length = 0; await fill(); });
  grid.addEventListener('click', e => {
    const f = (e.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f;
    if (!f) return;
    const i = chosen.indexOf(f);
    if (one) chosen.length = 0;
    if (i >= 0) chosen.splice(i, 1); else chosen.push(f);
    grid.querySelectorAll<HTMLElement>('[data-f]').forEach(b => { const k = chosen.indexOf(b.dataset.f!); b.classList.toggle('on', k >= 0); b.setAttribute('aria-pressed', String(k >= 0)); b.querySelector('b')!.textContent = k >= 0 && !one ? String(k + 1) : ''; });
  });
  (grid.querySelector<HTMLElement>('[data-f]') ?? back.querySelector<HTMLElement>('select'))?.focus();
  let gone = () => {};
  const v = await new Promise<string>(res => {
    back.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]'); if (b) res(b.dataset.v!); if (e.target === back) res('cancel'); });
    /* also after a click on its bare parts, which leaves the keyboard with nothing in it; and Tab stays inside */
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); res('cancel'); } else trapTab(back, e); };
    const untrack = trackDialog(() => res('cancel'));
    addEventListener('keydown', key, true);
    gone = () => { removeEventListener('keydown', key, true); untrack(); };
  });
  gone();
  back.remove();
  /* the keyboard goes back to the button that opened it, as after any dialog */
  if (before?.isConnected) before.focus();
  urls.forEach(URL.revokeObjectURL);
  if (v === 'cancel') return null;
  const files = v === 'all' ? items.map(i => i.file) : chosen;
  return files.length ? { coll, items: files.map(f => items.find(x => x.file === f)!) } : null;
}
