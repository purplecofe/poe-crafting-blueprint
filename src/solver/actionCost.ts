import { expectedPoolSymEssenceCost } from '../data/prices';
import { hoursOf, isReforgeAction } from '../data/effort';
import { getPoolCounts } from '../data/pools';
import type { CostModel } from '../data/types';
import { AppError } from '../errors';
import { parseAction } from '../rules/mechanicsRegistry';
import type { CompiledAction, MdpGraph } from './mdpGraph';
import { actionMaterials } from './routeMap';

export type ActionCostFn = (stateId: number, actionIdx: number) => number;

/**
 * Whether the action takes a base that has to be paid for. A fresh one is paid for when it is first used, so the first
 * one counts too. The player already has the first of their own item, so there each restart pays for the next one.
 */
const takesBase = ({ ctx }: MdpGraph, s: number, act: CompiledAction) =>
  act.isRestart ? ctx.ownStart !== null : s === 0 && /^NEW_(MAGIC_)?BASE/.test(act.name);

/**
 * Money per (state, action): consumables, plus `basePrice` and the Warping Runes for each base (`takesBase`).
 * Every restart costs the same, which `solveMdp` relies on.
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
      if (act.isRestart || act.name === 'NEW_MAGIC_BASE') {
        row[a] = takesBase(graph, s, act) ? freshCost : 0;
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
      if (takesBase(graph, s, act)) sum += freshCost;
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
    const act = graph.actionsByState[s][a];
    const action = act.isRestart ? 0 : isReforgeAction(act.name) ? reforge : use;
    return money(s, a) + action + (takesBase(graph, s, act) ? base : 0);
  };
}
