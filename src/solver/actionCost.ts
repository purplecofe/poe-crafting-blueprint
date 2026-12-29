import { expectedPoolSymEssenceCost } from '../data/prices';
import { getPoolCounts } from '../data/pools';
import type { CostModel } from '../data/types';
import { AppError } from '../errors';
import { parseAction } from '../rules/mechanicsRegistry';
import type { MdpGraph } from './mdpGraph';
import { actionMaterials } from './routeMap';

export type ActionCostFn = (stateId: number, actionIdx: number) => number;

/**
 * Per-(state, action) consumable cost function excluding base item cost.
 * Warping Runes are charged once per fresh base at state 0's start action (all orb tiers of
 * `NEW_BASE_TRANSMUTE` plus `NEW_MAGIC_BASE`), so white starts pay on entry and every restart,
 * while Magic/Rare starts only pay when restarting.
 */
export function buildActionCostFn(graph: MdpGraph, costModel?: CostModel): ActionCostFn {
  if (!costModel || costModel.mode === 'steps') {
    return (s, a) => (graph.actionsByState[s][a].isRestart ? 0 : 1);
  }
  const { prices } = costModel;
  const { ctx } = graph;
  const requirePrice = (name: string): number => {
    const p = prices[name];
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) {
      throw new AppError({ code: 'missingPrice', item: name });
    }
    return p;
  };
  const runeCost = ctx.pool.runes.reduce((sum, r) => sum + requirePrice(r.name), 0);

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
        row[a] = s === 0 ? runeCost : 0;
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
      if (s === 0 && parsed.baseKey === 'NEW_BASE_TRANSMUTE') {
        sum += runeCost;
      }
      row[a] = sum;
    }
    cache[s] = row;
  }
  return (s, a) => cache[s][a];
}
