// The Incident page: a problem told with pictures. What was seen, what changed and a guess at the cause stay apart.
// Everything is saved as it is typed, beside the collection. The pictures themselves are never changed here.
import { api, toast, errText, type Item } from '../api';
import { icons } from '../ui/icons';
import { ask, blobUrl, dialog, esc, when } from '../ui/dom';
import { go } from '../studio/studio';
import { onClose } from '../studio/workspace';
import { FIELDS, ROLES, changeText, checkPackage, newIncident, readIncidents, settle, withDrafts, writeIncidents, type Comparison, type Incident, type Role } from '../core/incident';
import { takenAt } from '../core/find';
import { compareView } from './compare';

const KEY = 'Incidents';
/* saves run one after another, so an older one can't land last; and a read waits for them, so it never brings back the
   incidents as they were before the last words typed */
let saving: Promise<unknown> = Promise.resolve();
const store = (coll: string, list: Incident[]): Promise<void> => {
  const json = writeIncidents(list);
  const run = saving.catch(() => undefined).then(async () => { await api.sceneWrite(coll, KEY, json); });
  saving = run;
  return run;
};
export async function incidentsOf(coll: string): Promise<Incident[]> {
  await saving.catch(() => undefined);
  const list = readIncidents(await api.sceneRead(coll, KEY)), drafts = await api.drafts(coll).catch(() => []);
  if (!drafts.length) return list;
  /* drafts from an AI app are taken in here: stored first, let go after, so none is lost in between */
  const all = withDrafts(list, drafts.map(d => d[1]));
  await store(coll, all);
  for (const [id] of drafts) await api.draftDone(coll, id).catch(() => undefined);
  return all;
}

function put(inc: Incident, items: Item[], cmp?: Comparison | null): void {
  for (const it of [...items].sort((x, y) => takenAt(x) - takenAt(y))) {
    if (inc.shots.some(s => (s.num && it.num ? s.num === it.num : s.file === it.file))) continue;
    /* what a picture shows is for the person to say: only two pictures compared come with a start */
    const role: Role = cmp && !inc.shots.length ? 'before' : cmp && inc.shots.length === 1 ? 'problem' : 'other';
    inc.shots.push({ file: it.file, sha: it.sha256, num: it.num, role, note: it.caption.trim(), masks: [], shown: [] });
  }
  if (cmp) inc.comparisons = [...inc.comparisons.filter(c => c.a !== cmp.a || c.b !== cmp.b), cmp];
}

/** Puts pictures (and a comparison of them) into a new incident or one that is still open, and shows it. False: the
 *  person changed their mind, and nothing was stored. */
export async function addToIncident(coll: string, items: Item[], cmp?: Comparison | null): Promise<boolean> {
  const list = await incidentsOf(coll), open = list.filter(i => !i.closed);
  let inc: Incident | undefined;
  if (open.length) {
    const r = await dialog('Add to incident', `<select name="i" style="width:100%" aria-label="Incident">${open.map(i => `<option value="${i.id}">${esc(i.title)}</option>`).join('')}<option value="">New incident…</option></select>`, [['', 'Cancel'], ['ok', 'Add', 'primary']]);
    if (r?.value !== 'ok') return false;
    const id = r.root.querySelector('select')!.value;
    inc = open.find(i => i.id === id);
  }
  if (!inc) {
    const title = await ask('New incident', 'What went wrong, in a few words');
    if (title === null) return false;
    inc = newIncident(title);
    while (list.some(i => i.id === inc!.id)) inc.id += '0';
    list.unshift(inc);
  }
  put(inc, items, cmp);
  await store(coll, list);
  await go('incident', `${coll}/${inc.id}`);
  return true;
}

