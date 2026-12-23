// The Recycle bin: deleted pictures wait here for 30 days, then go for good.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { esc, dialog, blobUrl } from '../ui/dom';
import { go } from './studio';
import { onClose } from './workspace';

let urls: string[] = [];
/** The thumbnails shown and what watches them: let go on each refresh and when the page is left (as Collect does). */
let thumbsIo: IntersectionObserver | null = null, hooked = false;
function dropThumbs(): void {
  thumbsIo?.disconnect(); thumbsIo = null;
  urls.forEach(URL.revokeObjectURL); urls = [];
}
/* set while a restore or delete runs, so a double-click does it once */
let busy = false;

export async function recycleBin(main: HTMLElement, from = ''): Promise<void> {
  if (!hooked) { hooked = true; onClose(() => { hooked = false; dropThumbs(); }); }
  const list = await api.recycle();
  const count = new Map<string, number>(); list.forEach(r => count.set(r.collection, (count.get(r.collection) ?? 0) + 1));
  const days = (ms: number) => Math.max(0, 30 - Math.floor((Date.now() - ms) / 86_400_000));
  main.innerHTML = `<div class="page"><div class="row"><h1 style="margin:0">Recycle bin</h1><span class="spacer"></span>
    <button class="btn" data-a="back">${icons.collect} Back</button>
    <button class="btn danger" data-a="empty" ${list.length ? '' : 'disabled'}>${icons.trash} Empty</button></div>
    <div class="row" style="margin:8px 0"><p class="sub" style="margin:0">Pictures stay here for 30 days. Evidence stays until you delete it.</p><span class="spacer"></span>${[...count].filter(([, n]) => n > 1).slice(0, 4).map(([c, n]) => `<button class="btn" data-all="${esc(c)}">${icons.restore} Restore all ${n} of ${esc(c)}</button>`).join('')}</div>
    <div class="surface">${list.length ? `<div class="cards">${list.map(r => `<div class="card" tabindex="0" role="group" aria-label="${esc(r.item.label)}" data-id="${esc(r.id)}"><div class="ph"></div>
      <div class="strip"><span class="lbl">${esc(r.item.label)}</span><span class="dt" title="From ${esc(r.collection)}">${esc(r.collection)} · ${r.evidence ? 'Evidence' : `${days(r.deleted)} d left`}</span></div>
      <div class="acts" style="display:flex"><button data-c="restore" title="Restore" aria-label="Restore">${icons.restore}</button><button data-c="purge" title="Delete for good" aria-label="Delete for good">${icons.trash}</button></div></div>`).join('')}</div>`
      : `<div class="empty">${icons.trash}<p>Empty.</p></div>`}</div></div>`;
  /* pictures load as they scroll into view, and their memory is freed when the page is left */
  dropThumbs();
  const io = thumbsIo = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const card = en.target as HTMLElement;
      api.recycleRead(card.dataset.id!).then(b => {
        /* the page was refreshed or left meanwhile */
        if (!card.isConnected || thumbsIo !== io) return;
        const u = blobUrl(b); urls.push(u);
        card.querySelector<HTMLElement>('.ph')!.style.backgroundImage = `url("${u}")`;
      }).catch(() => undefined);
    }
  }, { root: main.closest('main'), rootMargin: '300px' });
  main.querySelectorAll('.card').forEach(c => io.observe(c));
  main.querySelector('.page')!.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    try {
      if (a === 'back') return go('collect', from);
      if (a === 'empty') {
        const ev = list.filter(r => r.evidence || r.item.protected).length;
        const ok = await dialog('Empty the Recycle bin?', `<p style="margin:0">${list.length} picture${list.length === 1 ? '' : 's'} will be deleted for good${ev ? `, ${ev} of them Evidence originals` : ''}.</p>`, [['', 'Cancel'], ['ok', 'Empty', 'primary']]);
        if (ok?.value === 'ok') { await api.purge([], true); go('recycle', from); }
        return;
      }
      const all = t.closest<HTMLElement>('[data-all]')?.dataset.all;
      if (all !== undefined && !busy) {
        busy = true;
        let n = 0;
        /* oldest number first, so they come back in their order */
        try { for (const r of list.filter(x => x.collection === all).sort((x, y) => x.item.num - y.item.num)) { await api.restore(r.id); n++; } } finally { busy = false; }
        toast(`${n} pictures restored to ${all}`);
        if (location.hash.slice(1).split('/')[0] === 'recycle') void go('recycle', from);
        return;
      }
      const id = t.closest<HTMLElement>('.card')?.dataset.id;
      const c = t.closest<HTMLElement>('[data-c]')?.dataset.c;
      if (!id || !c || busy) return;
      busy = true;
      try {
        if (c === 'restore') { await api.restore(id); toast(`Restored to ${list.find(x => x.id === id)?.collection ?? 'its collection'}`); }
        if (c === 'purge') {
          const r = list.find(x => x.id === id);
          const ok = await dialog('Delete for good?', `<p style="margin:0">${esc(r?.item.label ?? 'This picture')}${r?.evidence || r?.item.protected ? ', an Evidence original,' : ''} can't be brought back.</p>`, [['', 'Cancel'], ['ok', 'Delete', 'primary']]);
          if (ok?.value !== 'ok') return;
          await api.purge([id]);
        }
      } finally { busy = false; }
      if (location.hash.slice(1).split('/')[0] === 'recycle') void go('recycle', from);
    } catch (err) { toast(errText(err), true); }
  });
}
