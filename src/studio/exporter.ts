// The Export dialog: pick a format and a template, then save. Exported pictures are re-drawn, so no metadata leaves.
import { api, toast, errText, type Item } from '../api';
import { esc, dialog } from '../ui/dom';
import { icons } from '../ui/icons';
import { prettyFrame, toPptx, manifest, FRAME_BGS } from '../core/extras';
import { zipAsync } from '../core/zip';
import { exportProgress, TEMPLATES, toDocx, toPdf, toMarkdownZip, toStrip, toSheet, type Options, type Section, type Shot, type Template } from '../core/export';
import { settings } from './studio';

const FORMATS: [string, string][] = [
  ['docx', 'Document (.docx)'], ['pdf', 'PDF'], ['md', 'Markdown (zip)'], ['vstrip', 'One long picture, top to bottom'],
  ['hstrip', 'One long picture, side by side'], ['sheet', 'Contact sheet'], ['pptx', 'Slides (.pptx)'], ['pretty', 'Presentation-ready pictures'],
  ['manifest', 'Evidence manifest (SHA-256)'],
];

let busy = false;

export async function exportDialog(collection: string, items: Item[]): Promise<void> {
  if (busy) return toast('An export is still running');
  const evidence = (await api.items(collection).catch(() => null))?.evidence || items.some(i => i.protected);
  const asked = dialog(`Export ${items.length} picture${items.length === 1 ? '' : 's'}`, `
    <label class="sub" style="margin:0">Format</label>
    <select name="fmt" style="width:100%">${FORMATS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
    <div data-doc><label class="sub" style="margin:0">Template</label>
    <select name="tpl" style="width:100%">${TEMPLATES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
    <label class="sub" style="margin:0">Title</label><input type="text" name="title" style="width:100%" value="${esc(collection)}"></div>
    <label class="row"><input type="checkbox" name="num" checked> Number the steps</label>
    <label class="row"><input type="checkbox" name="cap" checked> Captions</label>
    <label class="row"><input type="checkbox" name="ring" ${items.some(i => i.cursor) ? 'checked' : 'disabled'}> Ring where the mouse was</label>
    <label class="row" title="Reads each picture first, so it is slower. The originals are not changed."><input type="checkbox" name="priv" checked> ${icons.redact} Black out IPs, emails, tokens and keys</label>
    <label class="row" title="Word, PDF and Markdown: a last page with each original's SHA-256, the check and the history"><input type="checkbox" name="report" ${evidence ? 'checked' : ''}> ${icons.lock} Evidence report</label>
    <div class="row" title="For presentation-ready pictures">Frame ${FRAME_BGS.map((c, i) => `<label><input type="radio" name="bg" value="${c}" ${i ? '' : 'checked'}><span style="display:inline-block;width:16px;height:16px;border-radius:4px;border:1px solid var(--line);background:${c}"></span></label>`).join('')}
      <label class="row"><input type="checkbox" name="win"> Window bar</label>
      <select name="device"><option value="">No device</option><option value="laptop">Laptop</option><option value="phone">Phone</option></select>
      <input type="text" name="brand" placeholder="Your name or site (optional)" style="width:170px"></div>
    <label class="row" title="For PDF and documents">Pictures <select name="q"><option value="full">Full quality</option><option value="small">Smaller file</option></select></label>
    <label class="row"><input type="checkbox" name="preview"> Preview before saving (PDF)</label>
    <label class="row"><input type="checkbox" name="pdfbrick"> Open the PDF in PDFBrick</label>`,
    [['', 'Cancel'], ['ok', 'Export', 'primary']]);
  /* the Evidence report is a page: only Word, PDF and Markdown have pages to add it to */
  const box = [...document.querySelectorAll<HTMLElement>('.dlg')].at(-1);
  const fmtSel = box?.querySelector<HTMLSelectElement>('[name="fmt"]'), rep = box?.querySelector<HTMLInputElement>('[name="report"]');
  const paged = () => { if (fmtSel && rep) rep.disabled = !['docx', 'pdf', 'md'].includes(fmtSel.value); };
  fmtSel?.addEventListener('change', paged); paged();
  const r = await asked;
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
    /* captions off: they are not even handed on, so no format can write one */
    for (const it of items) shots.push({ ...it, caption: o.captions ? it.caption : '', bytes: await api.read(collection, it.file) });
    /* private details are blacked out in what leaves, never in the originals */
    let hidden = 0, pics = 0;
    if (q<HTMLInputElement>('priv').checked && fmt !== 'manifest') {
      /* nothing leaves unchecked: if the pictures cannot be read, the export stops and says why */
      try {
        const [finder, { twoByTwo }, { scrub }, { forms }] = await Promise.all([privateFinder(), import('../core/ocr'), import('../core/incident'), import('../core/match')]);
        const texts = new Set<string>();
        await twoByTwo(shots, async (s, i) => {
          toast(`Checking for private details ${i + 1} of ${shots.length}…`);
          const r2 = await blackout(s.bytes, finder);
          if (r2.n) { s.bytes = r2.bytes; hidden += r2.n; pics++; r2.texts.flatMap(forms).forEach(t => texts.add(t)); }
        });
        /* what is covered in the pictures, or private itself, does not stand beside them either */
        const clean = (t: string) => scrub(t, [...texts]);
        for (const s of shots) { s.caption = clean(s.caption); s.label = clean(s.label); }
        o.title = clean(o.title);
      } catch { return toast("Couldn't read the pictures to black out private details. Untick it to export anyway.", true); }
    }
    /* only now: text is read at its full size */
    if (small) for (const s of shots) await shrink(s);
    if (q<HTMLInputElement>('report').checked && (fmt === 'docx' || fmt === 'pdf' || fmt === 'md')) o.report = await evidenceReport(collection, items, pics);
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
    const brick = fmt === 'pdf' && q<HTMLInputElement>('pdfbrick').checked;
    if (fmt === 'pdf' && q<HTMLInputElement>('preview').checked && !(await preview(out, brick ? 'Open in PDFBrick' : 'Save'))) return;
    if (brick) { await api.openInPdfbrick(out); return toast('Opened in PDFBrick'); }
    const path = await api.saveFile(out, name);
    if (path) toast(`Saved ${path.split(/[\\/]/).pop()}${hidden ? ` · ${hidden} private detail${hidden === 1 ? '' : 's'} blacked out in ${pics} picture${pics === 1 ? '' : 's'}` : ''}`);
  } catch (e) { toast(errText(e), true); }
  finally { busy = false; exportProgress(null); }
}

