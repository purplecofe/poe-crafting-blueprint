import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { pageHtml } from './src/pages';
import { fetchNinjaSnapshot } from './src/data/prices';

const rawData = readFileSync('public/data/poe2-weapons.json');
const dataHash = createHash('sha256').update(rawData).digest('hex').slice(0, 8);
const parsedData = JSON.parse(rawData.toString('utf8')) as Record<string, unknown>;
const dataMeta = {
  ...(typeof parsedData.gameVersion === 'string' && parsedData.gameVersion.trim()
    ? { gameVersion: parsedData.gameVersion.trim() }
    : {}),
  ...(typeof parsedData.upstreamUpdatedAt === 'string' && !Number.isNaN(Date.parse(parsedData.upstreamUpdatedAt))
    ? { upstreamUpdatedAt: parsedData.upstreamUpdatedAt }
    : {}),
  generatedAt: typeof parsedData.generatedAt === 'string' ? parsedData.generatedAt : '',
  source: typeof parsedData.source === 'string' && parsedData.source.trim()
    ? parsedData.source.trim()
    : 'repoe-fork.github.io/poe2',
  ...(parsedData.fromCache === true ? { fromCache: true } : {}),
};
// `public/_headers` lets browsers reuse the data for a day, so new code has to ask for new data by a new URL.
const dataUrl = `/data/poe2-weapons.json?v=${dataHash}`;

const sharedPages: Plugin = {
  name: 'shared-pages',
  transformIndexHtml: { order: 'pre', handler: (html, { path }) => pageHtml(path) ?? html },
};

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

/** The planner and the item library need the data before they can draw. Without this the download waits until the scripts have run. */
const preloadData: Plugin = {
  name: 'preload-data',
  transformIndexHtml: (_, { path }) =>
    /^\/(en\/)?(items\/)?index\.html$/.test(path)
      ? [{ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: true, href: dataUrl }, injectTo: 'head' }]
      : [],
};

const beaconToken = process.env.CF_BEACON_TOKEN?.trim();

/** Manual Web Analytics beacon with spa=false so history.replaceState plan edits do not dilute field LCP/TTFB. */
const webAnalytics: Plugin = {
  name: 'web-analytics',
  apply: 'build',
  transformIndexHtml: (_, { path }) =>
    !beaconToken || path === '/404.html'
      ? []
      : [
          {
            tag: 'script',
            attrs: {
              defer: true,
              src: 'https://static.cloudflareinsights.com/beacon.min.js',
              'data-cf-beacon': JSON.stringify({ token: beaconToken, spa: false }),
            },
            injectTo: 'body',
          },
        ],
};

/** Serve live poe.ninja prices through /api/prices during local Vite development with a 15-minute cache. */
const devPricesApi: Plugin = {
  name: 'dev-prices-api',
  apply: 'serve',
  configureServer(server) {
    let cached: { body: string; at: number } | null = null;
    server.middlewares.use('/api/prices', async (_, res) => {
      try {
        if (!cached || Date.now() - cached.at > 15 * 60_000) {
          cached = { body: JSON.stringify(await fetchNinjaSnapshot()), at: Date.now() };
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(cached.body);
      } catch {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'priceFetchFailed' }));
      }
    });
  },
};

export default defineConfig({
  define: { __DATA_URL__: JSON.stringify(dataUrl), __DATA_META__: JSON.stringify(dataMeta) },
  plugins: [react(), sharedPages, statusScreens, preloadData, webAnalytics, devPricesApi],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    // The planner, the item library and the FAQ each have one static page per language. Cloudflare Pages serves 404.html for unknown paths.
    rollupOptions: { input: ['index.html', 'en/index.html', 'items/index.html', 'en/items/index.html', 'faq/index.html', 'en/faq/index.html', '404.html'] },
  },
});
