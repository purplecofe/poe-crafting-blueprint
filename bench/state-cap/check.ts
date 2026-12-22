/** check.mjs <tag> <shard> <shards> [ids | fresh] : solve the hunt's goals, or 600 new ones it never saw, and judge each answer with tests/policy-check.ts. */
import fs from 'node:fs';
import { evaluate, lowerBound } from '../../tests/policy-check';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
import { solveMdp } from '../../src/solver/howardSolver';
import { canStartFromMagic, modsShareGroup } from '../../src/data/types';
import { basesByPool, poolOf, profileOf, randomPicks, rng, toGoal, type Case } from './lib';
function freshGoals(count: number) {
  const r = rng(777); const at = <T,>(l: readonly T[]) => l[Math.floor(r() * l.length)]; const pools = basesByPool(); const out: Case[] = [];
  while (out.length < count) {
    const [b] = at(pools); const ilvl = at([86, 82, 75]); let picks = randomPicks(b.id, ilvl, at([1, 2, 3, 4, 5, 6, 6]), r); if (!picks) continue;
    const { kinds, pool } = poolOf(b.id, ilvl);
    if (r() < 0.5) picks = picks.map((p) => ({ ...p, minReq: kinds.find((k) => k.key === p.key)!.tiers[0].requiredLevel }));
    const src = picks.map((p) => p.key.split('|')[0]);
    const mechs = { essences: src.includes('essence') || r() < 0.6, omens: r() < 0.5, fracture: r() < 0.6, desecration: src.includes('abyss') || r() < 0.6 } as Case['mechs'];
    const p = at(pool.prefixes); const s = at(pool.suffixes);
    const magic = r() < 0.3 && p && s && canStartFromMagic(profileOf(b.id)) && !modsShareGroup(p, s) ? { prefixModId: p.id, suffixModId: s.id } : null;
    out.push({ baseId: b.id, ilvl, picks, mechs, orbTier: at(['normal', 'greater', 'perfect'] as const), magic });
  }
  return out;
}
const [tag, sh, shs, ids] = process.argv.slice(2);
const D = 'bench/state-cap/results/'; const only = ids && ids !== 'fresh' ? ids.split(',').map(Number) : undefined;
const cases: any[] = ids === 'fresh' ? freshGoals(600) : fs.readdirSync(D).filter((f) => /^hunt-\d+\.jsonl$/.test(f)).sort().flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l).c));
const file = `${D}check-${tag}-${sh}.jsonl`; fs.writeFileSync(file, '');
cases.forEach((c, i) => {
  if (only ? !only.includes(i) || only.indexOf(i) % +shs !== +sh : i % +shs !== +sh) return;
  let row: any = { i };
  try {
    const ctx = resolveGoalContext(poolOf(c.baseId, c.ilvl).pool, toGoal(c)); const g = buildMdpGraph(ctx, 1e9);
    const s: any = solveMdp(g); const e = evaluate(g, s.policy); const lb = lowerBound(g, s.V);
    row = { i, states: g.numStates, buildMs: g.buildMs, solveMs: s.solveMs, iters: s.outerIters, matVecs: s.totalMatVecs, said: s.expectedSteps, real: e.steps, settled: e.settled, lower: lb, gap: s.gap, startSaid: s.stepV[g.startId], startReal: e.stepsFromStart, startLower: lowerBound(g, s.V, g.startId) };
  } catch (err) { row.error = String((err as Error).message ?? err).slice(0, 80); }
  fs.appendFileSync(file, JSON.stringify(row) + '\n');
});
