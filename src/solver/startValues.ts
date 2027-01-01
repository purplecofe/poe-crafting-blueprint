import { hoursOf } from '../data/effort';
import { setPoolCounts, type PoolCounts } from '../data/pools';
import { canStartFromMagic, type LevelCState, type ResolvedTarget } from '../data/types';
import { startStateC, stateKeyC } from '../rules/transitionEngine';
import type { SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { solvePolicy } from './solveRoute';

/*
 * What an item that already has some of the targets is worth to a player who would otherwise start from a fresh base.
 *
 * With money, one solve prices them all. Say the route from a fresh base costs W, and from another item, whose every
 * restart buys one more like it at price p, it costs p + V. At the price where the two tie, a restart costs W either
 * way, so V is what the fresh route already pays from that item on, and p = W - V. What the solver minimizes counts
 * time too, so the player gets its two parts apart: the money that is saved, and the hours.
 */

/** An item with these targets and nothing else. */
export interface StartValue {
  readonly rarity: 1 | 2;
  /** Indexes of the targets it has. A flexible target counts as one of its interchangeable members. */
  readonly targets: readonly number[];
  readonly modIds: readonly string[];
  readonly value: StartWorth;
}

export type StartWorth =
  /** What one such item saves over a fresh base, its own price not counted: Exalted Orbs, and hours. */
  | { readonly mode: 'cost'; readonly money: number; readonly hours: number }
  /** Expected uses when every attempt starts from such an item. */
  | { readonly mode: 'steps'; readonly uses: number };

/** Solving again from every start takes this long at most; only whole groups of alike starts are listed. */
const STEPS_BUDGET_MS = 5_000;

/** Targets a Rare item in the list has; with fewer, a Magic one is easier to find. */
const RARE_TARGETS = 3;

const EMPTY_POOL: PoolCounts = { symHave: 0, symBlk: 0, extraHave: 0, extraBlk: 0, extra2Have: 0, extra2Blk: 0 };

interface Candidate extends Omit<StartValue, 'value'> {
  readonly id: number;
}

/** Every start worth listing that the graph knows, from the easiest to find. */
function candidatesOf({ ctx, keyToId }: MdpGraph): Candidate[] {
  const { targets, profile, need } = ctx;
  // Nothing else can be on an ordinary item that someone sells before it is crafted.
  const usable = targets.filter((t) => !t.isDesecrated && !t.isBloodmarked && t.matchingMods.some((m) => m.weight > 0));
  const out: Candidate[] = [];
  const add = (rarity: 1 | 2, list: readonly ResolvedTarget[]) => {
    const limits = rarity === 1 ? profile.magicLimits : profile.rareLimits;
    // More of a side than the finished item needs is nothing to pay for.
    if ((['P', 'S'] as const).some((side) => list.filter((t) => t.side === side).length > Math.min(limits[side], need[side]))) return;
    const state = list.reduce<LevelCState>(
      (st, t) =>
        t.pool ? { ...st, poolBits: setPoolCounts(st.poolBits, t.pool.poolIdx, { ...EMPTY_POOL, symHave: 1 }) } : { ...st, mask: st.mask | (1 << t.idx) },
      { ...startStateC(), rarity }
    );
    const id = keyToId.get(stateKeyC(state));
    if (id === undefined) return;
    const modIds = list.map((t) => weakestOf(t.pool ? t.pool.symMembers[0].matchingMods : t.matchingMods));
    out.push({ id, rarity, targets: list.map((t) => t.idx), modIds });
  };
  // With every target it needs there would be nothing left to make.
  const needed = need.P + need.S;
  if (canStartFromMagic(profile)) {
    if (needed > 1) usable.forEach((a) => add(1, [a]));
    if (needed > 2) usable.forEach((a, i) => usable.slice(i + 1).forEach((b) => add(1, [a, b])));
  }
  if (needed > RARE_TARGETS) {
    usable.forEach((a, i) =>
      usable.slice(i + 1).forEach((b, j) => usable.slice(i + j + 2).forEach((c) => add(2, [a, b, c])))
    );
  }
  return out;
}

const weakestOf = (mods: readonly { readonly id: string; readonly requiredLevel: number }[]) =>
  mods.reduce((a, b) => (b.requiredLevel < a.requiredLevel ? b : a)).id;

/**
 * The same graph with state `id` as the start that every restart goes back to. It trades places with the old start,
 * which nothing leads to any more.
 */
function startingAt(graph: MdpGraph, policy: Int32Array, id: number): { graph: MdpGraph; warmPolicy: Int32Array } {
  const swap = <T>(list: readonly T[]) => list.map((x, s) => (s === 0 ? list[id] : s === id ? list[0] : x));
  const own = graph.actionsByState[id];
  const actionsByState = swap(graph.actionsByState).map((acts, s) =>
    (s === 0 ? acts.filter((a) => !a.isRestart) : acts).map((a) =>
      a.isRestart || !a.targets.includes(id) ? a : { ...a, targets: a.targets.map((t) => (t === id ? 0 : t)) }
    )
  );
  const warmPolicy = Int32Array.from(swap(Array.from(policy)));
  warmPolicy[0] = Math.max(0, actionsByState[0].indexOf(actionsByState[0].find((a) => a.name === own[policy[id]].name)!));
  const states = swap(graph.states);
  const stateKeys = swap(graph.stateKeys);
  return {
    graph: { ...graph, states, stateKeys, keyToId: new Map(stateKeys.map((key, s) => [key, s])), isGoal: Uint8Array.from(swap(Array.from(graph.isGoal))), actionsByState },
    warmPolicy,
  };
}

/** Starts that beat a fresh base. None when the player already starts from an item of their own. */
export function startValues(graph: MdpGraph, sol: SolverSolution, budgetMs = STEPS_BUDGET_MS): StartValue[] {
  if (graph.ctx.ownStart || !sol.converged) return [];
  const candidates = candidatesOf(graph);
  // The policy is only known to be this close to the best, so smaller differences say nothing.
  const margin = Math.max(sol.gap, 1e-3) * sol.V[0];
  if (sol.mode === 'cost') {
    const { basePrice = 0, timeValue = 0 } = graph.ctx.goal.costModel!;
    const hoursFrom = (id: number) => (timeValue > 0 ? (sol.V[id] - sol.costV[id]) / timeValue : 0);
    return candidates.flatMap(({ id, ...start }) => {
      const money = sol.costV[0] - sol.costV[id];
      const hours = hoursFrom(0) - hoursFrom(id) - hoursOf(0, 1);
      // Also in money alone, or the player would have to take our price for their time.
      if (money + hours * timeValue <= basePrice + margin || money <= basePrice) return [];
      return [{ ...start, value: { mode: 'cost' as const, money, hours } }];
    });
  }
  const until = performance.now() + budgetMs;
  const out: StartValue[] = [];
  for (const group of groupsOf(candidates)) {
    const solved: StartValue[] = [];
    for (const { id, ...start } of group) {
      if (performance.now() > until) return out;
      const own = startingAt(graph, sol.policy, id);
      const { converged, expectedSteps } = solvePolicy(own.graph, { warmPolicy: own.warmPolicy });
      if (converged && expectedSteps < sol.V[0] - margin) solved.push({ ...start, value: { mode: 'steps', uses: expectedSteps } });
    }
    out.push(...solved);
  }
  return out;
}

/** Candidates with the same rarity and number of targets, in the order they came. */
function groupsOf(list: readonly Candidate[]): Candidate[][] {
  const groups = new Map<string, Candidate[]>();
  for (const c of list) {
    const key = `${c.rarity}|${c.targets.length}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()];
}
