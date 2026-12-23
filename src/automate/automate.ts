// Automate: recipes that run the same steps over a whole collection. Black out private info, shrink, number, frame,
// then put the results in a new collection or straight into one document, PDF, slides or zip file.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { esc, dialog } from '../ui/dom';
import { settings, saveSettings, go, job } from '../studio/studio';
import { drawMarks, weight } from '../core/marks';
import { prettyFrame, toPptx, FRAME_BGS } from '../core/extras';
import { cover, lookToo, privateFinder, wordCleaner, type Finder } from '../core/blackout';
import { freeLabel } from '../core/batch';
import { fileBase } from '../core/names';
import { headingOf, toDocx, toPdf, type Shot } from '../core/export';
import { zipAsync } from '../core/zip';
import { LOOKS, sanitizeList, type Look } from '../core/look/engine';

export interface Recipe { id: string; name: string; redact: boolean; look?: string; width: number; badge: boolean; frame: '' | 'plain' | 'window'; output: 'collection' | 'docx' | 'pdf' | 'pptx' | 'zip' }
const DEFAULTS: Recipe[] = [
  { id: 'safe-guide', name: 'Share-safe guide', redact: true, width: 0, badge: true, frame: '', output: 'docx' },
  { id: 'social', name: 'Social post pictures', redact: true, width: 1600, badge: false, frame: 'window', output: 'zip' },
  { id: 'email', name: 'Small for email', redact: false, width: 1280, badge: false, frame: '', output: 'zip' },
  { id: 'deck', name: 'Slides from screenshots', redact: false, width: 0, badge: true, frame: 'plain', output: 'pptx' },
];
const OUT: [Recipe['output'], string][] = [['collection', 'A new collection'], ['docx', 'Document (.docx)'], ['pdf', 'PDF'], ['pptx', 'Slides (.pptx)'], ['zip', 'Zip of pictures']];
/* the starters show until the person changes the list; deleting every recipe leaves it empty */
/* built-in Looks and the ones saved in Edit */
const looks = (): Look[] => [...LOOKS(), ...(Array.isArray(settings.looks) ? settings.looks as Look[] : []).map(l => ({ id: String(l.id), name: String(l.name), list: sanitizeList(l.list) }))];
const lookName = (id: string) => looks().find(l => l.id === id)?.name ?? 'a deleted';
const recipes = (): Recipe[] => (settings.recipes ? settings.recipes as Recipe[] : DEFAULTS);

