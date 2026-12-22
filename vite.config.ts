import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const dataHash = createHash('sha256').update(readFileSync('public/data/poe2-weapons.json')).digest('hex').slice(0, 8);

export default defineConfig({
  // `public/_headers` lets browsers reuse the data for a day, so new code has to ask for new data by a new URL.
  define: { __DATA_VERSION__: JSON.stringify(dataHash) },
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    // The planner and the FAQ each have one static page per language.
    rollupOptions: { input: ['index.html', 'en/index.html', 'faq/index.html', 'en/faq/index.html'] },
  },
});
