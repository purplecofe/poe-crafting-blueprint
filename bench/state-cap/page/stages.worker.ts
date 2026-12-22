/** The same calls as solver.worker.ts with a clock between them. */
import { resolveWeaponPool } from '../../../src/data/loader';
import { resolveGoalContext } from '../../../src/rules/transitionEngine';
import { solveMdp } from '../../../src/solver/howardSolver';
import { buildMdpGraph } from '../../../src/solver/mdpGraph';
import { extractPolicyGraph } from '../../../src/solver/policyGraphExtractor';
import { extractRouteMap } from '../../../src/solver/routeMap';
self.onmessage = (e: MessageEvent) => {
  const { dataset, goal, overlay, spin, groupsOf } = e.data;
  if (spin) { const t = performance.now(); let x = 0; for (let i = 0; i < 3e8; i++) x = (x + i * 7) | 0; self.postMessage({ spin: performance.now() - t, x }); return; }
  const marks: Record<string, number> = {}; let last = performance.now(); const t0 = last;
  const mark = (k: string) => { const n = performance.now(); marks[k] = n - last; last = n; };
  let pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, overlay);
  // Synthetic goals only: see ../synthetic.ts.
  const patch = <T extends { id: string }>(l: readonly T[]) => l.map((m) => (groupsOf?.[m.id] ? { ...m, groups: groupsOf[m.id], primaryGroup: groupsOf[m.id][0] } : m));
  if (groupsOf) pool = { ...pool, desecratedPrefixes: patch(pool.desecratedPrefixes), desecratedSuffixes: patch(pool.desecratedSuffixes) };
  const ctx = resolveGoalContext(pool, goal); mark('context');
  const graph = buildMdpGraph(ctx, 1e9); mark('build');
  const sol = solveMdp(graph, { restartPenalty: goal.restartPenalty }); mark('solve');
  const model = extractPolicyGraph(graph, sol, null); mark('policyGraph');
  const route = extractRouteMap(graph, sol); mark('routeMap');
  self.postMessage({ marks, inWorker: performance.now() - t0, states: graph.numStates, transitions: graph.numTransitions, iters: sol.outerIters, matVecs: sol.totalMatVecs, converged: sol.converged, gap: sol.gap, expectedSteps: sol.expectedSteps, actions: graph.actionsByState.reduce((n, a) => n + a.length, 0), model, route });
};
