#!/usr/bin/env node
// Cross-platform, zero-dependency CDP verification harness for PoE2 Crafting Route Planner.
// Uses only Node.js 22+ built-ins and a local Chromium/Chrome binary.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SKILL_DIR = resolve(dirname(SCRIPT_PATH), '..');
const FIXTURE_PRICES_PATH = join(SKILL_DIR, 'fixtures', 'prices.json');
const POE_NINJA_CATEGORIES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Forgemarks', 'Runes'];
const POE_NINJA_USER_AGENT = 'poe-crafting-blueprint/0.1 (+https://github.com/purplecofe/poe-crafting-blueprint)';
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function die(msg, code = 1) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

function parseCli(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { command: positionals[0] ?? '', args: positionals.slice(1), flags };
}

function runIdOf(flags) {
  const raw = String(flags['run-id'] ?? process.env.VERIFY_RUN_ID ?? 'default');
  if (!/^[a-zA-Z0-9._-]+$/.test(raw)) die(`Invalid --run-id: ${raw}`);
  return raw;
}

function artifactDirOf(runId) {
  return resolve('artifacts', `verify-${runId}`);
}

function runtimeDirOf(runId) {
  return join(artifactDirOf(runId), '.runtime');
}

function statePathOf(runId) {
  return join(runtimeDirOf(runId), 'state.json');
}

