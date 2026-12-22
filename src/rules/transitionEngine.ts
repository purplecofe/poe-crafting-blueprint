import { AppError } from '../errors';
import {
  ALL_MIN_MOD_LEVELS,
  canStartFromMagic,
  enabledOrbTiers,
  modsShareGroup,
  ORB_MIN_MOD_LEVEL,
  profileOfBase,
  type ActionTransitionList,
  type AffixSide,
  type CraftingGoal,
  type CurrencyTier,
  type ItemCategoryProfile,
  type LevelCState,
  type ResolvedMod,
  type ResolvedTarget,
  type ResolvedWeaponPool,
} from '../data/types';
import {
  findEssenceForMods,
  tieredActionKey,
  TIERED_ACTION_BASES,
  type TargetedAction,
  type TieredStep,
} from './mechanicsRegistry';

export interface RollOutcome {
  readonly kind: 'target' | 'blocker' | 'junk_low' | 'junk_high';
  readonly targetIdx?: number;
  readonly prob: number;
}

interface DesUnveilDist {
  readonly hitProb: number;
  readonly missByJams: readonly { readonly jams: number; readonly prob: number }[];
}

export interface ResolvedMagicStart {
  readonly state: LevelCState;
  readonly prefixMod: ResolvedMod;
  readonly suffixMod: ResolvedMod;
}

export type MagicModClass =
  | { readonly kind: 'target' | 'blocker'; readonly targetIdx: number }
  | { readonly kind: 'low' | 'high' };

export function classifyMagicMod(
  ctx: Pick<ResolvedGoalContext, 'targets' | 'blockerSide' | 'blockerIsLow' | 'whittleRefReq'>,
  mod: ResolvedMod
): MagicModClass {
  const hit = ctx.targets.find((t) => t.matchingIds.has(mod.id));
  if (hit) return { kind: 'target', targetIdx: hit.idx };
  const blocked = ctx.targets.find(
    (t) => ctx.blockerSide[t.idx] === mod.side && mod.groups.some((g) => t.blockedGroups.has(g))
  );
  if (blocked) return { kind: 'blocker', targetIdx: blocked.idx };
  return { kind: mod.requiredLevel < ctx.whittleRefReq ? 'low' : 'high' };
}

export interface ResolvedGoalContext {
  readonly goal: CraftingGoal;
  readonly pool: ResolvedWeaponPool;
  readonly profile: ItemCategoryProfile;
  /** Limits of the finished Rare item; a Magic one has `profile.magicLimits`. */
  readonly maxP: number;
  readonly maxS: number;
  readonly targets: readonly ResolvedTarget[];
  readonly fullMask: number;
  readonly whittleRefReq: number;
  /** Per target: the side its blocking junk rolls on. Some abyss modifiers share a group with the other side. */
  readonly blockerSide: readonly AffixSide[];
  /** Per target: whether junk blocking it counts as low-level for Omen of Whittling. */
  readonly blockerIsLow: readonly boolean[];
  /** Whether abyss junk counts as low-level for Omen of Whittling. */
  readonly desJunkIsLow: boolean;
  readonly magicStart: ResolvedMagicStart | null;
  /** What one random modifier can add to a Rare item, by state key, orb minimum level and thinned side. Many removals lead to the same item. */
  readonly rareRolls: Map<string, readonly RawOutcome[]>;
  /** Index of the target an abyss modifier blocks, or -1. */
  desJams(m: ResolvedMod): number;
  canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean;
  getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel?: number,
    blk?: number,
    history?: JunkHistory
  ): readonly RollOutcome[];
  getDesUnveilDist(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    heldMask: number,
    st?: LevelCState
  ): DesUnveilDist;
  getDesUnveilHitProb(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    heldMask: number,
    st?: LevelCState
  ): number;
  isGroupBlockedByHeld(targetIdx: number, mask: number): boolean;
}

/** desSlot codes for abyss junk: 3/4 = harmless on P/S, 5+i / 11+i = on P/S and blocking target i. */
export const desJunkCode = (side: AffixSide, jams: number) =>
  jams < 0 ? (side === 'P' ? 3 : 4) : (side === 'P' ? 5 : 11) + jams;

export function desJunkOf(desSlot: number): { side: AffixSide; jams: number } | null {
  if (desSlot < 3) return null;
  if (desSlot < 5) return { side: desSlot === 3 ? 'P' : 'S', jams: -1 };
  return desSlot < 11 ? { side: 'P', jams: desSlot - 5 } : { side: 'S', jams: desSlot - 11 };
}

/** fracId code for locked junk that blocks a target or fills the abyss slot: the base is dead. */
export const FRAC_DEAD = 102;

/** fracId codes for locked plain junk: 100/101 = high-level on P/S, 103/104 = low-level on P/S. */
export const fracJunkCode = (side: AffixSide, isLow: boolean) => (isLow ? 103 : 100) + (side === 'P' ? 0 : 1);

export function fracJunkOf(fracId: number): { side: AffixSide; isLow: boolean } | null {
  if (fracId < 100 || fracId === FRAC_DEAD) return null;
  return { side: fracId === 100 || fracId === 103 ? 'P' : 'S', isLow: fracId >= 103 };
}

type JunkField = 'lowP' | 'highP' | 'lowS' | 'highS';
const junkField = (side: AffixSide, isLow: boolean): JunkField =>
  side === 'P' ? (isLow ? 'lowP' : 'highP') : isLow ? 'lowS' : 'highS';

function addJunk(st: LevelCState, side: AffixSide, isLow: boolean, delta: 1 | -1): LevelCState {
  const next: { -readonly [K in keyof LevelCState]: LevelCState[K] } = { ...st };
  next[junkField(side, isLow)] += delta;
  return next;
}

/** Targets that cannot roll right now because junk holds their group. */
const shutOut = (st: LevelCState) => {
  const jams = desJunkOf(st.desSlot)?.jams ?? -1;
  return st.blk | (jams >= 0 ? 1 << jams : 0);
};

function lowLevelShare(list: readonly ResolvedMod[], cutoff: number): number {
  let low = 0;
  let all = 0;
  for (const m of list) {
    all += m.weight;
    if (m.requiredLevel < cutoff) low += m.weight;
  }
  return all > 0 ? low / all : 0;
}

