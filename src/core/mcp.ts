// AI tools (MCP) on the page: a tool's input description becomes a small form, and a command line typed in Settings
// becomes a program and its arguments. Kept free of the page, so it can be tested on its own.

export type FieldKind = 'text' | 'number' | 'bool' | 'choice' | 'json';
export interface Field { key: string; label: string; kind: FieldKind; required: boolean; options?: string[]; hint?: string; def?: unknown }
export interface McpTool { server: string; name: string; title?: string | null; description?: string | null; inputSchema?: unknown }
export interface McpPart { type: 'text' | 'image'; text?: string; data?: string; mimeType?: string }

/** The fields of a tool's input (a JSON schema object). Anything that is not a plain value is typed as JSON. */
export function fieldsOf(schema: unknown): Field[] {
  const s = (schema && typeof schema === 'object' ? schema : {}) as { properties?: Record<string, unknown>; required?: unknown };
  const req = new Set(Array.isArray(s.required) ? s.required.filter((r): r is string => typeof r === 'string') : []);
  const props = s.properties && typeof s.properties === 'object' ? s.properties : {};
  return Object.entries(props).slice(0, 30).map(([key, raw]) => {
    const p = (raw && typeof raw === 'object' ? raw : {}) as { type?: unknown; enum?: unknown; title?: unknown; description?: unknown; default?: unknown };
    const type = Array.isArray(p.type) ? p.type.find(t => t !== 'null') : p.type;
    const options = Array.isArray(p.enum) ? p.enum.filter((o): o is string => typeof o === 'string') : undefined;
    const kind: FieldKind = options?.length ? 'choice' : type === 'string' ? 'text' : type === 'number' || type === 'integer' ? 'number' : type === 'boolean' ? 'bool' : 'json';
    return {
      key, kind, required: req.has(key), options: options?.length ? options : undefined,
      label: typeof p.title === 'string' && p.title.trim() ? p.title : key.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase()),
      hint: typeof p.description === 'string' ? p.description.slice(0, 300) : undefined,
      def: p.default,
    };
  });
}

/** The tool's input from what was typed: empty optional fields are left out. A wrong value gives its field's name. */
export function valuesOf(fields: Field[], read: (key: string) => string | boolean): { args: Record<string, unknown> } | { error: string } {
  const args: Record<string, unknown> = {};
  for (const f of fields) {
    const v = read(f.key);
    if (f.kind === 'bool') { args[f.key] = v === true; continue; }
    const t = String(v ?? '').trim();
    if (!t) { if (f.required) return { error: `${f.label} is needed.` }; continue; }
    if (f.kind === 'number') {
      const n = Number(t);
      if (!Number.isFinite(n)) return { error: `${f.label} must be a number.` };
      args[f.key] = n;
    } else if (f.kind === 'json') {
      try { args[f.key] = JSON.parse(t); } catch { return { error: `${f.label} must be JSON.` }; }
    } else args[f.key] = String(v);
  }
  return { args };
}

/** A command line as Windows' command prompt reads it: spaces part the words, double quotes keep a word together. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false, any = false;
  for (const ch of line) {
    if (ch === '"') { quoted = !quoted; any = true; continue; }
    if (!quoted && /\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch; any = true;
  }
  if (cur || any) out.push(cur);
  return out;
}

/** The other way: a word with a space in it is quoted. */
export function joinCommand(words: string[]): string {
  return words.map(w => (w === '' || /\s/.test(w) ? `"${w}"` : w)).join(' ');
}

/** A picture a tool sent (base64) as a file the page can place. */
export function partBlob(p: McpPart): Blob | null {
  if (p.type !== 'image' || !p.data) return null;
  try {
    const bin = atob(p.data.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: p.mimeType || 'image/png' });
  } catch { return null; }
}
