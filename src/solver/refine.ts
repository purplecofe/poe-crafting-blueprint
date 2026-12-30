import type { SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { runConcreteMonteCarlo } from './monteCarlo';

/*
 * The solver counts actions on items it describes in a few numbers, which leaves its answer off by up to a few
 * percent. This measures the same route on concrete items instead. It says how good our count for this route is
 * under our own rules and weights; it does not make the weights exact or prove the route is the best one.
 */

export interface RefinedCount {
  readonly steps: number;
  /** Half the width of the 99% interval, as a share of `steps`. */
  readonly error: number;
  readonly trials: number;
  /** False when time ran out before `REFINE_ERROR`. */
  readonly settled: boolean;
}

export const REFINE_ERROR = 0.001;
const COST_REFINE_ERROR = 0.005;
const Z99 = 2.576;
const PILOT_TRIALS = 1000;
const COST_PILOT_MIN = 50;
const COST_PILOT_MS = 1000;
const MIN_TRIALS = 2000;
const COST_MIN_TRIALS = 100;
const MAX_STEPS = 1e7;
const SEED = 20261225;

interface RefineOptions {
  /** Count from a fresh base instead of the player's own item. */
  readonly fresh?: boolean;
  readonly budgetMs?: number;
}

/** Null when the simulation leaves the graph or a trial never ends, so that nothing misleading is shown. */
export function refineSteps(graph: MdpGraph, sol: SolverSolution, opts: RefineOptions = {}): RefinedCount | null {
  const { fresh = false, budgetMs = Infinity } = opts;
  const isCost = sol.mode === 'cost';
  const errorTarget = isCost ? COST_REFINE_ERROR : REFINE_ERROR;
  const minTrials = isCost ? COST_MIN_TRIALS : MIN_TRIALS;
  const values = isCost ? sol.costV : sol.stepV;
  const until = performance.now() + budgetMs;
  let batch = 0;
  const run = (trials: number) =>
    runConcreteMonteCarlo(graph.ctx, graph, sol.policyNames, values[fresh ? 0 : graph.startId], {
      trials,
      seed: SEED + 7919 * batch++,
      maxStepsPerTrial: MAX_STEPS,
      fresh,
      values,
      ...(isCost ? { costModel: graph.ctx.goal.costModel } : {}),
    });
  /** Trials for the wanted error, with some to spare because the spread is itself an estimate. */
  const needed = (mean: number, variance: number) =>
    mean > 0 ? Math.ceil(1.1 * variance * (Z99 / (errorTarget * mean)) ** 2) : minTrials;

  // The pilot only says how many trials are needed. Counting it too would favour lucky pilots.
  let pilotMean = 0;
  let pilotVar = 0;
  let pilotMs = 0;
  let pilotCount = 0;
  if (isCost) {
    let pSum = 0;
    let pSumSq = 0;
    const pStart = performance.now();
    while (pilotCount < PILOT_TRIALS) {
      const part = run(25);
      if (part.missingPolicyHits + part.timeoutCount > 0) return null;
      pilotCount += 25;
      pSum += part.sample.mean * 25;
      pSumSq += (part.sample.variance + part.sample.mean ** 2) * 25;
      pilotMs = performance.now() - pStart;
      if (pilotCount >= COST_PILOT_MIN && pilotMs >= COST_PILOT_MS) break;
    }
    pilotMean = pSum / pilotCount;
    pilotVar = Math.max(0, pSumSq / pilotCount - pilotMean ** 2);
  } else {
    const pilot = run(PILOT_TRIALS);
    if (pilot.missingPolicyHits + pilot.timeoutCount > 0) return null;
    pilotCount = PILOT_TRIALS;
    pilotMean = pilot.sample.mean;
    pilotVar = pilot.sample.variance;
    pilotMs = pilot.elapsedMs;
  }

  const chunk = Math.max(isCost ? 25 : 200, Math.floor((pilotCount * 1000) / Math.max(1, pilotMs)));
  let goal = Math.max(minTrials, needed(pilotMean, pilotVar));

  let trials = 0;
  let sum = 0;
  let sumSq = 0;
  for (;;) {
    const n = Math.min(chunk, goal - trials);
    const { sample, missingPolicyHits, timeoutCount } = run(n);
    if (missingPolicyHits + timeoutCount > 0) return null;
    trials += n;
    sum += sample.mean * n;
    sumSq += (sample.variance + sample.mean ** 2) * n;
    const steps = sum / trials;
    const variance = Math.max(0, sumSq / trials - steps ** 2);
    const error = steps > 0 ? (Z99 * Math.sqrt(variance / trials)) / steps : 0;
    if (trials >= goal) {
      if (error <= errorTarget) return { steps, error, trials, settled: true };
      goal = Math.max(trials + minTrials, needed(steps, variance));
    }
    if (performance.now() > until) return { steps, error, trials, settled: false };
  }
}
