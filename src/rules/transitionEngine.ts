import type {
  ActionTransitionList,
  AffixSide,
  CraftingGoal,
  LevelCState,
  ResolvedMod,
  ResolvedTarget,
  ResolvedWeaponPool,
} from '../data/types';
import { findEssenceForTarget } from './mechanicsRegistry';

export interface RollOutcome {
  readonly kind: 'target' | 'junk_low' | 'junk_high';
  readonly targetIdx?: number;
  readonly prob: number;
}

export interface ResolvedGoalContext {
  readonly goal: CraftingGoal;
  readonly pool: ResolvedWeaponPool;
  readonly targets: readonly ResolvedTarget[];
  readonly fullMask: number;
  readonly whittleRefReq: number;
  readonly lowJunkFracP: number;
  readonly lowJunkFracS: number;
  readonly totalWeightP: number;
  readonly totalWeightS: number;
  getRollDist(mask: number, otherP: number, otherS: number, side: AffixSide): readonly RollOutcome[];
  getDesUnveilHitProb(side: AffixSide, targetIdx: number, draws: number, heldMask: number): number;
  isGroupBlockedByHeld(targetIdx: number, mask: number): boolean;
}

interface GroupBucket {
  readonly group: string;
  readonly fullW: number;
  readonly junkDrawW: number;
  readonly targetIdx: number; // -1 for pure junk, or unheld target index
}

function computeAllJunkLowFrac(
  list: readonly ResolvedMod[],
  allTargetIds: ReadonlySet<string>,
  cutoff: number
): number {
  let lowW = 0;
  let allW = 0;
  for (const m of list) {
    if (allTargetIds.has(m.id)) continue;
    allW += m.weight;
    if (m.requiredLevel < cutoff) lowW += m.weight;
  }
  return allW > 0 ? lowW / allW : 0;
}

/**
 * Exact size-biased without-replacement per-target roll probabilities over ALL unheld groups
 * (including lower-tier junk mods belonging to unheld target groups!).
 * Properly models both cross-group blocking (e.g., IncreasedMana on Wands) and lower-tier
 * self-blocking (e.g., +1/+2/+3 Spell Gems blocking +4 Spell Gems).
 */
function computeExactTargetProbs(
  availableGroups: readonly GroupBucket[],
  baseRem: number,
  unheld: readonly ResolvedTarget[],
  junkCount: number
): Float64Array {
  const probs = new Float64Array(unheld.length);
  if (unheld.length === 0) return probs;

  const drawable = availableGroups.filter((g) => g.junkDrawW > 0);
  const k = Math.min(junkCount, drawable.length);

  if (k <= 0) {
    const denom = Math.max(baseRem, unheld.reduce((s, t) => s + t.totalWeight, 0) + 1);
    for (let t = 0; t < unheld.length; t++) {
      probs[t] = unheld[t].totalWeight / denom;
    }
    return probs;
  }

  let totalJunkDraw = 0;
  for (let i = 0; i < drawable.length; i++) totalJunkDraw += drawable[i].junkDrawW;

  const unheldPosByTargetIdx = new Map<number, number>();
  for (let t = 0; t < unheld.length; t++) unheldPosByTargetIdx.set(unheld[t].idx, t);

  const n = drawable.length;
  const blockedFlag = new Uint8Array(unheld.length);

  const addContribution = (pTuple: number, remFull: number) => {
    let openTargetW = 0;
    for (let t = 0; t < unheld.length; t++) {
      if (!blockedFlag[t]) openTargetW += unheld[t].totalWeight;
    }
    const denom = Math.max(remFull, openTargetW + 1);
    for (let t = 0; t < unheld.length; t++) {
      if (!blockedFlag[t]) {
        probs[t] += pTuple * (unheld[t].totalWeight / denom);
      }
    }
  };

  if (k === 1) {
    for (let i = 0; i < n; i++) {
      const g1 = drawable[i];
      const u1 = unheldPosByTargetIdx.get(g1.targetIdx);
      if (u1 !== undefined) blockedFlag[u1] = 1;
      addContribution(g1.junkDrawW / totalJunkDraw, baseRem - g1.fullW);
      if (u1 !== undefined) blockedFlag[u1] = 0;
    }
    return probs;
  }

  if (k === 2) {
    for (let i = 0; i < n; i++) {
      const g1 = drawable[i];
      const p1 = g1.junkDrawW / totalJunkDraw;
      const r1 = totalJunkDraw - g1.junkDrawW;
      const u1 = unheldPosByTargetIdx.get(g1.targetIdx);
      if (u1 !== undefined) blockedFlag[u1] = 1;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const g2 = drawable[j];
        const u2 = unheldPosByTargetIdx.get(g2.targetIdx);
        if (u2 !== undefined) blockedFlag[u2] = 1;
        addContribution(p1 * (g2.junkDrawW / r1), baseRem - g1.fullW - g2.fullW);
        if (u2 !== undefined) blockedFlag[u2] = 0;
      }
      if (u1 !== undefined) blockedFlag[u1] = 0;
    }
    return probs;
  }

  // k === 3
  for (let i = 0; i < n; i++) {
    const g1 = drawable[i];
    const p1 = g1.junkDrawW / totalJunkDraw;
    const r1 = totalJunkDraw - g1.junkDrawW;
    const u1 = unheldPosByTargetIdx.get(g1.targetIdx);
    if (u1 !== undefined) blockedFlag[u1] = 1;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const g2 = drawable[j];
      const p2 = p1 * (g2.junkDrawW / r1);
      const r2 = r1 - g2.junkDrawW;
      const u2 = unheldPosByTargetIdx.get(g2.targetIdx);
      if (u2 !== undefined) blockedFlag[u2] = 1;
      for (let m = 0; m < n; m++) {
        if (m === i || m === j) continue;
        const g3 = drawable[m];
        const u3 = unheldPosByTargetIdx.get(g3.targetIdx);
        if (u3 !== undefined) blockedFlag[u3] = 1;
        addContribution(p2 * (g3.junkDrawW / r2), baseRem - g1.fullW - g2.fullW - g3.fullW);
        if (u3 !== undefined) blockedFlag[u3] = 0;
      }
      if (u2 !== undefined) blockedFlag[u2] = 0;
    }
    if (u1 !== undefined) blockedFlag[u1] = 0;
  }
  return probs;
}

