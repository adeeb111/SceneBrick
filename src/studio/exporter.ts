// The Export dialog: pick a format and a template, then save. Exported pictures are re-drawn, so no metadata leaves.
import { api, toast, errText, type Item } from '../api';
import { esc, dialog } from '../ui/dom';
import { TEMPLATES, toDocx, toPdf, toMarkdownZip, toStrip, toSheet, type Options, type Shot, type Template } from '../core/export';

const FORMATS: [string, string][] = [
  ['docx', 'Word document'], ['pdf', 'PDF'], ['md', 'Markdown (zip)'], ['vstrip', 'One long picture, top to bottom'],
  ['hstrip', 'One long picture, side by side'], ['sheet', 'Contact sheet'],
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
    <label class="row"><input type="checkbox" name="ring" ${items.some(i => i.cursor) ? 'checked' : 'disabled'}> Ring where the mouse was</label>`,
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
    if (fmt === 'docx') { out = await toDocx(shots, o); name = `${base}.docx`; }
    else if (fmt === 'pdf') { out = await toPdf(shots, o); name = `${base}.pdf`; }
    else if (fmt === 'md') { out = await toMarkdownZip(shots, o); name = `${base}.zip`; }
    else if (fmt === 'sheet') { out = await toSheet(shots, shots.length > 6 ? 4 : 3, o.rings, o.title); name = `${base} sheet.png`; }
    else { out = await toStrip(shots, fmt === 'vstrip', o.rings); name = `${base} strip.png`; }
    const path = await api.saveFile(out, name);
    if (path) toast(`Saved ${path.split(/[\\/]/).pop()}`);
  } catch (e) { toast(errText(e), true); }
}
