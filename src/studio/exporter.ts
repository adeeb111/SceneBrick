// The Export dialog: pick a format and a template, then save. Exported pictures are re-drawn, so no metadata leaves.
import { api, toast, errText, type Item } from '../api';
import { os } from '../core/os';
import { esc, dialog } from '../ui/dom';
import { icons } from '../ui/icons';
import { prettyFrame, toPptx, manifest, copyOf, whenOf, FRAME_BGS } from '../core/extras';
import { zipAsync } from '../core/zip';
import { zoned } from '../core/time';
import { coverThese, privateFinder, wordCleaner } from '../core/blackout';
import { boxesIn, clickIn, guideOf, staleOk } from '../core/guide';
import { lookOver, type Leaving } from './lookover';
import { cleanName, fileBase } from '../core/names';
import { ASKED, exportProgress, headingOf, TEMPLATES, toDocx, toPdf, toMarkdownZip, toPage, toStrip, toSheet, type Options, type Section, type Shot, type Template } from '../core/export';
import { settings, working } from './studio';

const FORMATS: [string, string][] = [
  ['docx', 'Document (.docx)'], ['pdf', 'PDF'], ['html', 'Web page'], ['md', 'Markdown (zip)'], ['vstrip', 'One long picture, top to bottom'],
  ['hstrip', 'One long picture, side by side'], ['sheet', 'Contact sheet'], ['pptx', 'Slides (.pptx)'], ['pretty', 'Presentation-ready pictures'],
  ['manifest', 'Evidence manifest (SHA-256)'],
];

let busy = false, asking = false;
/* on unless it was unticked last time */
const lookFirst = () => { try { return localStorage.getItem('export.look') !== '0'; } catch { return true; } };

export async function exportDialog(collection: string, items: Item[]): Promise<void> {
  if (busy) return toast('An export is still running');
  /* a double-click opens it once */
  if (asking) return;
  asking = true;
  try { await exportAsked(collection, items); } finally { asking = false; }
}

