import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costModelFor } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, profileOfBase, type CraftingGoal, type CraftingTargetSpec, type PriceSnapshot } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { desJunkCode, desJunkOf, fracBlockOf, isGoalStateC, resolveGoalContext } from '../src/rules/transitionEngine';
import { buildMdpGraph, type MdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractRouteMap } from '../src/solver/routeMap';
import { solvePolicy } from '../src/solver/solveRoute';
import { startValues } from '../src/solver/startValues';
import { clashWith, kindsFor, MAX_CANDIDATES, neededOf, pickingProfile, type AffixKind } from '../src/ui/affixes';
import { dataset } from './fixtures';
import { evaluate } from './policy-check';

/* More targets than the item needs: any of them will do. */

const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));
const RING = 'Metadata/Items/Rings/FourRing5';
const HELMET = 'Metadata/Items/Armours/Helmets/FourHelmetStrDex3Cruel';

const target = (side: 'P' | 'S', group: string, minReq: number): CraftingTargetSpec => ({ id: group, label: group, side, group, minReq, isDesecrated: false });
const LIFE = target('P', 'IncreasedLife', 46);
const MANA = target('P', 'IncreasedMana', 60);
const RARITY = target('P', 'ItemFoundRarityIncreasePrefix', 29);
const FIRE = target('S', 'FireResistance', 60);
const COLD = target('S', 'ColdResistance', 60);

function solve(baseId: string, targets: readonly CraftingTargetSpec[], more: Partial<CraftingGoal> = {}) {
  const pool = resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const goal: CraftingGoal = {
    id: 'any', title: '', description: '', baseId, ilvl: 82, targets, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, ...more,
  };
  const graph = buildMdpGraph(resolveGoalContext(pool, goal));
  return { graph, sol: solvePolicy(graph) };
}

/** Uses of a policy by the book, and on concrete items. */
function compare(graph: MdpGraph, policy: Int32Array, trials: number) {
  const { steps } = evaluate(graph, policy);
  const names = Array.from(policy, (a, s) => (graph.isGoal[s] ? 'GOAL' : graph.actionsByState[s][a].name));
  const mc = runConcreteMonteCarlo(graph.ctx, graph, names, steps, { trials, maxStepsPerTrial: 1e6 });
  expect(mc.missingPolicyHits + mc.timeoutCount).toBe(0);
  return { steps, mean: mc.sample.mean, ci: 2.576 * Math.sqrt(mc.sample.variance / trials) };
}

