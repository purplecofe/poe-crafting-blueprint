// Loads the built site in a real Chrome and reads what the browser drew, frame by frame, from a performance trace.
// Used by scripts/check-loading.mjs. Plain CDP over Node's WebSocket, so it needs no extra package.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The 4G numbers are the DevTools presets. `fast` is a good home connection. */
export const NETWORKS = {
  fast: { latency: 40, downloadThroughput: 50e6 / 8, uploadThroughput: 20e6 / 8 },
  fast4g: { latency: 165, downloadThroughput: (9e6 / 8) * 0.9, uploadThroughput: (1.5e6 / 8) * 0.9 },
  slow4g: { latency: 562.5, downloadThroughput: (1.6e6 / 8) * 0.9, uploadThroughput: (0.75e6 / 8) * 0.9 },
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

/** Serves a build as Cloudflare Pages does: brotli, ETags, 404.html, and the cache rules of public/_headers. */
export async function serve(dist, { editHtml = (html) => html, intercept = () => false } = {}) {
  const files = new Map();
  const load = (path) => {
    if (!files.has(path)) {
      const file = join(dist, path.endsWith('/') ? `${path}index.html` : path);
      if (!existsSync(file) || !extname(file)) return null;
      let raw = readFileSync(file);
      if (extname(file) === '.html') raw = Buffer.from(editHtml(raw.toString()));
      const body = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
      files.set(path, { body, type: TYPES[extname(file)] ?? 'application/octet-stream', etag: `W/"${createHash('md5').update(raw).digest('hex')}"` });
    }
    return files.get(path);
  };
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (intercept(pathname, res)) return;
    const found = load(pathname);
    const file = found ?? load('/404.html');
    const headers = {
      'Content-Type': file.type,
      'Content-Encoding': 'br',
      ETag: file.etag,
      'Cache-Control': pathname.startsWith('/data/') ? 'public, max-age=3600, stale-while-revalidate=86400' : 'public, max-age=0, must-revalidate',
    };
    if (found && req.headers['if-none-match'] === file.etag) return res.writeHead(304, headers).end();
    res.writeHead(found ? 200 : 404, headers).end(file.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); server.unref(); } };
}

