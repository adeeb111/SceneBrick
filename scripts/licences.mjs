// Writes public/licences.txt: every part SceneBrick ships and its licence text. The app shows it (Settings > Licences)
// and the Store package carries it. Run it after a package changes: node scripts/licences.mjs
// It needs both package folders filled: npm ci, and cargo fetch in src-tauri. tests/licences.test.ts says when it is old.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const read = f => readFileSync(f, 'utf8').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
const own = n => read(`licences/${n}.txt`);
const NAMES = /^(licen[cs]e|copying|copyright|notice|unlicense|patents)/i;
/** The licence texts in a package's folder. */
const texts = dir => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
  .filter(e => e.isFile() && NAMES.test(e.name) && !/\.(js|ts|rs|html)$/i.test(e.name))
  .sort((a, b) => (a.name < b.name ? -1 : 1)).map(e => read(join(dir, e.name))).filter(Boolean);

/* parts: { name, licence, where, texts } */
const parts = [];
const add = (name, licence, where, ...t) => parts.push({ name, licence, where, texts: t });

/* ---------- what no package list names ---------- */
add('ONNX Runtime Web', 'MIT', 'https://github.com/microsoft/onnxruntime', own('onnxruntime'), own('onnxruntime-parts'));
add('U²-Net small model, u2netp (Xuebin Qin and others), used unchanged', 'Apache-2.0', 'https://github.com/xuebinqin/U-2-Net', own('apache-2.0'));
add('The same model as an .onnx file, from rembg', 'MIT', 'https://github.com/danielgatis/rembg', own('rembg'));
add('Tesseract OCR and its language files (tessdata_fast), used unchanged', 'Apache-2.0', 'https://github.com/tesseract-ocr', own('apache-2.0'));
add('Leptonica, inside tesseract.js-core', 'BSD-2-Clause', 'https://github.com/DanBloomberg/leptonica', own('leptonica'));
add('libjpeg, inside tesseract.js-core. This software is based in part on the work of the Independent JPEG Group', 'IJG', 'https://github.com/LuaDist/libjpeg', own('libjpeg'));
add('libpng, inside tesseract.js-core', 'libpng-2.0', 'https://github.com/glennrp/libpng', own('libpng'));
add('libtiff, inside tesseract.js-core', 'libtiff', 'https://gitlab.com/libtiff/libtiff', own('libtiff'));
add('libwebp, inside tesseract.js-core', 'BSD-3-Clause', 'https://github.com/webmproject/libwebp', own('libwebp'));
add('giflib, inside tesseract.js-core', 'MIT', 'https://github.com/mirrorer/giflib', own('giflib'));
add('zlib, inside tesseract.js-core', 'Zlib', 'https://github.com/madler/zlib', own('zlib'));
add('openlibm, inside tesseract.js-core', 'MIT, ISC and BSD-2-Clause', 'https://github.com/JuliaMath/openlibm', own('openlibm'));
add('Emscripten and musl, inside the WebAssembly files', 'MIT', 'https://github.com/emscripten-core/emscripten', own('emscripten'), own('musl'));
add('Patrick Hand (font)', 'OFL-1.1', 'https://fonts.google.com/specimen/Patrick+Hand', read('public/fonts/OFL-PatrickHand.txt'));
add('MindBot (Ask), with what it carries', 'MIT', 'https://github.com/adeeb111/MindBot', read('vendor/mindbot/LICENSE'), read('vendor/mindbot/THIRD-PARTY-NOTICES.md'));
add('Microsoft WebView2 loader', 'BSD-3-Clause', 'https://www.nuget.org/packages/Microsoft.Web.WebView2', own('webview2-loader'));
add('The Rust standard library', 'MIT OR Apache-2.0', 'https://github.com/rust-lang/rust', own('mit'));

