import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { costModelFor } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type CraftingGoal } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { errorDetail } from '../src/errors';
import { isDeadItem, resolveGoalContext } from '../src/rules/transitionEngine';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractRouteMap } from '../src/solver/routeMap';
import { solvePolicy } from '../src/solver/solveRoute';
import { solveStaged } from '../src/solver/stagedSolve';
import { dataset } from './fixtures';

const target = (group: string, side: 'P' | 'S', minReq: number) => ({ id: group, label: group, side, group, minReq, isDesecrated: false });

/** Both sides full: one piece of locked junk ends the item, on either side. */
const FULL: CraftingGoal = {
  id: 'full', title: '', description: '', baseId: 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame', ilvl: 82,
  targets: [
    target('IncreasedLife', 'P', 60), target('BaseLocalDefences', 'P', 54), target('DefencesPercent', 'P', 60),
    target('FireResistance', 'S', 60), target('ColdResistance', 'S', 60), target('LightningResistance', 'S', 60),
  ],
  enabledMechanisms: ALL_MECHANISMS_ENABLED,
  restartPenalty: 0,
};
/** One free slot on each side: the item survives one piece of locked plain junk. */
const ROOMY: CraftingGoal = { ...FULL, targets: [FULL.targets[0], FULL.targets[1], FULL.targets[3], FULL.targets[4]] };

const poolOf = (goal: CraftingGoal) => resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY, goal.runes);
const build = (goal: CraftingGoal) => buildMdpGraph(resolveGoalContext(poolOf(goal), goal));
const without = (goal: CraftingGoal, ...disabledCurrencies: string[]): CraftingGoal => ({ ...goal, disabledCurrencies });
const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return errorDetail(err).code;
  }
  return null;
};

describe('Items that cannot be finished', () => {
  it('share one state per kind of lock and rarity, which only a new base leaves', () => {
    const graph = build(FULL);
    const dead = graph.states.flatMap((st, s) => (isDeadItem(st, graph.ctx) ? [s] : []));
    expect(dead.length).toBeGreaterThan(2);
    // Three kinds of lock on Magic and Rare items.
    expect(dead.length).toBeLessThanOrEqual(6);
    for (const s of dead) expect(graph.actionsByState[s].map((a) => a.name)).toEqual(['RESTART']);
    expect(graph.states.some((st) => st.fracId === 103 || st.fracId === 104)).toBe(false);
  });

  it('do not include locked junk that leaves room for every target', () => {
    const graph = build(ROOMY);
    const locked = graph.states.flatMap((st, s) => (st.fracId === 100 || st.fracId === 101 ? [s] : []));
    expect(locked.length).toBeGreaterThan(100);
    expect(locked.some((s) => graph.actionsByState[s].length > 1)).toBe(true);
  });

  it('are followed by the simulation on concrete items', () => {
    const graph = build(FULL);
    const sol = solveMdp(graph, { restartPenalty: 0 });
    const locks = sol.policyNames.some((name) => /^(FRACTURE|FORGEMARK)/.test(name ?? ''));
    expect(locks).toBe(true);
    const mc = runConcreteMonteCarlo(graph.ctx, graph, sol.policyNames, sol.stepV[0], { trials: 5000, seed: 1, values: sol.stepV });
    expect(mc.missingPolicyHits + mc.timeoutCount).toBe(0);
    expect(mc.sample.mean / sol.stepV[0]).toBeCloseTo(1, 1);
  });

  it('are not said to be worth working on when the player starts from one', () => {
    const goal: CraftingGoal = {
      ...FULL, disabledCurrencies: ['omen_whittling'],
      rareStart: { modIds: ['IncreasedLife9', 'FireResist7', 'Dexterity1'], fractured: 'Dexterity1' },
    };
    const graph = build(goal);
    const { rare } = extractRouteMap(graph, solveMdp(graph, { restartPenalty: 0 }));
    expect(rare).toMatchObject({ discardFirst: true, keepSteps: Infinity });
  });
});

