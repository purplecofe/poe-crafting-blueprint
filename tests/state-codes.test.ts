import { describe, expect, it } from 'vitest';
import {
  craftedPoolCode,
  craftedPoolOf,
  DES_POOL_KINDS,
  desPoolHitCode,
  desPoolHitOf,
  desPoolJunkCode,
  desPoolJunkOf,
  fracPoolCode,
  fracPoolOf,
  type FracPoolKind,
  type PoolSlotKind,
} from '../src/data/pools';
import {
  CRAFTED_JUNK,
  DES_PLAIN_TARGET,
  desJunkCode,
  desJunkOf,
  FRAC_DEAD,
  fracBlockCode,
  fracBlockOf,
  fracJunkCode,
  fracJunkOf,
  MAX_TARGETS,
} from '../src/rules/transitionEngine';
import { encodeCrafted, encodeFrac, encodeFracBig, packC, packCBig } from '../src/solver/monteCarlo';

function claimUnique(seen: Map<number, string>, code: number, label: string) {
  const prev = seen.get(code);
  expect(prev, `code ${code} collides between "${prev}" and "${label}"`).toBeUndefined();
  seen.set(code, label);
}

const allFracCodes = () => {
  const seen = new Map<number, string>();
  claimUnique(seen, -1, 'none');
  for (let t = 0; t < MAX_TARGETS; t++) claimUnique(seen, t, `target:${t}`);
  for (const kind of [0, 1, 2, 3, 4, 5] as readonly FracPoolKind[]) {
    claimUnique(seen, fracPoolCode(0, kind), `pool0:${kind}`);
  }
  for (const kind of [0, 1, 2, 3] as readonly FracPoolKind[]) {
    claimUnique(seen, fracPoolCode(1, kind), `pool1:${kind}`);
  }
  for (const side of ['P', 'S'] as const) {
    for (const isLow of [false, true]) {
      claimUnique(seen, fracJunkCode(side, isLow), `junk:${side}:${isLow}`);
    }
  }
  claimUnique(seen, FRAC_DEAD, 'dead');
  for (let t = 0; t < MAX_TARGETS; t++) claimUnique(seen, fracBlockCode(t), `block:${t}`);
  return seen;
};

const allDesSlotCodes = () => {
  const seen = new Map<number, string>();
  claimUnique(seen, 0, 'none');
  claimUnique(seen, 1, 'targetP');
  claimUnique(seen, 2, 'targetS');
  for (const side of ['P', 'S'] as const) {
    for (let jams = -1; jams < MAX_TARGETS; jams++) {
      for (const isLow of [false, true]) {
        claimUnique(seen, desJunkCode(side, jams, isLow), `desJunk:${side}:${jams}:${isLow}`);
      }
    }
  }
  claimUnique(seen, DES_PLAIN_TARGET, 'plainTarget');
  for (const kind of DES_POOL_KINDS) {
    for (const isLow of [false, true]) {
      claimUnique(seen, desPoolJunkCode(0, kind, isLow), `pool0Junk:${kind}:${isLow}`);
      if (kind !== 'extra2') claimUnique(seen, desPoolJunkCode(1, kind, isLow), `pool1Junk:${kind}:${isLow}`);
    }
  }
  for (const slot of [0, 1, 2] as readonly PoolSlotKind[]) {
    claimUnique(seen, desPoolHitCode(0, slot), `pool0Hit:${slot}`);
    if (slot !== 2) claimUnique(seen, desPoolHitCode(1, slot), `pool1Hit:${slot}`);
  }
  return seen;
};

const allCraftedCodes = () => {
  const seen = new Map<number, string>();
  claimUnique(seen, -1, 'none');
  for (let t = 0; t < MAX_TARGETS; t++) claimUnique(seen, t, `target:${t}`);
  for (const slot of [0, 1, 2] as readonly PoolSlotKind[]) {
    claimUnique(seen, craftedPoolCode(0, slot), `pool0:${slot}`);
    if (slot !== 2) claimUnique(seen, craftedPoolCode(1, slot), `pool1:${slot}`);
  }
  claimUnique(seen, CRAFTED_JUNK, 'junk');
  return seen;
};

