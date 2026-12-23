// Turning a collection into one file: a Word document, a PDF, a Markdown folder (zipped), one long picture or a contact
// sheet. Pictures are re-drawn through a canvas, so the exported files carry no metadata from the originals.
import { captionTitle, noteLines } from './names';
import { strToU8 } from 'fflate';
import { zipWriter } from './zip';
import { textKit, type FontLoader } from './pdftext';
import { drawCursorRing, weight } from './marks';

export interface Shot { label: string; caption: string; created: number; sha256: string; w: number; h: number; cursor: [number, number] | null; bytes: Uint8Array }
export type Template = 'howto' | 'bug' | 'case' | 'lesson';
export interface Options {
  title: string; template: Template; captions: boolean; rings: boolean; numbered: boolean;
  /** Pages added at the end (the Evidence report), in Word, PDF and Markdown. */
  report?: Section[];
  /** The words around the pictures, instead of a template's (an incident's report). */
  words?: { before: Section[]; after: Section[] };
  /** What was typed for the template's own parts (ASKED), by their title. */
  said?: Record<string, string>;
}

export const TEMPLATES: [Template, string][] = [['howto', 'How-to guide'], ['bug', 'Bug report'], ['case', 'Case report'], ['lesson', 'Lesson handout']];

/** Told how far an export has got (picture n of total), for the progress line. */
let onProgress: ((done: number, total: number) => void) | null = null;
export function exportProgress(f: typeof onProgress): void { onProgress = f; }

/** One picture, cleaned: re-drawn (so no metadata leaves and any format becomes PNG), with the Steps ring if asked.
 *  Decoded pictures are closed straight away, so a big collection never sits in memory decoded. */
export async function cleanPng(bytes: Uint8Array, cursor: [number, number] | null, rings: boolean): Promise<{ png: Uint8Array; w: number; h: number }> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  const { width: w, height: h } = bmp;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  if (rings && cursor) drawCursorRing(g, cursor[0], cursor[1], weight(w, h));
  return { png: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), w, h };
}

type Clean = { s: Shot; png: Uint8Array; w: number; h: number };
async function prepared(shots: Shot[], rings: boolean): Promise<Clean[]> {
  const out: Clean[] = [];
  for (const [i, s] of shots.entries()) {
    onProgress?.(i + 1, shots.length);
    out.push({ s, ...await cleanPng(s.bytes, s.cursor, rings) });
  }
  return out;
}

/** Draws a cleaned picture, decoding it only for that moment. */
async function drawPng(g: OffscreenCanvasRenderingContext2D, png: Uint8Array, x: number, y: number, w: number, h: number): Promise<void> {
  const b = await createImageBitmap(new Blob([png as BlobPart]));
  g.drawImage(b, x, y, w, h);
  b.close();
}

/** Characters XML does not allow (Word's manual line break U+000B pasted into a caption, …) are dropped. */
export const xmlText = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

export interface Section { kind: 'h1' | 'h2' | 'p' | 'hint' | 'meta' | 'code'; text: string }

