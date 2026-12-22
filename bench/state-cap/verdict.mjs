/** verdict.mjs <tag> [other] : summarise check results; with two tags, compare them goal by goal. */
import fs from 'node:fs';
const D = 'bench/state-cap/results/';
const load = (t) => new Map(fs.readdirSync(D).filter((f) => new RegExp(`^check-${t}-\\d+\\.jsonl$`).test(f)).flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))).map((r) => [r.i, r]));
const q = (v, p) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))];
const tags = process.argv.slice(2); const sets = tags.map(load);
const best = new Map(); for (const s of sets) for (const [i, r] of s) if (r.lower) best.set(i, Math.max(best.get(i) ?? 0, r.lower));
sets.forEach((m, k) => {
  const ok = [...m.values()].filter((r) => !r.error); const err = (r) => Math.abs(r.said / r.real - 1); const gap = (r) => r.real / best.get(r.i) - 1;
  const ms = ok.map((r) => r.buildMs + r.solveMs);
  console.log(`\n${tags[k]}: ${m.size} goals, errors ${m.size - ok.length}, checker unsettled ${ok.filter((r) => !r.settled).length}, stuck ${ok.filter((r) => r.real === null).length}`);
  console.log(`  said vs real: over 0.1% ${ok.filter((r) => err(r) > 1e-3).length}, worst ${(Math.max(...ok.map(err)) * 100).toFixed(3)}%`);
  console.log(`  not proven within 0.1% of best: ${ok.filter((r) => gap(r) > 1.001e-3).length}, worst gap ${(Math.max(...ok.map(gap)) * 100).toFixed(3)}%`);
  console.log(`  build+solve ms: median ${q(ms, 0.5) | 0}, p90 ${q(ms, 0.9) | 0}, p99 ${q(ms, 0.99) | 0}, max ${Math.max(...ms) | 0}, sum ${ms.reduce((a, b) => a + b, 0) | 0}; solve only median ${q(ok.map((r) => r.solveMs), 0.5) | 0}`);
  const st = ok.filter((r) => r.startLower > 0); if (st.length) console.log(`  from the player's own start: said vs real worst ${(Math.max(...st.map((r) => Math.abs(r.startSaid / r.startReal - 1))) * 100).toFixed(3)}%, worst gap ${(Math.max(...st.map((r) => r.startReal / r.startLower - 1)) * 100).toFixed(3)}%`);
  for (const r of ok.filter((r) => err(r) > 1e-3 || gap(r) > 1.001e-3).sort((a, b) => gap(b) - gap(a)).slice(0, 10)) console.log(`   #${r.i} S=${r.states} said ${r.said.toPrecision(6)} real ${r.real?.toPrecision(6)}${r.settled ? '' : '?'} lower ${best.get(r.i).toPrecision(6)} it ${r.iters} ${(r.buildMs + r.solveMs) | 0}ms`);
  const bad = [...m.values()].filter((r) => r.error); if (bad.length) console.log('  ', bad.slice(0, 4));
});
