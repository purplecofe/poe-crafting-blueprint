import {
  craftedPoolCode,
  DES_POOL_KINDS,
  desPoolHitCode,
  desPoolJunkCode,
  fracPoolCode,
  getPoolCounts,
  isFracDeadPoolBlocker,
  setPoolCounts,
} from '../data/pools';
import { ALL_MIN_MOD_LEVELS, checkLevelCFields, DESECRATED_SLOT_SHARE, lichOfModId, type BloodvialId, type CostModel, type LichId, type ResolvedMod } from '../data/types';
import { ORB_BASE_EN, parseAction, TIER_PREFIX_EN, type StepId } from '../rules/mechanicsRegistry';
import {
  CRAFTED_JUNK,
  DES_PLAIN_TARGET,
  desJunkCode,
  FRAC_DEAD,
  fracBlockCode,
  fracJunkCode,
  rememberKnown,
  type ResolvedGoalContext,
} from '../rules/transitionEngine';
import type { MdpGraph } from './mdpGraph';

export interface MonteCarloReport {
  readonly trials: number;
  readonly seed: number;
  readonly elapsedMs: number;
  readonly analyticalSteps: number;
  readonly meanSteps: number;
  readonly ci95HalfWidth: number;
  readonly p50: number;
  readonly p90: number;
  readonly p99: number;
  readonly meanRestarts: number;
  readonly gapPct: number;
  readonly missingPolicyHits: number;
  readonly timeoutCount: number;
  /** Unrounded mean and variance of one trial, for pooling batches. */
  readonly sample: { readonly mean: number; readonly variance: number };
}

interface CompiledPoolSide {
  readonly n: number;
  readonly total: number;
  readonly cdf: Float64Array;
  readonly weights: Float64Array;
  readonly reqs: Int16Array;
  readonly isLow: Uint8Array;
  readonly targetIdx: Int8Array;
  /** Target this modifier would block, or -1. */
  readonly blocks: Int8Array;
  readonly groupIds: readonly Int32Array[];
  readonly sideNum: 0 | 1;
  readonly lichCode: Uint8Array;
  readonly poolIdx: Int8Array;
  /** 0=none, 1=symHit, 2=symBlk, 3=extraHit, 4=extraBlk, 5=extra2Hit, 6=extra2Blk */
  readonly poolRole: Uint8Array;
  /** -1=none, else poolIdx * 5 + kindIdx (see `DES_POOL_KINDS`) */
  readonly desPoolJam: Int8Array;
}

