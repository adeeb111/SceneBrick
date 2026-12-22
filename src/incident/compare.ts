// Compare: two pictures with every change listed and tied to its place in both. Values read clearly are ticked; the
// rest wait for the person. Areas that always change (a clock) can be ignored, and what is ignored always shows.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { esc, blobUrl, dialog, keepFocus, trackDialog, trapTab, when } from '../ui/dom';
import { settings } from '../studio/studio';
import { align, compare, type Box, type Pixels, type Result, type Shift } from '../core/compare';
import type { Change, Comparison } from '../core/incident';
import { takenAt } from '../core/find';
import type { Word } from '../core/ocr';

/** A picture's words, read once while Studio is open (by fingerprint; pictures without one are read each time). */
const read = new Map<string, Word[]>();
export async function wordsIn(png: Uint8Array, sha: string): Promise<Word[]> {
  const k = sha && `${sha} ${settings.ocr_lang}`, had = k ? read.get(k) : undefined;
  if (had) return had;
  const { readWords } = await import('../core/ocr');
  const bmp = await createImageBitmap(new Blob([png as BlobPart]));
  try {
    const w = await readWords(bmp, settings.ocr_lang || 'eng', 0);
    if (k) { read.set(k, w); if (read.size > 40) read.delete(read.keys().next().value!); }
    return w;
  } finally { bmp.close(); }
}

async function pixels(png: Uint8Array, as?: { w: number; h: number }): Promise<Pixels> {
  const bmp = await createImageBitmap(new Blob([png as BlobPart]));
  const w = as?.w ?? bmp.width, h = as?.h ?? bmp.height;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h); bmp.close();
  return { data: g.getImageData(0, 0, w, h).data, w, h };
}

const rect = (b: Box | null | undefined, cls: string, i = '', pad = 0) => (b ? `<rect class="${cls}" ${i} x="${b.x - pad}" y="${b.y - pad}" width="${b.w + 2 * pad}" height="${b.h + 2 * pad}"/>` : '');
/** Where the mouse is in a picture drawn as an SVG, in picture pixels. */
export function svgPoint(svg: SVGSVGElement, e: MouseEvent): { x: number; y: number } {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse()), v = svg.viewBox.baseVal;
  return { x: Math.max(0, Math.min(v.width, p.x)), y: Math.max(0, Math.min(v.height, p.y)) };
}

type Mode = 'side' | 'slider' | 'over' | 'diff';
const MODES: [Mode, string][] = [['side', 'Side by side'], ['slider', 'Slider'], ['over', 'Overlay'], ['diff', 'Changes']];

/** Opens Compare. `add` stores the comparison and says whether it did: until then Compare stays open, so nothing checked
 *  or corrected is lost to a cancelled question. `before`: an earlier comparison of the same pictures, to go on from. */
export async function compareView(name: string, two: Item[], add: (c: Comparison) => Promise<boolean>, before?: Comparison): Promise<void> {
  if (two.length !== 2) return;
  /* the page left while the pictures load: Compare must not open over the next one */
  let left = false;
  const waiting = trackDialog(() => { left = true; });
  try { await open(name, two, add, before, () => left, waiting); } finally { waiting(); }
}

