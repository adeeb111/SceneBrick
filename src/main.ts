// One page, three kinds of window: the capture overlay, a pinned picture, and Studio.
// Each window loads only its own code: the capture overlay opens on Print Screen, so it must not wait for Studio.
import { api, toast, errText } from './api';
import { applyLook } from './ui/dom';

applyLook();

/* the browser's own reload would throw away drawings, a recording or a selection */
if (import.meta.env.PROD) addEventListener('keydown', e => { if (e.key === 'F5' || (e.ctrlKey && e.code === 'KeyR')) e.preventDefault(); }, true);

/* a list that does something as soon as it changes: the arrows open it, Enter picks. Else the first arrow already exports */
addEventListener('keydown', e => {
  const s = e.target;
  if (!(s instanceof HTMLSelectElement) || s.dataset.menu === undefined || e.ctrlKey || e.altKey || !(e.key.length === 1 || /^(Arrow|Page|Home|End)/.test(e.key))) return;
  e.preventDefault(); e.stopPropagation();
  s.showPicker();
}, true);
/* a double-click on Delete must not take what moved into its place */
let deleted = -1000;
addEventListener('click', e => {
  if (!(e.target as HTMLElement).closest?.('[data-a="del"],[data-c="delete"],[data-act="del"]')) return;
  if (e.timeStamp - deleted < 500) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  deleted = e.timeStamp;
}, true);

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'studio';
const run = view === 'scroll' ? import('./overlay/scroll').then(m => m.scrollWindow())
  : view === 'overlay' ? import('./overlay/overlay').then(m => m.armed(Number(q.get('m') ?? 0)))
  : view === 'pin' ? import('./pin/pin').then(m => m.pin(Number(q.get('id') ?? 0)))
  : view === 'desk' ? import('./desk/desk').then(m => m.desk())
  : view === 'livedraw' ? import('./livedraw/livedraw').then(m => m.livedraw(Number(q.get('m') ?? 0)))
  : view === 'livebar' ? import('./livedraw/bar').then(m => m.livebar())
  : view === 'livefrom' ? import('./livedraw/guides').then(m => m.livefrom())
  : view === 'viewer' ? import('./viewer/viewer').then(m => m.viewer())
  : view === 'agent' ? import('./agent/agent').then(m => m.agent())
  : view === 'note' ? import('./note/note').then(m => m.note())
  : import('./studio/studio').then(m => m.studio());
run.catch(e => {
  toast(errText(e), true);
  /* a capture overlay that failed to start must not keep the hotkey busy */
  if (view === 'overlay') void api.captureCancel();
});