function readState(runId) {
  const p = statePathOf(runId);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(runId, state) {
  const dir = runtimeDirOf(runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(statePathOf(runId), `${JSON.stringify(state, null, 2)}\n`);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function killPidTree(pid) {
  if (!isPidAlive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {}
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await sleep(100);
  }
  if (isPidAlive(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

function computeBuildHash(distDir) {
  const htmlPath = join(distDir, 'index.html');
  const dataPath = join(distDir, 'data', 'poe2-weapons.json');
  if (!existsSync(htmlPath) || !existsSync(dataPath)) return null;
  const h = createHash('sha256');
  h.update(readFileSync(htmlPath));
  h.update(readFileSync(dataPath));
  return h.digest('hex').slice(0, 16);
}

function parseViewport(spec) {
  const m = /^(\d+)x(\d+)$/.exec(String(spec ?? '1440x900'));
  if (!m) die(`Invalid viewport "${spec}". Expected WxH (e.g. 1440x900).`);
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 200 || height < 200) die(`Viewport too small: ${spec}`);
  return { width, height };
}

function isPriceSnapshot(value) {
  if (!value || typeof value !== 'object') return false;
  const r = value.rates;
  if (
    typeof value.league !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    !r ||
    typeof r.exalted !== 'number' ||
    !Number.isFinite(r.exalted) ||
    r.exalted <= 0 ||
    typeof r.chaos !== 'number' ||
    !Number.isFinite(r.chaos) ||
    r.chaos <= 0 ||
    !value.pricesDiv ||
    typeof value.pricesDiv !== 'object' ||
    Array.isArray(value.pricesDiv)
  ) {
    return false;
  }
  return Object.values(value.pricesDiv).some((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
}

function parseNinjaOverview(payload) {
  if (!payload || typeof payload !== 'object') return { pricesDiv: {} };
  const core = payload.core;
  const rawRates = core?.rates;
  const rates =
    core?.primary === 'divine' &&
    rawRates &&
    typeof rawRates.exalted === 'number' &&
    rawRates.exalted > 0 &&
    typeof rawRates.chaos === 'number' &&
    rawRates.chaos > 0
      ? { exalted: rawRates.exalted, chaos: rawRates.chaos }
      : undefined;
  const lineById = new Map();
  if (Array.isArray(payload.lines)) {
    for (const line of payload.lines) {
      if (line && typeof line.id === 'string' && typeof line.primaryValue === 'number' && Number.isFinite(line.primaryValue) && line.primaryValue > 0) {
        lineById.set(line.id, line.primaryValue);
      }
    }
  }
  const pricesDiv = {};
  if (Array.isArray(payload.items)) {
    for (const item of payload.items) {
      if (item && typeof item.id === 'string' && typeof item.name === 'string') {
        const price = lineById.get(item.id);
        if (price !== undefined) pricesDiv[item.name] = price;
      }
    }
  }
  return { rates, pricesDiv };
}

async function fetchLiveNinjaSnapshot() {
  const headers = { 'User-Agent': POE_NINJA_USER_AGENT };
  const idxRes = await fetch('https://poe.ninja/poe2/api/data/index-state', { headers });
  if (!idxRes.ok) throw new Error(`poe.ninja index-state returned ${idxRes.status}`);
  const idxData = await idxRes.json();
  const leagues = Array.isArray(idxData.economyLeagues) ? idxData.economyLeagues : [];
  const chosen = leagues.find((l) => l.indexed === true && typeof l.name === 'string') ?? leagues.find((l) => typeof l.name === 'string');
  if (!chosen || typeof chosen.name !== 'string') throw new Error('No active economy league found');
  const league = chosen.name;

  const payloads = await Promise.all(
    POE_NINJA_CATEGORIES.map(async (cat) => {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(cat)}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`poe.ninja ${cat} returned ${res.status}`);
      return res.json();
    })
  );

  const pricesDiv = { 'Divine Orb': 1 };
  let rates;
  for (const payload of payloads) {
    const parsed = parseNinjaOverview(payload);
    if (!rates && parsed.rates) rates = parsed.rates;
    Object.assign(pricesDiv, parsed.pricesDiv);
  }
  if (!rates) throw new Error('poe.ninja overview missing Divine exchange rates');
  return { league, updatedAt: new Date().toISOString(), rates, pricesDiv };
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error('Chrome/Chromium not found. Set CHROME_PATH.');
  return found;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function resolveDistFile(distDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const rel = decoded.replace(/^\/+/, '');
  const candidate = resolve(distDir, rel);
  if (candidate !== distDir && !candidate.startsWith(`${distDir}/`) && !candidate.startsWith(`${distDir}\\`)) {
    return null;
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  const idx = join(candidate, 'index.html');
  if (existsSync(idx) && statSync(idx).isFile()) return idx;
  return null;
}

async function runServe(flags) {
  const runId = runIdOf(flags);
  const distDir = resolve(String(flags.dist ?? 'dist'));
  const port = Number(flags.port ?? 0);
  const viewport = parseViewport(flags.viewport ?? '1440x900');
  let pricesMode = String(flags.prices ?? 'fixture');
  if (!['fixture', 'live', 'error'].includes(pricesMode)) {
    throw new Error(`Invalid --prices mode: ${pricesMode}`);
  }
  const buildHash = computeBuildHash(distDir);
  if (!buildHash) throw new Error(`Missing built files in ${distDir}. Run npm run build first.`);
  const fixtureRaw = JSON.parse(readFileSync(FIXTURE_PRICES_PATH, 'utf8'));
  let liveCache = null;

  const chromeProfileDir = join(tmpdir(), `poe-bp-verify-${runId}-${process.pid}-${Date.now()}`);
  mkdirSync(chromeProfileDir, { recursive: true });
  const chromeBin = findChrome();
  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${chromeProfileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      `--window-size=${viewport.width},${viewport.height}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let chromeExited = false;
  chrome.on('exit', () => {
    chromeExited = true;
  });

  const wsUrl = await new Promise((resolveWs, rejectWs) => {
    let log = '';
    const timer = setTimeout(() => rejectWs(new Error(`Chrome DevTools timeout:\n${log}`)), 15_000);
    chrome.stderr.on('data', (chunk) => {
      log += chunk.toString('utf8');
      const m = /DevTools listening on (ws:\S+)/.exec(log);
      if (m) {
        clearTimeout(timer);
        resolveWs(m[1]);
      }
    });
    chrome.on('exit', (code) => {
      clearTimeout(timer);
      rejectWs(new Error(`Chrome exited early (${code}):\n${log}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = (e) => rej(new Error(`CDP WebSocket error: ${e?.message ?? e}`));
  });

  let nextId = 0;
  const pending = new Map();
  let pageSessionId = null;
  let origin = '';
  const startedAt = new Date().toISOString();

  const events = {
    consoleErrors: [],
    consoleWarnings: [],
    pageExceptions: [],
    httpErrors: { sameOrigin: [], external: [] },
  };
  const requestUrls = new Map();

  const classifyUrl = (url) => {
    if (!url || !origin) return 'external';
    return url.startsWith(origin) ? 'sameOrigin' : 'external';
  };
  const isInternalVerifyUrl = (url) => Boolean(origin && url && url.startsWith(`${origin}/__verify/`));

  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(String(data));
    if (msg.id) {
      const slot = pending.get(msg.id);
      if (!slot) return;
      pending.delete(msg.id);
      clearTimeout(slot.timer);
      if (msg.error) slot.reject(new Error(`${slot.method}: ${msg.error.message}`));
      else slot.resolve(msg.result);
      return;
    }
    if (!msg.method || msg.sessionId !== pageSessionId) return;
    const p = msg.params ?? {};
    if (msg.method === 'Runtime.consoleAPICalled') {
      const text = (p.args ?? [])
        .map((a) => (a.value !== undefined ? String(a.value) : a.description ?? a.type ?? ''))
        .join(' ');
      const entry = { type: p.type, text, timestamp: new Date().toISOString() };
      if (p.type === 'error') events.consoleErrors.push(entry);
      else if (p.type === 'warning') events.consoleWarnings.push(entry);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails ?? {};
      events.pageExceptions.push({
        text: d.exception?.description ?? d.text ?? 'Unknown exception',
        url: d.url ?? '',
        lineNumber: d.lineNumber ?? 0,
        timestamp: new Date().toISOString(),
      });
    } else if (msg.method === 'Log.entryAdded') {
      const e = p.entry ?? {};
      if (e.level === 'error' && !isInternalVerifyUrl(e.url)) {
        const bucket = classifyUrl(e.url);
        events.httpErrors[bucket].push({
          source: e.source ?? 'browser',
          text: e.text ?? '',
          url: e.url ?? '',
          timestamp: new Date().toISOString(),
        });
      }
    } else if (msg.method === 'Network.requestWillBeSent') {
      if (p.requestId && p.request?.url) requestUrls.set(p.requestId, p.request.url);
    } else if (msg.method === 'Network.responseReceived') {
      const resUrl = p.response?.url ?? '';
      const status = p.response?.status ?? 0;
      if (status >= 400 && !isInternalVerifyUrl(resUrl)) {
        const bucket = classifyUrl(resUrl);
        events.httpErrors[bucket].push({
          status,
          url: resUrl,
          type: p.type ?? '',
          timestamp: new Date().toISOString(),
        });
      }
    } else if (msg.method === 'Network.loadingFailed') {
      const failUrl = requestUrls.get(p.requestId) ?? '';
      if (!p.canceled && !isInternalVerifyUrl(failUrl)) {
        const bucket = classifyUrl(failUrl);
        events.httpErrors[bucket].push({
          errorText: p.errorText ?? 'loadingFailed',
          url: failUrl,
          type: p.type ?? '',
          timestamp: new Date().toISOString(),
        });
      }
    }
  };

  const cdpSend = (method, params = {}, useBrowser = false) =>
    new Promise((resolveCdp, rejectCdp) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectCdp(new Error(`CDP timeout: ${method}`));
      }, 20_000);
      timer.unref?.();
      pending.set(id, { resolve: resolveCdp, reject: rejectCdp, method, timer });
      const payload = { id, method, params };
      if (!useBrowser && pageSessionId) payload.sessionId = pageSessionId;
      ws.send(JSON.stringify(payload));
    });

  const { targetId } = await cdpSend('Target.createTarget', { url: 'about:blank' }, true);
  ({ sessionId: pageSessionId } = await cdpSend('Target.attachToTarget', { targetId, flatten: true }, true));
  await cdpSend('Page.enable');
  await cdpSend('Runtime.enable');
  await cdpSend('Network.enable');
  await cdpSend('Log.enable');
  await cdpSend('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  let shuttingDown = false;
  let server;

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await cdpSend('Browser.close', {}, true).catch(() => {});
    } catch {}
    try {
      ws.close();
    } catch {}
    try {
      chrome.stderr?.destroy();
    } catch {}
    if (!chromeExited && isPidAlive(chrome.pid)) {
      await killPidTree(chrome.pid);
    }
    try {
      rmSync(chromeProfileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
    try {
      server?.closeAllConnections?.();
      server?.close?.();
    } catch {}
    process.exit(0);
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server = createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', origin || 'http://127.0.0.1');
    const { pathname } = reqUrl;

    if (pathname === '/__verify/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        chromePid: chrome.pid,
        chromeAlive: isPidAlive(chrome.pid),
        chromeProfileDir,
        runId,
        port: server.address().port,
        url: origin,
        dist: distDir,
        buildHash,
        pricesMode,
        startedAt,
      });
    }
    if (pathname === '/__verify/cdp' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await cdpSend(body.method, body.params ?? {}, Boolean(body.browser));
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
      }
    }
    if (pathname === '/__verify/events' && req.method === 'GET') {
      return sendJson(res, 200, events);
    }
    if (pathname === '/__verify/events/clear' && req.method === 'POST') {
      events.consoleErrors.length = 0;
      events.consoleWarnings.length = 0;
      events.pageExceptions.length = 0;
      events.httpErrors.sameOrigin.length = 0;
      events.httpErrors.external.length = 0;
      requestUrls.clear();
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/__verify/prices' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!['fixture', 'live', 'error'].includes(body.mode)) {
          return sendJson(res, 400, { ok: false, error: `Invalid prices mode: ${body.mode}` });
        }
        pricesMode = body.mode;
        const current = readState(runId);
        if (current && current.serverPid === process.pid) {
          writeState(runId, { ...current, pricesMode });
        }
        return sendJson(res, 200, { ok: true, pricesMode });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
      }
    }
    if (pathname === '/__verify/shutdown' && req.method === 'POST') {
      sendJson(res, 200, { ok: true });
      setTimeout(() => void shutdown(), 50);
      return;
    }

    if (pathname === '/api/prices' && req.method === 'GET') {
      if (pricesMode === 'error') {
        return sendJson(res, 502, { error: 'priceFetchFailed' });
      }
      if (pricesMode === 'fixture') {
        return sendJson(res, 200, { ...fixtureRaw, updatedAt: new Date().toISOString() });
      }
      try {
        if (!liveCache || Date.now() - liveCache.at > 15 * 60_000) {
          liveCache = { snapshot: await fetchLiveNinjaSnapshot(), at: Date.now() };
        }
        return sendJson(res, 200, liveCache.snapshot);
      } catch {
        return sendJson(res, 502, { error: 'priceFetchFailed' });
      }
    }

    // Leave /s unmounted to match local preview and exercise the full-link fallback path in topbar.tsx.
    if (pathname === '/s' || pathname.startsWith('/s/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }

    const found = resolveDistFile(distDir, pathname);
    const filePath = found ?? join(distDir, '404.html');
    const ext = extname(filePath);
    const body = readFileSync(filePath);
    res.writeHead(found ? 200 : 404, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/data/')
        ? 'public, max-age=3600, stale-while-revalidate=86400'
        : 'public, max-age=0, must-revalidate',
    });
    res.end(body);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.on('error', rejectListen);
    server.listen(port, '127.0.0.1', resolveListen);
  });
  const actualPort = server.address().port;
  origin = `http://127.0.0.1:${actualPort}`;

  await cdpSend(
    'Browser.grantPermissions',
    {
      origin,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    },
    true
  ).catch(() => {});

  writeState(runId, {
    runId,
    serverPid: process.pid,
    chromePid: chrome.pid,
    chromeProfileDir,
    port: actualPort,
    url: origin,
    dist: distDir,
    buildHash,
    pricesMode,
    viewport: `${viewport.width}x${viewport.height}`,
    startedAt,
  });
  process.stdout.write(`READY ${origin}\n`);
}

