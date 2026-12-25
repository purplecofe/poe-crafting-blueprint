import { isRareOnlyBase } from '../data/baseRules';
import { AppError } from '../errors';
import {
  ALL_MIN_MOD_LEVELS,
  BLOODMARK_MIN_ILVL,
  BLOODVIALS,
  canStartFromMagic,
  DESECRATED_SLOT_SHARE,
  enabledOrbTiers,
  lichOfModId,
  modsShareGroup,
  ORB_MIN_MOD_LEVEL,
  profileOfBase,
  type ActionTransitionList,
  type AffixSide,
  type BloodvialId,
  type CraftingGoal,
  type CurrencyTier,
  type ItemCategoryProfile,
  type LevelCState,
  type LichId,
  type ResolvedMod,
  type ResolvedTarget,
  type ResolvedWeaponPool,
} from '../data/types';
import {
  abyssBoneToggleId,
  disabledEssenceTiersFromOffSet,
  essenceTierToggleId,
  findEssenceForMods,
  markToggleId,
  offSetFromGoal,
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
  readonly missByJams: readonly { readonly jams: number; readonly isLow: boolean; readonly prob: number }[];
}

/** Adds up the chances of missing with junk that behaves the same. */
function missAccumulator() {
  const byKind = new Map<string, { jams: number; isLow: boolean; prob: number }>();
  return {
    add(jams: number, isLow: boolean, prob: number) {
      if (prob <= 0) return;
      const key = `${jams}:${isLow ? 1 : 0}`;
      const prev = byKind.get(key);
      if (prev) prev.prob += prob;
      else byKind.set(key, { jams, isLow, prob });
    },
    list: () => [...byKind.values()],
  };
}

export interface ResolvedMagicStart {
  readonly state: LevelCState;
  readonly mods: readonly ResolvedMod[];
}

/** Plain junk on the Rare item the player starts from. Unlike junk rolled later, it is known exactly. */
export interface KnownJunk {
  readonly mod: ResolvedMod;
  readonly isLow: boolean;
  readonly crafted: boolean;
}

/**
 * What is still worth remembering of the known junk once some of it is gone. Remembering all of it multiplies the
 * states for little gain, so after `forgetAfter` pieces only what is locked or takes up the crafted slot stays.
 */
export function rememberKnown(known: number, kfrac: number, list: readonly KnownJunk[], forgetAfter: number): number {
  let gone = 0;
  let keep = 0;
  list.forEach((k, i) => {
    if (!((known >> i) & 1)) gone++;
    else if (k.crafted || kfrac === i + 1) keep |= 1 << i;
  });
  return gone >= forgetAfter ? keep : known;
}

/** Pieces of known junk that may go before the rest is forgotten, unless the state cap asks for less. */
export const FORGET_AFTER = 2;
/** desSlot code: the starting item's ordinary target was put there by a desecration. */
export const DES_PLAIN_TARGET = 31;
/** craftedId code: the starting item's crafted modifier is not a target, and is still on it. */
export const CRAFTED_JUNK = 6;

export type MagicModClass =
  | { readonly kind: 'target' | 'blocker'; readonly targetIdx: number }
  | { readonly kind: 'low' | 'high' };

export function classifyMagicMod(
  ctx: Pick<ResolvedGoalContext, 'targets' | 'blockerSide' | 'blockerIsLow' | 'whittleRefReq' | 'trackLow'>,
  mod: ResolvedMod
): MagicModClass {
  const hit = ctx.targets.find((t) => t.matchingIds.has(mod.id));
  if (hit) return { kind: 'target', targetIdx: hit.idx };
  const blocked = ctx.targets.find(
    (t) => ctx.blockerSide[t.idx] === mod.side && mod.groups.some((g) => t.blockedGroups.has(g))
  );
  if (blocked) return { kind: 'blocker', targetIdx: blocked.idx };
  return { kind: ctx.trackLow && mod.requiredLevel < ctx.whittleRefReq ? 'low' : 'high' };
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
  /** Whether junk tiers are split into low/high for Omen of Whittling (only needed when omens are enabled). */
  readonly trackLow: boolean;
  /** Whether a Regal Essence must set craftedId (only needed when a Perfect Essence target exists). */
  readonly trackCrafted: boolean;
  /** Per target: the side its blocking junk rolls on. Some abyss modifiers share a group with the other side. */
  readonly blockerSide: readonly AffixSide[];
  /** Per target: whether junk blocking it counts as low-level for Omen of Whittling. */
  readonly blockerIsLow: readonly boolean[];
  readonly magicStart: ResolvedMagicStart | null;
  readonly rareStart: ResolvedMagicStart | null;
  /** Plain junk of `rareStart`, which `LevelCState.known` refers to. */
  readonly known: readonly KnownJunk[];
  readonly forgetAfter: number;
  /** Target that `DES_PLAIN_TARGET` stands for, or -1. */
  readonly desPlainTarget: number;
  /** Target that the starting item's crafted modifier keeps out, or -1. */
  readonly craftedBlocks: number;
  /** Whether a new base (white or fresh Magic) can be worked on. Without that, an item that goes wrong cannot be replaced. */
  readonly canRestart: boolean;
  /** What one random modifier can add to a Rare item, by state key, orb minimum level and thinned side. Many removals lead to the same item. */
  readonly rareRolls: Map<string, readonly RawOutcome[]>;
  /** Index of the target an abyss modifier blocks, or -1. */
  desJams(m: ResolvedMod): number;
  /** Whether the player allows a currency, by its toggle id. */
  isCurrencyOn(id: string): boolean;
  canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean;
  getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel?: number,
    blk?: number,
    history?: JunkHistory,
    known?: number
  ): readonly RollOutcome[];
  getExpectedOpenWeight(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel?: number,
    blk?: number,
    history?: JunkHistory,
    known?: number
  ): number;
  getDesUnveilDist(
    side: AffixSide,
    targetIdx: number,
    rerolls: number,
    heldMask: number,
    st?: LevelCState,
    lich?: LichId | null
  ): DesUnveilDist;
  getDesUnveilHitProb(
    side: AffixSide,
    targetIdx: number,
    rerolls: number,
    heldMask: number,
    st?: LevelCState,
    lich?: LichId | null
  ): number;
  isGroupBlockedByHeld(targetIdx: number, mask: number): boolean;
  getBloodmarkDist(targetIdx: number, mask: number, occupied?: number): readonly RollOutcome[];
}

/** desSlot codes for abyss junk: 3..30 = (side P/S, jams -1..5, isLow false/true). */
export function desJunkCode(side: AffixSide, jams: number, isLow: boolean): number {
  const half = jams < 0 ? (side === 'P' ? 0 : 1) : (side === 'P' ? 2 : 8) + jams;
  return 3 + half * 2 + (isLow ? 1 : 0);
}

