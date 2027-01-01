import { ALL_MIN_MOD_LEVELS, type FlexPoolId, type ResolvedMod, type ResolvedWeaponPool } from './types';

export const ELE_RES_GROUPS = ['FireResistance', 'ColdResistance', 'LightningResistance'] as const;
export const CHAOS_RES_GROUP = 'ChaosResistance';
export const ATTR_GROUPS = ['Strength', 'Dexterity', 'Intelligence'] as const;

export const POOL_ORDER: readonly FlexPoolId[] = ['any_res', 'any_attr'];

/**
 * Lowest accepted Chaos Resistance requiredLevel paired with an elemental resistance floor.
 * Picks the highest Chaos tier with requiredLevel <= eleMinReq, or the lowest available Chaos tier if none fit.
 */
export function chaosMinReqForEle(eleMinReq: number, chaosMods: readonly ResolvedMod[]): number | null {
  if (chaosMods.length === 0) return null;
  let best = -1;
  let lowest = Infinity;
  for (const m of chaosMods) {
    if (m.requiredLevel < lowest) lowest = m.requiredLevel;
    if (m.requiredLevel <= eleMinReq && m.requiredLevel > best) best = m.requiredLevel;
  }
  return best >= 0 ? best : lowest;
}

/**
 * Highest requiredLevel guaranteed to exist in every group in `groups` on this pool, or -1 if any group is missing.
 */
export function poolCommonMaxReq(pool: ResolvedWeaponPool, groups: readonly string[]): number {
  let common = Infinity;
  for (const g of groups) {
    let gMax = -1;
    for (const m of pool.suffixes) {
      if (m.primaryGroup === g && m.requiredLevel > gMax) gMax = m.requiredLevel;
    }
    if (gMax < 0) return -1;
    if (gMax < common) common = gMax;
  }
  return common < Infinity ? common : -1;
}

/**
 * Splits a pool's groups into symmetric members sharing identical target weight at every orb
 * minimum modifier level <= `pool.ilvl`, isolating at most one outlier into `extraGroup`.
 */
export function splitAsymmetricByOrbLevels(
  pool: ResolvedWeaponPool,
  groups: readonly string[],
  minReq: number
): { readonly symGroups: readonly string[]; readonly extraGroup: string | null } {
  if (groups.length < 2) return { symGroups: groups, extraGroup: null };
  const lvls = ALL_MIN_MOD_LEVELS.filter((l) => l <= pool.ilvl);
  const infos = groups.map((g) => {
    const mods = pool.suffixes.filter((m) => m.primaryGroup === g);
    const sigVec = lvls.map((ml) =>
      mods.filter((m) => m.requiredLevel >= minReq && m.requiredLevel >= ml).reduce((s, m) => s + m.weight, 0)
    );
    const sig = sigVec.join(',');
    const totalW = sigVec.reduce((s, w) => s + w, 0);
    return { g, sig, count: mods.length, totalW };
  });
  if (infos.every((x) => x.sig === infos[0].sig)) {
    return { symGroups: groups, extraGroup: null };
  }
  if (infos.length === 2) {
    const [a, b] = infos;
    const extra =
      a.totalW !== b.totalW
        ? a.totalW > b.totalW
          ? a
          : b
        : a.count !== b.count
        ? a.count > b.count
          ? a
          : b
        : b;
    const sym = extra === a ? b : a;
    return { symGroups: [sym.g], extraGroup: extra.g };
  }
  const bySig = new Map<string, string[]>();
  for (const x of infos) {
    const list = bySig.get(x.sig) ?? [];
    list.push(x.g);
    bySig.set(x.sig, list);
  }
  if (bySig.size === 2) {
    const buckets = [...bySig.values()];
    const majority = buckets.find((b) => b.length === groups.length - 1);
    const outlier = buckets.find((b) => b.length === 1);
    if (majority && outlier) {
      return { symGroups: majority, extraGroup: outlier[0] };
    }
  }
  return { symGroups: groups, extraGroup: null };
}

