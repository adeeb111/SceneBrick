// The Export dialog: pick a format and a template, then save. Exported pictures are re-drawn, so no metadata leaves.
import { api, toast, errText, type Item } from '../api';
import { esc, dialog } from '../ui/dom';
import { prettyFrame, toPptx, manifest, FRAME_BGS } from '../core/extras';
import { zipAsync } from '../core/zip';
import { exportProgress, TEMPLATES, toDocx, toPdf, toMarkdownZip, toStrip, toSheet, type Options, type Shot, type Template } from '../core/export';

const FORMATS: [string, string][] = [
  ['docx', 'Document (.docx)'], ['pdf', 'PDF'], ['md', 'Markdown (zip)'], ['vstrip', 'One long picture, top to bottom'],
  ['hstrip', 'One long picture, side by side'], ['sheet', 'Contact sheet'], ['pptx', 'Slides (.pptx)'], ['pretty', 'Presentation-ready pictures'],
  ['manifest', 'Evidence manifest (SHA-256)'],
];

let busy = false;

export async function exportDialog(collection: string, items: Item[]): Promise<void> {
  if (busy) return toast('An export is still running');
  const r = await dialog(`Export ${items.length} picture${items.length === 1 ? '' : 's'}`, `
    <label class="sub" style="margin:0">Format</label>
    <select name="fmt" style="width:100%">${FORMATS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
    <div data-doc><label class="sub" style="margin:0">Template</label>
    <select name="tpl" style="width:100%">${TEMPLATES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
    <label class="sub" style="margin:0">Title</label><input type="text" name="title" style="width:100%" value="${esc(collection)}"></div>
    <label class="row"><input type="checkbox" name="num" checked> Number the steps</label>
    <label class="row"><input type="checkbox" name="cap" checked> Captions</label>
    <label class="row"><input type="checkbox" name="ring" ${items.some(i => i.cursor) ? 'checked' : 'disabled'}> Ring where the mouse was</label>
    <div class="row" title="For presentation-ready pictures">Frame ${FRAME_BGS.map((c, i) => `<label><input type="radio" name="bg" value="${c}" ${i ? '' : 'checked'}><span style="display:inline-block;width:16px;height:16px;border-radius:4px;border:1px solid var(--line);background:${c}"></span></label>`).join('')}
      <label class="row"><input type="checkbox" name="win"> Window bar</label>
      <select name="device"><option value="">No device</option><option value="laptop">Laptop</option><option value="phone">Phone</option></select>
      <input type="text" name="brand" placeholder="Your name or site (optional)" style="width:170px"></div>
    <label class="row" title="For PDF and documents">Pictures <select name="q"><option value="full">Full quality</option><option value="small">Smaller file</option></select></label>
    <label class="row"><input type="checkbox" name="preview"> Preview before saving (PDF)</label>
    <label class="row"><input type="checkbox" name="pdfbrick"> Open the PDF in PDFBrick</label>`,
    [['', 'Cancel'], ['ok', 'Export', 'primary']]);
  if (r?.value !== 'ok') return;
  const q = <T extends HTMLElement>(n: string) => r.root.querySelector<T>(`[name="${n}"]`)!;
  const fmt = q<HTMLSelectElement>('fmt').value;
  const o: Options = {
    title: q<HTMLInputElement>('title').value.trim(), template: q<HTMLSelectElement>('tpl').value as Template,
    captions: q<HTMLInputElement>('cap').checked, rings: q<HTMLInputElement>('ring').checked, numbered: q<HTMLInputElement>('num').checked,
  };
  busy = true;
  toast('Exporting…');
  let last = 0;
  exportProgress((d, t) => { const now = Date.now(); if (t > 3 && now - last > 700) { last = now; toast(`Exporting ${d} of ${t}…`); } });
  try {
    const shots: Shot[] = [];
    const small = q<HTMLSelectElement>('q').value === 'small' && (fmt === 'pdf' || fmt === 'docx');
    for (const it of items) shots.push({ ...it, bytes: small ? await shrink(await api.read(collection, it.file)) : await api.read(collection, it.file) });
    const base = (o.title || collection).replace(/[^\w .-]+/g, '_');
    let out: Uint8Array, name: string;
    if (fmt === 'pptx') {
      const num = o.numbered;
      out = await toPptx(shots, o.title || collection, (i, s) => { const cap = s.caption.trim().split('\n')[0]; return num ? `Step ${i + 1}${cap ? `: ${cap}` : ''}` : cap || s.label; }, o.rings);
      name = `${base}.pptx`;
    } else if (fmt === 'manifest') {
      const [m, bad] = await manifest(collection, (await api.items(collection)).evidence, shots, items);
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
    else if (fmt === 'md') { out = await toMarkdownZip(shots, o); name = `${base}.zip`; }
    else if (fmt === 'sheet') { out = await toSheet(shots, shots.length > 6 ? 4 : 3, o.rings, o.title); name = `${base} sheet.png`; }
    else { out = await toStrip(shots, fmt === 'vstrip', o.rings); name = `${base} strip.png`; }
    if (fmt === 'pdf' && q<HTMLInputElement>('pdfbrick').checked) { await api.openInPdfbrick(out); return toast('Opened in PDFBrick'); }
    if (fmt === 'pdf' && q<HTMLInputElement>('preview').checked && !(await preview(out))) return;
    const path = await api.saveFile(out, name);
    if (path) toast(`Saved ${path.split(/[\\/]/).pop()}`);
  } catch (e) { toast(errText(e), true); }
  finally { busy = false; exportProgress(null); }
}

/** Pictures at most 1600 px wide, so a PDF or Word file stays small enough to email. Still PNG (sharp text). */
async function shrink(bytes: Uint8Array): Promise<Uint8Array> {
  const b = await createImageBitmap(new Blob([bytes as BlobPart]));
  if (b.width <= 1600) { b.close(); return bytes; }
  const k = 1600 / b.width, c = new OffscreenCanvas(1600, Math.round(b.height * k)), g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close();
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** The PDF in WebView2's own viewer, with Save and Cancel. */
function preview(pdf: Uint8Array): Promise<boolean> {
  return new Promise(res => {
    const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px;width:min(1000px,94vw);height:90vh"><iframe src="${url}" title="Preview" style="flex:1;border:0;border-radius:10px;background:#fff"></iframe>
      <div class="row"><span class="spacer"></span><button class="btn" data-v="0">Cancel</button><button class="btn primary" data-v="1">Save</button></div></div>`;
    document.body.append(v);
    const done = (ok: boolean) => { v.remove(); URL.revokeObjectURL(url); removeEventListener('keydown', key, true); res(ok); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };
    addEventListener('keydown', key, true);
    v.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]'); if (b) done(b.dataset.v === '1'); });
    v.querySelector<HTMLElement>('[data-v="1"]')!.focus();
  });
}
