import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/* public/licences.txt is written by scripts/licences.mjs; this says when it is older than the packages. */
const text = readFileSync('public/licences.txt', 'utf8');

describe('licences', () => {
  it('names every npm part that ships, at its version', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages as Record<string, { version: string; dev?: boolean }>;
    const missing = Object.entries(lock)
      .filter(([k, v]) => k && !v.dev && !/@types\/|undici-types|node_modules\/onnxruntime-web$/.test(k))
      .map(([k, v]) => `${k.replace(/.*node_modules\//, '')} ${v.version}`)
      .filter(n => !text.includes(`\n${n}\n`));
    expect(missing).toEqual([]);
  });

  it('names every Rust part the app asks for itself', () => {
    const lock = readFileSync('src-tauri/Cargo.lock', 'utf8').split('[[package]]');
    const app = lock.find(p => p.includes('name = "scenebrick"'))!;
    const deps = [...app.matchAll(/^ "([^" ]+)(?: ([^" ]+))?/gm)].map(m => [m[1], m[2]]);
    const missing = deps.filter(([n]) => !['tauri-build', 'appdoor'].includes(n)).map(([n, v]) => {
      const at = v ?? /version = "([^"]+)"/.exec(lock.find(p => p.includes(`name = "${n}"`))!)![1];
      return `${n} ${at}`;
    }).filter(n => !text.includes(`\n${n}\n`));
    expect(missing).toEqual([]);
  });

  it('carries the texts, and nothing under the GPL', () => {
    for (const s of ['Apache License', 'Mozilla Public License Version 2.0', 'SIL OPEN FONT LICENSE', 'Independent JPEG Group', 'Princeton University']) expect(text).toContain(s);
    expect(text.split('='.repeat(78))[1]).not.toMatch(/GPL/);
  });
});
