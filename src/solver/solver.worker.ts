/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import { AppError, errorDetail, type ErrorDetail } from '../errors';
import type { CraftingGoal, ResolvedWeaponPool, SpawnWeightOverlay, WeaponDataset } from '../data/types';
import { FORGET_AFTER, resolveGoalContext, type ResolvedGoalContext } from '../rules/transitionEngine';
import { buildActionCostFn } from './actionCost';
import { solveMdp, type SolverSolution } from './howardSolver';
import { buildMdpGraph, type MdpGraph } from './mdpGraph';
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
      type: 'RESOLVE';
      goal: CraftingGoal;
    }
  | {
      type: 'RUN_MC';
      trials: number;
      seed?: number;
    };

export type WorkerResponse =
  | { type: 'SOLVED'; model: PolicyGraphModel; route: RouteMap }
  /** Follows `SOLVED`: the same counts measured on concrete items. Null while unknown, or when there is no such count. */
  | { type: 'REFINED'; own: RefinedCount | null; fresh: RefinedCount | null; done: boolean }
  | { type: 'MC_PROGRESS'; done: number; total: number }
  | { type: 'MC_RESULT'; report: MonteCarloReport }
  | { type: 'ERROR'; error: ErrorDetail };

/** Refining only sharpens a number already on screen, so it stops here even when it is not done. */
const REFINE_BUDGET_MS = 60_000;

/**
 * Remembering the player's junk multiplies the states. When there are too many, remember less of it: the route gets
 * a little less exact, and the refined count still says what it really costs.
 */
function graphWithinCap(pool: ResolvedWeaponPool, goal: CraftingGoal): MdpGraph {
  for (let forgetAfter = goal.rareStart ? FORGET_AFTER : 0; ; forgetAfter--) {
    try {
      return buildMdpGraph(resolveGoalContext(pool, goal, forgetAfter));
    } catch (err) {
      if (forgetAfter === 0 || errorDetail(err).code !== 'tooManyStates') throw err;
    }
  }
}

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

let lastDataset: WeaponDataset | null = null;
let lastOverlay: SpawnWeightOverlay | null = null;
let lastCtx: ResolvedGoalContext | null = null;
let lastGraph: MdpGraph | null = null;
let lastSol: SolverSolution | null = null;

function essencesMatch(a: ResolvedGoalContext, b: ResolvedGoalContext): boolean {
  if (a.targets.length !== b.targets.length) return false;
  for (let i = 0; i < a.targets.length; i++) {
    const ta = a.targets[i];
    const tb = b.targets[i];
    if (ta.essence?.name !== tb.essence?.name) return false;
    if (ta.pool && tb.pool) {
      if (ta.pool.symEssences.map((e) => e.name).join() !== tb.pool.symEssences.map((e) => e.name).join()) return false;
      if (ta.pool.extraEssence?.name !== tb.pool.extraEssence?.name) return false;
      if (ta.pool.extra2Essence?.name !== tb.pool.extra2Essence?.name) return false;
    }
  }
  return true;
}

function solveAndPost(graph: MdpGraph, goal: CraftingGoal, warmPolicy?: Int32Array) {
  const mode = goal.costModel?.mode ?? 'steps';
  const costOf = buildActionCostFn(graph, goal.costModel);
  const sol = solveMdp(graph, { restartPenalty: goal.restartPenalty, costOf, mode, warmPolicy });
  const model = extractPolicyGraph(graph, sol, null);

  lastCtx = graph.ctx;
  lastGraph = graph;
  lastSol = sol;

  const route = extractRouteMap(graph, sol, graph.startId, costOf);
  const response: WorkerResponse = { type: 'SOLVED', model, route };
  self.postMessage(response);
  try {
    refine(graph, sol, route);
  } catch {
    const failed: WorkerResponse = { type: 'REFINED', own: null, fresh: null, done: true };
    self.postMessage(failed);
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'SOLVE') {
      lastDataset = msg.dataset;
      lastOverlay = msg.overlay;
      const pool = resolveWeaponPool(msg.dataset, msg.goal.baseId, msg.goal.ilvl, msg.overlay, msg.goal.runes);
      const graph = graphWithinCap(pool, msg.goal);
      if (!graph.isGoal.includes(1)) {
        throw new AppError({ code: graph.ctx.rareStart && !graph.ctx.canRestart ? 'noSafeRoute' : 'unreachable' });
      }
      solveAndPost(graph, msg.goal);
      return;
    }

    if (msg.type === 'RESOLVE') {
      if (!lastDataset || !lastOverlay || !lastGraph || !lastSol || !lastCtx) {
        throw new AppError({ code: 'notSolvedYet' });
      }
      const pool = resolveWeaponPool(lastDataset, msg.goal.baseId, msg.goal.ilvl, lastOverlay, msg.goal.runes);
      const nextCtx = resolveGoalContext(pool, msg.goal, lastCtx.forgetAfter);
      // If a price edit changed which essence satisfies a target, rebuild the graph cleanly.
      const reused = essencesMatch(lastCtx, nextCtx);
      const graph = reused
        ? ({ ...lastGraph, ctx: { ...lastCtx, goal: msg.goal } } as MdpGraph)
        : graphWithinCap(pool, msg.goal);
      if (!graph.isGoal.includes(1)) {
        throw new AppError({ code: graph.ctx.rareStart && !graph.ctx.canRestart ? 'noSafeRoute' : 'unreachable' });
      }
      solveAndPost(graph, msg.goal, reused ? lastSol.policy : undefined);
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