export async function automate(main: HTMLElement): Promise<void> {
  const info = await api.info();
  const list = recipes();
  const line = (r: Recipe) => [r.redact && 'black out private info', r.look && (r.look === 'auto' ? 'Auto edit' : `${lookName(r.look)} look`), r.width && `resize to ${r.width} px`, r.badge && 'number each', r.frame && (r.frame === 'window' ? 'window frame' : 'frame'), `→ ${OUT.find(o => o[0] === r.output)?.[1]}`].filter(Boolean).join(' · ');
  main.innerHTML = `<div class="page"><h1>Automate</h1><p class="sub">Turn a whole collection into a document, slides, a zip or a cleaned copy.</p>
    <div class="row" style="margin-bottom:14px">Collection <select class="coll" aria-label="Collection">${info.collections.map(c => `<option ${c.name === info.active ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <span class="spacer"></span><button class="btn" data-a="new">${icons.plus} New recipe</button></div>
    ${list.length ? '' : `<div class="empty">${icons.automate}<p>No recipes. Make one with New recipe.</p></div>`}<div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${list.map(r => `<div class="tile" style="cursor:default" data-id="${esc(r.id)}">
      ${icons.automate}<b>${esc(r.name)}</b><span>${esc(line(r))}</span>
      <div class="row"><button class="btn primary" data-a="run">Run</button><button class="btn" data-a="edit">Change</button><button class="btn ghost" data-a="del" title="Delete" aria-label="Delete">${icons.trash}</button></div></div>`).join('')}</div></div>`;
  main.querySelector('.page')!.addEventListener('click', async e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
    const r = list.find(x => x.id === id);
    const coll = main.querySelector<HTMLSelectElement>('.coll')!.value;
    try {
      if (a === 'run' && r) await runRecipe(r, coll);
      if (a === 'new' || (a === 'edit' && r)) {
        const nr = await editRecipe(r ?? { id: `r${Date.now().toString(36)}`, name: 'My recipe', redact: true, width: 0, badge: false, frame: '', output: 'docx' });
        if (nr) { await saveSettings({ recipes: r ? list.map(x => (x.id === r.id ? nr : x)) : [...list, nr] }); go('automate'); }
      }
      if (a === 'del' && r) {
        await saveSettings({ recipes: list.filter(x => x.id !== r.id) }); go('automate');
        toast(`${r.name} deleted`, false, { label: 'Undo', run: () => { void saveSettings({ recipes: [...recipes().slice(0, list.indexOf(r)), r, ...recipes().slice(list.indexOf(r))] }).then(() => { if (main.querySelector('.page .coll')) go('automate'); }, err => toast(errText(err), true)); } });
      }
    } catch (err) { toast(errText(err), true); }
  });
}

async function editRecipe(r: Recipe): Promise<Recipe | null> {
  const d = await dialog('Recipe', `<div class="fields"><label class="col">Name <input type="text" name="name" value="${esc(r.name)}"></label>
    <label class="row"><input type="checkbox" name="redact" ${r.redact ? 'checked' : ''}> Black out private info (IPs, emails, tokens …)</label>
    <label class="col">Look <select name="look"><option value="">None</option><option value="auto" ${r.look === 'auto' ? 'selected' : ''}>Auto (photo or screenshot)</option>${looks().map(l => `<option value="${esc(l.id)}" ${r.look === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
    <label class="col">Resize to <select name="width">${[0, 1920, 1600, 1280, 1024, 800].map(w => `<option value="${w}" ${w === r.width ? 'selected' : ''}>${w ? `${w} px wide` : 'keep size'}</option>`).join('')}</select></label>
    <label class="row"><input type="checkbox" name="badge" ${r.badge ? 'checked' : ''}> Number each picture</label>
    <label class="col">Frame <select name="frame"><option value="">None</option><option value="plain" ${r.frame === 'plain' ? 'selected' : ''}>Plain</option><option value="window" ${r.frame === 'window' ? 'selected' : ''}>Window</option></select></label>
    <label class="col">Results go to <select name="output">${OUT.map(([v, l]) => `<option value="${v}" ${v === r.output ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`, [['', 'Cancel'], ['ok', 'Save', 'primary']]);
  if (d?.value !== 'ok') return null;
  const v = (n: string) => d.root.querySelector<HTMLInputElement>(`[name="${n}"]`)!;
  return { id: r.id, name: v('name').value.trim() || 'Recipe', redact: v('redact').checked, look: (d.root.querySelector<HTMLSelectElement>('[name="look"]')!.value) || undefined, width: Number(v('width').value), badge: v('badge').checked, frame: v('frame').value as Recipe['frame'], output: v('output').value as Recipe['output'] };
}

/** One picture through the recipe's steps. The original is never changed. */
async function process(bytes: Uint8Array, r: Recipe, n: number, hid: Set<string>, finder?: Finder): Promise<Uint8Array> {
  let bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  let c = new OffscreenCanvas(bmp.width, bmp.height);
  let g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  if (finder) {
    (await cover(c, finder)).texts.forEach(t => hid.add(t));
  }
  if (r.look) {
    /* the same edits Edit makes, at full size; Auto looks at each picture on its own */
    const { autoAdj, render: renderLook } = await import('../core/look/engine');
    const list = r.look === 'auto' ? [autoAdj(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height)] : looks().find(l => l.id === r.look)?.list ?? [];
    const out = renderLook(c, c.width, c.height, list);
    c = new OffscreenCanvas(out.width, out.height); g = c.getContext('2d')!; g.drawImage(out, 0, 0);
  }
  if (r.width && c.width > r.width) {
    const k = r.width / c.width, d = new OffscreenCanvas(r.width, Math.round(c.height * k)), dg = d.getContext('2d')!;
    dg.imageSmoothingQuality = 'high'; dg.drawImage(c, 0, 0, d.width, d.height);
    c = d; g = dg;
  }
  if (r.badge) {
    /* in a strip above the picture, so it covers nothing */
    const lw = weight(c.width, c.height), top = Math.round(lw * 14), d = new OffscreenCanvas(c.width, c.height + top), dg = d.getContext('2d')!;
    dg.fillStyle = '#fff'; dg.fillRect(0, 0, d.width, top); dg.drawImage(c, 0, top); c.width = c.height = 0; c = d; g = dg;
    drawMarks(g, [{ t: 'num', color: '#e5484d', x: lw * 7, y: top / 2, x2: 0, y2: 0, n }], lw);
  }
  let out = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  if (r.frame) out = await prettyFrame(out, { bg: FRAME_BGS[0], pad: 6, radius: 12, shadow: true, window: r.frame === 'window' }) as Uint8Array<ArrayBuffer>;
  bmp.close(); bmp = null as never;
  return out;
}

let running = false, stop = false;
export async function runRecipe(r: Recipe, collection: string): Promise<void> {
  /* a second click while it runs would make every file twice */
  if (running) return toast('A recipe is already running.');
  running = true; stop = false;
  try { await job(() => run(r, collection)); } finally { running = false; }
}

async function run(r: Recipe, collection: string): Promise<void> {
  /* an Evidence original deleted outside the app stays listed as missing; it has no file to work on */
  const items: Item[] = (await api.items(collection)).items.filter(i => !i.missing);
  if (!items.length) return toast('That collection is empty.');
  const shots: Shot[] = [];
  /* a picture that cannot be read is skipped, and counted, instead of losing the whole run */
  let skipped = 0, firstErr: unknown = null, done = 0;
  const hid = new Set<string>(), finder = r.redact ? await privateFinder(settings) : undefined;
  /* a new collection is filled as it goes: a long run holds one picture at a time, and one that is stopped keeps its work */
  let target = '';
  const made: { file: string; label: string; caption: string; it: Item }[] = [], used = new Set<string>();
  for (const [i, it] of items.entries()) {
    if (stop) break;
    toast(`${r.name}: ${i + 1} of ${items.length}…`, false, { label: 'Stop', run: () => { stop = true; toast('Stopping…'); } });
    try {
      const bytes = await process(await api.read(collection, it.file), r, done + 1, hid, finder);
      if (r.output === 'collection') {
        const sofar = r.redact ? await wordCleaner(hid, settings) : (t: string) => t;
        target ||= await api.newCollection(`${sofar(collection)} (${r.name})`, false);
        const label = freeLabel(sofar(it.label), used), file = (await api.saveNamed(target, label, bytes, it.created)).file, caption = sofar(it.caption);
        /* one that could not be written is tried again at the end */
        const wrote = caption ? await api.caption(target, file, caption).then(() => caption, () => '') : '';
        made.push({ file, label, caption: wrote, it });
      } else shots.push({ ...it, bytes });
      done++;
    } catch (err) { skipped++; firstErr ??= err; }
  }
  /* stopped: a collection keeps what is done, a half-finished file is not written */
  if (stop && (!done || r.output !== 'collection')) return toast('Stopped');
  if (!done) throw firstErr ?? new Error('No picture could be read.');
  /* names and captions once every picture was read: what is private in the last one may stand beside the first */
  const clean = r.redact ? await wordCleaner(hid, settings) : (t: string) => t;
  let left = 0;
  for (const m of made) {
    /* one deleted or renamed by the person meanwhile does not stop the rest */
    try {
      if (clean(m.label) !== m.label) m.file = (await api.rename(target, m.file, freeLabel(clean(m.label), used))).file;
      const caption = clean(m.it.caption);
      if (caption !== m.caption) await api.caption(target, m.file, caption);
    } catch { left++; }
  }
  for (const s of shots) { s.caption = clean(s.caption); s.label = clean(s.label); }
  const seen = r.redact ? `. ${hid.size ? '' : 'Nothing private found. '}${lookToo(finder)}` : '';
  const skip = (skipped ? `. ${skipped} skipped` : '') + (left ? `. ${left} changed meanwhile: look at ${left === 1 ? 'its' : 'their'} name and caption` : ''), title = clean(collection);
  const base = fileBase(`${title} ${r.name}`, 'Recipe');
  if (r.output === 'collection') {
    toast(`${stop ? 'Stopped' : 'Done'}: ${done} in ${target}${skip}${seen}`, !!skip);
    /* the person may have moved to another page while it ran */
    if (location.hash.slice(1).split('/')[0] !== 'automate') return;
    return go('collect', target);
  }
  const o = { title, template: 'howto' as const, captions: true, rings: false, numbered: true };
  const [out, name] = r.output === 'docx' ? [await toDocx(shots, o), `${base}.docx`]
    : r.output === 'pdf' ? [await toPdf(shots, o, api.systemFont), `${base}.pdf`]
    : r.output === 'pptx' ? [await toPptx(shots, title, headingOf(o, shots.length)), `${base}.pptx`]
    : [await zipAsync(Object.fromEntries(shots.map(s => [`${freeLabel(s.label, used)}.png`, s.bytes]))), `${base}.zip`];
  const p = await api.saveFile(out, name);
  if (p) toast(`Saved ${p.split(/[\\/]/).pop()}${skip}${seen}`, !!skipped);
}
