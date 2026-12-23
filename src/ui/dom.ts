// Small DOM helpers shared by every Studio page.
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The keyboard goes back to `e` after typing: no focus frame around a whole picture until Tab is used. */
export function quietFocus(e: HTMLElement | SVGElement): void {
  e.dataset.quiet = '';
  e.addEventListener('blur', () => { delete e.dataset.quiet; }, { once: true });
  e.focus({ preventScroll: true });
}

export function el(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** "Dec 7 · 2:14 PM" for this year, "Dec 7, 2025 · 2:14 PM" otherwise. */
/* made once: a formatter per call made a page of 2,000 pictures slow to open */
let fmt: { day: Intl.DateTimeFormat; dayYear: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | null = null;
export function when(ms: number): string {
  if (!ms) return '';
  fmt ??= {
    day: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }),
    dayYear: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
    time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }),
  };
  const d = new Date(ms);
  const day = (d.getFullYear() !== new Date().getFullYear() ? fmt.dayYear : fmt.day).format(d);
  return `${day} · ${fmt.time.format(d)}`;
}

export function size(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

/** A small dialog. Resolves with the button's value, or null when closed. */
let dlgN = 0;
/** Dialogs open now, so moving to another page can cancel them (a page's question has no page to answer once gone). */
const openDialogs = new Set<() => void>();
export function closeDialogs(): void { for (const cancel of [...openDialogs]) cancel(); }
/** Another full-window layer (the picture viewer) joins the dialogs closed on leaving the page. Returns the way out. */
export function trackDialog(cancel: () => void): () => void { openDialogs.add(cancel); return () => openDialogs.delete(cancel); }
/** Rebuilds a part of a page and puts the keyboard back on the control it was on (known by its data attributes). */
/** The text of an element, with a line break wherever the page shows one. */
export function shownLines(el: HTMLElement): string {
  const out: string[] = [], r = document.createRange(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let line = '', y = NaN;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) for (let i = 0; i < n.data.length; i++) {
    if (n.data[i] === '\n') continue;
    r.setStart(n, i); r.setEnd(n, i + 1);
    const b = r.getBoundingClientRect();
    if (b.height && b.top > y + b.height / 2) { out.push(line.trimEnd()); line = ''; }
    if (b.height) y = b.top;
    line += n.data[i];
  }
  if (line) out.push(line.trimEnd());
  /* nothing wrapped: as typed, with its empty lines */
  const typed = el.innerText.trim(), lines = typed.split('\n');
  return out.length > lines.filter(l => l.trim()).length ? out.join('\n').trim() : typed;
}

export function keepFocus(root: HTMLElement, rebuild: () => void): void {
  const on = document.activeElement as HTMLElement | null, had = !!on && root.contains(on);
  const sel = had ? Object.entries(on.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(v ?? '')}"]`).join('') : '';
  rebuild();
  if (!had || root.contains(document.activeElement)) return;
  const to = sel ? root.querySelector<HTMLElement>(sel) : null;
  (to && !(to as HTMLButtonElement).disabled ? to : root.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
}
/** Tab and Shift+Tab stay inside `root`, going round from the last control to the first. */
export function trapTab(root: HTMLElement, e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const f = [...root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
  if (!f.length) { e.preventDefault(); return; }
  const i = f.indexOf(document.activeElement as HTMLElement);
  if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
}

export function dialog(title: string, body: string, buttons: [string, string, string?][]): Promise<{ value: string; root: HTMLElement } | null> {
  return new Promise(resolve => {
    const id = `dlg-${++dlgN}`;
    const before = document.activeElement as HTMLElement | null;
    const back = el(`<div class="dlg-back"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2><div class="dlg-body">${body}</div>
      <div class="row"><span class="spacer"></span>${buttons.map(([v, label, cls]) => `<button class="btn ${cls ?? ''}" data-v="${v}">${esc(label)}</button>`).join('')}</div></div></div>`);
    document.body.append(back);
    /* the focus goes back where it was, so a keyboard user carries on from the same place */
    const done = (v: string | null) => { openDialogs.delete(cancel); removeEventListener('keydown', early, true); back.remove(); resolve(v === null ? null : { value: v, root: back }); if (before?.isConnected) before.focus(); };
    const cancel = () => done(null);
    openDialogs.add(cancel);
    const first = () => back.querySelector<HTMLElement>('input:not([type=checkbox]),select,textarea,button.primary') ?? back.querySelector<HTMLElement>('button');
    /* a key pressed before the dialog has the focus is for the dialog, not for the page behind it */
    const early = (e: KeyboardEvent) => {
      if (back.contains(e.target as Node) || [...document.querySelectorAll('.dlg-back')].at(-1) !== back) return;
      e.stopImmediatePropagation();
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      /* Ctrl+C is for what is selected in the dialog */
      else if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key) && !(e.ctrlKey && !e.altKey)) first()?.focus();
    };
    addEventListener('keydown', early, true);
    /* the backdrop closes it only for a single click that also started there: not the second click of the double-click
       that opened it, nor a drag out of a text field let go outside */
    let downOnBack = false;
    back.addEventListener('mousedown', e => { downOnBack = e.target === back && e.detail < 2; });
    back.addEventListener('click', e => {
      if (e.target === back) { if (downOnBack && e.detail < 2) { if (back.dataset.keep !== undefined) done('ok'); else done(null); } return; }
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
      if (b) done(b.dataset.v!);
    });
    back.addEventListener('keydown', e => {
      /* keys pressed in a dialog stay in it: the page behind does not also act on them */
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); return done(null); }
      /* Enter in a one-line field presses the main button, as in any Windows dialog */
      if (e.key === 'Enter' && (e.target as HTMLElement).matches('input[type=text],input[type=search],input:not([type]),select')) {
        e.preventDefault();
        back.querySelector<HTMLButtonElement>('button.primary')?.click();
      }
      /* Tab stays inside the dialog */
      trapTab(back, e);
    });
    setTimeout(() => {
      const f = first();
      /* typed in already: its text is not selected, or the next key would replace it */
      if (f && document.activeElement === f) return;
      f?.focus();
      if (f instanceof HTMLInputElement && f.type === 'text') f.select();
    }, 0);
  });
}