/** User text made safe for Markdown: shown as typed, never turned into headings, lists, links or HTML. */
export function mdText(t: string): string {
  return t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n')
    .split('\n').map(l => l.trim()
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/[\\`*_{}[\]()#+!|~]/g, '\\$&')
      .replace(/^([-=])/, '\\$1')
      .replace(/^(\d+)([.)])/, '$1\\$2'))
    .join('\n');
}

/** A note in Markdown: its lines kept apart (a backslash at the end of a line is a line break). */
const mdNote = (lines: string[]) => lines.map(mdText).join('\\\n');

/** A picture's heading as the documents write it, for slides too. */
export const headingOf = (o: Options, n: number) => outline(o, n).heading;

/** What each template asks for besides the pictures. A part left empty is left out of the document. */
export const ASKED: Partial<Record<Template, [string, string][]>> = {
  bug: [['Summary', 'What goes wrong, in one line'], ['Expected result', 'What should happen'], ['Actual result', 'What happens instead'], ['Environment', 'Version, computer, network']],
  case: [['Summary', 'What was seen and where'], ['Notes', 'Anything else the reader needs']],
  lesson: [['What you will learn', 'One or two lines'], ['Try it yourself', 'A short exercise']],
};
const told = (o: Options, title: string): Section[] => { const t = o.said?.[title]?.trim(); return t ? [{ kind: 'h2', text: title }, { kind: 'p', text: t }] : []; };

/** The words around the pictures for each template. `shot` is called for every picture in order. */
function outline(o: Options, n: number): { before: Section[]; heading: (i: number, s: Shot) => string; after: Section[]; meta: boolean } {
  /* with captions off, no part of one is written, the heading included */
  const first = (s: Shot) => (o.captions ? captionTitle(s.caption) : '');
  const step = (i: number, s: Shot) => {
    const cap = first(s);
    return o.numbered ? `Step ${i + 1}${cap ? `: ${cap}` : ''}` : (cap || s.label);
  };
  if (o.words) return { ...o.words, heading: (_, s) => first(s), meta: false };
  switch (o.template) {
    case 'bug':
      return {
        before: [{ kind: 'h1', text: o.title || 'Bug report' }, ...told(o, 'Summary'),
          { kind: 'h2', text: 'Steps to reproduce' }],
        heading: step,
        after: [...told(o, 'Expected result'), ...told(o, 'Actual result'), ...told(o, 'Environment')],
        meta: false,
      };
    case 'case':
      return {
        before: [{ kind: 'h1', text: o.title || 'Case report' }, ...told(o, 'Summary'),
          { kind: 'h2', text: `Evidence (${n} picture${n === 1 ? '' : 's'})` }],
        heading: (i, s) => `${i + 1}. ${first(s) || s.label}`,
        after: [...told(o, 'Notes')],
        meta: true,
      };
    case 'lesson':
      return {
        before: [{ kind: 'h1', text: o.title || 'Lesson' }, ...told(o, 'What you will learn'),
          { kind: 'h2', text: 'Steps' }],
        heading: step,
        after: [...told(o, 'Try it yourself')],
        meta: false,
      };
    default:
      return { before: [{ kind: 'h1', text: o.title || 'How-to guide' }], heading: step, after: [], meta: false };
  }
}

const stamp = (ms: number) => (ms ? new Date(ms).toLocaleString() : '');

// ------------------------------------------------------------------ Word (.docx), written by hand: no library needed
const xesc = (s: string) => xmlText(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const run = (t: string, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
/** `next`: stays on one page with what follows. */
const para = (inner: string, style = '', next = false) => `<w:p>${style || next ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${next ? '<w:keepNext/>' : ''}</w:pPr>` : ''}${inner}</w:p>`;

function picXml(rid: string, id: number, w: number, h: number, next: boolean): string {
  const maxW = 6.0 * 914400, maxH = 7.6 * 914400;
  const k = Math.min(1, maxW / (w * 9525), maxH / (h * 9525));
  const cx = Math.round(w * 9525 * k), cy = Math.round(h * 9525 * k);
  return `<w:p><w:pPr>${next ? '<w:keepNext/>' : ''}<w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
    + `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">`
    + `<pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="6350"><a:solidFill><a:srgbClr val="D0D3DC"/></a:solidFill></a:ln></pic:spPr>`
    + `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

export async function toDocx(shots: Shot[], o: Options): Promise<Uint8Array> {
  const ol = outline(o, shots.length);
  const sec = (s: Section) => s.kind === 'h1' ? para(run(s.text), 'Title') : s.kind === 'h2' ? para(run(s.text), 'Heading1')
    : s.kind === 'hint' ? para(run(s.text, '<w:i/><w:color w:val="8A8FA3"/>')) : s.kind === 'p' ? para(run(s.text)) : s.kind === 'code' ? para(run(s.text, '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>')) : para(run(s.text, '<w:sz w:val="18"/><w:color w:val="8A8FA3"/>'));
  let body = ol.before.map(sec).join('');
  const rels: string[] = [];
  const files: Record<string, Uint8Array> = {};
  /* each picture goes straight into the zip once cleaned, then is let go */
  const zip = zipWriter(6);
  for (const [i, s] of shots.entries()) {
    onProgress?.(i + 1, shots.length);
    const { png, w, h } = await cleanPng(s.bytes, s.cursor, o.rings);
    const rid = `rIdImg${i + 1}`;
    rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`);
    await zip.add(`word/media/image${i + 1}.png`, png);
    body += para(run(ol.heading(i, s)), 'Heading2');
    const note = o.captions ? noteLines(s.caption) : [];
    body += picXml(rid, i + 1, w, h, note.length > 0);
    note.forEach((l, k) => { body += para(run(l), '', k < note.length - 1); });
    if (ol.meta) body += sec({ kind: 'meta', text: `${s.label} · ${stamp(s.created)}${s.sha256 ? ` · original SHA-256 ${s.sha256}` : ''}` });
  }
  body += ol.after.map(sec).join('');
  if (o.report?.length) body += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` + o.report.map(sec).join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" `
    + `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">`
    + `<w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`;
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
    + `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`
    + `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  files['word/_rels/document.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`);
  files['word/document.xml'] = strToU8(doc);
  files['word/styles.xml'] = strToU8(styles);
  for (const [name, bytes] of Object.entries(files)) await zip.add(name, bytes);
  return zip.finish();
}

// ------------------------------------------------------------------ PDF
export async function toPdf(shots: Shot[], o: Options, fonts?: FontLoader): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(o.title || 'SceneBrick export');
  pdf.setProducer('SceneBrick');
  const W = 612, H = 792, M = 54;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.09, 0.09, 0.14), mute = rgb(0.54, 0.56, 0.64);
  const ol = outline(o, shots.length);
  /* every text that goes in, so the fonts it needs are known before the first line; control characters are dropped */
  const all = xmlText([o.title, ...[...ol.before, ...ol.after].map(s => s.text),
    ...shots.flatMap((s, i) => [s.label, s.caption, ol.heading(i, s), stamp(s.created)]), ...(o.report ?? []).map(s => s.text)].join(' '));
  const kit = await textKit(pdf, all, fonts);
  const lineH = (size: number) => size * 1.35;
  const text = (t: string, size: number, bold = false, color = ink) => {
    for (const l of kit.wrap(xmlText(t), size, bold, W - 2 * M)) {
      if (y - size < M) { page = pdf.addPage([W, H]); y = H - M; }
      kit.draw(page, l, M, y - size, size, bold, color);
      y -= lineH(size);
    }
  };
  const sec = (s: Section) => {
    if (s.kind === 'h1') { text(s.text, 22, true); y -= 8; }
    else if (s.kind === 'h2') { y -= 10; text(s.text, 15, true); y -= 2; }
    else if (s.kind === 'hint') { text(s.text, 11, false, mute); y -= 4; }
    else if (s.kind === 'p' || s.kind === 'code') { text(s.text, 10); y -= 2; }
    else text(s.text, 8, false, mute);
  };
  ol.before.forEach(sec);
  let turn = performance.now();
  /* one picture at a time: cleaned, put in the PDF, then let go, so a long collection never sits in memory twice */
  for (const [i, s] of shots.entries()) {
    onProgress?.(i + 1, shots.length);
    /* Studio gets a turn now and then, so it stays responsive during a long export; a turn costs a timer tick (up to
       15 ms on Windows), so it is taken when the work has run 50 ms, not after every picture */
    if (performance.now() - turn > 50) { await new Promise(r => setTimeout(r)); turn = performance.now(); }
    const { png, w: pw, h: ph } = await cleanPng(s.bytes, s.cursor, o.rings);
    const img = await pdf.embedPng(png);
    const k = Math.min(1, (W - 2 * M) / pw, (H - 2 * M - 60) / ph, 0.75, /* two wide pictures to a page */ pw > ph * 1.2 ? 262 / ph : 1);
    const iw = pw * k, ih = ph * k;
    /* the heading and the picture stay on one page: the heading's real height is measured first */
    const head = xmlText(ol.heading(i, s)), headH = kit.wrap(head, 13, true, W - 2 * M).length * lineH(13);
    /* and the note with it, unless the three are taller than a page */
    const noteH = o.captions ? noteLines(s.caption).reduce((n, l) => n + kit.wrap(xmlText(l), 11, false, W - 2 * M).length * lineH(11), 8) : 0;
    const all3 = ih + headH + 12 + noteH;
    if (y - (all3 > H - 2 * M ? ih + headH + 12 : all3) < M && y < H - M) { page = pdf.addPage([W, H]); y = H - M; }
    y -= 8;
    text(head, 13, true);
    y -= 4;
    page.drawImage(img, { x: M + (W - 2 * M - iw) / 2, y: y - ih, width: iw, height: ih });
    page.drawRectangle({ x: M + (W - 2 * M - iw) / 2, y: y - ih, width: iw, height: ih, borderColor: rgb(0.82, 0.83, 0.86), borderWidth: 0.6 });
    y -= ih + 8;
    if (o.captions) for (const l of noteLines(s.caption)) text(l, 11);
    if (ol.meta) text(`${s.label} · ${stamp(s.created)}${s.sha256 ? ` · original SHA-256 ${s.sha256}` : ''}`, 7, false, mute);
  }
  ol.after.forEach(sec);
  if (o.report?.length) { page = pdf.addPage([W, H]); y = H - M; o.report.forEach(sec); }
  return pdf.save();
}

