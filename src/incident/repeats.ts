// Seen before: pictures of a collection that look alike, and errors that came back in any collection, with what helped
// last time. Suggestions only: nothing is deleted, and the same words don't prove the same cause.
import { api, toast, errText, type Item, type Meta } from '../api';
import { icons } from '../ui/icons';
import { blobUrl, esc, trackDialog, trapTab, when } from '../ui/dom';
import { go } from '../studio/studio';
import { alike, lookOf, repeats, takenAt, type Ref, type Repeat } from '../core/find';
import type { Incident } from '../core/incident';
import { incidentsOf } from './incident';

/** Opens the list. Resolves with the pictures of this collection to select, or null. */
export async function repeatsView(name: string, meta: Meta): Promise<string[] | null> {
  const back = document.activeElement as HTMLElement | null, urls: string[] = [];
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `<div class="cx rv" role="dialog" aria-modal="true" aria-label="Seen before"><div class="row cx-head"><b>Seen before</b><span class="spacer"></span><button class="btn ghost" data-v="close" aria-label="Close">${icons.close}</button></div><div class="rv-body"><p class="sub rv-wait">Looking…</p></div></div>`;
  document.body.append(v);
  v.querySelector<HTMLElement>('[data-v="close"]')!.focus();
  let groups: Item[][] = [], errors: Repeat[] = [];
  const told = new Map<string, Incident[]>();

  const fill = async () => {
    const say = (t: string) => { const w = v.querySelector('.rv-wait'); if (w) w.textContent = t; };
    const items = meta.items.filter(i => !i.missing).slice(-1500), looks: { item: Item; look: Uint8Array }[] = [];
    const c = new OffscreenCanvas(17, 16), g = c.getContext('2d', { willReadFrequently: true })!;
    /* a handful at a time: most of the time goes into waiting for the files */
    const small = async (item: Item) => { try { return await createImageBitmap(new Blob([await api.read(name, item.file, true) as BlobPart]), { resizeWidth: 17, resizeHeight: 16, resizeQuality: 'medium' }); } catch { return null; } };
    for (let i = 0; i < items.length; i += 12) {
      if (!v.isConnected) return;
      say(`Looking at ${i + 1} of ${items.length}…`);
      const part = items.slice(i, i + 12), got = await Promise.all(part.map(small));
      for (const [k, item] of part.entries()) {
        const bmp = got[k];
        /* a picture that can't be read is left out */
        if (!bmp) continue;
        g.drawImage(bmp, 0, 0); bmp.close();
        const d = g.getImageData(0, 0, 17, 16).data;
        looks.push({ item, look: lookOf(Array.from({ length: 272 }, (_, k) => d[k * 4] * 0.3 + d[k * 4 + 1] * 0.59 + d[k * 4 + 2] * 0.11)) });
      }
    }
    groups = alike(looks);
    say('Looking for errors…');
    const all: Ref[] = [];
    let unread = 0, here = 0;
    for (const col of (await api.info()).collections) {
      const m = col.name === name ? meta : await api.items(col.name).catch(() => null);
      for (const item of m?.items ?? []) { if (item.missing) continue; if (item.text == null) { unread++; if (col.name === name) here++; } else all.push({ collection: col.name, item }); }
      told.set(col.name, await incidentsOf(col.name).catch(() => []));
    }
    if (!v.isConnected) return;
    errors = repeats(all);
    const bar = (part: number, whole: number) => `<div class="bar" style="width:90px"><i style="width:${whole ? (part / whole) * 100 : 0}%"></i></div>`;
    v.querySelector('.rv-body')!.innerHTML = `<h3>Errors that came back</h3>
      ${unread ? `<div class="row">${bar(all.length, all.length + unread)}<span class="sub">${unread} picture${unread === 1 ? '' : 's'} not read yet${here < unread ? `, ${unread - here} in other collections` : ''}. Use Read all in Collect.</span></div>` : ''}
      ${errors.length ? `<ul>${errors.slice(0, 60).map(error).join('')}</ul><p class="sub">The same words don't prove the same cause.</p>` : '<p class="sub">None found.</p>'}
      <h3>Look alike</h3>${groups.length ? `<ul>${groups.map((s, i) => `<li class="in-ch"><div class="row"><b>${s.length} pictures</b><span class="sub">${esc(when(takenAt(s[0])))} to ${esc(when(takenAt(s[s.length - 1])))}</span><span class="spacer"></span><button class="btn" data-g="${i}">${icons.check} Select</button></div><div class="row rv-th">${s.slice(0, 8).map(it => `<figure data-th="${esc(it.file)}"><figcaption>${esc(it.label)}</figcaption></figure>`).join('')}</div></li>`).join('')}</ul>` : '<p class="sub">None found.</p>'}`;
    for (const el of v.querySelectorAll<HTMLElement>('[data-th]')) {
      try { const u = blobUrl(await api.read(name, el.dataset.th!, true), 'image/jpeg'); if (!v.isConnected) return URL.revokeObjectURL(u); urls.push(u); el.style.backgroundImage = `url("${u}")`; } catch { /* stays blank */ }
    }
  };
  const error = (e: Repeat, i: number) => {
    const first = e.seen[0], last = e.seen[e.seen.length - 1];
    const inc = new Map<string, { col: string; i: Incident }>();
    for (const r of e.seen) for (const x of told.get(r.collection) ?? []) if (x.shots.some(s => s.file === r.item.file || (s.sha && s.sha === r.item.sha256))) inc.set(`${r.collection}/${x.id}`, { col: r.collection, i: x });
    const here = e.seen.filter(r => r.collection === name).length;
    return `<li class="in-ch"><div class="row"><b class="rv-e">${esc(e.text)}</b><span class="chip">${e.seen.length} times</span><span class="spacer"></span>${here ? `<button class="btn" data-e="${i}">${icons.check} Select ${here}</button>` : ''}</div>
      <p class="sub">${e.app ? `${esc(e.app)}${e.versions.length ? ` ${esc(e.versions.join(', '))}` : ''}` : 'Program not known'} · first ${esc(when(takenAt(first.item)))}, ${esc(first.collection)} · last ${esc(when(takenAt(last.item)))}, ${esc(last.collection)}</p>
      ${[...inc].map(([k, { i: x }]) => `<button class="chip" data-i="${esc(k)}">${x.closed ? icons.check : icons.flag} ${esc(x.title)}${x.closed && x.outcome.trim() ? `: ${esc(x.outcome.trim().split('\n')[0].slice(0, 90))}` : ''}</button>`).join(' ')}</li>`;
  };

  return new Promise(resolve => {
    const close = (out: string[] | null, stay = true) => { urls.forEach(URL.revokeObjectURL); v.remove(); removeEventListener('keydown', keys, true); untrack(); if (stay && back?.isConnected) back.focus(); resolve(out); };
    const untrack = trackDialog(() => close(null, false));
    const keys = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(null); } else trapTab(v, e); };
    addEventListener('keydown', keys, true);
    v.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (b?.dataset.v === 'close') return close(null);
      if (b?.dataset.g) return close(groups[Number(b.dataset.g)].map(i => i.file));
      if (b?.dataset.e) return close(errors[Number(b.dataset.e)].seen.filter(r => r.collection === name).map(r => r.item.file));
      if (b?.dataset.i) { const to = b.dataset.i; close(null, false); void go('incident', to); }
    });
    fill().catch(err => { toast(errText(err), true); if (v.isConnected) close(null); });
  });
}
