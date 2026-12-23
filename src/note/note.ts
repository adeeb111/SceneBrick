// The saved note: a small window in the corner after a capture is saved while Studio is closed. A thumbnail, one line,
// Edit and Open. It closes itself after 5 seconds (not while the mouse is on it) and is then destroyed.
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { api } from '../api';
import { icons } from '../ui/icons';
import { esc } from '../ui/dom';

type Note = { text: string; collection: string; file: string; secs?: number };

export async function note(): Promise<void> {
  document.body.className = 'note-win';
  /* an AI app watches the screen: up until it is over (Rust closes it), or Stop closes it, which ends the watching */
  const watch = new URLSearchParams(location.search).get('watch');
  if (watch) {
    document.body.innerHTML = `<div class="nt"><span class="nt-ic">${icons.spark}</span><p>${esc(watch)}</p><button class="nt-stop">Stop</button></div>`;
    document.querySelector('.nt-stop')!.addEventListener('click', () => void getCurrentWindow().close());
    return;
  }
  let cur: Note | null = null, thumb = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => void api.noteAct('close', cur?.collection ?? '', cur?.file ?? '');
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (!document.body.matches(':hover')) close(); else later(); }, 5000); };

  /* "In 3 seconds": the seconds left; the app closes the note as the capture starts */
  let counting: ReturnType<typeof setInterval> | undefined;
  function count(secs: number): void {
    document.body.innerHTML = `<div class="nt"><span class="nt-ic">${icons.timer}</span><p>Capture in <b>${secs}</b></p></div>`;
    /* at 0 it stops: never "Capture in -2" while the app is slow to close it */
    counting = setInterval(() => {
      document.querySelector('.nt b')!.textContent = String(--secs);
      if (secs < 1) { clearInterval(counting); close(); }
    }, 1000);
  }

  async function show(n: Note): Promise<void> {
    cur = n;
    clearInterval(counting); clearTimeout(timer);
    if (n.secs) return count(n.secs);
    if (thumb) { URL.revokeObjectURL(thumb); thumb = ''; }
    if (n.file) {
      try { thumb = URL.createObjectURL(new Blob([await api.read(n.collection, n.file, true) as BlobPart])); } catch { /* the line alone is enough */ }
    }
    document.body.innerHTML = `<div class="nt">${thumb ? `<img src="${thumb}" alt="">` : `<span class="nt-ic">${icons.check}</span>`}
      <p>${esc(n.text)}</p>
      <div class="nt-acts">${n.file ? `<button data-a="edit" title="Edit">${icons.edit}</button>` : ''}<button data-a="show" title="Open ${esc(n.collection)}">${icons.collect}</button><button data-a="close" title="Close">${icons.close}</button></div></div>`;
    later();
  }
  document.body.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]')?.dataset.a as 'edit' | 'show' | 'close' | undefined;
    if (a && cur) void api.noteAct(a, cur.collection, cur.file);
  });
  await listen<Note>('note', e => void show(e.payload));
  const first = await api.noteTake();
  if (first) await show(first); else close();
}
