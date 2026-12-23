/**
 * How large a copied route may be: time to open, and frames while dragging, for the longest route real data makes.
 * `one card` stands for the alternative of one card per situation: the same text and wires to the step, in a single part.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { launch, openPage } from '../../scripts/loading-frames.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vite = await createServer({ server: { port: 0 }, logLevel: 'error' });
await vite.listen();
const load = (f) => vite.ssrLoadModule(f);
const [{ solveGoal }, { extractRouteMap }, { boardFromRoute }, { WORDS }] = await Promise.all(['/tests/fixtures.ts', '/src/solver/routeMap.ts', '/prototypes/creator-mode/fromRoute.ts', '/src/i18n/index.ts'].map(load));
const { goal } = JSON.parse(readFileSync('bench/state-cap/results/cases.json', 'utf8')).main.find((c) => c.id === 'maxStates-fewest-t');
const { graph, sol } = solveGoal(goal);
const route = extractRouteMap(graph, sol);
const copy = (limit) => boardFromRoute(route, WORDS.zh, (i) => goal.targets[i].label, 'bench', limit).board;
const text = (p) => (p.type === 'outcome' ? `${(p.chance * 100).toFixed(1)}% ${p.text} ${p.next}` : p.materials.join(' '));
function oneCard(b) {
  const part = new Map(b.nodes.map((n) => [n.id, n.part]));
  const to = new Map();
  for (const e of b.edges) if (!e.jump) to.set(e.from, [...(to.get(e.from) ?? []), e.to]);
  const nodes = b.nodes.filter((n) => !['currency', 'outcome'].includes(n.part.type)).map((n) => {
    if (n.part.type !== 'item') return n;
    const [use] = to.get(n.id);
    return { ...n, part: { ...n.part, suffixes: [...n.part.suffixes, ...[use, ...to.get(use)].map((id) => ({ kind: 'hit', text: text(part.get(id)) }))].slice(0, 20) } };
  });
  return { ...b, nodes, edges: b.edges.filter((e) => part.get(e.from).type === 'step') };
}
const cases = [['parts', 30], ['parts', 300], ['parts', 1000], ['one card', 300]];

const browser = await launch();
const dir = mkdtempSync(join(tmpdir(), 'board-'));
const rows = [];
const dialogs = [];
browser.listeners.add(({ method, params, sessionId }) => method === 'Page.javascriptDialogOpening' && (dialogs.push(params.message), browser.send('Page.handleJavaScriptDialog', { accept: true }, sessionId)));
try {
  for (const [kind, limit] of cases) {
    const board = kind === 'parts' ? copy(limit) : oneCard(copy(limit));
    const json = JSON.stringify(board);
    writeFileSync(join(dir, 'b.json'), json);
    const page = await openPage(browser);
    const { cdp, evaluate } = page;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    const until = async (test) => { for (const end = Date.now() + 45_000; !(await evaluate(test).catch(() => false)); await sleep(20)) if (Date.now() > end) throw new Error(`Timed out: ${kind} ${limit} ${await evaluate('location.href + document.body.innerText.slice(0, 300)')} ${dialogs}`); };
    await cdp('Page.navigate', { url: `${vite.resolvedUrls.local[0]}prototypes/creator-mode/` });
    await until(`!!document.querySelector('input[type=file]')`);
    const hash = await evaluate('location.hash');
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [join(dir, 'b.json')] });
    await until(`location.hash !== ${JSON.stringify(hash)} && !!document.querySelector('.b-item')`);
    await sleep(500);
    await cdp('Page.reload');
    await sleep(50);
    await until(`!!document.querySelector('.b-item')`);
    const readyMs = Math.round(await evaluate('performance.now()'));
    await sleep(1500);
    const [x, y] = await evaluate(`(() => { const r = document.querySelector('.b-item').getBoundingClientRect(); return [r.left + 20, r.top + 8]; })()`);
    const mouse = (type, dx, buttons) => cdp('Input.dispatchMouseEvent', { type, x: x + dx, y: y + dx / 2, button: 'left', buttons, clickCount: 1 });
    await mouse('mousePressed', 0, 1);
    await evaluate(`(() => { window.__f = []; const t = (n) => { window.__f.push(n); window.__on !== false && requestAnimationFrame(t); }; requestAnimationFrame(t); })()`);
    for (let i = 1; i <= 90; i++) (await mouse('mouseMoved', i * 2, 1), await sleep(12));
    const f = await evaluate('window.__on = false, window.__f');
    await mouse('mouseReleased', 180, 0);
    const gaps = f.slice(1).map((t, i) => t - f[i]).sort((a, b) => a - b);
    rows.push({ kind, situations: board.nodes.filter((n) => n.part.type === 'item').length, parts: board.nodes.length, wires: board.edges.length, MB: +(json.length / 1e6).toFixed(2), readyMs, fps: +((1000 * gaps.length) / (f.at(-1) - f[0])).toFixed(1), p95FrameMs: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1) });
    console.log(JSON.stringify(rows.at(-1)));
    await page.close();
  }
} finally {
  await browser.close();
  await vite.close();
  rmSync(dir, { recursive: true, force: true });
}