type Finder = (c: OffscreenCanvas) => Promise<{ x: number; y: number; w: number; h: number; text?: string }[]>;
/** Finds private details in a picture: IPs, emails, tokens, keys (read with OCR) and QR codes. */
async function privateFinder(): Promise<Finder> {
  const [{ readWords }, { findPrivate }, { findQr }] = await Promise.all([import('../core/ocr'), import('../core/private'), import('../core/qr')]);
  return async c => [...findPrivate(await readWords(c, settings.ocr_lang || 'eng', 0)), ...await findQr(c)];
}

/** The picture with its private details blacked out, as a new PNG; `n` is how many were found (0: the bytes as they were),
 *  `texts` what they said. */
async function blackout(bytes: Uint8Array, find: Finder): Promise<{ bytes: Uint8Array; n: number; texts: string[] }> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close();
  const found = await find(c);
  if (!found.length) return { bytes, n: 0, texts: [] };
  const { drawMarks, weight } = await import('../core/marks');
  drawMarks(c.getContext('2d')!, found.map(f => ({ t: 'redact' as const, color: '#1d1f29', x: f.x, y: f.y, x2: f.x + f.w, y2: f.y + f.h })), weight(c.width, c.height), c);
  return { bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), n: found.length, texts: found.map(f => f.text ?? '').filter(Boolean) };
}

/** The last page of an Evidence export: what was checked, each original's SHA-256, what happened to them, and how a
 *  reader checks an original for themselves. */
async function evidenceReport(collection: string, items: Item[], blacked: number): Promise<Section[]> {
  const when = (ms: number) => (ms ? new Date(ms).toLocaleString() : '');
  const out: Section[] = [{ kind: 'h2', text: 'Evidence report' }];
  const v = await api.verify(collection).catch(() => null);
  const files = new Set(items.map(i => i.file));
  if (!v) out.push({ kind: 'p', text: 'The originals could not be checked.' });
  else {
    const changed = v.changed.filter(f => files.has(f)), missing = v.missing.filter(f => files.has(f)), unrecorded = v.unrecorded.filter(f => files.has(f));
    out.push({ kind: 'p', text: changed.length || missing.length
      ? `Checked ${when(Date.now())}: ${changed.length} changed and ${missing.length} missing since they were taken (${[...changed, ...missing].join(', ')}).`
      : unrecorded.length ? `Checked ${when(Date.now())}: the others match the SHA-256 recorded when they were taken.`
        : `Checked ${when(Date.now())}: every original matches the SHA-256 recorded when it was taken.` });
    if (unrecorded.length) out.push({ kind: 'p', text: `No SHA-256 was recorded for ${unrecorded.join(', ')}: these cannot be checked.` });
    if (v.broken_at) out.push({ kind: 'p', text: `The history was changed at line ${v.broken_at}.` });
    if (v.unreadable) out.push({ kind: 'p', text: `${v.unreadable} history line${v.unreadable === 1 ? '' : 's'} could not be read.` });
    if (v.fingerprint) out.push({ kind: 'meta', text: `History fingerprint ${v.fingerprint}` });
  }
  if (blacked) out.push({ kind: 'p', text: `Private details are blacked out in ${blacked} picture${blacked === 1 ? '' : 's'} of this document. The originals are not changed.` });
  out.push({ kind: 'h2', text: 'Originals' });
  for (const it of items) out.push({ kind: 'p', text: `${it.label} · ${it.file} · taken ${when(it.created)} · SHA-256 ${it.sha256 || 'not recorded'}` });
  const hist = (await api.history(collection).catch(() => [])).filter(h => files.has(h.file));
  if (hist.length) {
    out.push({ kind: 'h2', text: 'History' });
    for (const h of hist.slice(-200)) out.push({ kind: 'meta', text: `${when(h.at)} · ${h.action} · ${h.file}` });
  }
  out.push({ kind: 'h2', text: 'Check an original yourself' });
  out.push({ kind: 'p', text: 'The pictures in this document are copies. To check an original from the SceneBrick folder, run this in PowerShell and compare the result with its SHA-256 above:' });
  out.push({ kind: 'code', text: 'Get-FileHash "<file>" -Algorithm SHA256' });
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