async function exportAsked(collection: string, items: Item[]): Promise<void> {
  const evidence = (await api.items(collection).catch(() => null))?.evidence || items.some(i => i.protected);
  const guide = await guideOf(collection), unused = items.filter(i => guide.skip.includes(i.file)).length;
  const asked = dialog(`Export ${items.length} picture${items.length === 1 ? '' : 's'}`, `
    <div class="fields">
    <label class="col">Format <select name="fmt">${FORMATS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
    <label class="col" data-for="docx pdf md html pptx">Template <select name="tpl">${TEMPLATES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
    <div class="col" style="gap:10px" data-asked data-for="docx pdf md html"></div>
    <label class="col" data-for="docx pdf md html pptx sheet vstrip hstrip pretty">Title <input type="text" name="title" value="${esc(guide.title)}"></label>
    <label class="row" data-for="docx pdf md html pptx"><input type="checkbox" name="num" checked> Number the steps</label>
    <label class="row" data-for="docx pdf md html pptx manifest"><input type="checkbox" name="cap" checked> Captions</label>
    <label class="row" data-for="docx pdf md html pptx sheet vstrip hstrip"><input type="checkbox" name="ring" ${items.some(i => clickIn(guide, i)) ? 'checked' : 'disabled'}> Ring where the mouse was</label>
    ${unused && unused < items.length ? `<label class="row" data-for="docx pdf md html pptx sheet vstrip hstrip pretty"><input type="checkbox" name="used" checked> Leave out ${unused} switched off in Tutorial</label>` : ''}
    <label class="row" data-for="docx pdf md html pptx sheet vstrip hstrip pretty manifest" title="Reads each picture first, so it is slower. The originals are not changed."><input type="checkbox" name="priv" checked> ${icons.redact} Black out private info: IPs, emails, card numbers, passwords, keys</label>
    <label class="row" data-for="docx pdf md html pptx sheet vstrip hstrip pretty"><input type="checkbox" name="look" ${evidence || lookFirst() ? 'checked' : ''}> Look over the pictures first</label>
    <label class="row" data-for="docx pdf md" title="A last page with each original's SHA-256, the check and the history"><input type="checkbox" name="report" ${evidence ? 'checked' : ''}> ${icons.lock} Evidence report</label>
    <div class="row" data-for="pretty">Background ${FRAME_BGS.map((c, i) => `<label class="row" style="gap:4px"><input type="radio" name="bg" value="${c}" aria-label="Background ${i + 1}" ${i ? '' : 'checked'}><span style="display:inline-block;width:16px;height:16px;border-radius:4px;border:1px solid var(--line);background:${c}"></span></label>`).join('')}</div>
    <div class="row" data-for="pretty"><label class="row"><input type="checkbox" name="win"> Window bar</label>
      <select name="device" aria-label="Device"><option value="">No device</option><option value="laptop">Laptop</option><option value="phone">Phone</option></select></div>
    <label class="col" data-for="pretty">Your name or site (optional) <input type="text" name="brand"></label>
    <label class="col" data-for="docx pdf">Pictures <select name="q"><option value="full">Full quality</option><option value="small">Smaller file</option></select></label>
    <label class="row" data-for="pdf"><input type="checkbox" name="preview"> Preview before saving</label>
    <label class="row" data-for="pdf"><input type="checkbox" name="pdfbrick"> Open in PDFBrick</label></div>`,
    [['', 'Cancel'], ['ok', 'Export', 'primary']]);
  /* only what the chosen format uses is shown; what is hidden is not used either */
  const box = [...document.querySelectorAll<HTMLElement>('.dlg')].at(-1);
  const fmtSel = box?.querySelector<HTMLSelectElement>('[name="fmt"]');
  const fit = () => {
    if (!fmtSel) return;
    box!.querySelectorAll<HTMLElement>('[data-for]').forEach(x => { x.hidden = !x.dataset.for!.split(' ').includes(fmtSel.value); });
    const rep = box!.querySelector<HTMLInputElement>('[name="report"]'), priv = box!.querySelector<HTMLInputElement>('[name="priv"]');
    if (rep) rep.disabled = !!rep.closest<HTMLElement>('[data-for]')!.hidden;
    if (priv) priv.disabled = !!priv.closest<HTMLElement>('[data-for]')!.hidden;
  };
  /* the template's own parts: typed here, or left out of the document */
  const tpl = box?.querySelector<HTMLSelectElement>('[name="tpl"]'), asks = box?.querySelector<HTMLElement>('[data-asked]');
  const parts = () => { if (asks && tpl) asks.innerHTML = (ASKED[tpl.value as Template] ?? []).map(([t, h]) => `<label class="col">${esc(t)} (optional) <input type="text" data-said="${esc(t)}" placeholder="${esc(h)}"></label>`).join(''); };
  tpl?.addEventListener('change', parts);
  fmtSel?.addEventListener('change', fit); fit();
  const r = await asked;
  if (r?.value !== 'ok') return;
  const q = <T extends HTMLElement>(n: string) => r.root.querySelector<T>(`[name="${n}"]`)!;
  const fmt = q<HTMLSelectElement>('fmt').value;
  const o: Options = {
    title: q<HTMLInputElement>('title').value.trim(), template: q<HTMLSelectElement>('tpl').value as Template,
    captions: q<HTMLInputElement>('cap').checked, rings: q<HTMLInputElement>('ring').checked, numbered: q<HTMLInputElement>('num').checked,
    said: Object.fromEntries([...r.root.querySelectorAll<HTMLInputElement>('[data-said]')].map(x => [x.dataset.said!, x.value])),
  };
  /* turned off for one Evidence export, it is on again for the next */
  if (!evidence) try { localStorage.setItem('export.look', q<HTMLInputElement>('look').checked ? '1' : '0'); } catch { /* asked again next time */ }
  busy = true;
  const over = working();
  toast('Exporting…');
  let last = 0;
  exportProgress((d, t) => { const now = Date.now(); if (t > 3 && now - last > 700) { last = now; toast(`Exporting ${d} of ${t}…`); } });
  try {
    const shots: Shot[] = [], files: string[] = [];
    const small = q<HTMLSelectElement>('q').value === 'small' && (fmt === 'pdf' || fmt === 'docx');
    /* captions off: they are not even handed on, so no format can write one */
    let size = 0;
    for (const it of items) {
      /* a list of hashes is of every picture chosen, whatever a guide leaves out */
      if (fmt !== 'manifest' && q<HTMLInputElement>('used')?.checked && guide.skip.includes(it.file)) continue;
      const bytes = await api.read(collection, it.file);
      size += bytes.length;
      /* all of them are held until the file is made */
      if (size > 1000 * 1024 * 1024) return toast('These pictures are too big for one export (about 1 GB). Select fewer and export in parts.', true);
      files.push(it.file);
      shots.push({ ...it, cursor: clickIn(guide, it), caption: o.captions ? it.caption : '', bytes });
    }
    /* private details are blacked out in what leaves, never in the originals */
    let hidden = 0, pics = 0, clean = (t: string) => t;
    const hide = q<HTMLInputElement>('priv').checked, look = q<HTMLInputElement>('look').checked && fmt !== 'manifest';
    if (hide && !await staleOk(guide, items.filter(i => files.includes(i.file)))) return;
    if (hide || look) {
      /* nothing leaves unchecked: if the pictures cannot be read, the export stops and says why */
      const out: Leaving[] = shots.map(s => ({ label: s.label, bytes: s.bytes, boxes: [], ring: o.rings ? s.cursor : null }));
      const canvas = async (bytes: Uint8Array) => { const b = await createImageBitmap(new Blob([bytes as BlobPart])), c = new OffscreenCanvas(b.width, b.height); c.getContext('2d')!.drawImage(b, 0, 0); b.close(); return c; };
      const texts = new Set<string>();
      /* the note stays up until the check is over: one slow picture outlasted it, and nothing on screen looked broken */
      let note = '';
      const still = setInterval(() => { if (note) toast(note); }, 2000);
      if (hide) try {
        const [finder, { twoByTwo }] = await Promise.all([privateFinder(settings), import('../core/ocr')]);
        await twoByTwo(out, async (p, i) => {
          toast(note = `Checking for private details ${i + 1} of ${out.length}…`);
          const seen = await finder(await canvas(p.bytes)), it = items.find(x => x.file === files[i])!;
          seen.forEach(b => b.text && texts.add(b.text));
          /* what the person set for this picture in Tutorial counts here too */
          p.boxes = boxesIn(guide, it)?.map(([x, y, w, h]) => ({ x, y, w, h })) ?? seen;
        });
        /* what is covered in the pictures, or private itself, does not stand beside them either */
        clean = await wordCleaner(texts, settings);
        for (const s of shots) { s.caption = clean(s.caption); if (fmt !== 'manifest') s.label = clean(s.label); }
        o.title = clean(o.title);
        for (const k of Object.keys(o.said ?? {})) o.said![k] = clean(o.said![k]);
      } catch { clearInterval(still); return toast("Couldn't read the pictures to black out private details. Untick it to export anyway.", true); }
      clearInterval(still);
      /* "Checking 5 of 5" is over */
      document.querySelectorAll('.toast').forEach(t => t.remove());
      if (look && !await lookOver(out, 'Export')) return;
      /* the manifest holds no pictures, only what is said about them */
      if (fmt !== 'manifest') for (const [i, p] of out.entries()) {
        if (!p.boxes.length) continue;
        const c = await canvas(p.bytes);
        hidden += (await coverThese(c, p.boxes)).n; pics++;
        shots[i].bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      }
    }
    /* only now: text is read at its full size */
    if (small) for (const s of shots) await shrink(s);
    if (q<HTMLInputElement>('report').checked && (fmt === 'docx' || fmt === 'pdf' || fmt === 'md')) o.report = await evidenceReport(collection, items, pics, clean);
    const title = o.title || clean(collection), base = fileBase(title, 'Export');
    let out: Uint8Array, name: string;
    if (fmt === 'pptx') {
      out = await toPptx(shots, title, headingOf(o, shots.length), o.rings);
      name = `${base}.pptx`;
    } else if (fmt === 'manifest') {
      const meta = await api.items(collection), hist = await api.history(collection).catch(() => []);
      const [m, bad] = await manifest(collection, meta.evidence, shots.map((s, i) => ({ ...items.find(x => x.file === files[i])!, caption: s.caption, bytes: s.bytes })), meta.items.length, hist, clean);
      out = m; name = `${base} manifest.json`;
      if (bad) toast(`${bad} picture${bad === 1 ? ' was' : 's were'} changed outside SceneBrick (marked in the manifest)`, true);
    }
    else if (fmt === 'pretty') {
      const bg = r.root.querySelector<HTMLInputElement>('[name="bg"]:checked')?.value ?? FRAME_BGS[0];
      const f = { bg, pad: 7, radius: 12, shadow: true, window: q<HTMLInputElement>('win').checked, device: q<HTMLSelectElement>('device').value as '' | 'laptop' | 'phone', brand: q<HTMLInputElement>('brand').value.trim() };
      const pics: Uint8Array[] = [];
      for (const s of shots) pics.push(await prettyFrame(s.bytes, f));
      if (pics.length === 1) { out = pics[0]; name = `${shots[0].label} framed.png`; }
      else {
        const seen = new Set<string>();
        const uniq = (n: string) => { let o = n, k = 1; while (seen.has(o.toLowerCase())) o = n.replace(/\.png$/, ` (${++k}).png`); seen.add(o.toLowerCase()); return o; };
        out = await zipAsync(Object.fromEntries(pics.map((p, i) => [uniq(`${shots[i].label} framed.png`), p]))); name = `${base} framed.zip`;
      }
    } else if (fmt === 'docx') { out = await toDocx(shots, o); name = `${base}.docx`; }
    else if (fmt === 'pdf') { out = await toPdf(shots, o, api.systemFont); name = `${base}.pdf`; }
    else if (fmt === 'html') { out = await toPage(shots, o); name = `${base}.html`; }
    else if (fmt === 'md') { out = await toMarkdownZip(shots, o); name = `${base}.zip`; }
    else if (fmt === 'sheet') { out = await toSheet(shots, shots.length > 6 ? 4 : 3, o.rings, o.title); name = `${base} sheet.png`; }
    else { out = await toStrip(shots, fmt === 'vstrip', o.rings); name = `${base} strip.png`; }
    const brick = fmt === 'pdf' && q<HTMLInputElement>('pdfbrick').checked;
    if (fmt === 'pdf' && q<HTMLInputElement>('preview').checked && !(await preview(out, brick ? 'Open in PDFBrick' : 'Save'))) return;
    if (brick) { await api.openInPdfbrick(out); return toast('Opened in PDFBrick'); }
    const path = await api.saveFile(out, name);
    if (path) toast(`Saved ${path.split(/[\\/]/).pop()}${hidden ? ` · ${hidden} private detail${hidden === 1 ? '' : 's'} blacked out in ${pics} picture${pics === 1 ? '' : 's'}` : ''}`);
  } catch (e) { toast(errText(e), true); }
  finally { busy = false; over(); exportProgress(null); }
}

