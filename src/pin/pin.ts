// A picture pinned above every window. Drag to move, scroll to resize, Ctrl+scroll to fade, double-click or Esc to close.
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';

export async function pin(id: number): Promise<void> {
  document.body.className = 'pin';
  const bytes = await api.pinImage(id);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' }));
  const img = document.createElement('img');
  img.className = 'pin-img'; img.src = url; img.draggable = false;
  const bar = document.createElement('div');
  bar.className = 'pin-bar';
  bar.innerHTML = `<button data-a="copy" title="Copy" aria-label="Copy">${icons.copy}</button><button data-a="close" title="Close (Esc)" aria-label="Close (Esc)">${icons.close}</button>`;
  document.body.append(img, bar);
  const win = getCurrentWindow();
  const close = () => void api.pinClose(id);
  img.addEventListener('mousedown', e => { if (e.button === 0 && e.detail === 1) void win.startDragging(); });
  img.addEventListener('dblclick', close);
  const copy = () => void api.copy(bytes).then(() => toast('Copied'), err => toast(errText(err), true));
  addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.ctrlKey && e.key.toLowerCase() === 'c') { e.preventDefault(); copy(); }
  });
  bar.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest('button')?.dataset.a;
    if (a === 'close') close();
    if (a === 'copy') copy();
  });
  let opacity = 1, width = 0;
  addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey) {
      opacity = Math.max(0.2, Math.min(1, opacity - Math.sign(e.deltaY) * 0.1));
      img.style.opacity = String(opacity);
      return;
    }
    /* the size asked for is kept here: the window reports its new size only later, so quick scrolling builds on it,
       and the height always comes from the picture's own shape */
    width = Math.max(80, Math.min(4000, (width || innerWidth) * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    const aspect = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : innerHeight / innerWidth;
    void win.setSize(new LogicalSize(Math.round(width), Math.round(width * aspect)));
  }, { passive: false });
}
