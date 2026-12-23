import { defineConfig } from 'vite';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;

const vendor = (p: string) => fileURLToPath(new URL(`./vendor/mindbot/${p}`, import.meta.url));
/* Ask's small table of word meanings (3.9 MB) is read from beside the code that uses it */
const meanings = { name: 'meaning-table', apply: 'build' as const, generateBundle(this: { emitFile(f: object): string }) { this.emitFile({ type: 'asset', fileName: 'assets/meaning-table/table.bin', source: readFileSync(vendor('c/meaning-table/table.bin')) }); } };

// Tauri expects a fixed dev port and a relative base for the packaged app.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [meanings],
  /* MindBot, the engine behind Ask (vendor/README.md) */
  resolve: { alias: [{ find: /^mindbot$/, replacement: vendor('index.js') }, { find: /^mindbot\/([\w-]+)$/, replacement: `${vendor('')}$1.js` }] },
  clearScreen: false,
  server: { port: 1430, strictPort: true },
  build: { target: 'es2022', /* not in the packaged app: 6 MB nobody can use there */
    sourcemap: !process.env.TAURI_ENV_PLATFORM, chunkSizeWarningLimit: 4000 },
  test: { environment: 'node', exclude: ['node_modules/**', 'dist/**', 'src-tauri/**'] },
} as never);