function requireRunningState(runId) {
  const state = readState(runId);
  if (!state) die(`No running verification instance for run-id "${runId}". Run "start" first.`);
  return state;
}

async function httpJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, text, json };
}

async function cdp(state, method, params = {}, browser = false) {
  const res = await httpJson(`${state.url}/__verify/cdp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, params, browser }),
  });
  if (!res.ok || !res.json?.ok) {
    throw new Error(res.json?.error ?? `CDP proxy HTTP ${res.status}: ${res.text}`);
  }
  return res.json.result;
}

async function evalJs(state, expression) {
  const res = await cdp(state, 'Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'JS evaluation error');
  }
  return res.result?.value;
}

async function waitForGlide(state, maxMs = 650) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    const gliding = await evalJs(state, `Boolean(document.querySelector('#world.glide'))`);
    if (!gliding) return;
    await sleep(40);
  }
}

async function waitForReady(state, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const st = await evalJs(
      state,
      `({
        boot: Boolean(document.getElementById('boot')),
        heroH1: document.querySelector('#hero h1')?.textContent?.trim() ?? '',
        faqH1: document.querySelector('#faq h1')?.textContent?.trim() ?? '',
        statusState: document.querySelector('.status')?.getAttribute('data-state') ?? null,
        alert: document.querySelector('[role="alert"]')?.textContent?.trim() ?? null
      })`
    ).catch(() => null);
    if (st?.alert || st?.statusState === 'failed') {
      throw new Error(`Page failed to become usable: ${st.alert ?? st.statusState}`);
    }
    if (st && !st.boot && (st.heroH1 || st.faqH1)) return st;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for app to become ready (${timeoutMs} ms).`);
}

async function cmdStart(flags) {
  const runId = runIdOf(flags);
  const existing = readState(runId);
  if (existing && (isPidAlive(existing.serverPid) || isPidAlive(existing.chromePid))) {
    die(
      `Verification instance "${runId}" is already running (serverPid=${existing.serverPid}, chromePid=${existing.chromePid}, url=${existing.url}). Stop it first or choose another --run-id.`
    );
  }
  const distDir = resolve(String(flags.dist ?? 'dist'));
  if (flags.build || !existsSync(join(distDir, 'index.html'))) {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const built = spawnSync(npmCmd, ['run', 'build'], { stdio: 'inherit' });
    if (built.status !== 0) die('npm run build failed.');
  }
  const port = Number(flags.port ?? 0);
  const pricesMode = String(flags.prices ?? 'fixture');
  const locale = String(flags.locale ?? 'zh');
  if (!['zh', 'en', 'fresh'].includes(locale)) die(`Invalid --locale: ${locale} (expected zh, en, or fresh).`);
  const viewport = String(flags.viewport ?? '1440x900');
  parseViewport(viewport);

  const rtDir = runtimeDirOf(runId);
  mkdirSync(rtDir, { recursive: true });
  rmSync(statePathOf(runId), { force: true });
  const logPath = join(rtDir, 'server.log');
  const logFd = openSync(logPath, 'w');
  const child = spawn(
    process.execPath,
    [SCRIPT_PATH, '_serve', '--run-id', runId, '--port', String(port), '--dist', distDir, '--prices', pricesMode, '--viewport', viewport],
    {
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: process.env,
    }
  );
  child.unref();

  const deadline = Date.now() + 25_000;
  let state = null;
  while (Date.now() < deadline) {
    state = readState(runId);
    if (state?.url) {
      const h = await httpJson(`${state.url}/__verify/health`).catch(() => null);
      if (h?.ok && h.json?.ok) break;
    }
    if (!isPidAlive(child.pid)) {
      const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
      die(`Verification server exited unexpectedly:\n${log}`);
    }
    await sleep(100);
  }
  if (!state?.url) {
    await killPidTree(child.pid);
    const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
    die(`Timed out waiting for verification server:\n${log}`);
  }

  for (const p of ['/', '/en/', '/data/poe2-weapons.json', '/faq/', '/en/faq/']) {
    const res = await fetch(`${state.url}${p}`);
    if (res.status !== 200) {
      await cmdStop({ 'run-id': runId });
      die(`Readiness check failed: ${p} returned HTTP ${res.status}`);
    }
  }

  if (locale === 'fresh') {
    await cdp(state, 'Page.navigate', { url: `${state.url}/` });
  } else {
    await cdp(state, 'Page.navigate', { url: `${state.url}/` });
    await waitForReady(state);
    await evalJs(state, `localStorage.setItem('locale', ${JSON.stringify(locale)})`);
    const targetPath = locale === 'en' ? '/en/' : '/';
    await cdp(state, 'Page.navigate', { url: `${state.url}${targetPath}` });
  }
  const ready = await waitForReady(state);
  const info = await evalJs(
    state,
    `({ url: location.href, lang: document.documentElement.lang, h1: document.querySelector('#hero h1')?.textContent?.trim() ?? '' })`
  );
  console.log(
    JSON.stringify(
      {
        runId,
        url: state.url,
        port: state.port,
        serverPid: state.serverPid,
        chromePid: state.chromePid,
        pricesMode: state.pricesMode,
        locale,
        viewport: state.viewport,
        buildHash: state.buildHash,
        lang: info.lang,
        h1: info.h1 || ready.heroH1,
      },
      null,
      2
    )
  );
}

