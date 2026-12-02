/* Turns the UI suite's browser coverage (COVERAGE=1 python3 tests/ui/run.py) into lines covered per source file. */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SourceMapConsumer } from 'source-map-js';

const runs = JSON.parse(readFileSync(join(tmpdir(), 'scenebrick-cov.json'), 'utf8'));
const byFile = new Map();
for (const r of runs) {
  const file = 'dist/assets/' + r.url.split('/assets/')[1].split('?')[0];
  if (!byFile.has(file)) byFile.set(file, []);
  byFile.get(file).push(...r.functions.flatMap(f => f.ranges));
}
const lines = new Map();
for (const [file, ranges] of byFile) {
  let code, map;
  try { code = readFileSync(file, 'utf8'); map = new SourceMapConsumer(JSON.parse(readFileSync(file + '.map', 'utf8'))); } catch { continue; }
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) starts.push(i + 1);
  const hit = off => {
    let best = null;
    for (const g of ranges) if (g.startOffset <= off && off < g.endOffset && (!best || g.endOffset - g.startOffset <= best.endOffset - best.startOffset)) best = g;
    return best ? best.count > 0 : false;
  };
  const seen = new Map();
  map.eachMapping(m => {
    if (!m.source || !m.source.includes('/src/') || m.source.includes('node_modules')) return;
    const src = 'src/' + m.source.split('/src/').pop();
    const off = starts[m.generatedLine - 1] + m.generatedColumn;
    const key = src + ':' + m.originalLine;
    seen.set(key, (seen.get(key) ?? false) || hit(off));
  });
  for (const [key, h] of seen) {
    const prev = lines.get(key);
    lines.set(key, (prev ?? false) || h);
  }
}
const per = new Map();
for (const [key, h] of lines) {
  const f = key.slice(0, key.lastIndexOf(':'));
  const e = per.get(f) ?? { hit: 0, all: 0, miss: [] };
  e.all++; if (h) e.hit++; else e.miss.push(+key.slice(key.lastIndexOf(':') + 1));
  per.set(f, e);
}
let H = 0, A = 0;
const rows = [...per].sort((a, b) => a[1].hit / a[1].all - b[1].hit / b[1].all);
for (const [f, e] of rows) {
  H += e.hit; A += e.all;
  const pct = Math.round(100 * e.hit / e.all);
  console.log(`${String(pct).padStart(3)}%  ${'█'.repeat(Math.round(pct / 10)).padEnd(10, '·')}  ${f}  (${e.all - e.hit} lines missed)`);
}
console.log(`\n${Math.round(100 * H / A)}% of ${A} lines`);
if (process.argv[2]) for (const [f, e] of per) if (f.includes(process.argv[2])) console.log(f, e.miss.sort((a, b) => a - b).join(','));
