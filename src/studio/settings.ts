// Settings as a few plain questions. Every change saves at once.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { esc } from '../ui/dom';
import { settings, saveSettings, go } from './studio';
import { OCR_LANGS } from '../core/ocr-langs';

const KEYS = ['PrintScreen', 'Ctrl+Shift+X', 'Ctrl+Shift+S', 'Alt+PrintScreen', 'Ctrl+PrintScreen'];
const JOBS: [string, string][] = [['network', 'Network'], ['it', 'IT and office'], ['developer', 'Developer'], ['teacher', 'Teacher'], ['creator', 'Designer or creator'], ['everyday', 'Everyday']];

export async function settingsPage(main: HTMLElement): Promise<void> {
  const info = await api.info();
  const sel = (name: string, opts: [string, string][], v: string) =>
    `<select name="${name}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const q = (title: string, body: string) => `<div class="tile" style="cursor:default"><b>${esc(title)}</b>${body}</div>`;
  main.innerHTML = `<div class="page"><h1>Settings</h1><p class="sub">SceneBrick ${__APP_VERSION__}. Offline: nothing is sent anywhere.</p>
    <div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">
    ${q('Where do screenshots go?', `<span title="${esc(info.root)}">${esc(info.root)}</span><div class="row"><button class="btn" data-a="root">${icons.folder} Change</button><button class="btn" data-a="open">${icons.open} Open</button></div>`)}
    ${q('Which key takes a screenshot?', sel('hotkey', KEYS.map(k => [k, k]), settings.hotkey))}
    ${q('Clean up old captures?', sel('autoclean_days', [['0', 'Never'], ['7', 'After 7 days'], ['30', 'After 30 days'], ['90', 'After 90 days']], String(settings.autoclean_days)) + '<span>Evidence collections are never cleaned up. Clean-up goes to the Recycle bin first.</span>')}
    ${q('New collections start as', sel('default_mode', [['creative', 'Creative'], ['evidence', 'Evidence']], settings.default_mode))}
    ${q('What do you do?', sel('job', JOBS, settings.job || 'everyday') + '<span>Draw shows these icons first.</span>')}
    ${q('Text in pictures is in', sel('ocr_lang', OCR_LANGS, settings.ocr_lang || 'eng') + '<span>For Copy text and Find private info.</span>')}
    ${q('Look', sel('theme', [['system', 'Like Windows'], ['light', 'Light'], ['dark', 'Dark']], settings.theme))}
    </div></div>`;
  main.querySelectorAll<HTMLSelectElement>('select').forEach(s => s.addEventListener('change', async () => {
    try {
      const v = s.name === 'autoclean_days' ? Number(s.value) : s.value;
      await saveSettings({ [s.name]: v } as never);
      toast('Saved');
    } catch (e) { toast(errText(e), true); }
  }));
  main.querySelector('.page')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'open') return void api.openFolder();
    if (a === 'root') {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const dir = await open({ directory: true, title: 'Where should screenshots go?' });
      if (typeof dir === 'string') { await api.setRoot(dir); go('settings'); }
    }
  });
}
