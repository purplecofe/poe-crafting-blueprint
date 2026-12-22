/** Pick the goals to time from everything the search expanded; writes results/cases.json. */
import fs from 'node:fs';
import { poolOf, profileOf, toGoal, type Case } from './lib';
import { syntheticContext } from './synthetic';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
const DIR = 'bench/state-cap/results';
type Row = { states?: number; transitions?: number; c: Case; solveMs?: number; buildMs: number };
const rows = fs.readdirSync(DIR).filter((f) => /^(sample|guided|ceiling|climb|hunt)-\d+\.jsonl$/.test(f)).sort().flatMap((f) => fs.readFileSync(`${DIR}/${f}`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row)).filter((r) => r.states)
  // With its only method off a goal has no route; the app says so at once, so there is no wait to measure.
  .filter((r) => r.c.picks.every((p) => (!p.key.startsWith('abyss') || r.c.mechs.desecration) && (!p.key.startsWith('essence') || r.c.mechs.essences)));
const uniq = [...new Map(rows.map((r) => [`${r.states}/${r.transitions}`, r])).values()].sort((a, b) => a.transitions! - b.transitions!);
const out = (r: Row, id: string, extra = {}) => ({ id, states: r.states, transitions: r.transitions, goal: toGoal(r.c), ...extra });
const even = (n: number, lo: number) => { const l = uniq.filter((r) => r.states! >= lo); return Array.from({ length: n }, (_, i) => l[Math.round((i * (l.length - 1)) / (n - 1))]); };
// Few methods keep the states but not the transitions, which is what tells the two predictors apart.
const thin = [...uniq].sort((a, b) => b.states! / b.transitions! - a.states! / a.transitions!).filter((r) => r.states! > 15000).slice(0, 5);
const hunted = rows.filter((r) => r.solveMs && r.solveMs < 10_000 && r.states! > 1500).sort((a, b) => a.transitions! - b.transitions!);
const fit = [...new Set([...even(12, 1500), ...Array.from({ length: 18 }, (_, i) => hunted[Math.round((i * (hunted.length - 1)) / 17)]), ...thin.slice(0, 2)])].map((r, i) => out(r, `fit${i}`, { holdout: i % 5 === 2 }));
const top = uniq.filter((r) => r.states === uniq.reduce((m, x) => Math.max(m, x.states!), 0));
const near = (n: number) => uniq.reduce((a, b) => (Math.abs(b.transitions! - n) < Math.abs(a.transitions! - n) ? b : a));
const slowest = rows.filter((r) => r.solveMs).sort((a, b) => b.solveMs! - a.solveMs!);
const slowOpts = slowest[0].solveMs! > 8000 ? { rounds: 5, slowRounds: 1 } : {};
const main = [out(near(5e5), 't0.5M'), out(near(4.5e6), 't4.5M'), out(top[0], 'maxStates-fewest-t'), out(top.at(-1)!, 'maxStates-most-t'), out(slowest[0], 'slowest', slowOpts), out(slowest[1], 'slowest-2nd')];
// Pick whichever affix-limit shape produces the largest synthetic 5-jam state graph.
const byShape = new Map<string, Row>();
for (const r of uniq) {
  if (!r.c.picks.some((p) => p.key.startsWith('abyss|'))) continue;
  const { P, S } = profileOf(r.c.baseId).rareLimits;
  const key = `${P}+${S}`;
  if (!byShape.has(key) || r.states! > byShape.get(key)!.states! || (r.states === byShape.get(key)!.states && r.transitions! > byShape.get(key)!.transitions!)) byShape.set(key, r);
}
let synthRow = top.at(-1)!; let synthGraph = buildMdpGraph(syntheticContext(synthRow.c, 5), 400000);
for (const r of byShape.values()) {
  if (r.c.picks.length < 6) continue;
  const g = buildMdpGraph(syntheticContext(r.c, 5), 400000);
  if (g.numStates > synthGraph.numStates || (g.numStates === synthGraph.numStates && g.numTransitions > synthGraph.numTransitions)) { synthRow = r; synthGraph = g; }
}
const c = synthRow.c; const { pool, kinds } = poolOf(c.baseId, c.ilvl);
const abyss = kinds.find((k) => k.source === 'abyss' && c.picks.some((p) => p.key === k.key))!;
const own = new Set(abyss.tiers.map((t) => t.id));
const others = c.picks.map((p) => kinds.find((k) => k.key === p.key)!).filter((k) => k !== abyss);
const free = (abyss.side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter((m) => !own.has(m.id));
const synthetic = [{ ...out(synthRow, 'synthetic-5jams', { states: synthGraph.numStates, transitions: synthGraph.numTransitions }), groupsOf: Object.fromEntries(others.map((k, i) => [free[i].id, [...k.groups]])) }];
fs.writeFileSync(`${DIR}/cases.json`, JSON.stringify({ fit, main, synthetic }));
console.log('expanded', rows.length, 'distinct sizes', uniq.length, 'fit', fit.length); for (const m of [...main, ...synthetic]) console.log(m.id, m.states, m.transitions, m.goal.baseId.split('/').pop());