async function cmdDoctor(flags) {
  const runId = runIdOf(flags);
  const checks = [];
  const record = (name, ok, detail) => checks.push({ name, ok, detail });

  const state = readState(runId);
  if (!state) {
    console.log(JSON.stringify({ ok: false, checks: [{ name: 'state', ok: false, detail: `No state.json for run-id "${runId}"` }] }, null, 2));
    process.exit(1);
  }
  const serverAlive = isPidAlive(state.serverPid);
  const chromeAlive = isPidAlive(state.chromePid);
  record('pids', serverAlive && chromeAlive, `serverPid=${state.serverPid} (${serverAlive ? 'up' : 'down'}), chromePid=${state.chromePid} (${chromeAlive ? 'up' : 'down'})`);

  const health = await httpJson(`${state.url}/__verify/health`).catch((e) => ({ ok: false, status: 0, text: e.message, json: null }));
  const ownsInstance = Boolean(health.ok && health.json?.ok && health.json.runId === runId && health.json.pid === state.serverPid);
  record('health', ownsInstance, ownsInstance ? `${state.url} owned by pid=${health.json.pid}` : `health check failed: ${health.status} ${health.text}`);

  const currentHash = computeBuildHash(state.dist);
  const buildFresh = Boolean(currentHash && currentHash === state.buildHash);
  record('build', buildFresh, buildFresh ? `buildHash=${currentHash}` : `stale build: running=${state.buildHash}, disk=${currentHash}`);

  for (const p of ['/', '/en/', '/faq/', '/en/faq/']) {
    const res = await fetch(`${state.url}${p}`).catch((e) => ({ status: 0, ok: false, err: e.message }));
    record(`http:${p}`, res.status === 200, `HTTP ${res.status}`);
  }

  const dataRes = await httpJson(`${state.url}/data/poe2-weapons.json`).catch((e) => ({ status: 0, json: null, text: e.message }));
  const dataOk = dataRes.status === 200 && Array.isArray(dataRes.json?.bases) && dataRes.json.bases.length > 0;
  record(
    'http:/data/poe2-weapons.json',
    dataOk,
    dataOk ? `HTTP 200, gameVersion=${dataRes.json.gameVersion ?? 'unknown'}, bases=${dataRes.json.bases.length}` : `HTTP ${dataRes.status}`
  );

  const nfRes = await fetch(`${state.url}/__not_found__`).catch(() => ({ status: 0, text: async () => '' }));
  const nfText = await nfRes.text();
  record('http:404', nfRes.status === 404 && nfText.includes('data-state="missing"'), `HTTP ${nfRes.status}`);

  const pricesRes = await httpJson(`${state.url}/api/prices`).catch((e) => ({ status: 0, json: null, text: e.message }));
  const activePricesMode = health.json?.pricesMode ?? state.pricesMode;
  const pricesOk =
    activePricesMode === 'error'
      ? pricesRes.status === 502
      : pricesRes.status === 200 && isPriceSnapshot(pricesRes.json);
  record(
    `http:/api/prices (${activePricesMode})`,
    pricesOk,
    activePricesMode === 'error'
      ? `HTTP ${pricesRes.status} (expected 502)`
      : `HTTP ${pricesRes.status}, league=${pricesRes.json?.league ?? 'invalid'}, keys=${pricesRes.json?.pricesDiv ? Object.keys(pricesRes.json.pricesDiv).length : 0}`
  );

  if (ownsInstance) {
    const page = await evalJs(
      state,
      `({
        url: location.href,
        lang: document.documentElement.lang,
        h1: document.querySelector('#hero h1, #faq h1')?.textContent?.trim() ?? '',
        alert: document.querySelector('[role="alert"]')?.textContent?.trim() ?? null,
        statusState: document.querySelector('.status')?.getAttribute('data-state') ?? null
      })`
    ).catch((e) => ({ error: e.message }));
    record('page', !page.error && !page.alert && page.statusState !== 'failed' && Boolean(page.h1), page.error ?? `url=${page.url}, lang=${page.lang}, h1="${page.h1}", alert=${page.alert}`);

    const ev = await httpJson(`${state.url}/__verify/events`).catch(() => null);
    const sameErrs =
      (ev?.json?.consoleErrors?.length ?? 0) +
      (ev?.json?.pageExceptions?.length ?? 0) +
      (ev?.json?.httpErrors?.sameOrigin?.length ?? 0);
    record('errors', sameErrs === 0, `sameOrigin=${sameErrs}, external=${ev?.json?.httpErrors?.external?.length ?? 0}`);
  }

  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ ok, runId, url: state.url, checks }, null, 2));
  process.exit(ok ? 0 : 1);
}

async function cmdGoto(args, flags) {
  const state = requireRunningState(runIdOf(flags));
  const raw = args[0];
  if (!raw) die('Usage: goto <path-or-url> [--wait-ready]');
  const target = /^https?:\/\//.test(raw) ? raw : `${state.url}${raw.startsWith('/') ? '' : '/'}${raw}`;
  await cdp(state, 'Page.navigate', { url: target });
  if (flags['wait-ready'] !== false) {
    await waitForReady(state);
  }
  const info = await evalJs(state, `({ url: location.href, lang: document.documentElement.lang, h1: document.querySelector('#hero h1, #faq h1')?.textContent?.trim() ?? '' })`);
  console.log(JSON.stringify(info, null, 2));
}

