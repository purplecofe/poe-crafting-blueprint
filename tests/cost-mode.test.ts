import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type CostModel, type CraftingGoal, type PriceBook } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { listPriceableMaterials } from '../src/rules/mechanicsRegistry';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { buildActionCostFn } from '../src/solver/actionCost';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph, type MdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractRouteMap } from '../src/solver/routeMap';
import { kindsFor, toTarget } from '../src/ui/affixes';
import { planFromHash } from '../src/ui/planLink';
import { dataset, JUNK_HEAVY_GOALS, SHIFTED_LIMIT_GOALS, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS } from './fixtures';

const ALL_MATERIALS = listPriceableMaterials(dataset.runes);

const BASE_PRICES: Record<string, number> = Object.fromEntries(ALL_MATERIALS.map((m) => [m.name, 10]));
const REALISTIC_PRICES: PriceBook = {
  ...BASE_PRICES,
  'Orb of Transmutation': 0.25,
  'Greater Orb of Transmutation': 2,
  'Perfect Orb of Transmutation': 15,
  'Orb of Augmentation': 0.27,
  'Greater Orb of Augmentation': 2,
  'Perfect Orb of Augmentation': 15,
  'Regal Orb': 0.9,
  'Greater Regal Orb': 4,
  'Perfect Regal Orb': 40,
  'Exalted Orb': 1,
  'Greater Exalted Orb': 5.2,
  'Perfect Exalted Orb': 960,
  'Chaos Orb': 20.5,
  'Greater Chaos Orb': 80,
  'Perfect Chaos Orb': 500,
  'Orb of Annulment': 153,
  'Fracturing Orb': 1558,
  'Omen of Greater Exaltation': 40,
  'Omen of Sinistral Exaltation': 20,
  'Omen of Dextral Exaltation': 20,
  'Omen of Whittling': 2150,
  'Omen of Sinistral Erasure': 300,
  'Omen of Dextral Erasure': 300,
  'Omen of Sinistral Annulment': 250,
  'Omen of Dextral Annulment': 250,
  'Omen of Light': 6480,
  'Omen of Sinistral Crystallisation': 300,
  'Omen of Dextral Crystallisation': 300,
  'Omen of Sinistral Necromancy': 112,
  'Omen of Dextral Necromancy': 112,
  'Omen of Abyssal Echoes': 180,
  'Omen of the Sovereign': 1,
  'Omen of the Liege': 140,
  'Omen of the Blackblooded': 110,
  'Ancient Jawbone': 2468,
  'Ancient Rib': 1800,
  'Ancient Collarbone': 2200,
  'Preserved Cranium': 112,
  'Sovereign Iron': 2400,
  "Serle's Triumph": 360,
  'Greater Essence of Abrasion': 45,
  'Essence of Abrasion': 6,
  'Greater Essence of the Body': 32,
  'Essence of the Body': 5,
  'Greater Essence of Insulation': 5,
  'Essence of Insulation': 3,
  'Greater Essence of Thawing': 15,
  'Essence of Thawing': 3,
  'Greater Essence of Grounding': 45,
  'Essence of Grounding': 10,
  'Perfect Essence of Battle': 400,
  'Perfect Essence of the Mind': 140,
  'Perfect Essence of Opulence': 110,
};

const EXTREME_PRICES: PriceBook = {
  ...REALISTIC_PRICES,
  'Orb of Transmutation': 0.005,
  'Orb of Augmentation': 0.005,
  'Omen of Whittling': 2000,
  'Omen of Light': 2000,
};

const scalePrices = (prices: PriceBook, factor: number): PriceBook =>
  Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, v * factor]));

function lowerBoundCost(graph: MdpGraph, V: Float64Array, costOf: (s: number, a: number) => number): number {
  let r = 0;
  for (let s = 0; s < graph.numStates; s++) {
    for (const act of graph.actionsByState[s]) {
      if (act.isRestart) r = Math.max(r, V[s] - V[0]);
    }
  }
  let eps = 0;
  for (let s = 0; s < graph.numStates; s++) {
    if (graph.isGoal[s]) continue;
    const acts = graph.actionsByState[s];
    for (let a = 0; a < acts.length; a++) {
      const act = acts[a];
      if (act.isRestart) continue;
      const c = costOf(s, a);
      let selfP = 0;
      let nextV = 0;
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        if (t === s) selfP += act.probs[i];
        else nextV += act.probs[i] * V[t];
      }
      const move = 1 - selfP;
      if (move <= 1e-12) continue;
      const deficit = move * V[s] - nextV + (s === 0 ? move * r : 0);
      if (c > 0) eps = Math.max(eps, deficit / c - 1);
      else if (deficit > 1e-9) return 0;
    }
  }
  return V[0] / (1 + eps);
}

