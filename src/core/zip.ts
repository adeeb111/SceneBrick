// Zips without freezing the window: each file is added on its own turn, so a big export or project file keeps the
// page responsive. Pictures (already compressed) are stored as they are; text is compressed.
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

const STORED = /\.(png|jpe?g|gif|webp|mp4|webm|zip)$/i;

export async function zipAsync(files: Record<string, Uint8Array>, level: 0 | 6 = 6): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let failed: Error | null = null;
  const z = new Zip((err, data) => { if (err) failed = err; else parts.push(data); });
  for (const [name, bytes] of Object.entries(files)) {
    const f = level && !STORED.test(name) ? new ZipDeflate(name, { level }) : new ZipPassThrough(name);
    z.add(f);
    f.push(bytes, true);
    if (failed) throw failed;
    await new Promise(r => setTimeout(r, 0));
  }
  z.end();
  if (failed) throw failed;
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
