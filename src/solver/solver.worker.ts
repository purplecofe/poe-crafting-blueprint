/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import { AppError, errorDetail, type ErrorDetail } from '../errors';
import type { CraftingGoal, SpawnWeightOverlay, WeaponDataset } from '../data/types';
import type { ResolvedGoalContext } from '../rules/transitionEngine';
import { fitGraph } from './fitGraph';
import { solveMdp, type SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { runConcreteMonteCarlo, type MonteCarloReport } from './monteCarlo';
import { refineSteps, type RefinedCount } from './refine';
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
  /** The goal turned out too big and a smaller version of it is being solved, which deserves the full time again. */
  | { type: 'RETRYING' }
  /** `skippedWhittling`: the goal only fitted without Omen of Whittling, so the route never uses it. */
  | { type: 'SOLVED'; model: PolicyGraphModel; route: RouteMap; skippedWhittling: boolean }
  /** Follows `SOLVED`: the same counts measured on concrete items. Null while unknown, or when there is no such count. */
  | { type: 'REFINED'; own: RefinedCount | null; fresh: RefinedCount | null; done: boolean }
  | { type: 'MC_PROGRESS'; done: number; total: number }
  | { type: 'MC_RESULT'; report: MonteCarloReport }
  | { type: 'ERROR'; error: ErrorDetail };

/** Refining only sharpens a number already on screen, so it stops here even when it is not done. */
const REFINE_BUDGET_MS = 60_000;

function refine(graph: MdpGraph, sol: SolverSolution, route: RouteMap) {
  const post = (own: RefinedCount | null, fresh: RefinedCount | null, done: boolean) => {
    const response: WorkerResponse = { type: 'REFINED', own, fresh, done };
    self.postMessage(response);
  };
  const start = route.rare ?? route.magic;
  if (!start) return post(refineSteps(graph, sol, { budgetMs: REFINE_BUDGET_MS }), null, true);
  const hasFresh = Number.isFinite(start.freshSteps);
  // Throwing the item away costs nothing, so then both counts are the one from a fresh base.
  if (start.discardFirst) {
    const fresh = refineSteps(graph, sol, { fresh: true, budgetMs: REFINE_BUDGET_MS });
    return post(fresh, fresh, true);
  }
  const own = refineSteps(graph, sol, { budgetMs: REFINE_BUDGET_MS });
  post(own, null, !hasFresh);
  if (hasFresh) post(own, refineSteps(graph, sol, { fresh: true, budgetMs: REFINE_BUDGET_MS / 2 }), true);
}

let lastCtx: ResolvedGoalContext | null = null;
let lastGraph: MdpGraph | null = null;
let lastSol: SolverSolution | null = null;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'SOLVE') {
      const pool = resolveWeaponPool(msg.dataset, msg.goal.baseId, msg.goal.ilvl, msg.overlay, msg.goal.runes);
      const { graph, skippedWhittling } = fitGraph(pool, msg.goal, {
        onSkipWhittling: () => {
          const response: WorkerResponse = { type: 'RETRYING' };
          self.postMessage(response);
        },
      });
      if (!graph.isGoal.includes(1)) {
        throw new AppError({ code: graph.ctx.rareStart && !graph.ctx.canRestart ? 'noSafeRoute' : 'unreachable' });
      }
      const sol = solveMdp(graph, { restartPenalty: msg.goal.restartPenalty });
      // The low-weight-first baseline costs another linear solve and the UI never shows it.
      const model = extractPolicyGraph(graph, sol, null);

      lastCtx = graph.ctx;
      lastGraph = graph;
      lastSol = sol;

      const route = extractRouteMap(graph, sol);
      const response: WorkerResponse = { type: 'SOLVED', model, route, skippedWhittling };
      self.postMessage(response);
      try {
        refine(graph, sol, route);
      } catch {
        // The route on screen stands on its own; only the sharper number is missing.
        const failed: WorkerResponse = { type: 'REFINED', own: null, fresh: null, done: true };
        self.postMessage(failed);
      }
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
