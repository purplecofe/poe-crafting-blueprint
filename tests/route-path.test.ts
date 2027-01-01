import { describe, expect, it } from 'vitest';
import { extractRouteMap, type RouteMap } from '../src/solver/routeMap';
import { pathThrough, type PathPicks } from '../src/ui/path';
import { RARE_GOALS, solveGoal, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS } from './fixtures';

const routes: readonly (readonly [string, RouteMap])[] = [
  TEST_GOALS[0],
  { id: 'ruby', title: '', description: '', baseId: TIMELOST_RUBY, ilvl: 82, targets: TIMELOST_RUBY_TARGETS },
  { ...RARE_GOALS[0].goal, id: 'rare' },
].map((goal) => {
  const { graph, sol } = solveGoal(goal);
  return [goal.id, extractRouteMap(graph, sol)] as const;
});

describe.each(routes)('one way through the route of %s', (_, route) => {
  const situations = new Map(route.steps.flatMap((s) => s.situations.map((x) => [x.id, x] as const)));
  const check = (picks: PathPicks) => {
    const path = pathThrough(route, picks);
    expect(path[0].situation.id).toBe(route.startSituationId);
    expect(new Set(path.map((p) => p.situation.id)).size).toBe(path.length);
    path.forEach(({ situation, chosen }, i) => {
      if (i < path.length - 1) expect(chosen!.nextSituationId).toBe(path[i + 1].situation.id);
      if (chosen) expect(situation.outcomes).toContain(chosen);
    });
    return path;
  };

  it('ends with the finished item when the player picks nothing', () => {
    expect(check({}).at(-1)!.chosen?.kind).toBe('goal');
  });

  it('keeps every pick that goes on, and never walks in a circle', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 300; round++) {
      let picks: PathPicks = {};
      for (let k = 0; k < 6; k++) {
        const path = check(picks);
        const at = Math.floor(rand() * path.length);
        const seen = new Set(path.slice(0, at + 1).map((p) => p.situation.id));
        const on = path[at].situation.outcomes.filter((o) => o.kind === 'next' && !seen.has(o.nextSituationId!));
        if (on.length === 0) continue;
        const pick = on[Math.floor(rand() * on.length)];
        picks = { ...picks, [path[at].situation.id]: pick.id };
        const next = check(picks);
        expect(next[at].chosen).toBe(pick);
        expect(next[at + 1].situation).toBe(situations.get(pick.nextSituationId!));
      }
    }
  });

  it('ignores picks that are not in this route', () => {
    expect(pathThrough(route, { nowhere: 'x', [route.startSituationId!]: 'gone' })).toEqual(pathThrough(route, {}));
  });
});