describe('Goals too big to solve exactly', () => {
  const pool = poolOf(ROOMY);
  const exact = build(ROOMY).numStates;
  const small = build(without(ROOMY, 'omen_whittling'));

  it('need fewer states once Omen of Whittling cannot be used', () => {
    expect(small.numStates).toBeLessThan(exact / 2);
    expect(small.states.every((st) => st.lowP + st.lowS === 0)).toBe(true);
    expect(build(without(ROOMY, 'chaos')).states.every((st) => st.lowP + st.lowS === 0)).toBe(true);
  });

  it('are solved in one go when that is quick', () => {
    const onDraft = vi.fn();
    const solved = solveStaged(pool, ROOMY, { draftAfterMs: Infinity, onDraft });
    expect(solved).toMatchObject({ skippedWhittling: false, graph: { numStates: exact } });
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('get a route without Omen of Whittling first when slow, and then the same answer', () => {
    const onDraft = vi.fn();
    const solved = solveStaged(pool, ROOMY, { draftAfterMs: 0, onDraft });
    expect(onDraft).toHaveBeenCalledTimes(1);
    const draft = onDraft.mock.calls[0][0];
    expect(draft).toMatchObject({ skippedWhittling: true, graph: { numStates: small.numStates } });
    expect(solved).toMatchObject({ skippedWhittling: false, graph: { numStates: exact }, sol: { converged: true } });
    const direct = solveMdp(build(ROOMY), { restartPenalty: 0 });
    expect(solved.sol.stepV[0] / direct.stepV[0]).toBeCloseTo(1, 2);
    expect(solved.sol.V[0]).toBeLessThanOrEqual(draft.sol.V[0] * 1.001);
  });

  it('keep the route without Omen of Whittling when the rest is over the state cap', () => {
    const onDraft = vi.fn();
    const solved = solveStaged(pool, ROOMY, { maxStates: exact - 1, draftAfterMs: Infinity, onDraft });
    expect(onDraft).toHaveBeenCalledExactlyOnceWith(solved);
    expect(solved.skippedWhittling).toBe(true);
    expect(solved.graph.actionsByState.flat().some((a) => a.name.startsWith('OMEN_WHITTLING'))).toBe(false);
  });

  it('forget the junk of a Rare start sooner when that is what makes them fit', () => {
    const goal: CraftingGoal = {
      ...without(ROOMY, 'omen_whittling'),
      rareStart: { modIds: ['IncreasedLife9', 'FireResist7', 'Dexterity1', 'ChaosResist1'] },
    };
    const sizes = [2, 0].map((n) => buildMdpGraph(resolveGoalContext(pool, goal, n)).numStates);
    expect(sizes[1]).toBeLessThan(sizes[0]);
    const onDraft = vi.fn();
    const tight = solveStaged(pool, goal, { maxStates: sizes[1], draftAfterMs: Infinity, onDraft });
    expect(tight).toMatchObject({ skippedWhittling: false, graph: { numStates: sizes[1] }, sol: { converged: true } });
    expect(onDraft).toHaveBeenCalledExactlyOnceWith(tight);
    const slow = solveStaged(pool, goal, { draftAfterMs: 0 });
    expect(slow).toMatchObject({ skippedWhittling: false, graph: { numStates: sizes[0] }, sol: { converged: true } });
  });

  it('are improved for the same price that the first route was chosen for', () => {
    const snapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));
    const goal: CraftingGoal = { ...ROOMY, costModel: costModelFor('balanced', snapshot, 1) };
    const onDraft = vi.fn();
    const solved = solveStaged(pool, goal, { draftAfterMs: 0, onDraft });
    const draft = onDraft.mock.calls[0][0];
    const direct = solvePolicy(build(goal));
    for (const { sol } of [solved, draft]) expect(sol).toMatchObject({ mode: 'cost', converged: true });
    expect(solved.sol.V[0] / direct.V[0]).toBeCloseTo(1, 2);
    expect(solved.sol.V[0]).toBeLessThanOrEqual(draft.sol.V[0] * 1.001);
  });

  it.each(['steps', 'balanced'] as const)('are improved when the item cannot be replaced (%s)', (mode) => {
    const snapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));
    const goal: CraftingGoal = {
      ...ROOMY, baseId: 'Metadata/Items/Rings/FourRingB1',
      targets: [target('IncreasedLife', 'P', 40), target('FireResistance', 'S', 40), target('ColdResistance', 'S', 40)],
      rareStart: { modIds: ['IncreasedLife7', 'Dexterity1', 'Strength1'] },
      ...(mode === 'balanced' ? { costModel: costModelFor(mode, snapshot, 1) } : {}),
    };
    const solved = solveStaged(poolOf(goal), goal, { draftAfterMs: 0 });
    expect(solved.graph.ctx.canRestart).toBe(false);
    expect(solved).toMatchObject({ skippedWhittling: false, sol: { converged: true } });
    expect(solved.sol.V[solved.graph.startId] / solvePolicy(solved.graph).V[solved.graph.startId]).toBeCloseTo(1, 2);
  });

  it('still fail when nothing is left to drop', () => {
    expect(codeOf(() => solveStaged(pool, without(ROOMY, 'omen_whittling'), { maxStates: 100 }))).toBe('tooManyStates');
    expect(codeOf(() => solveStaged(pool, ROOMY, { maxStates: 100 }))).toBe('tooManyStates');
  });
});
