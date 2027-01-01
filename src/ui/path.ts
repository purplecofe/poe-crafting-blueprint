import type { RouteMap, RouteOutcome, RouteSituation } from '../solver/routeMap';

export interface PathStep {
  readonly situation: RouteSituation;
  /** The outcome the path goes on with; null when every way on leads back to a step already on it. */
  readonly chosen: RouteOutcome | null;
}

/** Outcomes picked by the player, by the situation they belong to. */
export type PathPicks = Readonly<Record<string, string>>;

/** From every situation, the outcome that starts the likeliest way to finish without starting over. */
function likeliestWayOn(situations: ReadonlyMap<string, RouteSituation>): Map<string, RouteOutcome> {
  const into = new Map<string, { from: string; outcome: RouteOutcome }[]>();
  const open: { id: string; odds: number; outcome: RouteOutcome }[] = [];
  for (const s of situations.values()) {
    for (const outcome of s.outcomes) {
      if (outcome.kind === 'goal') open.push({ id: s.id, odds: outcome.prob, outcome });
      if (outcome.kind !== 'next' || !outcome.nextSituationId) continue;
      const list = into.get(outcome.nextSituationId) ?? [];
      list.push({ from: s.id, outcome });
      into.set(outcome.nextSituationId, list);
    }
  }
  const best = new Map<string, RouteOutcome>();
  // Dijkstra back from the finished item. Odds only shrink along the way, so the first time a situation comes up is its best.
  while (open.length > 0) {
    let top = 0;
    for (let i = 1; i < open.length; i++) if (open[i].odds > open[top].odds) top = i;
    const [{ id, odds, outcome }] = open.splice(top, 1);
    if (best.has(id)) continue;
    best.set(id, outcome);
    for (const e of into.get(id) ?? []) if (!best.has(e.from)) open.push({ id: e.from, odds: odds * e.outcome.prob, outcome: e.outcome });
  }
  return best;
}

const waysOn = new WeakMap<RouteMap, { situations: ReadonlyMap<string, RouteSituation>; best: ReadonlyMap<string, RouteOutcome> }>();

/** One way through the route: the player's picks, and the likeliest way to finish where there are none. */
export function pathThrough(route: RouteMap, picks: PathPicks): PathStep[] {
  let known = waysOn.get(route);
  if (!known) {
    const situations = new Map(route.steps.flatMap((s) => s.situations.map((x) => [x.id, x] as const)));
    known = { situations, best: likeliestWayOn(situations) };
    waysOn.set(route, known);
  }
  const { situations, best } = known;
  const path: PathStep[] = [];
  const seen = new Set<string>();
  let id: string | null = route.startSituationId ?? route.steps[0]?.situations[0]?.id ?? null;
  while (id) {
    const situation: RouteSituation | undefined = situations.get(id);
    if (!situation) break;
    seen.add(id);
    const goesOn = (o: RouteOutcome | undefined) =>
      o && (o.kind === 'goal' || (o.kind === 'next' && o.nextSituationId !== null && !seen.has(o.nextSituationId))) ? o : null;
    const chosen: RouteOutcome | null = goesOn(situation.outcomes.find((o) => o.id === picks[situation.id])) ?? goesOn(best.get(id));
    path.push({ situation, chosen });
    id = chosen?.kind === 'next' ? chosen.nextSituationId : null;
  }
  return path;
}
