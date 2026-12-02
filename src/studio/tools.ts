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
  /* a picture can be at most 16000 px tall: about 740 lines */
  const all = text.split('\n'), lines = all.slice(0, 740);
  if (all.length > lines.length) toast(`Only the first ${lines.length} of ${all.length} lines fit in one picture`, true);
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
    g.fillStyle = /^[\w@.:-]*[#>$]\s/.test(l) ? (dark ? '#4fd1c5' : '#0b7a75') : (dark ? '#e7e9f0' : '#1d1f29');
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
  const f = path ?? (await api.pick('project'))[0];
  if (typeof f !== 'string') return;
  try {
    const { unzipSync, strFromU8 } = await import('fflate');
    /* a damaged or crafted file cannot unpack into gigabytes: each entry and the total are capped */
    let total = 0;
    const files = unzipSync(await api.readStartFile(f), { filter: e => { total += e.originalSize; return e.originalSize < 300 * 1024 * 1024 && total < 1024 * 1024 * 1024 && /^(collection\.json|pictures\/[^/]+|scenes\/[^/]+)$/.test(e.name); } });
    let meta: { name: string; evidence: boolean; items: { file: string; label: string; caption?: string; created?: number; sha256?: string }[] };
    try { meta = JSON.parse(strFromU8(files['collection.json'] ?? new Uint8Array())); } catch { meta = null as never; }
    if (!Array.isArray(meta?.items)) throw new Error('That is not a SceneBrick project.');
    const target = await api.newCollection(`${String(meta.name || 'Project').slice(0, 80)} (imported)`, !!meta.evidence);
    let changed = 0, missing = 0;
    const used = new Set<string>();
    for (const it of meta.items) {
      const bytes = files[`pictures/${it.file}`];
      if (!bytes || typeof it.label !== 'string') { missing++; continue; }
      /* each picture is checked against the SHA-256 the project recorded */
      if (it.sha256 && it.sha256 !== await sha256(bytes)) changed++;
      let label = it.label, k = 1;
      while (used.has(label.toLowerCase())) label = `${it.label} (${++k})`;
      used.add(label.toLowerCase());
      const saved = await api.saveNamed(target, label, bytes, Number(it.created) || 0);
      if (it.caption) await api.caption(target, saved.file, String(it.caption));
      const scene = files[`scenes/${it.label}.scene`];
      if (scene) await api.sceneWrite(target, saved.label, strFromU8(scene));
    }
    if (changed) toast(`${changed} picture${changed === 1 ? ' does' : 's do'} not match the recorded SHA-256`, true);
    else toast(`Opened as ${target}${missing ? ` (${missing} missing)` : ''}`);
    go('collect', target);
  } catch (e) { toast(errText(e), true); }
}

async function sha256(b: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');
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
