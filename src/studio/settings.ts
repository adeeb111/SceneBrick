// Settings as a few plain questions. Every change saves at once.
import { api, toast, errText } from '../api';
import { icons } from '../ui/icons';
import { size, esc, dialog, when } from '../ui/dom';
import { splitCommand, joinCommand } from '../core/mcp';
import type { McpServer } from '../api';
import { os } from '../core/os';
import { settings, saveSettings, go, captureKey, askKeys, PS_HAND } from './studio';
import { OCR_LANGS } from '../core/ocr-langs';

const KEYS = ['PrintScreen', 'Ctrl+Shift+X', 'Ctrl+Shift+S', 'Alt+PrintScreen', 'Ctrl+PrintScreen'];
/* the accent colours: one at a time, everything else stays grey */
const ACCENTS: [string, string, string][] = [['teal', 'Teal', '#0b7a75'], ['blue', 'Blue', '#1f63d6'], ['green', 'Green', '#2f7d32'], ['amber', 'Amber', '#a45a00'], ['rose', 'Rose', '#c0365a'], ['graphite', 'Graphite', '#3b4252']];
const JOBS: [string, string][] = [['network', 'Network'], ['it', 'IT and office'], ['developer', 'Developer'], ['teacher', 'Teacher'], ['creator', 'Designer or creator'], ['everyday', 'Everyday']];

