import { ALL_MIN_MOD_LEVELS, DESECRATED_SLOT_SHARE, lichOfModId, type BloodvialId, type LichId, type ResolvedMod } from '../data/types';
import { parseAction, type StepId } from '../rules/mechanicsRegistry';
import { desJunkCode, FRAC_DEAD, fracJunkCode, type ResolvedGoalContext } from '../rules/transitionEngine';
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
  OMEN_SINISTRAL_CORONATION_REGAL: 24,
  OMEN_DEXTRAL_CORONATION_REGAL: 25,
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

function encodeActionCode(name: string): { code: number; arg: number; minLvl: number } {
  const { baseKey, targetIdx, minModLevel } = parseAction(name);
  if (!Object.hasOwn(ACTION_CODES, baseKey)) throw new Error(`Unknown MC action: ${name}`);
  return { code: ACTION_CODES[baseKey as keyof typeof ACTION_CODES], arg: targetIdx, minLvl: minModLevel };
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
      let tMatch = -1;
      for (let t = 0; t < ctx.targets.length; t++) {
        if (ctx.targets[t].matchingIds.has(m.id)) {
          tMatch = t;
          break;
        }
      }
      targetIdx[i] = tMatch;
      if (tMatch === -1 && m.domain === 'item') {
        const t = ctx.targets.find((x) => ctx.blockerSide[x.idx] === m.side && m.groups.some((g) => x.blockedGroups.has(g)));
        if (t) {
          blocks[i] = t.idx;
          isLow[i] = ctx.blockerIsLow[t.idx] ? 1 : 0;
        }
      } else if (tMatch === -1) {
        blocks[i] = ctx.desJams(m);
      }
    }
    return { n, total, cdf, weights, reqs, isLow, targetIdx, blocks, groupIds, sideNum, lichCode };
  };

  // Essence-only modifiers carry weight 0 and sit last, so random rolls never reach them.
  const essenceMods = (side: 'P' | 'S') => ctx.pool.essenceMods.filter((m) => m.side === side);
  const P = compileSide([...ctx.pool.prefixes, ...essenceMods('P')], 0);
  const S = compileSide([...ctx.pool.suffixes, ...essenceMods('S')], 1);
  const desP = compileSide(ctx.pool.desecratedPrefixes, 0);
  const desS = compileSide(ctx.pool.desecratedSuffixes, 1);
  const VIAL_ORDER: readonly BloodvialId[] = ['komaki', 'eldra', 'rithva', 'sevira'];
  const vialMods: readonly (readonly ResolvedMod[])[] = VIAL_ORDER.map((v) =>
    ctx.pool.bloodmarkedSuffixes.filter((m) => m.bloodvials?.includes(v))
  );
  const vialPools: CompiledPoolSide[] = vialMods.map((list) => compileSide(list, 1));

  const magicSpec = ctx.goal.magicStart;
  const hasMagicStart = Boolean(magicSpec);
  const pStartIdx = magicSpec ? ctx.pool.prefixes.findIndex((m) => m.id === magicSpec.prefixModId) : -1;
  const sStartIdx = magicSpec ? ctx.pool.suffixes.findIndex((m) => m.id === magicSpec.suffixModId) : -1;
  if (magicSpec && (pStartIdx < 0 || sStartIdx < 0)) {
    throw new Error(`Invalid magicStart mod IDs: ${magicSpec.prefixModId}, ${magicSpec.suffixModId}`);
  }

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
    if (!t.essence || t.isDesecrated) return null;
    const { modId } = t.essence;
    const list =
      t.side === 'P'
        ? [...ctx.pool.prefixes, ...essenceMods('P')]
        : [...ctx.pool.suffixes, ...essenceMods('S')];
    return { pool: t.side === 'P' ? P : S, modIdx: list.findIndex((m) => m.id === modId) };
  });

  // Track raw explicit-mod blocking index for Desecration unveils (any non-desecrated target whose group is overlapped).
  const compileExpJams = (list: readonly ResolvedMod[]): Int8Array => {
    const arr = new Int8Array(list.length).fill(-1);
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      arr[i] = ctx.targets.findIndex((t) => !t.isDesecrated && m.groups.some((g) => t.blockedGroups.has(g)));
    }
    return arr;
  };
  const expJamsP = compileExpJams(ctx.pool.prefixes);
  const expJamsS = compileExpJams(ctx.pool.suffixes);

  // Flat Level C policy lookup table (zero string allocations inside the 50k loop)
  const encodeFrac = (f: number) => (f === -1 ? 0 : f === 100 ? 14 : f === 101 ? 15 : f === FRAC_DEAD ? 13 : f === 103 ? 11 : f === 104 ? 12 : f + 1);
  const packC = (
    r: number,
    m: number,
    lP: number,
    hP: number,
    lS: number,
    hS: number,
    fC: number,
    dS: number,
    b: number,
    cC: number
  ) => ((((((((r * 64 + m) * 8 + lP) * 8 + hP) * 8 + lS) * 8 + hS) * 16 + fC) * 32 + dS) * 64 + b) * 7 + cC;

  const slotOf = new Map<number, number>();
  const actCode = new Int8Array(graph.numStates);
  const actArg = new Int8Array(graph.numStates);
  const actMinLvl = new Int8Array(graph.numStates);
  for (let s = 0; s < graph.numStates; s++) {
    const st = graph.states[s];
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
            st.craftedId + 1
          );
    const enc = encodeActionCode(policyNames[s]);
    slotOf.set(idx, s);
    actCode[s] = enc.code;
    actArg[s] = enc.arg;
    actMinLvl[s] = enc.minLvl;
  }

  const groupCnt = new Int32Array(groupToId.size);
  const maxMods = maxP + maxS;
  const slotPool = new Int16Array(maxMods);
  const slotSide = new Int8Array(maxMods);
  /** Origin pool for group lookup: 0 = item P/S, 1 = desP/desS. */
  const slotOrigin = new Uint8Array(maxMods);
  const slotIsDes = new Uint8Array(maxMods);
  const slotReq = new Int16Array(maxMods);
  const slotTIdx = new Int8Array(maxMods);
  const slotIsLow = new Uint8Array(maxMods);
  const slotBlocks = new Int8Array(maxMods);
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
  let lowP = 0;
  let highP = 0;
  let lowS = 0;
  let highS = 0;
  let fracCode = 0;
  let desSlot = 0;
  let craftedCode = 0;

  const poolForSlot = (origin: number, side: number) =>
    origin >= 2 ? vialPools[origin - 2] : origin === 1 ? (side === 0 ? desP : desS) : side === 0 ? P : S;

  const clearItem = () => {
    for (let i = 0; i < len; i++) {
      const pool = poolForSlot(slotOrigin[i], slotSide[i]);
      const gs = pool.groupIds[slotPool[i]];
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
    lowP = 0;
    highP = 0;
    lowS = 0;
    highS = 0;
    fracCode = 0;
    desSlot = 0;
    craftedCode = 0;
  };

  const addMod = (
    pool: CompiledPoolSide,
    modIdx: number,
    isDesFlag: number,
    origin: number = isDesFlag,
    desMissJams: number = -99,
    desMissIsLow: number = 0
  ) => {
    const pos = len++;
    const side = pool.sideNum;
    const isMiss = desMissJams !== -99;
    const ti = isMiss ? -1 : pool.targetIdx[modIdx];
    const lo = isMiss ? desMissIsLow : pool.isLow[modIdx];
    slotPool[pos] = modIdx;
    slotSide[pos] = side;
    slotOrigin[pos] = origin;
    slotIsDes[pos] = isDesFlag;
    slotReq[pos] = pool.reqs[modIdx];
    slotTIdx[pos] = ti;
    slotIsLow[pos] = lo;
    slotBlocks[pos] = isMiss ? desMissJams : pool.blocks[modIdx];
    if (!isDesFlag && origin === 0 && slotBlocks[pos] >= 0) blk |= 1 << slotBlocks[pos];

    const gs = pool.groupIds[modIdx];
    for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]++;
    if (side === 0) pCnt++;
    else sCnt++;

    if (ti >= 0) {
      mask |= 1 << ti;
      if (isDesFlag) {
        desSlotIdx = pos;
        desSlot = side === 0 ? 1 : 2;
      }
    } else {
      if (side === 0) {
        if (lo) lowP++;
        else highP++;
      } else {
        if (lo) lowS++;
        else highS++;
      }
      if (isDesFlag) {
        desSlotIdx = pos;
        desSlot = desJunkCode(side === 0 ? 'P' : 'S', slotBlocks[pos], lo === 1);
      }
    }
  };

  const seedMagicItem = () => {
    rarity = 1;
    addMod(P, pStartIdx, 0);
    addMod(S, sStartIdx, 0);
  };

  const removeSlot = (pos: number) => {
    const side = slotSide[pos];
    const isDesFlag = slotIsDes[pos];
    const pool = poolForSlot(slotOrigin[pos], side);
    const gs = pool.groupIds[slotPool[pos]];
    for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]--;
    if (side === 0) pCnt--;
    else sCnt--;

    const ti = slotTIdx[pos];
    const lo = slotIsLow[pos];
    if (!isDesFlag && slotOrigin[pos] === 0 && slotBlocks[pos] >= 0) blk &= ~(1 << slotBlocks[pos]);
    if (ti >= 0) mask &= ~(1 << ti);
    else if (side === 0) {
      if (lo) lowP--;
      else highP--;
    } else {
      if (lo) lowS--;
      else highS--;
    }
    if (isDesFlag) {
      desSlotIdx = -1;
      desSlot = 0;
    }
    if (pos === craftedSlot) {
      craftedSlot = -1;
      craftedCode = 0;
    }

    const last = --len;
    if (pos !== last) {
      slotPool[pos] = slotPool[last];
      slotSide[pos] = slotSide[last];
      slotOrigin[pos] = slotOrigin[last];
      slotIsDes[pos] = slotIsDes[last];
      slotReq[pos] = slotReq[last];
      slotTIdx[pos] = slotTIdx[last];
      slotIsLow[pos] = slotIsLow[last];
      slotBlocks[pos] = slotBlocks[last];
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

  const rollUnblockedSub = (pool: CompiledPoolSide, sub: TierSubPool): number => {
    if (sub.n === 0 || sub.total <= 0) return -1;
    for (let tries = 0; tries < 24; tries++) {
      const sIdx = cdfPick(sub.cdf, sub.total, sub.n, rng);
      const idx = sub.masterIdx[sIdx];
      if (!groupTaken(pool, idx)) return idx;
    }
    let tot = 0;
    for (let i = 0; i < sub.n; i++) {
      const idx = sub.masterIdx[i];
      if (!groupTaken(pool, idx)) tot += sub.weights[i];
    }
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
    let firstOrigin = 1;
    let firstMod = -1;
    let firstJams = -1;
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
        let pickedOrigin: number;
        let modIdx: number;
        if (forceLich) {
          pickedPool = dPool;
          pickedOrigin = 1;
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
          pickedOrigin = 1;
          let r = rng() * desW;
          modIdx = desAvail[desLen - 1];
          for (let i = 0; i < desLen; i++) {
            r -= dPool.weights[desAvail[i]];
            if (r <= 0) { modIdx = desAvail[i]; break; }
          }
        } else {
          pickedPool = ePool;
          pickedOrigin = 0;
          let r = rng() * expW;
          modIdx = expAvail[expLen - 1];
          for (let i = 0; i < expLen; i++) {
            r -= ePool.weights[expAvail[i]];
            if (r <= 0) { modIdx = expAvail[i]; break; }
          }
        }

        if (pickedOrigin === 1 && pickedPool.targetIdx[modIdx] === tIdx) {
          hitMod = modIdx;
          break;
        }
        if (d === 0) {
          firstPool = pickedPool;
          firstOrigin = pickedOrigin;
          firstMod = modIdx;
          firstJams = pickedOrigin === 1 ? dPool.blocks[modIdx] : eJamsArr[modIdx];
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
      addMod(dPool, hitMod, 1, 1);
    } else if (firstPool && firstMod >= 0) {
      addMod(firstPool, firstMod, 1, firstOrigin, firstJams, firstIsLow);
    }
  };

  const fullMask = ctx.fullMask;
  const progressStep = Math.max(1000, Math.floor(trials / 10));

  for (let tr = 0; tr < trials; tr++) {
    clearItem();
    if (hasMagicStart) seedMagicItem();
    let steps = 0;
    let restarts = 0;

    while (!(rarity === 2 && mask === fullMask)) {
      if (steps >= maxSteps) {
        timeoutCount++;
        break;
      }
      const pIdx =
        rarity === 0
          ? 0
          : packC(rarity, mask, lowP, highP, lowS, highS, fracCode, desSlot, blk, craftedCode);
      const slot = slotOf.get(pIdx) ?? -1;
      let code = slot >= 0 ? actCode[slot] : 0;
      const arg = slot >= 0 ? actArg[slot] : 0;
      const minLvl = slot >= 0 ? actMinLvl[slot] : 1;
      if (slot === -1) {
        missingPolicyHits++;
        code = 0;
      }

      switch (code) {
        case 0:
          clearItem();
          restarts++;
          break;
        case 1:
          clearItem();
          rarity = 1;
          addRandom(-1, minLvl);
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
          const ep = essPools[arg];
          if (ep) {
            addMod(ep.pool, ep.modIdx, 0);
            if (ctx.trackCrafted) {
              craftedSlot = len - 1;
              craftedCode = arg + 1;
            }
          }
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
          const ep = essPools[arg];
          if (ep) {
            addMod(ep.pool, ep.modIdx, 0);
            if (ctx.trackCrafted) {
              craftedSlot = len - 1;
              craftedCode = arg + 1;
            }
          }
          break;
        }
        case 23: {
          const ep = essPools[arg];
          if (ep) {
            const side = ep.pool.sideNum;
            const full = (side === 0 ? pCnt : sCnt) >= (side === 0 ? maxP : maxS);
            removeRandom(full ? side : -1);
            addMod(ep.pool, ep.modIdx, 0);
            craftedSlot = len - 1;
            craftedCode = arg + 1;
          }
          break;
        }
        case 18: {
          let fc = 0;
          for (let i = 0; i < len; i++) {
            if (!slotIsDes[i]) candBuf[fc++] = i;
          }
          if (fc >= 4) {
            fracSlot = candBuf[Math.floor(rng() * fc)];
            const ti = slotTIdx[fracSlot];
            fracCode = encodeFrac(
              ti >= 0
                ? ti
                : slotBlocks[fracSlot] >= 0
                  ? FRAC_DEAD
                  : fracJunkCode(slotSide[fracSlot] === 0 ? 'P' : 'S', slotIsLow[fracSlot] === 1)
            );
          }
          break;
        }
        case 19: runDesecrate(0, 0, arg); break;
        case 20: runDesecrate(0, 1, arg); break;
        case 21: runDesecrate(1, 0, arg); break;
        case 22: runDesecrate(1, 1, arg); break;
        case 24: rarity = 2; addRandom(0, minLvl); break;
        case 25: rarity = 2; addRandom(1, minLvl); break;
        case 26: runDesecrate(0, 0, arg, true); break;
        case 27: runDesecrate(1, 0, arg, true); break;
        case 28: runDesecrate(0, 1, arg, true); break;
        case 29: runDesecrate(1, 1, arg, true); break;
        case 30:
        case 31: {
          const side: 0 | 1 = code === 30 ? 0 : 1;
          // Same 4-priority sacrifice as transitionEngine: smallest blocker, abyss junk, high plain junk, low plain junk.
          let sacPos = -1;
          let bestBlk = 999;
          for (let i = 0; i < len; i++) {
            if (slotSide[i] !== side || slotIsDes[i] || slotTIdx[i] >= 0 || slotBlocks[i] < 0) continue;
            if (slotBlocks[i] < bestBlk) { bestBlk = slotBlocks[i]; sacPos = i; }
          }
          if (sacPos < 0) {
            for (let i = 0; i < len; i++) {
              if (slotSide[i] === side && slotIsDes[i] && slotTIdx[i] < 0) { sacPos = i; break; }
            }
          }
          if (sacPos < 0) {
            for (let i = 0; i < len; i++) {
              if (slotSide[i] === side && !slotIsDes[i] && slotTIdx[i] < 0 && slotBlocks[i] < 0 && slotIsLow[i] === 0) {
                sacPos = i; break;
              }
            }
          }
          if (sacPos < 0) {
            for (let i = 0; i < len; i++) {
              if (slotSide[i] === side && !slotIsDes[i] && slotTIdx[i] < 0 && slotBlocks[i] < 0 && slotIsLow[i] === 1) {
                sacPos = i; break;
              }
            }
          }
          if (sacPos >= 0) {
            removeSlot(sacPos);
            const pool = side === 0 ? P : S;
            const sub = (side === 0 ? subPoolP : subPoolS)[minLvl];
            const picked = rollUnblockedSub(pool, sub);
            if (picked >= 0) {
              addMod(pool, picked, 0, 0);
              fracSlot = len - 1;
              const ti = slotTIdx[fracSlot];
              fracCode = encodeFrac(
                ti >= 0
                  ? ti
                  : slotBlocks[fracSlot] >= 0
                    ? FRAC_DEAD
                    : fracJunkCode(side === 0 ? 'P' : 'S', slotIsLow[fracSlot] === 1)
              );
            }
          }
          break;
        }
        case 32: {
          const vialId = ctx.bloodvialIds[arg];
          const vIdx = vialId ? VIAL_ORDER.indexOf(vialId) : -1;
          if (vIdx >= 0) {
            let sacPos = -1;
            let bestBlk = 999;
            for (let i = 0; i < len; i++) {
              if (slotSide[i] !== 1 || slotIsDes[i] || slotTIdx[i] >= 0 || slotBlocks[i] < 0) continue;
              if (slotBlocks[i] < bestBlk) { bestBlk = slotBlocks[i]; sacPos = i; }
            }
            if (sacPos < 0) {
              for (let i = 0; i < len; i++) {
                if (slotSide[i] === 1 && slotIsDes[i] && slotTIdx[i] < 0) { sacPos = i; break; }
              }
            }
            if (sacPos < 0) {
              for (let i = 0; i < len; i++) {
                if (slotSide[i] === 1 && !slotIsDes[i] && slotTIdx[i] < 0 && slotBlocks[i] < 0 && slotIsLow[i] === 0) {
                  sacPos = i; break;
                }
              }
            }
            if (sacPos < 0) {
              for (let i = 0; i < len; i++) {
                if (slotSide[i] === 1 && !slotIsDes[i] && slotTIdx[i] < 0 && slotBlocks[i] < 0 && slotIsLow[i] === 1) {
                  sacPos = i; break;
                }
              }
            }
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
                  addMod(vPool, picked, 0, 2 + vIdx);
                  fracSlot = len - 1;
                  if (slotTIdx[fracSlot] === arg) {
                    fracCode = encodeFrac(arg);
                  } else {
                    let blocksAnyUnheld = false;
                    const mod = vialMods[vIdx][picked];
                    if (mod) {
                      blocksAnyUnheld = ctx.targets.some(
                        (u) => u.idx !== arg && (mask & (1 << u.idx)) === 0 && mod.groups.some((g) => u.blockedGroups.has(g))
                      );
                    }
                    fracCode = encodeFrac(
                      blocksAnyUnheld ? FRAC_DEAD : fracJunkCode('S', slotIsLow[fracSlot] === 1)
                    );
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

      if (pCnt > (rarity === 1 ? magicMaxP : maxP) || sCnt > (rarity === 1 ? magicMaxS : maxS)) {
        throw new Error(`非法詞綴槽位數: P=${pCnt}, S=${sCnt}`);
      }
    }

    stepsArr[tr] = steps;
    sumSteps += steps;
    sumSq += steps * steps;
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
  };
}
