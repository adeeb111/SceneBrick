// Smaller tools shared by Collect, Edit and Automate: presentation frames, PowerPoint, the evidence manifest,
// before/after comparison, tables from a picture, colour palette and contrast, and plain-background removal.
import { toRows } from './compare';
import { strToU8 } from 'fflate';
import { zipAsync } from './zip';
import { cleanPng, xmlText, type Shot } from './export';
import { cleanName, noteLines } from './names';
import { zoned } from './time';
import type { Word } from './ocr';

const blobBytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
export const bitmap = (bytes: Uint8Array) => createImageBitmap(new Blob([bytes as BlobPart]));

// ------------------------------------------------------------------ "Make it pretty"
export interface Frame { bg: string; pad: number; radius: number; shadow: boolean; window: boolean; device?: '' | 'laptop' | 'phone'; brand?: string }
export const FRAME_BGS = ['#eef0f5', '#1d1f29', '#dfe3f7', '#e8efe9', '#f6eee4', '#ffffff'];

/** The picture on a calm background with padding, rounded corners, a soft shadow and (optionally) a window bar. */
export async function prettyFrame(bytes: Uint8Array, f: Frame): Promise<Uint8Array> {
  const img = await bitmap(bytes);
  const bar = f.window ? Math.round(Math.max(28, img.width / 40)) : 0;
  const pad = Math.round(Math.max(img.width, img.height) * (f.pad / 100));
  const W = img.width + pad * 2, H = img.height + bar + pad * 2;
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d')!;
  g.fillStyle = f.bg; g.fillRect(0, 0, W, H);
  const r = f.radius, x = pad, y = pad, w = img.width, h = img.height + bar;
  const path = new Path2D();
  path.roundRect(x, y, w, h, r);
  if (f.shadow) { g.save(); g.shadowColor = 'rgba(10,12,24,.28)'; g.shadowBlur = Math.max(12, pad * 0.5); g.shadowOffsetY = Math.max(4, pad * 0.12); g.fillStyle = '#fff'; g.fill(path); g.restore(); }
  g.save(); g.clip(path);
  if (bar) {
    g.fillStyle = '#e9ebf0'; g.fillRect(x, y, w, bar);
    ['#ec6a5e', '#f4bf4f', '#61c554'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(x + bar * (0.6 + i * 0.55), y + bar / 2, bar * 0.17, 0, Math.PI * 2); g.fill(); });
  }
  g.drawImage(img, x, y + bar);
  img.close();
  g.restore();
  if (f.brand) {
    const fs = Math.max(14, Math.round(pad * 0.32));
    g.font = `600 ${fs}px "Segoe UI", sans-serif`; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillStyle = f.bg === '#1d1f29' ? 'rgba(255,255,255,.75)' : 'rgba(22,24,36,.6)';
    g.fillText(f.brand, W - pad * 0.5, H - pad * 0.45);
  }
  const out = f.device ? await deviceFrame(c, f.device, f.bg) : c;
  return blobBytes(await out.convertToBlob({ type: 'image/png' }));
}

/** A simple flat laptop or phone drawn around the picture: no brand's real device, just the shape. */
async function deviceFrame(inner: OffscreenCanvas, kind: 'laptop' | 'phone', bg: string): Promise<OffscreenCanvas> {
  const iw = inner.width, ih = inner.height;
  if (kind === 'phone') {
    const b = Math.round(iw * 0.05), W = iw + b * 2, H = ih + b * 4, c = new OffscreenCanvas(W + b * 4, H + b * 4), g = c.getContext('2d')!;
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#1d1f29'; g.beginPath(); g.roundRect(b * 2, b * 2, W, H, b * 3); g.fill();
    g.save(); g.beginPath(); g.roundRect(b * 3, b * 4, iw, ih, b * 1.2); g.clip(); g.drawImage(inner, b * 3, b * 4); g.restore();
    g.fillStyle = '#3a3d4a'; g.beginPath(); g.roundRect(b * 2 + W / 2 - b * 2, b * 2.7, b * 4, b * 0.6, b * 0.3); g.fill();
    return c;
  }
  const b = Math.round(iw * 0.03), base = Math.round(ih * 0.06), W = iw + b * 2, c = new OffscreenCanvas(Math.round(W * 1.16), ih + b * 2 + base + b * 4), g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  const x0 = (c.width - W) / 2;
  g.fillStyle = '#1d1f29'; g.beginPath(); g.roundRect(x0, b * 2, W, ih + b * 2, [b, b, 0, 0]); g.fill();
  g.drawImage(inner, x0 + b, b * 3);
  g.fillStyle = '#c9ccd6'; g.beginPath(); g.roundRect((c.width - W * 1.14) / 2, b * 4 + ih, W * 1.14, base, [0, 0, base, base]); g.fill();
  g.fillStyle = '#a7abb8'; g.fillRect(c.width / 2 - W * 0.08, b * 4 + ih, W * 0.16, base * 0.3);
  return c;
}

