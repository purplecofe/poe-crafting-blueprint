/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import type { CraftingGoal, SpawnWeightOverlay, WeaponDataset } from '../data/types';
import { resolveGoalContext, type ResolvedGoalContext } from '../rules/transitionEngine';
import { solveMdp, type SolverSolution } from './howardSolver';
import { buildMdpGraph, type MdpGraph } from './mdpGraph';
import { runConcreteMonteCarlo, type MonteCarloReport } from './monteCarlo';
import { extractRouteMap, type RouteMap } from './routeMap';
import { extractPolicyGraph, type PolicyGraphModel } from './policyGraphExtractor';

export type WorkerRequest =
  | {
      type: 'SOLVE';
      dataset: WeaponDataset;
      goal: CraftingGoal;
      overlay: SpawnWeightOverlay;
    }
  | {
      type: 'RUN_MC';
      trials: number;
      seed?: number;
    };

export type WorkerResponse =
  | { type: 'SOLVED'; model: PolicyGraphModel; route: RouteMap }
  | { type: 'MC_PROGRESS'; done: number; total: number }
  | { type: 'MC_RESULT'; report: MonteCarloReport }
  | { type: 'ERROR'; message: string };

let lastCtx: ResolvedGoalContext | null = null;
let lastGraph: MdpGraph | null = null;
let lastSol: SolverSolution | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'SOLVE') {
      const pool = resolveWeaponPool(msg.dataset, msg.goal.baseId, msg.goal.ilvl, msg.overlay);
      const ctx = resolveGoalContext(pool, msg.goal);
      const graph = buildMdpGraph(ctx);
      if (!graph.isGoal.includes(1)) {
        throw new Error('這組詞綴在目前允許的做法下做不出來，請放寬做法或換一條詞綴。');
      }
      const sol = solveMdp(graph, { restartPenalty: msg.goal.restartPenalty });
      // The low-weight-first baseline costs another linear solve and the UI never shows it.
      const model = extractPolicyGraph(graph, sol, null);

      lastCtx = ctx;
      lastGraph = graph;
      lastSol = sol;

      const response: WorkerResponse = { type: 'SOLVED', model, route: extractRouteMap(graph, sol) };
      self.postMessage(response);
      return;
    }

    if (msg.type === 'RUN_MC') {
      if (!lastCtx || !lastGraph || !lastSol) {
        throw new Error('請先推導最佳路線，再執行 Monte Carlo 驗證。');
      }
      const report = runConcreteMonteCarlo(
        lastCtx,
        lastGraph,
        lastSol.policyNames,
        lastSol.expectedSteps,
        {
          trials: msg.trials,
          seed: msg.seed,
          onProgress: (done, total) => {
            const prog: WorkerResponse = { type: 'MC_PROGRESS', done, total };
            self.postMessage(prog);
          },
        }
      );
      const response: WorkerResponse = { type: 'MC_RESULT', report };
      self.postMessage(response);
    }
  } catch (err) {
    const response: WorkerResponse = {
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
