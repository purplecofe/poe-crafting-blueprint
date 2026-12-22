/** compare.mjs <every> <rounds> [ids] : time the app's worker with the old and the new solver in turn, in one Chrome each. */
import fs from 'node:fs';
import { open } from './chrome.mjs';
const [every, rounds, ids] = process.argv.slice(2);
const goals = JSON.parse(fs.readFileSync('bench/state-cap/results/goals.json', 'utf8'));
const pick = ids ? ids.split(',').map(Number) : goals.map((_, i) => i).filter((i) => i % Number(every) === 0);
const C = 'node_modules/.cache/state-cap/';
const sides = { old: await open(1, { root: `${C}page-old` }), new: await open(1, { root: `${C}page` }) };
const file = `bench/state-cap/results/compare-${ids ? 'slowest' : 'all'}.jsonl`; fs.writeFileSync(file, '');
for (const b of Object.values(sides)) await b.evaluate(`solve(${JSON.stringify(goals[pick[0]])})`);
for (let r = 0; r < Number(rounds); r++) for (const i of pick) for (const side of (r + pick.indexOf(i)) % 2 ? ['new', 'old'] : ['old', 'new']) {
  const x = await sides[side].evaluate(`solve(${JSON.stringify(goals[i])})`);
  fs.appendFileSync(file, JSON.stringify({ i, side, round: r, ms: x.total, steps: x.expectedSteps, error: x.error }) + '\n');
}
for (const b of Object.values(sides)) await b.close();
const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const q = (v, p) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))];
const at = (side, i) => q(rows.filter((r) => r.side === side && r.i === i).map((r) => r.ms), 0.5);
console.log('errors', rows.filter((r) => r.error).length);
for (const side of ['old', 'new']) { const v = pick.map((i) => at(side, i)); console.log(side, `goals ${v.length} median ${q(v, 0.5) | 0} p90 ${q(v, 0.9) | 0} p99 ${q(v, 0.99) | 0} max ${Math.max(...v) | 0} sum ${v.reduce((a, b) => a + b) | 0} ms`); }
const ratio = pick.map((i) => at('new', i) / at('old', i)); console.log(`new/old per goal: median ${q(ratio, 0.5).toFixed(2)}, worst ${Math.max(...ratio).toFixed(2)}; slower by over 100 ms: ${pick.filter((i) => at('new', i) > at('old', i) + 100).length}`);
if (ids) for (const i of pick) console.log(`#${i} old ${at('old', i) | 0} new ${at('new', i) | 0} (${rows.filter((r) => r.i === i && r.side === 'new').map((r) => r.ms | 0).join(' ')})`);
