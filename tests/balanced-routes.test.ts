import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costModelFor, DEFAULT_BASE_PRICE, type PlanMode } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type CostModel, type CraftingTargetSpec, type PriceSnapshot } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { refineSteps } from '../src/solver/refine';
import { hoursOfRoute } from '../src/solver/routeMap';
import { extractRouteMap } from '../src/solver/routeMap';
import { solvePolicy } from '../src/solver/solveRoute';
import { dataset, SHIFTED_LIMIT_GOALS, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from './fixtures';

/*
 * Routes with prices must stay ones a player would follow. Counting only money once gave a four-modifier bow that used
 * 45,583 white bases to save on currency. Prices are a fixed poe.ninja snapshot, so nothing here depends on the market.
 */
const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));
const DIVINE = snapshot.rates.exalted;

const target = (group: string, side: 'P' | 'S', minReq: number): CraftingTargetSpec => ({ id: group, label: group, side, group, minReq, isDesecrated: false });
const goal = (id: string, baseId: string, targets: readonly CraftingTargetSpec[]): GoalFixture => ({ id, title: '', description: '', baseId, ilvl: 82, targets });
const BOW = TEST_GOALS[0];
const EASY_BOW = goal('bow_easy_2', BOW.baseId, BOW.targets.slice(0, 2));
const JEWEL = goal('jewel_3', TIMELOST_RUBY, TIMELOST_RUBY_TARGETS);
const BOOTS = goal('boots_3', 'Metadata/Items/Armours/Boots/FourBootsStr6Endgame', [
  target('MovementVelocity', 'P', 82), target('FireResistance', 'S', 60), target('ChaosResistance', 'S', 30),
]);

function solveWith(fixture: GoalFixture, costModel?: CostModel) {
  const full = { ...fixture, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, ...(costModel ? { costModel } : {}) };
  const pool = resolveWeaponPool(dataset, full.baseId, full.ilvl, DEFAULT_COMMUNITY_OVERLAY);
  const graph = buildMdpGraph(resolveGoalContext(pool, full));
  const sol = solvePolicy(graph);
  const route = extractRouteMap(graph, sol);
  expect(sol.converged, fixture.id).toBe(true);
  return { graph, sol, route, hours: hoursOfRoute(route) };
}
const solved = new Map<string, ReturnType<typeof solveWith>>();
function inMode(fixture: GoalFixture, mode: PlanMode, basePrice = DEFAULT_BASE_PRICE) {
  const key = JSON.stringify([fixture, mode, basePrice]);
  const known = solved.get(key) ?? solveWith(fixture, mode === 'steps' ? undefined : costModelFor(mode, snapshot, basePrice));
  solved.set(key, known);
  return known;
}
const used = (r: ReturnType<typeof inMode>, name: string) => r.route.shopping.find((x) => x.name === name)?.count ?? 0;

describe('routes with prices', () => {
  // About twice what the route takes today, so ordinary rule changes pass and a return of free bases does not.
  it.each([
    { fixture: BOW, bases: 300, uses: 900 },
    { fixture: EASY_BOW, bases: 180, uses: 620 },
    { fixture: SHIFTED_LIMIT_GOALS[1], bases: 110, uses: 750 },
    { fixture: JEWEL, bases: 30, uses: 340 },
    { fixture: BOOTS, bases: 40, uses: 65 },
  ])('$fixture.id: Balanced does not burn bases or uses to save currency', ({ fixture, bases, uses }) => {
    const { route } = inMode(fixture, 'balanced');
    expect(route.bases).toBeLessThan(bases);
    expect(route.expectedSteps).toBeLessThan(uses);
    const spent = route.shopping.reduce((sum, x) => sum + x.count * costModelFor('balanced', snapshot, 1).prices[x.name], route.bases * DEFAULT_BASE_PRICE);
    expect(spent / route.expectedCost).toBeCloseTo(1, 4);
  }, 60_000);

  it('shows the problem when time is left out, so the limits above mean something', () => {
    const { timeValue: _, ...moneyOnly } = costModelFor('balanced', snapshot, 0);
    expect(solveWith(BOW, moneyOnly).route.bases).toBeGreaterThan(10_000);
  }, 60_000);

  it('uses Perfect orbs and Omens where they pay off, not by rule', () => {
    const bow = inMode(BOW, 'balanced');
    expect(used(bow, 'Perfect Orb of Transmutation')).toBeGreaterThan(0.99 * bow.route.bases);
    expect(bow.route.shopping.some((x) => x.name.startsWith('Omen of') && x.count >= 1)).toBe(true);
    // Perfect Exalted Orbs cost far more than Greater ones, so an easy bow has no use for many.
    expect(used(inMode(EASY_BOW, 'balanced'), 'Perfect Exalted Orb')).toBeLessThan(1);
  }, 60_000);

  it.each([BOW, EASY_BOW, JEWEL, BOOTS])('$id: each mode trades money for time in order', (fixture) => {
    const [thrifty, balanced, fast] = (['thrifty', 'balanced', 'fast'] as const).map((mode) => inMode(fixture, mode));
    // The solver stops within 0.1% of the best, so equal routes can differ by that much.
    for (const [a, b] of [[thrifty, balanced], [balanced, fast]]) {
      expect(a.route.expectedCost).toBeLessThanOrEqual(b.route.expectedCost * 1.005);
      expect(a.hours).toBeGreaterThanOrEqual(b.hours * 0.995);
    }
    expect(thrifty.route.expectedCost).toBeLessThan(fast.route.expectedCost);
    expect(inMode(fixture, 'steps').route.expectedSteps).toBeLessThanOrEqual(fast.route.expectedSteps * 1.001);
  }, 90_000);

  it('uses fewer bases when they cost more', () => {
    expect(inMode(BOW, 'thrifty', DIVINE).route.bases).toBeLessThan(0.7 * inMode(BOW, 'thrifty').route.bases);
  }, 60_000);

  it.each([BOW, JEWEL])('$id: concrete items agree on the money and the uses', (fixture) => {
    const basePrice = 25;
    const { graph, sol } = inMode(fixture, 'balanced', basePrice);
    const money = refineSteps(graph, sol, { budgetMs: 15_000 })!;
    expect(Math.abs(money.steps / sol.expectedCost - 1)).toBeLessThan(0.02 + money.error);
    const mc = runConcreteMonteCarlo(graph.ctx, graph, sol.policyNames, sol.expectedSteps, { trials: 3000, values: sol.stepV, seed: 20261229 });
    expect(mc.missingPolicyHits + mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(2);
  }, 90_000);

  it("pays for another of the player's own item at every restart, but not for the first", () => {
    const fixture = { ...BOW, magicStart: { modIds: ['LocalIncreasedPhysicalDamagePercent7'] } };
    const basePrice = 25;
    const { graph, sol, route } = inMode(fixture, 'balanced', basePrice);
    const { prices } = costModelFor('balanced', snapshot, basePrice);
    expect(route.ownRarity).toBe(1);
    expect(route.bases).toBeGreaterThan(0.1);
    const materials = route.shopping.reduce((sum, x) => sum + x.count * prices[x.name], 0);
    expect((materials + route.bases * basePrice) / route.expectedCost).toBeCloseTo(1, 4);
    const money = refineSteps(graph, sol, { budgetMs: 15_000 })!;
    expect(Math.abs(money.steps / sol.costV[0] - 1)).toBeLessThan(0.02 + money.error);
    expect(inMode(fixture, 'balanced', DIVINE).route.bases).toBeLessThan(route.bases);
  }, 60_000);
});