async function cmdNav(action, flags) {
  const state = requireRunningState(runIdOf(flags));
  if (action === 'reload') {
    await cdp(state, 'Page.reload', {});
    await waitForReady(state);
  } else if (action === 'back') {
    await evalJs(state, 'history.back()');
    await sleep(150);
  } else if (action === 'forward') {
    await evalJs(state, 'history.forward()');
    await sleep(150);
  }
  const info = await evalJs(state, `({ url: location.href, hash: location.hash, h1: document.querySelector('#hero h1, #faq h1')?.textContent?.trim() ?? '' })`);
  console.log(JSON.stringify(info, null, 2));
}

async function cmdViewport(args, flags) {
  const state = requireRunningState(runIdOf(flags));
  const spec = args[0];
  if (!spec) die('Usage: viewport <WxH>');
  const { width, height } = parseViewport(spec);
  await cdp(state, 'Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width <= 760,
  });
  await sleep(120);
  const actual = await evalJs(state, `({ innerWidth: window.innerWidth, innerHeight: window.innerHeight })`);
  console.log(JSON.stringify(actual, null, 2));
}

async function cmdClick(flags) {
  const state = requireRunningState(runIdOf(flags));
  await waitForGlide(state);
  const spec = {
    role: flags.role ? String(flags.role) : null,
    name: flags.name !== undefined ? String(flags.name) : null,
    exact: Boolean(flags.exact),
    within: flags.within ? String(flags.within) : null,
    selector: flags.selector ? String(flags.selector) : null,
    index: flags.index !== undefined ? Number(flags.index) : 0,
  };
  if (!spec.selector && !spec.role && spec.name === null) {
    die('Usage: click (--selector <css> | [--role <role>] [--name <text>]) [--exact] [--within <css>] [--index <n>]');
  }
  const found = await evalJs(
    state,
    `(() => {
      const spec = ${JSON.stringify(spec)};
      const roots = spec.within ? [...document.querySelectorAll(spec.within)] : [document];
      if (roots.length === 0) return { error: 'Scope not found: ' + spec.within, candidates: [] };
      const roleOf = (el) => {
        const r = el.getAttribute('role');
        if (r) return r;
        const tag = el.tagName.toLowerCase();
        if (tag === 'button') return 'button';
        if (tag === 'a' && el.hasAttribute('href')) return 'link';
        if (tag === 'select') return 'combobox';
        if (tag === 'textarea') return 'textbox';
        if (tag === 'input') {
          const t = (el.getAttribute('type') || 'text').toLowerCase();
          if (t === 'search') return 'searchbox';
          if (t === 'checkbox') return 'checkbox';
          if (t === 'range') return 'slider';
          if (t === 'radio') return 'radio';
          return 'textbox';
        }
        if (/^h[1-6]$/.test(tag)) return 'heading';
        if (tag === 'nav') return 'navigation';
        return '';
      };
      const nameOf = (el) => {
        const aria = el.getAttribute('aria-label');
        if (aria) return aria.trim();
        const lb = el.getAttribute('aria-labelledby');
        if (lb) {
          const txt = lb.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
          if (txt) return txt;
        }
        if (el.id) {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl?.textContent?.trim()) return lbl.textContent.trim();
        }
        const wrapLabel = el.closest('label');
        if (wrapLabel && (el.tagName === 'INPUT' || el.tagName === 'SELECT')) {
          const t = wrapLabel.textContent?.trim();
          if (t) return t;
        }
        const inner = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (inner) return inner;
        return (el.getAttribute('title') || el.getAttribute('placeholder') || '').trim();
      };
      const isVisible = (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const isDisabled = (el) => Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true');
      const seen = new Set();
      let pool = [];
      for (const root of roots) {
        const els = spec.selector
          ? [...root.querySelectorAll(spec.selector)]
          : [...root.querySelectorAll('button, a[href], input, select, textarea, [role]')];
        for (const el of els) {
          if (seen.has(el)) continue;
          seen.add(el);
          pool.push(el);
        }
      }
      if (spec.role) pool = pool.filter((el) => roleOf(el) === spec.role);
      pool = pool.filter((el) => isVisible(el) && !isDisabled(el));
      let matches = pool;
      if (spec.name !== null) {
        const exactMatches = pool.filter((el) => nameOf(el) === spec.name);
        if (exactMatches.length > 0 || spec.exact) {
          matches = exactMatches;
        } else {
          matches = pool.filter((el) => nameOf(el).includes(spec.name));
        }
      }
      if (matches.length === 0) {
        return {
          error: 'No matching visible enabled element',
          candidates: pool.slice(0, 20).map((el) => ({ tag: el.tagName, role: roleOf(el), name: nameOf(el).slice(0, 80) })),
        };
      }
      const el = matches[spec.index];
      if (!el) return { error: 'Index out of range: ' + spec.index + ' (count=' + matches.length + ')', candidates: [] };
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const inView = cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight;
      const hit = inView ? document.elementFromPoint(cx, cy) : null;
      const hitOk = Boolean(hit && (hit === el || el.contains(hit)));
      const info = { tag: el.tagName, role: roleOf(el), name: nameOf(el).slice(0, 120), x: cx, y: cy, matchCount: matches.length };
      if (hitOk) return { ...info, method: 'mouse' };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const rect2 = el.getBoundingClientRect();
      const cx2 = rect2.left + rect2.width / 2;
      const cy2 = rect2.top + rect2.height / 2;
      const inView2 = cx2 >= 0 && cy2 >= 0 && cx2 <= window.innerWidth && cy2 <= window.innerHeight;
      const hit2 = inView2 ? document.elementFromPoint(cx2, cy2) : null;
      if (hit2 && (hit2 === el || el.contains(hit2))) {
        return { ...info, x: cx2, y: cy2, method: 'mouse' };
      }
      el.focus({ preventScroll: true });
      el.click();
      return { ...info, method: 'dom-click' };
    })()`
  );
  if (found.error) {
    die(`${found.error}\nCandidates: ${JSON.stringify(found.candidates, null, 2)}`);
  }
  if (found.method === 'mouse') {
    await cdp(state, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: found.x, y: found.y, button: 'none' });
    await cdp(state, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: found.x, y: found.y, button: 'left', clickCount: 1 });
    await cdp(state, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: found.x, y: found.y, button: 'left', clickCount: 1 });
  }
  await sleep(60);
  console.log(JSON.stringify({ clicked: true, tag: found.tag, role: found.role, name: found.name, method: found.method, matchCount: found.matchCount }));
}

