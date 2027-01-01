import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costModelFor, hoursOf, type PlanMode } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type CraftingGoal, type PriceSnapshot } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { solvePolicy } from '../src/solver/solveRoute';
import { startValues, type StartValue } from '../src/solver/startValues';
import { dataset, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from './fixtures';

const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));

function solve(fixture: GoalFixture, mode: PlanMode, basePrice = 1, own: Partial<CraftingGoal> = {}) {
  const pool = resolveWeaponPool(dataset, fixture.baseId, fixture.ilvl, DEFAULT_COMMUNITY_OVERLAY, fixture.runes);
  const goal: CraftingGoal = {
    ...fixture, ...own, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0,
    ...(mode === 'steps' ? {} : { costModel: costModelFor(mode, snapshot, basePrice) }),
  };
  const graph = buildMdpGraph(resolveGoalContext(pool, goal));
  return { graph, sol: solvePolicy(graph) };
}

const ring: GoalFixture = {
  id: 'ring_pool', title: '', description: '', baseId: 'Metadata/Items/Rings/FourRing5', ilvl: 82,
  targets: [
    { id: 'life', label: 'life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 46 },
    { id: 'rarity', label: 'rarity', side: 'P', isDesecrated: false, group: 'ItemFoundRarityIncreasePrefix', minReq: 29 },
    { id: 'res', label: 'res', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 48, pool: { id: 'any_res', count: 2 } },
  ],
};
const bow3: GoalFixture = { ...TEST_GOALS[0], targets: TEST_GOALS[0].targets.slice(0, 3) };
const ruby: GoalFixture = { id: 'ruby', title: '', description: '', baseId: TIMELOST_RUBY, ilvl: 82, targets: TIMELOST_RUBY_TARGETS };
const ownOf = (start: { rarity: 1 | 2; modIds: readonly string[] }): Partial<CraftingGoal> =>
  start.rarity === 1 ? { magicStart: { modIds: start.modIds } } : { rareStart: { modIds: start.modIds } };

const worth = ({ value }: StartValue) => {
  if (value.mode !== 'cost') throw new Error('no money');
  return value;
};
const uses = ({ value }: StartValue) => (value.mode === 'steps' ? value.uses : NaN);

/** A few of the list spread over it, because each takes a solve of its own. */
const sample = <T>(list: readonly T[]): T[] => [...new Set([0, list.length - 1])].map((i) => list[i]);

describe('what a start with some of the targets is worth', () => {
  for (const fixture of [bow3, ring, ruby]) {
    it(`${fixture.id}: at the listed price, that start and a fresh base cost the same`, () => {
      const fresh = solve(fixture, 'balanced');
      const list = startValues(fresh.graph, fresh.sol);
      expect(list.length).toBeGreaterThan(1);
      const { timeValue = 0 } = costModelFor('balanced', snapshot, 1);
      for (const start of sample(list)) {
        const { money, hours } = worth(start);
        const label = start.modIds.join('+');
        // Where money and time tie together, at the price that pays for the time too.
        const price = money + hours * timeValue;
        const own = solve(fixture, 'balanced', price, ownOf(start));
        expect((own.sol.V[0] + price + timeValue * hoursOf(0, 1)) / fresh.sol.V[0], label).toBeCloseTo(1, 3);
        // At the price the player is told, the whole route costs no more money than from a fresh base.
        const told = solve(fixture, 'balanced', money, ownOf(start));
        expect((told.sol.expectedCost + money) / fresh.sol.expectedCost, label).toBeLessThan(1.02);
      }
    }, 180_000);
  }

  it('the listed uses are those of a route from that item', () => {
    const fresh = solve(ring, 'steps');
    const list = startValues(fresh.graph, fresh.sol, Infinity);
    expect(new Set(list.map((s) => `${s.rarity}${s.targets.length}`))).toEqual(new Set(['11', '12', '23']));
    for (const start of sample(list)) {
      const own = solve(ring, 'steps', 1, ownOf(start));
      expect(uses(start) / own.sol.expectedSteps, start.modIds.join('+')).toBeCloseTo(1, 3);
    }
  }, 180_000);

  it('leaves out starts that cost more than they save', () => {
    const fresh = solve(ring, 'balanced', 1);
    const dear = solve(ring, 'balanced', 50);
    const values = startValues(fresh.graph, fresh.sol);
    for (const s of startValues(dear.graph, dear.sol)) expect(worth(s).money).toBeGreaterThan(50);
    expect(values.every((s) => worth(s).money > 1)).toBe(true);
  }, 180_000);

  it('lists nothing for a player who has an item, or when one modifier is all there is', () => {
    const own = solve(bow3, 'balanced', 1, { magicStart: { modIds: ['LocalIncreasedPhysicalDamagePercent7'] } });
    expect(startValues(own.graph, own.sol)).toEqual([]);
    const one = solve({ ...bow3, targets: bow3.targets.slice(0, 1) }, 'balanced');
    expect(startValues(one.graph, one.sol)).toEqual([]);
  }, 180_000);
});
