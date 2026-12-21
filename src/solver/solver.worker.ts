/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import { AppError, errorDetail, type ErrorDetail } from '../errors';
import { SALVAGE_RESTART_PENALTY, type CraftingGoal, type SpawnWeightOverlay, type WeaponDataset } from '../data/types';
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
  | { type: 'ERROR'; error: ErrorDetail };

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
        throw new AppError({ code: 'unreachable' });
      }
      const restartPenalty = ctx.magicStart?.salvage ? SALVAGE_RESTART_PENALTY : msg.goal.restartPenalty;
      const sol = solveMdp(graph, { restartPenalty });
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
        throw new AppError({ code: 'notSolvedYet' });
      }
      const report = runConcreteMonteCarlo(
        lastCtx,
        lastGraph,
        lastSol.policyNames,
        lastSol.stepV[lastGraph.startId],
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
    const response: WorkerResponse = { type: 'ERROR', error: errorDetail(err) };
    self.postMessage(response);
  }
};