async function cmdFill(flags) {
  const state = requireRunningState(runIdOf(flags));
  if (flags.value === undefined) die('Usage: fill (--selector <css> | [--role <role>] [--name <text>]) --value <text> [--within <css>] [--blur]');
  const spec = {
    role: flags.role ? String(flags.role) : null,
    name: flags.name !== undefined ? String(flags.name) : null,
    within: flags.within ? String(flags.within) : null,
    selector: flags.selector ? String(flags.selector) : null,
    value: String(flags.value),
    blur: Boolean(flags.blur),
  };
  const res = await evalJs(
    state,
    `(() => {
      const spec = ${JSON.stringify(spec)};
      const roots = spec.within ? [...document.querySelectorAll(spec.within)] : [document];
      const roleOf = (el) => {
        const r = el.getAttribute('role');
        if (r) return r;
        if (el.tagName === 'TEXTAREA') return 'textbox';
        if (el.tagName === 'INPUT') {
          const t = (el.type || 'text').toLowerCase();
          if (t === 'search') return 'searchbox';
          if (t === 'range') return 'slider';
          return 'textbox';
        }
        return '';
      };
      const nameOf = (el) => {
        const aria = el.getAttribute('aria-label');
        if (aria) return aria.trim();
        if (el.id) {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl?.textContent?.trim()) return lbl.textContent.trim();
        }
        const wrap = el.closest('label');
        if (wrap?.textContent?.trim()) return wrap.textContent.trim();
        return (el.getAttribute('placeholder') || el.getAttribute('title') || '').trim();
      };
      let pool = [];
      for (const root of roots) {
        pool.push(...root.querySelectorAll(spec.selector || 'input, textarea'));
      }
      if (spec.role) pool = pool.filter((el) => roleOf(el) === spec.role);
      if (spec.name !== null) {
        const exact = pool.filter((el) => nameOf(el) === spec.name);
        pool = exact.length ? exact : pool.filter((el) => nameOf(el).includes(spec.name));
      }
      const el = pool[0];
      if (!el) return { error: 'No matching input found' };
      el.focus({ preventScroll: true });
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter.call(el, spec.value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (spec.blur) el.blur();
      return { filled: true, tag: el.tagName, type: el.type || '', name: nameOf(el), value: el.value };
    })()`
  );
  if (res.error) die(res.error);
  console.log(JSON.stringify(res));
}

async function cmdSelect(flags) {
  const state = requireRunningState(runIdOf(flags));
  if (flags.value === undefined) die('Usage: select (--selector <css> | --name <text>) --value <value-or-label> [--within <css>]');
  const spec = {
    name: flags.name !== undefined ? String(flags.name) : null,
    within: flags.within ? String(flags.within) : null,
    selector: flags.selector ? String(flags.selector) : null,
    value: String(flags.value),
  };
  const res = await evalJs(
    state,
    `(() => {
      const spec = ${JSON.stringify(spec)};
      const roots = spec.within ? [...document.querySelectorAll(spec.within)] : [document];
      let pool = [];
      for (const root of roots) pool.push(...root.querySelectorAll(spec.selector || 'select'));
      if (spec.name !== null) {
        pool = pool.filter((el) => {
          const n = el.getAttribute('aria-label') || el.closest('label')?.textContent?.trim() || '';
          return n.includes(spec.name);
        });
      }
      const el = pool[0];
      if (!el) return { error: 'No matching <select> found' };
      const opt = [...el.options].find((o) => o.value === spec.value || o.textContent.trim() === spec.value || o.textContent.includes(spec.value));
      if (!opt) return { error: 'No matching option: ' + spec.value };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter.call(el, opt.value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { selected: true, value: el.value, label: opt.textContent.trim() };
    })()`
  );
  if (res.error) die(res.error);
  console.log(JSON.stringify(res));
}

async function cmdPress(flags) {
  const state = requireRunningState(runIdOf(flags));
  const key = String(flags.key ?? '');
  if (!key) die('Usage: press --key <Key>');
  const named = {
    Escape: { code: 'Escape', keyCode: 27 },
    Enter: { code: 'Enter', keyCode: 13, text: '\r' },
    Tab: { code: 'Tab', keyCode: 9 },
    Backspace: { code: 'Backspace', keyCode: 8 },
    Space: { code: 'Space', keyCode: 32, text: ' ', key: ' ' },
    ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
    ArrowUp: { code: 'ArrowUp', keyCode: 38 },
    ArrowRight: { code: 'ArrowRight', keyCode: 39 },
    ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  };
  const info = named[key] ?? { code: key.length === 1 ? `Key${key.toUpperCase()}` : key, keyCode: key.charCodeAt(0), text: key.length === 1 ? key : undefined };
  const k = info.key ?? key;
  await cdp(state, 'Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode, ...(info.text ? { text: info.text } : {}) });
  await cdp(state, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode });
  console.log(JSON.stringify({ pressed: k }));
}

async function cmdPaste(flags) {
  const state = requireRunningState(runIdOf(flags));
  let text;
  if (flags.file) text = readFileSync(resolve(String(flags.file)), 'utf8');
  else if (flags.text !== undefined) text = String(flags.text);
  else die('Usage: paste (--text <string> | --file <path>)');
  const ok = await evalJs(
    state,
    `(() => {
      const dt = new DataTransfer();
      dt.setData('text/plain', ${JSON.stringify(text)});
      const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      document.body.dispatchEvent(ev);
      return { dispatched: true, prevented: ev.defaultPrevented };
    })()`
  );
  await sleep(100);
  console.log(JSON.stringify(ok));
}

