import {
  ALL_MIN_MOD_LEVELS,
  enabledOrbTiers,
  getItemProfile,
  ORB_MIN_MOD_LEVEL,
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
import { findEssenceForMods, tieredActionKey } from './mechanicsRegistry';

export interface RollOutcome {
  readonly kind: 'target' | 'blocker' | 'junk_low' | 'junk_high';
  readonly targetIdx?: number;
  readonly prob: number;
}

export interface ResolvedGoalContext {
  readonly goal: CraftingGoal;
  readonly pool: ResolvedWeaponPool;
  readonly profile: ItemCategoryProfile;
  readonly maxP: number;
  readonly maxS: number;
  readonly targets: readonly ResolvedTarget[];
  readonly fullMask: number;
  readonly whittleRefReq: number;
  /** Per target: the side its blocking junk rolls on. Some abyss modifiers share a group with the other side. */
  readonly blockerSide: readonly AffixSide[];
  /** Per target: whether junk blocking it counts as low-level for Omen of Whittling. */
  readonly blockerIsLow: readonly boolean[];
  /** Index of the target an abyss modifier blocks, or -1. */
  desJams(m: ResolvedMod): number;
  /** What a missed unveil leaves behind: which target the junk blocks (-1 = none) and how often. */
  getDesJunkSplit(side: AffixSide, taken: number): readonly { readonly jams: number; readonly share: number }[];
  canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean;
  getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel?: number,
    blk?: number
  ): readonly RollOutcome[];
  getDesUnveilHitProb(side: AffixSide, targetIdx: number, draws: number, heldMask: number): number;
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
 * Mean of 1 / (weight still rollable) when `count` unknown junk groups already sit on the side,
 * drawn without replacement by weight. `open` is the weight known to be rollable.
 */
function meanInverseRemaining(junk: readonly number[], remaining: number, open: number, count: number): number {
  const total = junk.reduce((a, w) => a + w, 0);
  if (count <= 0 || total <= 0) return 1 / Math.max(remaining, open, 1);
  let mean = 0;
  for (let i = 0; i < junk.length; i++) {
    const rest = count > 1 ? junk.filter((_, j) => j !== i) : [];
    mean += (junk[i] / total) * meanInverseRemaining(rest, remaining - junk[i], open, count - 1);
  }
  return mean;
}

export function resolveGoalContext(pool: ResolvedWeaponPool, goal: CraftingGoal): ResolvedGoalContext {
  const profile = getItemProfile(pool.base.itemClass);
  const maxP = profile.maxPrefixes;
  const maxS = profile.maxSuffixes;
  const maxTotal = maxP + maxS;
  if (goal.targets.length === 0) {
    throw new Error('請至少選擇 1 條目標詞綴。');
  }
  if (goal.targets.length > maxTotal) {
    throw new Error(`目標詞綴數量最多為 ${maxTotal} 條（${maxP} 前綴 + ${maxS} 後綴）。`);
  }
  const pCount = goal.targets.filter((t) => t.side === 'P').length;
  const sCount = goal.targets.filter((t) => t.side === 'S').length;
  if (pCount > maxP || sCount > maxS) {
    throw new Error(`詞綴槽位超限：前綴 ${pCount}/${maxP}，後綴 ${sCount}/${maxS}。`);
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
      throw new Error(
        `目標「${spec.label}」在 ${pool.base.name} (ilvl ${pool.ilvl}) 詞綴池中無符合條件的詞綴（可能被基底標籤排除或等級不足）。`
      );
    }

    const matchingIds = new Set(matchingMods.map((m) => m.id));
    const blockedGroups = new Set<string>();
    for (const m of matchingMods) for (const g of m.groups) blockedGroups.add(g);
    const minReq = Math.min(...matchingMods.map((m) => m.requiredLevel));
    const maxReq = Math.max(...matchingMods.map((m) => m.requiredLevel));
    const totalWeight = matchingMods.reduce((s, m) => s + m.weight, 0);
    const sideTotal = searchPool.reduce((s, m) => s + m.weight, 0);

    const essence =
      !spec.isDesecrated && spec.essenceName !== null
        ? findEssenceForMods(pool.base.itemClass, matchingIds)
        : null;

    return {
      idx,
      specId: spec.id,
      label: spec.label,
      side: spec.side,
      isDesecrated: spec.isDesecrated,
      essence,
      matchingMods,
      matchingIds,
      blockedGroups,
      minReq,
      maxReq,
      totalWeight,
      baseSideRollProb: sideTotal > 0 ? totalWeight / sideTotal : 0,
    };
  });

  const nonDesTargets = targets.filter((t) => !t.isDesecrated);
  const whittleRefReq =
    nonDesTargets.length > 0 ? Math.min(...nonDesTargets.map((t) => t.minReq)) : 65;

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

  // Build filtered tier pool tables for every PoE2 tiered orb minimum modifier level (1, 35, 44, 50, 70).
  interface TierPoolData {
    readonly minModLevel: number;
    readonly prefixes: readonly ResolvedMod[];
    readonly suffixes: readonly ResolvedMod[];
    readonly totalWeightP: number;
    readonly totalWeightS: number;
    readonly lowJunkFracP: number;
    readonly lowJunkFracS: number;
    readonly sideGroupFullWP: Map<string, number>;
    readonly sideGroupFullWS: Map<string, number>;
    readonly targetWeight: number[];
    /** Weight of junk that would block the target. */
    readonly blockerWeight: number[];
  }

  const buildSideGroupMap = (list: readonly ResolvedMod[]) => {
    const map = new Map<string, number>();
    for (const m of list) {
      map.set(m.primaryGroup, (map.get(m.primaryGroup) ?? 0) + m.weight);
    }
    return map;
  };

  const isPlainJunk = (m: ResolvedMod) => !targets.some((t) => t.matchingIds.has(m.id) || isBlocker(m, t));
  const tierPools = new Map<number, TierPoolData>();
  for (const minLvl of ALL_MIN_MOD_LEVELS) {
    const pref = pool.prefixes.filter((m) => m.requiredLevel >= minLvl);
    const suff = pool.suffixes.filter((m) => m.requiredLevel >= minLvl);
    const twP = pref.reduce((s, m) => s + m.weight, 0);
    const twS = suff.reduce((s, m) => s + m.weight, 0);
    const ljP = lowLevelShare(pref.filter(isPlainJunk), whittleRefReq);
    const ljS = lowLevelShare(suff.filter(isPlainJunk), whittleRefReq);
    const gWP = buildSideGroupMap(pref);
    const gWS = buildSideGroupMap(suff);

    const tW = targets.map((t) => {
      if (t.isDesecrated) return 0;
      let sum = 0;
      for (const m of t.matchingMods) {
        if (m.requiredLevel >= minLvl) sum += m.weight;
      }
      return sum;
    });

    const tBlkW = targets.map((t) =>
      (blockerSide[t.idx] === 'P' ? pref : suff).reduce((sum, m) => sum + (isBlocker(m, t) ? m.weight : 0), 0)
    );

    tierPools.set(minLvl, {
      minModLevel: minLvl,
      prefixes: pref,
      suffixes: suff,
      totalWeightP: twP,
      totalWeightS: twS,
      lowJunkFracP: ljP,
      lowJunkFracS: ljS,
      sideGroupFullWP: gWP,
      sideGroupFullWS: gWS,
      targetWeight: tW,
      blockerWeight: tBlkW,
    });
  }

  function getTierPool(minModLevel: number): TierPoolData {
    return tierPools.get(minModLevel) ?? tierPools.get(1)!;
  }

  function canRollWithMinLevel(side: AffixSide, minModLevel: number): boolean {
    if (pool.ilvl < minModLevel) return false;
    const tp = getTierPool(minModLevel);
    return (side === 'P' ? tp.totalWeightP : tp.totalWeightS) > 0;
  }

  const rollDistCache = new Map<string, readonly RollOutcome[]>();

  function getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide,
    minModLevel = 1,
    blk = 0
  ): readonly RollOutcome[] {
    const isP = side === 'P';
    const tp = getTierPool(minModLevel);
    const onSide = targets.filter((t) => t.side === side || blockerSide[t.idx] === side);
    const targetW = (t: ResolvedTarget) => (t.side === side ? tp.targetWeight[t.idx] : 0);
    const blockerW = (t: ResolvedTarget) => (blockerSide[t.idx] === side ? tp.blockerWeight[t.idx] : 0);
    const sideBits = onSide.reduce((a, t) => a | (1 << t.idx), 0);
    const taken = (mask | blk) & sideBits;
    const blockers = onSide.filter((t) => blockerSide[t.idx] === side && blk & (1 << t.idx)).length;
    const plainJunk = Math.max(0, Math.min(isP ? maxP : maxS, isP ? otherP : otherS) - blockers);
    const cacheKey = `${tp.minModLevel}:${side}:${mask & sideBits}:${blk & sideBits}:${plainJunk}`;
    const hit = rollDistCache.get(cacheKey);
    if (hit) return hit;

    const targetGroups = new Set<string>();
    let remaining = isP ? tp.totalWeightP : tp.totalWeightS;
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
    const junkGroups = [...(isP ? tp.sideGroupFullWP : tp.sideGroupFullWS)]
      .filter(([g]) => !targetGroups.has(g))
      .map(([, w]) => w);
    // A perfect orb can only pick from a few groups; when junk may fill them all, it might do nothing.
    if (open === 0 && junkGroups.length <= plainJunk) {
      rollDistCache.set(cacheKey, []);
      return [];
    }
    const inverse = meanInverseRemaining(junkGroups, remaining, open, plainJunk);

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
    const lowShare = isP ? tp.lowJunkFracP : tp.lowJunkFracS;
    const junkProb = Math.max(0, 1 - sum);
    outcomes.push({ kind: 'junk_low', prob: junkProb * lowShare });
    outcomes.push({ kind: 'junk_high', prob: junkProb * (1 - lowShare) });

    const scale = 1 / (sum + junkProb);
    const dist = outcomes.filter((o) => o.prob > 0).map((o) => ({ ...o, prob: o.prob * scale }));
    rollDistCache.set(cacheKey, dist);
    return dist;
  }

  const desHitCache = new Map<string, number>();

  function getDesJunkSplit(side: AffixSide, taken: number) {
    const open = (side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter(
      (m) =>
        !targets.some(
          (t) =>
            t.matchingIds.has(m.id) || ((taken & (1 << t.idx)) !== 0 && m.groups.some((g) => t.blockedGroups.has(g)))
        )
    );
    const weight = new Map<number, number>();
    let total = 0;
    for (const m of open) {
      const jams = desJams(m);
      weight.set(jams, (weight.get(jams) ?? 0) + m.weight);
      total += m.weight;
    }
    return total > 0 ? [...weight].map(([jams, w]) => ({ jams, share: w / total })) : [{ jams: -1, share: 1 }];
  }

  function getDesUnveilHitProb(
    side: AffixSide,
    targetIdx: number,
    draws: number,
    heldMask: number
  ): number {
    const key = `${side}:${targetIdx}:${draws}:${heldMask}`;
    const cached = desHitCache.get(key);
    if (cached !== undefined) return cached;

    const blocked = new Set<string>();
    for (const t of targets) {
      if ((heldMask & (1 << t.idx)) !== 0 && !t.isDesecrated) {
        for (const g of t.blockedGroups) blocked.add(g);
      }
    }

    const src = (side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter(
      (m) => !m.groups.some((g) => blocked.has(g))
    );
    if (src.length === 0) {
      desHitCache.set(key, 0);
      return 0;
    }

    const tIds = targets[targetIdx].matchingIds;
    const k = Math.min(draws, src.length);

    function missProb(remaining: readonly ResolvedMod[], remDraws: number, remWeight: number): number {
      if (remDraws === 0) return 1;
      let p = 0;
      for (let i = 0; i < remaining.length; i++) {
        const m = remaining[i];
        if (tIds.has(m.id)) continue;
        const next = remaining.slice(0, i).concat(remaining.slice(i + 1));
        p += (m.weight / remWeight) * missProb(next, remDraws - 1, remWeight - m.weight);
      }
      return p;
    }

    const totW = src.reduce((s, m) => s + m.weight, 0);
    const hitP = 1 - missProb(src, k, totW);
    desHitCache.set(key, hitP);
    return hitP;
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
    canRollWithMinLevel,
    getRollDist,
    desJams,
    getDesJunkSplit,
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

function normalizeTransitions(list: { state: LevelCState; prob: number }[]) {
  const map = new Map<string, { state: LevelCState; key: string; prob: number }>();
  let sum = 0;
  for (const item of list) {
    if (item.prob <= 0) continue;
    const key = stateKeyC(item.state);
    sum += item.prob;
    const prev = map.get(key);
    if (prev) prev.prob += item.prob;
    else map.set(key, { state: item.state, key, prob: item.prob });
  }
  if (Math.abs(sum - 1) > 1e-6) {
    throw new Error(`轉移機率總和異常: ${sum}`);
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

  /** Push normal -> greater -> perfect variants, skipping identical distributions for speed. */
  const pushTieredAction = (
    baseKey: string,
    family: 'transmute' | 'augment' | 'regal' | 'exalt' | 'chaos',
    buildForMinLvl: (minModLevel: number) => { state: LevelCState; prob: number }[] | null
  ) => {
    const emitted: { key: string; prob: number }[][] = [];
    for (const tier of activeTiers) {
      const minLvl = ORB_MIN_MOD_LEVEL[family][tier];
      if (minLvl > 1 && goal.ilvl < minLvl) continue;
      const raw = buildForMinLvl(minLvl);
      if (!raw || raw.length === 0) continue;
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

  const addModOutcomes = (
    base: LevelCState,
    side: AffixSide,
    targetRarity: 1 | 2,
    isDesAdd = false,
    desDraws = 3,
    desTargetIdx = -1,
    minModLevel = 1
  ): { state: LevelCState; prob: number }[] => {
    const out: { state: LevelCState; prob: number }[] = [];
    if (isDesAdd) {
      const hitP = ctx.getDesUnveilHitProb(side, desTargetIdx, desDraws, base.mask);
      if (hitP > 0) {
        out.push({
          state: {
            ...base,
            rarity: targetRarity,
            mask: base.mask | (1 << desTargetIdx),
            desSlot: side === 'P' ? 1 : 2,
          },
          prob: hitP,
        });
      }
      const missP = 1 - hitP;
      if (missP > 0) {
        const isLow = 65 < ctx.whittleRefReq;
        const jState: LevelCState = {
          ...base,
          rarity: targetRarity,
          lowP: side === 'P' && isLow ? base.lowP + 1 : base.lowP,
          highP: side === 'P' && !isLow ? base.highP + 1 : base.highP,
          lowS: side === 'S' && isLow ? base.lowS + 1 : base.lowS,
          highS: side === 'S' && !isLow ? base.highS + 1 : base.highS,
        };
        for (const { jams, share } of ctx.getDesJunkSplit(side, base.mask | base.blk)) {
          out.push({ state: { ...jState, desSlot: desJunkCode(side, jams) }, prob: missP * share });
        }
      }
      return out;
    }

    const dist = ctx.getRollDist(
      base.mask | (shutOut(base) & ~base.blk),
      base.lowP + base.highP,
      base.lowS + base.highS,
      side,
      minModLevel,
      base.blk
    );
    for (const o of dist) {
      if (o.kind === 'target' && o.targetIdx !== undefined) {
        out.push({
          state: { ...base, rarity: targetRarity, mask: base.mask | (1 << o.targetIdx) },
          prob: o.prob,
        });
      } else {
        const blocked = o.kind === 'blocker' ? o.targetIdx! : -1;
        const isLow = blocked >= 0 ? ctx.blockerIsLow[blocked] : o.kind === 'junk_low';
        out.push({
          state: {
            ...base,
            rarity: targetRarity,
            lowP: side === 'P' && isLow ? base.lowP + 1 : base.lowP,
            highP: side === 'P' && !isLow ? base.highP + 1 : base.highP,
            lowS: side === 'S' && isLow ? base.lowS + 1 : base.lowS,
            highS: side === 'S' && !isLow ? base.highS + 1 : base.highS,
            blk: blocked >= 0 ? base.blk | (1 << blocked) : base.blk,
          },
          prob: o.prob,
        });
      }
    }
    return out;
  };

  const addAnyModOutcomes = (base: LevelCState, targetRarity: 1 | 2, minModLevel = 1) => {
    const c = getStateCountsC(base, targets);
    const canP = c.p < maxP && ctx.canRollWithMinLevel('P', minModLevel);
    const canS = c.s < maxS && ctx.canRollWithMinLevel('S', minModLevel);
    if (canP && canS) {
      if (targetRarity === 1 && (c.p >= 1 || c.s >= 1)) {
        return addModOutcomes(base, c.p >= 1 ? 'S' : 'P', targetRarity, false, 3, -1, minModLevel);
      }
      const onP = addModOutcomes(base, 'P', targetRarity, false, 3, -1, minModLevel);
      const onS = addModOutcomes(base, 'S', targetRarity, false, 3, -1, minModLevel);
      if (onP.length === 0 || onS.length === 0) return [];
      return [...onP, ...onS].map((o) => ({ state: o.state, prob: o.prob * 0.5 }));
    }
    if (canP) return addModOutcomes(base, 'P', targetRarity, false, 3, -1, minModLevel);
    if (canS) return addModOutcomes(base, 'S', targetRarity, false, 3, -1, minModLevel);
    return [];
  };

  const getRemovals = (
    base: LevelCState,
    filter: 'ALL' | 'P' | 'S' | 'DES_ONLY' | 'WHITTLING'
  ): { state: LevelCState; prob: number }[] => {
    const buckets: { state: LevelCState; count: number; req: number }[] = [];

    for (let i = 0; i < targets.length; i++) {
      if ((base.mask & (1 << i)) === 0) continue;
      if (base.fracId === i) continue;
      const t = targets[i];
      if (filter === 'P' && t.side !== 'P') continue;
      if (filter === 'S' && t.side !== 'S') continue;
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

    const desJunkSide = desJunkOf(base.desSlot)?.side ?? null;
    const isDesLow = 65 < ctx.whittleRefReq;

    let lP = base.lowP;
    let hP = base.highP;
    let lS = base.lowS;
    let hS = base.highS;
    for (const t of targets) {
      if ((base.blk & (1 << t.idx)) === 0) continue;
      const isLow = ctx.blockerIsLow[t.idx];
      const isP = ctx.blockerSide[t.idx] === 'P';
      if (isP && isLow) lP--;
      else if (isP) hP--;
      else if (isLow) lS--;
      else hS--;
      if (filter === 'DES_ONLY' || (filter === 'P' && !isP) || (filter === 'S' && isP)) continue;
      buckets.push({
        state: {
          ...base,
          lowP: isP && isLow ? base.lowP - 1 : base.lowP,
          highP: isP && !isLow ? base.highP - 1 : base.highP,
          lowS: !isP && isLow ? base.lowS - 1 : base.lowS,
          highS: !isP && !isLow ? base.highS - 1 : base.highS,
          blk: base.blk & ~(1 << t.idx),
        },
        count: 1,
        req: isLow ? Math.max(1, ctx.whittleRefReq - 20) : 85,
      });
    }
    if (base.fracId === 100) hP--;
    if (base.fracId === 101) hS--;
    if (base.fracId === 103) lP--;
    if (base.fracId === 104) lS--;

    const dLP = desJunkSide === 'P' && isDesLow && lP > 0 ? 1 : 0;
    const dHP = desJunkSide === 'P' && !isDesLow && hP > 0 ? 1 : 0;
    const dLS = desJunkSide === 'S' && isDesLow && lS > 0 ? 1 : 0;
    const dHS = desJunkSide === 'S' && !isDesLow && hS > 0 ? 1 : 0;

    const pushJunk = (side: AffixSide, isDesJunk: boolean, isLow: boolean, count: number) => {
      if (count <= 0) return;
      if (filter === 'P' && side !== 'P') return;
      if (filter === 'S' && side !== 'S') return;
      if (filter === 'DES_ONLY' && !isDesJunk) return;
      buckets.push({
        state: {
          ...base,
          lowP: side === 'P' && isLow ? base.lowP - 1 : base.lowP,
          highP: side === 'P' && !isLow ? base.highP - 1 : base.highP,
          lowS: side === 'S' && isLow ? base.lowS - 1 : base.lowS,
          highS: side === 'S' && !isLow ? base.highS - 1 : base.highS,
          desSlot: isDesJunk ? 0 : base.desSlot,
        },
        count,
        req: isLow ? Math.max(1, ctx.whittleRefReq - 20) : 85,
      });
    };

    pushJunk('P', false, true, lP - dLP);
    pushJunk('P', false, false, hP - dHP);
    pushJunk('S', false, true, lS - dLS);
    pushJunk('S', false, false, hS - dHS);
    pushJunk('P', true, true, dLP);
    pushJunk('P', true, false, dHP);
    pushJunk('S', true, true, dLS);
    pushJunk('S', true, false, dHS);

    if (buckets.length === 0) return [];
    if (filter === 'WHITTLING') {
      const minR = Math.min(...buckets.map((b) => b.req));
      // Which of several high-level modifiers is lowest is not tracked, so only plan around sure removals.
      if (minR >= ctx.whittleRefReq) return [];
      const lowest = buckets.filter((b) => b.req === minR);
      const tot = lowest.reduce((s, b) => s + b.count, 0);
      return lowest.map((b) => ({ state: b.state, prob: b.count / tot }));
    }
    const tot = buckets.reduce((s, b) => s + b.count, 0);
    return buckets.map((b) => ({ state: b.state, prob: b.count / tot }));
  };

  if (st.rarity === 0) {
    pushTieredAction('NEW_BASE_TRANSMUTE', 'transmute', (minLvl) => {
      const canP = ctx.canRollWithMinLevel('P', minLvl);
      const canS = ctx.canRollWithMinLevel('S', minLvl);
      if (canP && canS) {
        return [
          ...addModOutcomes(st, 'P', 1, false, 3, -1, minLvl).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
          ...addModOutcomes(st, 'S', 1, false, 3, -1, minLvl).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
        ];
      }
      if (canP) return addModOutcomes(st, 'P', 1, false, 3, -1, minLvl);
      if (canS) return addModOutcomes(st, 'S', 1, false, 3, -1, minLvl);
      return null;
    });
    return actions;
  }

  const c = getStateCountsC(st, targets);
  actions.push({
    action: 'RESTART',
    isRestart: true,
    transitions: [{ state: startStateC(), key: 'S', prob: 1 }],
  });

  // The junk locked in for good keeps a target out, so nothing but a new base helps.
  if (st.fracId === 102) return actions;

  if (st.rarity === 1) {
    if (c.total === 1) {
      const side: AffixSide = c.p === 1 ? 'S' : 'P';
      pushTieredAction('AUGMENT', 'augment', (minLvl) => {
        if (!ctx.canRollWithMinLevel(side, minLvl)) return null;
        return addModOutcomes(st, side, 1, false, 3, -1, minLvl);
      });
    }
    pushTieredAction('REGAL', 'regal', (minLvl) => {
      const res = addAnyModOutcomes(st, 2, minLvl);
      return res.length > 0 ? res : null;
    });
    if (mech.essences && profile.allowEssences) {
      for (const t of targets) {
        // Perfect essences only work on Rare items.
        if (!t.essence || t.essence.tier === 'perfect') continue;
        if ((st.mask & (1 << t.idx)) !== 0) continue;
        if (shutOut(st) & (1 << t.idx)) continue;
        if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
        if ((t.side === 'P' && c.p >= maxP) || (t.side === 'S' && c.s >= maxS)) continue;
        const ns: LevelCState = { ...st, rarity: 2, mask: st.mask | (1 << t.idx) };
        actions.push({
          action: `ESSENCE_REGAL:${t.idx}`,
          isRestart: false,
          transitions: [{ state: ns, key: stateKeyC(ns), prob: 1 }],
        });
      }
    }
    if (c.total >= 1 && mech.core_orbs) {
      const rem = getRemovals(st, 'ALL');
      if (rem.length > 0) {
        actions.push({ action: 'ANNUL', isRestart: false, transitions: normalizeTransitions(rem) });
      }
    }
    return actions;
  }

  if (c.total < maxTotal) {
    if (mech.core_orbs) {
      pushTieredAction('EXALT', 'exalt', (minLvl) => {
        const res = addAnyModOutcomes(st, 2, minLvl);
        return res.length > 0 ? res : null;
      });
    }
    if (mech.omens) {
      if (c.p < maxP) {
        pushTieredAction('OMEN_SINISTRAL_EXALT', 'exalt', (minLvl) => {
          if (!ctx.canRollWithMinLevel('P', minLvl)) return null;
          return addModOutcomes(st, 'P', 2, false, 3, -1, minLvl);
        });
      }
      if (c.s < maxS) {
        pushTieredAction('OMEN_DEXTRAL_EXALT', 'exalt', (minLvl) => {
          if (!ctx.canRollWithMinLevel('S', minLvl)) return null;
          return addModOutcomes(st, 'S', 2, false, 3, -1, minLvl);
        });
      }
    }
  }

  const addAfter = (rems: readonly { state: LevelCState; prob: number }[], minModLevel = 1) => {
    const out: { state: LevelCState; prob: number }[] = [];
    for (const r of rems) {
      const adds = addAnyModOutcomes(r.state, 2, minModLevel);
      if (adds.length === 0) return null;
      for (const a of adds) out.push({ state: a.state, prob: r.prob * a.prob });
    }
    return out;
  };

  const remAll = getRemovals(st, 'ALL');
  const remP = getRemovals(st, 'P');
  const remS = getRemovals(st, 'S');

  if (mech.core_orbs && remAll.length > 0) {
    pushTieredAction('CHAOS', 'chaos', (minLvl) => addAfter(remAll, minLvl));
    actions.push({ action: 'ANNUL', isRestart: false, transitions: normalizeTransitions(remAll) });
  }
  if (mech.omens) {
    if (remP.length > 0) {
      pushTieredAction('OMEN_SINISTRAL_ERASURE_CHAOS', 'chaos', (minLvl) => addAfter(remP, minLvl));
      actions.push({ action: 'OMEN_SINISTRAL_ANNUL', isRestart: false, transitions: normalizeTransitions(remP) });
    }
    if (remS.length > 0) {
      pushTieredAction('OMEN_DEXTRAL_ERASURE_CHAOS', 'chaos', (minLvl) => addAfter(remS, minLvl));
      actions.push({ action: 'OMEN_DEXTRAL_ANNUL', isRestart: false, transitions: normalizeTransitions(remS) });
    }
    const remWhittle = getRemovals(st, 'WHITTLING');
    if (remWhittle.length > 0) {
      pushTieredAction('OMEN_WHITTLING_CHAOS', 'chaos', (minLvl) => addAfter(remWhittle, minLvl));
    }
  }

  if (mech.desecration && st.desSlot !== 0) {
    const remDes = getRemovals(st, 'DES_ONLY');
    if (remDes.length > 0) {
      actions.push({ action: 'OMEN_LIGHT_ANNUL', isRestart: false, transitions: normalizeTransitions(remDes) });
    }
  }

  if (mech.essences && profile.allowEssences) {
    for (const t of targets) {
      if (t.essence?.tier !== 'perfect') continue;
      if ((st.mask & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      // A full side forces the removal onto that side to make room for the new modifier.
      const sideFull = (t.side === 'P' ? c.p : c.s) >= (t.side === 'P' ? maxP : maxS);
      const plainRems = sideFull ? (t.side === 'P' ? remP : remS) : remAll;
      if (plainRems.length > 0) {
        actions.push({
          action: `ESSENCE_PERFECT:${t.idx}`,
          isRestart: false,
          transitions: normalizeTransitions(
            plainRems.map((r) => ({ state: { ...r.state, mask: r.state.mask | (1 << t.idx) }, prob: r.prob }))
          ),
        });
      }
      if (!mech.omens) continue;
      for (const [side, name] of [
        ['P', `ESSENCE_SINISTRAL_CRYST:${t.idx}`],
        ['S', `ESSENCE_DEXTRAL_CRYST:${t.idx}`],
      ] as const) {
        const rems = side === 'P' ? remP : remS;
        if (rems.length === 0) continue;
        const after: { state: LevelCState; prob: number }[] = [];
        let valid = true;
        for (const r of rems) {
          const rc = getStateCountsC(r.state, targets);
          if ((t.side === 'P' && rc.p >= maxP) || (t.side === 'S' && rc.s >= maxS)) {
            valid = false;
            break;
          }
          after.push({ state: { ...r.state, mask: r.state.mask | (1 << t.idx) }, prob: r.prob });
        }
        if (valid) {
          actions.push({ action: name, isRestart: false, transitions: normalizeTransitions(after) });
        }
      }
    }
  }

  if (mech.fracture && c.total >= 4 && st.fracId === -1) {
    const fracOut: { state: LevelCState; prob: number }[] = [];
    for (let i = 0; i < targets.length; i++) {
      if ((st.mask & (1 << i)) !== 0) {
        fracOut.push({ state: { ...st, fracId: i }, prob: 1 / c.total });
      }
    }
    // Locking junk that blocks a target, or abyss junk that fills the only abyss slot, ends the base.
    const free: Record<string, number> = { Ptrue: st.lowP, Pfalse: st.highP, Strue: st.lowS, Sfalse: st.highS };
    let dead = 0;
    for (const t of targets) {
      if ((st.blk & (1 << t.idx)) === 0) continue;
      free[ctx.blockerSide[t.idx] + ctx.blockerIsLow[t.idx]]--;
      dead++;
    }
    const abyss = desJunkOf(st.desSlot);
    if (abyss) {
      free[abyss.side + (65 < ctx.whittleRefReq)]--;
      dead++;
    }
    fracOut.push({ state: { ...st, fracId: 100 }, prob: free.Pfalse / c.total });
    fracOut.push({ state: { ...st, fracId: 101 }, prob: free.Sfalse / c.total });
    fracOut.push({ state: { ...st, fracId: 103 }, prob: free.Ptrue / c.total });
    fracOut.push({ state: { ...st, fracId: 104 }, prob: free.Strue / c.total });
    fracOut.push({ state: { ...st, fracId: 102 }, prob: dead / c.total });
    actions.push({ action: 'FRACTURE', isRestart: false, transitions: normalizeTransitions(fracOut) });
  }

  if (mech.desecration && st.desSlot === 0) {
    for (const t of targets) {
      if (!t.isDesecrated) continue;
      if (((st.mask | st.blk) & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      if (t.side === 'P' && c.p < maxP) {
        actions.push({
          action: `DESECRATE_SINISTRAL:${t.idx}`,
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'P', 2, true, 3, t.idx)),
        });
        actions.push({
          action: `DESECRATE_SINISTRAL_ECHOES:${t.idx}`,
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'P', 2, true, 6, t.idx)),
        });
      }
      if (t.side === 'S' && c.s < maxS) {
        actions.push({
          action: `DESECRATE_DEXTRAL:${t.idx}`,
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'S', 2, true, 3, t.idx)),
        });
        actions.push({
          action: `DESECRATE_DEXTRAL_ECHOES:${t.idx}`,
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'S', 2, true, 6, t.idx)),
        });
      }
    }
  }

  return actions;
}