export function resolveGoalContext(pool: ResolvedWeaponPool, goal: CraftingGoal): ResolvedGoalContext {
  if (goal.targets.length === 0) {
    throw new Error('請至少選擇 1 條目標詞綴。');
  }
  if (goal.targets.length > 6) {
    throw new Error('目標詞綴數量最多為 6 條（3 前綴 + 3 後綴）。');
  }
  const pCount = goal.targets.filter((t) => t.side === 'P').length;
  const sCount = goal.targets.filter((t) => t.side === 'S').length;
  if (pCount > 3 || sCount > 3) {
    throw new Error(`詞綴槽位超限：前綴 ${pCount}/3，後綴 ${sCount}/3。`);
  }

  const totalWeightP = pool.prefixes.reduce((s, m) => s + m.weight, 0);
  const totalWeightS = pool.suffixes.reduce((s, m) => s + m.weight, 0);

  const targets: ResolvedTarget[] = goal.targets.map((spec, idx) => {
    const searchPool = spec.isDesecrated
      ? (spec.side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes)
      : (spec.side === 'P' ? pool.prefixes : pool.suffixes);

    const matchingMods = searchPool.filter((m) => {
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
        ? findEssenceForTarget(spec.group, spec.side, spec.essenceName)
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

  const sideTargetsP = targets.filter((t) => t.side === 'P' && !t.isDesecrated);
  const sideTargetsS = targets.filter((t) => t.side === 'S' && !t.isDesecrated);

  const allTargetIdsP = new Set<string>();
  for (const t of sideTargetsP) for (const id of t.matchingIds) allTargetIdsP.add(id);
  const allTargetIdsS = new Set<string>();
  for (const t of sideTargetsS) for (const id of t.matchingIds) allTargetIdsS.add(id);

  // Include lower-tier junk mods belonging to target groups in the low-level fraction!
  const lowJunkFracP = computeAllJunkLowFrac(pool.prefixes, allTargetIdsP, whittleRefReq);
  const lowJunkFracS = computeAllJunkLowFrac(pool.suffixes, allTargetIdsS, whittleRefReq);

  const targetBlockedW = targets.map((t) => {
    if (t.isDesecrated) return 0;
    const src = t.side === 'P' ? pool.prefixes : pool.suffixes;
    let sum = 0;
    for (const m of src) {
      if (m.groups.some((g) => t.blockedGroups.has(g))) sum += m.weight;
    }
    return sum;
  });

  const buildSideGroupMap = (list: readonly ResolvedMod[]) => {
    const map = new Map<string, number>();
    for (const m of list) {
      map.set(m.primaryGroup, (map.get(m.primaryGroup) ?? 0) + m.weight);
    }
    return map;
  };
  const sideGroupFullWP = buildSideGroupMap(pool.prefixes);
  const sideGroupFullWS = buildSideGroupMap(pool.suffixes);

  const rollDistCache = new Map<string, readonly RollOutcome[]>();

  function getRollDist(
    mask: number,
    otherP: number,
    otherS: number,
    side: AffixSide
  ): readonly RollOutcome[] {
    const isP = side === 'P';
    const sideTargets = isP ? sideTargetsP : sideTargetsS;
    const junkCount = Math.min(3, isP ? otherP : otherS);

    let sideMask = 0;
    for (const t of sideTargets) {
      if ((mask & (1 << t.idx)) !== 0) sideMask |= 1 << t.idx;
    }
    const cacheKey = `${side}:${sideMask}:${junkCount}`;
    const hit = rollDistCache.get(cacheKey);
    if (hit) return hit;

    const heldBlockedGroups = new Set<string>();
    let baseRem = isP ? totalWeightP : totalWeightS;
    const unheld: ResolvedTarget[] = [];
    for (const t of sideTargets) {
      if ((mask & (1 << t.idx)) !== 0) {
        baseRem -= targetBlockedW[t.idx];
        for (const g of t.blockedGroups) heldBlockedGroups.add(g);
      } else {
        unheld.push(t);
      }
    }

    const unheldTargetByGroup = new Map<string, ResolvedTarget>();
    for (const t of unheld) {
      for (const g of t.blockedGroups) unheldTargetByGroup.set(g, t);
    }

    const fullMap = isP ? sideGroupFullWP : sideGroupFullWS;
    const availableGroups: GroupBucket[] = [];
    for (const [group, fullW] of fullMap.entries()) {
      if (heldBlockedGroups.has(group)) continue;
      const ut = unheldTargetByGroup.get(group);
      const junkDrawW = ut ? Math.max(0, fullW - ut.totalWeight) : fullW;
      availableGroups.push({
        group,
        fullW,
        junkDrawW,
        targetIdx: ut ? ut.idx : -1,
      });
    }

    const targetProbs = computeExactTargetProbs(availableGroups, baseRem, unheld, junkCount);
    const outcomes: RollOutcome[] = [];
    let pSum = 0;
    for (let t = 0; t < unheld.length; t++) {
      const p = targetProbs[t];
      if (p > 0) {
        outcomes.push({ kind: 'target', targetIdx: unheld[t].idx, prob: p });
        pSum += p;
      }
    }
    if (pSum > 1) {
      const scale = 1 / pSum;
      for (let i = 0; i < outcomes.length; i++) {
        outcomes[i] = { ...outcomes[i], prob: outcomes[i].prob * scale };
      }
      pSum = 1;
    }

    const junkProb = Math.max(0, 1 - pSum);
    if (junkProb > 0) {
      const lowFrac = isP ? lowJunkFracP : lowJunkFracS;
      if (lowFrac > 0) outcomes.push({ kind: 'junk_low', prob: junkProb * lowFrac });
      if (lowFrac < 1) outcomes.push({ kind: 'junk_high', prob: junkProb * (1 - lowFrac) });
    }

    const filtered = outcomes.filter((o) => o.prob > 0);
    rollDistCache.set(cacheKey, filtered);
    return filtered;
  }

  const desHitCache = new Map<string, number>();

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
    targets,
    fullMask: (1 << targets.length) - 1,
    whittleRefReq,
    lowJunkFracP,
    lowJunkFracS,
    totalWeightP,
    totalWeightS,
    getRollDist,
    getDesUnveilHitProb,
    isGroupBlockedByHeld,
  };
}

export function startStateC(): LevelCState {
  return { rarity: 0, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, fracId: -1, desSlot: 0 };
}

export function stateKeyC(st: LevelCState): string {
  if (st.rarity === 0) return 'S';
  return `${st.rarity}|${st.mask}|${st.lowP}|${st.highP}|${st.lowS}|${st.highS}|${st.fracId}|${st.desSlot}`;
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
  const { targets, goal } = ctx;
  const mech = goal.enabledMechanisms;
  const actions: ActionTransitionList[] = [];

  const addModOutcomes = (
    base: LevelCState,
    side: AffixSide,
    targetRarity: 1 | 2,
    isDesAdd = false,
    desDraws = 3,
    desTargetIdx = -1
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
          desSlot: side === 'P' ? 3 : 4,
          lowP: side === 'P' && isLow ? base.lowP + 1 : base.lowP,
          highP: side === 'P' && !isLow ? base.highP + 1 : base.highP,
          lowS: side === 'S' && isLow ? base.lowS + 1 : base.lowS,
          highS: side === 'S' && !isLow ? base.highS + 1 : base.highS,
        };
        out.push({ state: jState, prob: missP });
      }
      return out;
    }

    const dist = ctx.getRollDist(base.mask, base.lowP + base.highP, base.lowS + base.highS, side);
    for (const o of dist) {
      if (o.kind === 'target' && o.targetIdx !== undefined) {
        out.push({
          state: { ...base, rarity: targetRarity, mask: base.mask | (1 << o.targetIdx) },
          prob: o.prob,
        });
      } else {
        const isLow = o.kind === 'junk_low';
        out.push({
          state: {
            ...base,
            rarity: targetRarity,
            lowP: side === 'P' && isLow ? base.lowP + 1 : base.lowP,
            highP: side === 'P' && !isLow ? base.highP + 1 : base.highP,
            lowS: side === 'S' && isLow ? base.lowS + 1 : base.lowS,
            highS: side === 'S' && !isLow ? base.highS + 1 : base.highS,
          },
          prob: o.prob,
        });
      }
    }
    return out;
  };

  const addAnyModOutcomes = (base: LevelCState, targetRarity: 1 | 2) => {
    const c = getStateCountsC(base, targets);
    const canP = c.p < 3;
    const canS = c.s < 3;
    if (canP && canS) {
      if (targetRarity === 1 && (c.p >= 1 || c.s >= 1)) {
        return addModOutcomes(base, c.p >= 1 ? 'S' : 'P', targetRarity);
      }
      return [
        ...addModOutcomes(base, 'P', targetRarity).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
        ...addModOutcomes(base, 'S', targetRarity).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
      ];
    }
    if (canP) return addModOutcomes(base, 'P', targetRarity);
    if (canS) return addModOutcomes(base, 'S', targetRarity);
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

    const desJunkSide = base.desSlot === 3 ? 'P' : base.desSlot === 4 ? 'S' : null;
    const isDesLow = 65 < ctx.whittleRefReq;

    let lP = base.lowP;
    let hP = base.highP;
    let lS = base.lowS;
    let hS = base.highS;
    if (base.fracId === 100) {
      if (hP > 0) hP--;
      else if (lP > 0) lP--;
    }
    if (base.fracId === 101) {
      if (hS > 0) hS--;
      else if (lS > 0) lS--;
    }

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
      const lowest = buckets.filter((b) => b.req === minR);
      const tot = lowest.reduce((s, b) => s + b.count, 0);
      return lowest.map((b) => ({ state: b.state, prob: b.count / tot }));
    }
    const tot = buckets.reduce((s, b) => s + b.count, 0);
    return buckets.map((b) => ({ state: b.state, prob: b.count / tot }));
  };

  if (st.rarity === 0) {
    actions.push({
      action: 'NEW_BASE_TRANSMUTE',
      isRestart: false,
      transitions: normalizeTransitions([
        ...addModOutcomes(st, 'P', 1).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
        ...addModOutcomes(st, 'S', 1).map((o) => ({ state: o.state, prob: o.prob * 0.5 })),
      ]),
    });
    return actions;
  }

  const c = getStateCountsC(st, targets);
  actions.push({
    action: 'RESTART',
    isRestart: true,
    transitions: [{ state: startStateC(), key: 'S', prob: 1 }],
  });

  if (st.rarity === 1) {
    if (c.total === 1) {
      actions.push({
        action: 'AUGMENT',
        isRestart: false,
        transitions: normalizeTransitions(addModOutcomes(st, c.p === 1 ? 'S' : 'P', 1)),
      });
    }
    actions.push({
      action: 'REGAL',
      isRestart: false,
      transitions: normalizeTransitions(addAnyModOutcomes(st, 2)),
    });
    if (mech.essences) {
      for (const t of targets) {
        if (!t.essence || t.isDesecrated) continue;
        if ((st.mask & (1 << t.idx)) !== 0) continue;
        if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
        if ((t.side === 'P' && c.p >= 3) || (t.side === 'S' && c.s >= 3)) continue;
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

  if (c.total < 6) {
    if (mech.core_orbs) {
      actions.push({
        action: 'EXALT',
        isRestart: false,
        transitions: normalizeTransitions(addAnyModOutcomes(st, 2)),
      });
    }
    if (mech.omens) {
      if (c.p < 3) {
        actions.push({
          action: 'OMEN_SINISTRAL_EXALT',
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'P', 2)),
        });
      }
      if (c.s < 3) {
        actions.push({
          action: 'OMEN_DEXTRAL_EXALT',
          isRestart: false,
          transitions: normalizeTransitions(addModOutcomes(st, 'S', 2)),
        });
      }
    }
  }

  const addAfter = (rems: readonly { state: LevelCState; prob: number }[]) => {
    const out: { state: LevelCState; prob: number }[] = [];
    for (const r of rems) {
      const adds = addAnyModOutcomes(r.state, 2);
      for (const a of adds) out.push({ state: a.state, prob: r.prob * a.prob });
    }
    return out;
  };

  const remAll = getRemovals(st, 'ALL');
  const remP = getRemovals(st, 'P');
  const remS = getRemovals(st, 'S');

  if (mech.core_orbs && remAll.length > 0) {
    actions.push({ action: 'CHAOS', isRestart: false, transitions: normalizeTransitions(addAfter(remAll)) });
    actions.push({ action: 'ANNUL', isRestart: false, transitions: normalizeTransitions(remAll) });
  }
  if (mech.omens) {
    if (remP.length > 0) {
      actions.push({ action: 'OMEN_SINISTRAL_ERASURE_CHAOS', isRestart: false, transitions: normalizeTransitions(addAfter(remP)) });
      actions.push({ action: 'OMEN_SINISTRAL_ANNUL', isRestart: false, transitions: normalizeTransitions(remP) });
    }
    if (remS.length > 0) {
      actions.push({ action: 'OMEN_DEXTRAL_ERASURE_CHAOS', isRestart: false, transitions: normalizeTransitions(addAfter(remS)) });
      actions.push({ action: 'OMEN_DEXTRAL_ANNUL', isRestart: false, transitions: normalizeTransitions(remS) });
    }
    const remWhittle = getRemovals(st, 'WHITTLING');
    if (remWhittle.length > 0) {
      actions.push({ action: 'OMEN_WHITTLING_CHAOS', isRestart: false, transitions: normalizeTransitions(addAfter(remWhittle)) });
    }
  }

  if (mech.desecration && st.desSlot !== 0) {
    const remDes = getRemovals(st, 'DES_ONLY');
    if (remDes.length > 0) {
      actions.push({ action: 'OMEN_LIGHT_ANNUL', isRestart: false, transitions: normalizeTransitions(remDes) });
    }
  }

  if (mech.essences && mech.omens) {
    for (const t of targets) {
      if (!t.essence || t.isDesecrated) continue;
      if ((st.mask & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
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
          if ((t.side === 'P' && rc.p >= 3) || (t.side === 'S' && rc.s >= 3)) {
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
    if (c.otherP > 0) fracOut.push({ state: { ...st, fracId: 100 }, prob: c.otherP / c.total });
    if (c.otherS > 0) fracOut.push({ state: { ...st, fracId: 101 }, prob: c.otherS / c.total });
    actions.push({ action: 'FRACTURE', isRestart: false, transitions: normalizeTransitions(fracOut) });
  }

  if (mech.desecration && st.desSlot === 0) {
    for (const t of targets) {
      if (!t.isDesecrated) continue;
      if ((st.mask & (1 << t.idx)) !== 0) continue;
      if (ctx.isGroupBlockedByHeld(t.idx, st.mask)) continue;
      if (t.side === 'P' && c.p < 3) {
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
      if (t.side === 'S' && c.s < 3) {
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
