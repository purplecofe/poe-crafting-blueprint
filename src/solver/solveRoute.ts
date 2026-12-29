import { buildActionCostFn, withTime } from './actionCost';
import { solveMdp, type SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';
import { extractRouteMap, type RouteMap } from './routeMap';

/** The best policy for what `graph.ctx.goal` asks to minimize, and the route it makes. */
export function solveRoute(graph: MdpGraph, warmPolicy?: Int32Array): { sol: SolverSolution; route: RouteMap } {
  const { restartPenalty, costModel } = graph.ctx.goal;
  if (costModel?.mode !== 'cost') {
    const sol = solveMdp(graph, { restartPenalty, warmPolicy });
    return { sol, route: extractRouteMap(graph, sol) };
  }
  const moneyOf = buildActionCostFn(graph, costModel);
  const costOf = withTime(graph, moneyOf, costModel);
  const sol = solveMdp(graph, { restartPenalty, costOf, moneyOf, mode: 'cost', warmPolicy });
  return { sol, route: extractRouteMap(graph, sol, graph.startId, costOf, moneyOf) };
}