// ------------------------------------------------------------------ PowerPoint (.pptx), written by hand
const x = (s: string) => xmlText(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** One slide per picture: a title (the step or caption) and the picture as large as fits. 16:9. */
export async function toPptx(shots: Shot[], title: string, heading: (i: number, s: Shot) => string, rings = false): Promise<Uint8Array> {
  const SW = 12192000, SH = 6858000, M = 457200, TH = 900000;
  const files: Record<string, Uint8Array> = {};
  const slides: string[] = [];
  const sp = (id: number, name: string, text: string, y: number, h: number, size: number, bold: boolean) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${M}" y="${y}"/><a:ext cx="${SW - 2 * M}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`
    + `<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${text.split('\n').map(l => `<a:p><a:r><a:rPr lang="en-US" sz="${size}" b="${bold ? 1 : 0}"/><a:t>${x(l)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
  const all: { title: string; note?: string; png?: Uint8Array; w?: number; h?: number }[] = [{ title }];
  /* re-drawn like every other export: no metadata from the originals, any format becomes a real PNG */
  for (const [i, s] of shots.entries()) { const c = await cleanPng(s.bytes, s.cursor, rings); all.push({ title: heading(i, s), note: noteLines(s.caption).join('\n'), ...c }); }
  all.forEach((sl, i) => {
    const n = i + 1;
    let body = '';
    let rels = `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`;
    if (!sl.png) body = sp(2, 'Title', sl.title, SH / 2 - 700000, 1400000, 4400, true);
    else {
      body = sp(2, 'Title', sl.title, M / 2, TH, 2400, true);
      files[`ppt/media/image${n}.png`] = sl.png;
      rels += `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${n}.png"/>`;
      /* the rest of the caption stands under the picture; a long one in smaller letters */
      const rows = (chars: number) => (sl.note ? sl.note.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / chars)), 0) : 0);
      const big = rows(110) <= 6, NH = sl.note ? Math.min(SH * 0.45, (big ? rows(110) * 270000 : rows(150) * 200000) + 100000) : 0;
      if (sl.note) body += sp(4, 'Note', sl.note, Math.round(SH - M / 2 - NH), Math.round(NH), big ? 1600 : 1200, false);
      const aw = SW - 2 * M, ah = SH - TH - M * (sl.note ? 1.1 : 1.5) - NH, k = Math.min(aw / sl.w!, ah / sl.h!);
      const cx = Math.round(sl.w! * k), cy = Math.round(sl.h! * k);
      body += `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
        + `<p:spPr><a:xfrm><a:off x="${Math.round((SW - cx) / 2)}" y="${Math.round(TH + M / 2 + (ah - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    files[`ppt/slides/slide${n}.xml`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`);
    slides.push(`<p:sldId id="${255 + n}" r:id="rIdS${n}"/>`);
  });
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
    + `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`
    + `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`
    + all.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') + `</Types>`);
  files['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'officeDocument', 'ppt/presentation.xml')}</Relationships>`);
  files['ppt/presentation.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.join('')}</p:sldIdLst><p:sldSz cx="${SW}" cy="${SH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  files['ppt/_rels/presentation.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rIdM', 'slideMaster', 'slideMasters/slideMaster1.xml')}${rel('rIdT', 'theme', 'theme/theme1.xml')}${all.map((_, i) => rel(`rIdS${i + 1}`, 'slide', `slides/slide${i + 1}.xml`)).join('')}</Relationships>`);
  const tree = `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>`;
  files['ppt/slideMasters/slideMaster1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">${tree}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')}${rel('rId2', 'theme', '../theme/theme1.xml')}</Relationships>`);
  files['ppt/slideLayouts/slideLayout1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">${tree}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')}</Relationships>`);
  const clr = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
  files['ppt/theme/theme1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="SceneBrick"><a:themeElements><a:clrScheme name="SceneBrick">${clr('dk1', '161824')}${clr('lt1', 'FFFFFF')}${clr('dk2', '1D1F29')}${clr('lt2', 'EEF0F5')}${clr('accent1', '6B70E0')}${clr('accent2', '30A46C')}${clr('accent3', 'E5484D')}${clr('accent4', 'F2A33A')}${clr('accent5', '3E63DD')}${clr('accent6', '888780')}${clr('hlink', '3E63DD')}${clr('folHlink', '6B70E0')}</a:clrScheme>`
    + `<a:fontScheme name="SceneBrick"><a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>`
    + `<a:fmtScheme name="SceneBrick"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`);
  return zipAsync(files, 6);
}

