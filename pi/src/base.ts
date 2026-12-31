// What every command shares: errors with a code, checked input, a work folder that always goes away, and running ffmpeg.
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, openSync, readSync, closeSync, readdirSync, realpathSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

export type Code = 'bad-input' | 'not-found' | 'unsupported' | 'too-long' | 'too-large' | 'disk-full' | 'timeout' | 'cancelled' | 'missing-part' | 'failed';
export class Oops extends Error { constructor(public code: Code, message: string) { super(message); } }
export const bad = (m: string): never => { throw new Oops('bad-input', m); };

/** What a command is given besides its input. */
export interface Job { say: (part: number, step: string) => void; stop: AbortSignal; notes: string[] }
export type In = Record<string, unknown>;

export const isObj = (v: unknown): v is In => !!v && typeof v === 'object' && !Array.isArray(v);
export function num(o: In, k: string, lo: number, hi: number, def: number): number {
  const v = o[k];
  if (v === undefined || v === null) return def;
  return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : bad(`${k} has to be a number from ${lo} to ${hi}.`);
}
export function yes(o: In, k: string, where = ''): boolean {
  const v = o[k];
  return v === undefined || v === null ? false : typeof v === 'boolean' ? v : bad(`${where}${k} is true or false.`);
}
export function pick<T extends string>(o: In, k: string, all: readonly T[], def: T): T {
  const v = o[k];
  if (v === undefined || v === null) return def;
  return all.includes(v as T) ? (v as T) : bad(`${k} has to be one of: ${all.join(', ')}.`);
}
/** A name nobody meant is said, not passed over: a brain that misspells one would never learn it. */
export function only(o: In, keys: string[], where = 'the command'): void {
  const odd = Object.keys(o).find(k => !keys.includes(k));
  if (odd !== undefined) bad(`${where} has no "${odd}". It takes: ${keys.join(', ')}.`);
}

/* ---------- files */
/** What a file is, by how it begins and never by its name. */
export type Kind = 'png' | 'jpeg' | 'webp' | 'mp4' | 'wav' | '';
export function kindOf(file: string): Kind {
  const b = Buffer.alloc(16), f = openSync(file, 'r');
  try { readSync(f, b, 0, 16, 0); } finally { closeSync(f); }
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  const at = (i: number) => b.toString('latin1', i, i + 4);
  if (at(0) === 'RIFF') return at(8) === 'WEBP' ? 'webp' : at(8) === 'WAVE' ? 'wav' : '';
  return at(4) === 'ftyp' ? 'mp4' : '';
}
export const MAX_FILE = 512 * 1048576;
/** A file to read: there, a plain file, not huge, and of a kind this command takes. */
export function given(v: unknown, what: string, kinds: Kind[]): { file: string; kind: Kind } {
  if (typeof v !== 'string' || !v || v.includes('\0')) return bad(`${what} has to be the path of a file.`);
  if (!isAbsolute(v)) return bad(`${what} has to be a full path, beginning with /: ${v.slice(0, 120)}`);
  let s;
  try { s = statSync(v); } catch { throw new Oops('not-found', `${what} is not there: ${v}`); }
  if (!s.isFile()) return bad(`${what} is not a file: ${v}`);
  if (s.size > MAX_FILE) throw new Oops('too-large', `${what} is larger than 512 MB: ${v}`);
  const kind = s.size ? kindOf(v) : '';
  if (!kind || !kinds.includes(kind)) throw new Oops('unsupported', `${what} has to be ${kinds.map(k => k.toUpperCase()).join(', ').replace(/, (\w+)$/, ' or $1')}: ${v}`);
  return { file: v, kind };
}
/** Where the result goes. It is written beside its place and moved in when it is whole, so a half one is never seen. */
export function target(v: unknown, end: string, inputs: string[] = []): string {
  if (typeof v !== 'string' || !isAbsolute(v) || v.includes('\0')) return bad(`out has to be a full path, beginning with /, and end in ${end}.`);
  const out = resolve(v), dir = dirname(out);
  if (!out.toLowerCase().endsWith(end)) bad(`out has to end in ${end}.`);
  if (!existsSync(dir)) throw new Oops('not-found', `The folder for out is not there: ${dir}`);
  try { accessSync(dir, constants.W_OK | constants.X_OK); } catch { bad(`Nothing may be written in the folder for out: ${dir}`); }
  if (existsSync(out)) {
    if (!statSync(out).isFile()) bad(`out is not a plain file: ${out}`);
    const real = realpathSync(out);
    if (inputs.some(f => realpathSync(f) === real)) bad('out is one of the files that are read. Give it another name.');
  }
  return out;
}

