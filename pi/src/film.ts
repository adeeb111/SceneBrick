// Clips and stories. A clip is 5 to 10 seconds of pictures with a sound file; a story joins clips and pictures. Every
// picture is encoded once: the parts of a story are made one after the other, alike, and joined as they are.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { bad, ffmpeg, given, isObj, look, num, only, Oops, opened, pick, put, seeThrough, short, yes, target, withRoom, type In, type Job, type Kind } from './base';

export const LEAST = 5, MOST = 10, FULL = 90, FPS = 30, RATE = 48000;
const PICS: Kind[] = ['png', 'jpeg', 'webp'];
const threads = () => String(Math.min(4, Math.max(1, Math.floor(Number(process.env.SCENEBRICK_THREADS) || 2))));

/* H.264 Main, 4:2:0, colours said in the file, its index in front: what every phone plays */
const COLOUR = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
const H264 = (fps: number) => ['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-crf', '21', '-maxrate', '5M', '-bufsize', '10M', '-g', String(Math.max(1, Math.round(fps * 2))), '-threads', threads(), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const AAC = ['-c:a', 'aac', '-b:a', '128k', '-ar', String(RATE), '-ac', '2'];
const PCM = ['-f', 's16le', '-ar', String(RATE), '-ac', '2'];

/** The film's size: as asked, else as the first picture, never larger than a phone shows, and even (H.264 wants that). */
export function sizeOf(o: In, w: number, h: number): { w: number; h: number } {
  const W = num(o, 'width', 64, 1920, 0), H = num(o, 'height', 64, 1920, 0), even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  if (!!W !== !!H) bad('Give both width and height, or neither.');
  if (W && W * H > 1920 * 1080) bad('width x height can be 1920 x 1080 at most.');
  if (W) return { w: even(W), h: even(H) };
  const k = Math.min(1, 1280 / Math.max(w, h), 720 / Math.min(w, h));
  return { w: even(w * k), h: even(h * k) };
}
/* see-through pictures lie on black, the film's ground */
const solid = 'format=gbrap,premultiply=inplace=1,format=gbrp,';
/* one voice goes to both ears as loud as it is: ffmpeg's own way makes it quieter */
const both = (channels: number) => (channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=channel_layouts=stereo');
const LOUD = 'alimiter=limit=0.95:level=false';
const neat = (s: number) => String(Math.round(s * 10) / 10);
const fitted = (w: number, h: number, fit: 'whole' | 'fill') => (fit === 'fill' ? `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${w}:${h}` : `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=bicubic,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`) + ',setsar=1';

/** Which picture is seen at each tick. `at` are the milliseconds each picture came; without them they came evenly. */
export function ticks(count: number, fps: number, frames: number, at?: number[]): number[] {
  let i = 0;
  return Array.from({ length: frames }, (_, f) => {
    if (!at) return Math.min(count - 1, f);
    const now = at[0] + (f * 1000) / fps + 0.5;
    while (i + 1 < count && at[i + 1] <= now) i++;
    return i;
  });
}

interface Pics { files: string[]; kind: Kind; at?: number[] }
function pictures(o: In): Pics {
  let list: unknown = o.pictures;
  if (typeof list === 'string') {
    const dir = list;
    if (!isAbsolute(dir)) bad('pictures has to be a full path of a folder, or a list.');
    try { if (!statSync(dir).isDirectory()) bad(`pictures is not a folder: ${dir}. For one picture, give a list.`); } catch (e) { if (e instanceof Oops) throw e; throw new Oops('not-found', `The folder with the pictures is not there: ${dir}`); }
    /* 2.png comes before 10.png */
    const by = new Intl.Collator('en', { numeric: true });
    list = readdirSync(dir).filter(n => /\.(png|jpe?g|webp)$/i.test(n) && !n.startsWith('.')).sort(by.compare).map(n => join(dir, n));
    if (!(list as string[]).length) bad(`There are no pictures (PNG, JPEG, WebP) in ${dir}.`);
  }
  if (!Array.isArray(list) || !list.length) return bad('pictures has to be a folder, or a list with at least one picture.');
  if (list.length > 3000) throw new Oops('too-long', `${list.length} pictures are far more than a clip holds: ${MOST} seconds with ${FPS} a second are ${MOST * FPS}.`);
  const timed = isObj(list[0]), files: string[] = [], at: number[] = [];
  let kind: Kind = '';
  for (const [i, x] of list.entries()) {
    if (isObj(x) !== timed) bad('pictures has to be all paths, or all { file, ms }.');
    if (isObj(x)) { only(x, ['file', 'ms'], `picture ${i + 1}`); if (typeof x.ms !== 'number' || !Number.isFinite(x.ms) || x.ms < 0 || (i && x.ms < at[i - 1])) bad(`picture ${i + 1}: ms has to be the milliseconds when it came, never less than the one before.`); at.push(x.ms as number); }
    const g = given(isObj(x) ? x.file : x, `picture ${i + 1}`, PICS);
    kind ||= g.kind;
    if (g.kind !== kind) bad(`picture ${i + 1} is ${g.kind.toUpperCase()} and the first is ${kind.toUpperCase()}. A clip takes one kind.`);
    files.push(g.file);
  }
  return { files, kind, at: timed ? at : undefined };
}

export async function clip(o: In, job: Job): Promise<In> {
  only(o, ['do', 'pictures', 'fps', 'sound', 'seconds', 'width', 'height', 'fit', 'out']);
  const p = pictures(o);
  if (p.at && o.fps !== undefined) bad('Give fps, or ms with each picture, not both.');
  const fps = p.at ? FPS : num(o, 'fps', 1, FPS, FPS), fit = pick(o, 'fit', ['whole', 'fill'], 'whole');
  const sound = o.sound === undefined || o.sound === null ? null : given(o.sound, 'sound', ['wav']).file, out = target(o.out, '.mp4', [...p.files, ...(sound ? [sound] : [])]);
  const lasts = p.at ? (p.at[p.at.length - 1] - p.at[0]) / 1000 + 1 / FPS : p.files.length / fps, asked = o.seconds !== undefined && o.seconds !== null;
  if (!asked && lasts > MOST + 0.05) throw new Oops('too-long', `These pictures last ${lasts.toFixed(1)} seconds. A clip is ${LEAST} to ${MOST}: give fewer, or say seconds: ${MOST} to end it there.`);
  const wish = asked ? num(o, 'seconds', LEAST, MOST, MOST) : Math.min(MOST, Math.max(LEAST, lasts)), frames = Math.min(Math.floor(MOST * fps + 1e-6), Math.max(Math.ceil(LEAST * fps - 1e-6), Math.round(wish * fps))), seconds = frames / fps;
  if (asked && Math.abs(seconds - wish) > 0.05) job.notes.push(`With ${fps} pictures a second it lasts ${neat(seconds)} seconds, not ${wish}.`);
  if (lasts < seconds - 0.05) job.notes.push(`The pictures last ${lasts.toFixed(1)} seconds, so the last one stays until ${neat(seconds)}.`);
  if (lasts > seconds + 0.05) job.notes.push(`Only the first ${neat(seconds)} of ${lasts.toFixed(1)} seconds are in it.`);
  const first = await look(job, p.files[0], p.kind), { w, h } = first.width ? sizeOf(o, first.width, first.height) : bad(`picture 1 is damaged: ${p.files[0]}`), glass = p.files.some(f => seeThrough(f, p.kind));
  let has = 0, ears = 2;
  if (sound) {
    const s = await look(job, sound, 'wav');
    has = s.seconds; ears = s.channels;
    if (!has) throw new Oops('unsupported', `There is no sound in ${sound}.`);
    if (has < seconds - 0.1) job.notes.push(`The sound lasts ${has.toFixed(1)} seconds. The rest is silent.`);
    if (has > seconds + 0.1) job.notes.push(`The sound lasts ${has.toFixed(1)} seconds and is faded out at ${neat(seconds)}.`);
  } else job.notes.push('No sound was given: the sound in it is silent.');
  return withRoom(out, 60 * 1048576, async room => {
    const part = join(room, 'clip.mp4'), order = ticks(p.files.length, fps, frames, p.at);
    let kept: Buffer | null = null, which = -1;
    try { await ffmpeg(job, {
      args: ['-threads', '1', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', { png: 'png', jpeg: 'mjpeg', webp: 'webp' }[p.kind as 'png'], '-i', 'pipe:0',
        ...(sound ? opened(sound, 'wav') : ['-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=stereo`]), '-map', '0:v', '-map', '1:a',
        '-vf', `${glass ? solid : ''}${fitted(w, h, fit)},${COLOUR}`, '-af', `aresample=${RATE},${both(ears)},apad,atrim=0:${seconds}${has > seconds + 0.1 ? `,afade=t=out:st=${(seconds - 0.4).toFixed(3)}:d=0.4` : ''}`,
        ...H264(fps), ...AAC, '-frames:v', String(frames), '-t', String(seconds), '-movflags', '+faststart', '-f', 'mp4', part],
      feed: async write => { for (const i of order) { if (job.stop.aborted) return; if (i !== which) { kept = readFileSync(p.files[i]); which = i; } await write(kept!); } },
      onTime: t => job.say(Math.min(0.98, t / seconds), 'video'),
    }); } catch (e) { await whichIsBroken(p, job); throw e; }
    /* ffmpeg passes over a picture it cannot open, and all after it would come too early */
    if ((await look(job, part, 'mp4')).frames !== frames) { await whichIsBroken(p, job); throw new Oops('failed', 'Some pictures were not taken.'); }
    return finish(job, part, out, seconds, w, h);
  });
}

/** Something went wrong with the pictures: each is opened by itself, and the first that does not open is named. */
async function whichIsBroken(p: Pics, job: Job): Promise<void> {
  for (const [i, f] of p.files.entries()) {
    if (job.stop.aborted) return;
    const size = await ffmpeg(job, { grab: true, args: [...opened(f, p.kind), '-frames:v', '1', '-vf', 'scale=2:2,format=gray', '-f', 'rawvideo', 'pipe:1'] }).then(b => b.length, () => 0);
    if (size !== 4) { if (job.stop.aborted) return; throw new Oops('unsupported', `picture ${i + 1} is damaged, or not whole yet: ${f}`); }
  }
}

/** Looked at before it is handed over: the right length, with picture and sound. */
async function finish(job: Job, part: string, out: string, seconds: number, w: number, h: number): Promise<In> {
  const v = await look(job, part, 'mp4');
  if (v.video !== 'h264' || v.audio !== 'aac' || v.width !== w || v.height !== h || Math.abs(v.seconds - seconds) > 0.2) throw new Oops('failed', `The film came out wrong: ${v.video || 'no picture'}, ${v.audio || 'no sound'}, ${v.width}x${v.height}, ${v.seconds} seconds.`);
  return { out, seconds: Math.round(v.seconds * 100) / 100, width: w, height: h, video: 'h264', audio: 'aac', bytes: put(part, out) };
}

/* ---------- story */
interface Piece { file: string; kind: Kind; frames: number; from: number; zoom: string; at: number[] | null; volume: number; ears: number; glass: boolean }

/** Moving in on a picture: an even start and end. The picture is taken twice as large, so that it moves without trembling. */
export function moving(w: number, h: number, frames: number, zoom: string, at: number[] | null, pw: number, ph: number, fit: 'whole' | 'fill'): string {
  const k = (fit === 'fill' ? Math.max : Math.min)(w / pw, h / ph), ease = `(on/${Math.max(1, frames - 1)})`, e = `(${ease}*${ease}*(3-2*${ease}))`;
  /* the middle of the place asked for, as parts of the film's picture */
  const cx = at ? (w / 2 + (at[0] + at[2] / 2 - pw / 2) * k) / w : 0.5, cy = at ? (h / 2 + (at[1] + at[3] / 2 - ph / 2) * k) / h : 0.5;
  const most = at ? Math.min(3, Math.max(1.05, Math.min(w / (at[2] * k), h / (at[3] * k)) * 0.85)) : 1.08;
  const z = `1+${(most - 1).toFixed(4)}*${zoom === 'out' ? `(1-${e})` : e}`, /* where the view ends up, never over the edge. On the way there it moves in one line, as far as it has come in */
    end = (c: number) => Math.max(0, Math.min(1 - 1 / most, c - 1 / most / 2)) / (1 - 1 / most), edge = (c: number, s: string) => `${s}*${end(c).toFixed(5)}*(1-1/zoom)`;
  return `${fitted(w * 2, h * 2, fit)},zoompan=z='${z}':x='${edge(cx, 'iw')}':y='${edge(cy, 'ih')}':d=${frames}:s=${w}x${h}:fps=${FPS}`;
}

export async function story(o: In, job: Job): Promise<In> {
  only(o, ['do', 'items', 'sound', 'fade', 'width', 'height', 'fit', 'out']);
  if (!Array.isArray(o.items) || !o.items.length) return bad('items has to be a list of clips and pictures.');
  if (o.items.length > 30) bad('A story takes 30 items at most.');
  const fit = pick(o, 'fit', ['whole', 'fill'], 'whole'), fade = o.fade === undefined ? true : typeof o.fade === 'boolean' ? o.fade : bad('fade is true or false.');
  let music: { file: string; volume: number; loop: boolean; ears: number; seconds: number } | null = null;
  if (o.sound !== undefined && o.sound !== null) {
    const s = typeof o.sound === 'string' ? { file: o.sound } : isObj(o.sound) ? o.sound : bad('sound is a WAV file, or { file, volume, loop }.');
    only(s, ['file', 'volume', 'loop'], 'sound');
    music = { file: given(s.file, 'sound', ['wav']).file, volume: num(s, 'volume', 0, 2, 0.7), loop: yes(s, 'loop', 'sound: '), ears: 2, seconds: 0 };
    const v = await look(job, music.file, 'wav');
    music.ears = v.channels; music.seconds = v.seconds;
    if (!v.seconds) throw new Oops('unsupported', `There is no sound in ${music.file}.`);
  }
  const pieces: Piece[] = [], sizes: { w: number; h: number }[] = [];
  for (const [i, raw] of o.items.entries()) {
    const n = `item ${i + 1}`, x = typeof raw === 'string' ? { file: raw } : isObj(raw) ? raw : bad(`${n} has to be a path, or { file, ... }.`), g = given(x.file, n, [...PICS, 'mp4']), v = await look(job, g.file, g.kind);
    if (!v.width) throw new Oops('unsupported', `${n} has no picture in it: ${g.file}`);
    sizes.push({ w: v.width, h: v.height });
    if (g.kind === 'mp4') {
      only(x, ['file', 'from', 'seconds', 'volume'], n);
      const from = num(x, 'from', 0, 3600, 0), left = v.seconds - from;
      if (left < 0.1) bad(`${n} lasts ${v.seconds.toFixed(1)} seconds, so it cannot begin at ${from}.`);
      const asked = num(x, 'seconds', 0.2, FULL, left), s = Math.min(left, asked);
      if (asked > left + 0.05) job.notes.push(`${n} has only ${neat(left)} seconds, not ${neat(asked)}.`);
      pieces.push({ file: g.file, kind: g.kind, frames: Math.max(1, Math.round(s * FPS)), from, zoom: '', at: null, volume: num(x, 'volume', 0, 2, 1), ears: v.audio ? v.channels || 2 : 0, glass: false });
    } else {
      only(x, ['file', 'seconds', 'zoom', 'at'], n);
      const at = x.at === undefined || x.at === null ? null : (x.at as number[]);
      if (at !== null && !(Array.isArray(at) && at.length === 4 && at.every(q => typeof q === 'number' && Number.isFinite(q)) && at[2] >= 1 && at[3] >= 1 && at[0] >= 0 && at[1] >= 0 && at[0] < v.width && at[1] < v.height)) bad(`${n}: at is x, y, width, height inside the picture, which is ${v.width} x ${v.height}.`);
      const zoom = pick(x, 'zoom', ['in', 'out', 'none'], 'in');
      if (at && zoom === 'none') job.notes.push(`${n} stands still, so at does nothing.`);
      pieces.push({ file: g.file, kind: g.kind, frames: Math.round(num(x, 'seconds', 1, 20, 3) * FPS), from: 0, zoom, at, volume: 0, ears: 0, glass: seeThrough(g.file, g.kind) });
    }
  }
  const total = pieces.reduce((a, p) => a + p.frames, 0), seconds = total / FPS;
  if (seconds > FULL) throw new Oops('too-long', `These items last ${seconds.toFixed(1)} seconds together. A story is ${FULL} at most.`);
  const out = target(o.out, '.mp4', [...pieces.map(p => p.file), ...(music ? [music.file] : [])]), { w, h } = sizeOf(o, sizes[0].w, sizes[0].h);
  if (music && !music.loop && music.seconds < seconds - 0.5) job.notes.push(`The sound lasts ${neat(music.seconds)} of ${neat(seconds)} seconds. With loop it begins again.`);
  return withRoom(out, (60 + seconds * 2) * 1048576, async room => {
    let done = 0;
    const pcm = join(room, 'sound.pcm');
    for (const [i, p] of pieces.entries()) {
      const s = p.frames / FPS, f = Math.min(0.3, s / 4).toFixed(3), step = `item ${i + 1} of ${pieces.length}`;
      const fades = fade ? `${i ? `,fade=t=in:st=0:d=${f}` : ''}${i < pieces.length - 1 ? `,fade=t=out:st=${(s - Number(f)).toFixed(3)}:d=${f}` : ''}` : '';
      /* a clip is taken from a little before: the picture that stands at that moment came earlier */
      const jump = Math.max(0, p.from - 12), cut = Math.round((p.from - jump) * FPS) / FPS;
      const still = p.kind !== 'mp4', move = still && p.zoom !== 'none';
      const vf = move ? moving(w, h, p.frames, p.zoom, p.at, sizes[i].w, sizes[i].h, fit) : `${still ? '' : `fps=${FPS},${cut ? `trim=start=${cut},setpts=PTS-STARTPTS,` : ''}`}${fitted(w, h, fit)}${still ? `,loop=loop=-1:size=1,fps=${FPS}` : ',tpad=stop_mode=clone:stop_duration=1'}`;
      await ffmpeg(job, { args: ['-threads', '1', ...(jump ? ['-ss', String(jump)] : []), ...opened(p.file, p.kind), '-map', '0:v:0', '-an', '-vf', `${p.glass ? solid : ''}${vf}${fades},${COLOUR}`, ...H264(FPS), '-frames:v', String(p.frames), '-video_track_timescale', '15360', '-f', 'mp4', join(room, `${i}.mp4`)], onTime: t => job.say(((done + Math.min(p.frames, t * FPS)) / total) * 0.92, step) });
      const got = (await look(job, join(room, `${i}.mp4`), 'mp4')).frames;
      if (got !== p.frames) throw new Oops('failed', `item ${i + 1} came out with ${got} pictures and should have ${p.frames}.`);
      /* its sound, exactly as long as its pictures */
      const wav = p.ears && p.volume > 0, a = `aresample=${RATE}:async=1:first_pts=0,${both(p.ears)},volume=${p.volume}${p.volume > 1 ? `,${LOUD}` : ''},afade=t=in:st=0:d=0.05,apad,atrim=0:${s},afade=t=out:st=${(s - 0.1).toFixed(3)}:d=0.1`;
      const sound = wav ? await ffmpeg(job, { grab: true, args: [...(p.from ? ['-ss', String(p.from)] : []), ...opened(p.file, p.kind), '-map', '0:a:0', '-vn', '-af', a, ...PCM, 'pipe:1'] }) : Buffer.alloc(0), bytes = Math.round(s * RATE) * 4;
      writeFileSync(pcm, Buffer.concat([sound.subarray(0, bytes), Buffer.alloc(Math.max(0, bytes - sound.length))]), { flag: 'a' });
      done += p.frames;
    }
    job.say(0.94, 'joining');
    writeFileSync(join(room, 'list'), `ffconcat version 1.0\n${pieces.map((_, i) => `file '${i}.mp4'`).join('\n')}\n`);
    const part = join(room, 'story.mp4'), end = `afade=t=out:st=${Math.max(0, seconds - 1).toFixed(3)}:d=1`;
    await ffmpeg(job, { args: ['-protocol_whitelist', 'file', '-f', 'concat', '-safe', '1', '-i', join(room, 'list'), ...PCM, '-i', `file:${pcm}`, ...(music ? [...(music.loop ? ['-stream_loop', '-1'] : []), ...opened(music.file, 'wav')] : []),
      '-filter_complex', music ? `[2:a]aresample=${RATE},${both(music.ears)},volume=${music.volume},apad,atrim=0:${seconds},${end}[m];[1:a][m]amix=inputs=2:duration=first:normalize=0,${LOUD}[a]` : '[1:a]anull[a]',
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', ...AAC, '-t', String(seconds), '-movflags', '+faststart', '-f', 'mp4', part] });
    job.say(0.98, 'joining');
    return { ...(await finish(job, part, out, seconds, w, h)), items: pieces.map(p => ({ file: short(p.file), seconds: Math.round((p.frames / FPS) * 100) / 100 })) };
  });
}
