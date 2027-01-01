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
import { extractRouteMap, type RouteMap } from './routeMap';
import { solvePolicy } from './solveRoute';
import { startValues, type StartValue } from './startValues';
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
  /** Follows the last `SOLVED`: the same count measured on concrete items, or null when there is no such count. */
  | { type: 'REFINED'; count: RefinedCount | null }
  /** Half-made items that beat a fresh base as the start of the latest `SOLVED`. In steps mode it comes after `REFINED`. */
  | { type: 'STARTS'; starts: readonly StartValue[] }
  | { type: 'MC_PROGRESS'; done: number; total: number }
  | { type: 'MC_RESULT'; report: MonteCarloReport }
  | { type: 'ERROR'; error: ErrorDetail };

/** Refining only sharpens a number already on screen, so it stops here even when it is not done. */
const REFINE_BUDGET_MS = 60_000;

function refine(graph: MdpGraph, sol: SolverSolution) {
  const response: WorkerResponse = { type: 'REFINED', count: refineSteps(graph, sol, { budgetMs: REFINE_BUDGET_MS }) };
  self.postMessage(response);
}

function keepDraft() {
  const response: WorkerResponse = { type: 'DRAFT_KEPT' };
  self.postMessage(response);
}

/** An extra next to the route, so going wrong only leaves it out. */
function listStarts({ graph, sol }: SolvedGoal) {
  let starts: readonly StartValue[] = [];
  try {
    starts = startValues(graph, sol);
  } catch {}
  const response: WorkerResponse = { type: 'STARTS', starts };
  self.postMessage(response);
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
function show(solved: SolvedGoal, improving: boolean) {
  const { graph, sol, skippedWhittling } = solved;
  const route = extractRouteMap(graph, sol);
  // The low-weight-first baseline costs another linear solve and the UI never shows it.
  const model = extractPolicyGraph(graph, sol, null);
  const response: WorkerResponse = { type: 'SOLVED', model, route, skippedWhittling, improving };
  self.postMessage(response);
  // With prices the answer is already there; counting uses takes a solve for each start.
  if (sol.mode === 'cost') listStarts(solved);
}

function solveFresh(pool: ResolvedWeaponPool, goal: CraftingGoal) {
  let draft: SolvedGoal | null = null;
  let solved: SolvedGoal;
  try {
    solved = solveStaged(pool, goal, {
      onDraft: (d) => {
        show(d, true);
        draft = d;
      },
    });
    if (solved === draft) keepDraft();
    else show(solved, false);
  } catch (err) {
    // A route is on screen already, so failing to improve it is no error.
    if (!draft) throw err;
    solved = draft;
    keepDraft();
  }
  finish(solved);
}

/** Remember the answer for `RESOLVE` and `RUN_MC`, then sharpen its count. */
function finish(solved: SolvedGoal) {
  last = solved;
  try {
    refine(solved.graph, solved.sol);
  } catch {
    // The route on screen stands on its own; only the sharper number is missing.
    const failed: WorkerResponse = { type: 'REFINED', count: null };
    self.postMessage(failed);
  }
  if (solved.sol.mode === 'steps') listStarts(solved);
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
      show(solved, false);
      finish(solved);
      return;
    }

    if (msg.type === 'RUN_MC') {
      if (!last) throw new AppError({ code: 'notSolvedYet' });
      const { graph, sol } = last;
      const report = runConcreteMonteCarlo(
        graph.ctx,
        graph,
        sol.policyNames,
        sol.stepV[0],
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
