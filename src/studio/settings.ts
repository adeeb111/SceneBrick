// Settings as a few plain questions. Every change saves at once.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { esc } from '../ui/dom';
import { settings, saveSettings, go } from './studio';
import { OCR_LANGS } from '../core/ocr-langs';

const KEYS = ['PrintScreen', 'Ctrl+Shift+X', 'Ctrl+Shift+S', 'Alt+PrintScreen', 'Ctrl+PrintScreen'];
/* the accent colours: one at a time, everything else stays grey */
const ACCENTS: [string, string, string][] = [['teal', 'Teal', '#0b7a75'], ['blue', 'Blue', '#1f63d6'], ['green', 'Green', '#2f7d32'], ['amber', 'Amber', '#a45a00'], ['rose', 'Rose', '#c0365a'], ['graphite', 'Graphite', '#3b4252']];
const JOBS: [string, string][] = [['network', 'Network'], ['it', 'IT and office'], ['developer', 'Developer'], ['teacher', 'Teacher'], ['creator', 'Designer or creator'], ['everyday', 'Everyday']];

export async function settingsPage(main: HTMLElement): Promise<void> {
  const [info, ps0] = await Promise.all([api.info(), api.printScreen().catch(() => null)]);
  /* Print Screen: one click to take it from Windows' own capture tool, one to give it back */
  /* while SceneBrick holds the key it can always be given back, whichever key captures now */
  const psHtml = (ps: typeof ps0, key: string) => !ps ? ''
    : ps.taken && !ps.windows ? `<span class="hk-note">${icons.check} ${key !== 'PrintScreen' ? 'SceneBrick still holds Print Screen.' : ps.waiting ? 'Print Screen opens SceneBrick after you sign out and in once. Ctrl+Shift+X works until then.' : 'Print Screen opens SceneBrick.'} <button class="btn" data-a="ps-back">Give it back to Windows</button></span>`
      : key === 'PrintScreen' && ps.windows ? `<span class="hk-note">${icons.capture} Windows' own capture tool has this key. <button class="btn" data-a="ps-take">Use Print Screen here</button></span>` : '';
  const sel = (name: string, opts: [string, string][], v: string) =>
    `<select name="${name}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  /* how fast the capture screen opens on this PC: from the overlay's own record of the last 200 captures */
  const speedTile = () => {
    const read = (k: string) => { try { return (JSON.parse(localStorage.getItem(k) ?? '[]') as number[]).filter(Number.isFinite).sort((a, b) => a - b); } catch { return []; } };
    const bar = (v: number) => `<span class="bar" style="width:120px" title="${v} ms"><i style="width:${Math.min(100, v / 4)}%${v > 200 ? ';background:var(--danger)' : ''}"></i></span>`;
    const rows = (label: string, ms: number[]) => {
      if (ms.length < 3) return '';
      const at = (p: number) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
      return `<span>${label}</span><div class="row">${bar(at(0.5))}<span>${at(0.5)} ms usually</span></div><div class="row">${bar(at(0.95))}<span>${at(0.95)} ms at the slowest</span></div>`;
    };
    const cap = rows('Key to capture screen', read('ov.speed')), view = rows('Double-click to picture', read('view.speed'));
    if (!cap && !view) return '';
    return q('Speed', `${cap}${view}<span>Under 200 ms feels instant.</span>`);
  };
  const noAsk = (() => { try { return localStorage.getItem('view.noask') === '1'; } catch { return false; } })();
  const q = (title: string, body: string) => `<div class="tile" style="cursor:default"><b>${esc(title)}</b>${body}</div>`;
  main.innerHTML = `<div class="page"><h1>Settings</h1><p class="sub">SceneBrick ${__APP_VERSION__}. Offline: nothing is sent anywhere.</p>
    <div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">
    ${q('Where do screenshots go?', `<span title="${esc(info.root)}">${esc(info.root)}</span><div class="row"><button class="btn" data-a="root">${icons.folder} Change</button><button class="btn" data-a="open">${icons.open} Open</button></div>`)}
    ${q('Which key takes a screenshot?', sel('hotkey', KEYS.map(k => [k, k.replace('PrintScreen', 'Print Screen')]), settings.hotkey) + `<span class="hk-ps">${psHtml(ps0, settings.hotkey)}</span>`)}
    ${q('Clean up old captures?', sel('autoclean_days', [['0', 'Never'], ['7', 'After 7 days'], ['30', 'After 30 days'], ['90', 'After 90 days']], String(settings.autoclean_days)) + '<span>Evidence collections are never cleaned up. Clean-up goes to the Recycle bin first.</span>')}
    ${q('New collections start as', sel('default_mode', [['creative', 'Creative'], ['evidence', 'Evidence']], settings.default_mode))}
    ${q('What do you do?', sel('job', JOBS, settings.job || 'everyday') + '<span>Draw shows these icons first.</span>')}
    ${q('Text in pictures is in', sel('ocr_lang', OCR_LANGS, settings.ocr_lang || 'eng') + '<span>For Copy text and Find private info.</span>')}
    ${q('Start with Windows?', sel('autostart', [['false', 'No'], ['true', 'Yes, in the tray']], String(settings.autostart)) + '<span>Your key works right after you sign in.</span>')}
    ${q('Open Studio faster?', sel('keep_warm', [['false', 'No, close it fully'], ['true', 'Yes, keep it ready']], String(settings.keep_warm)) + '<span>Keeping it ready uses more memory.</span>')}
    ${q('After a capture is saved', sel('note_after_save', [['true', 'Show a small note'], ['false', 'Nothing']], String(settings.note_after_save ?? true)) + '<span>Only when Studio is closed. Edit and Open are on it.</span>')}
    ${speedTile()}
    ${q('Pictures open in', sel('open_with', [['view', 'Quick view (fast)'], ['edit', 'Edit']], settings.open_with ?? 'view') + `<span>← → next picture, E edit, Delete to the Recycle Bin. To make SceneBrick your viewer, pick it in Windows:</span><div class="row"><button class="btn" data-a="defaults">${icons.open} Default apps</button>${noAsk ? `<button class="btn ghost" data-a="ask-again" title="Quick view deletes without asking">${icons.trash} Ask before deleting</button>` : ''}</div>`)}
    ${q('Look', sel('theme', [['system', 'Like Windows'], ['light', 'Light'], ['dark', 'Dark']], settings.theme)
      + `<div class="swatches" role="group" aria-label="Accent colour">${ACCENTS.map(([id, name, c]) => `<button data-accent="${id}" title="${name}" aria-label="${name}" aria-pressed="${(settings.accent || 'teal') === id}" style="background:${c}"></button>`).join('')}</div>`)}
    </div></div>`;
  /* each choice is named by its question, for screen readers */
  main.querySelectorAll<HTMLElement>('.tile').forEach(t => { const s = t.querySelector('select'), b = t.querySelector('b'); if (s && b && !s.hasAttribute('aria-label')) s.setAttribute('aria-label', b.textContent ?? ''); });
  main.querySelectorAll<HTMLSelectElement>('select').forEach(s => { let before = s.value; s.addEventListener('change', async () => {
    try {
      const v = s.name === 'autoclean_days' ? Number(s.value) : s.name === 'keep_warm' || s.name === 'autostart' || s.name === 'note_after_save' ? s.value === 'true' : s.value;
      if (s.name === 'autostart') await api.setAutostart(v as boolean);
      await saveSettings({ [s.name]: v } as never);
      toast('Saved');
      before = s.value;
      if (s.name === 'hotkey') main.querySelector('.hk-ps')!.innerHTML = psHtml(await api.printScreen().catch(() => null), s.value);
    } catch (e) { s.value = before; toast(errText(e), true); }
  }); });
  main.querySelector('.page')!.addEventListener('click', async e => {
    const acc = (e.target as HTMLElement).closest<HTMLElement>('[data-accent]')?.dataset.accent;
    if (acc) {
      try { await saveSettings({ accent: acc }); } catch (err) { return toast(errText(err), true); }
      main.querySelectorAll<HTMLElement>('[data-accent]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.accent === acc)));
      return;
    }
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'open') return void api.openFolder();
    if (a === 'ps-take' || a === 'ps-back') {
      try {
        const ps = await (a === 'ps-take' ? api.printScreenTake() : api.printScreenGiveBack());
        main.querySelector('.hk-ps')!.innerHTML = psHtml(ps, settings.hotkey);
        toast(a === 'ps-take' ? 'Sign out and in once, then Print Screen opens SceneBrick' : 'Print Screen is back with Windows');
      } catch (err) { toast(errText(err), true); }
      return;
    }
    if (a === 'ask-again') { try { localStorage.removeItem('view.noask'); } catch { /* storage off: nothing kept anyway */ } (e.target as HTMLElement).closest('button')?.remove(); return toast('Quick view asks again'); }
    if (a === 'defaults') return void api.openDefaultApps().catch(err => toast(errText(err), true));
    if (a === 'root') {
      const [dir] = await api.pick('folder');
      if (dir) { try { await api.setRoot(dir); toast('Saved'); go('settings'); } catch (err) { toast(errText(err), true); } }
    }
  });
}