/** A package someone sent, checked against its own list. */
export async function checkFile(): Promise<void> {
  const f = await new Promise<File | null>(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.zip'; i.onchange = () => res(i.files?.[0] ?? null); i.oncancel = () => res(null); i.click();
  });
  if (!f) return;
  try {
    const c = await checkPackage(new Uint8Array(await f.arrayBuffer()));
    const say = { match: 'Unchanged', changed: 'Changed', missing: 'Missing', extra: 'Added later' };
    const good = c.files.filter(x => x.state === 'match').length;
    const shown = dialog(c.ok ? 'Unchanged since it was made' : 'This package was changed', `<div class="row">${c.ok ? icons.check : icons.lock}<b>${good} of ${c.files.length} files match</b></div><div class="bar" style="width:100%"><i style="width:${c.files.length ? (good / c.files.length) * 100 : 0}%"></i></div>
      ${c.files.filter(x => x.state !== 'match').map(x => `<p style="margin:4px 0">${esc(x.name)}: <b>${say[x.state]}</b></p>`).join('')}
      <p style="margin:4px 0">${esc(c.title)} · ${esc(c.made)}</p>${finger(c.fingerprint)}
      <p class="sub" style="margin:0">Ask the sender for their fingerprint. If it differs, the list was changed too.</p>`, [['ok', 'OK', 'primary']]);
    wireFinger(c.fingerprint);
    await shown;
  } catch (e) { toast(errText(e), true); }
}
export const finger = (fp: string) => `<div class="row">${icons.lock}<span>Fingerprint <code>${fp.slice(0, 16)}</code></span><button class="btn ghost" data-copyfp>${icons.copy} Copy</button></div>`;
export const wireFinger = (fp: string) => document.querySelector('.dlg [data-copyfp]')?.addEventListener('click', () => void navigator.clipboard.writeText(fp).then(() => toast('Fingerprint copied'), e => toast(errText(e), true)));

