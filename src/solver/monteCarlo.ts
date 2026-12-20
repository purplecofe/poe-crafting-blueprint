import { ALL_MIN_MOD_LEVELS, type ResolvedMod } from '../data/types';
import { parseTieredAction } from '../rules/mechanicsRegistry';
import { desJunkCode, type ResolvedGoalContext } from '../rules/transitionEngine';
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
  readonly invalidStateCount: number;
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

function encodeActionCode(name: string): { code: number; arg: number; minLvl: number } {
  const parsed = parseTieredAction(name);
  const minLvl = parsed.minModLevel;
  switch (parsed.baseKey) {
    case 'RESTART': return { code: 0, arg: 0, minLvl: 1 };
    case 'NEW_BASE_TRANSMUTE': return { code: 1, arg: 0, minLvl };
    case 'AUGMENT': return { code: 2, arg: 0, minLvl };
    case 'REGAL': return { code: 3, arg: 0, minLvl };
    case 'EXALT': return { code: 5, arg: 0, minLvl };
    case 'OMEN_SINISTRAL_EXALT': return { code: 6, arg: 0, minLvl };
    case 'OMEN_DEXTRAL_EXALT': return { code: 7, arg: 0, minLvl };
    case 'CHAOS': return { code: 8, arg: 0, minLvl };
    case 'OMEN_SINISTRAL_ERASURE_CHAOS': return { code: 9, arg: 0, minLvl };
    case 'OMEN_DEXTRAL_ERASURE_CHAOS': return { code: 10, arg: 0, minLvl };
    case 'OMEN_WHITTLING_CHAOS': return { code: 11, arg: 0, minLvl };
    case 'ANNUL': return { code: 12, arg: 0, minLvl: 1 };
    case 'OMEN_SINISTRAL_ANNUL': return { code: 13, arg: 0, minLvl: 1 };
    case 'OMEN_DEXTRAL_ANNUL': return { code: 14, arg: 0, minLvl: 1 };
    case 'OMEN_LIGHT_ANNUL': return { code: 15, arg: 0, minLvl: 1 };
    case 'FRACTURE': return { code: 18, arg: 0, minLvl: 1 };
    case 'GOAL': return { code: 99, arg: 0, minLvl: 1 };
  }
  const [prefix, argStr] = name.split(':');
  const arg = Number(argStr);
  if (prefix === 'ESSENCE_REGAL') return { code: 4, arg, minLvl: 1 };
  if (prefix === 'ESSENCE_PERFECT') return { code: 23, arg, minLvl: 1 };
  if (prefix === 'ESSENCE_SINISTRAL_CRYST') return { code: 16, arg, minLvl: 1 };
  if (prefix === 'ESSENCE_DEXTRAL_CRYST') return { code: 17, arg, minLvl: 1 };
  if (prefix === 'DESECRATE_SINISTRAL') return { code: 19, arg, minLvl: 1 };
  if (prefix === 'DESECRATE_SINISTRAL_ECHOES') return { code: 20, arg, minLvl: 1 };
  if (prefix === 'DESECRATE_DEXTRAL') return { code: 21, arg, minLvl: 1 };
  if (prefix === 'DESECRATE_DEXTRAL_ECHOES') return { code: 22, arg, minLvl: 1 };
  throw new Error(`Unknown MC action: ${name}`);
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

  const groupToId = new Map<string, number>();
  const internGroup = (g: string) => {
    let id = groupToId.get(g);
    if (id === undefined) {
      id = groupToId.size;
      groupToId.set(g, id);
    }
    return id;
  };

  const compileSide = (list: readonly ResolvedMod[], sideNum: 0 | 1): CompiledPoolSide => {
    const n = list.length;
    const cdf = new Float64Array(n);
    const weights = new Float64Array(n);
    const reqs = new Int16Array(n);
    const isLow = new Uint8Array(n);
    const targetIdx = new Int8Array(n);
    const blocks = new Int8Array(n).fill(-1);
    const groupIds: Int32Array[] = new Array(n);

    let total = 0;
    for (let i = 0; i < n; i++) {
      const m = list[i];
      total += m.weight;
      cdf[i] = total;
      weights[i] = m.weight;
      reqs[i] = m.requiredLevel;
      isLow[i] = m.requiredLevel < ctx.whittleRefReq ? 1 : 0;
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
    return { n, total, cdf, weights, reqs, isLow, targetIdx, blocks, groupIds, sideNum };
  };

  // Essence-only modifiers carry weight 0 and sit last, so random rolls never reach them.
  const essenceMods = (side: 'P' | 'S') => ctx.pool.essenceMods.filter((m) => m.side === side);
  const P = compileSide([...ctx.pool.prefixes, ...essenceMods('P')], 0);
  const S = compileSide([...ctx.pool.suffixes, ...essenceMods('S')], 1);
  const desP = compileSide(ctx.pool.desecratedPrefixes, 0);
  const desS = compileSide(ctx.pool.desecratedSuffixes, 1);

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

  const subPoolP: (TierSubPool | null)[] = new Array(71).fill(null);
  const subPoolS: (TierSubPool | null)[] = new Array(71).fill(null);
  for (const minLvl of ALL_MIN_MOD_LEVELS) {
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

  // Flat Level C policy lookup table (zero string allocations inside the 50k loop)
  const encodeFrac = (f: number) => (f === -1 ? 0 : f === 100 ? 14 : f === 101 ? 15 : f === 102 ? 13 : f === 103 ? 11 : f === 104 ? 12 : f + 1);
  const packC = (
    r: number,
    m: number,
    lP: number,
    hP: number,
    lS: number,
    hS: number,
    fC: number,
    dS: number,
    b: number
  ) => (((((((r * 64 + m) * 4 + lP) * 4 + hP) * 4 + lS) * 4 + hS) * 16 + fC) * 17 + dS) * 64 + b;

  const slotOf = new Map<number, number>();
  const actCode = new Int8Array(graph.numStates);
  const actArg = new Int8Array(graph.numStates);
  const actMinLvl = new Int8Array(graph.numStates);
  for (let s = 0; s < graph.numStates; s++) {
    const st = graph.states[s];
    const idx =
      st.rarity === 0
        ? 0
        : packC(st.rarity, st.mask, st.lowP, st.highP, st.lowS, st.highS, encodeFrac(st.fracId), st.desSlot, st.blk);
    const enc = encodeActionCode(policyNames[s]);
    slotOf.set(idx, s);
    actCode[s] = enc.code;
    actArg[s] = enc.arg;
    actMinLvl[s] = enc.minLvl;
  }

  const groupCnt = new Int32Array(groupToId.size);
  const slotPool = new Int16Array(6);
  const slotSide = new Int8Array(6);
  const slotIsDes = new Uint8Array(6);
  const slotReq = new Int16Array(6);
  const slotTIdx = new Int8Array(6);
  const slotIsLow = new Uint8Array(6);
  const slotBlocks = new Int8Array(6);
  const candBuf = new Int8Array(6);
  const lowPicked = new Int16Array(6);
  const desAvail = new Int16Array(64);

  const stepsArr = new Float64Array(trials);
  let sumSteps = 0;
  let sumSq = 0;
  let sumRestarts = 0;
  let missingPolicyHits = 0;
  let timeoutCount = 0;
  let invalidStateCount = 0;

  let len = 0;
  let rarity = 0;
  let pCnt = 0;
  let sCnt = 0;
  let fracSlot = -1;
  let desSlotIdx = -1;
  let mask = 0;
  let blk = 0;
  let lowP = 0;
  let highP = 0;
  let lowS = 0;
  let highS = 0;
  let fracCode = 0;
  let desSlot = 0;

  const clearItem = () => {
    for (let i = 0; i < len; i++) {
      const pool = slotIsDes[i] ? (slotSide[i] === 0 ? desP : desS) : slotSide[i] === 0 ? P : S;
      const gs = pool.groupIds[slotPool[i]];
      for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]--;
    }
    len = 0;
    rarity = 0;
    pCnt = 0;
    sCnt = 0;
    fracSlot = -1;
    desSlotIdx = -1;
    mask = 0;
    blk = 0;
    lowP = 0;
    highP = 0;
    lowS = 0;
    highS = 0;
    fracCode = 0;
    desSlot = 0;
  };

  const addMod = (pool: CompiledPoolSide, modIdx: number, isDesFlag: number) => {
    const pos = len++;
    const side = pool.sideNum;
    const ti = pool.targetIdx[modIdx];
    const lo = pool.isLow[modIdx];
    slotPool[pos] = modIdx;
    slotSide[pos] = side;
    slotIsDes[pos] = isDesFlag;
    slotReq[pos] = pool.reqs[modIdx];
    slotTIdx[pos] = ti;
    slotIsLow[pos] = lo;
    slotBlocks[pos] = pool.blocks[modIdx];
    if (!isDesFlag && pool.blocks[modIdx] >= 0) blk |= 1 << pool.blocks[modIdx];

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
        desSlot = desJunkCode(side === 0 ? 'P' : 'S', pool.blocks[modIdx]);
      }
    }
  };

  const removeSlot = (pos: number) => {
    const side = slotSide[pos];
    const isDesFlag = slotIsDes[pos];
    const pool = isDesFlag ? (side === 0 ? desP : desS) : side === 0 ? P : S;
    const gs = pool.groupIds[slotPool[pos]];
    for (let k = 0; k < gs.length; k++) groupCnt[gs[k]]--;
    if (side === 0) pCnt--;
    else sCnt--;

    const ti = slotTIdx[pos];
    const lo = slotIsLow[pos];
    if (!isDesFlag && slotBlocks[pos] >= 0) blk &= ~(1 << slotBlocks[pos]);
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

    const last = --len;
    if (pos !== last) {
      slotPool[pos] = slotPool[last];
      slotSide[pos] = slotSide[last];
      slotIsDes[pos] = slotIsDes[last];
      slotReq[pos] = slotReq[last];
      slotTIdx[pos] = slotTIdx[last];
      slotIsLow[pos] = slotIsLow[last];
      slotBlocks[pos] = slotBlocks[last];
      if (fracSlot === last) fracSlot = pos;
      if (desSlotIdx === last) desSlotIdx = pos;
    }
  };

  const rollUnblockedSub = (pool: CompiledPoolSide, sub: TierSubPool): number => {
    if (sub.n === 0 || sub.total <= 0) return -1;
    for (let tries = 0; tries < 24; tries++) {
      const sIdx = cdfPick(sub.cdf, sub.total, sub.n, rng);
      const idx = sub.masterIdx[sIdx];
      const gs = pool.groupIds[idx];
      let blk = false;
      for (let k = 0; k < gs.length; k++) {
        if (groupCnt[gs[k]] > 0) {
          blk = true;
          break;
        }
      }
      if (!blk) return idx;
    }
    let tot = 0;
    for (let i = 0; i < sub.n; i++) {
      const idx = sub.masterIdx[i];
      const gs = pool.groupIds[idx];
      let blk = false;
      for (let k = 0; k < gs.length; k++) {
        if (groupCnt[gs[k]] > 0) {
          blk = true;
          break;
        }
      }
      if (!blk) tot += sub.weights[i];
    }
    if (tot <= 0) return -1;
    let r = rng() * tot;
    for (let i = 0; i < sub.n; i++) {
      const idx = sub.masterIdx[i];
      const gs = pool.groupIds[idx];
      let blk = false;
      for (let k = 0; k < gs.length; k++) {
        if (groupCnt[gs[k]] > 0) {
          blk = true;
          break;
        }
      }
      if (blk) continue;
      r -= sub.weights[i];
      if (r <= 0) return idx;
    }
    return -1;
  };

  const addRandom = (forceSide: -1 | 0 | 1, minLvl = 1) => {
    const spP = subPoolP[minLvl] ?? subPoolP[1]!;
    const spS = subPoolS[minLvl] ?? subPoolS[1]!;
    let side = forceSide;
    if (side === -1) {
      const canP = pCnt < maxP && spP.n > 0;
      const canS = sCnt < maxS && spS.n > 0;
      if (canP && canS) side = rng() < 0.5 ? 0 : 1;
      else if (canP) side = 0;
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

  const runDesecrate = (side: 0 | 1, draws: number, tIdx: number) => {
    const pool = side === 0 ? desP : desS;
    let avLen = 0;
    for (let i = 0; i < pool.n; i++) {
      const gs = pool.groupIds[i];
      let blk = false;
      for (let k = 0; k < gs.length; k++) {
        if (groupCnt[gs[k]] > 0) {
          blk = true;
          break;
        }
      }
      if (!blk) desAvail[avLen++] = i;
    }
    let chosen = -1;
    let firstPicked = -1;
    for (let d = 0; d < draws && avLen > 0; d++) {
      let tot = 0;
      for (let i = 0; i < avLen; i++) tot += pool.weights[desAvail[i]];
      let r = rng() * tot;
      let pickPos = avLen - 1;
      for (let i = 0; i < avLen; i++) {
        r -= pool.weights[desAvail[i]];
        if (r <= 0) {
          pickPos = i;
          break;
        }
      }
      const modIdx = desAvail[pickPos];
      if (d === 0) firstPicked = modIdx;
      if (pool.targetIdx[modIdx] === tIdx) {
        chosen = modIdx;
        break;
      }
      desAvail[pickPos] = desAvail[--avLen];
    }
    if (chosen === -1) chosen = firstPicked;
    if (chosen >= 0) addMod(pool, chosen, 1);
  };

  const fullMask = ctx.fullMask;
  const progressStep = Math.max(1000, Math.floor(trials / 10));

  for (let tr = 0; tr < trials; tr++) {
    clearItem();
    let steps = 0;
    let restarts = 0;

    while (!(rarity === 2 && mask === fullMask)) {
      if (steps >= maxSteps) {
        timeoutCount++;
        break;
      }
      const pIdx = rarity === 0 ? 0 : packC(rarity, mask, lowP, highP, lowS, highS, fracCode, desSlot, blk);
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
          addRandom(rng() < 0.5 ? 0 : 1, minLvl);
          steps++;
          break;
        case 2:
          addRandom(pCnt === 1 ? 1 : 0, minLvl);
          steps++;
          break;
        case 3:
          rarity = 2;
          addRandom(-1, minLvl);
          steps++;
          break;
        case 4: {
          rarity = 2;
          const ep = essPools[arg];
          if (ep) addMod(ep.pool, ep.modIdx, 0);
          steps++;
          break;
        }
        case 5: addRandom(-1, minLvl); steps++; break;
        case 6: addRandom(0, minLvl); steps++; break;
        case 7: addRandom(1, minLvl); steps++; break;
        case 8: {
          const c = collectRemovable(-1);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          addRandom(-1, minLvl);
          steps++;
          break;
        }
        case 9: {
          const c = collectRemovable(0);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          addRandom(-1, minLvl);
          steps++;
          break;
        }
        case 10: {
          const c = collectRemovable(1);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          addRandom(-1, minLvl);
          steps++;
          break;
        }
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
          steps++;
          break;
        }
        case 12: {
          const c = collectRemovable(-1);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          steps++;
          break;
        }
        case 13: {
          const c = collectRemovable(0);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          steps++;
          break;
        }
        case 14: {
          const c = collectRemovable(1);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          steps++;
          break;
        }
        case 15:
          if (desSlotIdx >= 0 && desSlotIdx !== fracSlot) removeSlot(desSlotIdx);
          steps++;
          break;
        case 16:
        case 17: {
          const remSide: 0 | 1 = code === 16 ? 0 : 1;
          const c = collectRemovable(remSide);
          if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
          const ep = essPools[arg];
          if (ep) addMod(ep.pool, ep.modIdx, 0);
          steps++;
          break;
        }
        case 23: {
          const ep = essPools[arg];
          if (ep) {
            const side = ep.pool.sideNum;
            const full = (side === 0 ? pCnt : sCnt) >= (side === 0 ? maxP : maxS);
            const c = collectRemovable(full ? side : -1);
            if (c > 0) removeSlot(candBuf[Math.floor(rng() * c)]);
            addMod(ep.pool, ep.modIdx, 0);
          }
          steps++;
          break;
        }
        case 18: {
          fracSlot = Math.floor(rng() * len);
          const ti = slotTIdx[fracSlot];
          fracCode = ti >= 0
              ? ti + 1
              : slotBlocks[fracSlot] >= 0 || slotIsDes[fracSlot]
                ? 13
                : (slotIsLow[fracSlot] ? 11 : 14) + slotSide[fracSlot];
          steps++;
          break;
        }
        case 19: runDesecrate(0, 3, arg); steps++; break;
        case 20: runDesecrate(0, 6, arg); steps++; break;
        case 21: runDesecrate(1, 3, arg); steps++; break;
        case 22: runDesecrate(1, 6, arg); steps++; break;
        default:
          throw new Error(`Unhandled MC code ${code}`);
      }

      if (pCnt > maxP || sCnt > maxS) {
        invalidStateCount++;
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
    invalidStateCount,
  };
}
