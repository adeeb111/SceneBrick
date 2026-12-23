// Home's extra tools: CLI output to a clean picture, opening a project file, and restoring unsaved work.
import { invoke } from '@tauri-apps/api/core';
import { api, toast, errText, type Item } from '../api';
import { dialog, esc, when } from '../ui/dom';
import { go } from './studio';

/** Pasted terminal text drawn as a neat, readable picture (dark or light), saved into the active collection. */
export async function cliToPicture(before = ''): Promise<void> {
  const r = await dialog('CLI to picture', `<textarea rows="14" style="width:100%;font:12px Consolas,monospace" placeholder="Paste the command output here">${esc(before)}</textarea>
    <label class="row"><input type="radio" name="look" value="dark" checked> Dark</label><label class="row"><input type="radio" name="look" value="light"> Light</label>`, [['', 'Cancel'], ['ok', 'Make picture', 'primary']]);
  if (r?.value !== 'ok') return;
  const typed = r.root.querySelector('textarea')!.value, text = typed.replace(/\t/g, '    ').replace(/\s+$/, '');
  if (!text) return;
  const dark = r.root.querySelector<HTMLInputElement>('[name="look"]:checked')!.value === 'dark';
  const fs = 15, lh = 21, pad = 28, bar = 34, widest = 4000;
  const probe = new OffscreenCanvas(10, 10).getContext('2d')!;
  probe.font = `${fs}px Consolas, "Cascadia Mono", monospace`;
  /* a line wider than the picture goes on in the next one, as in a terminal */
  const fits = Math.floor((widest - pad * 2) / probe.measureText('M').width);
  const all = text.split('\n').flatMap(l => {
    const prompt = /^[\w@.:-]*[#>$]\s/.test(l), out: { l: string; prompt: boolean }[] = [], c = [...l];
    do {
      let n = Math.min(fits, c.length);
      while (n > 1 && probe.measureText(c.slice(0, n).join('')).width > widest - pad * 2) n = Math.floor(n * 0.9);
      out.push({ l: c.splice(0, n).join(''), prompt });
    } while (c.length);
    return out;
  });
  /* a picture can be at most 16000 px tall: about 740 lines */
  const lines = all.slice(0, 740);
  if (all.length > lines.length) toast(`Only the first ${lines.length} of ${all.length} lines fit in one picture`, true);
  const w = Math.min(widest, Math.ceil(Math.max(...lines.map(({ l }) => probe.measureText(l).width))) + pad * 2);
  const h = bar + pad * 2 + lines.length * lh;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = dark ? '#16181f' : '#fbfbfd'; g.beginPath(); g.roundRect(0, 0, w, h, 12); g.fill();
  g.fillStyle = dark ? '#22252f' : '#eceef3'; g.beginPath(); g.roundRect(0, 0, w, bar, [12, 12, 0, 0]); g.fill();
  ['#ec6a5e', '#f4bf4f', '#61c554'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(18 + i * 18, bar / 2, 5.5, 0, Math.PI * 2); g.fill(); });
  g.font = probe.font; g.textBaseline = 'top';
  lines.forEach(({ l, prompt }, i) => {
    /* prompts stand out a little; everything else is plain */
    g.fillStyle = prompt ? (dark ? '#4fd1c5' : '#0b7a75') : (dark ? '#e7e9f0' : '#1d1f29');
    g.fillText(l, pad, bar + pad + i * lh);
  });
  try {
    const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    const info = await api.info();
    const it = await api.saveNamed(info.active, `CLI ${new Date().toTimeString().slice(0, 8).replace(/:/g, '-')}`, png);
    await api.copy(png);
    toast(`${it.label} saved and copied`);
  } catch (e) {
    toast(errText(e), true);
    /* not saved: what was pasted is still there */
    return cliToPicture(typed);
  }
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
    let meta: { name?: unknown; evidence?: unknown; items: unknown[] };
    try { meta = JSON.parse(strFromU8(files['collection.json'] ?? new Uint8Array())); } catch { meta = null as never; }
    if (!Array.isArray(meta?.items)) throw new Error('That is not a SceneBrick project.');
    const name = typeof meta.name === 'string' && meta.name.trim() ? wellFormed(meta.name).slice(0, 80) : 'Project';
    const target = await api.newCollection(`${name} (imported)`, !!meta.evidence);
    const plan = projectItems(meta.items, files);
    let changed = 0, skipped = 0;
    const now = new Map<string, Item>();
    for (const it of plan.items) {
      /* one picture that can't be saved is skipped; the rest of the project still comes in */
      try {
        /* each picture is checked against the SHA-256 the project recorded */
        if (it.sha256 && it.sha256 !== await sha256(it.bytes)) changed++;
        const saved = await saveImported(target, it, !!it.scene);
        now.set(it.file, saved);
        if (it.caption) await api.caption(target, saved.file, it.caption);
      } catch { skipped++; }
    }
    const to = (f: string) => now.get(f)?.file ?? '';
    /* editable files once every picture has its name here: a story points at the pictures that came with it */
    const { moveStory } = await import('../story/model');
    const from = typeof meta.name === 'string' ? meta.name : '';
    for (const it of plan.items) {
      const saved = now.get(it.file);
      if (it.scene && saved) await api.sceneWrite(target, saved.label, moveStory(strFromU8(it.scene), from, target, f => now.get(f)?.file)).catch(() => { skipped++; });
    }
    const tut = files['scenes/Tutorial.scene'] && moveTutorial(strFromU8(files['scenes/Tutorial.scene']), to);
    if (tut) await api.sceneWrite(target, 'Tutorial', tut).catch(() => { skipped++; });
    if (files['scenes/Incidents.scene']) {
      /* the pictures have new file names here; a picture that did not come in leaves its incident */
      const { readIncidents, writeIncidents } = await import('../core/incident');
      const list = readIncidents(strFromU8(files['scenes/Incidents.scene']));
      for (const i of list) {
        i.shots = i.shots.filter(s => to(s.file)).map(s => ({ ...s, file: to(s.file), num: now.get(s.file)!.num }));
        i.comparisons = i.comparisons.filter(c => to(c.a) && to(c.b)).map(c => ({ ...c, a: to(c.a), b: to(c.b) }));
      }
      if (list.length) await api.sceneWrite(target, 'Incidents', writeIncidents(list)).catch(() => { skipped++; });
    }
    const left = plan.missing + skipped;
    if (changed) toast(`${changed} picture${changed === 1 ? ' does' : 's do'} not match the recorded SHA-256${left ? ` (${left} skipped)` : ''}`, true);
    else toast(`Opened as ${target}${left ? ` (${left} skipped)` : ''}`, left > 0);
    go('collect', target);
  } catch (e) { toast(errText(e), true); }
}