// ------------------------------------------------------------------ evidence manifest
export interface Listed { label: string; file: string; caption: string; created: number; sha256: string; w: number; h: number; protected?: boolean; edited?: boolean; shot?: { taken: number } | null; bytes: Uint8Array }
type Line = { at: number; action: string; file: string; sha256: string; before: string };
/** The original an edited copy was made of, by the history: back through the saves of the copy to the first one. */
export function copyOf(it: { sha256: string; edited?: boolean }, hist: Line[]): { file: string; made: number; last: number } | null {
  if (!it.edited || !it.sha256) return null;
  let sha = it.sha256, last = 0;
  for (const h of [...hist].reverse()) {
    if (h.sha256 !== sha) continue;
    if (h.action === 'edited copy of') return { file: h.file, made: h.at, last: last || h.at };
    if (h.action === 'edited copy updated') { last ||= h.at; sha = h.before; }
  }
  return null;
}
/** When it was captured; for one brought in from elsewhere only when it was added is known. */
export const whenOf = (it: { created: number; edited?: boolean; shot?: { taken: number } | null }) =>
  (it.shot?.taken ? `taken ${zoned(it.shot.taken)}` : `${it.edited ? 'saved' : 'added'} ${zoned(it.created)}${it.edited ? '' : ' (when it was taken is not known)'}`);

/** Each picture's recorded SHA-256 next to the hash of the file as it is now: a picture changed outside SceneBrick
 *  shows `match: false`; one without a recorded hash (put in by hand) `match: null`. The second value counts those.
 *  `clean` takes private details out of the names; `total`: how many pictures the collection has. */
export async function manifest(collection: string, evidence: boolean, pics: Listed[], total: number, hist: Line[], clean: (t: string) => string): Promise<[Uint8Array, number]> {
  const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');
  const pictures = [];
  let bad = 0;
  for (const s of pics) {
    const now = await hex(s.bytes), of = copyOf(s, hist);
    const match = s.sha256 ? s.sha256 === now : null;
    if (match === false) bad++;
    pictures.push({ label: clean(s.label), file: cleanName(s.file, clean), kind: s.edited ? 'edited copy' : s.protected ? 'original' : 'picture', ...(s.edited ? { edited_copy_of: of ? cleanName(of.file, clean) : 'not recorded' } : {}),
      taken: s.shot?.taken ? zoned(s.shot.taken) : null, added: zoned(s.created), width: s.w, height: s.h, sha256_recorded: s.sha256 || null, sha256_now: now, match, caption: s.caption || undefined });
  }
  const out = total - pics.length;
  return [strToU8(JSON.stringify({ app: 'SceneBrick', made: zoned(Date.now()), collection: clean(collection), mode: evidence ? 'evidence' : 'creative',
    pictures_in_collection: total, pictures_listed: pics.length, ...(out > 0 ? { not_listed: `${out} picture${out === 1 ? '' : 's'} of this collection ${out === 1 ? 'is' : 'are'} not in this list.` } : {}),
    hashes: 'SHA-256 of the files in the collection: as recorded, and as they are now. "taken": null means the capture time is not known. An edited copy has the SHA-256 of its last save. Exported copies (Word, PDF, pictures) are re-drawn without metadata, so their own hashes differ.',
    pictures }, null, 2)), bad];
}

