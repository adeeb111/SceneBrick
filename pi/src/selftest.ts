// Tries everything once with pictures and sound it makes itself, in the system's folder for such things, and cleans up.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { Oops, type In, type Job } from './base';

/** A PNG with a bright bar in it. */
export function png(w: number, h: number, bar: number): Buffer {
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3, on = y >= bar && y < bar + h / 8; rows[i] = on ? 255 : 11; rows[i + 1] = on ? 202 : 27; rows[i + 2] = on ? 87 : 43; }
  const part = (n: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(n, 'latin1'), d]), o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc32(b), 4 + b.length); return o; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(rows, { level: 1 })), part('IEND', Buffer.alloc(0))]);
}
/** A tone as a WAV file. */
export function wav(seconds: number, rate = 22050, hz = 440): Buffer {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * hz * 2 * Math.PI) * 9000), 44 + i * 2);
  return b;
}

export async function selfTest(job: Job, DO: Record<string, (o: In, job: Job) => Promise<In>>): Promise<In> {
  const dir = mkdtempSync(join(tmpdir(), 'scenebrick-test-')), at = (n: string) => join(dir, n), checks: In[] = [];
  const quiet: Job = { ...job, say: () => {}, notes: [] };
  const must = (yes: unknown, why: string) => { if (!yes) throw new Error(why); };
  const steps: [string, () => Promise<void>][] = [
    ['clip', async () => {
      for (let i = 0; i < 50; i++) writeFileSync(at(`${i}.png`), png(360, 640, i * 11));
      writeFileSync(at('tone.wav'), wav(4));
      const r = await DO.clip({ pictures: Array.from({ length: 50 }, (_, i) => at(`${i}.png`)), fps: 10, sound: at('tone.wav'), out: at('clip.mp4') }, quiet);
      must(r.seconds === 5 && r.width === 360 && r.audio === 'aac', `it is ${r.seconds} s and ${r.width} wide`);
      const b = readFileSync(at('clip.mp4')); must(b.indexOf('moov') < b.indexOf('mdat'), 'its index is at the end');
    }],
    ['story', async () => { const r = await DO.story({ items: [{ file: at('clip.mp4'), seconds: 1.5 }, { file: at('0.png'), seconds: 1.5 }], sound: at('tone.wav'), out: at('story.mp4') }, quiet); must(Math.abs(Number(r.seconds) - 3) < 0.1, `it is ${r.seconds} s`); }],
    ['draw', async () => { const r = await DO.draw({ boxes: [{ text: 'Phone' }, { text: 'Router', icon: 'router' }, { text: 'Internet' }], links: [{ from: 'Phone', to: 'Router' }, { from: 'Router', to: 'Internet' }], width: 900, out: at('d.png') }, quiet); must(r.boxes === 3 && Number(r.bytes) > 1000, 'it is empty'); }],
    ['read_text', async () => { const r = await DO.read_text({ pictures: at('d.png') }, quiet), t = String((r.pictures as In[])[0].text); must(/Phone/.test(t) && /Internet/.test(t), `it read "${t.slice(0, 80)}". Is there a font on this system?`); }],
    ['find_text', async () => { const r = await DO.find_text({ pictures: [at('d.png')], find: 'internet' }, quiet); must(r.count === 1, `it found ${r.count}`); }],
    ['leaves nothing', async () => { const left = readdirSync(dir).filter(n => n.startsWith('.')); must(!left.length, `left behind: ${left.join(', ')}`); }],
  ];
  try {
    for (const [i, [name, f]] of steps.entries()) {
      job.say(i / steps.length, name);
      const t = Date.now();
      try { await f(); checks.push({ name, ok: true, ms: Date.now() - t }); } catch (e) { if (job.stop.aborted) throw e; checks.push({ name, ok: false, ms: Date.now() - t, why: (e as Error).message }); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const wrong = checks.filter(c => !c.ok);
  if (wrong.length) throw new Oops('failed', wrong.map(c => `${c.name}: ${c.why}`).join(' | '));
  return { checks };
}
