import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/** Emits sw.js with the list of built files, so the app shell is available offline after one visit. */
function serviceWorker() {
  return {
    name: 'krikbuzz-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html');
      const files = ['/', ...built.map((f) => `/${f}`), ...readdirSync(here('./public')).map((f) => `/${f}`)];
      const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 10);
      const source = readFileSync(here('./sw/sw.js'), 'utf8')
        .replace('__VERSION__', version)
        .replace("['__FILES__']", JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

const api = process.env.API_URL || 'http://localhost:4000';

export default defineConfig({
  root: here('./'),
  plugins: [react(), serviceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/socket.io': { target: api, ws: true },
      '/ws': { target: api, ws: true },
    },
  },
});
