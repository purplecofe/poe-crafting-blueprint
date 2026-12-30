/// <reference lib="webworker" />

import { resolveWeaponPool } from '../data/loader';
import { AppError, errorDetail, type ErrorDetail } from '../errors';
import type { CraftingGoal, ResolvedWeaponPool, SpawnWeightOverlay, WeaponDataset } from '../data/types';
import { resolveGoalContext, type ResolvedGoalContext } from '../rules/transitionEngine';
import type { SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { solveStaged, type SolvedGoal } from './stagedSolve';
import { runConcreteMonteCarlo, type MonteCarloReport } from './monteCarlo';
import { refineSteps, type RefinedCount } from './refine';
import type { RouteMap } from './routeMap';
import { routeOf, solvePolicy } from './solveRoute';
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
  /**
   * `skippedWhittling`: the route never uses Omen of Whittling, although the player allows it.
   * `improving`: a quick first answer. Another `SOLVED` or `DRAFT_KEPT` follows.
   */
  | { type: 'SOLVED'; model: PolicyGraphModel; route: RouteMap; skippedWhittling: boolean; improving: boolean }
  /** There is no better route than the first one within our limits. */
  | { type: 'DRAFT_KEPT' }
  /** Follows the last `SOLVED`: the same counts measured on concrete items. Null while unknown, or when there is no such count. */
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

function keepDraft(route: RouteMap): RouteMap {
  const response: WorkerResponse = { type: 'DRAFT_KEPT' };
  self.postMessage(response);
  return route;
}

let lastDataset: WeaponDataset | null = null;
let lastOverlay: SpawnWeightOverlay | null = null;
let last: SolvedGoal | null = null;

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

/** Post the route of `solved` as the worker's answer, or as a first one that will be improved. */
function show({ graph, sol, skippedWhittling }: SolvedGoal, improving: boolean): RouteMap {
  const route = routeOf(graph, sol);
  // The low-weight-first baseline costs another linear solve and the UI never shows it.
  const model = extractPolicyGraph(graph, sol, null);
  const response: WorkerResponse = { type: 'SOLVED', model, route, skippedWhittling, improving };
  self.postMessage(response);
  return route;
}

function solveFresh(pool: ResolvedWeaponPool, goal: CraftingGoal) {
  let draft: SolvedGoal | null = null;
  let draftRoute: RouteMap | null = null;
  let solved: SolvedGoal;
  let route: RouteMap;
  try {
    solved = solveStaged(pool, goal, {
      onDraft: (d) => {
        draftRoute = show(d, true);
        draft = d;
      },
    });
    route = solved === draft ? keepDraft(draftRoute!) : show(solved, false);
  } catch (err) {
    // A route is on screen already, so failing to improve it is no error.
    if (!draft || !draftRoute) throw err;
    solved = draft;
    route = keepDraft(draftRoute);
  }
  finish(solved, route);
}

/** Remember the answer for `RESOLVE` and `RUN_MC`, then sharpen its count. */
function finish(solved: SolvedGoal, route: RouteMap) {
  last = solved;
  try {
    refine(solved.graph, solved.sol, route);
  } catch {
    // The route on screen stands on its own; only the sharper number is missing.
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
      solveFresh(resolveWeaponPool(msg.dataset, msg.goal.baseId, msg.goal.ilvl, msg.overlay, msg.goal.runes), msg.goal);
      return;
    }

    if (msg.type === 'RESOLVE') {
      if (!lastDataset || !lastOverlay || !last) throw new AppError({ code: 'notSolvedYet' });
      const pool = resolveWeaponPool(lastDataset, msg.goal.baseId, msg.goal.ilvl, lastOverlay, msg.goal.runes);
      const { ctx } = last.graph;
      // If a price edit changed which essence satisfies a target, start over with a new graph.
      if (!essencesMatch(ctx, resolveGoalContext(pool, msg.goal, ctx.forgetAfter))) return solveFresh(pool, msg.goal);
      const graph: MdpGraph = { ...last.graph, ctx: { ...ctx, goal: msg.goal } };
      const solved = { graph, sol: solvePolicy(graph, { warmPolicy: last.sol.policy }), skippedWhittling: last.skippedWhittling };
      finish(solved, show(solved, false));
      return;
    }

    if (msg.type === 'RUN_MC') {
      if (!last) throw new AppError({ code: 'notSolvedYet' });
      const { graph, sol } = last;
      const report = runConcreteMonteCarlo(
        graph.ctx,
        graph,
        sol.policyNames,
        sol.stepV[graph.startId],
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
