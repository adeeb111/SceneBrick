// Turning a collection into one file: a Word document, a PDF, a Markdown folder (zipped), one long picture or a contact
// sheet. Pictures are re-drawn through a canvas, so the exported files carry no metadata from the originals.
import { zipSync, strToU8 } from 'fflate';
import { drawCursorRing, weight } from './marks';

export interface Shot { label: string; caption: string; created: number; sha256: string; w: number; h: number; cursor: [number, number] | null; bytes: Uint8Array }
export type Template = 'howto' | 'bug' | 'case' | 'lesson';
export interface Options { title: string; template: Template; captions: boolean; rings: boolean; numbered: boolean }

export const TEMPLATES: [Template, string][] = [['howto', 'How-to guide'], ['bug', 'Bug report'], ['case', 'Case report'], ['lesson', 'Lesson handout']];

/** Each picture, cleaned (re-encoded, no metadata) and with the Steps ring drawn if asked. */
async function prepared(shots: Shot[], rings: boolean): Promise<{ s: Shot; png: Uint8Array; bmp: ImageBitmap }[]> {
  const out = [];
  for (const s of shots) {
    const bmp = await createImageBitmap(new Blob([s.bytes as BlobPart]));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    if (rings && s.cursor) drawCursorRing(g, s.cursor[0], s.cursor[1], weight(bmp.width, bmp.height));
    const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    out.push({ s, png, bmp: rings && s.cursor ? await createImageBitmap(c) : bmp });
  }
  return out;
}

interface Section { kind: 'h1' | 'h2' | 'p' | 'hint' | 'meta'; text: string }

/** The words around the pictures for each template. `shot` is called for every picture in order. */
function outline(o: Options, n: number): { before: Section[]; heading: (i: number, s: Shot) => string; after: Section[]; meta: boolean } {
  const step = (i: number, s: Shot) => {
    const cap = s.caption.trim().split('\n')[0];
    return o.numbered ? `Step ${i + 1}${cap ? `: ${cap}` : ''}` : (cap || s.label);
  };
  switch (o.template) {
    case 'bug':
      return {
        before: [{ kind: 'h1', text: o.title || 'Bug report' }, { kind: 'h2', text: 'Summary' }, { kind: 'hint', text: 'What goes wrong, in one line.' },
          { kind: 'h2', text: 'Steps to reproduce' }],
        heading: step,
        after: [{ kind: 'h2', text: 'Expected result' }, { kind: 'hint', text: 'What should happen.' }, { kind: 'h2', text: 'Actual result' },
          { kind: 'hint', text: 'What happens instead.' }, { kind: 'h2', text: 'Environment' }, { kind: 'hint', text: 'Version, computer, network.' }],
        meta: false,
      };
    case 'case':
      return {
        before: [{ kind: 'h1', text: o.title || 'Case report' }, { kind: 'h2', text: 'Summary' }, { kind: 'hint', text: 'What was seen and where.' },
          { kind: 'h2', text: `Evidence (${n} picture${n === 1 ? '' : 's'})` }],
        heading: (i, s) => `${i + 1}. ${s.caption.trim().split('\n')[0] || s.label}`,
        after: [{ kind: 'h2', text: 'Notes' }, { kind: 'hint', text: 'Anything else the reader needs.' }],
        meta: true,
      };
    case 'lesson':
      return {
        before: [{ kind: 'h1', text: o.title || 'Lesson' }, { kind: 'h2', text: 'What you will learn' }, { kind: 'hint', text: 'One or two lines.' },
          { kind: 'h2', text: 'Steps' }],
        heading: step,
        after: [{ kind: 'h2', text: 'Try it yourself' }, { kind: 'hint', text: 'A short exercise.' }],
        meta: false,
      };
    default:
      return { before: [{ kind: 'h1', text: o.title || 'How-to guide' }], heading: step, after: [], meta: false };
  }
}

const stamp = (ms: number) => (ms ? new Date(ms).toLocaleString() : '');