// ------------------------------------------------------------------ Markdown (a zip with the pictures beside it)
export async function toMarkdownZip(shots: Shot[], o: Options): Promise<Uint8Array> {
  const ol = outline(o, shots.length);
  const one = (t: string) => mdText(t.replace(/\s*\n\s*/g, ' '));
  const sec = (s: Section) => s.kind === 'h1' ? `# ${one(s.text)}\n` : s.kind === 'h2' ? `\n## ${one(s.text)}\n` : s.kind === 'hint' ? `\n_${one(s.text)}_\n` : s.kind === 'p' ? `\n${one(s.text)}\n` : s.kind === 'code' ? `\n\`${s.text.replace(/`/g, '')}\`\n` : `\n<sub>${one(s.text)}</sub>\n`;
  let md = ol.before.map(sec).join('');
  const zip = zipWriter(6);
  for (const [i, s] of shots.entries()) {
    onProgress?.(i + 1, shots.length);
    const { png } = await cleanPng(s.bytes, s.cursor, o.rings);
    const name = `images/${String(i + 1).padStart(2, '0')}-${s.label.replace(/[^\w-]+/g, '_')}.png`;
    await zip.add(name, png);
    md += `\n### ${one(ol.heading(i, s))}\n\n![${one(s.label)}](${name})\n`;
    const note = noteLines(s.caption);
    if (o.captions && note.length) md += `\n${mdNote(note)}\n`;
    if (ol.meta) md += `\n<sub>${one(`${s.label} · ${stamp(s.created)}${s.sha256 ? ` · original SHA-256 ${s.sha256}` : ''}`)}</sub>\n`;
  }
  md += ol.after.map(sec).join('');
  if (o.report?.length) md += '\n---\n' + o.report.map(sec).join('');
  await zip.add('README.md', strToU8(md));
  return zip.finish();
}

