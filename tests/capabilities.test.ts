// Each page may call what its code calls. A command a window is not allowed fails quietly in a catch: Quit counted no pins.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const walk = (d: string): string[] => !fs.existsSync(path.join(root, d)) ? [] : fs.readdirSync(path.join(root, d), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);

/* api.ts: the name each call invokes */
const invokes: Record<string, string> = {};
for (const m of read('src/api.ts').matchAll(/^\s*(\w+):\s*\([^)]*\)[^=]*=>[\s\S]*?invoke(?:<[^>]*>)?\('(\w+)'/gm)) invokes[m[1]] = m[2];

/* a window's capability, and the code that runs in it */
const pages: Record<string, { files: string[] }> = {
  studio: { files: ['src/studio', 'src/edit', 'src/tutorial', 'src/agent', 'src/ask', 'src/draw', 'src/story'].flatMap(walk) },
  desk: { files: walk('src/desk') },
  viewer: { files: walk('src/viewer') },
  capture: { files: walk('src/overlay').filter(f => !/scroll\.ts$/.test(f)) },
  scroll: { files: ['src/overlay/scroll.ts'] },
  pin: { files: walk('src/pin') },
  note: { files: walk('src/note') },
};

describe('what each window may call', () => {
  it('knows the calls in api.ts', () => expect(Object.keys(invokes).length).toBeGreaterThan(50));
  for (const [cap, { files }] of Object.entries(pages)) {
    it(`${cap}: every call its code makes is allowed`, () => {
      const allowed = new Set((JSON.parse(read(`src-tauri/capabilities/${cap}.json`)).permissions as unknown[])
        .filter((p): p is string => typeof p === 'string').map(p => p.replace(/^allow-/, '').replace(/-/g, '_')));
      const used = new Set(files.flatMap(f => [...read(f).matchAll(/api\.(\w+)\(/g)].map(m => m[1])));
      expect([...used].filter(u => invokes[u] && !allowed.has(invokes[u])).map(u => invokes[u])).toEqual([]);
    });
  }
});