// ------------------------------------------------------------------ Word (.docx), written by hand: no library needed
const xesc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const run = (t: string, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
const para = (inner: string, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${inner}</w:p>`;

function picXml(rid: string, id: number, w: number, h: number): string {
  const maxW = 6.0 * 914400, maxH = 7.6 * 914400;
  const k = Math.min(1, maxW / (w * 9525), maxH / (h * 9525));
  const cx = Math.round(w * 9525 * k), cy = Math.round(h * 9525 * k);
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
    + `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">`
    + `<pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="6350"><a:solidFill><a:srgbClr val="D0D3DC"/></a:solidFill></a:ln></pic:spPr>`
    + `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

export async function toDocx(shots: Shot[], o: Options): Promise<Uint8Array> {
  const pics = await prepared(shots, o.rings);
  const ol = outline(o, shots.length);
  const sec = (s: Section) => s.kind === 'h1' ? para(run(s.text), 'Title') : s.kind === 'h2' ? para(run(s.text), 'Heading1')
    : s.kind === 'hint' ? para(run(s.text, '<w:i/><w:color w:val="8A8FA3"/>')) : para(run(s.text, '<w:sz w:val="18"/><w:color w:val="8A8FA3"/>'));
  let body = ol.before.map(sec).join('');
  const rels: string[] = [];
  const files: Record<string, Uint8Array> = {};
  pics.forEach(({ s, png, bmp }, i) => {
    const rid = `rIdImg${i + 1}`;
    rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`);
    files[`word/media/image${i + 1}.png`] = png;
    body += para(run(ol.heading(i, s)), 'Heading2');
    body += picXml(rid, i + 1, bmp.width, bmp.height);
    const rest = s.caption.trim().split('\n').slice(1).join(' ').trim();
    if (o.captions && rest) body += para(run(rest));
    if (ol.meta) body += sec({ kind: 'meta', text: `${s.label} · ${stamp(s.created)}${s.sha256 ? ` · SHA-256 ${s.sha256}` : ''}` });
  });
  body += ol.after.map(sec).join('');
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
  return zipSync(files, { level: 6 });
}

// ------------------------------------------------------------------ PDF
export async function toPdf(shots: Shot[], o: Options): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(o.title || 'SceneBrick export');
  pdf.setProducer('SceneBrick');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 54;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.09, 0.09, 0.14), mute = rgb(0.54, 0.56, 0.64);
  /* the standard fonts only know Latin-1; anything else is shown as "?" rather than failing */
  const safe = (t: string) => t.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
  const text = (t: string, size: number, f = font, color = ink) => {
    const words = safe(t).split(/\s+/);
    let line = '';
    const lines: string[] = [];
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > W - 2 * M && line) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    for (const l of lines) {
      if (y - size < M) { page = pdf.addPage([W, H]); y = H - M; }
      page.drawText(l, { x: M, y: y - size, size, font: f, color });
      y -= size * 1.35;
    }
  };
  const ol = outline(o, shots.length);
  const sec = (s: Section) => {
    if (s.kind === 'h1') { text(s.text, 22, bold); y -= 8; }
    else if (s.kind === 'h2') { y -= 10; text(s.text, 15, bold); y -= 2; }
    else if (s.kind === 'hint') { text(s.text, 11, font, mute); y -= 4; }
    else text(s.text, 8, font, mute);
  };
  ol.before.forEach(sec);
  const pics = await prepared(shots, o.rings);
  for (const [i, { s, png, bmp }] of pics.entries()) {
    const img = await pdf.embedPng(png);
    const k = Math.min(1, (W - 2 * M) / bmp.width, (H - 2 * M - 60) / bmp.height, 0.75);
    const iw = bmp.width * k, ih = bmp.height * k;
    if (y - ih - 40 < M) { page = pdf.addPage([W, H]); y = H - M; }
    y -= 8;
    text(ol.heading(i, s), 13, bold);
    y -= 4;
    page.drawImage(img, { x: M + (W - 2 * M - iw) / 2, y: y - ih, width: iw, height: ih });
    page.drawRectangle({ x: M + (W - 2 * M - iw) / 2, y: y - ih, width: iw, height: ih, borderColor: rgb(0.82, 0.83, 0.86), borderWidth: 0.6 });
    y -= ih + 8;
    const rest = s.caption.trim().split('\n').slice(1).join(' ').trim();
    if (o.captions && rest) text(rest, 11);
    if (ol.meta) text(`${s.label} · ${stamp(s.created)}${s.sha256 ? ` · SHA-256 ${s.sha256}` : ''}`, 7, font, mute);
  }
  ol.after.forEach(sec);
  return pdf.save();
}