// ------------------------------------------------------------------ one web page with the pictures inside
export async function toPage(shots: Shot[], o: Options): Promise<Uint8Array> {
  const ol = outline(o, shots.length), { bytesToBase64 } = await import('./base64');
  const tag = (s: Section) => s.kind === 'h1' ? `<h1>${xesc(s.text)}</h1>` : s.kind === 'h2' ? `<h2>${xesc(s.text)}</h2>` : `<p class="${s.kind}">${xesc(s.text)}</p>`;
  const parts: string[] = [`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xesc(o.title)}</title><style>`
    + `body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;color:#161824;background:#fff;max-width:900px;margin:32px auto;padding:0 20px}h1{font-size:30px}h3{margin:32px 0 10px}`
    + `img{display:block;max-width:100%;height:auto;border:1px solid #d0d3dc;border-radius:8px}.hint,.meta{color:#666b7e}.meta{font-size:13px;overflow-wrap:anywhere}section{break-inside:avoid}</style></head><body>`, ...ol.before.map(tag)];
  for (const [i, s] of shots.entries()) {
    onProgress?.(i + 1, shots.length);
    const { png, w, h } = await cleanPng(s.bytes, s.cursor, o.rings), head = ol.heading(i, s);
    parts.push(`<section><h3>${xesc(head)}</h3><img width="${w}" height="${h}" alt="${xesc(head || s.label)}" src="data:image/png;base64,${bytesToBase64(png)}">`);
    if (o.captions) for (const l of noteLines(s.caption)) parts.push(`<p>${xesc(l)}</p>`);
    if (ol.meta) parts.push(tag({ kind: 'meta', text: `${s.label} · ${stamp(s.created)}${s.sha256 ? ` · original SHA-256 ${s.sha256}` : ''}` }));
    parts.push('</section>');
  }
  parts.push(...ol.after.map(tag), ...(o.report ?? []).map(tag), '</body></html>');
  return strToU8(parts.join('\n'));
}

// ------------------------------------------------------------------ pictures
const MAX_SIDE = 16000;

