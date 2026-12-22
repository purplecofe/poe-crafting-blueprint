/** Serve the built bench page and drive a private headless Chrome over CDP. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
const ROOT = 'node_modules/.cache/state-cap/page';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
export async function open(slow = 1, { root = ROOT, hash = '', ready = 'window.ready === true' } = {}) {
  const server = http.createServer((q, s) => {
    const f = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
    if (!fs.existsSync(f)) return s.writeHead(404).end();
    s.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'state-cap-'));
  const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'];
  fs.writeFileSync(`${profile}/args.txt`, args.join('\n'));
  const proc = slow > 1
    ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'bench/state-cap/capped-chrome.ps1', '-Exe', CHROME, '-Slow', String(slow), '-ArgFile', `${profile}/args.txt`], { stdio: ['ignore', 'ignore', 'inherit'] })
    : spawn(CHROME, args, { stdio: 'ignore' });
  const portFile = `${profile}/DevToolsActivePort`;
  while (!fs.existsSync(portFile) || !fs.readFileSync(portFile, 'utf8').includes('/devtools')) await new Promise((r) => setTimeout(r, 50));
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const url = `ws://127.0.0.1:${port}${wsPath}`;
  const ws = new WebSocket(url); await new Promise((r) => (ws.onopen = r));
  let id = 0; const waiting = new Map();
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { waiting.set(++id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.rej(new Error(`${w.method}: ${m.error.message}`)) : w.res(m.result); }
  };
  const version = (await send('Browser.getVersion')).product;
  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${server.address().port}/${hash}` });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  while (!(await evaluate(ready))) await new Promise((r) => setTimeout(r, 50));
  return {
    version, profile, send, sessionId, evaluate,
    spin: () => evaluate('stages({}, { spin: true }).then((r) => r.spin)'),
    async close() { const gone = new Promise((r) => proc.once('exit', r)); await send('Browser.close').catch(() => {}); await gone; server.close(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); },
  };
}