// ------------------------------------------------------------------ Markdown (a zip with the pictures beside it)
export async function toMarkdownZip(shots: Shot[], o: Options): Promise<Uint8Array> {
  const pics = await prepared(shots, o.rings);
  const ol = outline(o, shots.length);
  const sec = (s: Section) => s.kind === 'h1' ? `# ${s.text}\n` : s.kind === 'h2' ? `\n## ${s.text}\n` : s.kind === 'hint' ? `\n_${s.text}_\n` : `\n<sub>${s.text}</sub>\n`;
  let md = ol.before.map(sec).join('');
  const files: Record<string, Uint8Array> = {};
  pics.forEach(({ s, png }, i) => {
    const name = `images/${String(i + 1).padStart(2, '0')}-${s.label.replace(/[^\w-]+/g, '_')}.png`;
    files[name] = png;
    md += `\n### ${ol.heading(i, s)}\n\n![${s.label}](${name})\n`;
    const rest = s.caption.trim().split('\n').slice(1).join(' ').trim();
    if (o.captions && rest) md += `\n${rest}\n`;
    if (ol.meta) md += `\n<sub>${s.label} · ${stamp(s.created)}${s.sha256 ? ` · SHA-256 ${s.sha256}` : ''}</sub>\n`;
  });
  md += ol.after.map(sec).join('');
  files['README.md'] = strToU8(md);
  return zipSync(files, { level: 6 });
}

// ------------------------------------------------------------------ pictures
const MAX_SIDE = 16000;

/** All pictures in one long strip, top to bottom or side by side. */
export async function toStrip(shots: Shot[], vertical: boolean, rings: boolean, gap = 16): Promise<Uint8Array> {
  const pics = await prepared(shots, rings);
  const across = vertical ? Math.max(...pics.map(p => p.bmp.width)) : Math.max(...pics.map(p => p.bmp.height));
  const along = pics.reduce((t, p) => t + (vertical ? p.bmp.height : p.bmp.width), 0) + gap * (pics.length + 1);
  const k = Math.min(1, MAX_SIDE / along, MAX_SIDE / (across + 2 * gap));
  const c = new OffscreenCanvas(Math.round((vertical ? across + 2 * gap : along) * k), Math.round((vertical ? along : across + 2 * gap) * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
  let at = gap;
  for (const { bmp } of pics) {
    if (vertical) { g.drawImage(bmp, (gap + (across - bmp.width) / 2) * k, at * k, bmp.width * k, bmp.height * k); at += bmp.height + gap; }
    else { g.drawImage(bmp, at * k, (gap + (across - bmp.height) / 2) * k, bmp.width * k, bmp.height * k); at += bmp.width + gap; }
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** A contact sheet: the same instant-photo cards as the folder, with name and date under each picture. */
export async function toSheet(shots: Shot[], cols: number, rings: boolean, title = ''): Promise<Uint8Array> {
  const pics = await prepared(shots, rings);
  const cw = 420, ph = 300, pad = 16, strip = 54, gap = 36, top = title ? 90 : 40;
  const rows = Math.ceil(pics.length / cols);
  const c = new OffscreenCanvas(cols * (cw + gap) + gap, top + rows * (ph + 2 * pad + strip + gap));
  const g = c.getContext('2d')!;
  g.fillStyle = '#eef0f5'; g.fillRect(0, 0, c.width, c.height);
  if (title) { g.fillStyle = '#161824'; g.font = '600 30px "Segoe UI", sans-serif'; g.fillText(title, gap, 56); }
  pics.forEach(({ s, bmp }, i) => {
    const x = gap + (i % cols) * (cw + gap), y = top + Math.floor(i / cols) * (ph + 2 * pad + strip + gap);
    g.save(); g.shadowColor = 'rgba(0,0,0,.14)'; g.shadowBlur = 14; g.shadowOffsetY = 4;
    g.fillStyle = '#ffffff'; g.fillRect(x, y, cw, ph + pad + strip); g.restore();
    const iw = cw - 2 * pad;
    const k = Math.min(iw / bmp.width, ph / bmp.height);
    g.fillStyle = '#e9ebf0'; g.fillRect(x + pad, y + pad, iw, ph);
    g.drawImage(bmp, x + pad + (iw - bmp.width * k) / 2, y + pad + (ph - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    g.fillStyle = '#161824'; g.font = '600 19px "Segoe UI", sans-serif';
    g.fillText(s.label.slice(0, 28), x + pad, y + pad + ph + 34);
    g.fillStyle = '#7a7f91'; g.font = '14px "Segoe UI", sans-serif'; g.textAlign = 'right';
    g.fillText(s.created ? new Date(s.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '', x + cw - pad, y + pad + ph + 34);
    g.textAlign = 'left';
  });
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
