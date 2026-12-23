// Review and share: every picture is looked over before anything leaves. Private details are found and covered, the
// person adds or uncovers, and the package is made from flattened copies, then read once more as it will leave.
// Each review starts from nothing ticked, so a changed picture or mask is always looked at again.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { blobUrl, dialog, esc } from '../ui/dom';
import { covered, type Box } from '../core/compare';
import { REPORT_CSS, buildPackage, FIELDS, hidesOf, isOpen, leaks, privateTyped, openKey, ownTerms, report, reportBody, reportPages, secrets, toHide, type Comparison, type Hide, type Incident, type Report } from '../core/incident';
import { onClose } from '../studio/workspace';
import { bare, common, forms, places } from '../core/match';
import { keepText, svgPoint, wordsIn } from './compare';
import { finger, wireFinger } from './incident';
import { toPdf } from '../core/export';
import { saveSettings, settings } from '../studio/studio';
import { takenAt } from '../core/find';
import { flatten } from '../core/pair';
import { twoByTwo, type Word } from '../core/ocr';

interface Pic { it: Item; png: Uint8Array; url: string; w: number; h: number; words: Word[]; qr: (Box & { text?: string })[]; /** found only in the last look */ late: Hide[]; ok: boolean }

/** Whether every word of `h` was read in that place before. */
function readBefore(h: Hide, words: Word[]): boolean {
  const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const there = flat(words.filter(w => covered(w, h) > 0.6).map(w => w.s).join('')), now = flat(h.text);
  return !!now && there.includes(now);
}

/** Shows the review in `box`; resolves when the person closes it. `comparisons`: those still
 *  true of the pictures as they are. */
