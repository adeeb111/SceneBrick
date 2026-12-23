// A picture or a text pinned above every window. Drag to move, scroll to resize (a picture), Ctrl+scroll or the button to
// fade, double-click a picture or Esc to close. "Move together" pins keep their places to each other.
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';

export async function pin(id: number): Promise<void> {
  document.body.className = 'pin';
  const win = getCurrentWindow();
  const fail = (e: unknown) => toast(errText(e), true);
  let info = await api.pinInfo(id);
  const close = () => void api.pinClose(id);

  const text = info.kind === 'text';
  const body = document.createElement(text ? 'pre' : 'img');
  body.className = text ? 'pin-text' : 'pin-img';
  let copy: () => Promise<void>;
  if (text) {
    body.textContent = info.text;
    copy = () => navigator.clipboard.writeText(getSelection()?.toString() || info.text);
  } else {
    const png = await api.pinImage(id), img = body as HTMLImageElement;
    img.src = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' })); img.draggable = false; img.alt = 'Pinned picture';
    copy = () => api.copy(png);
    img.addEventListener('mousedown', e => { if (e.button === 0 && e.detail === 1) void win.startDragging(); });
    img.addEventListener('dblclick', close);
  }
  const bar = document.createElement('div');
  const b = (a: string, icon: string, tip: string, on?: boolean) => `<button data-a="${a}" title="${tip}" aria-label="${tip}"${on === undefined ? '' : ` aria-pressed="${on}"`}>${icon}</button>`;
  const drawBar = () => {
    const f = (document.activeElement as HTMLElement | null)?.dataset.a;
    bar.className = info.through ? 'pin-bar through' : text ? 'pin-bar stay' : 'pin-bar';
    /* only this corner answers the mouse then (pins.rs), so it holds just the way back and the X */
    bar.innerHTML = info.through ? b('through', icons.through, 'Stop letting clicks through', true) + b('close', icons.close, 'Close')
      : b('fade', icons.fade, 'Fade') + b('through', icons.through, 'Let clicks through (all but this corner)', info.through)
      + b('group', icons.link, 'Move together with other pins that have this on', info.group) + b('copy', icons.copy, 'Copy') + b('close', icons.close, 'Close (Esc)');
    if (f) bar.querySelector<HTMLElement>(`[data-a="${f}"]`)?.focus();
  };
  drawBar();
  document.body.append(body, bar);
  bar.addEventListener('mousedown', e => { if (text && e.target === bar) void win.startDragging(); });

  let opacity = 1, width = 0, scrolled = 0;
  /* one notch of a wheel is 1; a touchpad sends many small parts of one */
  const turn = (e: WheelEvent) => Math.max(-3, Math.min(3, e.deltaY / (e.deltaMode ? 3 : 100)));
  const fade = (to: number) => { opacity = Math.max(0.2, Math.min(1, to)); body.style.opacity = String(opacity); };
  const copied = () => void copy().then(() => toast('Copied'), fail);
  addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.ctrlKey && e.key.toLowerCase() === 'c') { e.preventDefault(); copied(); }
  });
  bar.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest('button')?.dataset.a;
    if (a === 'close') close();
    if (a === 'copy') copied();
    if (a === 'fade') fade(opacity > 0.75 ? 0.7 : opacity > 0.45 ? 0.4 : 1);
    if (a === 'through' || a === 'group') await api.pinSet(id, { [a]: !info[a] }).catch(fail);
  });
  /* changed here or in Desk */
  await listen('pins-changed', async () => {
    const now = await api.pinInfo(id).catch(() => null);
    if (!now || (now.through === info.through && now.group === info.group)) return;
    info = now;
    drawBar();
  });

  addEventListener('wheel', e => {
    if (e.ctrlKey) { e.preventDefault(); fade(opacity - turn(e) * 0.1); return; }
    if (text) return;
    e.preventDefault();
    /* the size asked for is kept here for a moment: the window reports its new size only later, so quick scrolling
       builds on it,
       and the height always comes from the picture's own shape */
    width = Math.max(80, Math.min(4000, (Date.now() - scrolled < 600 ? width : innerWidth) * 1.1 ** -turn(e)));
    scrolled = Date.now();
    const img = body as HTMLImageElement;
    const aspect = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : innerHeight / innerWidth;
    void win.setSize(new LogicalSize(Math.round(width), Math.round(width * aspect)));
  }, { passive: false });
}