async function cmdWait(flags) {
  const state = requireRunningState(runIdOf(flags));
  const timeout = Number(flags.timeout ?? 35_000);
  const end = Date.now() + timeout;
  const check = () =>
    evalJs(
      state,
      `(() => {
        const flags = ${JSON.stringify({
          solved: Boolean(flags.solved),
          refined: Boolean(flags.refined),
          selector: flags.selector ? String(flags.selector) : null,
          text: flags.text !== undefined ? String(flags.text) : null,
          notText: flags['not-text'] !== undefined ? String(flags['not-text']) : null,
          hash: flags.hash !== undefined ? String(flags.hash) : null,
          pathname: flags.pathname !== undefined ? String(flags.pathname) : null,
        })};
        const statusEl = document.querySelector('#hero .want p[role="status"]:not(.ok):not(.refined)');
        const statusText = statusEl?.textContent?.trim() ?? '';
        const refinedText = document.querySelector('#hero .want p.refined[role="status"]')?.textContent?.trim() ?? '';
        const routeStale = Boolean(document.querySelector('.kids.route.stale'));
        const statusBad = Boolean(statusEl?.classList.contains('bad'));
        if (flags.solved) {
          const busy = statusText === '正在算做法' || statusText === 'Finding the best route' || !statusText;
          if (busy) return { done: false, statusText };
          if (routeStale && !statusBad) return { done: false, statusText: 'stale' };
        }
        if (flags.refined) {
          const refining = refinedText.includes('正在用模擬校正') || refinedText.includes('Sharpening the');
          if (refining) return { done: false, refinedText };
        }
        if (flags.selector && !document.querySelector(flags.selector)) return { done: false, missing: flags.selector };
        const scope = flags.selector ? document.querySelector(flags.selector)?.textContent ?? '' : document.body.innerText;
        if (flags.text !== null && !scope.includes(flags.text)) return { done: false, waitingFor: flags.text };
        if (flags.notText !== null && scope.includes(flags.notText)) return { done: false, stillHas: flags.notText };
        if (flags.hash !== null && !location.hash.includes(flags.hash)) return { done: false, hash: location.hash };
        if (flags.pathname !== null && location.pathname !== flags.pathname) return { done: false, pathname: location.pathname };
        return { done: true, pathname: location.pathname, hash: location.hash, statusText, refinedText };
      })()`
    );
  let last = null;
  while (Date.now() < end) {
    last = await check();
    if (last.done) {
      console.log(JSON.stringify(last, null, 2));
      return;
    }
    await sleep(100);
  }
  die(`Wait timed out after ${timeout} ms. Last state: ${JSON.stringify(last)}`);
}

async function cmdSnapshot(flags) {
  const state = requireRunningState(runIdOf(flags));
  await waitForGlide(state);
  const snap = await evalJs(
    state,
    `(() => {
      const txt = (el) => el?.textContent?.replace(/\\s+/g, ' ').trim() ?? '';
      const q = (sel) => document.querySelector(sel);
      const qa = (sel) => [...document.querySelectorAll(sel)];
      const faqRoot = q('#faq');
      const base = {
        url: location.href,
        pathname: location.pathname,
        hash: location.hash,
        lang: document.documentElement.lang,
        title: document.title,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        top: {
          item: txt(q('#top button.item')) || null,
          copyDisabled: Boolean(q('#top button.copy')?.disabled),
          langButton: txt(q('#top button.lang')) || null,
          actions: qa('#top .acts button, #top .acts a, #top-menu button, #top-menu a').map((el) => ({ tag: el.tagName, text: txt(el), href: el.getAttribute('href'), disabled: Boolean(el.disabled) })),
          toast: txt(q('#top p[role="status"]')) || null,
        },
        alerts: qa('[role="alert"]').map(txt),
      };
      if (faqRoot) {
        return {
          ...base,
          page: 'faq',
          faq: {
            h1: txt(q('#faq h1')),
            tocLinks: qa('#faq nav a').length,
            tables: qa('#faq table').map((t) => ({ headers: [...t.querySelectorAll('thead th')].map(txt), rows: t.querySelectorAll('tbody tr').length })),
            dataFooter: txt(q('#data')),
            backHref: q('#top a.btn')?.getAttribute('href') ?? null,
          },
        };
      }
      const wirePath = q('#wire path')?.getAttribute('d') ?? '';
      const routeViewPressed = q('.route-view button[aria-pressed="true"]');
      const activeSit = q('.situation.active');
      return {
        ...base,
        page: 'planner',
        choices: qa('.choices > .row > .n-wrap > button.n.tile').map((b) => ({
          text: txt(b),
          expanded: b.getAttribute('aria-expanded') === 'true',
          disabled: b.disabled,
        })),
        openPanel: q('.choices .panel')?.className ?? null,
        hero: {
          classes: q('#hero')?.className ?? '',
          h1: txt(q('#hero h1')),
          state: txt(q('#hero header span')) || null,
          runes: qa('#hero .rune-chip').map((b) => ({ text: txt(b), pressed: b.getAttribute('aria-pressed') === 'true' })),
          heldMods: qa('#hero .held').map(txt),
          unread: qa('#hero .unread').map(txt),
          wanted: qa('#hero .want ul li').map(txt),
          solverStatus: txt(q('#hero .want p[role="status"]:not(.ok):not(.refined)')) || null,
          solverError: Boolean(q('#hero .want p[role="status"]:not(.ok):not(.refined)')?.classList.contains('bad')),
          refinedStatus: txt(q('#hero .want p.refined[role="status"]')) || null,
          pasteStatus: txt(q('#hero .want p[role="status"].ok')) || null,
          modeHint: txt(q('#hero .want .mode-hint')) || null,
          badNotes: qa('#hero .want p.bad:not([role="status"])').map(txt),
        },
        shop: q('.shop') ? {
          stale: q('.shop').classList.contains('stale'),
          title: txt(q('.shop h2')),
          rows: qa('.shop > div > p').map(txt),
          total: txt(q('.shop .shop-total')) || null,
          disclaimer: txt(q('.shop > small')) || null,
        } : null,
        starts: q('.starts') ? {
          title: txt(q('.starts h2')),
          sections: qa('.starts section').map((s) => ({ rarity: txt(s.querySelector('h3')), items: [...s.querySelectorAll('li button')].map(txt) })),
        } : null,
        route: {
          stale: Boolean(q('.kids.route.stale')),
          view: routeViewPressed ? txt(routeViewPressed) : null,
          stepCount: qa('.kids.route [id^="step-"]').length,
          steps: qa('.kids.route [id^="step-"]').map((el) => ({ id: el.id, text: txt(el).slice(0, 120) })),
          pathStepCount: qa('.path > .situation').length,
          worldDimmed: Boolean(q('#world.dim')),
          activeSituationId: activeSit?.id ?? null,
          wirePathLength: wirePath.length,
        },
        bar: {
          status: txt(q('#bar > span[role="status"]')) || null,
          buttons: qa('#bar button').map((b) => ({ text: txt(b), ariaLabel: b.getAttribute('aria-label'), className: b.className })),
        },
        dataVersion: q('a.data-ver') ? { text: txt(q('a.data-ver')), href: q('a.data-ver').getAttribute('href') } : null,
      };
    })()`
  );
  const out = `${JSON.stringify(snap, null, 2)}\n`;
  if (flags.out) {
    const outPath = resolve(String(flags.out));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, out);
  }
  process.stdout.write(out);
}