/**
 * How the unknown junk on a side got there, which decides what it probably is:
 * - `drawn`: rolled one after another and never replaced, as on a Magic item.
 * - `settled`: on a Rare item, where junk is replaced over and over. Common junk leaves more room for the
 *   next roll to be a target, so what stays is rarer than what rolls. Removing a random modifier and
 *   rolling another settles at exactly P(set) ~ product of its weights.
 * - `thinned`: a settled side that just lost one random piece of junk.
 */
export type JunkHistory = 'drawn' | 'settled' | 'thinned';

/**
 * Mean of 1 / (weight still rollable) when `count` unknown junk groups already sit on the side.
 * `open` is the weight known to be rollable.
 */
function meanInverseRemaining(
  junk: readonly number[],
  remaining: number,
  open: number,
  count: number,
  history: JunkHistory
): number {
  const total = junk.reduce((a, w) => a + w, 0);
  const size = Math.min(count, junk.length);
  const inverse = (taken: number) => 1 / Math.max(remaining - taken, open, 1);
  if (size <= 0 || total <= 0) return inverse(0);

  if (history === 'drawn') {
    const draw = (rest: readonly number[], taken: number, left: number): number => {
      if (left === 0) return inverse(taken);
      let mean = 0;
      rest.forEach((w, i) => {
        mean += (w / (total - taken)) * draw(rest.filter((_, j) => j !== i), taken + w, left - 1);
      });
      return mean;
    };
    return draw(junk, 0, size);
  }

  let mass = 0;
  let sum = 0;
  const choose = (from: number, left: number, product: number, taken: number): void => {
    if (left === 0) {
      // The lost piece can have been any group not in the set, in proportion to its weight.
      const p = history === 'thinned' ? product * (total - taken) : product;
      mass += p;
      sum += p * inverse(taken);
      return;
    }
    for (let i = from; i <= junk.length - left; i++) {
      choose(i + 1, left - 1, product * (junk[i] / total), taken + junk[i]);
    }
  };
  choose(0, size, 1, 0);
  return mass > 0 ? sum / mass : inverse(total);
}

