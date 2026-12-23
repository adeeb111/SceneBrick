// Zips without freezing the window: each file is added on its own turn, so a big export or project file keeps the
// page responsive. Pictures (already compressed) are stored as they are; text is compressed. Each file's real sizes
// stand in front of it, as some office programs need to open a document.
import { deflateSync, strToU8 } from 'fflate';

const STORED = /\.(png|jpe?g|gif|webp|mp4|webm|zip)$/i;

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Numbers in a zip's own order: 2 bytes each, or 4 where the value stands in a list. */
function record(fields: (number | [number])[]): Uint8Array {
  const out = new Uint8Array(fields.reduce((t: number, f) => t + (typeof f === 'number' ? 2 : 4), 0)), v = new DataView(out.buffer);
  let at = 0;
  for (const f of fields) { if (typeof f === 'number') { v.setUint16(at, f, true); at += 2; } else { v.setUint32(at, f[0], true); at += 4; } }
  return out;
}

/** A zip filled one file at a time, so a long export never holds every picture twice (once loose, once zipped). */
export function zipWriter(level: 0 | 6 = 6) {
  const parts: Uint8Array[] = [], list: Uint8Array[] = [];
  let at = 0, count = 0;
  const put = (p: Uint8Array) => { parts.push(p); at += p.length; };
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return {
    async add(name: string, bytes: Uint8Array): Promise<void> {
      const pack = level > 0 && !STORED.test(name), body = pack ? deflateSync(bytes, { level }) : bytes, path = strToU8(name);
      /* 0x0800: the name is UTF-8 */
      const head = [20, 0x0800, pack ? 8 : 0, time, day, [crc32(bytes)], [body.length], [bytes.length], path.length, 0] as (number | [number])[];
      list.push(record([[0x02014b50], 20, ...head, 0, 0, 0, [0], [at]]), path);
      count++;
      put(record([[0x04034b50], ...head])); put(path); put(body);
      await new Promise(r => setTimeout(r, 0));
    },
    finish(): Uint8Array {
      const start = at;
      for (const p of list) put(p);
      put(record([[0x06054b50], 0, 0, count, count, [at - start], [start], 0]));
      const out = new Uint8Array(at);
      let to = 0;
      for (const p of parts) { out.set(p, to); to += p.length; }
      parts.length = 0;
      return out;
    },
  };
}

export async function zipAsync(files: Record<string, Uint8Array>, level: 0 | 6 = 6): Promise<Uint8Array> {
  const w = zipWriter(level);
  for (const [name, bytes] of Object.entries(files)) await w.add(name, bytes);
  return w.finish();
}

/** The most a project file may hold: what opening one allows, with room for the zip's own lists. */
export const PROJECT_FILE = 300 * 1024 * 1024, PROJECT_MAX = 1000 * 1024 * 1024;
