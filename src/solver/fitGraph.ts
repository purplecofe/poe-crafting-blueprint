import { errorDetail } from '../errors';
import type { CraftingGoal, ResolvedWeaponPool } from '../data/types';
import { FORGET_AFTER, resolveGoalContext } from '../rules/transitionEngine';
import { buildMdpGraph, MAX_STATES, type MdpGraph } from './mdpGraph';

/**
 * Building takes up to about two thirds of a solve, so a graph not built by now would probably miss the page's 30
 * second limit. Only counts while there is a smaller graph to try instead.
 */
const BUILD_BUDGET_MS = 12_000;

const WHITTLING = 'omen_whittling';

export interface FittedGraph {
  readonly graph: MdpGraph;
  /** Omen of Whittling was left out of the route to make the goal fit, although the player allows it. */
  readonly skippedWhittling: boolean;
}

interface FitOptions {
  readonly maxStates?: number;
  readonly budgetMs?: number;
  /** Called before the graph without Omen of Whittling is built. */
  readonly onSkipWhittling?: () => void;
}

/**
 * The most exact graph that fits. Two things can go, each for a route that is a little less exact:
 * - What is remembered of the player's own junk. The refined count still says what the route really costs.
 * - Omen of Whittling. Planning around it means telling low-level junk from the rest, which multiplies the states.
 */
export function fitGraph(pool: ResolvedWeaponPool, goal: CraftingGoal, opts: FitOptions = {}): FittedGraph {
  const { maxStates = MAX_STATES, budgetMs = BUILD_BUDGET_MS, onSkipWhittling } = opts;
  const build = (g: CraftingGoal, forgetAfter: number, ms: number) => {
    const ctx = resolveGoalContext(pool, g, forgetAfter);
    return buildMdpGraph(ctx, maxStates, ms);
  };
  const { trackLow } = resolveGoalContext(pool, goal, 0);
  // A Rare start has 90 seconds and its own ways to shrink, so only the cap stops it.
  const budget = trackLow && !goal.rareStart ? budgetMs : Infinity;
  for (let forgetAfter = goal.rareStart ? FORGET_AFTER : 0; forgetAfter >= 0; forgetAfter--) {
    try {
      return { graph: build(goal, forgetAfter, budget), skippedWhittling: false };
    } catch (err) {
      const { code } = errorDetail(err);
      if (code !== 'tooManyStates' && code !== 'solveTimedOut') throw err;
      if (forgetAfter === 0 && !trackLow) throw err;
    }
  }
  onSkipWhittling?.();
  const without = { ...goal, disabledCurrencies: [...(goal.disabledCurrencies ?? []), WHITTLING] };
  return { graph: build(without, 0, Infinity), skippedWhittling: true };
}
