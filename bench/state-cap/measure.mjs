/** measure.mjs <fit|main|slow> [rounds] : time goals in real Chrome, interleaved; raw rows go to results/time-<mode>.jsonl */
import fs from 'node:fs';
import os from 'node:os';
import { open } from './chrome.mjs';
const [mode, rounds = '3'] = process.argv.slice(2);
const all = JSON.parse(fs.readFileSync('bench/state-cap/results/cases.json', 'utf8'));
const cases = mode === 'fit' ? all.fit : mode === 'slow' ? all.main.filter((c) => c.id !== 'slowest-2nd') : [...all.main, ...all.synthetic];
const slow = mode === 'slow' ? 4 : 1;
const b = await open(slow);
const spins = [];
// The cap lets through a burst or a stall at first; wait until three readings agree.
do spins.push(await b.spin()); while (spins.length < 3 || Math.max(...spins.slice(-3)) > 1.15 * Math.min(...spins.slice(-3)));
const file = `bench/state-cap/results/time-${mode}.jsonl`;
const lines = []; fs.writeFileSync(file, '');
const log = (row) => { lines.push(JSON.stringify(row)); fs.appendFileSync(file, lines.at(-1) + '\n'); };
log({ env: { cpu: os.cpus()[0].model, logical: os.cpus().length, ramGB: Math.round(os.totalmem() / 2 ** 30), chrome: b.version, node: process.version, slow, spinMs: spins.map(Math.round), date: new Date().toISOString() } });
const via = mode === 'fit' ? ['stages'] : ['solve'];
await b.evaluate(`stages(${JSON.stringify(cases[0].goal)})`); // discard one: it also fills the script cache, as a returning player has
for (let i = 0; i < Number(rounds); i++) for (const c of i % 2 ? [...cases].reverse() : cases) for (const how of via) {
  if (i >= (slow > 1 ? c.slowRounds : c.rounds)) continue;
  const fn = c.groupsOf ? 'stages' : how;
  const r = await b.evaluate(`${fn}(${JSON.stringify(c.goal)}, ${JSON.stringify(c.groupsOf ? { groupsOf: c.groupsOf } : {})})`);
  log({ id: c.id, holdout: c.holdout, knownStates: c.states, knownTransitions: c.transitions, round: i, how: fn, ...r });
}
log({ spinAfter: Math.round(await b.spin()) });
await b.close();
console.log(mode, 'rows', lines.length - 2, 'errors', lines.filter((l) => l.includes('"error"')).length, lines[0], lines.at(-1));