export async function settingsPage(main: HTMLElement): Promise<void> {
  const [info, ps0, mcpCmd, ai0] = await Promise.all([api.info(), api.printScreen().catch(() => null), api.mcpCommand().catch(() => ''), api.aiMode().catch(() => 'off' as const)]);
  let aiNow = ai0;
  let servers: McpServer[] = [...(settings.mcp_servers ?? [])];
  /* the tool programs Draw's AI tools start: each one a name and its command line */
  /* what AI apps may see: nothing until a collection is ticked here */
  const TOOL: Record<string, string> = { list_collections: 'Listed collections', list_pictures: 'Listed pictures', find: 'Searched', compare_pictures: 'Compared', get_picture: 'Looked at', read_incident: 'Read an incident', draft_incident: 'Drafted an incident', add_picture: 'Added a picture', set_caption: 'Captioned', open_diagram: 'Opened a diagram', changes_since: 'Looked for changes', capture_screen: 'Took a picture of the screen', show_on_screen: 'Drew on the screen', wait_for_text: 'Watched for a text', clear_screen: 'Cleared its drawing', read_table: 'Read a table', mark_picture: 'Marked a copy', make_story: 'Made a story' };
  const aiHtml = async () => {
    if (aiNow === 'off') return '';
    const log = await api.aiLog().catch(() => []), all = info.collections, can = all.filter(c => !c.evidence), on = can.filter(c => c.ai).length;
    return `<div class="ai"><div class="row"><span>${on} of ${all.length} shared</span><span class="bar" style="width:80px"><i style="width:${all.length ? (on / all.length) * 100 : 0}%"></i></span></div>
      <div class="ai-list">${can.map(c => `<label class="row"><input type="checkbox" data-ai="${esc(c.name)}" ${c.ai ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}${all.filter(c => c.evidence).map(c => `<span class="row sub">${icons.lock} ${esc(c.name)}: Evidence, never shared</span>`).join('')}</div>
      <label class="row"><input type="checkbox" data-hide ${settings.mcp_hide === false ? '' : 'checked'}> Hide private details first</label>
      <span>Hiding can miss things. What an AI app reads may leave this PC.</span>
      ${log.length ? `<details><summary>What AI apps did</summary><ul>${log.map(l => `<li>${esc(when(l.at))} · ${esc(TOOL[l.tool] ?? l.tool)}${l.files.length ? ` ${esc(l.files.join(', '))}` : ''}${l.collection ? `, ${esc(l.collection)}` : ''}${l.outcome === 'completed' ? '' : ' (not done)'}</li>`).join('')}</ul></details>` : ''}</div>`;
  };
  const aiFirst = await aiHtml();
  const serversHtml = () => servers.map((v, i) => `<div class="row"><span title="${esc(joinCommand([v.command, ...v.args]))}"><b>${esc(v.name)}</b> ${esc(joinCommand([v.command, ...v.args]))}</span><span class="spacer"></span><button class="btn ghost" data-a="mcp-del" data-i="${i}" title="Remove ${esc(v.name)}" aria-label="Remove ${esc(v.name)}">${icons.trash}</button></div>`).join('');
  /* Print Screen: one click to take it from Windows' own capture tool, one to give it back */
  /* while SceneBrick holds the key it can always be given back, whichever key captures now */
  const psHtml = (ps: typeof ps0, key: string) => instead(key) + (!ps ? ''
    : ps.taken && !ps.windows ? `<span class="hk-note">${icons.check} ${key !== 'PrintScreen' ? 'SceneBrick still holds Print Screen.' : ps.waiting ? 'Print Screen opens SceneBrick after you sign out and in once. Ctrl+Shift+X works until then.' : 'Print Screen opens SceneBrick.'} <button class="btn" data-a="ps-back">${os('Give it back to Windows', 'Give it back')}</button></span>`
      : key === 'PrintScreen' && ps.windows ? `<span class="hk-note">${icons.capture} ${os("Windows' own capture tool has this key.", "Your desktop's own screenshot tool has this key.")} ${ps.by_hand ? PS_HAND + ' ' : ''}<button class="btn" data-a="ps-take">${ps.by_hand ? os("Open Windows' settings", 'Open the key settings') : 'Use Print Screen here'}</button></span>` : '');
  /* the chosen key is another app's: what works now */
  const instead = (key: string) => captureKey() === key.replace('PrintScreen', 'Print Screen') ? '' : `<span class="hk-note">${icons.lock} Taken by another app. ${esc(captureKey())} works now.</span>`;
  const sel = (name: string, opts: [string, string][], v: string) =>
    `<select name="${name}">${opts.map(([o, l]) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  /* how fast the capture screen opens on this PC: from the overlay's own record of the last 200 captures */
  const speedTile = () => {
    const read = (k: string) => { try { return (JSON.parse(localStorage.getItem(k) ?? '[]') as number[]).filter(Number.isFinite).sort((a, b) => a - b); } catch { return []; } };
    const bar = (v: number) => `<span class="bar" style="width:120px" title="${v} ms"><i style="width:${Math.min(100, v / 10)}%"></i></span>`;
    const rows = (label: string, ms: number[]) => {
      if (ms.length < 3) return '';
      const at = (p: number) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
      return `<span>${label}</span><div class="row">${bar(at(0.5))}<span>${at(0.5)} ms usually</span></div><div class="row">${bar(at(0.95))}<span>${at(0.95)} ms at the slowest</span></div>`;
    };
    const grab = rows('Key to picture taken', read('ov.grab'));
    const cap = rows('Key to capture screen', read('ov.speed')), view = rows('Double-click to picture', read('view.speed'));
    if (!grab && !cap && !view) return '';
    return q('Speed', `${grab}${cap}${view}<span>The capture screen stays loaded between captures.</span>`);
  };
  const noAsk = (() => { try { return localStorage.getItem('view.noask') === '1'; } catch { return false; } })();
  const q = (title: string, body: string) => `<div class="tile" style="cursor:default"><b>${esc(title)}</b>${body}</div>`;
  main.innerHTML = `<div class="page"><h1>Settings</h1><p class="sub">SceneBrick ${__APP_VERSION__}. Offline: nothing is sent anywhere.</p>
    <div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">
    ${q('Where do screenshots go?', `<span style="overflow-wrap:anywhere" title="${esc(info.root)}">${esc(info.root)}</span><span>${size(info.bytes)} used</span><div class="row"><button class="btn" data-a="root">${icons.folder} Change</button><button class="btn" data-a="open">${icons.open} Open</button></div>`)}
    ${q('Which key takes a screenshot?', sel('hotkey', KEYS.map(k => [k, k.replace('PrintScreen', 'Print Screen')]), settings.hotkey) + `<span class="hk-ps">${psHtml(ps0, settings.hotkey)}</span>`)}
    ${q('Which key opens Desk?', sel('desk_hotkey', [['Shift+PrintScreen', 'Shift+Print Screen'], ['Ctrl+PrintScreen', 'Ctrl+Print Screen'], ['Ctrl+Shift+Space', 'Ctrl+Shift+Space'], ['', 'None']], settings.desk_hotkey ?? 'Shift+PrintScreen') + `<span>Your newest pictures and pins in a small window.</span><div class="row"><button class="btn" data-a="desk">${icons.desk} Open Desk</button></div>`)}
    ${q('Which key starts Live Draw?', sel('draw_hotkey', [['Ctrl+Shift+D', 'Ctrl+Shift+D'], ['Ctrl+Alt+D', 'Ctrl+Alt+D'], ['Ctrl+Shift+F9', 'Ctrl+Shift+F9'], ['', 'None']], settings.draw_hotkey ?? 'Ctrl+Shift+D') + `<span>Draw over your programs. Press it again for the mouse, and Esc works too.</span><div class="row"><button class="btn" data-a="live">${icons.pen} Start Live Draw</button></div>`)}
    ${q('Clean up old captures?', sel('autoclean_days', [['0', 'Never'], ['7', 'After 7 days'], ['30', 'After 30 days'], ['90', 'After 90 days']], String(settings.autoclean_days)) + '<span>Only captures you did nothing with: one you named, captioned, edited or used in an incident, tutorial or story stays. Evidence is never cleaned up. The Recycle bin keeps them 30 days.</span>')}
    ${q('New collections start as', sel('default_mode', [['creative', 'Ordinary'], ['evidence', 'Evidence']], settings.default_mode))}
    ${q('What do you do?', sel('job', JOBS, settings.job || 'everyday') + '<span>Draw shows these icons first.</span>')}
    ${q('Treat these words as private', `<textarea rows="3" data-words aria-label="Treat these words as private" placeholder="Customer, site… one a line">${esc(settings.mcp_words ?? '')}</textarea><span>Blacked out with the other private info: in exports, guides, Batch, incidents and for AI apps. In a capture, when you press Find private info.</span>`)}
    ${q('Text in pictures is in', sel('ocr_lang', OCR_LANGS, settings.ocr_lang || 'eng') + '<span>For Copy text and Find private info.</span>')}
    ${q(os('Start with Windows?', 'Start with the computer?'), sel('autostart', [['false', 'No'], ['true', 'Yes, in the tray']], String(settings.autostart)) + `<span>${settings.autostart ? 'Your key works right after you sign in.' : 'Your key works once you have opened SceneBrick.'}</span>`)}
    ${q('Open Studio faster?', sel('keep_warm', [['false', 'No, close it fully'], ['true', 'Yes, keep it ready']], String(settings.keep_warm)) + '<span>Keeping it ready uses more memory.</span>')}
    ${q('After a capture is saved', sel('note_after_save', [['true', 'Show a small note'], ['false', 'Nothing']], String(settings.note_after_save ?? true)) + '<span>Only when Studio is closed. Edit and Open are on it.</span>')}
    ${speedTile()}
    ${q('Pictures open in', sel('open_with', [['view', 'Quick view (fast)'], ['edit', 'Edit']], settings.open_with ?? 'view') + `<span>← → next picture, E edit, Delete to the ${os('Recycle Bin. To make SceneBrick your viewer, pick it in Windows:', 'Trash. To make SceneBrick your viewer:')}</span><div class="row"><button class="btn" data-a="defaults">${icons.open} Default apps</button>${noAsk ? `<button class="btn ghost" data-a="ask-again" title="Quick view deletes without asking">${icons.trash} Ask before deleting</button>` : ''}</div>`)}
    ${q('Let AI apps use SceneBrick?', sel('ai_mode', [['off', 'No'], ['look', 'Yes, look and draft'], ['add', 'Yes, and add pictures and use the screen']], aiNow) + `<span>It can't share or delete. Adding a picture, a story or a caption, taking a picture of your screen, watching it for a text and drawing on it ask you each time.</span><div class="ai-box">${aiFirst}</div><span>In the AI app, add this command (MCP):</span><div class="row"><code class="mcp-cmd">${mcpCmd.split(' ').map(w => (w.startsWith('-') ? `<span>${esc(w)}</span>` : esc(w))).join(' ')}</code><button class="btn ghost" data-a="mcp-copy" title="Copy" aria-label="Copy the command">${icons.copy}</button></div>`)}
    ${q('AI tools in Draw?', sel('mcp_client', [['false', 'No'], ['true', 'Yes']], String(settings.mcp_client ?? false)) + `<span>Tool programs (MCP) you add here can make pictures and diagrams. SceneBrick stays offline; a tool you add may not.</span><div class="mcp-list">${serversHtml()}</div><div class="row"><button class="btn" data-a="mcp-add">${icons.plus} Add a tool program</button></div>`)}
    ${q('Look', sel('theme', [['system', os('Like Windows', 'Like the desktop')], ['light', 'Light'], ['dark', 'Dark']], settings.theme)
      + `<div class="swatches" role="group" aria-label="Accent colour">${ACCENTS.map(([id, name, c]) => `<button data-accent="${id}" title="${name}" aria-label="${name}" aria-pressed="${(settings.accent || 'teal') === id}" style="background:${c}"></button>`).join('')}</div>`)}
    ${q('About SceneBrick', `<span>Free and open source (Apache-2.0). Nothing you capture leaves this PC unless you send it.</span><div class="row"><button class="btn" data-a="licences">${icons.steps} Licences</button></div>`)}
    </div></div>`;
  /* each choice is named by its question, for screen readers */
  main.querySelectorAll<HTMLElement>('.tile').forEach(t => { const s = t.querySelector('select'), b = t.querySelector('b'); if (s && b && !s.hasAttribute('aria-label')) s.setAttribute('aria-label', b.textContent ?? ''); });
  main.querySelectorAll<HTMLSelectElement>('select').forEach(s => { let before = s.value; s.addEventListener('change', async () => {
    try {
      const v = s.name === 'autoclean_days' ? Number(s.value) : ['keep_warm', 'autostart', 'note_after_save', 'mcp_client'].includes(s.name) ? s.value === 'true' : s.value;
      if (s.name === 'ai_mode') {
        aiNow = await api.setAiMode(s.value as typeof aiNow); before = s.value; toast('Saved');
        main.querySelector('.ai-box')!.innerHTML = await aiHtml();
        return;
      }
      /* one key, one thing */
      const twin = s.name.endsWith('hotkey') && s.value ? [...main.querySelectorAll<HTMLSelectElement>('select[name$="hotkey"]')].find(x => x !== s && x.value === s.value) : undefined;
      if (twin) throw new Error(`${s.selectedOptions[0].text} is already the key for ${({ hotkey: 'screenshots', desk_hotkey: 'Desk', draw_hotkey: 'Live Draw' } as Record<string, string>)[twin.name]}.`);
      if (s.name === 'autostart') await api.setAutostart(v as boolean);
      await saveSettings({ [s.name]: v } as never);
      /* a key that is taken has just said so: that message stays */
      if (!s.name.endsWith('hotkey') || !document.querySelector('.toast')) toast('Saved');
      before = s.value;
      if (s.name === 'hotkey') await askKeys();
      if (s.name === 'hotkey') main.querySelector('.hk-ps')!.innerHTML = psHtml(await api.printScreen().catch(() => null), s.value);
    } catch (e) { s.value = before; toast(errText(e), true); }
  }); });
  main.querySelector<HTMLTextAreaElement>('[data-words]')!.addEventListener('change', e => { saveSettings({ mcp_words: (e.target as HTMLTextAreaElement).value }).then(() => toast('Saved'), err => toast(errText(err), true)); });
  main.querySelector('.ai-box')!.addEventListener('change', async e => {
    const t = e.target as HTMLInputElement, name = t.dataset.ai;
    try {
      if (name !== undefined) {
        await api.setAi(name, t.checked);
        const c = info.collections.find(x => x.name === name); if (c) c.ai = t.checked;
        const on = info.collections.filter(x => x.ai && !x.evidence).length, row = main.querySelector('.ai .row')!;
        row.querySelector('span')!.textContent = `${on} of ${info.collections.length} shared`; row.querySelector('i')!.style.width = `${(on / info.collections.length) * 100}%`;
        return toast(t.checked ? `AI apps can see ${name}` : `${name} is not shared any more`);
      }
      if (t.dataset.hide !== undefined) await saveSettings({ mcp_hide: t.checked });
      toast('Saved');
    } catch (err) { if (t.type === 'checkbox') t.checked = !t.checked; toast(errText(err), true); }
  });
  main.querySelector('.page')!.addEventListener('click', async e => {
    const acc = (e.target as HTMLElement).closest<HTMLElement>('[data-accent]')?.dataset.accent;
    if (acc) {
      try { await saveSettings({ accent: acc }); } catch (err) { return toast(errText(err), true); }
      main.querySelectorAll<HTMLElement>('[data-accent]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.accent === acc)));
      return;
    }
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'open') return void api.openFolder().catch(err => toast(errText(err), true));
    if (a === 'desk') return void api.deskOpen();
    if (a === 'live') return void api.liveOpen();
    if (a === 'ps-take' || a === 'ps-back') {
      try {
        const ps = await (a === 'ps-take' ? api.printScreenTake() : api.printScreenGiveBack());
        await askKeys();
        main.querySelector('.hk-ps')!.innerHTML = psHtml(ps, settings.hotkey);
        if (!ps.by_hand) toast(a === 'ps-take' ? os('Sign out and in once, then Print Screen opens SceneBrick', 'Print Screen opens SceneBrick') : os('Print Screen is back with Windows', 'Print Screen is back with your desktop'));
      } catch (err) { toast(errText(err), true); }
      return;
    }
    if (a === 'ask-again') { try { localStorage.removeItem('view.noask'); } catch { /* storage off: nothing kept anyway */ } (e.target as HTMLElement).closest('button')?.remove(); return toast('Quick view asks again'); }
    if (a === 'mcp-copy') return void api.copyText(mcpCmd).then(() => toast('Copied'), () => toast('Could not copy', true));
    if (a === 'mcp-add' || a === 'mcp-del') {
      const next = [...servers];
      if (a === 'mcp-del') next.splice(Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i), 1);
      else {
        const r = await dialog('Add a tool program', `<label class="col">Name <input name="name" placeholder="Pictures"></label>
          <label class="col">Command line <input name="cmd" placeholder="C:\\Tools\\maker.exe --stdio"></label>
          <p class="sub">It starts when you use it in Draw and ends right after.</p>`, [['', 'Cancel'], ['ok', 'Add', 'primary']]);
        if (r?.value !== 'ok') return;
        const name = r.root.querySelector<HTMLInputElement>('[name=name]')!.value.trim();
        const [command, ...args] = splitCommand(r.root.querySelector<HTMLInputElement>('[name=cmd]')!.value.trim());
        next.push({ name, command: command ?? '', args });
      }
      try { await api.mcpSetServers(next); } catch (err) { return toast(errText(err), true); }
      servers = next; settings.mcp_servers = next;
      main.querySelector('.mcp-list')!.innerHTML = serversHtml();
      return toast('Saved');
    }
    if (a === 'licences') {
      /* the list of every part SceneBrick ships, with its licence (scripts/licences.mjs); it is inside the app */
      const text = await fetch('/licences.txt').then(r => r.ok ? r.text() : Promise.reject(new Error('The list could not be opened.'))).catch(err => { toast(errText(err), true); return ''; });
      if (text) await dialog('Licences', `<pre class="licences" tabindex="0">${esc(text)}</pre>`, [['ok', 'Close', 'primary']]);
      return;
    }
    if (a === 'defaults') return void api.openDefaultApps().catch(err => toast(errText(err), true));
    if (a === 'root') {
      const [dir] = await api.pick('folder');
      if (dir) { try { await api.setRoot(dir); toast('Saved'); go('settings'); } catch (err) { toast(errText(err), true); } }
    }
  });
}
