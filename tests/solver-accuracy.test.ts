import { describe, expect, it } from 'vitest';
import type { MdpGraph } from '../src/solver/mdpGraph';
import { kindsFor, toTarget } from '../src/ui/affixes';
import { planFromHash } from '../src/ui/planLink';
import { dataset, solveGoal } from './fixtures';
import { evaluate, lowerBound } from './policy-check';

/** Goals an earlier solver got wrong. Up to 30 million actions each, so tiny errors in the chance to win show. */
const HARD_GOALS: Readonly<Record<string, string>> = {
  'took half a minute':
    '#base=Items/Rings/FourRingB1&ilvl=86&mods=essence:Perfect+Essence+of+the+Mind,ColdResist8,LifeRegeneration7,ItemFoundRarityIncreasePrefix3,ColdDamagePercent6,LifeLeech3&off=desecration&orb=normal',
  'got stuck in a loop':
    '#base=Items/Armours/Boots/FourBootsStrDex4Endgame&ilvl=86&mods=AbyssModArmourJewelleryUlamanSuffixLightningChaosResistance,MovementVelocity6,ReducedChillDuration5,StunThreshold11,LocalBaseArmourAndEvasionRating4,LocalArmourAndEvasionAndStunThreshold6&off=omens,fracture&orb=normal',
  'broke the linear solver':
    '#base=Items/Armours/BodyArmours/FourBodyStr10Endgame&ilvl=86&mods=AbyssModArmourJewelleryAmanamuSuffixStrengthAndIntelligence,FireResist8,ReducedBleedDuration5,LocalIncreasedPhysicalDamageReductionRating11,IncreasedLife13,IncreasedSpirit8&off=omens&orb=normal',
  'returned a worse route than it had found':
    '#base=Items/Armours/Gloves/FourGlovesStrDexInt1&ilvl=86&mods=ColdResist8,AbyssModGlovesUlamanSuffixAilmentMagnitude,IncreasedAccuracy9,EvasionGrantsDeflection5,AddedColdDamage9,IncreasedLife9&off=essences,omens,fracture&orb=greater',
  'stopped far from the best route':
    '#base=Items/Armours/Shields/FourShieldStrInt7Endgame&ilvl=86&mods=FireResist8,MaximumChaosResist3,LocalIncreasedArmourAndEnergyShield8,MaximumFireResist3,LocalBlockChance3,IncreasedLife11&off=essences,omens,fracture&orb=greater',
  'misjudged its own route':
    '#base=Items/Armours/Gloves/FourGlovesInt6Endgame&ilvl=86&mods=essence:Perfect+Essence+of+Opulence,ChaosResist6,FireResist8,AddedLightningDamage9,IncreasedLife9,IncreasedMana9&off=omens,fracture&orb=normal',
};

function solveLink(hash: string) {
  const { plan, note } = planFromHash(dataset, hash);
  expect(note).toBeNull();
  const kinds = kindsFor(dataset, plan.base!.id, plan.ilvl);
  const targets = plan.picks.map((p) => toTarget(kinds.find((k) => k.key === p.key)!, p.minReq));
  const goal = { id: 'link', title: '', description: '', baseId: plan.base!.id, ilvl: plan.ilvl, targets, maxOrbTier: plan.orbTier, ...(plan.disabled ? { disabledCurrencies: plan.disabled } : {}) };
  return solveGoal(goal, plan.mechs);
}

/** Try once per base with a one in a million chance, on a loop that has to be left first. */
function rareWin(): MdpGraph {
  const win = 1e-6;
  const act = (isRestart: boolean, targets: number[], probs: number[]) => ({ name: '', isRestart, targets: Int32Array.from(targets), probs: Float64Array.from(probs) });
  return {
    numStates: 4,
    startId: 0,
    isGoal: Uint8Array.from([0, 0, 1, 0]),
    actionsByState: [[act(false, [0, 1], [0.5, 0.5])], [act(false, [0, 2, 3], [0.5, 0.5 * win, 0.5 * (1 - win)])], [], [act(true, [0], [1])]],
  } as unknown as MdpGraph;
}

describe('Solver accuracy', () => {
  it('checks policies correctly when a win is rare', () => {
    // A pass through both states takes 3 actions and is made twice per base.
    const { steps, winBeforeRestart } = evaluate(rareWin(), Int32Array.from([0, 0, -1, 0]));
    expect(winBeforeRestart / 1e-6).toBeCloseTo(1, 12);
    expect(steps / 6e6).toBeCloseTo(1, 12);
  });

  it('drops a second Perfect Essence from a shared link', () => {
    const { note, plan } = planFromHash(
      dataset,
      '#base=Items/Armours/Gloves/FourGlovesInt6Endgame&ilvl=86&mods=essence:Perfect+Essence+of+Opulence,essence:Perfect+Essence+of+Grounding,FireResist8'
    );
    expect(note).toEqual({ code: 'affixesLost', count: 1 });
    expect(plan.picks).toHaveLength(2);
  });

  it.each(Object.entries(HARD_GOALS))('reports what its route costs and proves it is near the best: %s', (_, hash) => {
    const { graph, sol } = solveLink(hash);
    const real = evaluate(graph, sol.policy);
    expect(real.settled).toBe(true);
    expect(Math.abs(sol.expectedSteps / real.steps - 1)).toBeLessThan(1e-3);
    expect(real.steps / lowerBound(graph, sol.V) - 1).toBeLessThan(1.1e-3);
    expect(sol.converged).toBe(true);
  });
});
