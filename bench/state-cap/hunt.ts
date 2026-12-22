/**
 * hunt.mjs <shard> <goals> <limitMs>  look for the slowest goal, not the largest: vary methods, orb tier, tiers and size.
 * Each solve runs in a thread that is killed at the limit, and killed goals are recorded. Seeded; timings here are screening only.
 */
import fs from 'node:fs';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { basesByPool, maxSlots, poolOf, randomPicks, rng, toGoal, type Case } from './lib';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
import { solveMdp } from '../../src/solver/howardSolver';

if (!isMainThread) {
  parentPort!.on('message', (c: Case) => {
    const g = buildMdpGraph(resolveGoalContext(poolOf(c.baseId, c.ilvl).pool, toGoal(c)), 1e9);
    parentPort!.postMessage({ stage: 'built', states: g.numStates, transitions: g.numTransitions, buildMs: g.buildMs });
    if (!g.isGoal.includes(1)) return parentPort!.postMessage({ stage: 'done', unreachable: true });
    const s = solveMdp(g, { restartPenalty: 0 });
    parentPort!.postMessage({ stage: 'done', solveMs: s.solveMs, iters: s.outerIters, matVecs: s.totalMatVecs, converged: s.converged, gap: s.gap, steps: s.expectedSteps });
  });
} else {
  const [shard, goals, limit] = process.argv.slice(2).map(Number);
  const pools = basesByPool(); const r = rng(9000 + shard); const at = <T,>(l: readonly T[]) => l[Math.floor(r() * l.length)];
  const file = `bench/state-cap/results/hunt-${shard}.jsonl`; fs.writeFileSync(file, '');
  // One listener per worker for its whole life: removing the last one stops Node from delivering its messages.
  let onMsg: (m: any) => void = () => {}; let onErr: (e: unknown) => void = () => {};
  const make = () => { const x = new Worker(fileURLToPath(import.meta.url)); x.on('message', (m) => { if (x === w) onMsg(m); }); x.on('error', (e) => { if (x === w) onErr(e); }); return x; };
  let w: Worker = make();
  for (let i = 0; i < goals; i++) {
    const [b] = at(pools); const n = Math.min(maxSlots(b.id), at([4, 5, 6, 6, 6]));
    let picks = randomPicks(b.id, 86, n, r); if (!picks) continue;
    // Half the goals ask for the best tier of everything, which players do and which makes success rare.
    if (r() < 0.5) picks = picks.map((p) => ({ ...p, minReq: poolOf(b.id, 86).kinds.find((k) => k.key === p.key)!.tiers[0].requiredLevel }));
    const src = picks.map((p) => p.key.split('|')[0]);
    const mechs = { essences: src.includes('essence') || r() < 0.5, omens: r() < 0.4, fracture: r() < 0.5, desecration: src.includes('abyss') || r() < 0.5 } as Case['mechs'];
    const c: Case = { baseId: b.id, ilvl: 86, picks, mechs, orbTier: at(['normal', 'greater', 'perfect'] as const), magic: null };
    const row: any = await new Promise((res) => {
      const got: any = {}; const done = (x: any) => { clearTimeout(t); res({ ...got, ...x }); };
      const t = setTimeout(() => { const old = w; w = make(); void old.terminate(); done({ killedAt: limit }); }, limit);
      onMsg = (m) => { const { stage, ...x } = m; Object.assign(got, x); if (stage === 'done') done({}); };
      onErr = (e) => { w = make(); done({ crashed: String(e) }); };
      w.postMessage(c);
    });
    fs.appendFileSync(file, JSON.stringify({ ...row, c }) + '\n');
  }
  await w.terminate();
}