/** Whether a picture can have see-through parts, by its head. */
export function seeThrough(file: string, kind: Kind): boolean {
  if (kind !== 'png' && kind !== 'webp') return false;
  const b = Buffer.alloc(32), f = openSync(file, 'r');
  try { readSync(f, b, 0, 32, 0); } finally { closeSync(f); }
  if (kind === 'png') return b[25] === 4 || b[25] === 6;
  const t = b.toString('latin1', 12, 16);
  return t === 'VP8L' || (t === 'VP8X' && !!(b[20] & 0x10));
}

const MARK = '.scenebrick-';
/** Runs `f` with a folder beside the result, and takes it away again whatever happens. One left by a run that was
 *  killed goes at the next run: its name says whose it was. */
export async function withRoom<T>(out: string, need: number, f: (room: string) => Promise<T>): Promise<T> {
  const dir = dirname(out);
  for (const n of readdirSync(dir)) {
    const m = n.startsWith(MARK) && /^\.scenebrick-(\d+)-\w+$/.exec(n);
    if (!m) continue;
    let alive = true;
    try { process.kill(Number(m[1]), 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM'; }
    /* no run lasts 3 hours: by then the number belongs to another program */
    try { if (!alive || Date.now() - statSync(join(dir, n)).mtimeMs > 3 * 3600e3) rmSync(join(dir, n), { recursive: true, force: true }); } catch { /* somebody else's */ }
  }
  const s = statfsSync(dir), free = s.bavail * s.bsize;
  if (free < need) throw new Oops('disk-full', `There is too little room in ${dir}: ${Math.floor(free / 1048576)} MB free, ${Math.ceil(need / 1048576)} MB needed.`);
  const room = mkdtempSync(join(dir, `${MARK}${process.pid}-`));
  try { return await f(room); } finally { rmSync(room, { recursive: true, force: true }); }
}
export function put(from: string, out: string): number { const n = statSync(from).size; renameSync(from, out); return n; }
export const short = (f: string) => basename(f);

/* ---------- ffmpeg, from the system. It is called for one thing and ends */
/* a child of a caller that was killed outright ends with it, where Debian's setpriv is there to see to that */
const WITH = existsSync('/usr/bin/setpriv') ? ['/usr/bin/setpriv', '--pdeathsig', 'KILL', '--'] : [];
export const FFMPEG = process.env.SCENEBRICK_FFMPEG || 'ffmpeg', FFPROBE = process.env.SCENEBRICK_FFPROBE || 'ffprobe';
interface Run { args: string[]; feed?: (write: (b: Uint8Array) => Promise<void>) => Promise<void>; onTime?: (seconds: number) => void; grab?: boolean; tool?: string }
export function ffmpeg(job: Job, { args, feed, onTime, grab, tool = FFMPEG }: Run): Promise<Buffer> {
  return new Promise((ok, no) => {
    if (job.stop.aborted) return no(job.stop.reason);
    const all = tool === FFMPEG ? ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-filter_threads', '1', ...(onTime ? ['-progress', 'pipe:3'] : []), ...args] : args;
    const line0 = [...WITH, tool, ...(feed ? all.filter(a => a !== '-nostdin') : all)], p = spawn(line0[0], line0.slice(1), { stdio: [feed ? 'pipe' : 'ignore', grab ? 'pipe' : 'ignore', 'pipe', onTime ? 'pipe' : 'ignore'], env: { ...process.env, AV_LOG_FORCE_NOCOLOR: '1' } });
    let err = '', over = false;
    const got: Buffer[] = [], halt = () => { p.kill('SIGKILL'); }, end = (e?: unknown) => { if (over) return; over = true; job.stop.removeEventListener('abort', halt); if (e) no(e); else ok(Buffer.concat(got)); };
    job.stop.addEventListener('abort', halt, { once: true });
    p.stderr!.on('data', d => { err = (err + d).slice(-3000); });
    p.stdout?.on('data', d => got.push(d));
    if (onTime) { let line = ''; (p.stdio[3] as NodeJS.ReadableStream).on('data', d => { line += d; for (const m of line.matchAll(/out_time_us=(\d+)\n/g)) onTime(Number(m[1]) / 1e6); line = line.slice(line.lastIndexOf('\n') + 1); }); }
    p.on('error', e => end((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Oops('missing-part', `${tool} is not installed. On Debian: sudo apt install ffmpeg`) : e));
    let fault: unknown;
    p.on('close', (code, sig) => {
      if (job.stop.aborted) return end(job.stop.reason);
      if (fault) return end(fault);
      if (code === 0) return end();
      if (sig === 'SIGKILL') return end(new Oops('failed', 'The system stopped ffmpeg, most likely because memory ran out.'));
      if (code === 127 || /setpriv: failed to execute/.test(err)) return end(new Oops('missing-part', `${tool} is not installed. On Debian: sudo apt install ffmpeg`));
      if (/No space left/i.test(err)) return end(new Oops('disk-full', 'The disk became full.'));
      end(new Oops('failed', `ffmpeg could not do it: ${err.trim().split('\n').slice(-2).join(' ').slice(0, 400) || `it ended with ${code}`}`));
    });
    if (feed) {
      const pipe = p.stdin!;
      /* when ffmpeg ends early its own words say why */
      pipe.on('error', () => {});
      const write = (b: Uint8Array) => new Promise<void>(r => { if (over || pipe.destroyed || pipe.write(b)) return r(); const on = () => { pipe.off('drain', on); pipe.off('close', on); r(); }; pipe.once('drain', on); pipe.once('close', on); });
      feed(write).then(() => pipe.end(), e => { fault = e; halt(); });
    }
  });
}

/** How ffmpeg opens a file of a known kind: named, so that it never guesses, and only files, never the network. */
export const opened = (file: string, kind: Kind): string[] => ['-protocol_whitelist', 'file', '-f', { png: 'png_pipe', jpeg: 'jpeg_pipe', webp: 'webp_pipe', mp4: 'mov', wav: 'wav', '': '' }[kind], '-i', `file:${file}`];

export interface Look { seconds: number; width: number; height: number; video: string; audio: string; frames: number; channels: number }
export async function look(job: Job, file: string, kind: Kind): Promise<Look> {
  const how = opened(file, kind), still = kind !== 'mp4' && kind !== 'wav';
  let out: Buffer;
  /* a photo says in its first frame how it was held */
  try { out = await ffmpeg(job, { tool: FFPROBE, grab: true, args: ['-v', 'error', ...how.slice(0, -2), ...(still ? ['-read_intervals', '%+#1'] : []), '-show_entries', `stream=codec_type,codec_name,width,height,channels,duration,nb_frames:stream_side_data=rotation:format=duration${still ? ':frame_side_data=rotation' : ''}`, '-of', 'json', `file:${file}`] }); } catch (e) { if (e instanceof Oops && e.code === 'failed') throw new Oops('unsupported', `This file is damaged, or of a kind that cannot be opened: ${file}`); throw e; }
  const j = JSON.parse(out.toString()) as { frames?: Record<string, unknown>[]; streams?: Record<string, unknown>[]; format?: { duration?: string } };
  const v = j.streams?.find(s => s.codec_type === 'video'), a = j.streams?.find(s => s.codec_type === 'audio');
  const said = (x?: Record<string, unknown>) => Number((x?.side_data_list as { rotation?: number }[] | undefined)?.find(r => r.rotation)?.rotation ?? 0), turned = Math.abs(said(v) || said(j.frames?.[0])) % 180 === 90;
  const w = Number(v?.width ?? 0), h = Number(v?.height ?? 0);
  if (still && w * h > 40e6) throw new Oops('too-large', `This picture is ${w} x ${h}, larger than 40 million pixels: ${file}`);
  return { seconds: Number(v?.duration ?? j.format?.duration ?? a?.duration ?? 0) || 0, width: turned ? h : w, height: turned ? w : h, video: String(v?.codec_name ?? ''), audio: String(a?.codec_name ?? ''), frames: Number(v?.nb_frames ?? 0), channels: Number(a?.channels ?? 0) };
}