/** The last page of an Evidence export: what was checked, each original's SHA-256, what happened to them, and how a
 *  reader checks an original for themselves. `clean` takes out of the names what is blacked out in the pictures. */
async function evidenceReport(collection: string, items: Item[], blacked: number, clean: (t: string) => string): Promise<Section[]> {
  const when = zoned;
  const out: Section[] = [{ kind: 'h2', text: 'Evidence report' }];
  const v = await api.verify(collection).catch(() => null);
  const files = new Set(items.map(i => i.file)), name = (f: string) => cleanName(f, clean);
  if (!v) out.push({ kind: 'p', text: 'The originals could not be checked.' });
  else {
    const changed = v.changed.filter(f => files.has(f)), missing = v.missing.filter(f => files.has(f)), unrecorded = v.unrecorded.filter(f => files.has(f));
    /* a picture that may be edited has the SHA-256 of its last save, not of when it was taken */
    const kept = items.every(i => i.protected), mark = kept ? 'its recorded SHA-256' : 'its recorded SHA-256 (a copy that was edited: from its last save)';
    out.push({ kind: 'p', text: changed.length || missing.length
      ? `Checked ${when(Date.now())}: ${changed.length} changed and ${missing.length} missing since their SHA-256 was recorded (${[...changed, ...missing].map(name).join(', ')}).`
      : unrecorded.length ? `Checked ${when(Date.now())}: the others match ${mark}.`
        : `Checked ${when(Date.now())}: ${kept ? 'every original here' : 'every picture'} matches ${mark}.` });
    if (unrecorded.length) out.push({ kind: 'p', text: `No SHA-256 was recorded for ${unrecorded.map(name).join(', ')}: these cannot be checked.` });
    if (v.deleted?.length) out.push({ kind: 'p', text: `Deleted from this collection: ${v.deleted.map(name).join(', ')}.` });
    if (v.broken_at) out.push({ kind: 'p', text: `The history was changed at line ${v.broken_at}.` });
    if (v.unreadable) out.push({ kind: 'p', text: `${v.unreadable} history line${v.unreadable === 1 ? '' : 's'} could not be read.` });
    if (v.fingerprint) out.push({ kind: 'meta', text: `History fingerprint ${v.fingerprint}` });
  }
  if (blacked) out.push({ kind: 'p', text: `Private details are blacked out in ${blacked} picture${blacked === 1 ? '' : 's'} of this document. The originals are not changed.` });
  const all = await api.history(collection).catch(() => []), hist = all.filter(h => files.has(h.file) || /^(deleted|restored)/.test(h.action));
  const line = (it: Item, said = whenOf(it)) => {
    const noted = it.sha256 ? all.find(h => h.sha256 === it.sha256)?.at : 0;
    out.push({ kind: 'p', text: `${clean(it.label)} · ${name(it.file)} · ${said} · SHA-256 ${it.sha256 || 'not recorded'}${noted ? `, in the history since ${when(noted)}` : ''}` });
  };
  const copies = items.filter(i => i.edited), originals = items.filter(i => !i.edited);
  if (originals.length) { out.push({ kind: 'h2', text: 'Originals' }); originals.forEach(it => line(it)); }
  /* a copy someone edited is never listed as an original */
  if (copies.length) {
    out.push({ kind: 'h2', text: 'Edited copies' });
    for (const it of copies) { const of = copyOf(it, all); line(it, of ? `edited copy of ${name(of.file)}, made ${when(of.made)}${of.last > of.made ? `, last saved ${when(of.last)}` : ''}` : `edited copy, made ${when(it.created)}`); }
  }
  if (hist.length) {
    out.push({ kind: 'h2', text: 'History' });
    for (const h of hist.slice(-200)) out.push({ kind: 'meta', text: `${when(h.at)} · ${h.action} · ${name(h.file)}${h.sha256 && /edited|taken/.test(h.action) ? ` · SHA-256 ${h.sha256}` : ''}` });
  }
  out.push({ kind: 'h2', text: 'Check an original yourself' });
  out.push({ kind: 'p', text: `The pictures in this document are copies. To check an original from the SceneBrick folder, run this ${os('in PowerShell', 'in a terminal')} and compare the result with its SHA-256 above:` });
  out.push({ kind: 'code', text: os('Get-FileHash "<file>" -Algorithm SHA256', 'sha256sum "<file>"') });
  return out;
}

