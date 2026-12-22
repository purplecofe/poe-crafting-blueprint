import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const dataHash = createHash('sha256').update(readFileSync('public/data/poe2-weapons.json')).digest('hex').slice(0, 8);

/** Inlines the loading, error and 404 screens, because they have to work when no file under `/assets/` does. */
const statusScreens: Plugin = {
  name: 'status-screens',
  transformIndexHtml: (html, { path }) => ({
    html: html.replace('<!--blueprint-->', () => readFileSync('src/ui/blueprint.svg', 'utf8')),
    tags: [
      { tag: 'style', children: readFileSync('src/styles/status.css', 'utf8'), injectTo: 'head' },
      // The 404 page has no script to guard.
      ...(path === '/404.html' ? [] : [{ tag: 'script', children: readFileSync('src/bootGuard.js', 'utf8'), injectTo: 'head' as const }]),
    ],
  }),
};

export default defineConfig({
  // `public/_headers` lets browsers reuse the data for a day, so new code has to ask for new data by a new URL.
  define: { __DATA_VERSION__: JSON.stringify(dataHash) },
  plugins: [react(), statusScreens],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    // The planner and the FAQ each have one static page per language. Cloudflare Pages serves 404.html for unknown paths.
    rollupOptions: { input: ['index.html', 'en/index.html', 'faq/index.html', 'en/faq/index.html', '404.html'] },
  },
});
