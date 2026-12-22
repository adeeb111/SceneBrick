import { defineConfig } from 'vite';
import { readFileSync } from 'fs';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;

// Tauri expects a fixed dev port and a relative base for the packaged app.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  clearScreen: false,
  server: { port: 1430, strictPort: true },
  build: { target: 'es2022', /* not in the packaged app: 6 MB nobody can use there */
    sourcemap: !process.env.TAURI_ENV_PLATFORM, chunkSizeWarningLimit: 4000 },
  test: { environment: 'node', exclude: ['node_modules/**', 'dist/**', 'src-tauri/**'] },
} as never);
