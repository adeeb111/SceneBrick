// One page, three kinds of window: the capture overlay, a pinned picture, and Studio.
import { overlay } from './overlay/overlay';
import { pin } from './pin/pin';
import { studio } from './studio/studio';
import { toast, errText } from './api';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'studio';
const run = view === 'scroll' ? import('./overlay/scroll').then(m => m.scrollWindow())
  : view === 'overlay' ? overlay(Number(q.get('m') ?? 0))
  : view === 'pin' ? pin(Number(q.get('id') ?? 0))
  : studio();
run.catch(e => toast(errText(e), true));