function findChrome() {
  const found = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((p) => p && existsSync(p));
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH.');
  return found;
}

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'loading-check-'));
  const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let log = '';
    chrome.stderr.on('data', (d) => {
      log += d;
      const m = /DevTools listening on (ws:\S+)/.exec(log);
      if (m) resolve(m[1]);
    });
    chrome.on('exit', () => reject(new Error(`Chrome did not start:\n${log}`)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const calls = new Map();
  const listeners = new Set();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (!msg.id) return listeners.forEach((l) => l(msg));
    const { resolve, reject, method } = calls.get(msg.id);
    calls.delete(msg.id);
    if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
    else resolve(msg.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      calls.set(++id, { resolve, reject, method });
      // Chrome does not always answer for a page that is going away.
      setTimeout(() => reject(new Error(`${method}: no answer`)), 15_000).unref();
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const attach = async (browserContextId) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cdp = (method, params) => send(method, params, sessionId);
    const evaluate = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    return { cdp, evaluate, sessionId };
  };
  const reader = await attach();
  return {
    send, attach, reader, listeners,
    close: async () => {
      await send('Browser.close').catch(() => {});
      ws.close();
      chrome.stderr?.destroy();
      await new Promise((r) => (chrome.exitCode === null ? chrome.on('exit', r) : r()));
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

/** Runs in the page before its own scripts. Notes the loading screen's state and the item's place in every frame the page prepares. */
function recorder() {
  const log = (window.__log = { ticks: [], hero: [], handoff: null });
  let boot = null;
  new MutationObserver(() => {
    boot ??= document.getElementById('boot');
    if (boot && !boot.isConnected) log.handoff ??= performance.now();
  }).observe(document, { childList: true, subtree: true });
  const tick = () => {
    const el = document.querySelector('.status');
    if (el) {
      const title = el.querySelector('.status-title');
      const drawing = el.querySelector('.status-art .draw > *')?.getAnimations()[0];
      log.ticks.push({
        clock: document.timeline.currentTime,
        t: performance.now(), state: el.dataset.state, boot: el.id === 'boot', opacity: Number(getComputedStyle(el).opacity),
        drawing: drawing ? drawing.currentTime - drawing.effect.getTiming().delay : null, top: title.getBoundingClientRect().top, title: title.textContent,
      });
    }
    const hero = document.getElementById('hero');
    if (hero) {
      const { left, top } = hero.getBoundingClientRect();
      log.hero.push({ left, top, moving: document.getElementById('world').getAnimations().length > 0 });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Runs in a separate page. The blueprint is blue (B − R = 70) and fills the screen; the app is grey (3) with some blue parts. */
async function classify(images) {
  const out = [];
  for (const src of images) {
    const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${src}`)).blob());
    const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    const { data } = g.getImageData(0, 0, bmp.width, bmp.height);
    const blue = [];
    let ink = 0, light = 0, min = 255, max = 0;
    for (let i = 0; i < data.length; i += 4) {
      const y = (data[i] + data[i + 1] + data[i + 2]) / 3;
      blue.push(data[i + 2] - data[i]);
      light += y;
      if (y > 130) ink++;
      if (y < min) min = y;
      if (y > max) max = y;
    }
    light /= blue.length;
    const tint = blue.sort((a, b) => a - b)[blue.length >> 1];
    const kind = light > 230 && max - min < 20 ? 'before' : tint >= 8 ? 'blueprint' : max - min < 20 ? 'blank' : 'app';
    out.push({ kind, tint, ink: ink / blue.length });
  }
  return out;
}

/** One page load. `page` keeps its cache between calls, so a second load of the same page is a warm one. */
export async function record(browser, page, url, { network, cpu = 1, settle = 300, until, timeout = 60_000 } = {}) {
  const { cdp, evaluate, sessionId } = page;
  await cdp('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1, ...NETWORKS[network] });
  await cdp('Emulation.setCPUThrottlingRate', { rate: cpu });
  const events = [];
  let complete;
  const done = new Promise((r) => (complete = r));
  const listen = (msg) => {
    if (msg.method === 'Tracing.dataCollected') events.push(...msg.params.value);
    if (msg.method === 'Tracing.tracingComplete') complete();
  };
  browser.listeners.add(listen);
  await cdp('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['blink.user_timing', 'disabled-by-default-devtools.screenshot'], excludedCategories: ['*'] } });
  await cdp('Page.navigate', { url });
  const end = Date.now() + timeout;
  // A navigation can destroy the page while it is being asked.
  while (!(await evaluate(until ?? `location.href !== 'about:blank' && !document.querySelector('.status') && !!document.querySelector('#root > *')`).catch(() => false))) {
    if (Date.now() > end) throw new Error(`Timed out: ${url} ${network}`);
    await sleep(20);
  }
  await sleep(settle);
  await cdp('Tracing.end');
  await done;
  browser.listeners.delete(listen);
  const page_ = await evaluate(`({ ...window.__log, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null, data: performance.getEntriesByType('resource').filter((e) => e.name.includes('/data/')).map((e) => ({ start: e.startTime, end: e.responseEnd })), origin: performance.timeOrigin })`);
  const start = events.filter((e) => e.name === 'navigationStart' && String(e.args.data?.documentLoaderURL).startsWith(new URL(url).origin)).at(-1).ts;
  const shots = events.filter((e) => e.name === 'Screenshot' && e.ts >= start).sort((a, b) => a.ts - b.ts);
  const kinds = await browser.reader.evaluate(`(${classify})(${JSON.stringify(shots.map((s) => s.args.snapshot))})`);
  const frames = shots.map((s, i) => ({ t: (s.ts - start) / 1000, ...kinds[i], jpeg: s.args.snapshot })).filter((f) => f.kind !== 'before');
  return { ...page_, frames, ...summarize(frames, page_) };
}

/** How far the item was from its first place, and whether the canvas was animated. Null on pages without a canvas. */
export function canvasMoves(hero) {
  if (!hero.length) return null;
  return { shift: Math.max(...hero.map((h) => Math.hypot(h.left - hero[0].left, h.top - hero[0].top))), moving: hero.some((h) => h.moving) };
}

/** Consecutive frames of one kind, and what a visitor would notice. */
function summarize(frames, { ticks, hero, handoff }) {
  const runs = [];
  for (const f of frames) {
    if (runs.at(-1)?.kind !== f.kind) runs.push({ kind: f.kind, from: f.t, to: f.t });
    runs.at(-1).to = f.t;
  }
  runs.forEach((r, i) => (r.ms = (runs[i + 1]?.from ?? r.to) - r.from));
  const seen = ticks.filter((k) => k.opacity > 0);
  let replay = 0;
  let jump = 0;
  for (let i = 1; i < ticks.length; i++) {
    const [a, b] = [ticks[i - 1], ticks[i]];
    if (a.state !== b.state) continue;
    // How far the drawing left its own clock as React took over. It loops by itself, so only the clock tells a loop from a restart.
    if (a.boot && !b.boot && a.drawing !== null && b.drawing !== null) replay = Math.max(replay, Math.abs(b.drawing - a.drawing - (b.clock - a.clock)));
    jump = Math.max(jump, Math.abs(b.top - a.top));
  }
  return {
    runs,
    app: frames.find((f) => f.kind === 'app')?.t ?? null,
    blueprint: { frames: frames.filter((f) => f.kind === 'blueprint').length, times: runs.filter((r) => r.kind === 'blueprint').length, ms: runs.filter((r) => r.kind === 'blueprint').reduce((s, r) => s + r.ms, 0), ticks: seen.length },
    replay, jump, erased: erased(frames, handoff),
    canvas: canvasMoves(hero),
  };
}

/** How much of the drawn lines vanished from the picture as React took over #boot, from 0 to 1. Lines are only added while it draws. */
function erased(frames, handoff) {
  const drawn = frames.filter((f) => f.kind === 'blueprint');
  // The rest of the picture is light too, so count from the first frame that is no longer fading in.
  const start = drawn.find((f) => f.tint >= 65);
  const before = drawn.filter((f) => f.t < handoff).at(-1);
  const after = drawn.filter((f) => f.t >= handoff && f.t < handoff + 200);
  if (!start || !before || !after.length || before.ink <= start.ink) return 0;
  return Math.max(0, before.ink - Math.min(...after.map((f) => f.ink))) / (before.ink - start.ink);
}

/** A tab with an empty cache. Fonts and icons come from other sites, so they are blocked unless the live site is measured. */
export async function openPage(browser, { external = false, reducedMotion = false } = {}) {
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const page = await browser.attach(browserContextId);
  await page.cdp('Page.enable');
  await page.cdp('Network.enable');
  if (!external) await page.cdp('Network.setBlockedURLs', { urls: ['*://*.googleapis.com/*', '*://*.gstatic.com/*', '*://*.github.io/*', '*://*.poe2db.tw/*', '*://*.poecdn.com/*'] });
  if (reducedMotion) await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${recorder})()` });
  return { ...page, close: () => browser.send('Target.disposeBrowserContext', { browserContextId }) };
}
