import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/* Company, product and competitor names that must never appear in SceneBrick. Kept encoded so this file does not
   carry them either. */
const BANNED = new RegExp(Buffer.from('bm9raWF8YWxjYXRlbHxjaXNjb3xqdW5pcGVyfGh1YXdlaXxlcmljc3NvbnxhcmlzdGF8Y2llbmF8c3Rhcmxpbmt8bGlnaHRzaG90fHNuYWdpdHxzaGFyZXh8Z3JlZW5zaG90fGthbmF0YXxhbWFyaXNvZnR8dGltb3N8XGJTQVJcYnxTQVItfFxiSVhSXGJ8XGJOU1BcYnw3NzA1fDc3NTB8NzI1MHw3MjEwfDc5NTB8XGJTUiA/T1NcYg==', 'base64').toString(), 'i');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === 'target' || n === 'gen' || n.startsWith('.')) return [];
    return statSync(p).isDirectory() ? files(p) : /\.(ts|js|rs|html|css|md|json|nsh|toml|py)$/.test(n) ? [p] : [];
  });
}

describe('names', () => {
  it('carries no company or product names', () => {
    const hits = ['src', 'src-tauri/src', 'src-tauri/windows', 'setup/src', 'scripts', 'tests', 'index.html', 'README.md', 'CLAUDE.md', 'AGENTS.md', 'site']
      .flatMap(d => statSync(d).isDirectory() ? files(d) : [d])
      .filter(f => BANNED.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
