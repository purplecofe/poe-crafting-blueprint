import { isRareOnlyBase } from '../data/baseRules';
import { AppError } from '../errors';
import {
  CHAOS_RES_GROUP,
  chaosMinReqForEle,
  craftedPoolCode,
  craftedPoolOf,
  DES_POOL_KINDS,
  desPoolHitCode,
  desPoolHitOf,
  desPoolJunkCode,
  desPoolJunkOf,
  fracPoolCode,
  fracPoolOf,
  getPoolCounts,
  isFracDeadPoolBlocker,
  nChooseK,
  POOL_ORDER,
  resolvePoolMemberGroups,
  setPoolCounts,
  type DesPoolJamKind,
} from '../data/pools';
import {
  ALL_MIN_MOD_LEVELS,
  BLOODMARK_MIN_ILVL,
  BLOODVIALS,
  canStartFromMagic,
  checkLevelCFields,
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
  type ResolvedPoolMember,
  type ResolvedPoolTarget,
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
  readonly kind:
    | 'target'
    | 'blocker'
    | 'junk_low'
    | 'junk_high'
    | 'pool_sym_hit'
    | 'pool_sym_blk'
    | 'pool_extra_hit'
    | 'pool_extra_blk'
    | 'pool_extra2_hit'
    | 'pool_extra2_blk';
  readonly targetIdx?: number;
  readonly poolIdx?: number;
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

export interface ResolvedOwnStart {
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
export const DES_PLAIN_TARGET = 35;
/** craftedId code: the starting item's crafted modifier is not a target, and is still on it. */
export const CRAFTED_JUNK = 15;
/** Targets a goal can have, set by the codes of `LevelCState`. */
export const MAX_TARGETS = 10;

export type MagicModClass =
  | { readonly kind: 'target' | 'blocker'; readonly targetIdx: number }
  | { readonly kind: 'low' | 'high' };

function classifyMagicMod(
  ctx: Pick<ResolvedGoalContext, 'targets' | 'blockerSide' | 'blockerIsLow' | 'whittleRefReq' | 'trackLow'>,
  mod: ResolvedMod
): MagicModClass {
  const hit = ctx.targets.find((t) => !t.pool && t.matchingIds.has(mod.id));
  if (hit) return { kind: 'target', targetIdx: hit.idx };
  const blocked = ctx.targets.find(
    (t) => !t.pool && ctx.blockerSide[t.idx] === mod.side && mod.groups.some((g) => t.blockedGroups.has(g))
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
  readonly pools: readonly ResolvedPoolTarget[];
  /** How many targets the finished item needs on each side. */
  readonly need: Readonly<Record<AffixSide, number>>;
  /** Per target: whether locked junk in its group leaves no way to finish. */
  readonly lockEnds: readonly boolean[];
  /** Sides where the targets need every slot, so one piece of locked junk there ends the item. */
  readonly noRoomForLockedJunk: Readonly<Record<AffixSide, boolean>>;
  readonly whittleRefReq: number;
  /** Whether junk tiers are split into low/high for Omen of Whittling (only needed when that omen can be used). */
  readonly trackLow: boolean;
  /** Whether a Regal Essence must set craftedId (only needed when a Perfect Essence target exists). */
  readonly trackCrafted: boolean;
  /** Per target: the side its blocking junk rolls on. Some abyss modifiers share a group with the other side. */
  readonly blockerSide: readonly AffixSide[];
  /** Per target: whether junk blocking it counts as low-level for Omen of Whittling. */
  readonly blockerIsLow: readonly boolean[];
  /** The player's own Magic or Rare item, from `goal.magicStart` or `goal.rareStart`. Null for a fresh base. */
  readonly ownStart: ResolvedOwnStart | null;
  /** Plain junk of a Rare `ownStart`, which `LevelCState.known` refers to. */
  readonly known: readonly KnownJunk[];
  readonly forgetAfter: number;
  /** Target that `DES_PLAIN_TARGET` stands for, or -1. */
  readonly desPlainTarget: number;
  /** Target that the starting item's crafted modifier keeps out, or -1. */
  readonly craftedBlocks: number;
  /** The same for a flexible target: the count that holds the crafted modifier, or null. A locked one is left out. */
  readonly craftedPoolBlocker: { readonly poolIdx: number; readonly count: 'symBlk' | 'extraBlk' | 'extra2Blk' } | null;
  /** Whether an item that goes wrong can be replaced by another one like the start: a fresh base, or the same item again. */
  readonly canRestart: boolean;
  /** What one random modifier can add to a Rare item, by state key, orb minimum level and thinned side. Many removals lead to the same item. */
  readonly rareRolls: Map<string, readonly RawOutcome[]>;
  /** Index of the target an abyss modifier blocks, or -1. */
  desJams(m: ResolvedMod): number;
  /** Pool jammed by an abyss or unveiled ordinary modifier, or null. */
  desPoolJamOf(m: ResolvedMod): { readonly poolIdx: number; readonly kind: DesPoolJamKind } | null;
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
    known?: number,
    poolBits?: number,
    desSlot?: number,
    blk2?: number
  ): readonly RollOutcome[];
  getExpectedOpenWeight(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel?: number,
    blk?: number,
    history?: JunkHistory,
    known?: number,
    poolBits?: number,
    desSlot?: number,
    blk2?: number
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

/** desSlot codes for abyss junk: 3..34 = (side P/S, jams -1..6, isLow false/true), 60..71 = the same for jams 7..9. */
export function desJunkCode(side: AffixSide, jams: number, isLow: boolean): number {
  if (jams >= 7) return 60 + (jams - 7) * 4 + (side === 'P' ? 0 : 2) + (isLow ? 1 : 0);
  const half = jams < 0 ? (side === 'P' ? 0 : 1) : (side === 'P' ? 2 : 9) + jams;
  return 3 + half * 2 + (isLow ? 1 : 0);
}

export function desJunkOf(desSlot: number): { side: AffixSide; jams: number; isLow: boolean } | null {
  if (desSlot >= 60) {
    const idx = desSlot - 60;
    return { side: (idx & 2) === 0 ? 'P' : 'S', jams: 7 + (idx >> 2), isLow: (idx & 1) === 1 };
  }
  if (desSlot < 3 || desSlot === DES_PLAIN_TARGET || desSlot >= 36) return null;
  const idx = desSlot - 3;
  const isLow = (idx & 1) === 1;
  const half = idx >> 1;
  if (half < 2) return { side: half === 0 ? 'P' : 'S', jams: -1, isLow };
  return half < 9 ? { side: 'P', jams: half - 2, isLow } : { side: 'S', jams: half - 9, isLow };
}

/** fracId code for locked junk that blocks a target the item cannot do without: the base is dead. */
export const FRAC_DEAD = 102;

/** fracId codes for locked plain junk: 100/101 = high-level on P/S, 103/104 = low-level on P/S. */
export const fracJunkCode = (side: AffixSide, isLow: boolean) => (isLow ? 103 : 100) + (side === 'P' ? 0 : 1);

export function fracJunkOf(fracId: number): { side: AffixSide; isLow: boolean } | null {
  if (fracId < 100 || fracId === FRAC_DEAD || fracId >= 110) return null;
  return { side: fracId === 100 || fracId === 103 ? 'P' : 'S', isLow: fracId >= 103 };
}

/** fracId codes 110..119: locked junk that keeps target 0..9 out, when the other targets are enough. */
export const fracBlockCode = (targetIdx: number) => 110 + targetIdx;

/** The target that locked junk keeps out of an item that can still be finished, or -1. */
export const fracBlockOf = (fracId: number) => (fracId >= 110 ? fracId - 110 : -1);

/** Lock the junk in the group of a target, which `st.blk` already has. Which of two goes unsaid, so that counts as the end. */
const lockBlocker = (st: LevelCState, idx: number, lockEnds: readonly boolean[]): LevelCState => ({
  ...st,
  fracId: lockEnds[idx] || ((st.blk2 ?? 0) & (1 << idx)) !== 0 ? FRAC_DEAD : fracBlockCode(idx),
});

/**
 * An item whose locked junk rules the goal out. Only a new base helps, so nothing but the lock matters any more, and
 * all such items share one state per kind of lock. Keeping them apart once made up half of a graph.
 */
export function mergeDeadItem(st: LevelCState, ctx: Pick<ResolvedGoalContext, 'noRoomForLockedJunk'>): LevelCState {
  if (!isDeadItem(st, ctx)) return st;
  const side = fracJunkOf(st.fracId)?.side;
  return {
    ...startStateC(),
    rarity: st.rarity,
    highP: side === 'P' ? 1 : 0,
    highS: side === 'S' ? 1 : 0,
    fracId: side ? fracJunkCode(side, false) : FRAC_DEAD,
  };
}

/** Whether locked junk blocks a target for good, or takes a slot that a target needs. */
export function isDeadItem(st: LevelCState, ctx: Pick<ResolvedGoalContext, 'noRoomForLockedJunk'>): boolean {
  if (st.fracId === FRAC_DEAD) return true;
  const locked = fracJunkOf(st.fracId);
  return locked !== null && ctx.noRoomForLockedJunk[locked.side];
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

/** A Bloodvial's modifier, always locked, that landed in the group of a target the item does not have. */
function lockVialBlocker(
  st: LevelCState,
  idx: number,
  { lockEnds, blockerSide, blockerIsLow }: Pick<ResolvedGoalContext, 'lockEnds' | 'blockerSide' | 'blockerIsLow'>
): LevelCState {
  // Junk in `blk` is counted on the side its group usually blocks from; these are always suffixes.
  if (blockerSide[idx] !== 'S') return { ...addJunk(st, 'S', false, 1), fracId: FRAC_DEAD };
  return lockBlocker({ ...addJunk(st, 'S', blockerIsLow[idx], 1), blk: st.blk | (1 << idx) }, idx, lockEnds);
}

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
  const profile = profileOfBase(pool.base, pool.runes);
  const { P: maxP, S: maxS } = profile.rareLimits;
  const maxTotal = maxP + maxS;
  if (goal.targets.length === 0) {
    throw new AppError({ code: 'noTargets' });
  }
  if (goal.targets.length > MAX_TARGETS) {
    throw new AppError({ code: 'tooManyTargets', max: MAX_TARGETS, maxP, maxS });
  }
  const offered = (side: AffixSide) => goal.targets.reduce((s, t) => s + (t.side === side ? t.pool?.count ?? 1 : 0), 0);
  const onOffer: Readonly<Record<AffixSide, number>> = { P: offered('P'), S: offered('S') };
  const need: Readonly<Record<AffixSide, number>> = {
    P: Math.min(goal.need?.P ?? onOffer.P, onOffer.P),
    S: Math.min(goal.need?.S ?? onOffer.S, onOffer.S),
  };
  const { P: pCount, S: sCount } = need;
  if (pCount + sCount > maxTotal) {
    throw new AppError({ code: 'tooManyTargets', max: maxTotal, maxP, maxS });
  }
  if (pCount > maxP || sCount > maxS) {
    throw new AppError({ code: 'sidesOverfull', used: { P: pCount, S: sCount }, maxP, maxS });
  }

  const offSet = offSetFromGoal(goal.enabledMechanisms, goal.disabledCurrencies);
  const disabledEssenceTiers = disabledEssenceTiersFromOffSet(offSet);
  const costPrices = goal.costModel?.mode === 'cost' ? goal.costModel.prices : undefined;
  const isCurrencyOn = (id: string) => !offSet.has(id);

  // Assign poolIdx so `any_res` always gets 0 (the only slot with `extra` bits in `poolBits`).
  const poolTargetsSorted = goal.targets
    .map((spec, idx) => ({ spec, idx }))
    .filter((x) => x.spec.pool)
    .sort((a, b) => POOL_ORDER.indexOf(a.spec.pool!.id) - POOL_ORDER.indexOf(b.spec.pool!.id));
  const poolIdxByTarget = new Map<number, number>();
  poolTargetsSorted.forEach(({ idx }, poolIdx) => poolIdxByTarget.set(idx, poolIdx));

  const pools: ResolvedPoolTarget[] = [];
  const targets: ResolvedTarget[] = goal.targets.map((spec, idx) => {
    if (spec.pool) {
      const pSpec = spec.pool;
      const groupsDef = resolvePoolMemberGroups(pool, pSpec.id, pSpec.includeChaos, spec.minReq);
      if (!groupsDef || spec.side !== 'S') {
        throw new AppError({ code: 'targetNotInPool', target: idx, baseName: pool.base.name, ilvl: pool.ilvl });
      }
      const buildMember = (group: string, minReq: number): ResolvedPoolMember => {
        const allM = pool.suffixes.filter((m) => m.primaryGroup === group);
        const matchingMods = allM.filter((m) => m.requiredLevel >= minReq);
        if (matchingMods.length === 0) {
          throw new AppError({ code: 'targetNotInPool', target: idx, baseName: pool.base.name, ilvl: pool.ilvl });
        }
        const blockerMods = allM.filter((m) => m.requiredLevel < minReq);
        const matchingIds = new Set(matchingMods.map((m) => m.id));
        const blockerIds = new Set(blockerMods.map((m) => m.id));
        const essence =
          spec.essenceName !== null
            ? findEssenceForMods(pool.base.itemClass, matchingIds, disabledEssenceTiers, costPrices)
            : null;
        return { group, minReq, matchingMods, matchingIds, blockerMods, blockerIds, blockerIsLow: false, essence };
      };
      const buildOptional = (group: string | null): ResolvedPoolMember | null => {
        if (!group) return null;
        if (group === CHAOS_RES_GROUP) {
          const chaosMods = pool.suffixes.filter((m) => m.primaryGroup === group);
          const chaosMin = chaosMinReqForEle(spec.minReq, chaosMods);
          return chaosMin !== null ? buildMember(group, chaosMin) : null;
        }
        return buildMember(group, spec.minReq);
      };
      const symMembers = groupsDef.symGroups.map((g) => buildMember(g, spec.minReq));
      const extraMember = buildOptional(groupsDef.extraGroup);
      const extra2Member = buildOptional(groupsDef.extra2Group);
      const totalMembers = symMembers.length + (extraMember ? 1 : 0) + (extra2Member ? 1 : 0);
      if (pSpec.count < 1 || pSpec.count > totalMembers) {
        throw new AppError({ code: 'targetNotInPool', target: idx, baseName: pool.base.name, ilvl: pool.ilvl });
      }
      const allMods = [
        ...symMembers.flatMap((m) => m.matchingMods),
        ...(extraMember?.matchingMods ?? []),
        ...(extra2Member?.matchingMods ?? []),
      ];
      const matchingIds = new Set(allMods.map((m) => m.id));
      const symGroups = new Set(symMembers.map((m) => m.group));
      const allGroups = new Set([
        ...symGroups,
        ...(extraMember ? [extraMember.group] : []),
        ...(extra2Member ? [extra2Member.group] : []),
      ]);
      const minReq = Math.min(
        ...symMembers.map((m) => m.minReq),
        ...(extraMember ? [extraMember.minReq] : []),
        ...(extra2Member ? [extra2Member.minReq] : [])
      );
      const totalWeight = allMods.reduce((s, m) => s + m.weight, 0);
      const sideTotal = pool.suffixes.reduce((s, m) => s + m.weight, 0);
      const symEssences = symMembers
        .map((m) => m.essence)
        .filter((e): e is NonNullable<typeof e> => e !== null && e.tier !== 'perfect');
      const symEssenceTier = symEssences.length === symMembers.length ? symEssences[0].tier : null;
      const extraEssence = extraMember?.essence && extraMember.essence.tier !== 'perfect' ? extraMember.essence : null;
      const extra2Essence = extra2Member?.essence && extra2Member.essence.tier !== 'perfect' ? extra2Member.essence : null;
      const resolvedPool: ResolvedPoolTarget = {
        poolIdx: poolIdxByTarget.get(idx)!,
        targetIdx: idx,
        id: pSpec.id,
        count: pSpec.count,
        symMembers,
        extraMember,
        extra2Member,
        symBlockerIsLow: false,
        extraBlockerIsLow: false,
        extra2BlockerIsLow: false,
        symGroups,
        allGroups,
        symEssenceTier,
        symEssences,
        extraEssence,
        extra2Essence,
      };
      pools[resolvedPool.poolIdx] = resolvedPool;
      return {
        idx,
        label: spec.label,
        side: spec.side,
        isDesecrated: false,
        isBloodmarked: false,
        bloodvialId: null,
        bloodvial: null,
        lich: null,
        essence: null,
        matchingMods: allMods,
        matchingIds,
        blockedGroups: allGroups,
        minReq,
        baseSideRollProb: sideTotal > 0 ? totalWeight / sideTotal : 0,
        pool: resolvedPool,
      };
    }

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
        ? findEssenceForMods(pool.base.itemClass, matchingIds, disabledEssenceTiers, costPrices)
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
      pool: null,
    };
  });

  const nonDesTargets = targets.filter((t) => !t.isDesecrated && !t.isBloodmarked);
  const refTargets = nonDesTargets.length > 0 ? nonDesTargets : targets;
  /** Lowest level among the highest targets that are enough for a side. */
  const refOf = (side: AffixSide) => {
    const reqs = refTargets.flatMap((t) => (t.side === side ? Array<number>(t.pool?.count ?? 1).fill(t.minReq) : [])).sort((a, b) => b - a);
    const others = targets.filter((t) => t.side === side && !refTargets.includes(t)).length;
    return reqs[Math.min(need[side] - others, reqs.length) - 1] ?? Infinity;
  };
  // A candidate below this does not make Whittling useless for the others; it only rules the omen out while it is held.
  const highest = Math.min(refOf('P'), refOf('S'));
  const whittleRefReq = Number.isFinite(highest) ? highest : Math.min(...refTargets.map((t) => t.minReq));
  const trackLow = isCurrencyOn('omen_whittling') && isCurrencyOn('chaos') && whittleRefReq > 1;
  const trackCrafted = targets.some((t) => t.essence?.tier === 'perfect');
  const isLowLevel = (req: number) => trackLow && req < whittleRefReq;

  // Populate pool blockerIsLow flags after `whittleRefReq` and `trackLow` are known.
  for (let i = 0; i < pools.length; i++) {
    const p = pools[i];
    const symMembers = p.symMembers.map((m) => ({
      ...m,
      blockerIsLow: trackLow && lowLevelShare(m.blockerMods, whittleRefReq) === 1,
    }));
    const extraMember = p.extraMember
      ? {
          ...p.extraMember,
          blockerIsLow: trackLow && lowLevelShare(p.extraMember.blockerMods, whittleRefReq) === 1,
        }
      : null;
    const extra2Member = p.extra2Member
      ? {
          ...p.extra2Member,
          blockerIsLow: trackLow && lowLevelShare(p.extra2Member.blockerMods, whittleRefReq) === 1,
        }
      : null;
    const updated: ResolvedPoolTarget = {
      ...p,
      symMembers,
      extraMember,
      extra2Member,
      symBlockerIsLow: symMembers.every((m) => m.blockerIsLow),
      extraBlockerIsLow: extraMember ? extraMember.blockerIsLow : false,
      extra2BlockerIsLow: extra2Member ? extra2Member.blockerIsLow : false,
    };
    pools[i] = updated;
    targets[p.targetIdx] = { ...targets[p.targetIdx], pool: updated };
  }

  // Junk that shares a group with a target keeps that target from rolling.
  const sideMods = (side: AffixSide) => (side === 'P' ? pool.prefixes : pool.suffixes);
  const sharesGroup = (m: ResolvedMod, target: ResolvedTarget) =>
    !target.pool && !target.matchingIds.has(m.id) && m.groups.some((g) => target.blockedGroups.has(g));
  const desJams = (m: ResolvedMod) => targets.findIndex((t) => !t.pool && !t.isDesecrated && sharesGroup(m, t));
  const desPoolJamOf = (m: ResolvedMod): { readonly poolIdx: number; readonly kind: DesPoolJamKind } | null => {
    for (const p of pools) {
      if (p.extra2Member && m.groups.includes(p.extra2Member.group)) {
        return { poolIdx: p.poolIdx, kind: 'extra2' };
      }
      const hasExtra = Boolean(p.extraMember && m.groups.includes(p.extraMember.group));
      const symOverlap = m.groups.filter((g) => p.symGroups.has(g)).length;
      if (hasExtra && symOverlap > 0) return { poolIdx: p.poolIdx, kind: 'sym1_extra' };
      if (hasExtra) return { poolIdx: p.poolIdx, kind: 'extra' };
      if (symOverlap > 0) return { poolIdx: p.poolIdx, kind: symOverlap >= 2 ? 'sym2' : 'sym1' };
    }
    return null;
  };
  const blockerSide = targets.map((t): AffixSide => {
    if (t.pool) return 'S';
    const other: AffixSide = t.side === 'P' ? 'S' : 'P';
    const on = (side: AffixSide) => sideMods(side).some((m) => sharesGroup(m, t));
    return !on(t.side) && on(other) ? other : t.side;
  });
  const isBlocker = (m: ResolvedMod, target: ResolvedTarget) =>
    !target.pool && m.side === blockerSide[target.idx] && sharesGroup(m, target);
  // Only when every such modifier is low; otherwise Whittling could be trusted to remove one it never would.
  const blockerIsLow = targets.map(
    (t) =>
      !t.pool &&
      trackLow &&
      lowLevelShare(sideMods(blockerSide[t.idx]).filter((m) => isBlocker(m, t)), whittleRefReq) === 1
  );
  const poolGroupSet = new Set<string>();
  for (const p of pools) for (const g of p.allGroups) poolGroupSet.add(g);
  const isPoolMod = (m: ResolvedMod) => poolGroupSet.has(m.primaryGroup);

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
    /** Expected remaining blocker weight when one natural blocker is already held (multi-group targets). */
    readonly blockerSecondWeight: number[];
    readonly poolWeights: readonly {
      readonly avgSymTW: number;
      readonly avgSymBW: number;
      readonly symMemberTW: readonly number[];
      readonly symMemberBW: readonly number[];
      readonly extraTW: number;
      readonly extraBW: number;
      readonly extra2TW: number;
      readonly extra2BW: number;
    }[];
  }

  const isPlainJunk = (m: ResolvedMod) =>
    !isPoolMod(m) && !targets.some((t) => !t.pool && (t.matchingIds.has(m.id) || isBlocker(m, t)));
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
        t.pool || t.isDesecrated || t.isBloodmarked
          ? 0
          : t.matchingMods.reduce((sum, m) => sum + (m.requiredLevel >= minLvl ? m.weight : 0), 0)
      ),
      blockerWeight: targets.map((t) =>
        t.pool ? 0 : mods[blockerSide[t.idx]].reduce((sum, m) => sum + (isBlocker(m, t) ? m.weight : 0), 0)
      ),
      blockerSecondWeight: targets.map((t) => {
        if (t.pool) return 0;
        const byGrp = new Map<string, number>();
        for (const m of mods[blockerSide[t.idx]]) {
          if (!isBlocker(m, t)) continue;
          byGrp.set(m.primaryGroup, (byGrp.get(m.primaryGroup) ?? 0) + m.weight);
        }
        let sumW = 0;
        let sumW2 = 0;
        for (const w of byGrp.values()) {
          sumW += w;
          sumW2 += w * w;
        }
        return sumW > 0 ? sumW - sumW2 / sumW : 0;
      }),
      poolWeights: pools.map((p) => {
        const sumW = (list: readonly ResolvedMod[]) =>
          list.reduce((s, m) => s + (m.requiredLevel >= minLvl ? m.weight : 0), 0);
        const symMemberTW = p.symMembers.map((m) => sumW(m.matchingMods));
        const symMemberBW = p.symMembers.map((m) => sumW(m.blockerMods));
        return {
          avgSymTW: symMemberTW.reduce((s, w) => s + w, 0) / p.symMembers.length,
          avgSymBW: symMemberBW.reduce((s, w) => s + w, 0) / p.symMembers.length,
          symMemberTW,
          symMemberBW,
          extraTW: p.extraMember ? sumW(p.extraMember.matchingMods) : 0,
          extraBW: p.extraMember ? sumW(p.extraMember.blockerMods) : 0,
          extra2TW: p.extra2Member ? sumW(p.extra2Member.matchingMods) : 0,
          extra2BW: p.extra2Member ? sumW(p.extra2Member.blockerMods) : 0,
        };
      }),
    });
  }

  const getTierPool = (minModLevel: number): TierPoolData => tierPools.get(minModLevel)!;

  function canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean {
    if (pool.ilvl < minModLevel) return false;
    return getTierPool(minModLevel).sides[side].totalWeight > 0;
  }

  // Filled in once the starting item is resolved; rolls only happen after that.
  let known: readonly KnownJunk[] = [];
  const lockedSymIdx: number[] = pools.map(() => -1);

  const rollDistCache = new Map<string, { readonly dist: readonly RollOutcome[]; readonly openWeight: number }>();

  function computeRollEntry(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn',
    knownBits = 0,
    poolBits = 0,
    desSlot = 0,
    blk2 = 0
  ): { readonly dist: readonly RollOutcome[]; readonly openWeight: number } {
    const isP = side === 'P';
    const tp = getTierPool(minModLevel);
    const { totalWeight, groupWeights } = tp.sides[side];
    const held = known.filter((_, i) => knownBits & (1 << i));
    const onSide = targets.filter((t) => !t.pool && (t.side === side || blockerSide[t.idx] === side));
    const targetW = (t: ResolvedTarget) => (t.side === side ? tp.targetWeight[t.idx] : 0);
    const blockerW = (t: ResolvedTarget) => (blockerSide[t.idx] === side ? tp.blockerWeight[t.idx] : 0);
    const sideBits = onSide.reduce((a, t) => a | (1 << t.idx), 0);
    const blockers = onSide.reduce(
      (sum, t) =>
        sum + (blockerSide[t.idx] === side ? ((blk & (1 << t.idx)) ? 1 : 0) + ((blk2 & (1 << t.idx)) ? 1 : 0) : 0),
      0
    );
    const dpj = !isP ? desPoolJunkOf(desSlot) : null;
    let poolBlockers = 0;
    if (!isP) {
      for (const p of pools) {
        const pc = getPoolCounts(poolBits, p.poolIdx);
        poolBlockers += pc.symBlk + pc.extraBlk + pc.extra2Blk;
      }
      if (dpj) poolBlockers++;
    }
    const plainJunk = Math.max(
      0,
      Math.min(isP ? maxP : maxS, isP ? otherP : otherS) -
        blockers -
        poolBlockers -
        held.filter((k) => k.mod.side === side).length
    );
    const poolKey = !isP && pools.length > 0 ? `:${poolBits}:${dpj ? desSlot : 0}` : '';
    const cacheKey = `${tp.minModLevel}:${side}:${mask & sideBits}:${blk & sideBits}:${blk2 & sideBits}:${plainJunk}:${history}:${knownBits}${poolKey}`;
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
    const freeSecondBlk: { readonly t: ResolvedTarget; readonly weight: number }[] = [];
    for (const t of onSide) {
      for (const g of t.blockedGroups) targetGroups.add(g);
      const bit = 1 << t.idx;
      const own = targetW(t) + blockerW(t);
      if ((mask & bit) !== 0 || (blk2 & bit) !== 0) {
        remaining -= own;
      } else if ((blk & bit) !== 0) {
        const secondW = blockerSide[t.idx] === side ? tp.blockerSecondWeight[t.idx] : 0;
        remaining -= own - secondW;
        if (secondW > 0) {
          freeSecondBlk.push({ t, weight: secondW });
          open += secondW;
        }
      } else {
        free.push(t);
        open += own;
      }
    }
    const poolOpen: { poolIdx: number; symTW: number; symBW: number; extraTW: number; extraBW: number; extra2TW: number; extra2BW: number }[] = [];
    if (!isP) {
      for (const p of pools) {
        for (const g of p.allGroups) targetGroups.add(g);
        const pw = tp.poolWeights[p.poolIdx];
        const pc = getPoolCounts(poolBits, p.poolIdx);
        const desSym =
          dpj && dpj.poolIdx === p.poolIdx
            ? dpj.kind === 'sym2'
              ? 2
              : dpj.kind === 'sym1' || dpj.kind === 'sym1_extra'
              ? 1
              : 0
            : 0;
        const desExtra = dpj && dpj.poolIdx === p.poolIdx && (dpj.kind === 'extra' || dpj.kind === 'sym1_extra') ? 1 : 0;
        const desExtra2 = dpj && dpj.poolIdx === p.poolIdx && dpj.kind === 'extra2' ? 1 : 0;
        const heldSym = Math.min(p.symMembers.length, pc.symHave + pc.symBlk + desSym);
        const openSym = p.symMembers.length - heldSym;
        const heldExtra = p.extraMember ? Math.min(1, pc.extraHave + pc.extraBlk + desExtra) : 0;
        const openExtra = p.extraMember ? 1 - heldExtra : 0;
        const heldExtra2 = p.extra2Member ? Math.min(1, pc.extra2Have + pc.extra2Blk + desExtra2) : 0;
        const openExtra2 = p.extra2Member ? 1 - heldExtra2 : 0;
        const li = lockedSymIdx[p.poolIdx];
        let symTW: number;
        let symBW: number;
        if (li >= 0 && heldSym >= 1) {
          const lockTW = pw.symMemberTW[li];
          const lockBW = pw.symMemberBW[li];
          const nOther = p.symMembers.length - 1;
          const otherAvgTW = (pw.avgSymTW * p.symMembers.length - lockTW) / nOther;
          const otherAvgBW = (pw.avgSymBW * p.symMembers.length - lockBW) / nOther;
          remaining -=
            lockTW +
            lockBW +
            (heldSym - 1) * (otherAvgTW + otherAvgBW) +
            heldExtra * (pw.extraTW + pw.extraBW) +
            heldExtra2 * (pw.extra2TW + pw.extra2BW);
          symTW = openSym * otherAvgTW;
          symBW = openSym * otherAvgBW;
        } else {
          remaining -=
            heldSym * (pw.avgSymTW + pw.avgSymBW) +
            heldExtra * (pw.extraTW + pw.extraBW) +
            heldExtra2 * (pw.extra2TW + pw.extra2BW);
          symTW = openSym * pw.avgSymTW;
          symBW = openSym * pw.avgSymBW;
        }
        const extraTW = openExtra * pw.extraTW;
        const extraBW = openExtra * pw.extraBW;
        const extra2TW = openExtra2 * pw.extra2TW;
        const extra2BW = openExtra2 * pw.extra2BW;
        open += symTW + symBW + extraTW + extraBW + extra2TW + extra2BW;
        if (symTW + symBW + extraTW + extraBW + extra2TW + extra2BW > 0) {
          poolOpen.push({ poolIdx: p.poolIdx, symTW, symBW, extraTW, extraBW, extra2TW, extra2BW });
        }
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
    const push = (
      kind: RollOutcome['kind'],
      weight: number,
      extra?: { readonly targetIdx?: number; readonly poolIdx?: number }
    ) => {
      if (weight <= 0) return;
      outcomes.push({ kind, ...extra, prob: weight * meanInv });
      sum += weight * meanInv;
    };
    for (const t of free) {
      push('target', targetW(t), { targetIdx: t.idx });
      push('blocker', blockerW(t), { targetIdx: t.idx });
    }
    for (const fb of freeSecondBlk) {
      push('blocker', fb.weight, { targetIdx: fb.t.idx });
    }
    for (const po of poolOpen) {
      push('pool_sym_hit', po.symTW, { poolIdx: po.poolIdx });
      push('pool_sym_blk', po.symBW, { poolIdx: po.poolIdx });
      push('pool_extra_hit', po.extraTW, { poolIdx: po.poolIdx });
      push('pool_extra_blk', po.extraBW, { poolIdx: po.poolIdx });
      push('pool_extra2_hit', po.extra2TW, { poolIdx: po.poolIdx });
      push('pool_extra2_blk', po.extra2BW, { poolIdx: po.poolIdx });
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
    knownBits = 0,
    poolBits = 0,
    desSlot = 0,
    blk2 = 0
  ): readonly RollOutcome[] {
    return computeRollEntry(mask, otherP, otherS, side, minModLevel, blk, history, knownBits, poolBits, desSlot, blk2).dist;
  }

  function getExpectedOpenWeight(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0,
    history: JunkHistory = 'drawn',
    knownBits = 0,
    poolBits = 0,
    desSlot = 0,
    blk2 = 0
  ): number {
    return computeRollEntry(mask, otherP, otherS, side, minModLevel, blk, history, knownBits, poolBits, desSlot, blk2).openWeight;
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
    targets.findIndex((t) => !t.pool && !t.isDesecrated && m.groups.some((g) => t.blockedGroups.has(g)));
  const desJamCodeFor = (m: ResolvedMod, isExp: boolean): number => {
    const fixed = isExp ? expJams(m) : desJams(m);
    if (fixed >= 0) return fixed;
    const pj = desPoolJamOf(m);
    if (!pj) return -1;
    return 100 + pj.poolIdx * 5 + DES_POOL_KINDS.indexOf(pj.kind);
  };
  const poolSurvival = (m: ResolvedMod, poolBits: number): number => {
    if (pools.length === 0) return 1;
    const pj = desPoolJamOf(m);
    if (!pj) return 1;
    const p = pools[pj.poolIdx];
    const pc = getPoolCounts(poolBits, p.poolIdx);
    if (pj.kind === 'extra') return pc.extraHave + pc.extraBlk > 0 ? 0 : 1;
    if (pj.kind === 'extra2') return pc.extra2Have + pc.extra2Blk > 0 ? 0 : 1;
    if (pj.kind === 'sym1_extra' && pc.extraHave + pc.extraBlk > 0) return 0;
    const r = pj.kind === 'sym2' ? 2 : 1;
    const held = pc.symHave + pc.symBlk;
    const li = lockedSymIdx[p.poolIdx];
    if (li >= 0) {
      if (m.groups.includes(p.symMembers[li].group)) return 0;
      const nOther = p.symMembers.length - 1;
      const otherHeld = Math.max(0, held - 1);
      return nChooseK(nOther - otherHeld, r) / nChooseK(nOther, r);
    }
    const n = p.symMembers.length;
    return nChooseK(n - held, r) / nChooseK(n, r);
  };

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
    lich: LichId | null,
    poolBits = 0
  ): DesUnveilDist {
    const poolKey = pools.length > 0 ? `:${poolBits}` : '';
    const key = `${side}:${targetIdx}:${detTargets}:${effDesMask}:${lich ?? ''}${poolKey}`;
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
      const surv = isTarget ? 1 : poolSurvival(m, poolBits);
      if (surv <= 0) continue;
      const w = m.weight * surv;
      const missW = isTarget ? 0 : w;
      const isLow = isLowLevel(m.requiredLevel);
      entries.push({
        isDes: true,
        lich: lichOfModId(m.id),
        groups: m.groups,
        totW: w,
        targetW: isTarget ? w : 0,
        lowMissW: isLow ? missW : 0,
        highMissW: isLow ? 0 : missW,
        jams: isTarget ? -1 : desJamCodeFor(m, false),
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
      const surv = poolSurvival(m, poolBits);
      if (surv <= 0) continue;
      const w = m.weight * surv;
      let grp = expByGroup.get(m.primaryGroup);
      if (!grp) {
        grp = { groups: m.groups, totW: 0, lowMissW: 0, highMissW: 0, jams: desJamCodeFor(m, true) };
        expByGroup.set(m.primaryGroup, grp);
      }
      grp.totW += w;
      if (isLowLevel(m.requiredLevel)) grp.lowMissW += w;
      else grp.highMissW += w;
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
    const poolBits = st?.poolBits ?? 0;
    let detTargets = 0;
    for (const t of targets) {
      if (t.pool) continue;
      const bit = 1 << t.idx;
      if (
        ((heldMask & bit) !== 0 && !t.isDesecrated && !t.isBloodmarked) ||
        ((blk & bit) !== 0 && (!t.isDesecrated || t.blockedGroups.size === 1 || (((st?.blk2 ?? 0) & bit) !== 0)))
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
        if (t.pool) continue;
        const bit = 1 << t.idx;
        if ((st.blk & bit) !== 0) discount(blockerSide[t.idx], blockerIsLow[t.idx]);
        if (((st.blk2 ?? 0) & bit) !== 0) discount(blockerSide[t.idx], blockerIsLow[t.idx]);
      }
      for (const p of pools) {
        const pc = getPoolCounts(poolBits, p.poolIdx);
        for (let k = 0; k < pc.symBlk; k++) discount('S', p.symBlockerIsLow);
        if (pc.extraBlk) discount('S', p.extraBlockerIsLow);
        if (pc.extra2Blk) discount('S', p.extra2BlockerIsLow);
      }
      const abyss = desJunkOf(st.desSlot);
      if (abyss) discount(abyss.side, abyss.isLow);
      const dpj = desPoolJunkOf(st.desSlot);
      if (dpj) discount('S', dpj.isLow);
    }

    const poolKey = pools.length > 0 ? `:${poolBits}` : '';
    const key = `${side}:${targetIdx}:${rerolls}:${detTargets}:${plain.lowP}:${plain.highP}:${plain.lowS}:${plain.highS}:${lich ?? ''}${poolKey}`;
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
      const single = computeSingleUnveil(side, targetIdx, detTargets, effDesMask, lich, poolBits);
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

  const matchPoolMod = (
    mod: ResolvedMod
  ): { pool: ResolvedPoolTarget; role: 'symHit' | 'symBlk' | 'extraHit' | 'extraBlk' | 'extra2Hit' | 'extra2Blk' } | null => {
    for (const p of pools) {
      if (p.extra2Member && mod.primaryGroup === p.extra2Member.group) {
        return { pool: p, role: p.extra2Member.matchingIds.has(mod.id) ? 'extra2Hit' : 'extra2Blk' };
      }
      if (p.extraMember && mod.primaryGroup === p.extraMember.group) {
        return { pool: p, role: p.extraMember.matchingIds.has(mod.id) ? 'extraHit' : 'extraBlk' };
      }
      const sym = p.symMembers.find((m) => m.group === mod.primaryGroup);
      if (sym) {
        return { pool: p, role: sym.matchingIds.has(mod.id) ? 'symHit' : 'symBlk' };
      }
    }
    return null;
  };
  const applyPoolMod = (
    st: LevelCState,
    pm: { pool: ResolvedPoolTarget; role: 'symHit' | 'symBlk' | 'extraHit' | 'extraBlk' | 'extra2Hit' | 'extra2Blk' }
  ): LevelCState => {
    const pc = getPoolCounts(st.poolBits, pm.pool.poolIdx);
    const nextPc = {
      symHave: pc.symHave + (pm.role === 'symHit' ? 1 : 0),
      symBlk: pc.symBlk + (pm.role === 'symBlk' ? 1 : 0),
      extraHave: pc.extraHave + (pm.role === 'extraHit' ? 1 : 0),
      extraBlk: pc.extraBlk + (pm.role === 'extraBlk' ? 1 : 0),
      extra2Have: pc.extra2Have + (pm.role === 'extra2Hit' ? 1 : 0),
      extra2Blk: pc.extra2Blk + (pm.role === 'extra2Blk' ? 1 : 0),
    };
    let next: LevelCState = { ...st, poolBits: setPoolCounts(st.poolBits, pm.pool.poolIdx, nextPc) };
    if (pm.role === 'symBlk') next = addJunk(next, 'S', pm.pool.symBlockerIsLow, 1);
    else if (pm.role === 'extraBlk') next = addJunk(next, 'S', pm.pool.extraBlockerIsLow, 1);
    else if (pm.role === 'extra2Blk') next = addJunk(next, 'S', pm.pool.extra2BlockerIsLow, 1);
    return next;
  };
  const poolDeadFrac = (p: ResolvedPoolTarget) =>
    isFracDeadPoolBlocker(
      maxS,
      need.S,
      onOffer.S - p.count,
      p.symMembers.length + (p.extraMember ? 1 : 0) + (p.extra2Member ? 1 : 0),
      p.count
    );

  const lockEnds = targets.map(
    (t) =>
      need[blockerSide[t.idx]] > profile.rareLimits[blockerSide[t.idx]] - 1 || onOffer[t.side] - (t.pool?.count ?? 1) < need[t.side]
  );

  let ownStart: ResolvedOwnStart | null = null;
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
      const pm = matchPoolMod(mod);
      if (pm) {
        state = applyPoolMod(state, pm);
        continue;
      }
      const cls = classifyMagicMod(clsCtx, mod);
      if (cls.kind === 'target') {
        state = { ...state, mask: state.mask | (1 << cls.targetIdx) };
      } else if (cls.kind === 'blocker') {
        const bit = 1 << cls.targetIdx;
        const nextBlk2 = (state.blk & bit) !== 0 ? (state.blk2 ?? 0) | bit : (state.blk2 ?? 0);
        state = {
          ...addJunk(state, mod.side, blockerIsLow[cls.targetIdx], 1),
          blk: state.blk | bit,
          ...(nextBlk2 ? { blk2: nextBlk2 } : {}),
        };
      } else {
        state = addJunk(state, mod.side, cls.kind === 'low', 1);
      }
    }
    ownStart = { state, mods: resolvedMods };
  }

  const ctxForLocks = { lockEnds, blockerSide, blockerIsLow };
  const noRoomForLockedJunk = { P: pCount >= maxP, S: sCount >= maxS };
  let desPlainTarget = -1;
  let craftedBlocks = -1;
  let craftedPoolBlocker: ResolvedGoalContext['craftedPoolBlocker'] = null;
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
      const isLow = isLowLevel(mod.requiredLevel);
      const isLocked = locked.includes(mod);
      const isCrafted = mod.id === spec.crafted;
      const isAbyss = abyss.includes(mod);
      const pm = !isAbyss ? matchPoolMod(mod) : null;
      if (pm) {
        state = applyPoolMod(state, pm);
        if (isLocked) {
          if (pm.role === 'symHit') state = { ...state, fracId: fracPoolCode(pm.pool.poolIdx, 0) };
          else if (pm.role === 'extraHit') state = { ...state, fracId: fracPoolCode(pm.pool.poolIdx, 2) };
          else if (pm.role === 'extra2Hit') state = { ...state, fracId: fracPoolCode(pm.pool.poolIdx, 4) };
          else if (pm.role === 'symBlk') {
            state = { ...state, fracId: poolDeadFrac(pm.pool) ? FRAC_DEAD : fracPoolCode(pm.pool.poolIdx, 1) };
          } else if (pm.role === 'extraBlk') {
            state = { ...state, fracId: poolDeadFrac(pm.pool) ? FRAC_DEAD : fracPoolCode(pm.pool.poolIdx, 3) };
          } else {
            state = { ...state, fracId: poolDeadFrac(pm.pool) ? FRAC_DEAD : fracPoolCode(pm.pool.poolIdx, 5) };
          }
        }
        if (isCrafted && trackCrafted) {
          state = {
            ...state,
            craftedId:
              pm.role === 'symHit'
                ? craftedPoolCode(pm.pool.poolIdx, 0)
                : pm.role === 'extraHit'
                ? craftedPoolCode(pm.pool.poolIdx, 1)
                : pm.role === 'extra2Hit'
                ? craftedPoolCode(pm.pool.poolIdx, 2)
                : CRAFTED_JUNK,
          };
          if (!isLocked && (pm.role === 'symBlk' || pm.role === 'extraBlk' || pm.role === 'extra2Blk')) {
            craftedPoolBlocker = { poolIdx: pm.pool.poolIdx, count: pm.role };
          }
        }
        continue;
      }
      if (isAbyss) {
        const pmHit = matchPoolMod(mod);
        if (pmHit && (pmHit.role === 'symHit' || pmHit.role === 'extraHit' || pmHit.role === 'extra2Hit')) {
          const slot = pmHit.role === 'extra2Hit' ? 2 : pmHit.role === 'extraHit' ? 1 : 0;
          state = { ...applyPoolMod(state, pmHit), desSlot: desPoolHitCode(pmHit.pool.poolIdx, slot) };
          if (isCrafted && trackCrafted) {
            state = { ...state, craftedId: craftedPoolCode(pmHit.pool.poolIdx, slot) };
          }
          continue;
        }
        const dpj = desPoolJamOf(mod);
        const fixedCls = classifyMagicMod({ targets, blockerSide, blockerIsLow, whittleRefReq, trackLow }, mod);
        if (fixedCls.kind === 'target') {
          const plain = mod.domain !== 'desecrated';
          if (plain) desPlainTarget = fixedCls.targetIdx;
          state = {
            ...state,
            mask: state.mask | (1 << fixedCls.targetIdx),
            desSlot: plain ? DES_PLAIN_TARGET : mod.side === 'P' ? 1 : 2,
          };
          if (isCrafted && trackCrafted) state = { ...state, craftedId: fixedCls.targetIdx };
        } else if (dpj && desJams(mod) < 0) {
          state = { ...addJunk(state, mod.side, isLow, 1), desSlot: desPoolJunkCode(dpj.poolIdx, dpj.kind, isLow) };
        } else {
          state = { ...addJunk(state, mod.side, isLow, 1), desSlot: desJunkCode(mod.side, desJams(mod), isLow) };
        }
        continue;
      }
      const cls = classifyMagicMod({ targets, blockerSide, blockerIsLow, whittleRefReq, trackLow }, mod);
      if (cls.kind === 'target') {
        state = { ...state, mask: state.mask | (1 << cls.targetIdx) };
        if (isLocked) state = { ...state, fracId: cls.targetIdx };
        if (isCrafted && trackCrafted) state = { ...state, craftedId: cls.targetIdx };
      } else if (isLocked && mod.domain === 'bloodmarked' && targets.some((t) => sharesGroup(mod, t))) {
        const idx = targets.findIndex((t) => sharesGroup(mod, t));
        state = lockVialBlocker(state, idx, ctxForLocks);
      } else if (cls.kind === 'blocker') {
        const bit = 1 << cls.targetIdx;
        const nextBlk2 = (state.blk & bit) !== 0 ? (state.blk2 ?? 0) | bit : (state.blk2 ?? 0);
        state = {
          ...addJunk(state, mod.side, blockerIsLow[cls.targetIdx], 1),
          blk: state.blk | bit,
          ...(nextBlk2 ? { blk2: nextBlk2 } : {}),
        };
        if (isLocked) state = lockBlocker(state, cls.targetIdx, lockEnds);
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
    ownStart = { state: mergeDeadItem(state, { noRoomForLockedJunk }), mods };
  }
  // Another item like the player's own can be had, except on a Rare-only base or with a kept modifier that nothing adds.
  const canRestart = ownStart
    ? !goal.rareStart || !(isRareOnlyBase(pool.base.id) || goal.targets.some((t) => t.isHeldOnly))
    : profile.minRarity === 1 || isCurrencyOn('transmute');
  // Every item on the route has the same lock, so which pool member it is never changes.
  if (ownStart && goal.rareStart) {
    const lockedMod = ownStart.mods.find(
      (m) => m.domain === 'bloodmarked' || m.id === goal.rareStart?.fractured
    );
    if (lockedMod && lockedMod.domain !== 'desecrated' && lockedMod.id !== goal.rareStart.desecrated) {
      for (const p of pools) {
        if (p.symMembers.length <= 1) continue;
        const idx = p.symMembers.findIndex((sm) => sm.group === lockedMod.primaryGroup);
        if (idx >= 0) {
          lockedSymIdx[p.poolIdx] = idx;
          break;
        }
      }
    }
  }

  const getBloodmarkDist = (targetIdx: number, mask: number, occupied = 0): readonly RollOutcome[] => {
    const target = targets[targetIdx];
    const vialId = target?.bloodvialId;
    if (!vialId) return [];
    const activeBits = mask | occupied;
    let hitW = 0;
    const blockerW = new Map<number, number>();
    let lowW = 0;
    let highW = 0;
    for (const m of pool.bloodmarkedSuffixes) {
      if (!m.bloodvials?.includes(vialId)) continue;
      if (targets.some((h) => (activeBits & (1 << h.idx)) !== 0 && m.groups.some((g) => h.blockedGroups.has(g)))) {
        continue;
      }
      if (target.matchingIds.has(m.id)) {
        hitW += m.weight;
        continue;
      }
      const jammed = targets.find((u) => u.idx !== targetIdx && (mask & (1 << u.idx)) === 0 && sharesGroup(m, u));
      if (jammed) {
        blockerW.set(jammed.idx, (blockerW.get(jammed.idx) ?? 0) + m.weight);
      } else if (isLowLevel(m.requiredLevel)) {
        lowW += m.weight;
      } else {
        highW += m.weight;
      }
    }
    const tot = hitW + [...blockerW.values()].reduce((a, w) => a + w, 0) + lowW + highW;
    if (tot <= 0) return [];
    const out: RollOutcome[] = [];
    if (hitW > 0) out.push({ kind: 'target', targetIdx, prob: hitW / tot });
    for (const [idx, w] of blockerW) out.push({ kind: 'blocker', targetIdx: idx, prob: w / tot });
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
    pools,
    need,
    lockEnds,
    whittleRefReq,
    trackLow,
    noRoomForLockedJunk,
    trackCrafted,
    canRestart,
    blockerSide,
    blockerIsLow,
    ownStart,
    known,
    forgetAfter,
    desPlainTarget,
    craftedBlocks,
    craftedPoolBlocker,
    rareRolls: new Map(),
    isCurrencyOn,
    canRollWithMinLevel,
    getRollDist,
    getExpectedOpenWeight,
    desJams,
    desPoolJamOf,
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

/** A fresh base: white, or for a class without one, a Magic one that is yet to be picked up. */
export function startStateC(): LevelCState {
  return { rarity: 0, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
}

checkLevelCFields({
  rarity: 'key',
  mask: 'key',
  lowP: 'key',
  highP: 'key',
  lowS: 'key',
  highS: 'key',
  blk: 'key',
  blk2: 'key',
  fracId: 'key',
  desSlot: 'key',
  craftedId: 'key',
  known: 'key',
  kfrac: 'key',
  poolBits: 'key',
});

export function stateKeyC(st: LevelCState): string {
  if (st.rarity === 0) return 'S';
  const own = st.known ? `|k${st.known},${st.kfrac ?? 0}` : '';
  const pb = st.poolBits ? `|p${st.poolBits}` : '';
  const b2 = st.blk2 ? `|b2=${st.blk2}` : '';
  return `${st.rarity}|${st.mask}|${st.lowP}|${st.highP}|${st.lowS}|${st.highS}|${st.blk}|${st.fracId}|${st.desSlot}|${st.craftedId}${own}${pb}${b2}`;
}

/** Whether the item has as many of the targets as the goal needs, on both sides. */
export function isGoalStateC(
  st: LevelCState,
  { targets, pools, need }: Pick<ResolvedGoalContext, 'targets' | 'pools' | 'need'>
): boolean {
  if (st.rarity !== 2) return false;
  const have = { P: 0, S: 0 };
  for (const t of targets) if (!t.pool && (st.mask & (1 << t.idx)) !== 0) have[t.side]++;
  for (const p of pools) {
    const pc = getPoolCounts(st.poolBits, p.poolIdx);
    have.S += Math.min(p.count, pc.symHave + pc.extraHave + pc.extra2Have);
  }
  return have.P >= need.P && have.S >= need.S;
}

export function getStateCountsC(st: LevelCState, targets: readonly ResolvedTarget[]) {
  let tP = 0;
  let tS = 0;
  for (let i = 0; i < targets.length; i++) {
    const p = targets[i].pool;
    if (p) {
      const pc = getPoolCounts(st.poolBits, p.poolIdx);
      tS += pc.symHave + pc.extraHave + pc.extra2Have;
    } else if ((st.mask & (1 << i)) !== 0) {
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

function normalizeTransitions(list: readonly RawOutcome[], ctx: ResolvedGoalContext) {
  const map = new Map<string, { state: LevelCState; key: string; prob: number }>();
  let sum = 0;
  for (const item of list) {
    if (item.prob <= 0) continue;
    const state = mergeDeadItem(item.state, ctx);
    const key = state === item.state ? item.key ?? stateKeyC(state) : stateKeyC(state);
    sum += item.prob;
    const prev = map.get(key);
    if (prev) prev.prob += item.prob;
    else map.set(key, { state, key, prob: item.prob });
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
  if (isGoalStateC(st, ctx)) return [];
  const { targets, pools, goal, maxP, maxS, profile } = ctx;
  const maxTotal = maxP + maxS;
  const offeredS = targets.reduce((sum, t) => sum + (t.side === 'S' ? t.pool?.count ?? 1 : 0), 0);
  const poolDeadFrac = (p: ResolvedPoolTarget) =>
    isFracDeadPoolBlocker(
      maxS,
      ctx.need.S,
      offeredS - p.count,
      p.symMembers.length + (p.extraMember ? 1 : 0) + (p.extra2Member ? 1 : 0),
      p.count
    );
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
    actions.push({ action, isRestart: false, transitions: normalizeTransitions(outcomes, ctx) });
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
      const norm = normalizeTransitions(raw, ctx);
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
        if (jams >= 100) {
          const off = jams - 100;
          const poolIdx = Math.floor(off / 5);
          const kind: DesPoolJamKind = DES_POOL_KINDS[off % 5];
          out.push({ state: { ...missed, desSlot: desPoolJunkCode(poolIdx, kind, isLow) }, prob });
        } else {
          out.push({ state: { ...missed, desSlot: desJunkCode(side, jams, isLow) }, prob });
        }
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
      from.poolBits ?? 0,
      from.desSlot,
      from.blk2 ?? 0,
    ] as const;

  const updatePool = (
    st: LevelCState,
    poolIdx: number,
    delta: { symHave?: number; symBlk?: number; extraHave?: number; extraBlk?: number; extra2Have?: number; extra2Blk?: number }
  ): LevelCState => {
    const pc = getPoolCounts(st.poolBits, poolIdx);
    return {
      ...st,
      poolBits: setPoolCounts(st.poolBits, poolIdx, {
        symHave: pc.symHave + (delta.symHave ?? 0),
        symBlk: pc.symBlk + (delta.symBlk ?? 0),
        extraHave: pc.extraHave + (delta.extraHave ?? 0),
        extraBlk: pc.extraBlk + (delta.extraBlk ?? 0),
        extra2Have: pc.extra2Have + (delta.extra2Have ?? 0),
        extra2Blk: pc.extra2Blk + (delta.extra2Blk ?? 0),
      }),
    };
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
    const dist = ctx.getRollDist(...rollArgs(from, side, minModLevel, thinned));
    return dist.map((o) => {
      if (o.kind === 'target') {
        return { state: { ...base, mask: base.mask | (1 << o.targetIdx!) }, prob: o.prob };
      }
      if (o.kind === 'blocker') {
        const bit = 1 << o.targetIdx!;
        const junk = addJunk(base, side, ctx.blockerIsLow[o.targetIdx!], 1);
        const nextBlk2 = (base.blk & bit) !== 0 ? (base.blk2 ?? 0) | bit : (base.blk2 ?? 0);
        return {
          state: { ...junk, blk: base.blk | bit, ...(nextBlk2 ? { blk2: nextBlk2 } : {}) },
          prob: o.prob,
        };
      }
      if (o.kind === 'pool_sym_hit') return { state: updatePool(base, o.poolIdx!, { symHave: 1 }), prob: o.prob };
      if (o.kind === 'pool_sym_blk') {
        return { state: updatePool(addJunk(base, 'S', pools[o.poolIdx!].symBlockerIsLow, 1), o.poolIdx!, { symBlk: 1 }), prob: o.prob };
      }
      if (o.kind === 'pool_extra_hit') return { state: updatePool(base, o.poolIdx!, { extraHave: 1 }), prob: o.prob };
      if (o.kind === 'pool_extra_blk') {
        return { state: updatePool(addJunk(base, 'S', pools[o.poolIdx!].extraBlockerIsLow, 1), o.poolIdx!, { extraBlk: 1 }), prob: o.prob };
      }
      if (o.kind === 'pool_extra2_hit') return { state: updatePool(base, o.poolIdx!, { extra2Have: 1 }), prob: o.prob };
      if (o.kind === 'pool_extra2_blk') {
        return { state: updatePool(addJunk(base, 'S', pools[o.poolIdx!].extra2BlockerIsLow, 1), o.poolIdx!, { extra2Blk: 1 }), prob: o.prob };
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

  /** Split off junk the state knows more about: blockers, pool blockers, locked junk and the abyss junk. */
  const splitJunk = (base: LevelCState) => {
    const plain = { lowP: base.lowP, highP: base.highP, lowS: base.lowS, highS: base.highS };
    for (const t of targets) {
      if (t.pool) continue;
      const bit = 1 << t.idx;
      const count = ((base.blk & bit) !== 0 ? 1 : 0) + (((base.blk2 ?? 0) & bit) !== 0 ? 1 : 0);
      if (count > 0) plain[junkField(ctx.blockerSide[t.idx], ctx.blockerIsLow[t.idx])] -= count;
    }
    for (const p of pools) {
      const pc = getPoolCounts(base.poolBits, p.poolIdx);
      if (pc.symBlk > 0) plain[junkField('S', p.symBlockerIsLow)] -= pc.symBlk;
      if (pc.extraBlk > 0) plain[junkField('S', p.extraBlockerIsLow)] -= pc.extraBlk;
      if (pc.extra2Blk > 0) plain[junkField('S', p.extra2BlockerIsLow)] -= pc.extra2Blk;
    }
    const locked = fracJunkOf(base.fracId);
    if (locked) plain[junkField(locked.side, locked.isLow)]--;
    const abyss = desJunkOf(base.desSlot);
    const dpj = desPoolJunkOf(base.desSlot);
    const abyssInfo = abyss ? { side: abyss.side, isLow: abyss.isLow } : dpj ? { side: 'S' as const, isLow: dpj.isLow } : null;
    const abyssField = abyssInfo && junkField(abyssInfo.side, abyssInfo.isLow);
    const removableAbyss = abyssField && plain[abyssField] > 0 ? abyssInfo : null;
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
  const dropBlocker = (base: LevelCState, t: ResolvedTarget, dropCrafted?: boolean): LevelCState => {
    const bit = 1 << t.idx;
    const hasTwo = ((base.blk2 ?? 0) & bit) !== 0;
    const nextBlk2 = hasTwo ? (base.blk2! & ~bit) : (base.blk2 ?? 0);
    const clearCrafted =
      base.craftedId === CRAFTED_JUNK &&
      ctx.craftedBlocks === t.idx &&
      (dropCrafted !== undefined ? dropCrafted : !hasTwo);
    const { blk2: _oldBlk2, ...rest } = base;
    return {
      ...addJunk(rest, ctx.blockerSide[t.idx], ctx.blockerIsLow[t.idx], -1),
      blk: hasTwo ? base.blk : base.blk & ~bit,
      ...(nextBlk2 ? { blk2: nextBlk2 } : {}),
      craftedId: clearCrafted ? -1 : base.craftedId,
    };
  };
  /** Every way to lose one of `n` removable pool blockers of a kind; the crafted one is told apart from the rest. */
  const losePoolBlocker = (base: LevelCState, p: ResolvedPoolTarget, key: 'symBlk' | 'extraBlk' | 'extra2Blk', n: number) => {
    const isLow = key === 'symBlk' ? p.symBlockerIsLow : key === 'extraBlk' ? p.extraBlockerIsLow : p.extra2BlockerIsLow;
    const state = updatePool(addJunk(base, 'S', isLow, -1), p.poolIdx, { [key]: -1 });
    const crafted = ctx.craftedPoolBlocker;
    const holdsCrafted = base.craftedId === CRAFTED_JUNK && crafted?.poolIdx === p.poolIdx && crafted.count === key;
    if (!holdsCrafted) return [{ state, count: n, isLow }];
    const freed = { state: { ...state, craftedId: -1 }, count: 1, isLow };
    return n > 1 ? [freed, { state, count: n - 1, isLow }] : [freed];
  };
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
      const t = targets[i];
      if (t.pool) continue;
      if ((base.mask & (1 << i)) === 0) continue;
      if (base.fracId === i) continue;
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

    if (!skipsSide('S')) {
      const fp = fracPoolOf(base.fracId);
      const cp = craftedPoolOf(base.craftedId);
      const dph = desPoolHitOf(base.desSlot);
      for (const p of pools) {
        const pc = getPoolCounts(base.poolBits, p.poolIdx);
        const isDesSym = dph?.poolIdx === p.poolIdx && dph.slot === 0;
        const isCraftedSym = cp?.poolIdx === p.poolIdx && cp.slot === 0;
        const symRemDes = isDesSym && pc.symHave > 0 ? 1 : 0;
        const symHitRem = pc.symHave - (fp?.poolIdx === p.poolIdx && fp.kind === 0 ? 1 : 0) - symRemDes;
        if (symRemDes > 0) {
          const clearCrafted = isCraftedSym && symHitRem === 0;
          buckets.push({
            state: {
              ...updatePool(base, p.poolIdx, { symHave: -1 }),
              desSlot: 0,
              craftedId: clearCrafted ? -1 : base.craftedId,
            },
            count: 1,
            req: p.symMembers[0].minReq,
            min: p.symMembers[0].minReq,
          });
        }
        if (filter !== 'DES_ONLY' && symHitRem > 0) {
          if (isCraftedSym) {
            buckets.push({
              state: { ...updatePool(base, p.poolIdx, { symHave: -1 }), craftedId: -1 },
              count: 1,
              req: p.symMembers[0].minReq,
              min: p.symMembers[0].minReq,
            });
            if (symHitRem > 1) {
              buckets.push({
                state: updatePool(base, p.poolIdx, { symHave: -1 }),
                count: symHitRem - 1,
                req: p.symMembers[0].minReq,
                min: p.symMembers[0].minReq,
              });
            }
          } else {
            buckets.push({
              state: updatePool(base, p.poolIdx, { symHave: -1 }),
              count: symHitRem,
              req: p.symMembers[0].minReq,
              min: p.symMembers[0].minReq,
            });
          }
        }
        const isDesExtra = dph?.poolIdx === p.poolIdx && dph.slot === 1;
        const extraHitRem = pc.extraHave - (fp?.poolIdx === p.poolIdx && fp.kind === 2 ? 1 : 0);
        if (extraHitRem > 0 && p.extraMember && (filter !== 'DES_ONLY' || isDesExtra)) {
          const isCraftedExtra = cp?.poolIdx === p.poolIdx && cp.slot === 1;
          buckets.push({
            state: {
              ...updatePool(base, p.poolIdx, { extraHave: -1 }),
              desSlot: isDesExtra ? 0 : base.desSlot,
              craftedId: isCraftedExtra ? -1 : base.craftedId,
            },
            count: 1,
            req: p.extraMember.minReq,
            min: p.extraMember.minReq,
          });
        }
        const isDesExtra2 = dph?.poolIdx === p.poolIdx && dph.slot === 2;
        const extra2HitRem = pc.extra2Have - (fp?.poolIdx === p.poolIdx && fp.kind === 4 ? 1 : 0);
        if (extra2HitRem > 0 && p.extra2Member && (filter !== 'DES_ONLY' || isDesExtra2)) {
          const isCraftedExtra2 = cp?.poolIdx === p.poolIdx && cp.slot === 2;
          buckets.push({
            state: {
              ...updatePool(base, p.poolIdx, { extra2Have: -1 }),
              desSlot: isDesExtra2 ? 0 : base.desSlot,
              craftedId: isCraftedExtra2 ? -1 : base.craftedId,
            },
            count: 1,
            req: p.extra2Member.minReq,
            min: p.extra2Member.minReq,
          });
        }
      }
    }

    const { plain, removableAbyss } = splitJunk(base);
    if (filter !== 'DES_ONLY') {
      for (const t of targets) {
        if (t.pool) continue;
        const side = ctx.blockerSide[t.idx];
        const bit = 1 << t.idx;
        if ((base.blk & bit) === 0 || skipsSide(side)) continue;
        const isLow = ctx.blockerIsLow[t.idx];
        const hasTwo = ((base.blk2 ?? 0) & bit) !== 0;
        if (fracBlockOf(base.fracId) === t.idx) {
          // The first one is locked, so only the second can go.
          if (hasTwo) buckets.push({ state: dropBlocker(base, t, false), count: 1, req: junkReq(isLow), min: lowest(isLow) });
          continue;
        }
        if (hasTwo && base.craftedId === CRAFTED_JUNK && ctx.craftedBlocks === t.idx) {
          buckets.push({ state: dropBlocker(base, t, true), count: 1, req: junkReq(isLow), min: lowest(isLow) });
          buckets.push({ state: dropBlocker(base, t, false), count: 1, req: junkReq(isLow), min: lowest(isLow) });
        } else {
          buckets.push({
            state: dropBlocker(base, t),
            count: hasTwo ? 2 : 1,
            req: junkReq(isLow),
            min: lowest(isLow),
          });
        }
      }
      if (!skipsSide('S')) {
        const fp = fracPoolOf(base.fracId);
        for (const p of pools) {
          const pc = getPoolCounts(base.poolBits, p.poolIdx);
          for (const [key, lockedKind] of [['symBlk', 1], ['extraBlk', 3], ['extra2Blk', 5]] as const) {
            const n = pc[key] - (fp?.poolIdx === p.poolIdx && fp.kind === lockedKind ? 1 : 0);
            if (n <= 0) continue;
            for (const { state, count, isLow } of losePoolBlocker(base, p, key, n)) {
              buckets.push({ state, count, req: junkReq(isLow), min: lowest(isLow) });
            }
          }
        }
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
      const beside = (t: ResolvedTarget) => !t.isDesecrated && !t.isBloodmarked && t.minReq < ctx.whittleRefReq && base.fracId !== t.idx;
      const held = (t: ResolvedTarget) => {
        if (!t.pool) return (base.mask & (1 << t.idx)) !== 0;
        const pc = getPoolCounts(base.poolBits, t.pool.poolIdx);
        return pc.symHave + pc.extraHave + pc.extra2Have > 0;
      };
      const least = Math.min(...buckets.map((b) => b.exact ?? Infinity));
      if (least < Infinity && buckets.every((b) => b.exact !== undefined || b.min > least)) {
        const sure = buckets.filter((b) => b.exact === least);
        return sure.map((b) => ({ state: b.state, prob: 1 / sure.length }));
      }
      // Such a target may be higher or lower than the low junk.
      if (targets.some((t) => beside(t) && held(t))) return [];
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
    const restartState = ctx.ownStart?.state ?? startStateC();
    actions.push({
      action: 'RESTART',
      isRestart: true,
      transitions: [{ state: restartState, key: stateKeyC(restartState), prob: 1 }],
    });
  }

  // The junk locked in for good keeps a target out, so nothing but a new base helps.
  if (isDeadItem(st, ctx)) return actions;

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
      const bit = 1 << t.idx;
      if (t.pool || ctx.blockerSide[t.idx] !== side || (base.blk & bit) === 0) continue;
      const hasTwo = ((base.blk2 ?? 0) & bit) !== 0;
      if (hasTwo && base.craftedId === CRAFTED_JUNK && ctx.craftedBlocks === t.idx) {
        return [{ state: dropBlocker(base, t, true), prob: 0.5 }, { state: dropBlocker(base, t, false), prob: 0.5 }];
      }
      return [{ state: dropBlocker(base, t), prob: 1 }];
    }
    if (side === 'S') {
      for (const p of pools) {
        const pc = getPoolCounts(base.poolBits, p.poolIdx);
        for (const key of ['symBlk', 'extraBlk', 'extra2Blk'] as const) {
          const n = pc[key];
          if (n > 0) return losePoolBlocker(base, p, key, n).map(({ state, count }) => ({ state, prob: count / n }));
        }
      }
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
        if (
          !spec ||
          (itemRarity === 1 && spec.rareOnly) ||
          !on(markToggleId(spec)) ||
          (spec.maxIlvl !== undefined && goal.ilvl > spec.maxIlvl)
        ) return [];
        return chain(sacrifices, (sac) => rollSide(sac.state, side, itemRarity, minLvl, sac.thinned).map((r) => {
          const gained = r.state.mask & ~sac.state.mask;
          if (gained !== 0) {
            return { state: { ...r.state, fracId: 31 - Math.clz32(gained) }, prob: r.prob };
          }
          if (r.state.blk !== sac.state.blk || (r.state.blk2 ?? 0) !== (sac.state.blk2 ?? 0)) {
            const jammed = (r.state.blk & ~sac.state.blk) | ((r.state.blk2 ?? 0) & ~(sac.state.blk2 ?? 0));
            return { state: lockBlocker(r.state, 31 - Math.clz32(jammed), ctx.lockEnds), prob: r.prob };
          }
          if (side === 'S' && r.state.poolBits !== sac.state.poolBits) {
            for (const p of pools) {
              const before = getPoolCounts(sac.state.poolBits, p.poolIdx);
              const after = getPoolCounts(r.state.poolBits, p.poolIdx);
              if (after.symHave > before.symHave) return { state: { ...r.state, fracId: fracPoolCode(p.poolIdx, 0) }, prob: r.prob };
              if (after.symBlk > before.symBlk) {
                return { state: { ...r.state, fracId: poolDeadFrac(p) ? FRAC_DEAD : fracPoolCode(p.poolIdx, 1) }, prob: r.prob };
              }
              if (after.extraHave > before.extraHave) return { state: { ...r.state, fracId: fracPoolCode(p.poolIdx, 2) }, prob: r.prob };
              if (after.extraBlk > before.extraBlk) {
                return { state: { ...r.state, fracId: poolDeadFrac(p) ? FRAC_DEAD : fracPoolCode(p.poolIdx, 3) }, prob: r.prob };
              }
              if (after.extra2Have > before.extra2Have) return { state: { ...r.state, fracId: fracPoolCode(p.poolIdx, 4) }, prob: r.prob };
              if (after.extra2Blk > before.extra2Blk) {
                return { state: { ...r.state, fracId: poolDeadFrac(p) ? FRAC_DEAD : fracPoolCode(p.poolIdx, 5) }, prob: r.prob };
              }
            }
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
          return { state: lockVialBlocker(sac.state, o.targetIdx!, ctx), prob: o.prob };
        }
        const isLow = o.kind === 'junk_low';
        return { state: { ...addJunk(sac.state, 'S', isLow, 1), fracId: fracJunkCode('S', isLow) }, prob: o.prob };
      }));
      pushAction(`BLOODMARK:${t.idx}`, raw);
    }
  };

  if (st.rarity === 1) {
    // An empty Magic item is worth no more than a new base, but it can be worth more than the player's own item.
    if ((c.total > 0 || ctx.ownStart) && on('augment')) pushTieredAction('AUGMENT', (minLvl) => addAnyModOutcomes(st, 1, minLvl));
    if (on('regal')) pushTieredAction('REGAL', (minLvl) => addAnyModOutcomes(st, 2, minLvl));
    if (profile.allowEssences && st.craftedId === -1) {
      for (const t of targets) {
        if (t.pool) {
          if (full.S) continue;
          const p = t.pool;
          const pc = getPoolCounts(st.poolBits, p.poolIdx);
          if (p.symEssenceTier && on(essenceTierToggleId(p.symEssenceTier)) && pc.symHave + pc.symBlk < p.symMembers.length) {
            pushAction(`ESSENCE_REGAL:${t.idx}`, [{
              state: {
                ...updatePool(st, p.poolIdx, { symHave: 1 }),
                rarity: 2,
                craftedId: ctx.trackCrafted ? craftedPoolCode(p.poolIdx, 0) : -1,
              },
              prob: 1,
            }]);
          }
          if (p.extraEssence && on(essenceTierToggleId(p.extraEssence.tier)) && pc.extraHave === 0 && pc.extraBlk === 0) {
            pushAction(`ESSENCE_REGAL:${t.idx}:extra`, [{
              state: {
                ...updatePool(st, p.poolIdx, { extraHave: 1 }),
                rarity: 2,
                craftedId: ctx.trackCrafted ? craftedPoolCode(p.poolIdx, 1) : -1,
              },
              prob: 1,
            }]);
          }
          if (p.extra2Essence && on(essenceTierToggleId(p.extra2Essence.tier)) && pc.extra2Have === 0 && pc.extra2Blk === 0) {
            pushAction(`ESSENCE_REGAL:${t.idx}:extra2`, [{
              state: {
                ...updatePool(st, p.poolIdx, { extra2Have: 1 }),
                rarity: 2,
                craftedId: ctx.trackCrafted ? craftedPoolCode(p.poolIdx, 2) : -1,
              },
              prob: 1,
            }]);
          }
          continue;
        }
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
      if (!targets[i].pool && (st.mask & (1 << i)) !== 0 && !isFromDes(st, i)) fracturableTargets++;
    }
    const dph = desPoolHitOf(st.desSlot);
    let poolBlkSum = 0;
    for (const p of pools) {
      const pc = getPoolCounts(st.poolBits, p.poolIdx);
      const symDes = dph?.poolIdx === p.poolIdx && dph.slot === 0 ? 1 : 0;
      const extraDes = dph?.poolIdx === p.poolIdx && dph.slot === 1 ? 1 : 0;
      const extra2Des = dph?.poolIdx === p.poolIdx && dph.slot === 2 ? 1 : 0;
      fracturableTargets +=
        Math.max(0, pc.symHave - symDes) +
        Math.max(0, pc.extraHave - extraDes) +
        Math.max(0, pc.extra2Have - extra2Des);
      poolBlkSum += pc.symBlk + pc.extraBlk + pc.extra2Blk;
    }
    const { plain } = splitJunk(st);
    const plainSum = plain.lowP + plain.highP + plain.lowS + plain.highS;
    const blockersOf = (i: number) => ((st.blk >> i) & 1) + (((st.blk2 ?? 0) >> i) & 1);
    const blockers = targets.reduce((sum, t) => sum + blockersOf(t.idx), 0);
    const fracturable = fracturableTargets + plainSum + poolBlkSum + blockers;
    if (fracturable >= 4) {
      const fracOut: RawOutcome[] = [];
      for (let i = 0; i < targets.length; i++) {
        if (!targets[i].pool && (st.mask & (1 << i)) !== 0 && !isFromDes(st, i)) {
          fracOut.push({ state: { ...st, fracId: i }, prob: 1 / fracturable });
        }
      }
      for (const p of pools) {
        const pc = getPoolCounts(st.poolBits, p.poolIdx);
        const deadBlk = poolDeadFrac(p);
        const symFrac = pc.symHave - (dph?.poolIdx === p.poolIdx && dph.slot === 0 ? 1 : 0);
        const extraFrac = pc.extraHave - (dph?.poolIdx === p.poolIdx && dph.slot === 1 ? 1 : 0);
        const extra2Frac = pc.extra2Have - (dph?.poolIdx === p.poolIdx && dph.slot === 2 ? 1 : 0);
        if (symFrac > 0) fracOut.push({ state: { ...st, fracId: fracPoolCode(p.poolIdx, 0) }, prob: symFrac / fracturable });
        if (pc.symBlk > 0) {
          fracOut.push({ state: { ...st, fracId: deadBlk ? FRAC_DEAD : fracPoolCode(p.poolIdx, 1) }, prob: pc.symBlk / fracturable });
        }
        if (extraFrac > 0) fracOut.push({ state: { ...st, fracId: fracPoolCode(p.poolIdx, 2) }, prob: 1 / fracturable });
        if (pc.extraBlk > 0) {
          fracOut.push({ state: { ...st, fracId: deadBlk ? FRAC_DEAD : fracPoolCode(p.poolIdx, 3) }, prob: 1 / fracturable });
        }
        if (extra2Frac > 0) fracOut.push({ state: { ...st, fracId: fracPoolCode(p.poolIdx, 4) }, prob: 1 / fracturable });
        if (pc.extra2Blk > 0) {
          fracOut.push({ state: { ...st, fracId: deadBlk ? FRAC_DEAD : fracPoolCode(p.poolIdx, 5) }, prob: 1 / fracturable });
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
      for (const t of targets) {
        const count = blockersOf(t.idx);
        if (count > 0) fracOut.push({ state: lockBlocker(st, t.idx, ctx.lockEnds), prob: count / fracturable });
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