export function resolveGoalContext(pool: ResolvedWeaponPool, goal: CraftingGoal): ResolvedGoalContext {
  const profile = profileOfBase(pool.base);
  const { P: maxP, S: maxS } = profile.rareLimits;
  const maxTotal = maxP + maxS;
  if (goal.targets.length === 0) {
    throw new AppError({ code: 'noTargets' });
  }
  if (goal.targets.length > maxTotal) {
    throw new AppError({ code: 'tooManyTargets', max: maxTotal, maxP, maxS });
  }
  const pCount = goal.targets.filter((t) => t.side === 'P').length;
  const sCount = goal.targets.filter((t) => t.side === 'S').length;
  if (pCount > maxP || sCount > maxS) {
    throw new AppError({ code: 'sidesOverfull', used: { P: pCount, S: sCount }, maxP, maxS });
  }

  const targets: ResolvedTarget[] = goal.targets.map((spec, idx) => {
    const searchPool = spec.isEssenceOnly
      ? pool.essenceMods.filter((m) => m.side === spec.side)
      : spec.isDesecrated
      ? (spec.side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes)
      : (spec.side === 'P' ? pool.prefixes : pool.suffixes);

    const matchingMods = searchPool.filter((m) => {
      if (spec.modIds) return spec.modIds.includes(m.id);
      if (spec.modId) return m.id === spec.modId;
      return m.primaryGroup === spec.group && m.requiredLevel >= spec.minReq;
    });

    if (matchingMods.length === 0) {
      throw new AppError({ code: 'targetNotInPool', target: idx, baseName: pool.base.name, ilvl: pool.ilvl });
    }

    const matchingIds = new Set(matchingMods.map((m) => m.id));
    const blockedGroups = new Set<string>();
    for (const m of matchingMods) for (const g of m.groups) blockedGroups.add(g);
    const minReq = Math.min(...matchingMods.map((m) => m.requiredLevel));
    const totalWeight = matchingMods.reduce((s, m) => s + m.weight, 0);
    const sideTotal = searchPool.reduce((s, m) => s + m.weight, 0);

    const essence =
      !spec.isDesecrated && spec.essenceName !== null
        ? findEssenceForMods(pool.base.itemClass, matchingIds)
        : null;

    return {
      idx,
      label: spec.label,
      side: spec.side,
      isDesecrated: spec.isDesecrated,
      essence,
      matchingMods,
      matchingIds,
      blockedGroups,
      minReq,
      baseSideRollProb: sideTotal > 0 ? totalWeight / sideTotal : 0,
    };
  });

  const nonDesTargets = targets.filter((t) => !t.isDesecrated);
  const whittleRefReq = Math.min(...(nonDesTargets.length > 0 ? nonDesTargets : targets).map((t) => t.minReq));
  // Abyss modifiers are level 65 on gear but level 1 on jewels, like everything else on a jewel.
  const desJunkIsLow = lowLevelShare([...pool.desecratedPrefixes, ...pool.desecratedSuffixes], whittleRefReq) === 1;

  // Junk that shares a group with a target keeps that target from rolling.
  const sideMods = (side: AffixSide) => (side === 'P' ? pool.prefixes : pool.suffixes);
  const sharesGroup = (m: ResolvedMod, target: ResolvedTarget) =>
    !target.matchingIds.has(m.id) && m.groups.some((g) => target.blockedGroups.has(g));
  const desJams = (m: ResolvedMod) => targets.findIndex((t) => !t.isDesecrated && sharesGroup(m, t));
  const blockerSide = targets.map((t): AffixSide => {
    const other: AffixSide = t.side === 'P' ? 'S' : 'P';
    const on = (side: AffixSide) => sideMods(side).some((m) => sharesGroup(m, t));
    return !on(t.side) && on(other) ? other : t.side;
  });
  const isBlocker = (m: ResolvedMod, target: ResolvedTarget) =>
    m.side === blockerSide[target.idx] && sharesGroup(m, target);
  // Only when every such modifier is low; otherwise Whittling could be trusted to remove one it never would.
  const blockerIsLow = targets.map(
    (t) => lowLevelShare(sideMods(blockerSide[t.idx]).filter((m) => isBlocker(m, t)), whittleRefReq) === 1
  );

  // Build filtered tier pool tables for every PoE2 tiered orb minimum modifier level.
  interface TierPoolSide {
    readonly totalWeight: number;
    readonly lowJunkFrac: number;
    readonly groupWeights: ReadonlyMap<string, number>;
  }
  interface TierPoolData {
    readonly minModLevel: number;
    readonly sides: Readonly<Record<AffixSide, TierPoolSide>>;
    readonly targetWeight: number[];
    /** Weight of junk that would block the target. */
    readonly blockerWeight: number[];
  }

  const isPlainJunk = (m: ResolvedMod) => !targets.some((t) => t.matchingIds.has(m.id) || isBlocker(m, t));
  const buildTierPoolSide = (mods: readonly ResolvedMod[]): TierPoolSide => {
    const groupWeights = new Map<string, number>();
    for (const m of mods) groupWeights.set(m.primaryGroup, (groupWeights.get(m.primaryGroup) ?? 0) + m.weight);
    return {
      totalWeight: mods.reduce((s, m) => s + m.weight, 0),
      lowJunkFrac: lowLevelShare(mods.filter(isPlainJunk), whittleRefReq),
      groupWeights,
    };
  };

  const tierPools = new Map<number, TierPoolData>();
  for (const minLvl of ALL_MIN_MOD_LEVELS) {
    const mods = {
      P: pool.prefixes.filter((m) => m.requiredLevel >= minLvl),
      S: pool.suffixes.filter((m) => m.requiredLevel >= minLvl),
    };
    tierPools.set(minLvl, {
      minModLevel: minLvl,
      sides: { P: buildTierPoolSide(mods.P), S: buildTierPoolSide(mods.S) },
      targetWeight: targets.map((t) =>
        t.isDesecrated ? 0 : t.matchingMods.reduce((sum, m) => sum + (m.requiredLevel >= minLvl ? m.weight : 0), 0)
      ),
      blockerWeight: targets.map((t) =>
        mods[blockerSide[t.idx]].reduce((sum, m) => sum + (isBlocker(m, t) ? m.weight : 0), 0)
      ),
    });
  }

  const getTierPool = (minModLevel: number): TierPoolData => tierPools.get(minModLevel)!;

  function canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean {
    if (pool.ilvl < minModLevel) return false;
    return getTierPool(minModLevel).sides[side].totalWeight > 0;
  }

  const rollDistCache = new Map<string, readonly RollOutcome[]>();

  function getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn'
  ): readonly RollOutcome[] {
    const isP = side === 'P';
    const tp = getTierPool(minModLevel);
    const { totalWeight, lowJunkFrac, groupWeights } = tp.sides[side];
    const onSide = targets.filter((t) => t.side === side || blockerSide[t.idx] === side);
    const targetW = (t: ResolvedTarget) => (t.side === side ? tp.targetWeight[t.idx] : 0);
    const blockerW = (t: ResolvedTarget) => (blockerSide[t.idx] === side ? tp.blockerWeight[t.idx] : 0);
    const sideBits = onSide.reduce((a, t) => a | (1 << t.idx), 0);
    const taken = (mask | blk) & sideBits;
    const blockers = onSide.filter((t) => blockerSide[t.idx] === side && blk & (1 << t.idx)).length;
    const plainJunk = Math.max(0, Math.min(isP ? maxP : maxS, isP ? otherP : otherS) - blockers);
    const cacheKey = `${tp.minModLevel}:${side}:${mask & sideBits}:${blk & sideBits}:${plainJunk}:${history}`;
    const hit = rollDistCache.get(cacheKey);
    if (hit) return hit;

    const targetGroups = new Set<string>();
    let remaining = totalWeight;
    let open = 0;
    const free: ResolvedTarget[] = [];
    for (const t of onSide) {
      for (const g of t.blockedGroups) targetGroups.add(g);
      const own = targetW(t) + blockerW(t);
      if (taken & (1 << t.idx)) {
        remaining -= own;
      } else {
        free.push(t);
        open += own;
      }
    }
    const junkGroups = [...groupWeights]
      .filter(([g]) => !targetGroups.has(g))
      .map(([, w]) => w);
    // A perfect orb can only pick from a few groups; when junk may fill them all, it might do nothing.
    if (open === 0 && junkGroups.length <= plainJunk) {
      rollDistCache.set(cacheKey, []);
      return [];
    }
    const inverse = meanInverseRemaining(junkGroups, remaining, open, plainJunk, history);

    const outcomes: RollOutcome[] = [];
    let sum = 0;
    const push = (kind: 'target' | 'blocker', targetIdx: number, weight: number) => {
      if (weight <= 0) return;
      outcomes.push({ kind, targetIdx, prob: weight * inverse });
      sum += weight * inverse;
    };
    for (const t of free) {
      push('target', t.idx, targetW(t));
      push('blocker', t.idx, blockerW(t));
    }
    const junkProb = Math.max(0, 1 - sum);
    outcomes.push({ kind: 'junk_low', prob: junkProb * lowJunkFrac });
    outcomes.push({ kind: 'junk_high', prob: junkProb * (1 - lowJunkFrac) });

    const scale = 1 / (sum + junkProb);
    const dist = outcomes.filter((o) => o.prob > 0).map((o) => ({ ...o, prob: o.prob * scale }));
    rollDistCache.set(cacheKey, dist);
    return dist;
  }

  const itemGroupSet = new Set<string>();
  for (const m of pool.prefixes) for (const g of m.groups) itemGroupSet.add(g);
  for (const m of pool.suffixes) for (const g of m.groups) itemGroupSet.add(g);
  const sharedDesGroupBit = new Map<string, bigint>();
  for (const m of [...pool.desecratedPrefixes, ...pool.desecratedSuffixes]) {
    for (const g of m.groups) {
      if (itemGroupSet.has(g) && !sharedDesGroupBit.has(g)) {
        sharedDesGroupBit.set(g, 1n << BigInt(sharedDesGroupBit.size));
      }
    }
  }
  const modSharedMask = (m: ResolvedMod): bigint => {
    let bits = 0n;
    for (const g of m.groups) {
      const bit = sharedDesGroupBit.get(g);
      if (bit !== undefined) bits |= bit;
    }
    return bits;
  };
  const sideDesSharedMask: Readonly<Record<AffixSide, bigint>> = {
    P: pool.desecratedPrefixes.reduce((acc, m) => acc | modSharedMask(m), 0n),
    S: pool.desecratedSuffixes.reduce((acc, m) => acc | modSharedMask(m), 0n),
  };

  interface PlainJunkGroup {
    readonly lowW: number;
    readonly highW: number;
    readonly totW: number;
    readonly desMask: bigint;
  }

  const buildPlainJunkGroups = (mods: readonly ResolvedMod[]): readonly PlainJunkGroup[] => {
    const byGroup = new Map<string, { lowW: number; highW: number; desMask: bigint }>();
    for (const m of mods) {
      if (!isPlainJunk(m)) continue;
      let entry = byGroup.get(m.primaryGroup);
      if (!entry) {
        entry = { lowW: 0, highW: 0, desMask: 0n };
        byGroup.set(m.primaryGroup, entry);
      }
      if (m.requiredLevel < whittleRefReq) entry.lowW += m.weight;
      else entry.highW += m.weight;
      entry.desMask |= modSharedMask(m);
    }
    const groups: PlainJunkGroup[] = [];
    for (const e of byGroup.values()) {
      const totW = e.lowW + e.highW;
      if (totW > 0) groups.push({ lowW: e.lowW, highW: e.highW, totW, desMask: e.desMask });
    }
    return groups;
  };

  const plainJunkGroups: Readonly<Record<AffixSide, readonly PlainJunkGroup[]>> = {
    P: buildPlainJunkGroups(pool.prefixes),
    S: buildPlainJunkGroups(pool.suffixes),
  };
  const plainHasShared: Readonly<Record<AffixSide, boolean>> = {
    P: plainJunkGroups.P.some((g) => g.desMask !== 0n),
    S: plainJunkGroups.S.some((g) => g.desMask !== 0n),
  };

  const plainDesMaskCache = new Map<string, readonly { readonly mask: bigint; readonly prob: number }[]>();
  const ONE_ZERO_MASK: readonly { readonly mask: bigint; readonly prob: number }[] = [{ mask: 0n, prob: 1 }];

  function plainDesMaskDist(
    side: AffixSide,
    cLow: number,
    cHigh: number
  ): readonly { readonly mask: bigint; readonly prob: number }[] {
    const groups = plainJunkGroups[side];
    if (!plainHasShared[side] || groups.length === 0 || cLow + cHigh <= 0) return ONE_ZERO_MASK;
    const key = `${side}:${cLow}:${cHigh}`;
    const cached = plainDesMaskCache.get(key);
    if (cached) return cached;

    let needLow = Math.max(0, cLow);
    let needHigh = Math.max(0, cHigh);
    if (needLow + needHigh > groups.length) {
      const ratio = groups.length / (needLow + needHigh);
      needLow = Math.round(needLow * ratio);
      needHigh = groups.length - needLow;
    }

    const totalAll = groups.reduce((s, g) => s + g.totW, 0);
    const used = new Uint8Array(groups.length);
    const acc = new Map<bigint, number>();
    let totalProb = 0;

    function walk(rLow: number, rHigh: number, remTot: number, curMask: bigint, curProb: number) {
      if (rLow === 0 && rHigh === 0) {
        acc.set(curMask, (acc.get(curMask) ?? 0) + curProb);
        totalProb += curProb;
        return;
      }
      if (remTot <= 0) return;
      for (let i = 0; i < groups.length; i++) {
        if (used[i]) continue;
        const g = groups[i];
        const nextRem = remTot - g.totW;
        const nextMask = curMask | g.desMask;
        if (rLow > 0 && g.lowW > 0) {
          used[i] = 1;
          walk(rLow - 1, rHigh, nextRem, nextMask, curProb * (g.lowW / remTot));
          used[i] = 0;
        }
        if (rHigh > 0 && g.highW > 0) {
          used[i] = 1;
          walk(rLow, rHigh - 1, nextRem, nextMask, curProb * (g.highW / remTot));
          used[i] = 0;
        }
      }
    }

    walk(needLow, needHigh, totalAll, 0n, 1);

    if (totalProb <= 0) {
      acc.clear();
      function walkAny(rem: number, remTot: number, curMask: bigint, curProb: number) {
        if (rem === 0) {
          acc.set(curMask, (acc.get(curMask) ?? 0) + curProb);
          totalProb += curProb;
          return;
        }
        if (remTot <= 0) return;
        for (let i = 0; i < groups.length; i++) {
          if (used[i]) continue;
          const g = groups[i];
          used[i] = 1;
          walkAny(rem - 1, remTot - g.totW, curMask | g.desMask, curProb * (g.totW / remTot));
          used[i] = 0;
        }
      }
      walkAny(needLow + needHigh, totalAll, 0n, 1);
    }

    const res =
      totalProb > 0
        ? [...acc].map(([mask, p]) => ({ mask, prob: p / totalProb }))
        : ONE_ZERO_MASK;
    plainDesMaskCache.set(key, res);
    return res;
  }

  const desSingleCache = new Map<string, DesUnveilDist>();
  const desStateCache = new Map<string, DesUnveilDist>();

  function computeSingleUnveil(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    detTargets: number,
    effDesMask: bigint
  ): DesUnveilDist {
    const key = `${side}:${targetIdx}:${draws}:${detTargets}:${effDesMask}`;
    const cached = desSingleCache.get(key);
    if (cached) return cached;

    const detBlocked = new Set<string>();
    for (const t of targets) {
      if ((detTargets & (1 << t.idx)) !== 0) {
        for (const g of t.blockedGroups) detBlocked.add(g);
      }
    }

    const src = (side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter(
      (m) => (modSharedMask(m) & effDesMask) === 0n && !m.groups.some((g) => detBlocked.has(g))
    );
    const totW = src.reduce((s, m) => s + m.weight, 0);
    const k = Math.min(draws, src.length);
    if (src.length === 0 || totW <= 0 || k <= 0) {
      const empty: DesUnveilDist = { hitProb: 0, missByJams: [{ jams: -1, prob: 1 }] };
      desSingleCache.set(key, empty);
      return empty;
    }

    const tIds = targets[targetIdx].matchingIds;

    // The chance of missing from here on depends only on which modifiers are gone, not on their order.
    const memo = new Map<number, number>();
    function missProb(drawn: number, remDraws: number, remWeight: number): number {
      if (remDraws === 0 || remWeight <= 0) return 1;
      const known = memo.get(drawn);
      if (known !== undefined) return known;
      let p = 0;
      for (let i = 0; i < src.length; i++) {
        const bit = 2 ** i; // Not 1 << i: a pool may hold more than 31 modifiers.
        if (Math.floor(drawn / bit) % 2 === 1 || tIds.has(src[i].id)) continue;
        p += (src[i].weight / remWeight) * missProb(drawn + bit, remDraws - 1, remWeight - src[i].weight);
      }
      memo.set(drawn, p);
      return p;
    }

    const missAcc = new Map<number, number>();
    let missTotal = 0;
    for (let i = 0; i < src.length; i++) {
      if (tIds.has(src[i].id)) continue;
      const term = (src[i].weight / totW) * missProb(2 ** i, k - 1, totW - src[i].weight);
      if (term <= 0) continue;
      missTotal += term;
      const jams = desJams(src[i]);
      missAcc.set(jams, (missAcc.get(jams) ?? 0) + term);
    }

    const hitProb = Math.max(0, 1 - missTotal);
    const res: DesUnveilDist = {
      hitProb,
      missByJams: [...missAcc].map(([jams, prob]) => ({ jams, prob })),
    };
    desSingleCache.set(key, res);
    return res;
  }

  function getDesUnveilDist(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    heldMask: number,
    st?: LevelCState
  ): DesUnveilDist {
    const blk = st ? st.blk : 0;
    let detTargets = 0;
    for (const t of targets) {
      const bit = 1 << t.idx;
      if (
        ((heldMask & bit) !== 0 && !t.isDesecrated) ||
        ((blk & bit) !== 0 && (!t.isDesecrated || t.blockedGroups.size === 1))
      ) {
        detTargets |= bit;
      }
    }

    const plain = { lowP: st?.lowP ?? 0, highP: st?.highP ?? 0, lowS: st?.lowS ?? 0, highS: st?.highS ?? 0 };
    if (st) {
      const discount = (junkSide: AffixSide, isLow: boolean) => {
        const field = junkField(junkSide, isLow);
        plain[field] = Math.max(0, plain[field] - 1);
      };
      for (const t of targets) {
        if ((st.blk & (1 << t.idx)) !== 0) discount(blockerSide[t.idx], blockerIsLow[t.idx]);
      }
      const abyssSide = desJunkOf(st.desSlot)?.side;
      if (abyssSide) discount(abyssSide, desJunkIsLow);
    }

    const key = `${side}:${targetIdx}:${draws}:${detTargets}:${plain.lowP}:${plain.highP}:${plain.lowS}:${plain.highS}`;
    const cached = desStateCache.get(key);
    if (cached) return cached;

    const sideMask = sideDesSharedMask[side];
    const distP = plainDesMaskDist('P', plain.lowP, plain.highP);
    const distS = plainDesMaskDist('S', plain.lowS, plain.highS);
    const combinedMasks = new Map<bigint, number>();
    for (const dp of distP) {
      for (const ds of distS) {
        const effMask = (dp.mask | ds.mask) & sideMask;
        combinedMasks.set(effMask, (combinedMasks.get(effMask) ?? 0) + dp.prob * ds.prob);
      }
    }

    let hitProb = 0;
    const missAcc = new Map<number, number>();
    for (const [effDesMask, maskProb] of combinedMasks) {
      const sub = computeSingleUnveil(side, targetIdx, draws, detTargets, effDesMask);
      hitProb += maskProb * sub.hitProb;
      for (const { jams, prob } of sub.missByJams) {
        missAcc.set(jams, (missAcc.get(jams) ?? 0) + maskProb * prob);
      }
    }

    const res: DesUnveilDist = {
      hitProb,
      missByJams: [...missAcc].map(([jams, prob]) => ({ jams, prob })),
    };
    desStateCache.set(key, res);
    return res;
  }

  function getDesUnveilHitProb(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    heldMask: number,
    st?: LevelCState
  ): number {
    return getDesUnveilDist(side, targetIdx, draws, heldMask, st).hitProb;
  }

  function isGroupBlockedByHeld(targetIdx: number, mask: number): boolean {
    const tGroups = targets[targetIdx].blockedGroups;
    for (const other of targets) {
      if (other.idx === targetIdx) continue;
      if ((mask & (1 << other.idx)) === 0) continue;
      for (const g of other.blockedGroups) {
        if (tGroups.has(g)) return true;
      }
    }
    return false;
  }

  let magicStart: ResolvedMagicStart | null = null;
  if (goal.magicStart) {
    if (!canStartFromMagic(profile)) {
      const side = profile.magicLimits.P > 0 ? 'S' : 'P';
      throw new AppError({ code: 'magicModNotInPool', side, baseName: pool.base.name, ilvl: pool.ilvl });
    }
    const prefixMod = pool.prefixes.find((m) => m.id === goal.magicStart!.prefixModId);
    if (!prefixMod) {
      throw new AppError({ code: 'magicModNotInPool', side: 'P', baseName: pool.base.name, ilvl: pool.ilvl });
    }
    const suffixMod = pool.suffixes.find((m) => m.id === goal.magicStart!.suffixModId);
    if (!suffixMod) {
      throw new AppError({ code: 'magicModNotInPool', side: 'S', baseName: pool.base.name, ilvl: pool.ilvl });
    }
    if (modsShareGroup(prefixMod, suffixMod)) {
      throw new AppError({ code: 'magicModsClash' });
    }
    let state: LevelCState = { ...startStateC(), rarity: 1 };
    const clsCtx = { targets, blockerSide, blockerIsLow, whittleRefReq };
    for (const mod of [prefixMod, suffixMod] as const) {
      const cls = classifyMagicMod(clsCtx, mod);
      if (cls.kind === 'target') {
        state = { ...state, mask: state.mask | (1 << cls.targetIdx) };
      } else if (cls.kind === 'blocker') {
        state = {
          ...addJunk(state, mod.side, blockerIsLow[cls.targetIdx], 1),
          blk: state.blk | (1 << cls.targetIdx),
        };
      } else {
        state = addJunk(state, mod.side, cls.kind === 'low', 1);
      }
    }
    magicStart = { state, prefixMod, suffixMod };
  }

  return {
    goal,
    pool,
    profile,
    maxP,
    maxS,
    targets,
    fullMask: (1 << targets.length) - 1,
    whittleRefReq,
    blockerSide,
    blockerIsLow,
    desJunkIsLow,
    magicStart,
    rareRolls: new Map(),
    canRollWithMinLevel,
    getRollDist,
    desJams,
    getDesUnveilDist,
    getDesUnveilHitProb,
    isGroupBlockedByHeld,
  };
}