export interface ProjectItem { file: string; label: string; bytes: Uint8Array; scene?: Uint8Array; caption: string; created: number; sha256: string; shot?: unknown; cursor?: [number, number] }

/** Tutorial's own settings from a project, with the pictures' names here: its title, the steps left out, the two switches.
 *  Empty when it is not one. */
export function moveTutorial(json: string, to: (file: string) => string): string {
  let j: Record<string, unknown>;
  try { j = JSON.parse(json); } catch { return ''; }
  if (j?.kind !== 'tutorial') return '';
  const files = (v: unknown) => (Array.isArray(v) ? v.map(f => to(String(f))).filter(Boolean) : []);
  return JSON.stringify({ kind: 'tutorial', v: 1, title: typeof j.title === 'string' ? wellFormed(j.title).slice(0, 200) : '', skip: files(j.skip), tried: files(j.tried), zoom: j.zoom !== false, hide: j.hide !== false });
}

/** The pictures a project's list asks for, checked: each picture in the file is used once (a list naming one picture
 *  100,000 times cannot fill the disk), there are never more items than pictures, and labels are unique and sendable. */
export function projectItems(list: unknown[], files: Record<string, Uint8Array>): { items: ProjectItem[]; missing: number } {
  const pictures = Object.keys(files).filter(k => k.startsWith('pictures/')).length;
  const items: ProjectItem[] = [], usedFiles = new Set<string>(), usedLabels = new Set<string>();
  let missing = 0;
  for (const raw of list) {
    if (items.length >= pictures) { missing++; continue; }
    const it = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
    const file = typeof it?.file === 'string' ? it.file : '';
    const bytes = file && !usedFiles.has(file) ? files[`pictures/${file}`] : undefined;
    if (!it || !bytes || typeof it.label !== 'string' || !it.label.trim()) { missing++; continue; }
    usedFiles.add(file);
    const base = wellFormed(it.label);
    let label = base, k = 1;
    while (usedLabels.has(label.toLowerCase())) label = `${base} (${++k})`;
    usedLabels.add(label.toLowerCase());
    const sha = typeof it.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(it.sha256) ? it.sha256.toLowerCase() : '';
    const created = typeof it.created === 'number' && Number.isFinite(it.created) && it.created > 0 ? Math.floor(it.created) : Date.now();
    items.push({ file, label, bytes, scene: files[`scenes/${it.label}.scene`], caption: typeof it.caption === 'string' ? wellFormed(it.caption) : '', created, sha256: sha, shot: it.shot && typeof it.shot === 'object' ? it.shot : undefined,
      cursor: Array.isArray(it.cursor) && it.cursor.length === 2 && it.cursor.every(Number.isInteger) ? it.cursor as [number, number] : undefined });
  }
  return { items, missing };
}

/** Text with any lone half of a UTF-16 pair replaced, so encodeURIComponent can't throw on it. */
export const wellFormed = (s: string) => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');

/** Saves one picture from a project. A drawing or story (it has a `.scene`) stays a drawing, and the SHA-256 the project
 *  recorded goes along, so a picture that does not match it says so in the Evidence history. */
function saveImported(collection: string, it: ProjectItem, made: boolean): Promise<Item> {
  return invoke<Item>('lib_save_named', it.bytes, { headers: { 'x-collection': encodeURIComponent(collection), 'x-label': encodeURIComponent(it.label), 'x-created': String(it.created), 'x-made': made ? '1' : '0', 'x-sha': it.sha256, 'x-cursor': it.cursor?.join() ?? '', 'x-shot': it.shot ? encodeURIComponent(wellFormed(JSON.stringify(it.shot)).slice(0, 2000)) : '' } });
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
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">${list.map(([k, t]) => `<div class="row"><span>${esc(names[k.split('-')[0]] ?? k)} · ${esc(when(t))}</span><span class="spacer"></span><button class="btn primary" data-v="${esc(k)}">Open</button></div>`).join('')}</div>`, [['discard', 'Throw away'], ['', 'Later']]);
  if (!r?.value) return;
  if (r.value === 'discard') { for (const [k] of list) await api.recoveryClear(k); return; }
  try { go(await api.recoveryTake(r.value) as never, 'recover'); } catch (e) { toast(errText(e), true); }
}