export function resolvePoolMemberGroups(
  pool: ResolvedWeaponPool,
  id: FlexPoolId,
  includeChaos = false,
  minReq?: number
): { readonly symGroups: readonly string[]; readonly extraGroup: string | null; readonly extra2Group: string | null } | null {
  if (id === 'any_res') {
    const hasAllEle = ELE_RES_GROUPS.every((g) => pool.suffixes.some((m) => m.primaryGroup === g));
    if (!hasAllEle) return null;
    const eleSplit =
      minReq !== undefined
        ? splitAsymmetricByOrbLevels(pool, ELE_RES_GROUPS, minReq)
        : { symGroups: ELE_RES_GROUPS, extraGroup: null };
    const hasChaos = includeChaos && pool.suffixes.some((m) => m.primaryGroup === CHAOS_RES_GROUP);
    if (eleSplit.extraGroup) {
      return {
        symGroups: eleSplit.symGroups,
        extraGroup: eleSplit.extraGroup,
        extra2Group: hasChaos ? CHAOS_RES_GROUP : null,
      };
    }
    return {
      symGroups: eleSplit.symGroups,
      extraGroup: hasChaos ? CHAOS_RES_GROUP : null,
      extra2Group: null,
    };
  }
  const avail = ATTR_GROUPS.filter((g) => pool.suffixes.some((m) => m.primaryGroup === g));
  if (avail.length < 2) return null;
  const attrSplit =
    minReq !== undefined ? splitAsymmetricByOrbLevels(pool, avail, minReq) : { symGroups: avail, extraGroup: null };
  return { symGroups: attrSplit.symGroups, extraGroup: attrSplit.extraGroup, extra2Group: null };
}

export interface PoolCounts {
  readonly symHave: number;
  readonly symBlk: number;
  readonly extraHave: number;
  readonly extraBlk: number;
  readonly extra2Have: number;
  readonly extra2Blk: number;
}

/**
 * 14-bit packing for up to two suffix pools on `LevelCState.poolBits`:
 * - Pool 0 (`any_res`, bits 0..7): `((((symHave * 4 + symBlk) * 2 + extraHave) * 2 + extraBlk) * 2 + extra2Have) * 2 + extra2Blk`
 * - Pool 1 (`any_attr`, bits 8..13): `((symHave * 4 + symBlk) * 2 + extraHave) * 2 + extraBlk`
 */
export function getPoolCounts(poolBits: number | undefined, poolIdx: number): PoolCounts {
  const bits = poolBits ?? 0;
  if (poolIdx === 0) {
    const low = bits & 255;
    return {
      symHave: (low >> 6) & 3,
      symBlk: (low >> 4) & 3,
      extraHave: (low >> 3) & 1,
      extraBlk: (low >> 2) & 1,
      extra2Have: (low >> 1) & 1,
      extra2Blk: low & 1,
    };
  }
  const high = (bits >> 8) & 63;
  return {
    symHave: (high >> 4) & 3,
    symBlk: (high >> 2) & 3,
    extraHave: (high >> 1) & 1,
    extraBlk: high & 1,
    extra2Have: 0,
    extra2Blk: 0,
  };
}

export function setPoolCounts(poolBits: number | undefined, poolIdx: number, next: PoolCounts): number {
  const bits = poolBits ?? 0;
  if (poolIdx === 0) {
    const low =
      (((next.symHave & 3) << 6) |
        ((next.symBlk & 3) << 4) |
        ((next.extraHave & 1) << 3) |
        ((next.extraBlk & 1) << 2) |
        ((next.extra2Have & 1) << 1) |
        (next.extra2Blk & 1)) &
      255;
    return (bits & ~255) | low;
  }
  const high =
    (((next.symHave & 3) << 4) |
      ((next.symBlk & 3) << 2) |
      ((next.extraHave & 1) << 1) |
      (next.extraBlk & 1)) &
    63;
  return (bits & ~(63 << 8)) | (high << 8);
}

/**
 * `fracId` codes for fractured pool modifiers:
 * - Pool 0: 10..15 (kind 0=symHit, 1=symBlk, 2=extraHit, 3=extraBlk, 4=extra2Hit, 5=extra2Blk)
 * - Pool 1: 16..19 (kind 0..3)
 */
export type FracPoolKind = 0 | 1 | 2 | 3 | 4 | 5;