/* ---------- npm: everything that isn't only for building ---------- */
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
for (const [k, v] of Object.entries(lock)) {
  if (!k || v.dev) continue;
  const name = k.replace(/.*node_modules\//, '');
  /* types only, nothing of it is in the app */
  if (name.startsWith('@types/') || name === 'undici-types' || name === 'onnxruntime-web') continue;
  const p = JSON.parse(readFileSync(join(k, 'package.json'), 'utf8'));
  const repo = typeof p.repository === 'string' ? p.repository : p.repository?.url;
  add(`${name} ${v.version}`, v.license ?? p.license, `https://www.npmjs.com/package/${name}/v/${v.version}`, ...own_or(texts(k), v.license ?? p.license, p.author?.name ?? p.author ?? repo ?? name));
}

/* ---------- Rust: what the programs are built from (the app on Windows and Linux, and Windows' setup window) ---------- */
for (const [manifest, system] of [['src-tauri/Cargo.toml', 'x86_64-pc-windows-msvc'], ['setup/Cargo.toml', 'x86_64-pc-windows-msvc'], ['src-tauri/Cargo.toml', 'x86_64-unknown-linux-gnu']]) {
  const m = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', system, '--manifest-path', manifest], { maxBuffer: 1 << 28 }));
  const by = new Map(m.packages.map(p => [p.id, p])), node = new Map(m.resolve.nodes.map(n => [n.id, n]));
  const seen = new Set(), todo = [m.resolve.root];
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of node.get(id).deps) if (d.dep_kinds.some(k => k.kind === null)) todo.push(d.pkg);
  }
  for (const id of seen) {
    const p = by.get(id), dir = p.manifest_path.replace(/[\\/]Cargo\.toml$/, '');
    /* ours: SceneBrick, its setup window, AppDoor */
    if (!p.source || parts.some(x => x.name === `${p.name} ${p.version}`)) continue;
    const t = p.name.startsWith('webview2-com') ? [own('webview2-com')] : texts(dir);
    add(`${p.name} ${p.version}`, p.license ?? 'see the text', `https://crates.io/crates/${p.name}/${p.version}`, ...own_or(t, p.license, p.authors.join(', ') || p.repository || p.name));
  }
}

/** A package without a licence file: the standard text of the licence it names, with who made it. */
function own_or(t, licence, who) {
  if (t.length) return t;
  const l = String(licence);
  const by = `Copyright (c) ${String(who).replace(/\s*<[^>]*>/g, '')}\n\n`;
  if (/MIT/.test(l)) return [by + own('mit').replace(/^Copyright.*$/m, '').trim()];
  if (/ISC/.test(l)) return [by + own('isc')];
  if (/Apache/.test(l)) return [own('apache-2.0')];
  if (/BSL-1/.test(l)) return [own('bsl-1.0')];
  if (/MPL-2/.test(l)) return [own('mpl-2.0')];
  /* Dropbox's alloc-no-stdlib and alloc-stdlib leave their licence file out of the package */
  if (/BSD-3/.test(l) && /dropbox/.test(who)) return [own('bsd-3')];
  throw new Error(`no licence text for ${who} (${l}): add one to licences/`);
}

parts.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
/* one text, all the parts it belongs to */
const same = new Map();
for (const p of parts) for (const t of new Set(p.texts)) {
  const k = t.replace(/\s+/g, ' ');
  if (!same.has(k)) same.set(k, { t, of: [] });
  same.get(k).of.push(p.name);
}
const line = '='.repeat(78);
const mpl = parts.filter(p => /MPL/.test(p.licence)).map(p => p.name);
const out = `SceneBrick and the parts it is made of

SceneBrick is Copyright 2026 Adeeb Khan, under the Apache License 2.0 (its text is below).
Source code: https://github.com/adeeb111/SceneBrick

It ships the parts listed here, each under its own licence. The texts follow the list.
Written by scripts/licences.mjs. Names and trademarks belong to their owners.

These are under the Mozilla Public License 2.0 and are used unchanged. Their source code is
at the address beside each one: ${mpl.join(', ')}.

${line}
${parts.map(p => `${p.name}\n    ${p.licence}\n    ${p.where}`).join('\n')}

${line}
SceneBrick, AppDoor

${read('LICENSE')}

${[...same.values()].map(s => `${line}\n${s.of.join(', ')}\n\n${s.t}`).join('\n\n')}
`;
writeFileSync('public/licences.txt', out);
console.log(`public/licences.txt: ${parts.length} parts, ${same.size} texts, ${Math.round(Buffer.byteLength(out) / 1024)} KB`);