export function desJunkOf(desSlot: number): { side: AffixSide; jams: number; isLow: boolean } | null {
  if (desSlot < 3 || desSlot === DES_PLAIN_TARGET) return null;
  const idx = desSlot - 3;
  const isLow = (idx & 1) === 1;
  const half = idx >> 1;
  if (half < 2) return { side: half === 0 ? 'P' : 'S', jams: -1, isLow };
  return half < 8 ? { side: 'P', jams: half - 2, isLow } : { side: 'S', jams: half - 8, isLow };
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
 * Mean of 1 / (weight still rollable) and mean remaining weight when `count` unknown junk groups already
 * sit on the side. `open` is the weight known to be rollable.
 */
function junkRemainingStats(
  junk: readonly number[],
  remaining: number,
  open: number,
  count: number,
  history: JunkHistory
): { readonly meanInv: number; readonly meanRem: number } {
  const total = junk.reduce((a, w) => a + w, 0);
  const size = Math.min(count, junk.length);
  const inverse = (taken: number) => 1 / Math.max(remaining - taken, open, 1);
  const remW = (taken: number) => Math.max(open, remaining - taken);
  if (size <= 0 || total <= 0) return { meanInv: inverse(0), meanRem: remW(0) };

  if (history === 'drawn') {
    const draw = (rest: readonly number[], taken: number, left: number): { inv: number; rem: number } => {
      if (left === 0) return { inv: inverse(taken), rem: remW(taken) };
      let inv = 0;
      let rem = 0;
      rest.forEach((w, i) => {
        const sub = draw(rest.filter((_, j) => j !== i), taken + w, left - 1);
        const p = w / (total - taken);
        inv += p * sub.inv;
        rem += p * sub.rem;
      });
      return { inv, rem };
    };
    const r = draw(junk, 0, size);
    return { meanInv: r.inv, meanRem: r.rem };
  }

  let mass = 0;
  let sumInv = 0;
  let sumRem = 0;
  const choose = (from: number, left: number, product: number, taken: number): void => {
    if (left === 0) {
      // The lost piece can have been any group not in the set, in proportion to its weight.
      const p = history === 'thinned' ? product * (total - taken) : product;
      mass += p;
      sumInv += p * inverse(taken);
      sumRem += p * remW(taken);
      return;
    }
    for (let i = from; i <= junk.length - left; i++) {
      choose(i + 1, left - 1, product * (junk[i] / total), taken + junk[i]);
    }
  };
  choose(0, size, 1, 0);
  return mass > 0
    ? { meanInv: sumInv / mass, meanRem: sumRem / mass }
    : { meanInv: inverse(total), meanRem: remW(total) };
}

export function resolveGoalContext(
  pool: ResolvedWeaponPool,
  goal: CraftingGoal,
  forgetAfter = FORGET_AFTER
): ResolvedGoalContext {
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

  const offSet = offSetFromGoal(goal.enabledMechanisms, goal.disabledCurrencies);
  const disabledEssenceTiers = disabledEssenceTiersFromOffSet(offSet);
  const isCurrencyOn = (id: string) => !offSet.has(id);

  const targets: ResolvedTarget[] = goal.targets.map((spec, idx) => {
    const searchPool = spec.isBloodmarked
      ? pool.bloodmarkedSuffixes
      : spec.isEssenceOnly
      ? pool.essenceMods.filter((m) => m.side === spec.side)
      : spec.isHeldOnly
      ? pool.heldOnlyMods.filter((m) => m.side === spec.side && (m.domain === 'desecrated') === spec.isDesecrated)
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
      !spec.isDesecrated && !spec.isBloodmarked && spec.essenceName !== null
        ? findEssenceForMods(pool.base.itemClass, matchingIds, disabledEssenceTiers)
        : null;

    let bloodvialId: BloodvialId | null = null;
    if (spec.isBloodmarked) {
      const candidateVials = new Set<BloodvialId>();
      for (const m of matchingMods) for (const v of m.bloodvials ?? []) if (isCurrencyOn(markToggleId(BLOODVIALS[v]))) candidateVials.add(v);
      let bestRate = -1;
      for (const v of candidateVials) {
        let hitW = 0;
        let totW = 0;
        for (const m of pool.bloodmarkedSuffixes) {
          if (!m.bloodvials?.includes(v)) continue;
          totW += m.weight;
          if (matchingIds.has(m.id)) hitW += m.weight;
        }
        const rate = totW > 0 ? hitW / totW : 0;
        if (rate > bestRate || (rate === bestRate && v === profile.defaultBloodvial)) {
          bestRate = rate;
          bloodvialId = v;
        }
      }
    }

    let lich: LichId | null = null;
    if (spec.isDesecrated && profile.allowLichOmens) {
      const liches = new Set(matchingMods.map((m) => lichOfModId(m.id)));
      if (liches.size === 1) lich = [...liches][0];
    }

    return {
      idx,
      label: spec.label,
      side: spec.side,
      isDesecrated: spec.isDesecrated,
      isBloodmarked: Boolean(spec.isBloodmarked),
      bloodvialId,
      bloodvial: bloodvialId ? BLOODVIALS[bloodvialId] : null,
      lich,
      essence,
      matchingMods,
      matchingIds,
      blockedGroups,
      minReq,
      baseSideRollProb: sideTotal > 0 ? totalWeight / sideTotal : 0,
    };
  });

  const nonDesTargets = targets.filter((t) => !t.isDesecrated && !t.isBloodmarked);
  const whittleRefReq = Math.min(...(nonDesTargets.length > 0 ? nonDesTargets : targets).map((t) => t.minReq));
  const trackLow = goal.enabledMechanisms.omens;
  const trackCrafted = targets.some((t) => t.essence?.tier === 'perfect');
  const isLowLevel = (req: number) => trackLow && req < whittleRefReq;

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
    (t) => trackLow && lowLevelShare(sideMods(blockerSide[t.idx]).filter((m) => isBlocker(m, t)), whittleRefReq) === 1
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
      lowJunkFrac: trackLow ? lowLevelShare(mods.filter(isPlainJunk), whittleRefReq) : 0,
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
        t.isDesecrated || t.isBloodmarked
          ? 0
          : t.matchingMods.reduce((sum, m) => sum + (m.requiredLevel >= minLvl ? m.weight : 0), 0)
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

  // Filled in once the starting item is resolved; rolls only happen after that.
  let known: readonly KnownJunk[] = [];

  const rollDistCache = new Map<string, { readonly dist: readonly RollOutcome[]; readonly openWeight: number }>();

  function computeRollEntry(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn',
    knownBits = 0
  ): { readonly dist: readonly RollOutcome[]; readonly openWeight: number } {
    const isP = side === 'P';
    const tp = getTierPool(minModLevel);
    const { totalWeight, groupWeights } = tp.sides[side];
    const held = known.filter((_, i) => knownBits & (1 << i));
    const onSide = targets.filter((t) => t.side === side || blockerSide[t.idx] === side);
    const targetW = (t: ResolvedTarget) => (t.side === side ? tp.targetWeight[t.idx] : 0);
    const blockerW = (t: ResolvedTarget) => (blockerSide[t.idx] === side ? tp.blockerWeight[t.idx] : 0);
    const sideBits = onSide.reduce((a, t) => a | (1 << t.idx), 0);
    const taken = (mask | blk) & sideBits;
    const blockers = onSide.filter((t) => blockerSide[t.idx] === side && blk & (1 << t.idx)).length;
    const plainJunk = Math.max(0, Math.min(isP ? maxP : maxS, isP ? otherP : otherS) - blockers - held.filter((k) => k.mod.side === side).length);
    const cacheKey = `${tp.minModLevel}:${side}:${mask & sideBits}:${blk & sideBits}:${plainJunk}:${history}:${knownBits}`;
    const hit = rollDistCache.get(cacheKey);
    if (hit) return hit;

    // Known junk shuts out exactly its own groups, on either side.
    let lowJunkFrac = tp.sides[side].lowJunkFrac;
    const shut = new Set<string>();
    if (held.length > 0) {
      const mods = sideMods(side).filter((m) => m.requiredLevel >= tp.minModLevel);
      for (const m of mods) if (held.some((k) => modsShareGroup(k.mod, m))) shut.add(m.primaryGroup);
      if (trackLow) lowJunkFrac = lowLevelShare(mods.filter((m) => isPlainJunk(m) && !shut.has(m.primaryGroup)), whittleRefReq);
    }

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
    for (const g of shut) if (!targetGroups.has(g)) remaining -= groupWeights.get(g) ?? 0;
    const junkGroups = [...groupWeights]
      .filter(([g]) => !targetGroups.has(g) && !shut.has(g))
      .map(([, w]) => w);
    // A perfect orb can only pick from a few groups; when junk may fill them all, it might do nothing.
    if (open === 0 && junkGroups.length <= plainJunk) {
      const empty = { dist: [], openWeight: 0 };
      rollDistCache.set(cacheKey, empty);
      return empty;
    }
    const { meanInv, meanRem } = junkRemainingStats(junkGroups, remaining, open, plainJunk, history);

    const outcomes: RollOutcome[] = [];
    let sum = 0;
    const push = (kind: 'target' | 'blocker', targetIdx: number, weight: number) => {
      if (weight <= 0) return;
      outcomes.push({ kind, targetIdx, prob: weight * meanInv });
      sum += weight * meanInv;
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
    const entry = { dist, openWeight: meanRem };
    rollDistCache.set(cacheKey, entry);
    return entry;
  }

  function getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn',
    knownBits = 0
  ): readonly RollOutcome[] {
    return computeRollEntry(mask, otherP, otherS, side, minModLevel, blk, history, knownBits).dist;
  }

  function getExpectedOpenWeight(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn',
    knownBits = 0
  ): number {
    return computeRollEntry(mask, otherP, otherS, side, minModLevel, blk, history, knownBits).openWeight;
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
      if (isLowLevel(m.requiredLevel)) entry.lowW += m.weight;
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
  const boneMinLvl = profile.abyssBone.minModLevel;

  const expJams = (m: ResolvedMod) =>
    targets.findIndex((t) => !t.isDesecrated && m.groups.some((g) => t.blockedGroups.has(g)));

  interface UnveilEntry {
    readonly isDes: boolean;
    readonly lich: LichId | null;
    readonly groups: readonly string[];
    readonly totW: number;
    readonly targetW: number;
    readonly lowMissW: number;
    readonly highMissW: number;
    readonly jams: number;
  }

  function stepPoolShare(wDes: number, wExp: number): readonly [number, number] {
    if (wDes > 0 && wExp > 0) return [DESECRATED_SLOT_SHARE, 1 - DESECRATED_SLOT_SHARE];
    if (wDes > 0) return [1, 0];
    if (wExp > 0) return [0, 1];
    return [0, 0];
  }

  function computeSingleUnveil(
    side: AffixSide,
    targetIdx: number,
    detTargets: number,
    effDesMask: bigint,
    lich: LichId | null
  ): DesUnveilDist {
    const key = `${side}:${targetIdx}:${detTargets}:${effDesMask}:${lich ?? ''}`;
    const cached = desSingleCache.get(key);
    if (cached) return cached;

    const detBlocked = new Set<string>();
    for (const t of targets) {
      if ((detTargets & (1 << t.idx)) !== 0) {
        for (const g of t.blockedGroups) detBlocked.add(g);
      }
    }

    const tIds = targets[targetIdx].matchingIds;
    const isOk = (m: ResolvedMod) =>
      (modSharedMask(m) & effDesMask) === 0n && !m.groups.some((g) => detBlocked.has(g));

    const entries: UnveilEntry[] = [];
    const desSrc = (side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter(isOk);
    for (const m of desSrc) {
      if (m.weight <= 0) continue;
      const isTarget = tIds.has(m.id);
      const missW = isTarget ? 0 : m.weight;
      const isLow = isLowLevel(m.requiredLevel);
      entries.push({
        isDes: true,
        lich: lichOfModId(m.id),
        groups: m.groups,
        totW: m.weight,
        targetW: isTarget ? m.weight : 0,
        lowMissW: isLow ? missW : 0,
        highMissW: isLow ? 0 : missW,
        jams: isTarget ? -1 : desJams(m),
      });
    }

    // Group normal explicits by primaryGroup; every mod in one primaryGroup shares the same `groups`.
    const expByGroup = new Map<string, {
      groups: readonly string[];
      totW: number;
      lowMissW: number;
      highMissW: number;
      jams: number;
    }>();
    const expSrc = (side === 'P' ? pool.prefixes : pool.suffixes).filter(
      (m) => m.requiredLevel >= boneMinLvl && isOk(m)
    );
    for (const m of expSrc) {
      if (m.weight <= 0) continue;
      let grp = expByGroup.get(m.primaryGroup);
      if (!grp) {
        grp = { groups: m.groups, totW: 0, lowMissW: 0, highMissW: 0, jams: expJams(m) };
        expByGroup.set(m.primaryGroup, grp);
      }
      grp.totW += m.weight;
      if (isLowLevel(m.requiredLevel)) grp.lowMissW += m.weight;
      else grp.highMissW += m.weight;
    }
    for (const grp of expByGroup.values()) {
      entries.push({
        isDes: false,
        lich: null,
        groups: grp.groups,
        totW: grp.totW,
        targetW: 0,
        lowMissW: grp.lowMissW,
        highMissW: grp.highMissW,
        jams: grp.jams,
      });
    }

    const n = entries.length;
    if (n === 0) {
      const empty: DesUnveilDist = { hitProb: 0, missByJams: [{ jams: -1, isLow: false, prob: 1 }] };
      desSingleCache.set(key, empty);
      return empty;
    }

    let wDes0 = 0;
    let wExp0 = 0;
    let tDes0 = 0;
    let wLich0 = 0;
    for (const e of entries) {
      if (e.isDes) {
        wDes0 += e.totW;
        tDes0 += e.targetW;
        if (lich && e.lich === lich) wLich0 += e.totW;
      } else {
        wExp0 += e.totW;
      }
    }
    const useLichOnFirst = lich !== null && wLich0 > 0;

    const conflicts: number[][] = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j || entries[i].groups.some((g) => entries[j].groups.includes(g))) {
          conflicts[i].push(j);
        }
      }
    }

    const [pDes1, pExp1] = stepPoolShare(wDes0, wExp0);
    const misses = missAccumulator();
    let missTotal = 0;

    const blockedCnt = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const e1 = entries[i];
      if (useLichOnFirst && e1.lich !== lich) continue;
      const missW1 = e1.lowMissW + e1.highMissW;
      if (missW1 <= 0) continue;
      const p1 = useLichOnFirst
        ? e1.totW / wLich0
        : (e1.isDes ? (pDes1 / wDes0) : (pExp1 / wExp0)) * e1.totW;
      const term1 = p1 * (missW1 / e1.totW);
      const lowShare1 = e1.lowMissW / missW1;
      const highShare1 = e1.highMissW / missW1;

      let wDes1 = wDes0;
      let wExp1 = wExp0;
      let tDes1 = tDes0;
      for (const c of conflicts[i]) {
        if (blockedCnt[c]++ === 0) {
          const ec = entries[c];
          if (ec.isDes) { wDes1 -= ec.totW; tDes1 -= ec.targetW; }
          else wExp1 -= ec.totW;
        }
      }

      if (wDes1 + wExp1 <= 0) {
        missTotal += term1;
        misses.add(e1.jams, true, term1 * lowShare1);
        misses.add(e1.jams, false, term1 * highShare1);
      } else {
        const [pDes2, pExp2] = stepPoolShare(wDes1, wExp1);
        let e1Miss = 0;
        for (let j = 0; j < n; j++) {
          if (blockedCnt[j] > 0) continue;
          const e2 = entries[j];
          const missW2 = e2.lowMissW + e2.highMissW;
          if (missW2 <= 0) continue;
          const p2 = (e2.isDes ? (pDes2 / wDes1) : (pExp2 / wExp1)) * e2.totW;
          const term2 = term1 * p2 * (missW2 / e2.totW);

          let wDes2 = wDes1;
          let wExp2 = wExp1;
          let tDes2 = tDes1;
          for (const c of conflicts[j]) {
            if (blockedCnt[c]++ === 0) {
              const ec = entries[c];
              if (ec.isDes) { wDes2 -= ec.totW; tDes2 -= ec.targetW; }
              else wExp2 -= ec.totW;
            }
          }

          let missProb3 = 1;
          if (wDes2 + wExp2 > 0) {
            // Only abyss modifiers can be the target.
            const [pDes3] = stepPoolShare(wDes2, wExp2);
            const hitProb3 = wDes2 > 0 ? pDes3 * (tDes2 / wDes2) : 0;
            missProb3 = Math.max(0, 1 - hitProb3);
          }
          e1Miss += term2 * missProb3;

          for (const c of conflicts[j]) blockedCnt[c]--;
        }
        missTotal += e1Miss;
        misses.add(e1.jams, true, e1Miss * lowShare1);
        misses.add(e1.jams, false, e1Miss * highShare1);
      }

      for (const c of conflicts[i]) blockedCnt[c]--;
    }

    const hitProb = Math.max(0, 1 - missTotal);
    const res: DesUnveilDist = {
      hitProb,
      missByJams: misses.list(),
    };
    desSingleCache.set(key, res);
    return res;
  }

  function getDesUnveilDist(
    side: AffixSide,
    targetIdx: number,
    rerolls: number,
    heldMask: number,
    st?: LevelCState,
    lich: LichId | null = null
  ): DesUnveilDist {
    const blk = st ? st.blk : 0;
    let detTargets = 0;
    for (const t of targets) {
      const bit = 1 << t.idx;
      if (
        ((heldMask & bit) !== 0 && !t.isDesecrated && !t.isBloodmarked) ||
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
      const abyss = desJunkOf(st.desSlot);
      if (abyss) discount(abyss.side, abyss.isLow);
    }

    const key = `${side}:${targetIdx}:${rerolls}:${detTargets}:${plain.lowP}:${plain.highP}:${plain.lowS}:${plain.highS}:${lich ?? ''}`;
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
    const misses = missAccumulator();
    for (const [effDesMask, maskProb] of combinedMasks) {
      const single = computeSingleUnveil(side, targetIdx, detTargets, effDesMask, lich);
      const effHit = rerolls > 0 ? single.hitProb + (1 - single.hitProb) * single.hitProb : single.hitProb;
      const missScale = rerolls > 0 ? 1 - single.hitProb : 1;
      hitProb += maskProb * effHit;
      for (const { jams, isLow, prob } of single.missByJams) {
        misses.add(jams, isLow, maskProb * missScale * prob);
      }
    }

    const res: DesUnveilDist = {
      hitProb,
      missByJams: misses.list(),
    };
    desStateCache.set(key, res);
    return res;
  }

  function getDesUnveilHitProb(
    side: AffixSide,
    targetIdx: number,
    rerolls: number,
    heldMask: number,
    st?: LevelCState,
    lich: LichId | null = null
  ): number {
    return getDesUnveilDist(side, targetIdx, rerolls, heldMask, st, lich).hitProb;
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
    const requestedIds = goal.magicStart.modIds;
    if (!canStartFromMagic(profile) || requestedIds.length === 0) {
      const side = profile.magicLimits.P > 0 ? 'P' : 'S';
      throw new AppError({ code: 'magicModNotInPool', side, baseName: pool.base.name, ilvl: pool.ilvl });
    }
    const missingSide: AffixSide = profile.magicLimits.S > 0 && profile.magicLimits.P === 0 ? 'S' : 'P';
    const resolvedMods: ResolvedMod[] = [];
    let pCnt = 0;
    let sCnt = 0;
    for (const modId of requestedIds) {
      const mod = pool.prefixes.find((m) => m.id === modId) ?? pool.suffixes.find((m) => m.id === modId);
      if (!mod) {
        throw new AppError({ code: 'magicModNotInPool', side: missingSide, baseName: pool.base.name, ilvl: pool.ilvl });
      }
      if (mod.side === 'P') {
        pCnt++;
        if (pCnt > profile.magicLimits.P) {
          throw new AppError({ code: 'magicModNotInPool', side: 'P', baseName: pool.base.name, ilvl: pool.ilvl });
        }
      } else {
        sCnt++;
        if (sCnt > profile.magicLimits.S) {
          throw new AppError({ code: 'magicModNotInPool', side: 'S', baseName: pool.base.name, ilvl: pool.ilvl });
        }
      }
      if (resolvedMods.some((existing) => modsShareGroup(existing, mod))) {
        throw new AppError({ code: 'magicModsClash' });
      }
      resolvedMods.push(mod);
    }
    let state: LevelCState = { ...startStateC(), rarity: 1 };
    const clsCtx = { targets, blockerSide, blockerIsLow, whittleRefReq, trackLow };
    for (const mod of resolvedMods) {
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
    magicStart = { state, mods: resolvedMods };
  }

  let rareStart: ResolvedMagicStart | null = null;
  let desPlainTarget = -1;
  let craftedBlocks = -1;
  if (goal.rareStart) {
    const spec = goal.rareStart;
    const possible = rareStartMods(pool);
    const mods = spec.modIds.map((id, mod) => {
      const found = possible.find((m) => m.id === id);
      if (!found) throw new AppError({ code: 'rareModNotOnBase', mod, baseName: pool.base.name, ilvl: pool.ilvl });
      return found;
    });
    const count = (side: AffixSide) => mods.filter((m) => m.side === side).length;
    if (mods.length === 0 || count('P') > maxP || count('S') > maxS) {
      throw new AppError({ code: 'rareModsOverfull', used: { P: count('P'), S: count('S') }, maxP, maxS });
    }
    if (mods.some((m, i) => mods.slice(i + 1).some((other) => modsShareGroup(m, other)))) {
      throw new AppError({ code: 'magicModsClash' });
    }
    const abyss = mods.filter((m) => m.domain === 'desecrated' || m.id === spec.desecrated);
    // Bloodvials always leave their modifier fractured, and an item holds one fractured modifier at most.
    const locked = mods.filter((m) => m.domain === 'bloodmarked' || m.id === spec.fractured);
    if (abyss.length > 1 || locked.length > 1 || abyss.some((m) => locked.includes(m))) {
      throw new AppError({ code: 'rareSourcesClash' });
    }

    let state: LevelCState = { ...startStateC(), rarity: 2 };
    const junk: KnownJunk[] = [];
    let kfrac = 0;
    for (const mod of mods) {
      const cls = classifyMagicMod({ targets, blockerSide, blockerIsLow, whittleRefReq, trackLow }, mod);
      const isLow = isLowLevel(mod.requiredLevel);
      const isLocked = locked.includes(mod);
      const isCrafted = mod.id === spec.crafted;
      if (cls.kind === 'target') {
        state = { ...state, mask: state.mask | (1 << cls.targetIdx) };
        if (isLocked) state = { ...state, fracId: cls.targetIdx };
        if (isCrafted && trackCrafted) state = { ...state, craftedId: cls.targetIdx };
        if (abyss.includes(mod)) {
          const plain = mod.domain !== 'desecrated';
          if (plain) desPlainTarget = cls.targetIdx;
          state = { ...state, desSlot: plain ? DES_PLAIN_TARGET : mod.side === 'P' ? 1 : 2 };
        }
      } else if (abyss.includes(mod)) {
        state = { ...addJunk(state, mod.side, isLow, 1), desSlot: desJunkCode(mod.side, desJams(mod), isLow) };
      } else if (isLocked && mod.domain === 'bloodmarked' && targets.some((t) => sharesGroup(mod, t))) {
        state = { ...addJunk(state, mod.side, isLow, 1), fracId: FRAC_DEAD };
      } else if (cls.kind === 'blocker') {
        state = {
          ...addJunk(state, mod.side, blockerIsLow[cls.targetIdx], 1),
          blk: state.blk | (1 << cls.targetIdx),
          fracId: isLocked ? FRAC_DEAD : state.fracId,
        };
        if (isCrafted && trackCrafted) {
          craftedBlocks = cls.targetIdx;
          state = { ...state, craftedId: CRAFTED_JUNK };
        }
      } else {
        const crafted = isCrafted && trackCrafted;
        junk.push({ mod, isLow, crafted });
        state = {
          ...addJunk(state, mod.side, isLow, 1),
          fracId: isLocked ? fracJunkCode(mod.side, isLow) : state.fracId,
          craftedId: crafted ? CRAFTED_JUNK : state.craftedId,
        };
        if (isLocked) kfrac = junk.length;
      }
    }
    known = junk;
    if (junk.length > 0) {
      const all = rememberKnown((1 << junk.length) - 1, kfrac, junk, forgetAfter);
      state = { ...state, known: all, kfrac };
    }
    rareStart = { state, mods };
  }
  // A Rare-only base has no fresh one to go back to, and nothing brings back a modifier it can only hold.
  const replaceable = !goal.rareStart || !(isRareOnlyBase(pool.base.id) || goal.targets.some((t) => t.isHeldOnly));

  const getBloodmarkDist = (targetIdx: number, mask: number, occupied = 0): readonly RollOutcome[] => {
    const target = targets[targetIdx];
    const vialId = target?.bloodvialId;
    if (!vialId) return [];
    const activeBits = mask | occupied;
    let hitW = 0;
    let blockerW = 0;
    let lowW = 0;
    let highW = 0;
    for (const m of pool.bloodmarkedSuffixes) {
      if (!m.bloodvials?.includes(vialId)) continue;
      if (targets.some((h) => (activeBits & (1 << h.idx)) !== 0 && m.groups.some((g) => h.blockedGroups.has(g)))) {
        continue;
      }
      if (target.matchingIds.has(m.id)) {
        hitW += m.weight;
      } else if (targets.some((u) => u.idx !== targetIdx && (mask & (1 << u.idx)) === 0 && sharesGroup(m, u))) {
        blockerW += m.weight;
      } else if (isLowLevel(m.requiredLevel)) {
        lowW += m.weight;
      } else {
        highW += m.weight;
      }
    }
    const tot = hitW + blockerW + lowW + highW;
    if (tot <= 0) return [];
    const out: RollOutcome[] = [];
    if (hitW > 0) out.push({ kind: 'target', targetIdx, prob: hitW / tot });
    if (blockerW > 0) out.push({ kind: 'blocker', prob: blockerW / tot });
    if (lowW > 0) out.push({ kind: 'junk_low', prob: lowW / tot });
    if (highW > 0) out.push({ kind: 'junk_high', prob: highW / tot });
    return out;
  };

  return {
    goal,
    pool,
    profile,
    maxP,
    maxS,
    targets,
    fullMask: (1 << targets.length) - 1,
    whittleRefReq,
    trackLow,
    trackCrafted,
    canRestart: replaceable && (profile.minRarity === 1 || isCurrencyOn('transmute')),
    blockerSide,
    blockerIsLow,
    magicStart,
    rareStart,
    known,
    forgetAfter,
    desPlainTarget,
    craftedBlocks,
    rareRolls: new Map(),
    isCurrencyOn,
    canRollWithMinLevel,
    getRollDist,
    getExpectedOpenWeight,
    desJams,
    getDesUnveilDist,
    getDesUnveilHitProb,
    isGroupBlockedByHeld,
    getBloodmarkDist,
  };
}

/** Every modifier a Rare item of this base can have. */
const rareStartMods = (pool: ResolvedWeaponPool): readonly ResolvedMod[] => [
  ...pool.prefixes,
  ...pool.suffixes,
  ...pool.desecratedPrefixes,
  ...pool.desecratedSuffixes,
  ...pool.bloodmarkedSuffixes,
  ...pool.essenceMods,
  ...pool.heldOnlyMods,
];

export function startStateC(): LevelCState {
  return { rarity: 0, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
}

export function stateKeyC(st: LevelCState): string {
  if (st.rarity === 0) return 'S';
  const own = st.known ? `|k${st.known},${st.kfrac ?? 0}` : '';
  return `${st.rarity}|${st.mask}|${st.lowP}|${st.highP}|${st.lowS}|${st.highS}|${st.blk}|${st.fracId}|${st.desSlot}|${st.craftedId}${own}`;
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
const LICH_OMEN_TOGGLE: Readonly<Record<LichId, string>> = {
  ulaman: 'omen_sovereign',
  amanamu: 'omen_liege',
  kurgal: 'omen_blackblooded',
};

export function enumerateActionsC(
  st: LevelCState,
  ctx: ResolvedGoalContext
): ActionTransitionList[] {
  if (isGoalStateC(st, ctx.fullMask)) return [];
  const { targets, goal, maxP, maxS, profile } = ctx;
  const maxTotal = maxP + maxS;
  const on = ctx.isCurrencyOn;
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
    buildForTier: (minModLevel: number, tier: CurrencyTier) => readonly RawOutcome[]
  ) => {
    const family = TIERED_ACTION_BASES[baseKey];
    const emitted: { key: string; prob: number }[][] = [];
    for (const tier of activeTiers) {
      const minLvl = ORB_MIN_MOD_LEVEL[family][tier];
      if (minLvl > 1 && goal.ilvl < minLvl) continue;
      const raw = buildForTier(minLvl, tier);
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

  /** Reveal 3 abyss modifiers on one side (with `rerolls` independent rerolls), taking the target if it shows up. */
  const unveilOutcomes = (
    base: LevelCState,
    side: AffixSide,
    rerolls: number,
    targetIdx: number,
    lich: LichId | null = null
  ): RawOutcome[] => {
    const out: RawOutcome[] = [];
    const { hitProb, missByJams } = ctx.getDesUnveilDist(side, targetIdx, rerolls, base.mask, base, lich);
    if (hitProb > 0) {
      out.push({
        state: { ...base, mask: base.mask | (1 << targetIdx), desSlot: side === 'P' ? 1 : 2 },
        prob: hitProb,
      });
    }
    for (const { jams, isLow, prob } of missByJams) {
      if (prob > 0) {
        const missed = addJunk(base, side, isLow, 1);
        out.push({ state: { ...missed, desSlot: desJunkCode(side, jams, isLow) }, prob });
      }
    }
    return out;
  };

  const rollArgs = (from: LevelCState, side: AffixSide, minModLevel: number, thinned?: AffixSide) =>
    [
      from.mask | (shutOut(from) & ~from.blk),
      from.lowP + from.highP,
      from.lowS + from.highS,
      side,
      minModLevel,
      from.blk,
      // While the start item's own junk is remembered, little has been replaced yet.
      from.rarity !== 2 ? 'drawn' : thinned === side ? 'thinned' : from.known ? 'drawn' : 'settled',
      from.known ?? 0,
    ] as const;

  /** Roll one random modifier on one side. `thinned` is the side a piece of plain junk was just removed from. */
  const rollOutcomes = (
    from: LevelCState,
    side: AffixSide,
    targetRarity: 1 | 2,
    minModLevel: number,
    thinned?: AffixSide
  ): RawOutcome[] => {
    const base: LevelCState = { ...from, rarity: targetRarity };
    const dist = ctx.getRollDist(...rollArgs(from, side, minModLevel, thinned));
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

  /** `rollOutcomes`, or nothing when no modifier of that level exists on the side. */
  const rollSide = (
    from: LevelCState,
    side: AffixSide,
    targetRarity: 1 | 2,
    minModLevel: number,
    thinned?: AffixSide
  ): RawOutcome[] =>
    ctx.canRollWithMinLevel(side, minModLevel) ? rollOutcomes(from, side, targetRarity, minModLevel, thinned) : [];

  /** Runs `next` on every outcome of `first`. Empty when it is impossible after any of them. */
  const chain = <T extends RawOutcome>(
    first: readonly T[],
    next: (outcome: T) => readonly RawOutcome[]
  ): RawOutcome[] => {
    const out: RawOutcome[] = [];
    for (const a of first) {
      const then = next(a);
      if (then.length === 0) return [];
      for (const b of then) out.push({ state: b.state, key: b.key, prob: a.prob * b.prob });
    }
    return out;
  };

  /** Roll one random modifier on either open side, weighted by remaining open weight on each side. */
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
      if (onP.length === 0 && onS.length === 0) return [];
      if (onP.length === 0) return onS;
      if (onS.length === 0) return onP;
      const wP = ctx.getExpectedOpenWeight(...rollArgs(base, 'P', minModLevel, thinned));
      const wS = ctx.getExpectedOpenWeight(...rollArgs(base, 'S', minModLevel, thinned));
      if (wP + wS <= 0) return [];
      if (wP <= 0) return onS;
      if (wS <= 0) return onP;
      const shareP = wP / (wP + wS);
      return [
        ...onP.map((o) => ({ state: o.state, prob: o.prob * shareP })),
        ...onS.map((o) => ({ state: o.state, prob: o.prob * (1 - shareP) })),
      ];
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
    const abyss = desJunkOf(base.desSlot);
    const abyssField = abyss && junkField(abyss.side, abyss.isLow);
    const removableAbyss = abyssField && plain[abyssField] > 0 ? abyss : null;
    if (abyssField && removableAbyss) plain[abyssField]--;
    return { plain, removableAbyss };
  };

  /** Known junk of one kind that can still be removed, by index in `ctx.known`. */
  const knownIn = (base: LevelCState, side: AffixSide, isLow: boolean): readonly number[] => {
    if (!base.known) return [];
    return ctx.known.flatMap((k, i) =>
      (base.known! >> i) & 1 && base.kfrac !== i + 1 && k.mod.side === side && k.isLow === isLow ? [i] : []
    );
  };
  const dropKnown = (base: LevelCState, i: number, side: AffixSide, isLow: boolean): LevelCState => ({
    ...addJunk(base, side, isLow, -1),
    known: rememberKnown((base.known ?? 0) & ~(1 << i), base.kfrac ?? 0, ctx.known, ctx.forgetAfter),
    craftedId: ctx.known[i].crafted ? -1 : base.craftedId,
  });
  /** Every way to lose one of `n` plain junk of a kind: each known piece on its own, then the rest together. */
  const losePlain = (base: LevelCState, side: AffixSide, isLow: boolean, n: number) => {
    const own = knownIn(base, side, isLow);
    const ways: { state: LevelCState; count: number; exact?: number; thinned?: AffixSide }[] = own.map((i) => ({
      state: dropKnown(base, i, side, isLow),
      count: 1,
      exact: ctx.known[i].mod.requiredLevel,
    }));
    if (n > own.length) ways.push({ state: addJunk(base, side, isLow, -1), count: n - own.length, thinned: side });
    return ways;
  };
  const dropBlocker = (base: LevelCState, t: ResolvedTarget): LevelCState => ({
    ...addJunk(base, ctx.blockerSide[t.idx], ctx.blockerIsLow[t.idx], -1),
    blk: base.blk & ~(1 << t.idx),
    craftedId: base.craftedId === CRAFTED_JUNK && ctx.craftedBlocks === t.idx ? -1 : base.craftedId,
  });
  /** Whether a desecration put target `i` on the item. */
  const isFromDes = (base: LevelCState, i: number) =>
    targets[i].isDesecrated || (base.desSlot === DES_PLAIN_TARGET && ctx.desPlainTarget === i);

  const getRemovals = (
    base: LevelCState,
    filter: 'ALL' | 'P' | 'S' | 'DES_ONLY' | 'WHITTLING'
  ): Removal[] => {
    const junkReq = (isLow: boolean) => (isLow ? Math.max(1, ctx.whittleRefReq - 20) : 85);
    const skipsSide = (side: AffixSide) => (filter === 'P' || filter === 'S') && filter !== side;
    const lowest = (isLow: boolean) => (isLow ? 1 : ctx.whittleRefReq);
    /** `exact` is the level where it is known; otherwise it is at least `min`. */
    const buckets: { state: LevelCState; count: number; req: number; min: number; exact?: number; thinned?: AffixSide }[] = [];

    for (let i = 0; i < targets.length; i++) {
      if ((base.mask & (1 << i)) === 0) continue;
      if (base.fracId === i) continue;
      const t = targets[i];
      if (skipsSide(t.side)) continue;
      const fromDes = isFromDes(base, i);
      if (filter === 'DES_ONLY' && !fromDes) continue;
      buckets.push({
        state: {
          ...base,
          mask: base.mask & ~(1 << i),
          desSlot: fromDes ? 0 : base.desSlot,
          craftedId: base.craftedId === i ? -1 : base.craftedId,
        },
        count: 1,
        req: t.minReq,
        min: t.minReq,
      });
    }

    const { plain, removableAbyss } = splitJunk(base);
    if (filter !== 'DES_ONLY') {
      for (const t of targets) {
        const side = ctx.blockerSide[t.idx];
        if ((base.blk & (1 << t.idx)) === 0 || skipsSide(side)) continue;
        const isLow = ctx.blockerIsLow[t.idx];
        buckets.push({
          state: dropBlocker(base, t),
          count: 1,
          req: junkReq(isLow),
          min: lowest(isLow),
        });
      }
      for (const side of ['P', 'S'] as const) {
        if (skipsSide(side)) continue;
        for (const isLow of [true, false]) {
          for (const way of losePlain(base, side, isLow, plain[junkField(side, isLow)])) {
            buckets.push({ ...way, req: junkReq(isLow), min: way.exact ?? lowest(isLow) });
          }
        }
      }
    }
    if (removableAbyss && !skipsSide(removableAbyss.side)) {
      buckets.push({
        state: { ...addJunk(base, removableAbyss.side, removableAbyss.isLow, -1), desSlot: 0 },
        count: 1,
        req: junkReq(removableAbyss.isLow),
        min: lowest(removableAbyss.isLow),
      });
    }

    if (buckets.length === 0) return [];
    if (filter === 'WHITTLING') {
      const least = Math.min(...buckets.map((b) => b.exact ?? Infinity));
      if (least < Infinity && buckets.every((b) => b.exact !== undefined || b.min > least)) {
        const sure = buckets.filter((b) => b.exact === least);
        return sure.map((b) => ({ state: b.state, prob: 1 / sure.length }));
      }
      const minR = Math.min(...buckets.map((b) => b.req));
      // Which of several high-level modifiers is lowest is not tracked, so only plan around sure removals.
      if (minR >= ctx.whittleRefReq) return [];
      const first = buckets.filter((b) => b.req === minR);
      const tot = first.reduce((s, b) => s + b.count, 0);
      return first.map((b) => ({ state: b.state, prob: b.count / tot, thinned: b.thinned }));
    }
    const tot = buckets.reduce((s, b) => s + b.count, 0);
    return buckets.map((b) => ({ state: b.state, prob: b.count / tot, thinned: b.thinned }));
  };

  if (st.rarity === 0) {
    if (profile.minRarity === 1) {
      let outcomes: RawOutcome[] = [{ state: { ...st, rarity: 1 }, prob: 1 }];
      for (let i = 0; i < profile.magicLimits.P; i++) {
        outcomes = chain(outcomes, (o) => rollSide(o.state, 'P', 1, 1));
      }
      for (let i = 0; i < profile.magicLimits.S; i++) {
        outcomes = chain(outcomes, (o) => rollSide(o.state, 'S', 1, 1));
      }
      pushAction('NEW_MAGIC_BASE', outcomes);
    } else if (ctx.canRestart) {
      if (profile.magicLimits.P === 0 && profile.magicLimits.S === 0) {
        pushAction('NEW_BASE_TRANSMUTE', [{ state: { ...st, rarity: 1 }, prob: 1 }]);
      } else {
        pushTieredAction('NEW_BASE_TRANSMUTE', (minLvl) => addAnyModOutcomes(st, 1, minLvl));
      }
    }
    return actions;
  }

  const c = getStateCountsC(st, targets);
  const full: Readonly<Record<AffixSide, boolean>> = { P: c.p >= maxP, S: c.s >= maxS };
  if (ctx.canRestart) {
    const restartState = startStateC();
    actions.push({
      action: 'RESTART',
      isRestart: true,
      transitions: [{ state: restartState, key: stateKeyC(restartState), prob: 1 }],
    });
  }

  // The junk locked in for good keeps a target out, so nothing but a new base helps.
  if (st.fracId === FRAC_DEAD) return actions;

  /**
   * Deterministic sacrifice of one unheld junk modifier on `side` for Forgemark / Bloodmark.
   * Priority: 1. smallest blocker t.idx, 2. removable abyss junk, 3. high plain junk, 4. low plain junk.
   * Among equals any one may go. Empty when there is nothing to give up.
   */
  const sacrificeJunkOnSide = (
    base: LevelCState,
    side: AffixSide
  ): readonly Removal[] => {
    for (const t of targets) {
      if (ctx.blockerSide[t.idx] !== side || (base.blk & (1 << t.idx)) === 0) continue;
      return [{ state: dropBlocker(base, t), prob: 1 }];
    }
    const { plain, removableAbyss } = splitJunk(base);
    if (removableAbyss && removableAbyss.side === side) {
      return [{ state: { ...addJunk(base, side, removableAbyss.isLow, -1), desSlot: 0 }, prob: 1 }];
    }
    for (const isLow of [false, true]) {
      const n = plain[junkField(side, isLow)];
      if (n <= 0) continue;
      return losePlain(base, side, isLow, n).map(({ state, thinned, count }) => ({ state, thinned, prob: count / n }));
    }
    return [];
  };

  const pushForgemarkActions = (itemRarity: 1 | 2) => {
    if (st.fracId !== -1) return;
    for (const [side, baseKey, otherCnt] of [
      ['P', 'FORGEMARK_P', c.otherP],
      ['S', 'FORGEMARK_S', c.otherS],
    ] as const) {
      if (otherCnt <= 0) continue;
      const sacrifices = sacrificeJunkOnSide(st, side);
      if (sacrifices.length === 0) continue;
      pushTieredAction(baseKey, (minLvl, tier) => {
        const spec = profile.forgemark[tier];
        if (!spec || !on(markToggleId(spec)) || (spec.maxIlvl !== undefined && goal.ilvl > spec.maxIlvl)) return [];
        return chain(sacrifices, (sac) => rollSide(sac.state, side, itemRarity, minLvl, sac.thinned).map((r) => {
          const gained = r.state.mask & ~sac.state.mask;
          if (gained !== 0) {
            return { state: { ...r.state, fracId: 31 - Math.clz32(gained) }, prob: r.prob };
          }
          if (r.state.blk !== sac.state.blk) {
            return { state: { ...r.state, fracId: FRAC_DEAD }, prob: r.prob };
          }
          const isLow = side === 'P' ? r.state.lowP > sac.state.lowP : r.state.lowS > sac.state.lowS;
          return { state: { ...r.state, fracId: fracJunkCode(side, isLow) }, prob: r.prob };
        }));
      });
    }
  };

  const pushBloodmarkActions = () => {
    if (!profile.allowBloodmark || st.fracId !== -1 || goal.ilvl < BLOODMARK_MIN_ILVL || c.otherS <= 0) return;
    const sacrifices = sacrificeJunkOnSide(st, 'S');
    if (sacrifices.length === 0) return;
    // They only differ in which known junk goes, which matters to neither the vial nor what it can add.
    const { mask } = sacrifices[0].state;
    const shut = shutOut(sacrifices[0].state);
    for (const t of targets) {
      if (!t.isBloodmarked || !t.bloodvial) continue;
      if (((st.mask | shut) & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, mask)) continue;
      const dist = ctx.getBloodmarkDist(t.idx, mask, shut);
      if (dist.length === 0) continue;
      const raw = chain(sacrifices, (sac) => dist.map((o) => {
        if (o.kind === 'target') {
          return { state: { ...sac.state, mask: sac.state.mask | (1 << t.idx), fracId: t.idx }, prob: o.prob };
        }
        if (o.kind === 'blocker') {
          return { state: { ...addJunk(sac.state, 'S', ctx.trackLow && BLOODMARK_MIN_ILVL < ctx.whittleRefReq, 1), fracId: FRAC_DEAD }, prob: o.prob };
        }
        const isLow = o.kind === 'junk_low';
        return { state: { ...addJunk(sac.state, 'S', isLow, 1), fracId: fracJunkCode('S', isLow) }, prob: o.prob };
      }));
      pushAction(`BLOODMARK:${t.idx}`, raw);
    }
  };

  if (st.rarity === 1) {
    // An empty Magic item is worth no more than a new base, so only plan around ones that hold something.
    if ((c.total > 0 || !ctx.canRestart) && on('augment')) pushTieredAction('AUGMENT', (minLvl) => addAnyModOutcomes(st, 1, minLvl));
    if (on('regal')) pushTieredAction('REGAL', (minLvl) => addAnyModOutcomes(st, 2, minLvl));
    if (profile.allowEssences && st.craftedId === -1) {
      for (const t of targets) {
        // Perfect essences only work on Rare items.
        if (!t.essence || t.essence.tier === 'perfect') continue;
        if (!on(essenceTierToggleId(t.essence.tier))) continue;
        if ((st.mask & (1 << t.idx)) !== 0) continue;
        if (shutOut(st) & (1 << t.idx)) continue;
        if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
        if (full[t.side]) continue;
        pushAction(`ESSENCE_REGAL:${t.idx}`, [{ state: { ...st, rarity: 2, mask: st.mask | (1 << t.idx), craftedId: ctx.trackCrafted ? t.idx : -1 }, prob: 1 }]);
      }
    }
    pushForgemarkActions(1);
    pushBloodmarkActions();
    if (on('annul')) {
      pushAction('ANNUL', getRemovals(st, 'ALL'));
      if (on('omen_sinistral_annul')) pushAction('OMEN_SINISTRAL_ANNUL', getRemovals(st, 'P'));
      if (on('omen_dextral_annul')) pushAction('OMEN_DEXTRAL_ANNUL', getRemovals(st, 'S'));
    }
    return actions;
  }

  if (c.total < maxTotal && on('exalt')) {
    pushTieredAction('EXALT', (minLvl) => addToRare(st, minLvl));
    const sinistral = on('omen_sinistral_exalt');
    const dextral = on('omen_dextral_exalt');
    if (!full.P && sinistral) pushTieredAction('OMEN_SINISTRAL_EXALT', (minLvl) => rollSide(st, 'P', 2, minLvl));
    if (!full.S && dextral) pushTieredAction('OMEN_DEXTRAL_EXALT', (minLvl) => rollSide(st, 'S', 2, minLvl));
    if (on('omen_greater_exalt')) {
      const addTwoOnSide = (side: AffixSide, minLvl: number) =>
        chain(rollSide(st, side, 2, minLvl), (r) => rollSide(r.state, side, 2, minLvl));
      if (c.total <= maxTotal - 2) {
        pushTieredAction('OMEN_GREATER_EXALT', (minLvl) =>
          chain(addToRare(st, minLvl), (r) => addToRare(r.state, minLvl))
        );
      }
      if (c.p <= maxP - 2 && sinistral) {
        pushTieredAction('OMEN_SINISTRAL_GREATER_EXALT', (minLvl) => addTwoOnSide('P', minLvl));
      }
      if (c.s <= maxS - 2 && dextral) {
        pushTieredAction('OMEN_DEXTRAL_GREATER_EXALT', (minLvl) => addTwoOnSide('S', minLvl));
      }
    }
  }

  const addAfter = (rems: readonly Removal[], minModLevel: number) =>
    chain(rems, (r) => addToRare(r.state, minModLevel, r.thinned));

  const remAll = getRemovals(st, 'ALL');
  const remP = getRemovals(st, 'P');
  const remS = getRemovals(st, 'S');

  if (on('chaos')) {
    pushTieredAction('CHAOS', (minLvl) => addAfter(remAll, minLvl));
    if (on('omen_sinistral_erasure')) pushTieredAction('OMEN_SINISTRAL_ERASURE_CHAOS', (minLvl) => addAfter(remP, minLvl));
    if (on('omen_dextral_erasure')) pushTieredAction('OMEN_DEXTRAL_ERASURE_CHAOS', (minLvl) => addAfter(remS, minLvl));
    if (on('omen_whittling')) {
      const remWhittle = getRemovals(st, 'WHITTLING');
      pushTieredAction('OMEN_WHITTLING_CHAOS', (minLvl) => addAfter(remWhittle, minLvl));
    }
  }
  if (on('annul')) {
    pushAction('ANNUL', remAll);
    if (on('omen_sinistral_annul')) pushAction('OMEN_SINISTRAL_ANNUL', remP);
    if (on('omen_dextral_annul')) pushAction('OMEN_DEXTRAL_ANNUL', remS);
    if (st.desSlot !== 0 && on('omen_light')) pushAction('OMEN_LIGHT_ANNUL', getRemovals(st, 'DES_ONLY'));
  }

  if (profile.allowEssences && st.craftedId === -1) {
    for (const t of targets) {
      if (t.essence?.tier !== 'perfect' || !on('essence_perfect')) continue;
      if ((st.mask & (1 << t.idx)) !== 0) continue;
      if (shutOut(st) & (1 << t.idx)) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      // A full side forces the removal onto that side to make room for the new modifier.
      const sideFull = full[t.side];
      const withTarget = (rems: readonly RawOutcome[]): RawOutcome[] =>
        rems.map((r) => ({ state: { ...r.state, mask: r.state.mask | (1 << t.idx), craftedId: t.idx }, prob: r.prob }));
      pushAction(`ESSENCE_PERFECT:${t.idx}`, withTarget(sideFull ? (t.side === 'P' ? remP : remS) : remAll));
      // An omen that removes from the other side cannot make room on a full one.
      if ((!sideFull || t.side === 'P') && on('omen_sinistral_cryst')) pushAction(`ESSENCE_SINISTRAL_CRYST:${t.idx}`, withTarget(remP));
      if ((!sideFull || t.side === 'S') && on('omen_dextral_cryst')) pushAction(`ESSENCE_DEXTRAL_CRYST:${t.idx}`, withTarget(remS));
    }
  }

  if (on('fracture') && st.fracId === -1) {
    // PoE2 1.0.0: Fracturing Orbs require >= 4 fracturable (non-desecrated) modifiers and cannot hit desecrated mods.
    let fracturableTargets = 0;
    for (let i = 0; i < targets.length; i++) {
      if ((st.mask & (1 << i)) !== 0 && !isFromDes(st, i)) fracturableTargets++;
    }
    const { plain, removableAbyss } = splitJunk(st);
    const plainSum = plain.lowP + plain.highP + plain.lowS + plain.highS;
    const dead = c.otherP + c.otherS - (removableAbyss ? 1 : 0) - plainSum;
    const fracturable = fracturableTargets + plainSum + dead;
    if (fracturable >= 4) {
      const fracOut: RawOutcome[] = [];
      for (let i = 0; i < targets.length; i++) {
        if ((st.mask & (1 << i)) !== 0 && !isFromDes(st, i)) {
          fracOut.push({ state: { ...st, fracId: i }, prob: 1 / fracturable });
        }
      }
      for (const isLow of [false, true]) {
        for (const side of ['P', 'S'] as const) {
          const own = knownIn(st, side, isLow);
          for (const i of own) {
            fracOut.push({ state: { ...st, fracId: fracJunkCode(side, isLow), kfrac: i + 1 }, prob: 1 / fracturable });
          }
          const count = plain[junkField(side, isLow)] - own.length;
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

  pushForgemarkActions(2);
  pushBloodmarkActions();

  if (st.desSlot === 0 && on(abyssBoneToggleId(profile.abyssBone.id))) {
    for (const t of targets) {
      if (!t.isDesecrated) continue;
      if (((st.mask | shutOut(st)) & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      const otherSide: AffixSide = t.side === 'P' ? 'S' : 'P';
      const sideFull = full[t.side];
      const needsNecromancy = !full[otherSide] || sideFull;
      if (needsNecromancy && !on(t.side === 'P' ? 'omen_sinistral_necromancy' : 'omen_dextral_necromancy')) continue;
      const name = t.side === 'P' ? 'DESECRATE_SINISTRAL' : 'DESECRATE_DEXTRAL';
      const sideRems = sideFull ? (t.side === 'P' ? remP : remS) : null;
      const runUnveil = (rerolls: number, lich: LichId | null = null) =>
        sideRems
          ? chain(sideRems, (r) => unveilOutcomes(r.state, t.side, rerolls, t.idx, lich))
          : unveilOutcomes(st, t.side, rerolls, t.idx, lich);

      pushAction(`${name}:${t.idx}`, runUnveil(0));
      const echoes = on('omen_abyssal_echoes');
      if (echoes) pushAction(`${name}_ECHOES:${t.idx}`, runUnveil(1));
      if (t.lich && on(LICH_OMEN_TOGGLE[t.lich])) {
        pushAction(`${name}_LICH:${t.idx}`, runUnveil(0, t.lich));
        if (echoes) pushAction(`${name}_LICH_ECHOES:${t.idx}`, runUnveil(1, t.lich));
      }
    }
  }

  return actions;
}
