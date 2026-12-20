/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import type { CraftingGoal, SpawnWeightOverlay, WeaponDataset } from '../data/types';
import { resolveGoalContext, type ResolvedGoalContext } from '../rules/transitionEngine';
import { evaluateLowWeightFirstHeuristic } from './heuristicBaseline';
import { solveMdp, type SolverSolution } from './howardSolver';
import { buildMdpGraph, type MdpGraph } from './mdpGraph';
import { runConcreteMonteCarlo, type MonteCarloReport } from './monteCarlo';
import { extractRouteMap, type RouteMap } from './routeMap';
import { extractPolicyGraph, type PolicyGraphModel } from './policyGraphExtractor';

export type WorkerRequest =
  | {
      type: 'SOLVE';
      requestId: number;
      dataset: WeaponDataset;
      goal: CraftingGoal;
      overlay: SpawnWeightOverlay;
    }
  | {
      type: 'RUN_MC';
      requestId: number;
      trials: number;
      seed?: number;
    };

export type WorkerResponse =
  | { type: 'SOLVED'; requestId: number; model: PolicyGraphModel; route: RouteMap }
  | { type: 'MC_PROGRESS'; requestId: number; done: number; total: number }
  | { type: 'MC_RESULT'; requestId: number; report: MonteCarloReport }
  | { type: 'ERROR'; requestId: number; message: string };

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
      let heurSteps: number | null = null;
      try {
        const heur = evaluateLowWeightFirstHeuristic(graph);
        if (Number.isFinite(heur.expectedSteps)) heurSteps = heur.expectedSteps;
      } catch {
        heurSteps = null;
      }
      const model = extractPolicyGraph(graph, sol, heurSteps);

      lastCtx = ctx;
      lastGraph = graph;
      lastSol = sol;

      const response: WorkerResponse = { type: 'SOLVED', requestId: msg.requestId, model, route: extractRouteMap(graph, sol) };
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
            const prog: WorkerResponse = { type: 'MC_PROGRESS', requestId: msg.requestId, done, total };
            self.postMessage(prog);
          },
        }
      );
      const response: WorkerResponse = { type: 'MC_RESULT', requestId: msg.requestId, report };
      self.postMessage(response);
    }
  } catch (err) {
    const response: WorkerResponse = {
      type: 'ERROR',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