/** All pictures in one long strip, top to bottom or side by side. */
export async function toStrip(shots: Shot[], vertical: boolean, rings: boolean, gap = 16): Promise<Uint8Array> {
  const pics = await prepared(shots, rings);
  const across = vertical ? Math.max(...pics.map(p => p.w)) : Math.max(...pics.map(p => p.h));
  const along = pics.reduce((t, p) => t + (vertical ? p.h : p.w), 0) + gap * (pics.length + 1);
  const k = Math.min(1, MAX_SIDE / along, MAX_SIDE / (across + 2 * gap));
  const c = new OffscreenCanvas(Math.round((vertical ? across + 2 * gap : along) * k), Math.round((vertical ? along : across + 2 * gap) * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  let at = gap;
  for (const { png, w, h } of pics) {
    if (vertical) { await drawPng(g, png, (gap + (across - w) / 2) * k, at * k, w * k, h * k); at += h + gap; }
    else { await drawPng(g, png, at * k, (gap + (across - h) / 2) * k, w * k, h * k); at += w + gap; }
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** A name on one line, or two; what does not fit ends in "…". */
export function twoLines(text: string, room: number, wide: (t: string) => number): string[] {
  const cut = (t: string) => { let n = t.length; while (n > 1 && wide(`${t.slice(0, n).trimEnd()}…`) > room) n--; return n < t.length ? `${t.slice(0, n).trimEnd()}…` : t; };
  if (wide(text) <= room) return [text];
  const words = text.split(' ');
  let n = words.length;
  while (n > 1 && wide(words.slice(0, n).join(' ')) > room) n--;
  const first = words.slice(0, n).join(' '), rest = words.slice(n).join(' ');
  return rest && wide(first) <= room ? [first, wide(rest) <= room ? rest : cut(rest)] : [cut(text)];
}

/** A contact sheet: the same instant-photo cards as the folder, with name and date under each picture. */
export async function toSheet(shots: Shot[], cols: number, rings: boolean, title = ''): Promise<Uint8Array> {
  const pics = await prepared(shots, rings);
  const cw = 420, ph = 300, pad = 16, gap = 36, top = title ? 90 : 40;
  const NAME = '600 19px "Segoe UI", sans-serif', day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
  /* a long name takes a second line */
  const rule = new OffscreenCanvas(1, 1).getContext('2d')!; rule.font = NAME;
  const names = pics.map(({ s }) => twoLines(s.label, cw - 2 * pad - (s.created ? 60 : 0), t => rule.measureText(t).width));
  const strip = names.some(n => n.length > 1) ? 80 : 54;
  const rows = Math.ceil(pics.length / cols);
  const W = cols * (cw + gap) + gap, H = top + rows * (ph + 2 * pad + strip + gap);
  /* a very long sheet is drawn smaller rather than past what a picture can hold */
  const sc = Math.min(1, MAX_SIDE / W, MAX_SIDE / H);
  const c = new OffscreenCanvas(Math.round(W * sc), Math.round(H * sc));
  const g = c.getContext('2d')!;
  /* the background fills the whole canvas, drawn before the sheet is scaled down */
  g.fillStyle = '#eef0f5'; g.fillRect(0, 0, c.width, c.height);
  g.scale(sc, sc);
  if (title) { g.fillStyle = '#161824'; g.font = '600 30px "Segoe UI", sans-serif'; g.fillText(title, gap, 56); }
  for (const [i, { s, png, w: bw, h: bh }] of pics.entries()) {
    const x = gap + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ph + 2 * pad + strip + gap);
    g.save(); g.shadowColor = 'rgba(0,0,0,.14)'; g.shadowBlur = 14; g.shadowOffsetY = 4;
    g.fillStyle = '#ffffff'; g.fillRect(x, y, cw, ph + pad + strip); g.restore();
    const iw = cw - 2 * pad;
    const k = Math.min(iw / bw, ph / bh);
    g.fillStyle = '#e9ebf0'; g.fillRect(x + pad, y + pad, iw, ph);
    await drawPng(g, png, x + pad + (iw - bw * k) / 2, y + pad + (ph - bh * k) / 2, bw * k, bh * k);
    g.fillStyle = '#161824'; g.font = NAME;
    names[i].forEach((l, k) => g.fillText(l, x + pad, y + pad + ph + 34 + k * 25));
    g.fillStyle = '#7a7f91'; g.font = '14px "Segoe UI", sans-serif'; g.textAlign = 'right';
    g.fillText(day(s.created), x + cw - pad, y + pad + ph + 34);
    g.textAlign = 'left';
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
