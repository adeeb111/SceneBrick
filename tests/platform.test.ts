// One change goes to everyone: the shared Rust code never asks which system it runs on. What differs is in platform/win and
// platform/lin, behind the one list in platform/mod.rs, and the pages have one file for it too (src/core/os.ts).
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const rust = 'src-tauri/src', here = join(rust, 'platform');

describe('one core for every system', () => {
  it('only platform/ knows which system it is', () => {
    const odd = walk(rust).filter(f => f.endsWith('.rs') && !f.startsWith(here)).flatMap(f => {
      /* a test may need the system it runs on */
      const code = readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('#[cfg(test)]\nmod tests')[0]
        /* what only one system calls may be unused on the other */
        .replace(/#\[cfg_attr\((windows|target_os = "linux"), allow\(dead_code\)\)\]\n/g, '')
        .replace(/#!\[cfg_attr\(not\(debug_assertions\), windows_subsystem = "windows"\)\]/, '')
        .replace(/^\s*\/\/.*$/gm, '')
        /* a rule over several lines is read as one */
        .replace(/cfg(_attr)?!?\([^\]]*?\)\]/g, r => r.replace(/\s+/g, ' '));
      const odd = /cfg(_attr)?!?\(.*\b(windows|target_os|unix|target_family)\b|\b(winreg|windows|windows_core|webview2_com|webkit2gtk|gtk|libc)::|consts::(OS|FAMILY)|\.(gtk_window|hwnd|default_vbox)\(|Command::new\("(explorer|cmd|xdg-open|gsettings|gio)"/;
      return code.split('\n').filter(l => odd.test(l)).map(l => `${f}: ${l.trim()}`);
    });
    expect(odd).toEqual([]);
  });
  it('both systems have the same parts', () => {
    const parts = (s: string) => readdirSync(join(here, s)).filter(f => f !== 'mod.rs');
    expect(parts('win').filter(f => !parts('lin').includes(f))).toEqual([]);
    /* how Linux does it, not what: nothing outside lin/ asks for these */
    expect(parts('lin').filter(f => !parts('win').includes(f))).toEqual(['desktop.rs']);
  });
  it('the pages ask in one place', () => {
    const odd = walk('src').filter(f => f.endsWith('.ts') && f !== join('src', 'core', 'os.ts') && /navigator\??\.(userAgent|platform|appVersion)|\buserAgent(Data)?\b/.test(readFileSync(f, 'utf8')));
    expect(odd).toEqual([]);
  });
});
