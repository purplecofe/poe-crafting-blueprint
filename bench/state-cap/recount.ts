/** recount.mjs <shard> <shards> : expand recorded goals again; both counts must match exactly. Also checks the cap at its edge. */
import fs from 'node:fs';
import { poolOf, sizeOf, toGoal } from './lib';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
const [shard, shards] = process.argv.slice(2).map(Number); const D = 'bench/state-cap/results/';
const rows = fs.readdirSync(D).filter((f) => /^(sample|guided|ceiling|climb|hunt)-\d+\.jsonl$/.test(f)).sort().flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l))).filter((r) => r.states);
let n = 0, bad = 0;
rows.forEach((r, i) => { if (i % (shards * 4) !== shard) return; const s = sizeOf(r.c, 1e9); n++; if (!('states' in s) || s.states !== r.states || s.transitions !== r.transitions) bad++; });
console.log(`shard ${shard}: recounted ${n} of ${rows.length}, different ${bad}`);
if (shard === 0) {
  const r = rows.reduce((a, b) => (b.states > a.states ? b : a));
  const ctx = () => resolveGoalContext(poolOf(r.c.baseId, r.c.ilvl).pool, toGoal(r.c));
  const caps = [r.states, r.states - 1, ...(process.env.CAP ? [Number(process.env.CAP)] : [])];
  for (const cap of caps) { try { console.log('cap', cap, 'built', buildMdpGraph(ctx(), cap).numStates); } catch (e: any) { console.log('cap', cap, JSON.stringify(e.detail)); } }
  try { console.log('default cap built', buildMdpGraph(ctx()).numStates); } catch (e: any) { console.log('default cap', JSON.stringify(e.detail)); }
}
