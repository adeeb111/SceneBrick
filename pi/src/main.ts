// One command in, one answer out, and it is over. The command is JSON on the standard input; the answers are lines of
// JSON on the standard output: progress as it goes, and last a line with "ok".
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { isObj, Oops, type Code, type In, type Job } from './base';
import { draw } from './draw';
import { clip, story } from './film';
import { findText, HOME, readText } from './read';
import { selfTest } from './selftest';
import { tools } from './tools';

const DO: Record<string, (o: In, job: Job) => Promise<In>> = { clip, story, draw, read_text: readText, find_text: findText };
const version = () => readFileSync(join(HOME, 'VERSION'), 'utf8').trim();
const print = (o: unknown) => new Promise<void>(r => { process.stdout.write(`${JSON.stringify(o)}\n`, () => r()); });

const stop = new AbortController(), cancel = () => stop.abort(new Oops('cancelled', 'Cancelled.'));
let last = -1, when = 0, was = '';
const job: Job = {
  stop: stop.signal, notes: [],
  say: (part, step) => { const p = Math.round(Math.min(1, Math.max(0, part)) * 100) / 100, now = Date.now(); if (p < last || (step === was && (p === last || now - when < 200))) return; last = p; when = now; was = step; void print({ progress: p, step }); },
};

/** The command: the first whole JSON that comes in, looked through once, letter by letter. After it, {"cancel":true} stops the work. */
function command(): Promise<unknown> {
  return new Promise((ok, no) => {
    let text = '', have = false, at = 0, deep = 0, quoted = false, skip = false;
    const rest = () => { for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) { const l = text.slice(0, i); text = text.slice(i + 1); try { if ((JSON.parse(l) as In)?.cancel === true) cancel(); } catch { /* not for us */ } } if (text.length > 1e5) text = ''; };
    const refuse = (m: string) => { have = true; text = ''; no(new Oops('bad-input', m)); };
    const take = () => {
      if (have) return rest();
      if (text.length > 8 * 1048576) { have = true; text = ''; return no(new Oops('too-large', 'The command is larger than 8 MB.')); }
      if (!at) { text = text.replace(/^[\s\uFEFF]+/, ''); if (text && text[0] !== '{') return refuse('The command has to be JSON: { "do": ... }.'); }
      for (; at < text.length; at++) {
        const c = text[at];
        if (skip) skip = false;
        else if (quoted) { if (c === '\\') skip = true; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
        else if (c === '{' || c === '[') deep++;
        else if ((c === '}' || c === ']') && !--deep) {
          let v: unknown;
          /* a setting that is null was not given */
          try { v = JSON.parse(text.slice(0, at + 1), (_, x: unknown) => (x === null ? undefined : x)); } catch (e) { return refuse(`The command is not right JSON: ${(e as Error).message.slice(0, 160)}`); }
          have = true; text = text.slice(at + 1); ok(v); return rest();
        }
      }
    };
    process.stdin.setEncoding('utf8').on('data', d => { text += d; take(); }).on('end', () => { if (have) { text += '\n'; rest(); } else refuse(text.trim() ? 'The command is not whole JSON.' : 'No command came in. Give one as JSON on the standard input.'); }).on('error', no);
  });
}

/** What the system says, in words. */
const SYSTEM: Record<string, [Code, string]> = {
  EACCES: ['bad-input', 'The system does not allow this program to use'], EPERM: ['bad-input', 'The system does not allow this program to use'], EROFS: ['bad-input', 'This place can only be read'],
  ENAMETOOLONG: ['bad-input', 'This name is too long'], ENOENT: ['not-found', 'This is not there'], ENOSPC: ['disk-full', 'The disk is full'], EDQUOT: ['disk-full', 'The disk is full'],
};
function plain(e: unknown): Oops {
  if (e instanceof Oops) return e;
  const x = e as NodeJS.ErrnoException, s = x?.code ? SYSTEM[x.code] : undefined;
  return s ? new Oops(s[0], `${s[1]}${x.path ? `: ${x.path.replace(/\/\.scenebrick-[^/]*.*$/, '')}` : '.'}`) : new Oops('failed', x?.message || String(e));
}

async function answer(f: () => Promise<In>): Promise<number> {
  try { const r = await f(); await print({ ok: true, ...r, ...(job.notes.length ? { notes: job.notes } : {}) }); return 0; } catch (e) {
    const o = stop.signal.aborted ? (stop.signal.reason as Oops) : plain(e);
    await print({ ok: false, error: { code: o.code, message: o.message } });
    return o.code === 'cancelled' ? 130 : 1;
  }
}

const HELP = `SceneBrick engine ${version()}
  scenebrick run        reads one command as JSON, answers with lines of JSON
  scenebrick tools      what it can do, as JSON schemas
  scenebrick self-test  tries everything once
  scenebrick version
  --timeout SECONDS     600 without it    --normal  not at low priority`;

const args = process.argv.slice(2), what = args.find(a => !a.startsWith('-') && !/^\d+$/.test(a)) ?? (args.length ? '' : 'help');
const t = args.indexOf('--timeout'), most = t < 0 ? 600 : Number(args[t + 1]);
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, cancel);
/* who called is gone: nobody waits for this */
process.stdout.on('error', cancel);
if (!args.includes('--normal')) { try { setPriority(0, constants.priority.PRIORITY_LOW); } catch { /* not allowed here */ } spawnSync('ionice', ['-c3', '-p', String(process.pid)], { stdio: 'ignore' }); }

let code = 0;
if (what === 'version') await print({ ok: true, version: version() });
else if (what === 'tools') await print({ ok: true, version: version(), tools: tools() });
else if (what === 'help') process.stdout.write(`${HELP}\n`);
else if (!(most >= 1 && most <= 7200)) { await print({ ok: false, error: { code: 'bad-input', message: '--timeout takes 1 to 7200 seconds.' } }); code = 1; } else {
  const clock = setTimeout(() => stop.abort(new Oops('timeout', `It took longer than ${most} seconds and was stopped.`)), most * 1000);
  code = await answer(async () => {
    if (what === 'self-test') return selfTest(job, DO);
    if (what !== 'run') throw new Oops('bad-input', `There is no "${what || args[0]}". Use: run, tools, self-test or version.`);
    const o = await Promise.race([command(), new Promise<never>((_, no) => stop.signal.addEventListener('abort', () => no(stop.signal.reason), { once: true }))]);
    if (!isObj(o)) throw new Oops('bad-input', 'The command has to be { "do": ... }.');
    if (typeof o.do !== 'string' || !Object.hasOwn(DO, o.do)) throw new Oops('bad-input', `do has to be one of: ${Object.keys(DO).join(', ')}.`);
    return DO[o.do](o, job);
  });
  clearTimeout(clock);
}
process.exit(code);