describe('LevelCState numeric codes and Monte Carlo packing', () => {
  it('keeps all fracId codes disjoint and round-trips every decoder', () => {
    const seen = allFracCodes();
    for (const code of seen.keys()) {
      const fp = fracPoolOf(code);
      const fj = fracJunkOf(code);
      const fb = fracBlockOf(code);
      expect(Number(fp !== null) + Number(fj !== null) + Number(fb >= 0), `code ${code}`).toBeLessThanOrEqual(1);
    }
    for (const kind of [0, 1, 2, 3, 4, 5] as readonly FracPoolKind[]) {
      expect(fracPoolOf(fracPoolCode(0, kind))).toEqual({ poolIdx: 0, kind });
    }
    for (const kind of [0, 1, 2, 3] as readonly FracPoolKind[]) {
      expect(fracPoolOf(fracPoolCode(1, kind))).toEqual({ poolIdx: 1, kind });
    }
    for (const side of ['P', 'S'] as const) {
      for (const isLow of [false, true]) {
        expect(fracJunkOf(fracJunkCode(side, isLow))).toEqual({ side, isLow });
      }
    }
    for (let t = 0; t < MAX_TARGETS; t++) expect(fracBlockOf(fracBlockCode(t))).toBe(t);
    expect(fracBlockOf(FRAC_DEAD)).toBe(-1);
    expect(fracJunkOf(FRAC_DEAD)).toBeNull();
    expect(fracPoolOf(FRAC_DEAD)).toBeNull();
  });

  it('keeps all desSlot codes disjoint and round-trips every decoder', () => {
    const seen = allDesSlotCodes();
    for (const code of seen.keys()) {
      const dj = desJunkOf(code);
      const dpj = desPoolJunkOf(code);
      const dph = desPoolHitOf(code);
      expect(Number(dj !== null) + Number(dpj !== null) + Number(dph !== null), `code ${code}`).toBeLessThanOrEqual(1);
    }
    for (const side of ['P', 'S'] as const) {
      for (let jams = -1; jams < MAX_TARGETS; jams++) {
        for (const isLow of [false, true]) {
          expect(desJunkOf(desJunkCode(side, jams, isLow))).toEqual({ side, jams, isLow });
        }
      }
    }
    for (const kind of DES_POOL_KINDS) {
      for (const isLow of [false, true]) {
        expect(desPoolJunkOf(desPoolJunkCode(0, kind, isLow))).toEqual({ poolIdx: 0, kind, isLow });
        if (kind !== 'extra2') {
          expect(desPoolJunkOf(desPoolJunkCode(1, kind, isLow))).toEqual({ poolIdx: 1, kind, isLow });
        }
      }
    }
    for (const slot of [0, 1, 2] as readonly PoolSlotKind[]) {
      expect(desPoolHitOf(desPoolHitCode(0, slot))).toEqual({ poolIdx: 0, slot });
      if (slot !== 2) expect(desPoolHitOf(desPoolHitCode(1, slot))).toEqual({ poolIdx: 1, slot });
    }
    expect(desJunkOf(DES_PLAIN_TARGET)).toBeNull();
    expect(desPoolJunkOf(DES_PLAIN_TARGET)).toBeNull();
    expect(desPoolHitOf(DES_PLAIN_TARGET)).toBeNull();
  });

  it('keeps all craftedId codes disjoint and round-trips craftedPoolOf', () => {
    allCraftedCodes();
    for (const slot of [0, 1, 2] as readonly PoolSlotKind[]) {
      expect(craftedPoolOf(craftedPoolCode(0, slot))).toEqual({ poolIdx: 0, slot });
      if (slot !== 2) expect(craftedPoolOf(craftedPoolCode(1, slot))).toEqual({ poolIdx: 1, slot });
    }
    expect(craftedPoolOf(CRAFTED_JUNK)).toBeNull();
  });

  it('encodes fracId and craftedId injectively inside their packed bit widths', () => {
    const nonBigFrac = [
      -1,
      ...Array.from({ length: 7 }, (_, i) => i),
      fracJunkCode('P', false),
      fracJunkCode('S', false),
      fracJunkCode('P', true),
      fracJunkCode('S', true),
      FRAC_DEAD,
    ];
    const seenFrac = new Set<number>();
    for (const f of nonBigFrac) {
      const e = encodeFrac(f);
      expect(e, `encodeFrac(${f})`).toBeGreaterThanOrEqual(0);
      expect(e, `encodeFrac(${f})`).toBeLessThanOrEqual(15);
      expect(seenFrac.has(e), `encodeFrac(${f}) collided on ${e}`).toBe(false);
      seenFrac.add(e);
    }

    const seenFracBig = new Set<number>();
    for (const f of allFracCodes().keys()) {
      const e = encodeFracBig(f);
      expect(e, `encodeFracBig(${f})`).toBeGreaterThanOrEqual(0);
      expect(e, `encodeFracBig(${f})`).toBeLessThanOrEqual(63);
      expect(seenFracBig.has(e), `encodeFracBig(${f}) collided on ${e}`).toBe(false);
      seenFracBig.add(e);
    }

    const nonBigCrafted = [-1, ...Array.from({ length: 7 }, (_, i) => i), CRAFTED_JUNK];
    const seenCrafted = new Set<number>();
    for (const c of nonBigCrafted) {
      const e = encodeCrafted(c, false);
      expect(e, `encodeCrafted(${c}, false)`).toBeGreaterThanOrEqual(0);
      expect(e, `encodeCrafted(${c}, false)`).toBeLessThanOrEqual(15);
      expect(seenCrafted.has(e), `encodeCrafted(${c}, false) collided on ${e}`).toBe(false);
      seenCrafted.add(e);
    }

    const seenCraftedBig = new Set<number>();
    for (const c of allCraftedCodes().keys()) {
      const e = encodeCrafted(c, true);
      expect(e, `encodeCrafted(${c}, true)`).toBeGreaterThanOrEqual(0);
      expect(e, `encodeCrafted(${c}, true)`).toBeLessThanOrEqual(31);
      expect(seenCraftedBig.has(e), `encodeCrafted(${c}, true) collided on ${e}`).toBe(false);
      seenCraftedBig.add(e);
    }
  });

  it('keeps packC within safe integers and separates every packed field', () => {
    const maxSmall = packC(2, 127, 7, 7, 7, 7, 15, 63, 127, 1, 15, 127, 7);
    expect(Number.isSafeInteger(maxSmall)).toBe(true);
    expect(maxSmall).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);

    const baseSmall: readonly number[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const baseSmallVal = packC(...(baseSmall as Parameters<typeof packC>));
    for (let i = 0; i < baseSmall.length; i++) {
      const next = [...baseSmall];
      next[i] = i === 0 ? 2 : 1;
      expect(packC(...(next as Parameters<typeof packC>)), `packC field ${i}`).not.toBe(baseSmallVal);
    }

    const baseBig: readonly number[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const baseBigVal = packCBig(...(baseBig as Parameters<typeof packCBig>));
    for (let i = 0; i < baseBig.length; i++) {
      const next = [...baseBig];
      next[i] = i === 0 ? 2 : 1;
      expect(packCBig(...(next as Parameters<typeof packCBig>)), `packCBig field ${i}`).not.toBe(baseBigVal);
    }
  });
});
