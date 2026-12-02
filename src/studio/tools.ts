// Home's extra tools: CLI output to a clean picture, opening a project file, and restoring unsaved work.
import { api, toast, errText } from '../api';
import { dialog, esc, when } from '../ui/dom';
import { go } from './studio';

/** Pasted terminal text drawn as a neat, readable picture (dark or light), saved into the active collection. */
export async function cliToPicture(): Promise<void> {
  const r = await dialog('CLI to picture', `<textarea rows="14" style="width:100%;font:12px Consolas,monospace" placeholder="Paste the command output here"></textarea>
    <label class="row"><input type="radio" name="look" value="dark" checked> Dark</label><label class="row"><input type="radio" name="look" value="light"> Light</label>`, [['', 'Cancel'], ['ok', 'Make picture', 'primary']]);
  if (r?.value !== 'ok') return;
  const text = r.root.querySelector('textarea')!.value.replace(/\t/g, '    ').replace(/\s+$/, '');
  if (!text) return;
  const dark = r.root.querySelector<HTMLInputElement>('[name="look"]:checked')!.value === 'dark';
  const lines = text.split('\n').slice(0, 2000);
  const fs = 15, lh = 21, pad = 28, bar = 34;
  const probe = new OffscreenCanvas(10, 10).getContext('2d')!;
  probe.font = `${fs}px Consolas, "Cascadia Mono", monospace`;
  const w = Math.min(4000, Math.ceil(Math.max(...lines.map(l => probe.measureText(l).width))) + pad * 2);
  const h = bar + pad * 2 + lines.length * lh;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = dark ? '#16181f' : '#fbfbfd'; g.beginPath(); g.roundRect(0, 0, w, h, 12); g.fill();
  g.fillStyle = dark ? '#22252f' : '#eceef3'; g.beginPath(); g.roundRect(0, 0, w, bar, [12, 12, 0, 0]); g.fill();
  ['#ec6a5e', '#f4bf4f', '#61c554'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(18 + i * 18, bar / 2, 5.5, 0, Math.PI * 2); g.fill(); });
  g.font = probe.font; g.textBaseline = 'top';
  lines.forEach((l, i) => {
    /* prompts stand out a little; everything else is plain */
    g.fillStyle = /^[\w@.:-]*[#>$]\s/.test(l) ? (dark ? '#868cec' : '#4f55c8') : (dark ? '#e7e9f0' : '#1d1f29');
    g.fillText(l, pad, bar + pad + i * lh);
  });
  try {
    const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    const info = await api.info();
    const it = await api.saveNamed(info.active, `CLI ${new Date().toTimeString().slice(0, 8).replace(/:/g, '-')}`, png);
    await api.copy(png);
    toast(`${it.label} saved and copied`);
  } catch (e) { toast(errText(e), true); }
}

/** A .scenebrick project file from another PC becomes a new collection here. */
export async function openProject(path?: string): Promise<void> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const f = path ?? await open({ title: 'Open a SceneBrick project', filters: [{ name: 'SceneBrick project', extensions: ['scenebrick'] }] });
  if (typeof f !== 'string') return;
  try {
    const { unzipSync, strFromU8 } = await import('fflate');
    /* a damaged or crafted file cannot unpack into gigabytes: each entry and the total are capped */
    let total = 0;
    const files = unzipSync(await api.readStartFile(f), { filter: e => { total += e.originalSize; return e.originalSize < 300 * 1024 * 1024 && total < 1024 * 1024 * 1024 && /^(collection\.json|pictures\/[^/]+|scenes\/[^/]+)$/.test(e.name); } });
    const meta = JSON.parse(strFromU8(files['collection.json'] ?? new Uint8Array())) as { name: string; evidence: boolean; items: { file: string; label: string; caption: string }[] };
    if (!meta?.items) throw new Error('That is not a SceneBrick project.');
    const target = await api.newCollection(`${meta.name} (imported)`, !!meta.evidence);
    for (const it of meta.items) {
      const bytes = files[`pictures/${it.file}`];
      if (!bytes) continue;
      const saved = await api.saveNamed(target, it.label, bytes);
      if (it.caption) await api.caption(target, saved.file, it.caption);
      const scene = files[`scenes/${it.label}.scene`];
      if (scene) await api.sceneWrite(target, saved.label, strFromU8(scene));
    }
    toast(`Opened as ${target}`);
    go('collect', target);
  } catch (e) { toast(errText(e), true); }
}

/** After a crash: offers the work that was being edited, drawn or told. */
export async function offerRecovery(): Promise<void> {
  const list = await api.recoveryList().catch(() => []);
  if (!list.length) return;
  const names: Record<string, string> = { edit: 'A picture you were editing', draw: 'A drawing', story: 'A story' };
  const r = await dialog('Unsaved work was found', `<p style="margin:0">SceneBrick closed before these were saved.</p>
    <div style="display:flex;flex-direction:column;gap:6px">${list.map(([k, t]) => `<button class="btn" data-v="${esc(k)}">${esc(names[k] ?? k)} · ${esc(when(t))}</button>`).join('')}</div>`, [['discard', 'Throw away'], ['', 'Later']]);
  if (!r?.value) return;
  if (r.value === 'discard') { for (const [k] of list) await api.recoveryClear(k); return; }
  go(r.value as never, 'recover');
}
