// Makes the engine's folder: pi/dist. Run it with: npm run pi
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

const out = 'pi/dist', langs = ['eng', 'ben'], version = readFileSync('pi/VERSION', 'utf8').trim();
rmSync(out, { recursive: true, force: true });
await build({
  configFile: false, logLevel: 'warn', publicDir: false,
  build: {
    outDir: out, emptyOutDir: false, target: 'node20', minify: false, ssr: true,
    rollupOptions: { input: { engine: 'pi/src/main.ts', reader: 'pi/src/reader.ts' }, external: ['tesseract.js', /^node:/], output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: 'part-[hash].mjs' } },
  },
});
mkdirSync(`${out}/tesseract`); mkdirSync(`${out}/lang`);
for (const [a, b] of [['tesseract-core-simd-lstm.js', 'core.js'], ['tesseract-core-simd-lstm.wasm', 'core.wasm']]) copyFileSync(`node_modules/tesseract.js-core/${a}`, `${out}/tesseract/${b}`);
/* beside .mjs files, core.js is of the older kind */
writeFileSync(`${out}/package.json`, `${JSON.stringify({ name: 'scenebrick-engine', version, private: true, license: 'Apache-2.0' })}\n`);
for (const l of langs) copyFileSync(`public/ocr/${l}.traineddata.gz`, `${out}/lang/${l}.traineddata.gz`);
writeFileSync(`${out}/scenebrick`, '#!/bin/sh\n# SceneBrick, the engine. It starts when it is called and ends when it is done.\nexec node "$(dirname "$(readlink -f "$0")")/engine.mjs" "$@"\n');
chmodSync(`${out}/scenebrick`, 0o755);
writeFileSync(`${out}/VERSION`, `${version}\n`);
copyFileSync('LICENSE', `${out}/LICENSE`); copyFileSync('pi/README.md', `${out}/README.md`);

/* the licences of what is in the folder. ffmpeg is not: it is the system's */
const own = n => readFileSync(`licences/${n}.txt`, 'utf8').trim(), part = (n, l, t) => `${'='.repeat(78)}\n${n}\n${l}\n${'='.repeat(78)}\n\n${t}\n`;
writeFileSync(`${out}/THIRD-PARTY-LICENSES.txt`, ['SceneBrick itself is under the Apache License 2.0 (LICENSE). In this folder there is also:\n',
  part('Tesseract OCR and its language files (tessdata_fast), used unchanged; tesseract.js-core', 'Apache-2.0', own('apache-2.0')),
  ...[['Leptonica', 'BSD-2-Clause', 'leptonica'], ['libjpeg. This software is based in part on the work of the Independent JPEG Group', 'IJG', 'libjpeg'], ['libpng', 'libpng-2.0', 'libpng'], ['libtiff', 'libtiff', 'libtiff'], ['libwebp', 'BSD-3-Clause', 'libwebp'], ['giflib', 'MIT', 'giflib'], ['zlib', 'Zlib', 'zlib'], ['openlibm', 'MIT, ISC and BSD-2-Clause', 'openlibm'], ['Emscripten', 'MIT', 'emscripten'], ['musl', 'MIT', 'musl']].map(([n, l, f]) => part(`${n}, inside tesseract.js-core`, l, own(f))),
].join('\n'));
console.log(`pi/dist: SceneBrick engine ${version}`);
