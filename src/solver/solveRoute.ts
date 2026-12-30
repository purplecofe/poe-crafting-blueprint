import { buildActionCostFn, withTime, type ActionCostFn } from './actionCost';
import { solveMdp, type SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { extractRouteMap, type RouteMap } from './routeMap';

interface Pricing {
  /** Money only. */
  readonly moneyOf: ActionCostFn;
  /** Money and the player's time, which is what the policy minimizes. */
  readonly costOf: ActionCostFn;
}

/** Pricing every action of a big graph is slow, and both solving and laying out the route need it. */
const pricings = new WeakMap<MdpGraph, Pricing>();

/** Null when the goal counts uses. */
function pricingOf(graph: MdpGraph): Pricing | null {
  const { costModel } = graph.ctx.goal;
  if (costModel?.mode !== 'cost') return null;
  let pricing = pricings.get(graph);
  if (!pricing) {
    const moneyOf = buildActionCostFn(graph, costModel);
    pricing = { moneyOf, costOf: withTime(graph, moneyOf, costModel) };
    pricings.set(graph, pricing);
  }
  return pricing;
}

/** The best policy for what `graph.ctx.goal` asks to minimize. The options only decide where the search starts. */
export function solvePolicy(graph: MdpGraph, start: { warmPolicy?: Int32Array; guess?: Float64Array } = {}): SolverSolution {
  const { restartPenalty } = graph.ctx.goal;
  const pricing = pricingOf(graph);
  return solveMdp(graph, { restartPenalty, ...start, ...(pricing ? { ...pricing, mode: 'cost' } : {}) });
}

/** The route that a policy from `solvePolicy` makes. */
export function routeOf(graph: MdpGraph, sol: SolverSolution): RouteMap {
  const pricing = pricingOf(graph);
  return pricing ? extractRouteMap(graph, sol, graph.startId, pricing.costOf, pricing.moneyOf) : extractRouteMap(graph, sol);
}
