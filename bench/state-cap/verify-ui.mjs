/** Build the real app (and once with a lower cap), open the largest legal goal, read what the player sees. */
import fs from 'node:fs';
import { build } from 'vite';
import { open } from './chrome.mjs';
const { largest } = JSON.parse(fs.readFileSync('bench/state-cap/results/links.json', 'utf8'));
const out = [];
const built = new Set();
for (const [cap, slow] of [[80000, 1], [80000, 4], [50000, 1]]) {
  const root = `node_modules/.cache/state-cap/app-${cap}`;
  const setCap = { name: 'set-cap', enforce: 'pre', transform: (code, id) => (id.endsWith('/solver/mdpGraph.ts') ? code.replace(/maxStates = \d+/, `maxStates = ${cap}`) : null) };
  const plugins = cap === 80000 ? [] : [setCap];
  if (!built.has(root)) {
    await build({ configFile: 'vite.config.ts', logLevel: 'warn', plugins, worker: { format: 'es', plugins: () => plugins }, build: { outDir: root, emptyOutDir: true } });
    built.add(root);
  }
  const b = await open(slow, { root, hash: largest, ready: `!!document.querySelector('#hero h1')` });
  const text = `(document.querySelector('#hero [role=status]') ?? document.querySelector('[role=status]'))?.textContent ?? ''`;
  const t0 = performance.now(); let t = '';
  do { await new Promise((r) => setTimeout(r, 200)); t = await b.evaluate(text); } while ((!t || /正在|Working|Solving|…/.test(t)) && performance.now() - t0 < 60000);
  const shown = await b.evaluate(`document.body.innerText.split('\\n').filter((l) => /80,?000|50,?000/.test(l)).join(' | ')`);
  out.push({ cap, slow, afterMs: Math.round(performance.now() - t0), status: t, capMessage: shown });
  await b.close();
}
fs.writeFileSync('bench/state-cap/results/ui.json', JSON.stringify(out, null, 1)); console.log(out);