/** One line of text, or null when cancelled (or left empty). `multi`: several lines (Enter starts a new line, Ctrl+Enter
 *  is OK); `empty`: an empty answer comes back as '' so it can clear something, null meaning cancel only. */
export async function ask(title: string, label: string, value = '', opts: { multi?: boolean; empty?: boolean; mono?: boolean; name?: boolean } = {}): Promise<string | null> {
  const field = opts.multi
    ? `<textarea rows="5" style="width:100%;resize:vertical;${opts.mono ? 'font:12px Consolas,monospace' : 'font:inherit'}" aria-label="${esc(label)}" placeholder="${esc(label)}">${esc(value)}</textarea>`
    : `<input type="text" style="width:100%" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(value)}">`;
  const shown = dialog(title, field, [['', 'Cancel'], ['ok', 'OK', 'primary']]);
  /* `name`: a label or a line of text. Enter takes it (Shift+Enter: a new line), and so does a click beside the box */
  if (opts.name) [...document.querySelectorAll<HTMLElement>('.dlg-back')].at(-1)!.dataset.keep = '';
  if (opts.multi) {
    const backs = document.querySelectorAll<HTMLElement>('.dlg-back'), back = backs[backs.length - 1];
    back?.querySelector('textarea')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || (opts.name && !e.shiftKey))) { e.preventDefault(); back.querySelector<HTMLButtonElement>('button.primary')?.click(); }
    });
  }
  const r = await shown;
  if (!r || r.value !== 'ok') return null;
  const f = r.root.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea')!;
  /* several lines keep their inner line breaks and indents; only blank lines and spaces at the ends go */
  const v = opts.multi ? f.value.replace(/\r\n?/g, '\n').replace(/^(\s*\n)+/, '').replace(/\s+$/, '') : f.value.trim();
  return v || (opts.empty ? '' : null);
}

export function blobUrl(bytes: Uint8Array, type = 'image/png'): string {
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
}

export function download(bytes: Uint8Array | Blob, name: string, type = 'application/octet-stream'): void {
  const b = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Read out by a screen reader, seen by nobody: what a drawing surface shows only as a picture. */
export function announce(text: string): void {
  let n = document.querySelector<HTMLElement>('.say-now');
  if (!n) { n = document.createElement('span'); n.className = 'say-now seen-not'; n.setAttribute('role', 'status'); document.body.append(n); }
  n.textContent = n.textContent === text ? `${text}\u00a0` : text;
}

/** The accent as a colour, for canvas drawing (guides, handles), which cannot use CSS variables. */
export const accentColor = () => getComputedStyle(document.documentElement).getPropertyValue('--accent2').trim() || '#2bb3aa';

/** Every window takes the look (light or dark, accent) saved by Studio, before it draws anything. */
export function applyLook(theme?: string, accent?: string): void {
  const root = document.documentElement;
  try {
    if (theme) localStorage.setItem('look.theme', theme); else theme = localStorage.getItem('look.theme') ?? 'system';
    if (accent) localStorage.setItem('look.accent', accent); else accent = localStorage.getItem('look.accent') ?? 'teal';
  } catch { /* storage unavailable: the defaults are used */ }
  root.dataset.theme = theme === 'system' || !theme ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  if (accent && accent !== 'teal') root.dataset.accent = accent; else delete root.dataset.accent;
}
