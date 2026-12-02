// The small window shown during a scrolling capture: how many frames so far, Done and Cancel.
import { listen } from '@tauri-apps/api/event';
import { api, toast, errText } from '../api';

export async function scrollWindow(): Promise<void> {
  document.body.className = 'scrollwin';
  document.body.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--panel);height:100vh;box-sizing:border-box;font-size:13px">
    <span style="width:9px;height:9px;border-radius:50%;background:#e5484d"></span><span>Scroll the page now · <b class="n">0</b> taken</span>
    <span style="flex:1"></span><button class="btn" data-k="0">Cancel</button><button class="btn primary" data-k="1">Done</button></div>`;
  await listen<number>('scroll-count', e => { document.querySelector('.n')!.textContent = String(e.payload); });
  document.body.addEventListener('click', async e => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-k]')?.dataset.k;
    if (k === undefined) return;
    try { await api.scrollDone(k === '1'); } catch (err) { toast(errText(err), true); }
  });
}