function makeRng(seed: number) {
  let a = seed >>> 0;
  return function rand(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cases of the `switch` in the trial loop. */
const ACTION_CODES: Readonly<Record<StepId | 'RESTART' | 'GOAL', number>> = {
  RESTART: 0,
  NEW_BASE_TRANSMUTE: 1,
  NEW_MAGIC_BASE: 36,
  AUGMENT: 2,
  REGAL: 3,
  ESSENCE_REGAL: 4,
  EXALT: 5,
  OMEN_SINISTRAL_EXALT: 6,
  OMEN_DEXTRAL_EXALT: 7,
  CHAOS: 8,
  OMEN_SINISTRAL_ERASURE_CHAOS: 9,
  OMEN_DEXTRAL_ERASURE_CHAOS: 10,
  OMEN_WHITTLING_CHAOS: 11,
  ANNUL: 12,
  OMEN_SINISTRAL_ANNUL: 13,
  OMEN_DEXTRAL_ANNUL: 14,
  OMEN_LIGHT_ANNUL: 15,
  ESSENCE_SINISTRAL_CRYST: 16,
  ESSENCE_DEXTRAL_CRYST: 17,
  FRACTURE: 18,
  DESECRATE_SINISTRAL: 19,
  DESECRATE_SINISTRAL_ECHOES: 20,
  DESECRATE_DEXTRAL: 21,
  DESECRATE_DEXTRAL_ECHOES: 22,
  ESSENCE_PERFECT: 23,
  DESECRATE_SINISTRAL_LICH: 26,
  DESECRATE_DEXTRAL_LICH: 27,
  DESECRATE_SINISTRAL_LICH_ECHOES: 28,
  DESECRATE_DEXTRAL_LICH_ECHOES: 29,
  FORGEMARK_P: 30,
  FORGEMARK_S: 31,
  BLOODMARK: 32,
  OMEN_GREATER_EXALT: 33,
  OMEN_SINISTRAL_GREATER_EXALT: 34,
  OMEN_DEXTRAL_GREATER_EXALT: 35,
  GOAL: 99,
};

function encodeActionCode(name: string): { code: number; arg: number; extra: number; minLvl: number } {
  const { baseKey, targetIdx, extraSlot, minModLevel } = parseAction(name);
  if (!Object.hasOwn(ACTION_CODES, baseKey)) throw new Error(`Unknown MC action: ${name}`);
  return { code: ACTION_CODES[baseKey as keyof typeof ACTION_CODES], arg: targetIdx, extra: extraSlot, minLvl: minModLevel };
}

function cdfPick(cdf: Float64Array, total: number, n: number, rng: () => number): number {
  const r = rng() * total;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cdf[mid] < r) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const FRAC_HIGH_P = fracJunkCode('P', false);
const FRAC_HIGH_S = fracJunkCode('S', false);
const FRAC_LOW_P = fracJunkCode('P', true);
const FRAC_LOW_S = fracJunkCode('S', true);
const FRAC_BLOCK_BASE = fracBlockCode(0);

// Flat Level C policy lookup table (53-bit Number when no pools, BigInt when pools are present)
export const encodeFrac = (f: number): number =>
  f === -1 ? 0 : f === FRAC_HIGH_P ? 14 : f === FRAC_HIGH_S ? 15 : f === FRAC_DEAD ? 13 : f === FRAC_LOW_P ? 11 : f === FRAC_LOW_S ? 12 : f + 1;

export const encodeFracBig = (f: number): number =>
  f === -1
    ? 0
    : f === FRAC_HIGH_P
      ? 21
      : f === FRAC_HIGH_S
        ? 22
        : f === FRAC_DEAD
          ? 23
          : f === FRAC_LOW_P
            ? 24
            : f === FRAC_LOW_S
              ? 25
              : f >= FRAC_BLOCK_BASE
                ? 26 + f - FRAC_BLOCK_BASE
                : f + 1;

export const encodeCrafted = (c: number, big: boolean): number => (c === CRAFTED_JUNK && !big ? 15 : c + 1);

checkLevelCFields({
  rarity: 'packed',
  mask: 'packed',
  lowP: 'packed',
  highP: 'packed',
  lowS: 'packed',
  highS: 'packed',
  blk: 'packed',
  blk2: 'packed',
  fracId: 'packed',
  desSlot: 'packed',
  craftedId: 'packed',
  known: 'packed',
  kfrac: 'packed',
  poolBits: 'packed',
});

export const packC = (
  r: number,
  m: number,
  lP: number,
  hP: number,
  lS: number,
  hS: number,
  fC: number,
  dS: number,
  b: number,
  b2: number,
  cC: number,
  kn: number,
  kf: number
): number => ((((((((((kn * 8 + kf) * 3 + r) * 128 + m) * 8 + lP) * 8 + hP) * 8 + lS) * 8 + hS) * 16 + fC) * 64 + dS) * 128 + b) * 32 + b2 * 16 + cC;

export const packCBig = (
  r: number,
  m: number,
  lP: number,
  hP: number,
  lS: number,
  hS: number,
  fC: number,
  dS: number,
  b: number,
  b2: number,
  cC: number,
  kn: number,
  kf: number,
  pb: number
): bigint => {
  let v = BigInt(pb);
  v = (v << 7n) | BigInt(kn);
  v = (v << 3n) | BigInt(kf);
  v = (v << 2n) | BigInt(r);
  v = (v << 10n) | BigInt(m);
  v = (v << 3n) | BigInt(lP);
  v = (v << 3n) | BigInt(hP);
  v = (v << 3n) | BigInt(lS);
  v = (v << 3n) | BigInt(hS);
  v = (v << 6n) | BigInt(fC);
  v = (v << 7n) | BigInt(dS);
  v = (v << 10n) | BigInt(b);
  v = (v << 10n) | BigInt(b2);
  v = (v << 5n) | BigInt(cC);
  return v;
};

/**
 * Independent concrete-item Monte Carlo validator.
 * Rolls actual RePoE mod IDs with integer group-intersection blocking, exact `required_level`
 * comparisons for Omen of Whittling, and without-replacement weighted Desecration unveils.
 */
export function runConcreteMonteCarlo(
  ctx: ResolvedGoalContext,
  graph: MdpGraph,
  policyNames: readonly string[],
  analyticalSteps: number,
  opts: {
    trials?: number;
    seed?: number;
    maxStepsPerTrial?: number;
    onProgress?: (done: number, total: number) => void;
    /**
     * Values of the graph's states. Each trial then scores V(start) plus, for every step taken, what the step
     * really costs on the concrete item minus what V promised. The mean is still the expected number of actions,
     * whatever V is, but trials differ far less because V already explains most of the luck.
     */
    values?: ArrayLike<number>;
    /** When provided with `mode: 'cost'`, measures the money spent instead of the action count. Time is not included. */
    costModel?: CostModel;
  } = {}
): MonteCarloReport {
  const trials = opts.trials ?? 50000;
  const seed = opts.seed ?? 20261220;
  const maxSteps = opts.maxStepsPerTrial ?? 150000;
  const onProgress = opts.onProgress;

  const t0 = performance.now();
  const rng = makeRng(seed);
  const maxP = ctx.maxP;
  const maxS = ctx.maxS;
  const magicMaxP = ctx.profile.magicLimits.P;
  const magicMaxS = ctx.profile.magicLimits.S;

  const groupToId = new Map<string, number>();
  const internGroup = (g: string) => {
    let id = groupToId.get(g);
    if (id === undefined) {
      id = groupToId.size;
      groupToId.set(g, id);
    }
    return id;
  };

const LICH_CODE: Readonly<Record<LichId, number>> = { ulaman: 1, amanamu: 2, kurgal: 3 };

  const compileSide = (list: readonly ResolvedMod[], sideNum: 0 | 1): CompiledPoolSide => {
    const n = list.length;
    const cdf = new Float64Array(n);
    const weights = new Float64Array(n);
    const reqs = new Int16Array(n);
    const isLow = new Uint8Array(n);
    const targetIdx = new Int8Array(n);
    const blocks = new Int8Array(n).fill(-1);
    const groupIds: Int32Array[] = new Array(n);
    const lichCode = new Uint8Array(n);
    const poolIdx = new Int8Array(n).fill(-1);
    const poolRole = new Uint8Array(n);
    const desPoolJam = new Int8Array(n).fill(-1);

    let total = 0;
    for (let i = 0; i < n; i++) {
      const m = list[i];
      total += m.weight;
      cdf[i] = total;
      weights[i] = m.weight;
      reqs[i] = m.requiredLevel;
      isLow[i] = ctx.trackLow && m.requiredLevel < ctx.whittleRefReq ? 1 : 0;
      const lich = lichOfModId(m.id);
      lichCode[i] = lich ? LICH_CODE[lich] : 0;
      groupIds[i] = Int32Array.from(m.groups.map(internGroup));
      const dpj = ctx.desPoolJamOf(m);
      if (dpj) desPoolJam[i] = dpj.poolIdx * 5 + DES_POOL_KINDS.indexOf(dpj.kind);
      let tMatch = -1;
      for (let t = 0; t < ctx.targets.length; t++) {
        if (ctx.targets[t].pool) continue;
        if (ctx.targets[t].matchingIds.has(m.id)) {
          tMatch = t;
          break;
        }
      }
      targetIdx[i] = tMatch;
      if (tMatch === -1 && m.domain === 'item') {
        const t = ctx.targets.find((x) => !x.pool && ctx.blockerSide[x.idx] === m.side && m.groups.some((g) => x.blockedGroups.has(g)));
        if (t) {
          blocks[i] = t.idx;
          isLow[i] = ctx.blockerIsLow[t.idx] ? 1 : 0;
        } else if (m.side === 'S') {
          for (const p of ctx.pools) {
            if (p.extra2Member && m.primaryGroup === p.extra2Member.group) {
              poolIdx[i] = p.poolIdx;
              const isHit = p.extra2Member.matchingIds.has(m.id);
              poolRole[i] = isHit ? 5 : 6;
              if (!isHit) isLow[i] = p.extra2BlockerIsLow ? 1 : 0;
              break;
            }
            if (p.extraMember && m.primaryGroup === p.extraMember.group) {
              poolIdx[i] = p.poolIdx;
              const isHit = p.extraMember.matchingIds.has(m.id);
              poolRole[i] = isHit ? 3 : 4;
              if (!isHit) isLow[i] = p.extraBlockerIsLow ? 1 : 0;
              break;
            }
            const sym = p.symMembers.find((sm) => sm.group === m.primaryGroup);
            if (sym) {
              poolIdx[i] = p.poolIdx;
              const isHit = sym.matchingIds.has(m.id);
              poolRole[i] = isHit ? 1 : 2;
              if (!isHit) isLow[i] = p.symBlockerIsLow ? 1 : 0;
              break;
            }
          }
        }
      } else if (tMatch === -1) {
        blocks[i] = ctx.desJams(m);
      }
    }
    return { n, total, cdf, weights, reqs, isLow, targetIdx, blocks, groupIds, sideNum, lichCode, poolIdx, poolRole, desPoolJam };
  };

  // What no roll adds carries weight 0 and sits last, here and in the desecrated lists: an item can only come with it.
  const heldOnly = (isDes: boolean, side: 'P' | 'S') =>
    ctx.pool.heldOnlyMods.filter((m) => (m.domain === 'desecrated') === isDes && m.side === side);
  const sideList = (side: 'P' | 'S'): readonly ResolvedMod[] => [
    ...(side === 'P' ? ctx.pool.prefixes : ctx.pool.suffixes),
    ...ctx.pool.essenceMods.filter((m) => m.side === side),
    ...heldOnly(false, side),
  ];
  const listP = sideList('P');
  const listS = sideList('S');
  const P = compileSide(listP, 0);
  const S = compileSide(listS, 1);
  const listDesP = [...ctx.pool.desecratedPrefixes, ...heldOnly(true, 'P')];
  const listDesS = [...ctx.pool.desecratedSuffixes, ...heldOnly(true, 'S')];
  const desP = compileSide(listDesP, 0);
  const desS = compileSide(listDesS, 1);
  const VIAL_ORDER: readonly BloodvialId[] = ['komaki', 'eldra', 'rithva', 'sevira'];
  const vialMods: readonly (readonly ResolvedMod[])[] = VIAL_ORDER.map((v) =>
    ctx.pool.bloodmarkedSuffixes.filter((m) => m.bloodvials?.includes(v))
  );
  const vialPools: CompiledPoolSide[] = vialMods.map((list) => compileSide(list, 1));

  const magicSpec = ctx.goal.magicStart;
  const rareSpec = ctx.goal.rareStart;
  /** The concrete modifiers of the player's Rare item, with what the state remembers of each. */
  const rareSlots = (rareSpec?.modIds ?? []).map((id) => {
    const lists: readonly (readonly [CompiledPoolSide, readonly ResolvedMod[]])[] = [
      [P, listP], [S, listS], [desP, listDesP], [desS, listDesS],
      ...vialPools.map((pool, v) => [pool, vialMods[v]] as const),
    ];
    for (const [pool, list] of lists) {
      const idx = list.findIndex((m) => m.id === id);
      if (idx < 0) continue;
      return {
        mod: list[idx],
        pool,
        idx,
        isDes: pool === desP || pool === desS || id === rareSpec!.desecrated,
        isLocked: vialPools.includes(pool) || id === rareSpec!.fractured,
        isCrafted: id === rareSpec!.crafted,
        known: ctx.known.findIndex((k) => k.mod.id === id) + 1,
      };
    }
    throw new Error(`Invalid rareStart mod ID: ${id}`);
  });
  const startMods = (magicSpec?.modIds ?? []).map((modId) => {
    const pIdx = ctx.pool.prefixes.findIndex((m) => m.id === modId);
    if (pIdx >= 0) return { pool: P, idx: pIdx };
    const sIdx = ctx.pool.suffixes.findIndex((m) => m.id === modId);
    if (sIdx >= 0) return { pool: S, idx: sIdx };
    throw new Error(`Invalid magicStart mod ID: ${modId}`);
  });

  interface TierSubPool {
    readonly n: number;
    readonly total: number;
    readonly masterIdx: Int16Array;
    readonly cdf: Float64Array;
    readonly weights: Float64Array;
  }

  const compileSubPool = (master: CompiledPoolSide, minLvl: number): TierSubPool => {
    const mIdx: number[] = [];
    const wts: number[] = [];
    let tot = 0;
    for (let i = 0; i < master.n; i++) {
      if (master.reqs[i] >= minLvl && master.weights[i] > 0) {
        mIdx.push(i);
        tot += master.weights[i];
        wts.push(tot);
      }
    }
    const n = mIdx.length;
    const weights = new Float64Array(n);
    for (let i = 0; i < n; i++) weights[i] = master.weights[mIdx[i]];
    return {
      n,
      total: tot,
      masterIdx: Int16Array.from(mIdx),
      cdf: Float64Array.from(wts),
      weights,
    };
  };

  const boneMinLvl = ctx.profile.abyssBone.minModLevel;
  const subPoolP: TierSubPool[] = [];
  const subPoolS: TierSubPool[] = [];
  for (const minLvl of new Set([...ALL_MIN_MOD_LEVELS, boneMinLvl])) {
    subPoolP[minLvl] = compileSubPool(P, minLvl);
    subPoolS[minLvl] = compileSubPool(S, minLvl);
  }

  const essPools = ctx.targets.map((t) => {
    if (!t.essence || t.isDesecrated || t.pool) return null;
    const { modId } = t.essence;
    return { pool: t.side === 'P' ? P : S, modIdx: (t.side === 'P' ? listP : listS).findIndex((m) => m.id === modId) };
  });
  const poolSymEssIdx = ctx.pools.map((p) =>
    p.symEssences.map((e) => listS.findIndex((m) => m.id === e.modId)).filter((idx) => idx >= 0)
  );
  const poolExtraEssIdx = ctx.pools.map((p) =>
    p.extraEssence ? listS.findIndex((m) => m.id === p.extraEssence!.modId) : -1
  );
  const poolExtra2EssIdx = ctx.pools.map((p) =>
    p.extra2Essence ? listS.findIndex((m) => m.id === p.extra2Essence!.modId) : -1
  );

  // Track raw explicit-mod blocking index for Desecration unveils (any non-desecrated target whose group is overlapped).
  const compileExpJams = (list: readonly ResolvedMod[]): Int8Array => {
    const arr = new Int8Array(list.length).fill(-1);
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      arr[i] = ctx.targets.findIndex((t) => !t.pool && !t.isDesecrated && m.groups.some((g) => t.blockedGroups.has(g)));
    }
    return arr;
  };
  const expJamsP = compileExpJams(ctx.pool.prefixes);
  const expJamsS = compileExpJams(ctx.pool.suffixes);

  const usePools = ctx.pools.length > 0;
  const multiBlkCount = ctx.targets.filter((t) => !t.pool && t.blockedGroups.size > 1).length;
  const offeredS = ctx.targets.reduce((sum, t) => sum + (t.side === 'S' ? (t.pool ? t.pool.count : 1) : 0), 0);
  const offeredP = ctx.targets.filter((t) => t.side === 'P').length;
  const requiredP = ctx.goal.need ? Math.min(ctx.goal.need.P, offeredP) : offeredP;
  const requiredS = ctx.goal.need ? Math.min(ctx.goal.need.S, offeredS) : offeredS;
  const hasSpare = requiredP < offeredP || requiredS < offeredS;
  const useBig = usePools || multiBlkCount > 1 || hasSpare || ctx.targets.length > 7;
  /** Targets the item can still be finished without, once junk in their group is locked on. */
  const canSpare = ctx.targets.map((t) => {
    const [offered, required] = t.side === 'P' ? [offeredP, requiredP] : [offeredS, requiredS];
    const roomLeft = ctx.blockerSide[t.idx] === 'P' ? maxP - 1 >= requiredP : maxS - 1 >= requiredS;
    return !t.pool && roomLeft && offered - 1 >= required;
  });
  const poolDeadArr = ctx.pools.map((p) =>
    isFracDeadPoolBlocker(
      maxS,
      requiredS,
      offeredS - p.count,
      p.symMembers.length + (p.extraMember ? 1 : 0) + (p.extra2Member ? 1 : 0),
      p.count
    )
  );

  const encFrac = useBig ? encodeFracBig : encodeFrac;
  const encCrafted = (c: number) => encodeCrafted(c, useBig);
  /**
   * Items whose locked junk leaves no way to finish share one graph state per kind of lock and rarity.
   * By encoded lock: 0 when the item can go on, otherwise that kind. By kind * 3 + rarity: the state, or -1.
   */
  const deadKindOf = new Uint8Array(64);
  [[FRAC_DEAD], requiredP >= maxP ? [FRAC_HIGH_P, FRAC_LOW_P] : [], requiredS >= maxS ? [FRAC_HIGH_S, FRAC_LOW_S] : []].forEach((codes, i) => {
    for (const f of codes) deadKindOf[encFrac(f)] = i + 1;
  });
  const deadState = new Int32Array(12).fill(-1);

  const slotOf = new Map<number, number>();
  const slotOfBig = new Map<bigint, number>();
  const actCode = new Int8Array(graph.numStates);
  const actArg = new Int8Array(graph.numStates);
  const actExtra = new Uint8Array(graph.numStates);
  const actMinLvl = new Int8Array(graph.numStates);
  const actForgemarkRareOnly = new Uint8Array(graph.numStates);
  for (let s = 0; s < graph.numStates; s++) {
    const st = graph.states[s];
    const deadKind = deadKindOf[encFrac(st.fracId)];
    if (deadKind > 0) deadState[deadKind * 3 + st.rarity] = s;
    else if (useBig) {
      const idx =
        st.rarity === 0
          ? 0n
          : packCBig(
              st.rarity,
              st.mask,
              st.lowP,
              st.highP,
              st.lowS,
              st.highS,
              encFrac(st.fracId),
              st.desSlot,
              st.blk,
              st.blk2 ?? 0,
              encCrafted(st.craftedId),
              st.known ?? 0,
              st.known ? st.kfrac ?? 0 : 0,
              st.poolBits ?? 0
            );
      slotOfBig.set(idx, s);
    } else {
      const idx =
        st.rarity === 0
          ? 0
          : packC(
              st.rarity,
              st.mask,
              st.lowP,
              st.highP,
              st.lowS,
              st.highS,
              encodeFrac(st.fracId),
              st.desSlot,
              st.blk,
              (st.blk2 ?? 0) ? 1 : 0,
              encCrafted(st.craftedId),
              st.known ?? 0,
              st.known ? st.kfrac ?? 0 : 0
            );
      slotOf.set(idx, s);
    }
    const enc = encodeActionCode(policyNames[s]);
    actCode[s] = enc.code;
    actArg[s] = enc.arg;
    actExtra[s] = enc.extra;
    actMinLvl[s] = enc.minLvl;
    const parsedAct = parseAction(policyNames[s]);
    actForgemarkRareOnly[s] = parsedAct.family === 'forgemark' && ctx.profile.forgemark[parsedAct.tier]?.rareOnly ? 1 : 0;
  }

  const groupCnt = new Int32Array(groupToId.size);
  const maxMods = maxP + maxS;
  const slotPool = new Int16Array(maxMods);
  const slotSide = new Int8Array(maxMods);
  /** The pool `slotPool` indexes into. */
  const slotSrc: CompiledPoolSide[] = new Array(maxMods);
  const slotIsDes = new Uint8Array(maxMods);
  const slotReq = new Int16Array(maxMods);
  const slotTIdx = new Int8Array(maxMods);
  const slotIsLow = new Uint8Array(maxMods);
  const slotBlocks = new Int8Array(maxMods);
  /** Index + 1 in `ctx.known`, 0 for anything else. */
  const slotKnown = new Int8Array(maxMods);
  const slotPoolIdx = new Int8Array(maxMods);
  const slotPoolRole = new Uint8Array(maxMods);
  const candBuf = new Int8Array(maxMods);
  const lowPicked = new Int16Array(maxMods);
  const desAvail = new Int16Array(64);
  const expAvail = new Int16Array(128);
  const tempGroups = new Int32Array(32);

  const stepsArr = new Float64Array(trials);
  let sumSteps = 0;
  let sumSq = 0;
  let sumRestarts = 0;
  let missingPolicyHits = 0;
  let timeoutCount = 0;

  let len = 0;
  let rarity = 0;
  let pCnt = 0;
  let sCnt = 0;
  let fracSlot = -1;
  let desSlotIdx = -1;
  let craftedSlot = -1;
  let mask = 0;
  let blk = 0;
  let blk2 = 0;
  let lowP = 0;
  let highP = 0;
  let lowS = 0;
  let highS = 0;
  let fracCode = 0;
  let desSlot = 0;
  let craftedCode = 0;
  let known = 0;
  let poolBits = 0;

  /** Only modifiers that roll naturally count as blockers in `blk`. */
  const isNatural = (pool: CompiledPoolSide) => pool === P || pool === S;

  const clearItem = () => {
    for (let i = 0; i < len; i++) {
      const gs = slotSrc[i].groupIds[slotPool[i]];
      for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]--;
    }
    len = 0;
    rarity = 0;
    pCnt = 0;
    sCnt = 0;
    fracSlot = -1;
    desSlotIdx = -1;
    craftedSlot = -1;
    mask = 0;
    blk = 0;
    blk2 = 0;
    lowP = 0;
    highP = 0;
    lowS = 0;
    highS = 0;
    fracCode = 0;
    desSlot = 0;
    craftedCode = 0;
    known = 0;
    poolBits = 0;
  };

  const knownFrac = () => (known && fracSlot >= 0 ? slotKnown[fracSlot] : 0);
  /** Graph state of the current item, or -1. */
  const stateNow = (): number => {
    if (deadKindOf[fracCode] > 0) return deadState[deadKindOf[fracCode] * 3 + rarity];
    if (useBig) {
      return (
        slotOfBig.get(
          rarity === 0
            ? 0n
            : packCBig(rarity, mask, lowP, highP, lowS, highS, fracCode, desSlot, blk, blk2, craftedCode, known, knownFrac(), poolBits)
        ) ?? -1
      );
    }
    return (
      slotOf.get(
        rarity === 0
          ? 0
          : packC(rarity, mask, lowP, highP, lowS, highS, fracCode, desSlot, blk, blk2 ? 1 : 0, craftedCode, known, knownFrac())
      ) ?? -1
    );
  };
  const bumpPoolBits = (pIdx: number, role: number, delta: 1 | -1) => {
    if (pIdx < 0 || role === 0) return;
    const pc = getPoolCounts(poolBits, pIdx);
    poolBits = setPoolCounts(poolBits, pIdx, {
      symHave: pc.symHave + (role === 1 ? delta : 0),
      symBlk: pc.symBlk + (role === 2 ? delta : 0),
      extraHave: pc.extraHave + (role === 3 ? delta : 0),
      extraBlk: pc.extraBlk + (role === 4 ? delta : 0),
      extra2Have: pc.extra2Have + (role === 5 ? delta : 0),
      extra2Blk: pc.extra2Blk + (role === 6 ? delta : 0),
    });
  };
  const poolsSatisfied = (): boolean => {
    for (let i = 0; i < ctx.pools.length; i++) {
      const p = ctx.pools[i];
      const pc = getPoolCounts(poolBits, p.poolIdx);
      if (pc.symHave + pc.extraHave + pc.extra2Have < p.count) return false;
    }
    return true;
  };
  const addMod = (
    pool: CompiledPoolSide,
    modIdx: number,
    isDesFlag: number,
    miss?: { readonly jams: number; readonly poolJam: number; readonly isLow: number }
  ) => {
    const pos = len++;
    const side = pool.sideNum;
    const ti = miss ? -1 : pool.targetIdx[modIdx];
    const pIdx = miss ? -1 : pool.poolIdx[modIdx];
    const pRole = miss ? 0 : pool.poolRole[modIdx];
    const lo = miss ? miss.isLow : pool.isLow[modIdx];
    slotPool[pos] = modIdx;
    slotSide[pos] = side;
    slotSrc[pos] = pool;
    slotIsDes[pos] = isDesFlag;
    slotReq[pos] = pool.reqs[modIdx];
    slotTIdx[pos] = ti;
    slotIsLow[pos] = lo;
    slotBlocks[pos] = miss ? miss.jams : pool.blocks[modIdx];
    slotKnown[pos] = 0;
    slotPoolIdx[pos] = pIdx;
    slotPoolRole[pos] = pRole;
    if (!isDesFlag && isNatural(pool) && slotBlocks[pos] >= 0) {
      const bit = 1 << slotBlocks[pos];
      if (blk & bit) blk2 |= bit;
      else blk |= bit;
    }

    const gs = pool.groupIds[modIdx];
    for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]++;
    if (side === 0) pCnt++;
    else sCnt++;

    if (ti >= 0) {
      mask |= 1 << ti;
      if (isDesFlag) {
        desSlotIdx = pos;
        desSlot = isNatural(pool) ? DES_PLAIN_TARGET : side === 0 ? 1 : 2;
      }
    } else if (pRole === 1 || pRole === 3 || pRole === 5) {
      bumpPoolBits(pIdx, pRole, 1);
      if (isDesFlag) {
        desSlotIdx = pos;
        desSlot = desPoolHitCode(pIdx, pRole === 5 ? 2 : pRole === 3 ? 1 : 0);
      }
    } else {
      if (pRole === 2 || pRole === 4 || pRole === 6) bumpPoolBits(pIdx, pRole, 1);
      if (side === 0) {
        if (lo) lowP++;
        else highP++;
      } else {
        if (lo) lowS++;
        else highS++;
      }
      if (isDesFlag) {
        desSlotIdx = pos;
        if (miss && miss.jams < 0 && miss.poolJam >= 0) {
          const pjIdx = Math.floor(miss.poolJam / 5);
          const pjKind = DES_POOL_KINDS[miss.poolJam % 5];
          desSlot = desPoolJunkCode(pjIdx, pjKind, lo === 1);
        } else {
          desSlot = desJunkCode(side === 0 ? 'P' : 'S', slotBlocks[pos], lo === 1);
        }
      }
    }
  };

  const seedMagicItem = () => {
    rarity = 1;
    for (const sm of startMods) addMod(sm.pool, sm.idx, 0);
  };

  const seedRareItem = () => {
    rarity = 2;
    for (const s of rareSlots) {
      const isTarget = s.pool.targetIdx[s.idx] >= 0;
      const isPoolHit = s.pool.poolRole[s.idx] === 1 || s.pool.poolRole[s.idx] === 3 || s.pool.poolRole[s.idx] === 5;
      const fixedJams = ctx.desJams(s.mod);
      const pj = s.pool.desPoolJam[s.idx];
      // A desecrated modifier counts as abyss junk even when it could also have rolled.
      const abyssJunk = s.isDes && !isTarget && !isPoolHit
        ? { jams: fixedJams, poolJam: fixedJams < 0 ? pj : -1, isLow: ctx.trackLow && s.mod.requiredLevel < ctx.whittleRefReq ? 1 : 0 }
        : undefined;
      addMod(s.pool, s.idx, s.isDes ? 1 : 0, abyssJunk);
      const pos = len - 1;
      if (s.known > 0) {
        slotKnown[pos] = s.known;
        known |= 1 << (s.known - 1);
      }
      if (s.isLocked) {
        lockSlot(pos);
        if (!isTarget && !isNatural(s.pool) && ctx.targets.some((t) => !t.pool && s.mod.groups.some((g) => t.blockedGroups.has(g)))) {
          lockVialMiss(pos, s.mod);
        }
      }
      if (s.isCrafted && ctx.trackCrafted) {
        craftedSlot = pos;
        const pRole = slotPoolRole[pos];
        craftedCode = isTarget
          ? slotTIdx[pos] + 1
          : pRole === 1
          ? craftedPoolCode(slotPoolIdx[pos], 0) + 1
          : pRole === 3
          ? craftedPoolCode(slotPoolIdx[pos], 1) + 1
          : pRole === 5
          ? craftedPoolCode(slotPoolIdx[pos], 2) + 1
          : slotBlocks[pos] >= 0 || pRole === 2 || pRole === 4 || pRole === 6 || s.known > 0
          ? encCrafted(CRAFTED_JUNK)
          : 0;
      }
    }
    known = rememberKnown(known, knownFrac(), ctx.known, ctx.forgetAfter);
  };

  /** What every attempt starts from: the player's own item, or a fresh base. */
  const seedItem = () => {
    clearItem();
    if (rareSpec) seedRareItem();
    else if (magicSpec) seedMagicItem();
  };

  const removeSlot = (pos: number) => {
    const side = slotSide[pos];
    const isDesFlag = slotIsDes[pos];
    const pool = slotSrc[pos];
    const gs = pool.groupIds[slotPool[pos]];
    for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]--;
    if (side === 0) pCnt--;
    else sCnt--;

    const ti = slotTIdx[pos];
    const pIdx = slotPoolIdx[pos];
    const pRole = slotPoolRole[pos];
    const lo = slotIsLow[pos];
    if (!isDesFlag && isNatural(pool) && slotBlocks[pos] >= 0) {
      const bit = 1 << slotBlocks[pos];
      if (blk2 & bit) blk2 &= ~bit;
      else blk &= ~bit;
    }
    if (ti >= 0) mask &= ~(1 << ti);
    else if (pRole === 1 || pRole === 3 || pRole === 5) bumpPoolBits(pIdx, pRole, -1);
    else {
      if (pRole === 2 || pRole === 4 || pRole === 6) bumpPoolBits(pIdx, pRole, -1);
      if (side === 0) {
        if (lo) lowP--;
        else highP--;
      } else {
        if (lo) lowS--;
        else highS--;
      }
    }
    if (isDesFlag) {
      desSlotIdx = -1;
      desSlot = 0;
    }
    if (pos === craftedSlot) {
      craftedSlot = -1;
      craftedCode = 0;
    }

    if (slotKnown[pos]) known = rememberKnown(known & ~(1 << (slotKnown[pos] - 1)), knownFrac(), ctx.known, ctx.forgetAfter);

    const last = --len;
    if (pos !== last) {
      slotPool[pos] = slotPool[last];
      slotSide[pos] = slotSide[last];
      slotSrc[pos] = slotSrc[last];
      slotIsDes[pos] = slotIsDes[last];
      slotReq[pos] = slotReq[last];
      slotTIdx[pos] = slotTIdx[last];
      slotIsLow[pos] = slotIsLow[last];
      slotBlocks[pos] = slotBlocks[last];
      slotKnown[pos] = slotKnown[last];
      slotPoolIdx[pos] = slotPoolIdx[last];
      slotPoolRole[pos] = slotPoolRole[last];
      if (fracSlot === last) fracSlot = pos;
      if (desSlotIdx === last) desSlotIdx = pos;
      if (craftedSlot === last) craftedSlot = pos;
    }
  };

  /** Whether the item already has a modifier from one of this modifier's groups. */
  const groupTaken = (pool: CompiledPoolSide, modIdx: number): boolean => {
    const gs = pool.groupIds[modIdx];
    for (let k = 0; k < gs.length; k++) if (groupCnt[gs[k]] > 0) return true;
    return false;
  };

  const unblockedWeight = (pool: CompiledPoolSide, sub: TierSubPool): number => {
    if (sub.n === 0 || sub.total <= 0) return 0;
    if (len === 0) return sub.total;
    let tot = 0;
    for (let i = 0; i < sub.n; i++) {
      const idx = sub.masterIdx[i];
      if (!groupTaken(pool, idx)) tot += sub.weights[i];
    }
    return tot;
  };

  const rollUnblockedSub = (pool: CompiledPoolSide, sub: TierSubPool): number => {
    if (sub.n === 0 || sub.total <= 0) return -1;
    for (let tries = 0; tries < 24; tries++) {
      const sIdx = cdfPick(sub.cdf, sub.total, sub.n, rng);
      const idx = sub.masterIdx[sIdx];
      if (!groupTaken(pool, idx)) return idx;
    }
    const tot = unblockedWeight(pool, sub);
    if (tot <= 0) return -1;
    let r = rng() * tot;
    for (let i = 0; i < sub.n; i++) {
      const idx = sub.masterIdx[i];
      if (groupTaken(pool, idx)) continue;
      r -= sub.weights[i];
      if (r <= 0) return idx;
    }
    return -1;
  };

  const addRandom = (forceSide: -1 | 0 | 1, minLvl = 1) => {
    const spP = subPoolP[minLvl];
    const spS = subPoolS[minLvl];
    let side = forceSide;
    if (side === -1) {
      const canP = pCnt < (rarity === 1 ? magicMaxP : maxP) && spP.n > 0;
      const canS = sCnt < (rarity === 1 ? magicMaxS : maxS) && spS.n > 0;
      if (canP && canS) {
        const wP = unblockedWeight(P, spP);
        const wS = unblockedWeight(S, spS);
        if (wP + wS <= 0) return;
        if (wP <= 0) side = 1;
        else if (wS <= 0) side = 0;
        else side = rng() * (wP + wS) < wP ? 0 : 1;
      } else if (canP) side = 0;
      else if (canS) side = 1;
      else return;
    }
    const pool = side === 0 ? P : S;
    const sub = side === 0 ? spP : spS;
    const idx = rollUnblockedSub(pool, sub);
    if (idx >= 0) addMod(pool, idx, 0);
  };

  const collectRemovable = (sideFilter: -1 | 0 | 1) => {
    let c = 0;
    for (let i = 0; i < len; i++) {
      if (i === fracSlot) continue;
      if (sideFilter === 0 && slotSide[i] !== 0) continue;
      if (sideFilter === 1 && slotSide[i] !== 1) continue;
      candBuf[c++] = i;
    }
    return c;
  };

  const removeRandom = (sideFilter: -1 | 0 | 1) => {
    const c = collectRemovable(sideFilter);
    if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
  };

  /** Which junk a mark replaces first: smallest blocker, pool blocker, abyss junk, high junk, low junk. */
  const sacrificeRank = (i: number) =>
    slotIsDes[i]
      ? 100
      : slotBlocks[i] >= 0
      ? slotBlocks[i]
      : slotPoolRole[i] === 2 || slotPoolRole[i] === 4 || slotPoolRole[i] === 6
      ? 20 + slotPoolIdx[i] * 3 + (slotPoolRole[i] === 6 ? 2 : slotPoolRole[i] === 4 ? 1 : 0)
      : slotIsLow[i]
      ? 102
      : 101;

  /**
   * Slots a mark may replace. The player may pick any junk of the same rank, and the count depends on the pick by a
   * percent or two. By convention it is the first in slot order. The junk the player's Rare item came with has no
   * order of its own, so among that each piece is as likely.
   */
  const sacrifices = (side: 0 | 1): number[] => {
    const junk = slotsWhere((i) => slotSide[i] === side && slotTIdx[i] < 0 && slotPoolRole[i] !== 1 && slotPoolRole[i] !== 3 && slotPoolRole[i] !== 5);
    const least = Math.min(...junk.map(sacrificeRank));
    const equal = junk.filter((i) => sacrificeRank(i) === least);
    if (equal.length > 1 && equal.includes(craftedSlot)) return equal;
    return equal.length > 1 && slotKnown[equal[0]] ? equal.filter((i) => slotKnown[i]) : equal.slice(0, 1);
  };
  /** Slot of the junk a mark replaces, or -1 if there is none. */
  const findSacrifice = (side: 0 | 1): number => {
    const from = sacrifices(side);
    return from.length > 1 ? from[Math.floor(rng() * from.length)] : from.length ? from[0] : -1;
  };

  const lockSlot = (pos: number) => {
    fracSlot = pos;
    const ti = slotTIdx[pos];
    const pRole = slotPoolRole[pos];
    const pIdx = slotPoolIdx[pos];
    let rawFrac: number;
    if (ti >= 0) rawFrac = ti;
    else if (slotBlocks[pos] >= 0) {
      const t = slotBlocks[pos];
      rawFrac = canSpare[t] && !(blk2 & (1 << t)) ? fracBlockCode(t) : FRAC_DEAD;
    }
    else if (pRole === 1) rawFrac = fracPoolCode(pIdx, 0);
    else if (pRole === 2) rawFrac = poolDeadArr[pIdx] ? FRAC_DEAD : fracPoolCode(pIdx, 1);
    else if (pRole === 3) rawFrac = fracPoolCode(pIdx, 2);
    else if (pRole === 4) rawFrac = poolDeadArr[pIdx] ? FRAC_DEAD : fracPoolCode(pIdx, 3);
    else if (pRole === 5) rawFrac = fracPoolCode(pIdx, 4);
    else if (pRole === 6) rawFrac = poolDeadArr[pIdx] ? FRAC_DEAD : fracPoolCode(pIdx, 5);
    else rawFrac = fracJunkCode(slotSide[pos] === 0 ? 'P' : 'S', slotIsLow[pos] === 1);
    fracCode = encFrac(rawFrac);
  };

  /** A Bloodvial left something other than its target in `pos`, and locked it. */
  const lockVialMiss = (pos: number, mod: ResolvedMod) => {
    fracSlot = pos;
    const jammed = ctx.targets.findIndex(
      (u) => !u.pool && !u.matchingIds.has(mod.id) && !(mask & (1 << u.idx)) && mod.groups.some((g) => u.blockedGroups.has(g))
    );
    if (jammed < 0) {
      fracCode = encFrac(fracJunkCode('S', slotIsLow[pos] === 1));
    } else if (!canSpare[jammed] || ctx.blockerSide[jammed] !== 'S') {
      fracCode = encFrac(FRAC_DEAD);
    } else {
      // From now on it counts like any other junk that holds the target's group.
      blk |= 1 << jammed;
      const low = ctx.blockerIsLow[jammed] ? 1 : 0;
      lowS += low - slotIsLow[pos];
      highS -= low - slotIsLow[pos];
      slotIsLow[pos] = low;
      slotBlocks[pos] = jammed;
      fracCode = encFrac(fracBlockCode(jammed));
    }
  };

  const poolSymEssPrices = ctx.pools.map((p) =>
    p.symEssences.map((e) => (opts.costModel?.mode === 'cost' ? opts.costModel.prices[e.name] ?? Infinity : 1))
  );
  const costPrices = opts.costModel?.mode === 'cost' ? opts.costModel.prices : null;
  const priceOf = (name: string): number => {
    if (!costPrices) return 0;
    const v = costPrices[name];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`Missing MC price for ${name}`);
    return v;
  };
  const freshCost = costPrices ? ctx.pool.runes.reduce((sum, r) => sum + priceOf(r.name), opts.costModel!.basePrice ?? 0) : 0;
  const OMEN_COST_BY_CODE: Readonly<Partial<Record<number, readonly string[]>>> = costPrices
    ? {
        6: ['Omen of Sinistral Exaltation'],
        7: ['Omen of Dextral Exaltation'],
        33: ['Omen of Greater Exaltation'],
        34: ['Omen of Sinistral Exaltation', 'Omen of Greater Exaltation'],
        35: ['Omen of Dextral Exaltation', 'Omen of Greater Exaltation'],
        9: ['Omen of Sinistral Erasure'],
        10: ['Omen of Dextral Erasure'],
        11: ['Omen of Whittling'],
        13: ['Omen of Sinistral Annulment'],
        14: ['Omen of Dextral Annulment'],
        15: ['Omen of Light'],
        16: ['Omen of Sinistral Crystallisation'],
        17: ['Omen of Dextral Crystallisation'],
      }
    : {};
  const concreteActionCost = (name: string, code: number, arg: number, extra: number): number => {
    // The player has the first of their own item, and pays for each one after that.
    if (code === 0) return rareSpec || magicSpec ? freshCost : 0;
    if (!costPrices) return 1;
    if (code === 36) return rarity === 0 ? freshCost : 0;
    const parsed = parseAction(name);
    let total = 0;
    for (const omenName of OMEN_COST_BY_CODE[code] ?? []) total += priceOf(omenName);
    if (parsed.family === 'forgemark') {
      const spec = ctx.profile.forgemark[parsed.tier];
      return total + (spec ? priceOf(spec.name) : 0);
    }
    if (parsed.family) {
      total += priceOf(TIER_PREFIX_EN[parsed.tier] + ORB_BASE_EN[parsed.family]);
      if (code === 1 && rarity === 0) total += freshCost;
      return total;
    }
    if (code === 32) {
      const vial = ctx.targets[arg].bloodvial;
      return total + (vial ? priceOf(vial.name) : 0);
    }
    if (code === 18) return total + priceOf('Fracturing Orb');
    if (code === 12 || code === 13 || code === 14 || code === 15) return total + priceOf('Orb of Annulment');
    if (code === 4 || code === 16 || code === 17 || code === 23) {
      const pool = ctx.targets[arg].pool;
      if (pool) {
        if (extra === 2 && pool.extra2Essence) return total + priceOf(pool.extra2Essence.name);
        if (extra === 1 && pool.extraEssence) return total + priceOf(pool.extraEssence.name);
        const idxs = poolSymEssIdx[pool.poolIdx];
        const prs = poolSymEssPrices[pool.poolIdx];
        let best = Infinity;
        for (let i = 0; i < idxs.length; i++) {
          if (!groupTaken(S, idxs[i]) && prs[i] < best) best = prs[i];
        }
        return total + best;
      }
      const ess = ctx.targets[arg].essence;
      return total + (ess ? priceOf(ess.name) : 0);
    }
    if (code >= 19 && code <= 29) {
      const side = ctx.targets[arg].side;
      const sideFull = side === 'P' ? pCnt >= maxP : sCnt >= maxS;
      const otherFull = side === 'P' ? sCnt >= maxS : pCnt >= maxP;
      if (!otherFull || sideFull) {
        total += priceOf(side === 'P' ? 'Omen of Sinistral Necromancy' : 'Omen of Dextral Necromancy');
      }
      if (code >= 26 && code <= 29) {
        const lich = ctx.targets[arg].lich;
        if (lich === 'ulaman') total += priceOf('Omen of the Sovereign');
        else if (lich === 'amanamu') total += priceOf('Omen of the Liege');
        else if (lich === 'kurgal') total += priceOf('Omen of the Blackblooded');
      }
      if (code === 20 || code === 22 || code === 28 || code === 29) {
        total += priceOf('Omen of Abyssal Echoes');
      }
      return total + priceOf(ctx.profile.abyssBone.name);
    }
    return total;
  };

  const addEssence = (targetIdx: number, extra = 0) => {
    const t = ctx.targets[targetIdx];
    if (t.pool) {
      const pIdx = t.pool.poolIdx;
      if (extra === 2) {
        const modIdx = poolExtra2EssIdx[pIdx];
        if (modIdx < 0) return;
        addMod(S, modIdx, 0);
        if (ctx.trackCrafted) {
          craftedSlot = len - 1;
          craftedCode = craftedPoolCode(pIdx, 2) + 1;
        }
        return;
      }
      if (extra === 1) {
        const modIdx = poolExtraEssIdx[pIdx];
        if (modIdx < 0) return;
        addMod(S, modIdx, 0);
        if (ctx.trackCrafted) {
          craftedSlot = len - 1;
          craftedCode = craftedPoolCode(pIdx, 1) + 1;
        }
        return;
      }
      const candidates = poolSymEssIdx[pIdx];
      let picked = -1;
      if (costPrices) {
        let bestPrice = Infinity;
        for (let i = 0; i < candidates.length; i++) {
          if (!groupTaken(S, candidates[i]) && poolSymEssPrices[pIdx][i] < bestPrice) {
            bestPrice = poolSymEssPrices[pIdx][i];
            picked = candidates[i];
          }
        }
      } else {
        const open = candidates.filter((idx) => !groupTaken(S, idx));
        if (open.length > 0) picked = open[Math.floor(rng() * open.length)];
      }
      if (picked < 0) return;
      addMod(S, picked, 0);
      if (ctx.trackCrafted) {
        craftedSlot = len - 1;
        craftedCode = craftedPoolCode(pIdx, 0) + 1;
      }
      return;
    }
    const ep = essPools[targetIdx];
    if (!ep) return;
    addMod(ep.pool, ep.modIdx, 0);
    if (ctx.trackCrafted) {
      craftedSlot = len - 1;
      craftedCode = targetIdx + 1;
    }
  };

  const runDesecrate = (side: 0 | 1, rerolls: number, tIdx: number, useLich = false) => {
    if ((side === 0 ? pCnt : sCnt) >= (side === 0 ? maxP : maxS)) {
      removeRandom(side);
    }
    const dPool = side === 0 ? desP : desS;
    const ePool = side === 0 ? P : S;
    const eSub = side === 0 ? subPoolP[boneMinLvl] : subPoolS[boneMinLvl];
    const eJamsArr = side === 0 ? expJamsP : expJamsS;
    const targetLich = useLich && ctx.targets[tIdx].lich ? LICH_CODE[ctx.targets[tIdx].lich!] : 0;

    let hitMod = -1;
    let firstPool: CompiledPoolSide | null = null;
    let firstMod = -1;
    let firstJams = -1;
    let firstPoolJam = -1;
    let firstIsLow = 0;

    for (let attempt = 0; attempt <= rerolls && hitMod === -1; attempt++) {
      let tempLen = 0;
      for (let d = 0; d < 3; d++) {
        let desLen = 0;
        let desW = 0;
        let lichLen = 0;
        let lichW = 0;
        for (let i = 0; i < dPool.n; i++) {
          if (!groupTaken(dPool, i) && dPool.weights[i] > 0) {
            desAvail[desLen++] = i;
            desW += dPool.weights[i];
            if (d === 0 && targetLich > 0 && dPool.lichCode[i] === targetLich) {
              lichLen++;
              lichW += dPool.weights[i];
            }
          }
        }
        const forceLich = d === 0 && lichLen > 0 && lichW > 0;
        let expLen = 0;
        let expW = 0;
        if (!forceLich) {
          for (let i = 0; i < eSub.n; i++) {
            const idx = eSub.masterIdx[i];
            if (!groupTaken(ePool, idx)) {
              expAvail[expLen++] = idx;
              expW += ePool.weights[idx];
            }
          }
        }
        if (desW <= 0 && expW <= 0) break;

        let pickDes: boolean;
        if (forceLich) pickDes = true;
        else if (desW > 0 && expW > 0) pickDes = rng() < DESECRATED_SLOT_SHARE;
        else pickDes = desW > 0;

        let pickedPool: CompiledPoolSide;
        let modIdx: number;
        if (forceLich) {
          pickedPool = dPool;
          let r = rng() * lichW;
          modIdx = -1;
          for (let i = 0; i < desLen; i++) {
            const cand = desAvail[i];
            if (dPool.lichCode[cand] !== targetLich) continue;
            modIdx = cand;
            r -= dPool.weights[cand];
            if (r <= 0) break;
          }
        } else if (pickDes) {
          pickedPool = dPool;
          let r = rng() * desW;
          modIdx = desAvail[desLen - 1];
          for (let i = 0; i < desLen; i++) {
            r -= dPool.weights[desAvail[i]];
            if (r <= 0) { modIdx = desAvail[i]; break; }
          }
        } else {
          pickedPool = ePool;
          let r = rng() * expW;
          modIdx = expAvail[expLen - 1];
          for (let i = 0; i < expLen; i++) {
            r -= ePool.weights[expAvail[i]];
            if (r <= 0) { modIdx = expAvail[i]; break; }
          }
        }

        if (pickDes && pickedPool.targetIdx[modIdx] === tIdx) {
          hitMod = modIdx;
          break;
        }
        if (d === 0) {
          firstPool = pickedPool;
          firstMod = modIdx;
          firstJams = pickDes ? dPool.blocks[modIdx] : eJamsArr[modIdx];
          firstPoolJam = firstJams < 0 ? pickedPool.desPoolJam[modIdx] : -1;
          firstIsLow = ctx.trackLow && pickedPool.reqs[modIdx] < ctx.whittleRefReq ? 1 : 0;
        }
        const gs = pickedPool.groupIds[modIdx];
        for (let k = 0; k < gs.length; k++) {
          groupCnt[gs[k]]++;
          tempGroups[tempLen++] = gs[k];
        }
      }
      for (let k = 0; k < tempLen; k++) groupCnt[tempGroups[k]]--;
    }

    if (hitMod >= 0) {
      addMod(dPool, hitMod, 1);
    } else if (firstPool && firstMod >= 0) {
      addMod(firstPool, firstMod, 1, { jams: firstJams, poolJam: firstPoolJam, isLow: firstIsLow });
    }
  };

  const bitsOf = (side: 'P' | 'S') => ctx.targets.reduce((bits, t) => bits | (!t.pool && t.side === side ? 1 << t.idx : 0), 0);
  const [bitsP, bitsS] = [bitsOf('P'), bitsOf('S')];
  const fullMask = bitsP | bitsS;
  const ones = (bits: number) => {
    let n = 0;
    for (let b = bits; b; b &= b - 1) n++;
    return n;
  };
  const enoughHeld = (): boolean => {
    if (ones(mask & bitsP) < requiredP) return false;
    let suffixes = ones(mask & bitsS);
    for (const p of ctx.pools) {
      const pc = getPoolCounts(poolBits, p.poolIdx);
      suffixes += Math.min(p.count, pc.symHave + pc.extraHave + pc.extra2Have);
    }
    return suffixes >= requiredS;
  };
  const V = opts.values;
  const isGoalNow = () => rarity === 2 && (hasSpare ? enoughHeld() : mask === fullMask && (!usePools || poolsSatisfied()));

  /* Exact mean value after a step, for `opts.values`. Desecration and Bloodvials are sampled instead. */

  const valueNow = (): number => {
    if (isGoalNow()) return 0;
    const id = stateNow();
    if (id < 0) throw new Error('Simulated item is not in the graph');
    return V![id];
  };

  /** Run `body` on the item, then put the item back exactly as it was. */
  const undoable = (body: () => number): number => {
    const n = len;
    const slots = Array.from({ length: n }, (_, i) =>
      [slotPool[i], slotKnown[i], slotSide[i], slotSrc[i], slotIsDes[i], slotReq[i], slotTIdx[i], slotIsLow[i], slotBlocks[i], slotPoolIdx[i], slotPoolRole[i]] as const
    );
    const old = [known, rarity, fracSlot, desSlotIdx, craftedSlot, mask, blk, blk2, lowP, highP, lowS, highS, fracCode, desSlot, craftedCode, pCnt, sCnt, poolBits];
    const out = body();
    for (let i = 0; i < len; i++) for (const g of slotSrc[i].groupIds[slotPool[i]]) groupCnt[g]--;
    len = n;
    slots.forEach((slot, i) => {
      [slotPool[i], slotKnown[i], slotSide[i], slotSrc[i], slotIsDes[i], slotReq[i], slotTIdx[i], slotIsLow[i], slotBlocks[i], slotPoolIdx[i], slotPoolRole[i]] = slot;
      for (const g of slotSrc[i].groupIds[slotPool[i]]) groupCnt[g]++;
    });
    [known, rarity, fracSlot, desSlotIdx, craftedSlot, mask, blk, blk2, lowP, highP, lowS, highS, fracCode, desSlot, craftedCode, pCnt, sCnt, poolBits] = old;
    return out;
  };

  /** `undoable` for a body that only adds modifiers, so those already there need no copy. */
  const undoAdded = (body: () => number): number => {
    const n = len;
    const k = known, r = rarity, f = fracSlot, d = desSlotIdx, c = craftedSlot, m = mask, b = blk, b2 = blk2, lp = lowP, hp = highP,
      ls = lowS, hs = highS, fc = fracCode, ds = desSlot, cc = craftedCode, p = pCnt, q = sCnt, pb = poolBits;
    const out = body();
    while (len > n) {
      len--;
      for (const g of slotSrc[len].groupIds[slotPool[len]]) groupCnt[g]--;
    }
    known = k; rarity = r; fracSlot = f; desSlotIdx = d; craftedSlot = c; mask = m; blk = b; blk2 = b2; lowP = lp; highP = hp;
    lowS = ls; highS = hs; fracCode = fc; desSlot = ds; craftedCode = cc; pCnt = p; sCnt = q; poolBits = pb;
    return out;
  };

  /** Numbers for the modifiers of both sides, the same for those that `keyOf` cannot tell apart. */
  const kindIds = (keyOf: (pool: CompiledPoolSide, idx: number) => string | number) => {
    const ids = new Map<string | number, number>();
    const numbered = (pool: CompiledPoolSide) => Int16Array.from({ length: pool.n }, (_, idx) => {
      const key = keyOf(pool, idx);
      if (!ids.has(key)) ids.set(key, ids.size);
      return ids.get(key)!;
    });
    return { p: numbered(P), s: numbered(S), count: ids.size };
  };
  const stateKind = (pool: CompiledPoolSide, idx: number) =>
    ((((pool.targetIdx[idx] + 1) * 16 + pool.blocks[idx] + 1) * 32 + (pool.poolIdx[idx] + 1) * 7 + pool.poolRole[idx]) * 4) +
    pool.isLow[idx] * 2 +
    pool.sideNum;
  const byState = kindIds(stateKind);
  const byStateAndGroups = kindIds((pool, idx) => `${stateKind(pool, idx)}|${pool.groupIds[idx].join()}`);

  /** Everything one random modifier can be, with those of the same kind added up. */
  const rollKinds = (forceSide: -1 | 0 | 1, minLvl: number, ids: typeof byState) => {
    const canP = forceSide !== 1 && (forceSide === 0 || pCnt < (rarity === 1 ? magicMaxP : maxP));
    const canS = forceSide !== 0 && (forceSide === 1 || sCnt < (rarity === 1 ? magicMaxS : maxS));
    const kinds: { pool: CompiledPoolSide; idx: number; weight: number }[] = [];
    /** Where each kind is in `kinds`, plus 1. */
    const placeOf = new Int16Array(ids.count);
    let total = 0;
    for (const [ok, pool, sub, kindOf] of [[canP, P, subPoolP[minLvl], ids.p], [canS, S, subPoolS[minLvl], ids.s]] as const) {
      if (!ok) continue;
      for (let i = 0; i < sub.n; i++) {
        const idx = sub.masterIdx[i];
        if (groupTaken(pool, idx)) continue;
        const weight = sub.weights[i];
        total += weight;
        const place = placeOf[kindOf[idx]];
        if (place) kinds[place - 1].weight += weight;
        else placeOf[kindOf[idx]] = kinds.push({ pool, idx, weight });
      }
    }
    return { kinds, total };
  };

  const meanAfterAdd = (forceSide: -1 | 0 | 1, minLvl: number, lock = false): number => {
    const { kinds, total } = rollKinds(forceSide, minLvl, byState);
    if (total <= 0) return valueNow();
    return kinds.reduce((sum, { pool, idx, weight }) => sum + weight * undoAdded(() => {
      addMod(pool, idx, 0);
      if (lock) lockSlot(len - 1);
      return valueNow();
    }), 0) / total;
  };
  /** The first modifier is also told apart by its groups, because they are no longer open to the second. */
  const meanAfterTwo = (forceSide: -1 | 0 | 1, minLvl: number): number => {
    const { kinds, total } = rollKinds(forceSide, minLvl, byStateAndGroups);
    if (total <= 0) return valueNow();
    return kinds.reduce((sum, { pool, idx, weight }) => sum + weight * undoAdded(() => {
      addMod(pool, idx, 0);
      return meanAfterAdd(forceSide, minLvl);
    }), 0) / total;
  };
  const meanOver = (slots: readonly number[], next: (pos: number) => number): number =>
    slots.reduce((sum, pos) => sum + undoable(() => next(pos)), 0) / slots.length;
  const meanAfterRemoval = (slots: readonly number[], then: () => number): number =>
    slots.length === 0 ? then() : meanOver(slots, (pos) => { removeSlot(pos); return then(); });
  const removable = (side: -1 | 0 | 1) => Array.from(candBuf.slice(0, collectRemovable(side)));
  const slotsWhere = (test: (i: number) => boolean) => Array.from({ length: len }, (_, i) => i).filter(test);

  const state0TransmuteMean = new Map<number, number>();
  /** Mean value after an action, or null where it has to be sampled. */
  const meanAfter = (code: number, arg: number, extra: number, minLvl: number): number | null => {
    const add = () => meanAfterAdd(-1, minLvl);
    const essence = () => undoAdded(() => { addEssence(arg, extra); return valueNow(); });
    switch (code) {
      case 0: return V![0];
      case 1: {
        const hit = state0TransmuteMean.get(minLvl);
        if (hit !== undefined) return hit;
        const val = undoable(() => { clearItem(); rarity = 1; return add(); });
        state0TransmuteMean.set(minLvl, val);
        return val;
      }
      case 2: case 5: return add();
      case 3: return undoAdded(() => { rarity = 2; return add(); });
      case 4: return ctx.targets[arg]?.pool ? null : undoAdded(() => { rarity = 2; addEssence(arg, extra); return valueNow(); });
      case 6: return meanAfterAdd(0, minLvl);
      case 7: return meanAfterAdd(1, minLvl);
      case 33: return meanAfterTwo(-1, minLvl);
      case 34: return meanAfterTwo(0, minLvl);
      case 35: return meanAfterTwo(1, minLvl);
      case 8: return meanAfterRemoval(removable(-1), add);
      case 9: return meanAfterRemoval(removable(0), add);
      case 10: return meanAfterRemoval(removable(1), add);
      case 11: {
        const all = removable(-1);
        const least = Math.min(...all.map((i) => slotReq[i]));
        return meanAfterRemoval(all.filter((i) => slotReq[i] === least), add);
      }
      case 12: return meanAfterRemoval(removable(-1), valueNow);
      case 13: return meanAfterRemoval(removable(0), valueNow);
      case 14: return meanAfterRemoval(removable(1), valueNow);
      case 16: return meanAfterRemoval(removable(0), essence);
      case 17: return meanAfterRemoval(removable(1), essence);
      case 23: {
        const side = essPools[arg]!.pool.sideNum;
        const full = side === 0 ? pCnt >= maxP : sCnt >= maxS;
        return meanAfterRemoval(removable(full ? side : -1), essence);
      }
      case 18: {
        const open = slotsWhere((i) => !slotIsDes[i]);
        return open.length < 4 ? valueNow() : meanOver(open, (pos) => { lockSlot(pos); return valueNow(); });
      }
      case 30: case 31: {
        const side = code === 30 ? 0 : 1;
        return meanAfterRemoval(sacrifices(side), () => meanAfterAdd(side, minLvl, true));
      }
      default: return null;
    }
  };

  const progressStep = Math.max(1000, Math.floor(trials / 10));

  for (let tr = 0; tr < trials; tr++) {
    seedItem();
    let steps = 0;
    let rawCost = 0;
    let score = V ? valueNow() : 0;
    let restarts = 0;

    while (!isGoalNow()) {
      if (steps >= maxSteps) {
        timeoutCount++;
        break;
      }
      const slot = stateNow();
      let code = slot >= 0 ? actCode[slot] : 0;
      const arg = slot >= 0 ? actArg[slot] : 0;
      const extra = slot >= 0 ? actExtra[slot] : 0;
      const minLvl = slot >= 0 ? actMinLvl[slot] : 1;
      if (slot === -1) {
        missingPolicyHits++;
        code = 0;
      }

      if ((code === 16 || code === 17 || code === 23) && craftedSlot >= 0) {
        throw new Error('Perfect essence on an item that already has a crafted modifier');
      }
      if ((code === 30 || code === 31) && rarity !== 2 && slot >= 0 && actForgemarkRareOnly[slot] === 1) {
        throw new Error('Rare-only Forgemark on a non-Rare item');
      }
      if (V && slot < 0) throw new Error('Simulated item is not in the graph');
      const before = V ? V[slot] : 0;
      const mean = V ? meanAfter(code, arg, extra, minLvl) : null;
      const stepCost = slot >= 0 ? concreteActionCost(policyNames[slot], code, arg, extra) : 0;

      switch (code) {
        case 0:
          seedItem();
          restarts++;
          break;
        case 1:
          clearItem();
          rarity = 1;
          addRandom(-1, minLvl);
          break;
        case 36:
          clearItem();
          rarity = 1;
          for (let i = 0; i < magicMaxP; i++) addRandom(0, 1);
          for (let i = 0; i < magicMaxS; i++) addRandom(1, 1);
          break;
        case 2:
          addRandom(-1, minLvl);
          break;
        case 3:
          rarity = 2;
          addRandom(-1, minLvl);
          break;
        case 4: {
          rarity = 2;
          addEssence(arg, extra);
          break;
        }
        case 5: addRandom(-1, minLvl); break;
        case 6: addRandom(0, minLvl); break;
        case 7: addRandom(1, minLvl); break;
        case 33: addRandom(-1, minLvl); addRandom(-1, minLvl); break;
        case 34: addRandom(0, minLvl); addRandom(0, minLvl); break;
        case 35: addRandom(1, minLvl); addRandom(1, minLvl); break;
        case 8: removeRandom(-1); addRandom(-1, minLvl); break;
        case 9: removeRandom(0); addRandom(-1, minLvl); break;
        case 10: removeRandom(1); addRandom(-1, minLvl); break;
        case 11: {
          const c = collectRemovable(-1);
          if (c > 0) {
            let minR = 999;
            for (let i = 0; i < c; i++) {
              const rq = slotReq[candBuf[i]];
              if (rq < minR) minR = rq;
            }
            let lc = 0;
            for (let i = 0; i < c; i++) {
              const sIdx = candBuf[i];
              if (slotReq[sIdx] === minR) lowPicked[lc++] = sIdx;
            }
            removeSlot(lowPicked[Math.floor(rng() * lc)]);
          }
          addRandom(-1, minLvl);
          break;
        }
        case 12: removeRandom(-1); break;
        case 13: removeRandom(0); break;
        case 14: removeRandom(1); break;
        case 15:
          if (desSlotIdx >= 0 && desSlotIdx !== fracSlot) removeSlot(desSlotIdx);
          break;
        case 16:
        case 17: {
          removeRandom(code === 16 ? 0 : 1);
          addEssence(arg);
          break;
        }
        case 23: {
          const ep = essPools[arg];
          if (ep) {
            const side = ep.pool.sideNum;
            const full = (side === 0 ? pCnt : sCnt) >= (side === 0 ? maxP : maxS);
            removeRandom(full ? side : -1);
            addEssence(arg);
          }
          break;
        }
        case 18: {
          let fc = 0;
          for (let i = 0; i < len; i++) {
            if (!slotIsDes[i]) candBuf[fc++] = i;
          }
          if (fc >= 4) {
            lockSlot(candBuf[Math.floor(rng() * fc)]);
          }
          break;
        }
        case 19: runDesecrate(0, 0, arg); break;
        case 20: runDesecrate(0, 1, arg); break;
        case 21: runDesecrate(1, 0, arg); break;
        case 22: runDesecrate(1, 1, arg); break;
        case 26: runDesecrate(0, 0, arg, true); break;
        case 27: runDesecrate(1, 0, arg, true); break;
        case 28: runDesecrate(0, 1, arg, true); break;
        case 29: runDesecrate(1, 1, arg, true); break;
        case 30:
        case 31: {
          const side: 0 | 1 = code === 30 ? 0 : 1;
          const sacPos = findSacrifice(side);
          if (sacPos >= 0) {
            removeSlot(sacPos);
            const pool = side === 0 ? P : S;
            const sub = (side === 0 ? subPoolP : subPoolS)[minLvl];
            const picked = rollUnblockedSub(pool, sub);
            if (picked >= 0) {
              addMod(pool, picked, 0);
              lockSlot(len - 1);
            }
          }
          break;
        }
        case 32: {
          const vialId = ctx.targets[arg].bloodvialId;
          const vIdx = vialId ? VIAL_ORDER.indexOf(vialId) : -1;
          if (vIdx >= 0) {
            const sacPos = findSacrifice(1);
            if (sacPos >= 0) {
              removeSlot(sacPos);
              const vPool = vialPools[vIdx];
              let totW = 0;
              for (let i = 0; i < vPool.n; i++) {
                if (!groupTaken(vPool, i)) totW += vPool.weights[i];
              }
              if (totW > 0) {
                let r = rng() * totW;
                let picked = -1;
                for (let i = 0; i < vPool.n; i++) {
                  if (groupTaken(vPool, i)) continue;
                  picked = i;
                  r -= vPool.weights[i];
                  if (r <= 0) break;
                }
                if (picked >= 0) {
                  addMod(vPool, picked, 0);
                  fracSlot = len - 1;
                  if (slotTIdx[fracSlot] === arg) {
                    fracCode = encFrac(arg);
                  } else {
                    lockVialMiss(fracSlot, vialMods[vIdx][picked]);
                  }
                }
              }
            }
          }
          break;
        }
        default:
          throw new Error(`Unhandled MC code ${code}`);
      }
      if (code !== 0) steps++;
      rawCost += stepCost;
      if (V) score += stepCost + (mean ?? valueNow()) - before;

      if (pCnt > (rarity === 1 ? magicMaxP : maxP) || sCnt > (rarity === 1 ? magicMaxS : maxS)) {
        throw new Error(`非法詞綴槽位數: P=${pCnt}, S=${sCnt}`);
      }
    }

    if (!V) score = costPrices ? rawCost : steps;
    stepsArr[tr] = steps;
    sumSteps += score;
    sumSq += score * score;
    sumRestarts += restarts;

    if (onProgress && (tr + 1) % progressStep === 0) {
      onProgress(tr + 1, trials);
    }
  }

  const meanSteps = sumSteps / trials;
  const variance = Math.max(0, sumSq / trials - meanSteps * meanSteps);
  const ci95HalfWidth = 1.96 * Math.sqrt(variance / trials);
  const sorted = Float64Array.from(stepsArr).sort();
  const gapPct = analyticalSteps > 0 ? ((meanSteps - analyticalSteps) / analyticalSteps) * 100 : 0;

  return {
    trials,
    seed,
    elapsedMs: +(performance.now() - t0).toFixed(1),
    analyticalSteps: +analyticalSteps.toFixed(2),
    meanSteps: +meanSteps.toFixed(2),
    ci95HalfWidth: +ci95HalfWidth.toFixed(2),
    p50: +sorted[Math.floor(trials * 0.5)].toFixed(0),
    p90: +sorted[Math.floor(trials * 0.9)].toFixed(0),
    p99: +sorted[Math.floor(trials * 0.99)].toFixed(0),
    meanRestarts: +(sumRestarts / trials).toFixed(2),
    gapPct: +gapPct.toFixed(2),
    missingPolicyHits,
    timeoutCount,
    sample: { mean: meanSteps, variance },
  };
}