export const fracPoolCode = (poolIdx: number, kind: FracPoolKind): number =>
  poolIdx === 0 ? 10 + kind : 16 + kind;

export function fracPoolOf(fracId: number): { readonly poolIdx: number; readonly kind: FracPoolKind } | null {
  if (fracId >= 10 && fracId <= 15) return { poolIdx: 0, kind: (fracId - 10) as FracPoolKind };
  if (fracId >= 16 && fracId <= 19) return { poolIdx: 1, kind: (fracId - 16) as FracPoolKind };
  return null;
}

/**
 * `craftedId` codes for crafted pool modifiers:
 * - Pool 0: 10..12 (slot 0=sym, 1=extra, 2=extra2)
 * - Pool 1: 13..14 (slot 0=sym, 1=extra)
 */
export type PoolSlotKind = 0 | 1 | 2;

export const craftedPoolCode = (poolIdx: number, slot: PoolSlotKind): number =>
  poolIdx === 0 ? 10 + slot : 13 + slot;

export function craftedPoolOf(craftedId: number): { readonly poolIdx: number; readonly slot: PoolSlotKind } | null {
  if (craftedId >= 10 && craftedId <= 12) return { poolIdx: 0, slot: (craftedId - 10) as PoolSlotKind };
  if (craftedId >= 13 && craftedId <= 14) return { poolIdx: 1, slot: (craftedId - 13) as PoolSlotKind };
  return null;
}

export type DesPoolJamKind = 'sym1' | 'sym2' | 'extra' | 'sym1_extra' | 'extra2';
export const DES_POOL_KINDS: readonly DesPoolJamKind[] = ['sym1', 'sym2', 'extra', 'sym1_extra', 'extra2'];

/**
 * `desSlot` codes for abyss junk overlapping a pool:
 * - Pool 0: 36..45 (5 kinds × 2 for isLow)
 * - Pool 1: 46..53 (4 kinds × 2 for isLow)
 */
export const desPoolJunkCode = (poolIdx: number, kind: DesPoolJamKind, isLow: boolean): number => {
  const base = poolIdx === 0 ? 36 : 46;
  return base + DES_POOL_KINDS.indexOf(kind) * 2 + (isLow ? 1 : 0);
};

export function desPoolJunkOf(
  desSlot: number
): { readonly poolIdx: number; readonly kind: DesPoolJamKind; readonly isLow: boolean } | null {
  if (desSlot >= 36 && desSlot <= 45) {
    const off = desSlot - 36;
    return { poolIdx: 0, kind: DES_POOL_KINDS[off >> 1], isLow: (off & 1) === 1 };
  }
  if (desSlot >= 46 && desSlot <= 53) {
    const off = desSlot - 46;
    return { poolIdx: 1, kind: DES_POOL_KINDS[off >> 1], isLow: (off & 1) === 1 };
  }
  return null;
}

/**
 * `desSlot` codes for a starting item's ordinary pool hit placed by desecration:
 * - Pool 0: 54..56 (slot 0=sym, 1=extra, 2=extra2)
 * - Pool 1: 57..58 (slot 0=sym, 1=extra)
 */
export const desPoolHitCode = (poolIdx: number, slot: PoolSlotKind): number =>
  poolIdx === 0 ? 54 + slot : 57 + slot;

export function desPoolHitOf(desSlot: number): { readonly poolIdx: number; readonly slot: PoolSlotKind } | null {
  if (desSlot >= 54 && desSlot <= 56) return { poolIdx: 0, slot: (desSlot - 54) as PoolSlotKind };
  if (desSlot >= 57 && desSlot <= 58) return { poolIdx: 1, slot: (desSlot - 57) as PoolSlotKind };
  return null;
}

/** Whether locked junk in the group of one pool member leaves too few suffixes for the goal. */
export const isFracDeadPoolBlocker = (
  maxS: number,
  needS: number,
  /** Suffixes of the goal outside this pool. */
  otherS: number,
  totalPoolMembers: number,
  poolCount: number
): boolean => maxS - 1 < needS || otherS + Math.min(poolCount, totalPoolMembers - 1) < needS;

export function nChooseK(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let res = 1;
  for (let i = 1; i <= k; i++) res = (res * (n - i + 1)) / i;
  return res;
}