async function open(name: string, two: Item[], add: (c: Comparison) => Promise<boolean>, before: Comparison | undefined, left: () => boolean, ready: () => void): Promise<void> {
  const [a, b] = [...two].sort((x, y) => takenAt(x) - takenAt(y));
  const [ba, bb] = [await api.read(name, a.file), await api.read(name, b.file)];
  const pa = await pixels(ba), own = await pixels(bb);
  /* the same shape at another size (another display scale) is brought to the first one's size */
  const shape = Math.abs(pa.w / pa.h - own.w / own.h) < 0.01, scaled = shape && pa.w !== own.w;
  const pb = scaled ? await pixels(bb, pa) : own;
  if (left()) return;
  const kx = pb.w / own.w, ky = pb.h / own.h;
  const ua = blobUrl(ba), ub = blobUrl(bb);
  let ud = '', mode: Mode = 'side', pick = '', ignoring = false, show = true, slide = 50, drawing = false;
  let wa: Word[] | null = null, wb: Word[] | null = null, reading = 'Reading the text…';
  /* what was answered before counts only for the same two pictures */
  const old = before && before.a === a.file && before.b === b.file && before.sa === a.sha256 && before.sb === b.sha256 ? before : null;
  let by: Shift | undefined = old?.by ?? undefined;
  const masks: Box[] = [...old?.masks ?? []];
  let res!: Result;
  /* worked out once: it does not depend on what is ignored or read */
  const auto = shape ? align(pa, pb) : { x: 0, y: 0 };
  let finds: Change[] = [];
  /* an answer already given to a change stays with it when the comparison is made again */
  const said = new Map((old?.finds ?? []).filter(f => f.key).map(f => [f.key, f]));
  const redo = () => {
    for (const f of finds) said.set(f.key, f);
    res = compare(pa, pb, wa, wb, masks, by ?? auto, shape);
    finds = res.finds.map(f => {
      const w = said.get(f.key);
      return w ? { ...f, state: w.state, edited: w.edited, ...(w.edited ? { label: w.label, before: w.before, after: w.after } : {}) } : { ...f, state: f.sure ? 'yes' : 'ask' };
    });
    URL.revokeObjectURL(ud); ud = '';
  };
  redo();
  const back = document.activeElement as HTMLElement | null;
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `<div class="cx" role="dialog" aria-modal="true" aria-label="Compare"><div class="row cx-head"></div><div class="cx-stage"></div><aside class="cx-list"></aside><div class="row cx-foot"></div></div>`;
  ready();
  document.body.append(v);
  const at = (s: string) => v.querySelector<HTMLElement>(s)!;

  const head = () => {
    const pct = 100 * res.share;
    at('.cx-head').innerHTML = `<b title="${esc(when(takenAt(a)))}">${esc(a.label)}</b> → <b title="${esc(when(takenAt(b)))}">${esc(b.label)}</b>
      <div class="bar" style="width:90px"><i style="width:${Math.min(100, Math.max(pct ? 2 : 0, pct))}%"></i></div><span class="sub">${pct && pct < 0.01 ? 'under 0.01' : pct.toFixed(2)}% changed</span>
      <span class="spacer"></span><div class="seg">${MODES.map(([m, l]) => `<button data-m="${m}" aria-pressed="${m === mode}" ${shape || m === 'side' ? '' : 'disabled'}>${l}</button>`).join('')}</div>
      <button class="btn ghost" data-v="close" aria-label="Close">${icons.close}</button>`;
  };
  const stage = async () => {
    const marks = (side: 'a' | 'b') => finds.filter(f => f.state !== 'no').map(f => rect(side === 'a' ? f.a : f.b, `cx-r ${f.kind} ${f.id === pick ? 'on' : ''}`, `data-f="${f.id}"`, pa.w / 160)).join('');
    const ig = show ? masks.map((m, i) => rect(m, 'cx-m', `data-g="${i}"`)).join('') : '';
    const one = (inner: string) => `<svg class="cx-pic" viewBox="0 0 ${pa.w} ${pa.h}" data-s="a">${inner}</svg>`;
    const A = `<image href="${ua}" width="${pa.w}" height="${pa.h}"/>`, B = `<image href="${ub}" x="${-res.by.x}" y="${-res.by.y}" width="${pb.w}" height="${pb.h}" preserveAspectRatio="none"/>`;
    if (mode === 'diff' && !ud) ud = blobUrl(await diffPng());
    /* an area being drawn is not taken away under the mouse: the picture is redrawn when it is done */
    if (!v.isConnected || drawing) return;
    const toA = `<g transform="translate(${-res.by.x} ${-res.by.y})">${marks('b')}</g>`;
    at('.cx-stage').innerHTML = mode === 'side'
      ? `<figure>${one(A + marks('a') + ig)}<figcaption>${esc(a.label)} · ${esc(when(takenAt(a)))}</figcaption></figure>
         <figure><svg class="cx-pic" viewBox="0 0 ${pb.w} ${pb.h}" data-s="b"><image href="${ub}" width="${pb.w}" height="${pb.h}" preserveAspectRatio="none"/>${marks('b')}</svg><figcaption>${esc(b.label)} · ${esc(when(takenAt(b)))}</figcaption></figure>`
      : mode === 'slider' ? `<figure>${one(`${A}<clipPath id="cx-clip"><rect width="${pa.w * slide / 100}" height="${pa.h}"/></clipPath><g clip-path="url(#cx-clip)">${B}</g>${ig}`)}<input type="range" min="0" max="100" value="${slide}" aria-label="Slider"></figure>`
      : mode === 'over' ? `<figure>${one(`${A}<g opacity="${slide / 100}">${B}</g>${ig}`)}<input type="range" min="0" max="100" value="${slide}" aria-label="How much of the second picture"></figure>`
      : `<figure>${one(`<image href="${ud}" width="${pa.w}" height="${pa.h}"/>${toA}${ig}`)}</figure>`;
  };
  /* the first picture in grey, changed pixels in red, pixels not compared hatched */
  const diffPng = async (): Promise<Uint8Array> => {
    const out = new ImageData(pa.w, pa.h), d = pa.data;
    for (let p = 0, i = 0; p < res.map.length; p++, i += 4) {
      const grey = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) * 0.35 + 165;
      if (res.map[p] === 1) { out.data[i] = 229; out.data[i + 1] = 72; out.data[i + 2] = 77; }
      else out.data[i] = out.data[i + 1] = out.data[i + 2] = res.map[p] === 2 && ((p % pa.w) + Math.floor(p / pa.w)) % 12 < 2 ? 120 : grey;
      out.data[i + 3] = 255;
    }
    const c = new OffscreenCanvas(pa.w, pa.h); c.getContext('2d')!.putImageData(out, 0, 0);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  };
  const item = (f: Change) => {
    const name = f.kind === 'area' ? 'Another area changed' : [f.label, f.column].filter(Boolean).join(' · ') || (!f.after ? 'Line gone' : !f.before ? 'New line' : 'Text changed');
    return `<li class="cx-f ${f.state} ${f.id === pick ? 'on' : ''}" data-f="${f.id}"><button class="cx-go" data-go="${f.id}"><b>${esc(name)}</b>${f.kind === 'value' ? `<span class="cx-v"><s>${esc(f.before || '(nothing)')}</s> → <strong>${esc(f.after || '(nothing)')}</strong></span>` : ''}
      ${f.state === 'ask' && f.kind === 'value' ? '<span class="cx-ask">Not read clearly. Is this right?</span>' : ''}</button>
      <div class="row">${f.kind === 'value' ? `<button class="btn ghost ${f.state === 'yes' ? 'on' : ''}" data-yes="${f.id}" aria-pressed="${f.state === 'yes'}" aria-label="Right" title="Right">${icons.check}</button><button class="btn ghost" data-fix="${f.id}" aria-label="Correct the text" title="Correct the text">${icons.edit}</button>` : ''}
      <button class="btn ghost ${f.state === 'no' ? 'on' : ''}" data-no="${f.id}" aria-pressed="${f.state === 'no'}" aria-label="Not a change" title="Not a change">${icons.close}</button></div></li>`;
  };
  const list = () => {
    const ask = finds.filter(f => f.state === 'ask' && f.kind === 'value').length, vals = finds.filter(f => f.kind === 'value'), rest = finds.filter(f => f.kind === 'area');
    at('.cx-list').innerHTML = `${res.doubt ? `<div class="warn">${esc(res.doubt)}</div>` : ''}
      ${reading ? `<p class="sub cx-wait">${esc(reading)}</p>` : `<h3>Text ${ask ? `<span class="chip">${ask} to check</span>` : ''}</h3>${vals.length ? `<ul>${vals.map(item).join('')}</ul>` : '<p class="sub">No text changed.</p>'}`}
      ${rest.length ? `<h3>Other areas</h3><ul>${rest.map(item).join('')}</ul>${res.more ? `<p class="sub">And ${res.more} smaller. See Changes.</p>` : ''}` : ''}`;
  };
  const foot = () => {
    const pct = 100 * res.ignored;
    at('.cx-foot').innerHTML = `<button class="btn ${ignoring ? 'on' : ''}" data-v="ignore" aria-pressed="${ignoring}" ${shape ? '' : 'disabled'}>${icons.redact} Ignore an area</button>
      ${masks.length ? `<button class="btn ghost" data-v="show" aria-pressed="${show}">${show ? 'Hide' : 'Show'} ignored</button><div class="bar" style="width:60px"><i style="width:${Math.min(100, pct)}%"></i></div><span class="sub">${pct.toFixed(1)}% ignored</span><button class="btn ghost" data-v="clear">Clear</button>` : ''}
      <span class="sub">${ignoring ? 'Drag over a clock or anything that always changes.' : scaled ? 'Brought to the same size.' : ''}</span>
      ${shape ? `<span class="row cx-by" role="group" aria-label="Line up"><span class="sub">Lined up ${res.by.x}, ${res.by.y}</span>${[['-1,0', '←', 'left'], ['1,0', '→', 'right'], ['0,-1', '↑', 'up'], ['0,1', '↓', 'down']].map(([d, s, l]) => `<button class="btn ghost" data-by="${d}" aria-label="Move the second picture ${l}">${s}</button>`).join('')}${by ? '<button class="btn ghost" data-v="auto">Automatic</button>' : ''}</span>` : ''}
      <span class="spacer"></span><button class="btn primary" data-v="add" ${reading ? 'disabled' : ''}>${icons.plus} Add to incident</button>`;
  };
  /* pictures much taller than the window are shown at a readable width and scrolled */
  at('.cx-stage').classList.toggle('tall', pa.h / pa.w > 1.6);
  const parts = () => keepFocus(v, () => { head(); list(); foot(); });
  const all = () => { parts(); return stage(); };
  const toPick = () => at('.cx-stage.tall .cx-r.on')?.scrollIntoView({ block: 'center' });
  await all();
  at('[data-v="close"]').focus();

  return new Promise(resolve => {
    /* being stored: the question for its name may be a moment away */
    let adding = false;
    const close = (stay = true) => {
      [ua, ub, ud].forEach(URL.revokeObjectURL); v.remove(); removeEventListener('keydown', keys, true); untrack();
      /* back to the Compare button, so the keyboard keeps its place */
      if (stay && back?.isConnected) back.focus();
      resolve();
    };
    const untrack = trackDialog(() => close(false));
    const keys = (e: KeyboardEvent) => {
      /* a question on top (correcting a text) answers its own keys */
      if (document.querySelector('.dlg-back') || adding) return;
      if (e.key === 'Escape') { e.preventDefault(); if (ignoring) { ignoring = false; keepFocus(v, foot); } else close(); } else trapTab(v, e);
    };
    addEventListener('keydown', keys, true);
    v.addEventListener('input', e => {
      const t = e.target as HTMLInputElement;
      if (t.type !== 'range') return;
      slide = Number(t.value);
      /* only the part that follows the slider changes */
      if (mode === 'slider') at('#cx-clip rect').setAttribute('width', String(pa.w * slide / 100)); else at('.cx-pic g').setAttribute('opacity', String(slide / 100));
    });
    v.addEventListener('pointerdown', e => {
      const svg = (e.target as Element).closest<SVGSVGElement>('svg.cx-pic[data-s="a"]');
      if (!ignoring || !svg || e.button) return;
      e.preventDefault();
      drawing = true;
      const from = svgPoint(svg, e), r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('class', 'cx-m'); svg.append(r); svg.setPointerCapture(e.pointerId);
      let m: Box = { ...from, w: 0, h: 0 };
      const move = (ev: PointerEvent) => { const p = svgPoint(svg, ev); m = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }; for (const [k, n] of [['x', m.x], ['y', m.y], ['width', m.w], ['height', m.h]] as const) r.setAttribute(k, String(n)); };
      const end = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', end); svg.removeEventListener('pointercancel', end); r.remove(); drawing = false; if (m.w < 4 || m.h < 4) return void stage(); masks.push(m); ignoring = false; show = true; redo(); void all(); };
      svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    });
    v.addEventListener('click', e => {
      const t = e.target as HTMLElement, d = <K extends string>(k: K) => t.closest<HTMLElement>(`[data-${k}]`)?.dataset[k];
      const act = d('v'), m = d('m') as Mode | undefined, mv = d('by');
      const id = d('go') ?? d('yes') ?? d('no') ?? d('fix') ?? (t.closest('.cx-stage') ? d('f') : undefined);
      if (act === 'close') return close();
      if (m) { mode = m; if (m !== 'side') slide = 50; keepFocus(v, head); return void stage(); }
      if (mv) { const [x, y] = mv.split(',').map(Number); by = { x: res.by.x - x, y: res.by.y - y }; redo(); return void all(); }
      if (act === 'auto') { by = undefined; redo(); return void all(); }
      if (act === 'ignore') { ignoring = !ignoring; if (ignoring && mode !== 'side') { mode = 'side'; head(); void stage(); } return keepFocus(v, foot); }
      if (act === 'show') { show = !show; keepFocus(v, foot); return void stage(); }
      if (act === 'clear') { masks.length = 0; redo(); return void all(); }
      if (act === 'add') {
        if (adding) return;
        adding = true;
        void add({ a: a.file, b: b.file, sa: a.sha256, sb: b.sha256, made: Date.now(), share: res.share, ignored: res.ignored, doubt: res.doubt, masks: [...masks], by: by ?? null,
          /* kept in each picture's own pixels */
          finds: finds.map(f => { const o = (x?: Box | null) => (x ? { x: x.x / kx, y: x.y / ky, w: x.w / kx, h: x.h / ky } : null); return { ...f, b: o(f.b), lb: o(f.lb) }; }) }).then(ok => { if (ok && v.isConnected) close(false); }, err => toast(errText(err), true)).finally(() => { adding = false; });
        return;
      }
      const f = finds.find(x => x.id === id);
      if (!f) return;
      pick = f.id;
      if (d('yes')) f.state = f.state === 'yes' ? 'ask' : 'yes';
      if (d('no')) f.state = f.state === 'no' ? 'ask' : 'no';
      const inList = !!t.closest('.cx-list');
      keepFocus(v, list); void stage().then(() => { if (inList) toPick(); });
      if (!inList) at(`.cx-f[data-f="${f.id}"]`)?.scrollIntoView({ block: 'nearest' });
      if (d('fix')) void fix(f).then(ok => { if (ok && v.isConnected) { keepFocus(v, list); void stage(); } });
    });
    void (async () => {
      try {
        const [w1, w2] = await Promise.all([wordsIn(ba, a.sha256), wordsIn(bb, b.sha256)]);
        wa = w1;
        wb = scaled ? w2.map(w => ({ ...w, x: w.x * kx, y: w.y * ky, w: w.w * kx, h: w.h * ky })) : w2;
        reading = '';
        if (v.isConnected) redo();
      } catch (err) { reading = `The text could not be read: ${errText(err)}`; }
      if (!v.isConnected) return;
      /* the change that matters most is shown at once */
      pick ||= (finds.find(f => f.kind === 'value') ?? finds[0])?.id ?? '';
      if (reading) toast(reading, true);
      parts(); await stage(); toPick();
    })();
  });
}

async function fix(f: Change): Promise<boolean> {
  const r = await dialog('Correct the text', `<label class="col">Where<input type="text" name="l" value="${esc(f.label)}"></label><label class="col">Before<input type="text" name="b" value="${esc(f.before)}"></label><label class="col">After<input type="text" name="a" value="${esc(f.after)}"></label>
    <p class="sub" style="margin:0">The pictures stay as they are. The report says it was corrected by hand.</p>`, [['', 'Cancel'], ['ok', 'OK', 'primary']]);
  if (r?.value !== 'ok') return false;
  const g = (n: string) => r.root.querySelector<HTMLInputElement>(`[name="${n}"]`)!.value.trim();
  const now = [g('l'), g('b'), g('a')];
  if (now[0] !== f.label || now[1] !== f.before || now[2] !== f.after) { [f.label, f.before, f.after] = now; f.edited = true; }
  f.state = 'yes';
  return true;
}
