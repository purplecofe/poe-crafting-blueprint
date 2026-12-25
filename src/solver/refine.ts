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
const Z99 = 2.576;
const PILOT_TRIALS = 1000;
const MIN_TRIALS = 2000;
const MAX_STEPS = 1e7;

export interface RefineOptions {
  /** Count from a fresh base instead of the player's own item. */
  readonly fresh?: boolean;
  readonly seed?: number;
  readonly budgetMs?: number;
}

/** Null when the simulation leaves the graph or a trial never ends, so that nothing misleading is shown. */
export function refineSteps(graph: MdpGraph, sol: SolverSolution, opts: RefineOptions = {}): RefinedCount | null {
  const { fresh = false, seed = 20261225, budgetMs = Infinity } = opts;
  const until = performance.now() + budgetMs;
  let batch = 0;
  const run = (trials: number) =>
    runConcreteMonteCarlo(graph.ctx, graph, sol.policyNames, sol.stepV[fresh ? 0 : graph.startId], {
      trials,
      seed: seed + 7919 * batch++,
      maxStepsPerTrial: MAX_STEPS,
      fresh,
      values: sol.stepV,
    });
  /** Trials for the wanted error, with some to spare because the spread is itself an estimate. */
  const needed = (mean: number, variance: number) => Math.ceil(1.1 * variance * (Z99 / (REFINE_ERROR * mean)) ** 2);

  // The pilot only says how many trials are needed. Counting it too would favour lucky pilots.
  const pilot = run(PILOT_TRIALS);
  if (pilot.missingPolicyHits + pilot.timeoutCount > 0) return null;
  const chunk = Math.max(200, Math.floor((PILOT_TRIALS * 1000) / Math.max(1, pilot.elapsedMs)));
  let goal = Math.max(MIN_TRIALS, needed(pilot.sample.mean, pilot.sample.variance));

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
    const error = (Z99 * Math.sqrt(variance / trials)) / steps;
    if (trials >= goal) {
      if (error <= REFINE_ERROR) return { steps, error, trials, settled: true };
      goal = Math.max(trials + MIN_TRIALS, needed(steps, variance));
    }
    if (performance.now() > until) return { steps, error, trials, settled: false };
  }
}