export function startStateC(): LevelCState {
  return { rarity: 0, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
}

export function stateKeyC(st: LevelCState): string {
  if (st.rarity === 0) return 'S';
  return `${st.rarity}|${st.mask}|${st.lowP}|${st.highP}|${st.lowS}|${st.highS}|${st.blk}|${st.fracId}|${st.desSlot}`;
}

export function isGoalStateC(st: LevelCState, fullMask: number): boolean {
  return st.rarity === 2 && st.mask === fullMask;
}

export function getStateCountsC(st: LevelCState, targets: readonly ResolvedTarget[]) {
  let tP = 0;
  let tS = 0;
  for (let i = 0; i < targets.length; i++) {
    if ((st.mask & (1 << i)) !== 0) {
      if (targets[i].side === 'P') tP++;
      else tS++;
    }
  }
  const otherP = st.lowP + st.highP;
  const otherS = st.lowS + st.highS;
  return {
    tP,
    tS,
    otherP,
    otherS,
    p: tP + otherP,
    s: tS + otherS,
    total: tP + tS + otherP + otherS,
  };
}

interface RawOutcome {
  readonly state: LevelCState;
  /** `stateKeyC(state)`, when it is already known. */
  readonly key?: string;
  readonly prob: number;
}

interface Removal extends RawOutcome {
  /** Side that lost plain junk. Unset when a target, a blocker or abyss junk went, which says nothing about the rest. */
  readonly thinned?: AffixSide;
}

function normalizeTransitions(list: readonly RawOutcome[]) {
  const map = new Map<string, { state: LevelCState; key: string; prob: number }>();
  let sum = 0;
  for (const item of list) {
    if (item.prob <= 0) continue;
    const key = item.key ?? stateKeyC(item.state);
    sum += item.prob;
    const prev = map.get(key);
    if (prev) prev.prob += item.prob;
    else map.set(key, { state: item.state, key, prob: item.prob });
  }
  if (Math.abs(sum - 1) > 1e-6) {
    throw new AppError({ code: 'badProbabilities', sum });
  }
  const inv = 1 / sum;
  const out = [];
  for (const v of map.values()) {
    out.push({ state: v.state, key: v.key, prob: v.prob * inv });
  }
  return out;
}

/**
 * Enumerate all legal PoE2 weapon crafting actions and exact Level C transitions from state `st`.
 * Uses `highJunk req = 85` so Omen of Whittling never optimistically assumes a high-ilvl junk mod
 * is lower than a held target mod.
 */
export function enumerateActionsC(
  st: LevelCState,
  ctx: ResolvedGoalContext
): ActionTransitionList[] {
  if (isGoalStateC(st, ctx.fullMask)) return [];
  const { targets, goal, maxP, maxS, profile } = ctx;
  const maxTotal = maxP + maxS;
  const mech = goal.enabledMechanisms;
  const actions: ActionTransitionList[] = [];

  const activeTiers: readonly CurrencyTier[] = enabledOrbTiers(goal.maxOrbTier ?? 'perfect');

  const transitionsEqual = (
    a: readonly { key: string; prob: number }[],
    b: readonly { key: string; prob: number }[]
  ): boolean => {
    if (a.length !== b.length) return false;
    const mapA = new Map<string, number>();
    for (const x of a) mapA.set(x.key, x.prob);
    for (const y of b) {
      const pa = mapA.get(y.key);
      if (pa === undefined || Math.abs(pa - y.prob) > 1e-7) return false;
    }
    return true;
  };

  const pushAction = (action: TargetedAction, outcomes: readonly RawOutcome[]) => {
    if (outcomes.length === 0) return;
    actions.push({ action, isRestart: false, transitions: normalizeTransitions(outcomes) });
  };

  /** Push normal -> greater -> perfect variants, skipping identical distributions for speed. */
  const pushTieredAction = (
    baseKey: TieredStep,
    buildForMinLvl: (minModLevel: number) => readonly RawOutcome[]
  ) => {
    const family = TIERED_ACTION_BASES[baseKey];
    const emitted: { key: string; prob: number }[][] = [];
    for (const tier of activeTiers) {
      const minLvl = ORB_MIN_MOD_LEVEL[family][tier];
      if (minLvl > 1 && goal.ilvl < minLvl) continue;
      const raw = buildForMinLvl(minLvl);
      if (raw.length === 0) continue;
      const norm = normalizeTransitions(raw);
      if (emitted.some((prev) => transitionsEqual(prev, norm))) continue;
      emitted.push(norm);
      actions.push({
        action: tieredActionKey(baseKey, tier),
        isRestart: false,
        transitions: norm,
      });
    }
  };

  /** Reveal `draws` abyss modifiers on one side, taking the target if it shows up. */
  const unveilOutcomes = (base: LevelCState, side: AffixSide, draws: number, targetIdx: number): RawOutcome[] => {
    const out: RawOutcome[] = [];
    const { hitProb, missByJams } = ctx.getDesUnveilDist(side, targetIdx, draws, base.mask, base);
    if (hitProb > 0) {
      out.push({
        state: { ...base, mask: base.mask | (1 << targetIdx), desSlot: side === 'P' ? 1 : 2 },
        prob: hitProb,
      });
    }
    if (missByJams.length > 0) {
      const missed = addJunk(base, side, ctx.desJunkIsLow, 1);
      for (const { jams, prob } of missByJams) {
        if (prob > 0) {
          out.push({ state: { ...missed, desSlot: desJunkCode(side, jams) }, prob });
        }
      }
    }
    return out;
  };

  /** Roll one random modifier on one side. `thinned` is the side a piece of plain junk was just removed from. */
  const rollOutcomes = (
    from: LevelCState,
    side: AffixSide,
    targetRarity: 1 | 2,
    minModLevel: number,
    thinned?: AffixSide
  ): RawOutcome[] => {
    const base: LevelCState = { ...from, rarity: targetRarity };
    const dist = ctx.getRollDist(
      base.mask | (shutOut(base) & ~base.blk),
      base.lowP + base.highP,
      base.lowS + base.highS,
      side,
      minModLevel,
      base.blk,
      from.rarity !== 2 ? 'drawn' : thinned === side ? 'thinned' : 'settled'
    );
    return dist.map((o) => {
      if (o.kind === 'target') {
        return { state: { ...base, mask: base.mask | (1 << o.targetIdx!) }, prob: o.prob };
      }
      if (o.kind === 'blocker') {
        const junk = addJunk(base, side, ctx.blockerIsLow[o.targetIdx!], 1);
        return { state: { ...junk, blk: base.blk | (1 << o.targetIdx!) }, prob: o.prob };
      }
      return { state: addJunk(base, side, o.kind === 'junk_low', 1), prob: o.prob };
    });
  };

  /** Roll one random modifier on either open side, each equally likely. */
  const addAnyModOutcomes = (
    base: LevelCState,
    targetRarity: 1 | 2,
    minModLevel: number,
    thinned?: AffixSide
  ): RawOutcome[] => {
    const c = getStateCountsC(base, targets);
    const limits = targetRarity === 1 ? profile.magicLimits : profile.rareLimits;
    const canP = c.p < limits.P && ctx.canRollWithMinLevel('P', minModLevel);
    const canS = c.s < limits.S && ctx.canRollWithMinLevel('S', minModLevel);
    if (canP && canS) {
      const onP = rollOutcomes(base, 'P', targetRarity, minModLevel, thinned);
      const onS = rollOutcomes(base, 'S', targetRarity, minModLevel, thinned);
      if (onP.length === 0 || onS.length === 0) return [];
      return [...onP, ...onS].map((o) => ({ state: o.state, prob: o.prob * 0.5 }));
    }
    if (canP) return rollOutcomes(base, 'P', targetRarity, minModLevel, thinned);
    if (canS) return rollOutcomes(base, 'S', targetRarity, minModLevel, thinned);
    return [];
  };

  /** `addAnyModOutcomes` on a Rare item, remembered across actions and states. */
  const addToRare = (base: LevelCState, minModLevel: number, thinned?: AffixSide): readonly RawOutcome[] => {
    const memoKey = `${stateKeyC(base)}#${minModLevel}#${thinned ?? ''}`;
    let outcomes = ctx.rareRolls.get(memoKey);
    if (!outcomes) {
      outcomes = addAnyModOutcomes(base, 2, minModLevel, thinned).map((o) => ({ ...o, key: stateKeyC(o.state) }));
      ctx.rareRolls.set(memoKey, outcomes);
    }
    return outcomes;
  };

  /** Split off junk the state knows more about: blockers, locked junk and the abyss junk. */
  const splitJunk = (base: LevelCState) => {
    const plain = { lowP: base.lowP, highP: base.highP, lowS: base.lowS, highS: base.highS };
    for (const t of targets) {
      if ((base.blk & (1 << t.idx)) !== 0) plain[junkField(ctx.blockerSide[t.idx], ctx.blockerIsLow[t.idx])]--;
    }
    const locked = fracJunkOf(base.fracId);
    if (locked) plain[junkField(locked.side, locked.isLow)]--;
    const abyssSide = desJunkOf(base.desSlot)?.side;
    const abyssField = abyssSide && junkField(abyssSide, ctx.desJunkIsLow);
    const removableAbyssSide = abyssField && plain[abyssField] > 0 ? abyssSide : null;
    if (abyssField && removableAbyssSide) plain[abyssField]--;
    return { plain, removableAbyssSide };
  };

  const getRemovals = (
    base: LevelCState,
    filter: 'ALL' | 'P' | 'S' | 'DES_ONLY' | 'WHITTLING'
  ): Removal[] => {
    const junkReq = (isLow: boolean) => (isLow ? Math.max(1, ctx.whittleRefReq - 20) : 85);
    const skipsSide = (side: AffixSide) => (filter === 'P' || filter === 'S') && filter !== side;
    const buckets: { state: LevelCState; count: number; req: number; thinned?: AffixSide }[] = [];

    for (let i = 0; i < targets.length; i++) {
      if ((base.mask & (1 << i)) === 0) continue;
      if (base.fracId === i) continue;
      const t = targets[i];
      if (skipsSide(t.side)) continue;
      if (filter === 'DES_ONLY' && !t.isDesecrated) continue;
      buckets.push({
        state: {
          ...base,
          mask: base.mask & ~(1 << i),
          desSlot: t.isDesecrated ? 0 : base.desSlot,
        },
        count: 1,
        req: t.minReq,
      });
    }

    const { plain, removableAbyssSide } = splitJunk(base);
    if (filter !== 'DES_ONLY') {
      for (const t of targets) {
        const side = ctx.blockerSide[t.idx];
        if ((base.blk & (1 << t.idx)) === 0 || skipsSide(side)) continue;
        const isLow = ctx.blockerIsLow[t.idx];
        buckets.push({
          state: { ...addJunk(base, side, isLow, -1), blk: base.blk & ~(1 << t.idx) },
          count: 1,
          req: junkReq(isLow),
        });
      }
      for (const side of ['P', 'S'] as const) {
        if (skipsSide(side)) continue;
        for (const isLow of [true, false]) {
          const count = plain[junkField(side, isLow)];
          if (count > 0) buckets.push({ state: addJunk(base, side, isLow, -1), count, req: junkReq(isLow), thinned: side });
        }
      }
    }
    if (removableAbyssSide && !skipsSide(removableAbyssSide)) {
      buckets.push({
        state: { ...addJunk(base, removableAbyssSide, ctx.desJunkIsLow, -1), desSlot: 0 },
        count: 1,
        req: junkReq(ctx.desJunkIsLow),
      });
    }

    if (buckets.length === 0) return [];
    if (filter === 'WHITTLING') {
      const minR = Math.min(...buckets.map((b) => b.req));
      // Which of several high-level modifiers is lowest is not tracked, so only plan around sure removals.
      if (minR >= ctx.whittleRefReq) return [];
      const lowest = buckets.filter((b) => b.req === minR);
      const tot = lowest.reduce((s, b) => s + b.count, 0);
      return lowest.map((b) => ({ state: b.state, prob: b.count / tot, thinned: b.thinned }));
    }
    const tot = buckets.reduce((s, b) => s + b.count, 0);
    return buckets.map((b) => ({ state: b.state, prob: b.count / tot, thinned: b.thinned }));
  };

  if (st.rarity === 0) {
    pushTieredAction('NEW_BASE_TRANSMUTE', (minLvl) => addAnyModOutcomes(st, 1, minLvl));
    return actions;
  }

  const c = getStateCountsC(st, targets);
  const full: Readonly<Record<AffixSide, boolean>> = { P: c.p >= maxP, S: c.s >= maxS };
  const restartState = startStateC();
  actions.push({
    action: 'RESTART',
    isRestart: true,
    transitions: [{ state: restartState, key: stateKeyC(restartState), prob: 1 }],
  });

  // The junk locked in for good keeps a target out, so nothing but a new base helps.
  if (st.fracId === FRAC_DEAD) return actions;

  if (st.rarity === 1) {
    // An empty Magic item is worth no more than a new base, so only plan around ones that hold something.
    if (c.total > 0) pushTieredAction('AUGMENT', (minLvl) => addAnyModOutcomes(st, 1, minLvl));
    pushTieredAction('REGAL', (minLvl) => addAnyModOutcomes(st, 2, minLvl));
    if (mech.essences && profile.allowEssences) {
      for (const t of targets) {
        // Perfect essences only work on Rare items.
        if (!t.essence || t.essence.tier === 'perfect') continue;
        if ((st.mask & (1 << t.idx)) !== 0) continue;
        if (shutOut(st) & (1 << t.idx)) continue;
        if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
        if (full[t.side]) continue;
        pushAction(`ESSENCE_REGAL:${t.idx}`, [{ state: { ...st, rarity: 2, mask: st.mask | (1 << t.idx) }, prob: 1 }]);
      }
    }
    pushAction('ANNUL', getRemovals(st, 'ALL'));
    if (mech.omens) {
      pushAction('OMEN_SINISTRAL_ANNUL', getRemovals(st, 'P'));
      pushAction('OMEN_DEXTRAL_ANNUL', getRemovals(st, 'S'));
    }
    return actions;
  }

  if (c.total < maxTotal) {
    pushTieredAction('EXALT', (minLvl) => addToRare(st, minLvl));
    if (mech.omens) {
      for (const [side, name] of [
        ['P', 'OMEN_SINISTRAL_EXALT'],
        ['S', 'OMEN_DEXTRAL_EXALT'],
      ] as const) {
        if (full[side]) continue;
        pushTieredAction(name, (minLvl) =>
          ctx.canRollWithMinLevel(side, minLvl) ? rollOutcomes(st, side, 2, minLvl) : []
        );
      }
    }
  }

  const addAfter = (rems: readonly Removal[], minModLevel: number): RawOutcome[] => {
    const out: RawOutcome[] = [];
    for (const r of rems) {
      const adds = addToRare(r.state, minModLevel, r.thinned);
      if (adds.length === 0) return [];
      for (const a of adds) out.push({ state: a.state, key: a.key, prob: r.prob * a.prob });
    }
    return out;
  };

  const remAll = getRemovals(st, 'ALL');
  const remP = getRemovals(st, 'P');
  const remS = getRemovals(st, 'S');

  pushTieredAction('CHAOS', (minLvl) => addAfter(remAll, minLvl));
  pushAction('ANNUL', remAll);
  if (mech.omens) {
    pushTieredAction('OMEN_SINISTRAL_ERASURE_CHAOS', (minLvl) => addAfter(remP, minLvl));
    pushAction('OMEN_SINISTRAL_ANNUL', remP);
    pushTieredAction('OMEN_DEXTRAL_ERASURE_CHAOS', (minLvl) => addAfter(remS, minLvl));
    pushAction('OMEN_DEXTRAL_ANNUL', remS);
    const remWhittle = getRemovals(st, 'WHITTLING');
    pushTieredAction('OMEN_WHITTLING_CHAOS', (minLvl) => addAfter(remWhittle, minLvl));
  }

  if (mech.desecration && st.desSlot !== 0) pushAction('OMEN_LIGHT_ANNUL', getRemovals(st, 'DES_ONLY'));

  if (mech.essences && profile.allowEssences) {
    for (const t of targets) {
      if (t.essence?.tier !== 'perfect') continue;
      if ((st.mask & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      // A full side forces the removal onto that side to make room for the new modifier.
      const sideFull = full[t.side];
      const withTarget = (rems: readonly RawOutcome[]): RawOutcome[] =>
        rems.map((r) => ({ state: { ...r.state, mask: r.state.mask | (1 << t.idx) }, prob: r.prob }));
      pushAction(`ESSENCE_PERFECT:${t.idx}`, withTarget(sideFull ? (t.side === 'P' ? remP : remS) : remAll));
      if (!mech.omens) continue;
      // An omen that removes from the other side cannot make room on a full one.
      if (!sideFull || t.side === 'P') pushAction(`ESSENCE_SINISTRAL_CRYST:${t.idx}`, withTarget(remP));
      if (!sideFull || t.side === 'S') pushAction(`ESSENCE_DEXTRAL_CRYST:${t.idx}`, withTarget(remS));
    }
  }

  if (mech.fracture && st.fracId === -1) {
    // PoE2 1.0.0: Fracturing Orbs require >= 4 fracturable (non-desecrated) modifiers and cannot hit desecrated mods.
    let fracturableTargets = 0;
    for (let i = 0; i < targets.length; i++) {
      if ((st.mask & (1 << i)) !== 0 && !targets[i].isDesecrated) fracturableTargets++;
    }
    const { plain, removableAbyssSide } = splitJunk(st);
    const plainSum = plain.lowP + plain.highP + plain.lowS + plain.highS;
    const dead = c.otherP + c.otherS - (removableAbyssSide ? 1 : 0) - plainSum;
    const fracturable = fracturableTargets + plainSum + dead;
    if (fracturable >= 4) {
      const fracOut: RawOutcome[] = [];
      for (let i = 0; i < targets.length; i++) {
        if ((st.mask & (1 << i)) !== 0 && !targets[i].isDesecrated) {
          fracOut.push({ state: { ...st, fracId: i }, prob: 1 / fracturable });
        }
      }
      for (const isLow of [false, true]) {
        for (const side of ['P', 'S'] as const) {
          const count = plain[junkField(side, isLow)];
          if (count > 0) {
            fracOut.push({ state: { ...st, fracId: fracJunkCode(side, isLow) }, prob: count / fracturable });
          }
        }
      }
      if (dead > 0) {
        fracOut.push({ state: { ...st, fracId: FRAC_DEAD }, prob: dead / fracturable });
      }
      pushAction('FRACTURE', fracOut);
    }
  }

  if (mech.desecration && st.desSlot === 0) {
    for (const t of targets) {
      if (!t.isDesecrated) continue;
      if (((st.mask | st.blk) & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      if (full[t.side]) continue;
      const name = t.side === 'P' ? 'DESECRATE_SINISTRAL' : 'DESECRATE_DEXTRAL';
      pushAction(`${name}:${t.idx}`, unveilOutcomes(st, t.side, 3, t.idx));
      pushAction(`${name}_ECHOES:${t.idx}`, unveilOutcomes(st, t.side, 6, t.idx));
    }
  }

  return actions;
}
