// Small DOM helpers shared by every Studio page.
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function el(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** "Dec 7 · 2:14 PM" for this year, "Dec 7, 2025 · 2:14 PM" otherwise. */
export function when(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms), now = new Date();
  const day = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return `${day} · ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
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

export function dialog(title: string, body: string, buttons: [string, string, string?][]): Promise<{ value: string; root: HTMLElement } | null> {
  return new Promise(resolve => {
    const id = `dlg-${++dlgN}`;
    const before = document.activeElement as HTMLElement | null;
    const back = el(`<div class="dlg-back"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2><div class="dlg-body">${body}</div>
      <div class="row"><span class="spacer"></span>${buttons.map(([v, label, cls]) => `<button class="btn ${cls ?? ''}" data-v="${v}">${esc(label)}</button>`).join('')}</div></div></div>`);
    document.body.append(back);
    /* the focus goes back where it was, so a keyboard user carries on from the same place */
    const done = (v: string | null) => { openDialogs.delete(cancel); back.remove(); resolve(v === null ? null : { value: v, root: back }); if (before?.isConnected) before.focus(); };
    const cancel = () => done(null);
    openDialogs.add(cancel);
    back.addEventListener('click', e => {
      if (e.target === back) return done(null);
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
      if (e.key === 'Tab') {
        const f = [...back.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    });
    setTimeout(() => {
      const f = back.querySelector<HTMLElement>('input,select,textarea,button.primary') ?? back.querySelector<HTMLElement>('button');
      f?.focus();
      if (f instanceof HTMLInputElement && f.type === 'text') f.select();
    }, 0);
  });
}

export async function ask(title: string, label: string, value = ''): Promise<string | null> {
  const r = await dialog(title, `<input type="text" style="width:100%" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(value)}">`,
    [['', 'Cancel'], ['ok', 'OK', 'primary']]);
  if (!r || r.value !== 'ok') return null;
  return r.root.querySelector('input')!.value.trim() || null;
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