export async function shareView(box: HTMLElement, coll: string, inc: Incident, comparisons: Comparison[], item: (file: string) => Item, gone: () => boolean, save: () => Promise<unknown>): Promise<void> {
  const { findQr } = await import('../core/qr');
  const pics: Pic[] = [];
  const wait = (t: string, n: number, all: number) => { box.innerHTML = `<div class="page"><h1>Review and share</h1><p class="sub">${esc(t)} ${n} of ${all}…</p><div class="bar" style="width:240px"><i style="width:${(n / all) * 100}%"></i></div></div>`; };
  const urls: string[] = [], free = () => urls.forEach(u => URL.revokeObjectURL(u));
  try {
    let begun = 0;
    const got = await twoByTwo(inc.shots, async (s): Promise<Pic | null> => {
      if (gone()) return null;
      wait('Looking for private details in picture', ++begun, inc.shots.length);
      const it = item(s.file), png = await api.read(coll, s.file);
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', png as BufferSource))].map(v => v.toString(16).padStart(2, '0')).join('');
      if (it.sha256 && sha !== it.sha256) throw new Error(`${it.label} was changed outside SceneBrick, so it can't be shared as it was taken.`);
      const words = await wordsIn(png, true);
      void keepText(coll, it, words);
      const bmp = await createImageBitmap(new Blob([png as BlobPart]));
      try { const qr = await findQr(bmp), p = { it, png, url: blobUrl(png), w: bmp.width, h: bmp.height, words, qr, late: [], ok: false }; urls.push(p.url); return p; } finally { bmp.close(); }
    });
    if (gone()) return;
    pics.push(...got.filter((p): p is Pic => !!p));
    let cur = 0, found: Hide[][] = [];
    /* this incident's words, and the ones from Settings */
    const own = () => ownTerms(`${inc.terms}\n${settings.mcp_words ?? ''}`);
    const allTerms = () => [...new Set(`${settings.mcp_words ?? ''}\n${inc.terms}`.split('\n').map(t => t.trim()).filter(Boolean))].join('\n');
    const look = () => { found = toHide(pics.map(p => p.words), pics.map(p => p.qr), own()).map((h, i) => [...h, ...pics[i].late]); };
    look();
    const open = (i: number, h: Hide) => isOpen(h, inc.shots[i].shown);
    const hides = (i: number): Hide[] => hidesOf(found[i], inc.shots[i]);
    const secret = () => secrets(pics.map(p => p.words), found, inc.shots, own());

    await new Promise<void>(resolve => {
      /* left by the side bar: the review ends, and lets go of the pictures */
      onClose(() => { dropOut(); resolve(); });
      let out: Report | null = null, outUrls: string[] = [], working = '', adding: Box | null = null, pdf = true, since = 0;
      /* what was hidden in the words the person typed: shown again one by one */
      const told = new Set<string>();
      let write: (() => Report) | null = null, typed: string[] = [];
      const dropOut = () => { outUrls.forEach(URL.revokeObjectURL); outUrls = []; out = null; };
      const canvas = () => { const p = pics[cur]; return `<svg class="cx-pic sh-pic" viewBox="0 0 ${p.w} ${p.h}"><image href="${p.url}" width="${p.w}" height="${p.h}"/>${found[cur].map((h, k) => `<rect class="sh-h ${open(cur, h) ? 'open' : ''}" data-h="${k}" x="${h.x}" y="${h.y}" width="${h.w}" height="${h.h}"/>`).join('')}${inc.shots[cur].masks.map(m => `<rect class="sh-h" x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}"/>`).join('')}</svg>`; };
      /* text covered by hand here that can still be read in another picture: said, and covered there with one click */
      const left = () => {
        const mine = pics[cur].words.filter(w => bare(w.s).length >= 2 && !common(w.s) && inc.shots[cur].masks.some(m => covered(w, m) > 0.3)).map(w => w.s);
        return pics.flatMap((p, i) => (i === cur ? [] : p.words.filter(w => places(w.s, mine).length && !hides(i).some(h => covered(w, h) > 0.5)).map(w => ({ i, w }))));
      };
      const elsewhere = () => { const l = left(); return l.length ? `<div class="warn"><span>Still readable in picture ${[...new Set(l.map(x => x.i + 1))].join(', ')}</span><button class="btn" data-a="too">Hide there too</button></div>` : ''; };
      const side = () => {
        const seen = new Set<string>();
        const rows = found[cur].filter(h => { const k = openKey(h); return !seen.has(k) && !!seen.add(k); });
        const m = inc.shots[cur].masks.length;
        return `<h3>Hidden in this picture</h3>${rows.length ? `<ul>${rows.map(h => `<li><label class="row"><input type="checkbox" data-t="${esc(openKey(h))}" ${open(cur, h) ? '' : 'checked'} ${h.by === 'own' ? 'disabled' : ''}><code>${esc(h.says ? h.says.slice(0, 80) : h.text)}</code></label></li>`).join('')}</ul>` : '<p class="sub">Nothing found. Look for yourself too.</p>'}
          ${m ? `<div class="row"><span>${m} area${m === 1 ? '' : 's'} drawn</span><button class="btn ghost" data-a="unmask">${icons.undo} Undo last</button></div>` : ''}
          ${elsewhere()}
          <p class="sub">Drag on the picture to hide more.</p>
          <label class="col"><span>Always hide these words</span><textarea rows="3" data-terms placeholder="Customer, site… one a line">${esc(allTerms())}</textarea><span class="sub">Also in exports, videos and Settings.</span></label>`;
      };
      const done = () => pics.filter(p => p.ok).length;
      const render = () => {
        since = performance.now();
        if (out) {
          box.innerHTML = `<div class="page sh"><div class="row"><h1 style="margin:0">This is what leaves</h1><span class="spacer"></span><label class="row"><input type="checkbox" data-pdf ${pdf ? 'checked' : ''}> PDF too</label><button class="btn" data-a="review">${icons.prev} Back to the pictures</button><button class="btn primary" data-a="save">${icons.save} Save package</button></div>
            <p class="sub">A zip with this report, the pictures and a list of fingerprints. No originals, file names or folders. Read it through: hiding can miss things.</p>${typed.length ? `<div class="row"><span class="sub" style="margin:0">Hidden in your words:</span>${typed.map(t => `<label class="row chip"><input type="checkbox" data-say="${esc(t)}" ${told.has(t) ? '' : 'checked'}> <code>${esc(t)}</code></label>`).join('')}</div>` : ''}<div class="surface sh-out"><style>${REPORT_CSS}</style><div class="rp">${reportBody(out, i => outUrls[i])}</div></div></div>`;
          return;
        }
        box.innerHTML = `<div class="page sh"><div class="row"><h1 style="margin:0">Review and share</h1><div class="bar" style="width:120px"><i style="width:${(done() / pics.length) * 100}%"></i></div><span class="sub" style="margin:0">${done()} of ${pics.length} checked</span><span class="spacer"></span><button class="btn" data-a="back">${icons.close} Close</button></div>
          <div class="row sh-tabs" role="group" aria-label="Pictures">${pics.map((p, i) => `<button class="chip ${i === cur ? 'on' : ''}" data-p="${i}" aria-pressed="${i === cur}">${p.ok ? icons.check : ''} ${i + 1}</button>`).join('')}</div>
          <div class="sh-two"><div class="sh-stage">${canvas()}</div><aside>${side()}</aside></div>
          <div class="row"><span class="sub" style="margin:0">Detection can miss things. Only you know what is private.</span><span class="spacer"></span><button class="btn primary" data-a="ok">${icons.check} ${done() + (pics[cur].ok ? 0 : 1) >= pics.length ? 'Checked: show the report' : 'Checked: next picture'}</button></div></div>`;
      };
      /* only the picture and its list change: a word being typed keeps its place */
      const part = () => { box.querySelector('.sh-stage')!.innerHTML = canvas(); };
      const undo = () => { pics[cur].ok = false; };

      const make = async () => {
        working = 'Making the report…'; toast(working);
        const { secret: sec, open: may } = secret(), all = pics.map((_, i) => hides(i));
        const marks = pics.map((p): Box[] => comparisons.flatMap(c => c.finds.filter(f => f.state === 'yes' && f.kind === 'value').flatMap(f => [c.a === p.it.file ? f.a : null, c.b === p.it.file ? f.b : null])).filter((x): x is Box => !!x));
        let begun = 0;
        const flats = await twoByTwo(pics, async (p, i) => {
          toast(`Reading picture ${++begun} of ${pics.length} again, as it will leave…`);
          const { png } = await flatten(p.png, all[i], marks[i]);
          /* read as a stranger would: anything still readable is brought back to the person */
          const again = toHide([await wordsIn(png, true)], [[]], sec)[0]
            /* read the first time too, in its place and in full view of its label, and nothing private: a label whose value is
               covered now ("Token:") must not take the next line for it */
            .filter(h => h.by === 'own' || !readBefore(h, p.words))
            .filter(h => !open(i, h) && !found[i].some(k => open(i, k) && covered(h, k) > 0.3) && !all[i].some(k => covered(h, k) > 0.3));
          if (again.length) { p.late.push(...again); p.ok = false; }
          return { png, w: p.w, h: p.h, hides: all[i] };
        });
        if (gone()) return;
        const bad = pics.findIndex(p => !p.ok);
        if (bad >= 0) { cur = bad; look(); render(); return toast('Something private could still be read. It is covered now: please check again.', true); }
        dropOut();
        outUrls = flats.map(f => blobUrl(f.png));
        typed = [...new Set([inc.title, ...FIELDS.map(([k]) => inc[k]), ...inc.shots.map(s => s.note)].flatMap(privateTyped))].filter(t => !places(t, sec).length && !may.includes(bare(t)));
        write = () => report({ ...inc, comparisons }, f => takenAt(item(f)), flats, sec, [...may, ...[...told].flatMap(forms).map(bare)]);
        out = write();
        render(); box.closest('main')?.scrollTo(0, 0);
      };
      const finish = async () => {
        toast('Saving…');
        const { secret: sec } = secret();
        const { zip, fingerprint } = await buildPackage(out!, sec, pdf ? () => {
          const w = reportPages(out!);
          return toPdf(out!.pictures.map((p, i) => ({ label: '', caption: w.captions[i], created: 0, sha256: '', w: p.w, h: p.h, cursor: null, bytes: p.png })), { title: out!.title, template: 'case', captions: true, rings: false, numbered: false, words: w }, api.systemFont);
        } : undefined);
        /* the page was left meanwhile: nothing is saved behind the person's back */
        if (gone()) return;
        /* taking signs out of the title can bring a hidden name back together, so the name is looked at as it will be */
        const name = out!.title.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
        const path = await api.saveFile(zip, `${name && !leaks([name], sec) ? name : 'Incident'} report.zip`);
        if (!path) return toast('Not saved');
        const shown = dialog('Package saved', `<p style="margin:0">${esc(path.split(/[\\/]/).pop()!)} opens on any PC, offline. Send it like any file.</p><details style="margin-top:10px"><summary>Prove it was not changed on the way</summary>${finger(fingerprint)}<p class="sub" style="margin:0">Send this fingerprint another way, such as in a call. It is the SHA-256 of manifest.json in the zip.</p></details>`, [['show', 'Show in folder'], ['ok', 'OK', 'primary']]);
        wireFinger(fingerprint);
        if ((await shown)?.value === 'show') await api.showSaved();
      };

      box.addEventListener('pointerdown', e => {
        const svg = (e.target as Element).closest<SVGSVGElement>('.sh-pic');
        if (!svg || e.button || working) return;
        e.preventDefault();
        const from = svgPoint(svg, e), hit = (e.target as Element).closest<SVGElement>('[data-h]')?.dataset.h;
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); r.setAttribute('class', 'sh-h'); svg.append(r); svg.setPointerCapture(e.pointerId);
        adding = { ...from, w: 0, h: 0 };
        const move = (ev: PointerEvent) => { const p = svgPoint(svg, ev); adding = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }; for (const [k, n] of [['x', adding.x], ['y', adding.y], ['width', adding.w], ['height', adding.h]] as const) r.setAttribute(k, String(n)); };
        const end = () => {
          svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', end); svg.removeEventListener('pointercancel', end); r.remove();
          const m = adding; adding = null;
          if (m && m.w >= 4 && m.h >= 4) inc.shots[cur].masks.push(m);
          else if (hit !== undefined) { const h = found[cur][Number(hit)]; if (h.by === 'own') return; flip(openKey(h)); }
          else return;
          undo(); render(); void save();
        };
        svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
      });
      const flip = (t: string) => { const s = inc.shots[cur]; s.shown = s.shown.includes(t) ? s.shown.filter(x => x !== t) : [...s.shown, t]; };
      /* one list for the whole app: an export hides the same words */
      box.addEventListener('change', e => { const t = e.target as HTMLTextAreaElement; if (t.matches('[data-terms]')) void saveSettings({ mcp_words: t.value }).then(() => { look(); part(); }, err => toast(errText(err), true)); });
      box.addEventListener('change', e => { const t = (e.target as HTMLInputElement).dataset.say; if (t === undefined || !write) return; if (told.has(t)) told.delete(t); else told.add(t); out = write(); render(); box.querySelector<HTMLElement>(`[data-say="${CSS.escape(t)}"]`)?.focus(); });
      box.addEventListener('change', e => { if ((e.target as HTMLElement).matches('[data-pdf]')) { pdf = (e.target as HTMLInputElement).checked; return; } const t = (e.target as HTMLInputElement).dataset.t; if (t === undefined) return; flip(t); undo(); render(); box.querySelector<HTMLElement>(`[data-t="${CSS.escape(t)}"]`)?.focus(); void save(); });
      box.addEventListener('input', e => {
        const t = e.target as HTMLTextAreaElement;
        if (!t.matches('[data-terms]')) return;
        /* a new word can be in any picture, so all of them are looked at again */
        inc.terms = t.value; look(); pics.forEach(p => { p.ok = false; }); part(); void save();
      });
      box.addEventListener('click', async e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button'), a = b?.dataset.a;
        if (!b || working) return;
        if (b.dataset.p) { cur = Number(b.dataset.p); return render(); }
        if (a === 'back') { dropOut(); return resolve(); }
        if (a === 'review') { dropOut(); return render(); }
        if (a === 'too') { for (const { i, w } of left()) { inc.shots[i].masks.push({ x: w.x - 3, y: w.y - 3, w: w.w + 6, h: w.h + 6 }); pics[i].ok = false; } render(); return void save(); }
        if (a === 'unmask') { inc.shots[cur].masks.pop(); undo(); render(); return void save(); }
        try {
          if (a === 'ok') {
            /* a double click must not tick the next picture, which was never looked at */
            if (e.detail > 1 || performance.now() - since < 250) return;
            pics[cur].ok = true;
            /* the covers were seen on the picture as it is now: they count for AI apps too */
            if (inc.shots[cur].sha !== pics[cur].it.sha256) { inc.shots[cur].sha = pics[cur].it.sha256; void save(); }
            const next = pics.findIndex(p => !p.ok);
            if (next >= 0) { cur = next; return render(); }
            await make();
          }
          if (a === 'save') { working = 'Saving…'; await finish(); }
        } catch (err) { toast(errText(err), true); } finally { working = ''; }
      });
      render();
    });
  } finally { free(); }
}
