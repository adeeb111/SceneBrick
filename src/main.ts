// One page, three kinds of window: the capture overlay, a pinned picture, and Studio.
// Each window loads only its own code: the capture overlay opens on Print Screen, so it must not wait for Studio.
import { toast, errText } from './api';
import { applyLook } from './ui/dom';

applyLook();

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'studio';
const run = view === 'scroll' ? import('./overlay/scroll').then(m => m.scrollWindow())
  : view === 'overlay' ? import('./overlay/overlay').then(m => m.overlay(Number(q.get('m') ?? 0)))
  : view === 'pin' ? import('./pin/pin').then(m => m.pin(Number(q.get('id') ?? 0)))
  : import('./studio/studio').then(m => m.studio());
run.catch(e => {
  toast(errText(e), true);
  /* a capture overlay that failed to start must not keep the hotkey busy */
  if (view === 'overlay') void import('./api').then(m => m.api.captureCancel());
});