async function cmdScreenshot(flags) {
  const state = requireRunningState(runIdOf(flags));
  if (!flags.out) die('Usage: screenshot --out <path> [--full]');
  await waitForGlide(state);
  await evalJs(state, `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const params = { format: 'png' };
  if (flags.full) params.captureBeyondViewport = true;
  const res = await cdp(state, 'Page.captureScreenshot', params);
  const outPath = resolve(String(flags.out));
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(res.data, 'base64'));
  console.log(JSON.stringify({ saved: outPath, bytes: Buffer.byteLength(res.data, 'base64') }));
}

async function cmdConsole(flags) {
  const state = requireRunningState(runIdOf(flags));
  const ev = await httpJson(`${state.url}/__verify/events`);
  if (!ev.ok) die(`Failed to read events: HTTP ${ev.status}`);
  if (flags.clear) {
    await httpJson(`${state.url}/__verify/events/clear`, { method: 'POST' });
  }
  console.log(JSON.stringify(ev.json, null, 2));
}

async function cmdPrices(flags) {
  const state = requireRunningState(runIdOf(flags));
  const mode = String(flags.mode ?? '');
  if (!['fixture', 'live', 'error'].includes(mode)) die('Usage: prices --mode <fixture|live|error>');
  const res = await httpJson(`${state.url}/__verify/prices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) die(`Failed to switch prices mode: ${res.text}`);
  console.log(JSON.stringify(res.json));
}

async function cmdStorage(flags) {
  const state = requireRunningState(runIdOf(flags));
  const store = flags.session ? 'sessionStorage' : 'localStorage';
  if (flags.clear) {
    await evalJs(state, `${store}.clear()`);
    console.log(JSON.stringify({ store, cleared: true }));
    return;
  }
  if (flags.set) {
    const raw = String(flags.set);
    const eq = raw.indexOf('=');
    if (eq === -1) die('Usage: storage --set key=value [--session]');
    const k = raw.slice(0, eq);
    const v = raw.slice(eq + 1);
    await evalJs(state, `${store}.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    console.log(JSON.stringify({ store, set: k, value: v }));
    return;
  }
  if (flags.get) {
    const k = String(flags.get);
    const value = await evalJs(state, `${store}.getItem(${JSON.stringify(k)})`);
    console.log(JSON.stringify({ store, key: k, value }));
    return;
  }
  const all = await evalJs(state, `Object.fromEntries(Object.entries(${store}))`);
  console.log(JSON.stringify({ store, entries: all }, null, 2));
}

async function cmdClipboard(flags) {
  const state = requireRunningState(runIdOf(flags));
  const text = await evalJs(state, `navigator.clipboard.readText()`);
  console.log(JSON.stringify({ text }));
}

async function cmdEval(flags) {
  const state = requireRunningState(runIdOf(flags));
  if (!flags.expr) die('Usage: eval --expr <js>');
  const value = await evalJs(state, String(flags.expr));
  console.log(JSON.stringify({ value }, null, 2));
}

async function cmdStop(flags) {
  const runId = runIdOf(flags);
  const state = readState(runId);
  if (state?.url && isPidAlive(state.serverPid)) {
    await httpJson(`${state.url}/__verify/shutdown`, { method: 'POST' }).catch(() => {});
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && (isPidAlive(state.serverPid) || isPidAlive(state.chromePid))) {
      await sleep(100);
    }
  }
  if (state?.chromePid) await killPidTree(state.chromePid);
  if (state?.serverPid) await killPidTree(state.serverPid);
  if (state?.chromeProfileDir && existsSync(state.chromeProfileDir)) {
    try {
      rmSync(state.chromeProfileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
  }
  const rtDir = runtimeDirOf(runId);
  if (existsSync(rtDir)) {
    rmSync(rtDir, { recursive: true, force: true });
  }
  const alive = {
    serverAlive: state?.serverPid ? isPidAlive(state.serverPid) : false,
    chromeAlive: state?.chromePid ? isPidAlive(state.chromePid) : false,
  };
  console.log(JSON.stringify({ stopped: true, runId, ...alive, evidenceDir: artifactDirOf(runId) }));
}

function printHelp() {
  process.stdout.write(`verify-app.mjs — CDP verification harness for PoE2 Crafting Route Planner

Usage:
  node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs <command> [options]

Commands:
  start      [--run-id id] [--port 0|N] [--dist dist] [--prices fixture|live|error] [--locale zh|en|fresh] [--viewport 1440x900] [--build]
  doctor     [--run-id id]   Read-only health, ownership, build-hash, HTTP & console check
  goto       <path-or-url> [--wait-ready] [--run-id id]
  reload     [--run-id id]
  back       [--run-id id]
  forward    [--run-id id]
  viewport   <WxH> [--run-id id]
  click      (--selector css | [--role role] [--name text]) [--exact] [--within css] [--index n] [--run-id id]
  fill       (--selector css | [--role role] [--name text]) --value text [--within css] [--blur] [--run-id id]
  select     (--selector css | --name text) --value value-or-label [--within css] [--run-id id]
  press      --key Key [--run-id id]
  paste      (--text string | --file path) [--run-id id]
  wait       [--solved] [--refined] [--selector css] [--text substr] [--not-text substr] [--hash substr] [--pathname path] [--timeout ms] [--run-id id]
  snapshot   [--out file] [--run-id id]
  screenshot --out path [--full] [--run-id id]
  console    [--clear] [--run-id id]
  prices     --mode fixture|live|error [--run-id id]
  storage    [--clear | --set k=v | --get k] [--session] [--run-id id]
  clipboard  [--run-id id]
  eval       --expr js [--run-id id]
  stop       [--run-id id]
`);
}

async function main() {
  const { command, args, flags } = parseCli(process.argv.slice(2));
  if (flags.help || command === 'help' || !command) return printHelp();
  switch (command) {
    case '_serve': return runServe(flags);
    case 'start': return cmdStart(flags);
    case 'doctor': return cmdDoctor(flags);
    case 'goto': return cmdGoto(args, flags);
    case 'reload': return cmdNav('reload', flags);
    case 'back': return cmdNav('back', flags);
    case 'forward': return cmdNav('forward', flags);
    case 'viewport': return cmdViewport(args, flags);
    case 'click': return cmdClick(flags);
    case 'fill': return cmdFill(flags);
    case 'select': return cmdSelect(flags);
    case 'press': return cmdPress(flags);
    case 'paste': return cmdPaste(flags);
    case 'wait': return cmdWait(flags);
    case 'snapshot': return cmdSnapshot(flags);
    case 'screenshot': return cmdScreenshot(flags);
    case 'console': return cmdConsole(flags);
    case 'prices': return cmdPrices(flags);
    case 'storage': return cmdStorage(flags);
    case 'clipboard': return cmdClipboard(flags);
    case 'eval': return cmdEval(flags);
    case 'stop': return cmdStop(flags);
    default: die(`Unknown command: ${command}\nRun with --help for usage.`);
  }
}

try {
  if (process.platform !== 'win32') chmodSync(SCRIPT_PATH, 0o755);
} catch {}

main().catch((err) => {
  die(err?.stack ?? err?.message ?? String(err));
});
