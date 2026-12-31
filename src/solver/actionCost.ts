import { expectedPoolSymEssenceCost } from '../data/prices';
import { hoursOf, isReforgeAction } from '../data/effort';
import { getPoolCounts } from '../data/pools';
import type { CostModel } from '../data/types';
import { AppError } from '../errors';
import { parseAction } from '../rules/mechanicsRegistry';
import type { MdpGraph } from './mdpGraph';
import { actionMaterials } from './routeMap';

export type ActionCostFn = (stateId: number, actionIdx: number) => number;

/** Whether the action takes a fresh base, which is paid for here rather than when the old one is thrown away. */
const takesBase = (s: number, name: string) => s === 0 && /^NEW_(MAGIC_)?BASE/.test(name);

/**
 * Money per (state, action): consumables, plus `basePrice` for a fresh base.
 * The base and its Warping Runes are charged at state 0's start action (all orb tiers of
 * `NEW_BASE_TRANSMUTE` plus `NEW_MAGIC_BASE`), so white starts pay on entry and every restart,
 * while Magic/Rare starts only pay when restarting.
 */
export function buildActionCostFn(graph: MdpGraph, costModel?: CostModel): ActionCostFn {
  if (!costModel || costModel.mode === 'steps') {
    return (s, a) => (graph.actionsByState[s][a].isRestart ? 0 : 1);
  }
  const { prices, basePrice = 0 } = costModel;
  const { ctx } = graph;
  const requirePrice = (name: string): number => {
    const p = prices[name];
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) {
      throw new AppError({ code: 'missingPrice', item: name });
    }
    return p;
  };
  const freshCost = ctx.pool.runes.reduce((sum, r) => sum + requirePrice(r.name), basePrice);

  const cache: Float64Array[] = new Array(graph.numStates);
  for (let s = 0; s < graph.numStates; s++) {
    const acts = graph.actionsByState[s];
    const row = new Float64Array(acts.length);
    const st = graph.states[s];
    for (let a = 0; a < acts.length; a++) {
      const act = acts[a];
      if (act.isRestart) {
        row[a] = 0;
        continue;
      }
      if (act.name === 'NEW_MAGIC_BASE') {
        row[a] = takesBase(s, act.name) ? freshCost : 0;
        continue;
      }
      const parsed = parseAction(act.name);
      let sum = 0;
      if (parsed.baseKey === 'ESSENCE_REGAL' && parsed.extraSlot === 0 && ctx.targets[parsed.targetIdx]?.pool) {
        const pool = ctx.targets[parsed.targetIdx].pool!;
        const pc = getPoolCounts(st.poolBits, pool.poolIdx);
        sum = expectedPoolSymEssenceCost(pool, pc.symHave + pc.symBlk, prices);
        if (!Number.isFinite(sum)) throw new AppError({ code: 'missingPrice', item: pool.symEssences[0]?.name ?? 'Essence' });
      } else {
        for (const m of actionMaterials(act.name, st, ctx)) {
          sum += requirePrice(m.name);
        }
      }
      if (takesBase(s, act.name)) sum += freshCost;
      row[a] = sum;
    }
    cache[s] = row;
  }
  return (s, a) => cache[s][a];
}

/** What cost mode minimizes: `money` plus the player's time. */
export function withTime(graph: MdpGraph, money: ActionCostFn, { timeValue = 0 }: CostModel): ActionCostFn {
  const use = timeValue * hoursOf(1, 0);
  const reforge = timeValue * hoursOf(1, 0, 1);
  const base = timeValue * hoursOf(0, 1);
  return (s, a) => {
    const { isRestart, name } = graph.actionsByState[s][a];
    return isRestart ? 0 : money(s, a) + (isReforgeAction(name) ? reforge : use) + (takesBase(s, name) ? base : 0);
  };
}
