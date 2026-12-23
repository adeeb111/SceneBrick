// The small window shown during a scrolling capture: how many frames so far, Done and Cancel. Enter is Done, Esc Cancel.
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText } from '../api';

export async function scrollWindow(): Promise<void> {
  document.body.className = 'scrollwin';
  document.body.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--panel);height:100vh;box-sizing:border-box;font-size:13px;white-space:nowrap">
    <span style="width:9px;height:9px;border-radius:50%;background:#e5484d;flex:none"></span><span class="say">Scroll now · <b class="n">0</b> taken</span>
    <span style="flex:1"></span><button class="btn" data-k="0">Cancel</button><button class="btn primary" data-k="1">Done</button></div>`;
  const say = document.querySelector<HTMLElement>('.say')!;
  await listen<number>('scroll-count', e => { say.innerHTML = `Scroll now · <b class="n">${Number(e.payload)}</b> taken`; });
  /* nothing in view overlaps what was taken: it is not joined, or the page would have a hole */
  await listen('scroll-lost', () => { say.textContent = 'Too far: scroll back a little'; });
  /* it stopped by itself (a page of 16,000 pixels, or 5 minutes): Done keeps what there is */
  await listen<string>('scroll-full', e => { say.textContent = e.payload; });
  let busy = false;
  const done = async (keep: boolean) => {
    if (busy) return;
    busy = true;
    try { await api.scrollDone(keep); } catch (err) { busy = false; toast(errText(err), true); }
  };
  document.body.addEventListener('click', e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-k]')?.dataset.k;
    if (k !== undefined) void done(k === '1');
  });
  addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); void done(false); }
    if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); void done(true); }
  });
}
