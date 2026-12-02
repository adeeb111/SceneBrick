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
export function dialog(title: string, body: string, buttons: [string, string, string?][]): Promise<{ value: string; root: HTMLElement } | null> {
  return new Promise(resolve => {
    const back = el(`<div class="dlg-back"><div class="dlg"><h2>${esc(title)}</h2><div class="dlg-body">${body}</div>
      <div class="row"><span class="spacer"></span>${buttons.map(([v, label, cls]) => `<button class="btn ${cls ?? ''}" data-v="${v}">${esc(label)}</button>`).join('')}</div></div></div>`);
    document.body.append(back);
    const done = (v: string | null) => { back.remove(); resolve(v === null ? null : { value: v, root: back }); };
    back.addEventListener('click', e => {
      if (e.target === back) return done(null);
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
      if (b) { const root = back; resolve({ value: b.dataset.v!, root }); root.remove(); }
    });
    back.addEventListener('keydown', e => {
      if (e.key === 'Escape') done(null);
      /* Enter in a one-line field presses the main button, as in any Windows dialog */
      if (e.key === 'Enter' && (e.target as HTMLElement).matches('input[type=text],input:not([type]),select')) {
        e.preventDefault();
        back.querySelector<HTMLButtonElement>('button.primary')?.click();
      }
    });
    setTimeout(() => {
      const f = back.querySelector<HTMLElement>('input,select,textarea,button.primary');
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