// ------------------------------------------------------------------ compare
/** Lines only in the first text, and lines only in the second. */
export function textDiff(a: string, b: string): { gone: string[]; added: string[] } {
  const la = a.split('\n').map(s => s.trim()).filter(Boolean), lb = b.split('\n').map(s => s.trim()).filter(Boolean);
  const sa = new Set(la), sb = new Set(lb);
  return { gone: la.filter(l => !sb.has(l)), added: lb.filter(l => !sa.has(l)) };
}

// ------------------------------------------------------------------ tables from pictures
/** Words to tab-separated rows. Rows go by height on the picture (a table is often read column by column); the columns are
 *  those of the rows with the usual number of cells, and a row with fewer puts each cell under the column it stands in. */
export function wordsToTsv(words: Word[]): string {
  const rows = toRows(words).map(r => r.cells);
  const often = new Map<number, number>();
  for (const r of rows) if (r.length > 1) often.set(r.length, (often.get(r.length) ?? 0) + 1);
  const usual = [...often].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 1;
  /* the heading names every column, also one that is mostly empty below it */
  const n = Math.max(usual, rows.find(r => r.length > 1)?.length ?? 1);
  const full = rows.filter(r => r.length === n);
  const cols = Array.from({ length: n }, (_, i) => ({ x: Math.min(...full.map(r => r[i].x)), x2: Math.max(...full.map(r => r[i].x + r[i].w)) }));
  const far = (c: { x: number; w: number }, k: { x: number; x2: number }) => Math.max(0, k.x - (c.x + c.w), c.x - k.x2) || Math.abs(c.x + c.w / 2 - (k.x + k.x2) / 2) / 1e4;
  return rows.map(r => {
    const out = cols.map(() => '');
    r.forEach((c, i) => {
      let k = i;
      if (r.length !== n) { k = 0; cols.forEach((q, j) => { if (far(c, q) < far(c, cols[k])) k = j; }); }
      out[k] = out[k] ? `${out[k]} ${c.s}` : c.s;
    });
    return out.join('\t');
  }).join('\n');
}

// ------------------------------------------------------------------ colour
/** The main colours of a picture (up to n), most common first. */
export function palette(data: Uint8ClampedArray, n = 8): string[] {
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3] < 128) continue;
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const hex = (k: number) => '#' + [(k >> 8) & 15, (k >> 4) & 15, k & 15].map(v => (v * 17).toString(16).padStart(2, '0')).join('');
  const out: string[] = [];
  for (const [k] of [...counts].sort((a, b) => b[1] - a[1])) {
    const h = hex(k);
    const far = out.every(o => colourDistance(o, h) > 60);
    if (far) out.push(h);
    if (out.length >= n) break;
  }
  return out;
}
const rgb = (h: string) => { const v = parseInt(h.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; };
const colourDistance = (a: string, b: string) => { const [p, q] = [rgb(a), rgb(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
/** WCAG contrast ratio between two colours (1 to 21). 4.5 passes for normal text, 3 for large text. */
export function contrast(a: string, b: string): number {
  const lum = (h: string) => { const [r, g, bl] = rgb(h).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Makes a plain background clear: colours like the corners' that touch the edge become transparent. Not AI: it
 *  works for screenshots, logos and product shots on a flat colour, not for photos. */
export function removePlainBackground(img: ImageData, tolerance = 40): number {
  const { width: W, height: H, data: d } = img;
  const seen = new Uint8Array(W * H);
  const corners = [0, W - 1, (H - 1) * W, H * W - 1];
  let cleared = 0;
  const tol = tolerance * tolerance * 3;
  for (const c0 of corners) {
    const r = d[c0 * 4], g = d[c0 * 4 + 1], b = d[c0 * 4 + 2];
    const stack = [c0];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p]) continue;
      const k = p * 4, dr = d[k] - r, dg = d[k + 1] - g, db = d[k + 2] - b;
      if (dr * dr + dg * dg + db * db > tol) continue;
      seen[p] = 1; d[k + 3] = 0; cleared++;
      const x = p % W, y = (p - x) / W;
      if (x > 0) stack.push(p - 1); if (x < W - 1) stack.push(p + 1); if (y > 0) stack.push(p - W); if (y < H - 1) stack.push(p + W);
    }
  }
  return cleared;
}