/** Pictures at most 1600 px wide, so a PDF or Word file stays small enough to email. Still PNG (sharp text). */
async function shrink(s: Shot): Promise<void> {
  const b = await createImageBitmap(new Blob([s.bytes as BlobPart]));
  if (b.width <= 1600) return b.close();
  const k = 1600 / b.width, c = new OffscreenCanvas(1600, Math.round(b.height * k)), g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close();
  s.bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  s.w = c.width; s.h = c.height;
  /* the ring stands in the picture's own pixels */
  if (s.cursor) s.cursor = [s.cursor[0] * k, s.cursor[1] * k];
}

/** The PDF in WebView2's own viewer, with Save and Cancel. */
function preview(pdf: Uint8Array, go: string): Promise<boolean> {
  return new Promise(res => {
    const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px;width:min(1000px,94vw);height:90vh"><iframe src="${url}" title="Preview" style="flex:1;border:0;border-radius:10px;background:#fff"></iframe>
      <div class="row"><span class="spacer"></span><button class="btn" data-v="0">Cancel</button><button class="btn primary" data-v="1">${go}</button></div></div>`;
    document.body.append(v);
    const done = (ok: boolean) => { v.remove(); URL.revokeObjectURL(url); removeEventListener('keydown', key, true); res(ok); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };
    addEventListener('keydown', key, true);
    v.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]'); if (b) done(b.dataset.v === '1'); });
    v.querySelector<HTMLElement>('[data-v="1"]')!.focus();
  });
}