describe('candidates', () => {
  it('needing all of them is the same goal as before', () => {
    const targets = [LIFE, RARITY, FIRE];
    const plain = solve(RING, targets);
    const all = solve(RING, targets, { need: { P: 2, S: 1 } });
    expect(all.graph.stateKeys).toEqual(plain.graph.stateKeys);
    expect(Array.from(all.sol.V)).toEqual(Array.from(plain.sol.V));
  });

  it('any two of three prefixes and one of two suffixes cost less than every fixed choice', () => {
    const P = [LIFE, MANA, RARITY];
    const S = [FIRE, COLD];
    const costModel = costModelFor('balanced', snapshot, 1);
    const any = solve(RING, [...P, ...S], { need: { P: 2, S: 1 }, costModel });
    expect(any.sol.converged).toBe(true);
    for (const out of P) {
      for (const s of S) {
        const fixed = solve(RING, [...P.filter((t) => t !== out), s], { costModel });
        expect(any.sol.V[0]).toBeLessThan(fixed.sol.V[0]);
      }
    }
    const { steps, mean, ci } = compare(any.graph, any.sol.policy, 20_000);
    expect(steps / any.sol.stepV[0]).toBeCloseTo(1, 2);
    expect(Math.abs(mean - steps)).toBeLessThan(0.03 * steps + ci);
  }, 180_000);

  it('a low-level candidate does not spoil Omen of Whittling for the others', () => {
    const fixed = [
      target('P', 'BaseLocalDefencesAndLife', 78),
      target('P', 'DefencesPercent', 60),
    ];
    const best = solve(HELMET, fixed);
    const any = solve(HELMET, [...fixed, RARITY], { need: { P: 2, S: 0 } });
    expect(any.graph.ctx.whittleRefReq).toBe(best.graph.ctx.whittleRefReq);
    expect(any.sol.V[0]).toBeLessThanOrEqual(best.sol.V[0] * 1.001);
  }, 180_000);

  it('goes on when locked junk keeps out a target it can do without', () => {
    const { graph, sol } = solve(RING, [LIFE, RARITY, FIRE, COLD], { need: { P: 1, S: 1 } });
    const isLocked = (s: number) => fracBlockOf(graph.states[s].fracId) >= 0;
    const locked = graph.states.map((_, s) => s).filter(isLocked);
    expect(locked.length).toBeGreaterThan(0);
    expect(locked.every((s) => graph.isGoal[s] || graph.actionsByState[s].some((a) => !a.isRestart))).toBe(true);
    // The best route hardly ever gets there, so lock whenever it is possible, and then go on.
    const policy = Int32Array.from(sol.policy, (best, s) => {
      const actions = graph.actionsByState[s];
      const lock = actions.findIndex((a) => /^(FRACTURE|FORGEMARK)/.test(a.name));
      if (lock >= 0) return lock;
      const chaos = actions.findIndex((a) => a.name === 'CHAOS');
      return isLocked(s) && !graph.isGoal[s] && actions[best].isRestart && chaos >= 0 ? chaos : best;
    });
    const { steps, mean, ci } = compare(graph, policy, 20_000);
    expect(Math.abs(mean - steps)).toBeLessThan(0.03 * steps + ci);
  }, 180_000);

  it('locked junk still ends an item that needs every target of the side', () => {
    const pool = resolveWeaponPool(dataset, RING, 82, DEFAULT_COMMUNITY_OVERLAY);
    const goal = { id: 'x', title: '', description: '', baseId: RING, ilvl: 82, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
    const ends = (targets: readonly CraftingTargetSpec[], need: { P: number; S: number }) =>
      resolveGoalContext(pool, { ...goal, targets, need }).lockEnds;
    expect(ends([LIFE, RARITY, FIRE], { P: 1, S: 1 })).toEqual([false, false, true]);
    // Three needed on a side of three leave no room for the junk, however many candidates there are.
    const damage = ['FireDamage', 'ColdDamage'].map((g) => target('P', g, 1));
    expect(ends([LIFE, RARITY, ...damage], { P: 3, S: 0 })).toEqual([true, true, true, true]);
  });

  it('counts a flexible target up to what it asks for', () => {
    const res: CraftingTargetSpec = { ...target('S', 'FireResistance', 48), pool: { id: 'any_res', count: 1 } };
    const int = target('S', 'Intelligence', 55);
    const { graph, sol } = solve(RING, [LIFE, res, int], { need: { P: 1, S: 2 } });
    const done = graph.states.filter((st) => isGoalStateC(st, graph.ctx));
    expect(done.length).toBeGreaterThan(0);
    // Two resistances are still one of the two suffixes, so Intelligence has to be there.
    expect(done.every((st) => (st.mask & 4) !== 0)).toBe(true);
    const { steps, mean, ci } = compare(graph, sol.policy, 5_000);
    expect(Math.abs(mean - steps)).toBeLessThan(0.03 * steps + ci);
  }, 180_000);

  it('eight candidates: simulation and graph agree on every item', () => {
    const targets = [
      LIFE, MANA, RARITY, target('P', 'FireDamage', 65),
      FIRE, COLD, target('S', 'LightningResistance', 60), target('S', 'Intelligence', 55),
    ];
    const off = { ...ALL_MECHANISMS_ENABLED, omens: false, forgemark: false, bloodmark: false };
    const { graph, sol } = solve(RING, targets, { need: { P: 1, S: 2 }, enabledMechanisms: off });
    const { steps, mean, ci } = compare(graph, sol.policy, 10_000);
    expect(Math.abs(mean - steps)).toBeLessThan(0.03 * steps + ci);
    expect(extractRouteMap(graph, sol).expectedSteps).toBeCloseTo(steps, 0);
  }, 180_000);

  it('a start is worth what an independent solve from it says, and never has more than the item needs', () => {
    const targets = [LIFE, MANA, FIRE, COLD];
    const need = { P: 1, S: 1 };
    const costModel = costModelFor('balanced', snapshot, 1);
    const fresh = solve(RING, targets, { need, costModel });
    const list = startValues(fresh.graph, fresh.sol);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((s) => s.targets.length === 1)).toBe(true);
    const { value, modIds } = list[0];
    if (value.mode !== 'cost') throw new Error('no money');
    const own = solve(RING, targets, { need, costModel: costModelFor('balanced', snapshot, value.money), magicStart: { modIds } });
    expect((own.sol.expectedCost + value.money) / fresh.sol.expectedCost).toBeLessThan(1.02);
  }, 180_000);

  it('abyss junk codes keep targets 0 to 9 apart', () => {
    const codes = (['P', 'S'] as const).flatMap((side) =>
      Array.from({ length: 11 }, (_, i) => i - 1).flatMap((jams) => [true, false].map((isLow) => ({ side, jams, isLow })))
    );
    expect(new Set(codes.map((c) => desJunkCode(c.side, c.jams, c.isLow))).size).toBe(codes.length);
    for (const c of codes) expect(desJunkOf(desJunkCode(c.side, c.jams, c.isLow))).toEqual(c);
  });
});

describe('picking candidates', () => {
  const profile = profileOfBase(dataset.bases.find((b) => b.id === RING)!);
  const rolled = (side: 'P' | 'S') =>
    kindsFor(dataset, RING, 82)
      .filter((k) => k.source === 'roll' && !k.pool && k.side === side)
      .reduce<AffixKind[]>((list, k) => (list.some((x) => [...x.groups].some((g) => k.groups.has(g))) ? list : [...list, k]), []);

  it('takes two more than fit on a side, and eight in all', () => {
    const [P, S] = [rolled('P'), rolled('S')];
    const picking = pickingProfile(profile);
    expect(clashWith(P[3], P.slice(0, 3), profile)).toEqual({ code: 'sideFull', side: 'P' });
    expect(clashWith(P[4], P.slice(0, 4), picking)).toBeNull();
    expect(clashWith(P[5], P.slice(0, 5), picking)).toEqual({ code: 'sideFull', side: 'P' });
    expect(clashWith(S[3], [...P.slice(0, 5), ...S.slice(0, 3)], picking)).toEqual({ code: 'tooMany' });
    expect(MAX_CANDIDATES).toBe(8);
  });

  it('needs as many as fit until the player asks for fewer', () => {
    expect(neededOf({}, 'P', 2, profile)).toBe(2);
    expect(neededOf({}, 'P', 5, profile)).toBe(3);
    expect(neededOf({ P: 1 }, 'P', 5, profile)).toBe(1);
    expect(neededOf({ P: 2 }, 'P', 1, profile)).toBe(1);
  });
});
