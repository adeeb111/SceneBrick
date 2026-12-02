// The Export dialog: pick a format and a template, then save. Exported pictures are re-drawn, so no metadata leaves.
import { api, toast, errText, type Item } from '../api';
import { esc, dialog } from '../ui/dom';
import { prettyFrame, toPptx, manifest, FRAME_BGS } from '../core/extras';
import { zipSync } from 'fflate';
import { TEMPLATES, toDocx, toPdf, toMarkdownZip, toStrip, toSheet, type Options, type Shot, type Template } from '../core/export';

const FORMATS: [string, string][] = [
  ['docx', 'Word document'], ['pdf', 'PDF'], ['md', 'Markdown (zip)'], ['vstrip', 'One long picture, top to bottom'],
  ['hstrip', 'One long picture, side by side'], ['sheet', 'Contact sheet'], ['pptx', 'PowerPoint'], ['pretty', 'Presentation-ready pictures'],
  ['manifest', 'Evidence manifest (SHA-256)'],
];

export async function exportDialog(collection: string, items: Item[]): Promise<void> {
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
      <label class="row"><input type="checkbox" name="win"> Window bar</label></div>`,
    [['', 'Cancel'], ['ok', 'Export', 'primary']]);
  if (r?.value !== 'ok') return;
  const q = <T extends HTMLElement>(n: string) => r.root.querySelector<T>(`[name="${n}"]`)!;
  const fmt = q<HTMLSelectElement>('fmt').value;
  const o: Options = {
    title: q<HTMLInputElement>('title').value.trim(), template: q<HTMLSelectElement>('tpl').value as Template,
    captions: q<HTMLInputElement>('cap').checked, rings: q<HTMLInputElement>('ring').checked, numbered: q<HTMLInputElement>('num').checked,
  };
  toast('Exporting…');
  try {
    const shots: Shot[] = [];
    for (const it of items) shots.push({ ...it, bytes: await api.read(collection, it.file) });
    const base = (o.title || collection).replace(/[^\w .-]+/g, '_');
    let out: Uint8Array, name: string;
    if (fmt === 'pptx') {
      const num = o.numbered;
      out = await toPptx(shots, o.title || collection, (i, s) => { const cap = s.caption.trim().split('\n')[0]; return num ? `Step ${i + 1}${cap ? `: ${cap}` : ''}` : cap || s.label; });
      name = `${base}.pptx`;
    } else if (fmt === 'manifest') { out = manifest(collection, (await api.items(collection)).evidence, shots, items); name = `${base} manifest.json`; }
    else if (fmt === 'pretty') {
      const bg = r.root.querySelector<HTMLInputElement>('[name="bg"]:checked')?.value ?? FRAME_BGS[0];
      const f = { bg, pad: 7, radius: 12, shadow: true, window: q<HTMLInputElement>('win').checked };
      const pics = await Promise.all(shots.map(s => prettyFrame(s.bytes, f)));
      if (pics.length === 1) { out = pics[0]; name = `${shots[0].label} framed.png`; }
      else { out = zipSync(Object.fromEntries(pics.map((p, i) => [`${shots[i].label} framed.png`, p]))); name = `${base} framed.zip`; }
    } else if (fmt === 'docx') { out = await toDocx(shots, o); name = `${base}.docx`; }
    else if (fmt === 'pdf') { out = await toPdf(shots, o); name = `${base}.pdf`; }
    else if (fmt === 'md') { out = await toMarkdownZip(shots, o); name = `${base}.zip`; }
    else if (fmt === 'sheet') { out = await toSheet(shots, shots.length > 6 ? 4 : 3, o.rings, o.title); name = `${base} sheet.png`; }
    else { out = await toStrip(shots, fmt === 'vstrip', o.rings); name = `${base} strip.png`; }
    const path = await api.saveFile(out, name);
    if (path) toast(`Saved ${path.split(/[\\/]/).pop()}`);
  } catch (e) { toast(errText(e), true); }
}