function solveWithCost(goal: CraftingGoal, prices: PriceBook) {
  const costModel: CostModel = { mode: 'cost', prices };
  const fullGoal: CraftingGoal = { ...goal, costModel };
  const pool = resolveWeaponPool(dataset, fullGoal.baseId, fullGoal.ilvl, DEFAULT_COMMUNITY_OVERLAY, fullGoal.runes);
  const ctx = resolveGoalContext(pool, fullGoal);
  const graph = buildMdpGraph(ctx);
  const costOf = buildActionCostFn(graph, costModel);
  const sol = solveMdp(graph, { restartPenalty: 0, costOf, mode: 'cost' });
  return { ctx, graph, costOf, sol, fullGoal };
}

describe('cost mode solver, conservation, essences and independent MC', () => {
  it('reproduces Steps Mode identically when every non-restart action costs 1', () => {
    for (const fixture of [...TEST_GOALS, ...SHIFTED_LIMIT_GOALS, JUNK_HEAVY_GOALS[0]]) {
      const goal: CraftingGoal = { ...fixture, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
      const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
      const graph = buildMdpGraph(resolveGoalContext(pool, goal));
      const stepsSol = solveMdp(graph);
      const costSol = solveMdp(graph, { costOf: buildActionCostFn(graph, undefined), mode: 'steps' });
      expect(costSol.policy).toEqual(stepsSol.policy);
      expect(Math.abs(costSol.expectedSteps / stepsSol.expectedSteps - 1)).toBeLessThan(1e-12);
    }
  });

  it('converges across realistic, extreme, Divine-scaled and hard goals including rune charging and free Magic jewels', () => {
    const halfMin = (() => {
      const { plan } = planFromHash(
        dataset,
        '#base=Items/Rings/FourRingB1&ilvl=86&mods=essence:Perfect+Essence+of+the+Mind,ColdResist8,LifeRegeneration7,ItemFoundRarityIncreasePrefix3,ColdDamagePercent6,LifeLeech3&off=desecration&orb=normal'
      );
      const kinds = kindsFor(dataset, plan.base!.id, plan.ilvl);
      return {
        id: 'hard_half_min',
        title: '',
        description: '',
        baseId: plan.base!.id,
        ilvl: plan.ilvl,
        targets: plan.picks.map((p) => toTarget(kinds.find((k) => k.key === p.key)!, p.minReq)),
        enabledMechanisms: plan.mechs,
        restartPenalty: 0,
        maxOrbTier: plan.orbTier,
      } satisfies CraftingGoal;
    })();

    const rubyPool = resolveWeaponPool(dataset, TIMELOST_RUBY, 82, DEFAULT_COMMUNITY_OVERLAY);
    const jewel1P1S: CraftingGoal = {
      id: 'jewel_1p_1s',
      title: '',
      description: '',
      baseId: TIMELOST_RUBY,
      ilvl: 82,
      targets: [
        { id: 'p', label: 'p', side: 'P', isDesecrated: false, group: rubyPool.prefixes[0].primaryGroup, modId: rubyPool.prefixes[0].id, minReq: 1 },
        { id: 's', label: 's', side: 'S', isDesecrated: false, group: rubyPool.suffixes[0].primaryGroup, modId: rubyPool.suffixes[0].id, minReq: 1 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    };

    const bowWithRune: CraftingGoal = {
      ...TEST_GOALS[0],
      targets: TEST_GOALS[0].targets.slice(0, 3),
      runes: ['serle'],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    };

    const cases: { goal: CraftingGoal; prices: PriceBook }[] = [
      ...TEST_GOALS.map((g) => ({ goal: { ...g, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 }, prices: REALISTIC_PRICES })),
      { goal: { ...TEST_GOALS[2], enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 }, prices: EXTREME_PRICES },
      { goal: halfMin, prices: REALISTIC_PRICES },
      { goal: jewel1P1S, prices: REALISTIC_PRICES },
      { goal: { id: 'ruby_3', title: '', description: '', baseId: TIMELOST_RUBY, ilvl: 82, targets: TIMELOST_RUBY_TARGETS, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 }, prices: REALISTIC_PRICES },
      { goal: bowWithRune, prices: REALISTIC_PRICES },
    ];

    for (const { goal, prices } of cases) {
      const { graph, costOf, sol } = solveWithCost(goal, prices);
      const lb = lowerBoundCost(graph, sol.V, costOf);
      expect(sol.converged, goal.id).toBe(true);
      expect(sol.nanCount, goal.id).toBe(0);
      expect(sol.expectedCost, goal.id).toBeGreaterThan(0);
      expect(sol.expectedCost / lb - 1, goal.id).toBeLessThan(1.1e-3);

      const route = extractRouteMap(graph, sol, graph.startId, costOf);
      expect(route.mode).toBe('cost');
      const shopSum = route.shopping.reduce((sum, item) => sum + item.count * prices[item.name], 0);
      expect(shopSum / sol.expectedCost, `${goal.id} shopping conservation`).toBeCloseTo(1, 5);
    }

    // Scale invariance: prices / 360 (Divine denomination) yields identical objective * 360.
    const ex = solveWithCost(bowWithRune, REALISTIC_PRICES).sol;
    const div = solveWithCost(bowWithRune, scalePrices(REALISTIC_PRICES, 1 / 360)).sol;
    expect((div.expectedCost * 360) / ex.expectedCost).toBeCloseTo(1, 5);
    expect(div.outerIters).toBe(ex.outerIters);
  }, 180000);

  it('picks the cheapest qualifying essence without growing the state graph and handles flexible pool essences', () => {
    const midTier: CraftingGoal = {
      id: 'amulet_mid',
      title: '',
      description: '',
      baseId: 'Metadata/Items/Amulets/FourAmulet1',
      ilvl: 82,
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 24 },
        { id: 'fire', label: 'Fire', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 20 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    };
    const pool = resolveWeaponPool(dataset, midTier.baseId, midTier.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const strongCtx = resolveGoalContext(pool, midTier);
    const strongGraph = buildMdpGraph(strongCtx);
    const cheapRes = solveWithCost(midTier, REALISTIC_PRICES);
    expect(cheapRes.graph.numStates).toBe(strongGraph.numStates);
    expect(cheapRes.ctx.targets[0].essence?.name).toBe('Essence of the Body');

    const anyRes: CraftingGoal = {
      id: 'ring_any_res_2',
      title: '',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRing1',
      ilvl: 82,
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'res', label: 'AnyRes2', side: 'S', isDesecrated: false, group: 'pool:any_res', minReq: 60, pool: { id: 'any_res', count: 2, includeChaos: false } },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    };
    const res = solveWithCost(anyRes, REALISTIC_PRICES);
    expect(res.sol.converged).toBe(true);
    const route = extractRouteMap(res.graph, res.sol, res.graph.startId, res.costOf);
    const shopSum = route.shopping.reduce((sum, item) => sum + item.count * REALISTIC_PRICES[item.name], 0);
    expect(shopSum / res.sol.expectedCost).toBeCloseTo(1, 5);
    expect(route.shopping.some((m) => m.name === 'Greater Essence of Insulation')).toBe(true);

    // Independent concrete MC cross-check on any_res + cost model
    const mc = runConcreteMonteCarlo(res.ctx, res.graph, res.sol.policyNames, res.sol.expectedCost, {
      trials: 500,
      seed: 20261229,
      values: res.sol.V,
      costModel: res.fullGoal.costModel,
    });
    expect(mc.missingPolicyHits).toBe(0);
    expect(mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(2);
  }, 60000);

  it('warm-starts to the same optimal objective on price tweaks', () => {
    const goal: CraftingGoal = { ...TEST_GOALS[0], enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
    const { graph, sol: orig } = solveWithCost(goal, REALISTIC_PRICES);
    const tweaked: PriceBook = { ...REALISTIC_PRICES, 'Omen of Whittling': 1200, 'Fracturing Orb': 900 };
    const costOf2 = buildActionCostFn(graph, { mode: 'cost', prices: tweaked });
    const cold = solveMdp(graph, { costOf: costOf2, mode: 'cost' });
    const warm = solveMdp(graph, { costOf: costOf2, mode: 'cost', warmPolicy: orig.policy });
    expect(warm.converged).toBe(true);
    expect(Math.abs(warm.expectedCost / cold.expectedCost - 1)).toBeLessThan(1e-3);
    expect(warm.outerIters).toBeLessThanOrEqual(cold.outerIters);
  }, 30000);

  it('cross-checks lightning_wand_5 concrete MC cost against solver expectedCost', () => {
    const goal: CraftingGoal = { ...TEST_GOALS[1], enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
    const { ctx, graph, sol, fullGoal } = solveWithCost(goal, REALISTIC_PRICES);
    const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.expectedCost, {
      trials: 200,
      seed: 20261229,
      values: sol.V,
      costModel: fullGoal.costModel,
    });
    expect(mc.missingPolicyHits).toBe(0);
    expect(mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(5);
  }, 60000);
});
