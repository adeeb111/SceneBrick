import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/* `tauri build` stops when the JS API and the Rust crate are on different minor versions. Pushes never run it (only a
   tag does), so a mismatch would first show up in the release build. */
const minor = (v: string) => v.split('.').slice(0, 2).join('.');

describe('Tauri versions', () => {
  it('the JS API and the Rust crate are on the same minor version', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    const js = lock.packages['node_modules/@tauri-apps/api'].version as string;
    const cargo = readFileSync('src-tauri/Cargo.lock', 'utf8');
    const rust = /\[\[package\]\]\r?\nname = "tauri"\r?\nversion = "([^"]+)"/.exec(cargo)?.[1];
    expect(rust).toBeTruthy();
    expect(minor(js)).toBe(minor(rust!));
  });
});
