// SceneBrick's own setup: builds the setup window (setup/) and appends the installer `tauri build` made, then its size
// and a marker, which the window reads back. Run after `npx tauri build`:  npm run setup:pack
// Out: src-tauri/target/release/bundle/setup/SceneBrick-<version>-setup.exe
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const { version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const inner = `src-tauri/target/release/bundle/nsis/SceneBrick_${version}_x64-setup.exe`;
if (!existsSync(inner)) throw new Error(`${inner} is missing: run npx tauri build first`);

execFileSync('cargo', ['build', '--release', '--manifest-path', 'setup/Cargo.toml'], { stdio: 'inherit' });
const stub = 'setup/target/release/scenebrick-setup.exe';

mkdirSync('src-tauri/target/release/bundle/setup', { recursive: true });
const out = `src-tauri/target/release/bundle/setup/SceneBrick-${version}-setup.exe`;
const w = createWriteStream(out);
await pipeline(createReadStream(stub), w, { end: false });
await pipeline(createReadStream(inner), w, { end: false });
const tail = Buffer.alloc(16);
tail.writeBigUInt64LE(BigInt(statSync(inner).size), 0);
tail.write('SBSETUP1', 8, 'ascii');
await new Promise((ok, bad) => w.end(tail, e => (e ? bad(e) : ok())));
console.log(`${out} (${(statSync(out).size / 1048576).toFixed(1)} MB)`);