export async function incident(main: HTMLElement, arg: string): Promise<void> {
  const [coll, id] = arg.split('/');
  const meta = await api.items(coll);
  const list = await incidentsOf(coll);
  const inc = list.find(i => i.id === id) ?? list[0];
  const item = (f: string) => meta.items.find(i => i.file === f && !i.missing);
  /* a picture renamed in Collect has another file name: it is known by its number, or by its fingerprint */
  const moved = !!inc && settle(inc, meta.items);
  if (moved) await store(coll, list).catch(() => undefined);
  const urls = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null, gone = false;
  const now = () => { if (timer) clearTimeout(timer); timer = null; return store(coll, list).catch(e => toast(errText(e), true)); };
  const save = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void now(), 400); };
  onClose(() => { gone = true; if (timer) void now(); urls.forEach(u => URL.revokeObjectURL(u)); });

  if (!inc) {
    main.innerHTML = `<div class="page"><h1>Incidents</h1><div class="surface"><div class="empty">${icons.flag}<p>None in ${esc(coll)} yet. In Collect, pick the pictures and choose Incident.</p><button class="btn primary" data-a="collect">${icons.collect} Pick pictures</button> <button class="btn" data-a="check">${icons.check} Check a package</button></div></div></div>`;
    main.addEventListener('click', e => { const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a; if (a === 'collect') void go('collect', coll); if (a === 'check') void checkFile(); });
    return;
  }
  /** Pictures edited since they were compared: that comparison no longer says anything about them. */
  const stale = (c: Comparison) => { const a = item(c.a), b = item(c.b); return !a || !b || a.sha256 !== c.sa || b.sha256 !== c.sb; };

  const shots = () => inc.shots.map((s, i) => {
    const it = item(s.file), n = i + 1;
    return `<li class="tu-step" data-i="${i}"><span class="tu-n" aria-hidden="true">${n}</span>
      <div class="in-th" data-th="${esc(s.file)}">${it ? '' : `<span style="text-align:center">Missing<br><button class="btn" data-a="find">Find it</button></span>`}</div>
      <div class="tu-text"><div class="row"><select data-k="role" aria-label="What picture ${n} shows">${ROLES.map(([v, l]) => `<option value="${v}" ${v === s.role ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="text" data-k="at" value="${esc(s.at ?? '')}" maxlength="60" placeholder="Happened at" title="When it happened, if not when the picture was taken" aria-label="When picture ${n} happened" style="width:130px">
        <span class="sub" style="margin:0">${it ? `${esc(it.label)} · ${esc(when(takenAt(it)))}` : esc(s.file.replace(/^\?/, ''))}</span>${it && s.sha && it.sha256 !== s.sha ? '<span class="chip">Edited since</span>' : ''}</div>
        <textarea data-k="note" rows="2" placeholder="What it shows" aria-label="Note for picture ${n}">${esc(s.note)}</textarea></div>
      <div class="tu-acts"><button class="btn ghost" data-a="up" aria-label="Move picture ${n} up" ${i ? '' : 'disabled'}>↑</button><button class="btn ghost" data-a="down" aria-label="Move picture ${n} down" ${i < inc.shots.length - 1 ? '' : 'disabled'}>↓</button>
        ${i ? `<button class="btn ghost" data-a="cmp" title="Compare with the picture before">${icons.compare} Compare</button>` : ''}<button class="btn ghost" data-a="out" aria-label="Take picture ${n} out" title="Take out">${icons.close}</button></div></li>`;
  }).join('');
  const changes = () => inc.comparisons.map((c, k) => {
    const yes = c.finds.filter(f => f.state === 'yes' && f.kind === 'value'), wait = c.finds.filter(f => f.state === 'ask' && f.kind === 'value').length;
    const n = (f: string) => inc.shots.findIndex(s => s.file === f) + 1;
    return `<li class="in-ch"><div class="row"><b>${n(c.a) || '?'} → ${n(c.b) || '?'}</b>${stale(c) ? `<span class="chip">${item(c.a) && item(c.b) ? 'Picture edited: compare again' : 'Picture missing'}</span>` : ''}${wait ? `<span class="chip">${wait} not confirmed</span>` : ''}<span class="spacer"></span>
      <button class="btn ghost" data-a="again" data-c="${k}">${icons.compare} Compare again</button><button class="btn ghost" data-a="drop" data-c="${k}" aria-label="Remove this comparison" title="Remove">${icons.close}</button></div>
      ${yes.length ? `<ul>${yes.map(f => `<li>${esc(changeText(f))}</li>`).join('')}</ul>` : '<p class="sub" style="margin:4px 0 0">No confirmed change.</p>'}</li>`;
  }).join('');
  const render = () => {
    main.innerHTML = `<div class="page in">
      <div class="row tu-head"><input class="tu-title" type="text" value="${esc(inc.title)}" aria-label="Incident title">
        <button class="btn ${inc.closed ? 'on' : ''}" data-a="closed" aria-pressed="${inc.closed}">${inc.closed ? icons.check : icons.flag} ${inc.closed ? 'Status: solved' : 'Status: open'}</button>
        <button class="btn primary" data-a="share" ${inc.shots.length ? '' : 'disabled'}>${icons.doc} Review and share</button></div>
      <div class="row tu-sub">${list.length > 1 ? `<select data-a="which" aria-label="Incident">${list.map(i => `<option value="${i.id}" ${i === inc ? 'selected' : ''}>${esc(i.title)}${i.ai ? ' (AI draft)' : ''}</option>`).join('')}</select>` : ''}
        ${inc.ai ? `<span class="chip">${icons.spark} Drafted by an AI app: check it</span>` : ''}
        <span class="row">${icons.lock.replace('<svg', '<svg width="14" height="14"')} Private until you share it</span><span class="spacer"></span>
        <button class="btn ghost" data-a="collect">${icons.collect} ${esc(coll)}</button><button class="btn ghost" data-a="check">${icons.check} Check a package</button><button class="btn ghost" data-a="delete" aria-label="Delete this incident" title="Delete">${icons.trash}</button></div>
      <ol class="tu-steps">${shots()}</ol>${inc.shots.length ? '' : `<div class="surface"><div class="empty">${icons.collect}<p>Pick pictures in Collect and choose Incident.</p></div></div>`}
      <h3 class="group">What changed</h3><ul class="in-list">${changes() || '<li class="sub">Compare two pictures to list it here.</li>'}</ul>
      <div class="in-fields">${FIELDS.map(([k, l, h]) => `<label class="${k === 'idea' ? 'guess' : ''}"><span>${esc(l)}</span><textarea rows="3" data-f="${k}" placeholder="${esc(h)}">${esc(inc[k])}</textarea></label>`).join('')}</div></div>`;
    main.querySelectorAll<HTMLElement>('[data-th]').forEach(el => void thumb(el));
  };
  const thumb = async (el: HTMLElement) => {
    const f = el.dataset.th!;
    if (!item(f)) return;
    try {
      if (!urls.has(f)) { const u = blobUrl(await api.read(coll, f, true), 'image/jpeg'); if (gone) return URL.revokeObjectURL(u); urls.set(f, u); }
      el.style.backgroundImage = `url("${urls.get(f)}")`;
    } catch { el.textContent = 'Missing'; }
  };
  const redo = async (a: string, b: string) => {
    const x = item(a), y = item(b);
    if (!x || !y) return toast('One of the pictures is missing.', true);
    await compareView(coll, [x, y], async c => {
      if (gone) return false;
      for (const s of inc.shots) { const it = item(s.file); if (it && (s.file === a || s.file === b)) s.sha = it.sha256; }
      inc.comparisons = [...inc.comparisons.filter(o => !(o.a === c.a && o.b === c.b)), c];
      render(); await now();
      return true;
    }, inc.comparisons.find(o => (o.a === a && o.b === b) || (o.a === b && o.b === a)));
  };
  render();

  main.addEventListener('input', e => {
    const t = e.target as HTMLInputElement, i = Number(t.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
    if (t.classList.contains('tu-title')) inc.title = t.value;
    else if (t.dataset.f) inc[t.dataset.f as (typeof FIELDS)[number][0]] = t.value;
    else if (t.dataset.k === 'note' && inc.shots[i]) inc.shots[i].note = t.value;
    else if (t.dataset.k === 'at' && inc.shots[i]) inc.shots[i].at = t.value;
    else if (t.dataset.k === 'role' && inc.shots[i]) inc.shots[i].role = t.value as Role;
    else return;
    save();
  });
  main.addEventListener('change', e => { const t = e.target as HTMLSelectElement; if (t.dataset.a === 'which') void now().then(() => go('incident', `${coll}/${t.value}`)); });
  let busy = false;
  main.addEventListener('click', async e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('button[data-a]'), a = el?.dataset.a;
    if (!el || !a || busy) return;
    const i = Number(el.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1), s = inc.shots;
    busy = true;
    try {
      if (a === 'collect') { await now(); return void go('collect', coll); }
      if (a === 'check') return await checkFile();
      if (a === 'closed') { inc.closed = !inc.closed; render(); main.querySelector<HTMLElement>('[data-a="closed"]')?.focus(); return void now(); }
      if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1; [s[i], s[j]] = [s[j], s[i]]; render(); main.querySelector<HTMLElement>(`[data-i="${j}"] [data-a="${a}"]:not(:disabled)`)?.focus(); return void now(); }
      if (a === 'out') { const [x] = s.splice(i, 1); inc.comparisons = inc.comparisons.filter(c => c.a !== x.file && c.b !== x.file); render(); return void now(); }
      if (a === 'cmp') return await redo(s[i - 1].file, s[i].file);
      if (a === 'again') { const c = inc.comparisons[Number(el.dataset.c)]; return await redo(c.a, c.b); }
      if (a === 'drop') { inc.comparisons.splice(Number(el.dataset.c), 1); render(); return void now(); }
      if (a === 'find') {
        const lost = s.filter(x => !item(x.file)), info = await api.info();
        for (const c of info.collections.filter(x => x.name !== coll)) {
          const got = (await api.items(c.name)).items.filter(i => !i.missing && lost.some(x => x.sha && x.sha === i.sha256));
          if (!got.length) continue;
          const r = await dialog(`${got.length === 1 ? 'It is' : `${got.length} are`} in ${c.name}`, `<p style="margin:0">An incident uses pictures of its own collection. Bring ${got.length === 1 ? 'it' : 'them'} back to ${esc(coll)}?</p>`, [['', 'Cancel'], ['ok', 'Bring back', 'primary']]);
          if (r?.value !== 'ok') return;
          await now(); await api.move(c.name, coll, got.map(i => i.file));
          return void go('incident', `${coll}/${inc.id}`);
        }
        return toast('Not in any collection. Look in the Recycle bin (Collect, More).', true);
      }
      if (a === 'delete') {
        const r = await dialog('Delete this incident?', '<p style="margin:0">Its notes and comparisons go. The pictures stay in Collect.</p>', [['', 'Cancel'], ['ok', 'Delete', 'primary']]);
        if (r?.value !== 'ok') return;
        list.splice(list.indexOf(inc), 1); await now(); return void go('collect', coll);
      }
      if (a === 'share') {
        if (s.some(x => !item(x.file))) return toast('A picture is missing. Choose Find it, or take it out.', true);
        await now();
        const { shareView } = await import('./share');
        const box = document.createElement('div'), page = main.querySelector<HTMLElement>('.page')!;
        page.hidden = true; main.append(box);
        await shareView(box, coll, inc, inc.comparisons.filter(c => !stale(c)), f => item(f)!, () => gone, () => now());
        box.remove(); page.hidden = false;
      }
    } catch (err) { toast(errText(err), true); } finally { busy = false; }
  });
}
