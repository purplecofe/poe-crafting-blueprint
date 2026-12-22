import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext, type JunkHistory } from '../src/rules/transitionEngine';
import { dataset } from './fixtures';

const GROUP = 'BaseSpirit';
const SLOTS = 5;

/** A Penumbra Amulet wanting any tier of Spirit, so its prefixes are one target group and plain junk. */
function setup() {
  const baseId = dataset.bases.find((b) => b.name === 'Penumbra Amulet')!.id;
  const pool = resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const ctx = resolveGoalContext(pool, {
    id: 't', title: '', description: '', baseId, ilvl: 82, restartPenalty: 0, enabledMechanisms: ALL_MECHANISMS_ENABLED,
    targets: [{ id: 't', label: 't', side: 'P', isDesecrated: false, group: GROUP, minReq: 1 }],
  });
  const weights = new Map<string, number>();
  for (const m of pool.prefixes) weights.set(m.primaryGroup, (weights.get(m.primaryGroup) ?? 0) + m.weight);
  const targetWeight = weights.get(GROUP)!;
  weights.delete(GROUP);
  const targetProb = (junk: number, history: JunkHistory) =>
    ctx.getRollDist(0, junk, 0, 'P', 1, 0, history).find((o) => o.kind === 'target')!.prob;
  return { junkWeights: [...weights.values()], targetWeight, targetProb };
}

function makeRng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('What the junk on a side probably is', () => {
  it('matches a simulated side whose modifiers are removed and rolled over and over', () => {
    const { junkWeights, targetWeight, targetProb } = setup();
    const weights = [targetWeight, ...junkWeights]; // Index 0 is the target.
    const rng = makeRng(1);
    const held = new Set<number>();
    const heldWeight = () => [...held].reduce((a, i) => a + weights[i], 0);
    const total = weights.reduce((a, w) => a + w, 0);
    const roll = () => {
      let r = rng() * (total - heldWeight());
      let last = -1;
      for (let i = 0; i < weights.length; i++) {
        if (held.has(i)) continue;
        last = i;
        r -= weights[i];
        if (r <= 0) break;
      }
      held.add(last);
    };
    while (held.size < SLOTS) roll();

    let sum = 0;
    let count = 0;
    for (let step = 0; step < 300_000; step++) {
      const wasAllJunk = !held.has(0);
      held.delete([...held][Math.floor(rng() * SLOTS)]);
      if (wasAllJunk) {
        sum += targetWeight / (total - heldWeight());
        count++;
      }
      roll();
    }

    const simulated = sum / count;
    expect(Math.abs(targetProb(SLOTS - 1, 'thinned') / simulated - 1)).toBeLessThan(0.005);
    // The order it was rolled in is not enough to go by.
    expect(targetProb(SLOTS - 1, 'drawn') / simulated).toBeGreaterThan(1.03);
  });

  it('agrees for every history when there is no junk to guess, and expects rarer junk the longer it was rerolled', () => {
    const { targetProb } = setup();
    expect(targetProb(0, 'settled')).toBeCloseTo(targetProb(0, 'drawn'), 12);
    expect(targetProb(0, 'thinned')).toBeCloseTo(targetProb(0, 'drawn'), 12);
    expect(targetProb(1, 'settled')).toBeCloseTo(targetProb(1, 'drawn'), 12);
    for (const junk of [2, 3, 4]) {
      expect(targetProb(junk, 'settled')).toBeLessThan(targetProb(junk, 'drawn'));
      expect(targetProb(junk, 'thinned')).toBeLessThan(targetProb(junk, 'settled'));
    }
  });
});
