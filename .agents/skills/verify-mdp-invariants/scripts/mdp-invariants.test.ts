import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  costModelFor,
  hoursOf,
  isReforgeAction,
} from "../../../../src/data/effort";
import { resolveWeaponPool } from "../../../../src/data/loader";
import {
  craftedPoolOf,
  desPoolHitOf,
  desPoolJunkOf,
  fracPoolOf,
  getPoolCounts,
  type PoolCounts,
} from "../../../../src/data/pools";
import {
  ALL_MECHANISMS_ENABLED,
  type CraftingGoal,
  type CurrencyTier,
  type LevelCState,
  lichOfModId,
  type ResolvedMod,
} from "../../../../src/data/types";
import { DEFAULT_COMMUNITY_OVERLAY } from "../../../../src/data/weightOverlay";
import {
  CURRENCY_TOGGLES,
  parseAction,
  STEP_IDS,
} from "../../../../src/rules/mechanicsRegistry";
import {
  CRAFTED_JUNK,
  DES_PLAIN_TARGET,
  desJunkOf,
  FRAC_DEAD,
  fracBlockOf,
  fracJunkOf,
  getStateCountsC,
  resolveGoalContext,
  startStateC,
  stateKeyC,
} from "../../../../src/rules/transitionEngine";
import {
  type ActionCostFn,
  buildActionCostFn,
  withTime,
} from "../../../../src/solver/actionCost";
import {
  actionQValue,
  solveMdp,
  type SolverSolution,
} from "../../../../src/solver/howardSolver";
import { buildMdpGraph, type MdpGraph } from "../../../../src/solver/mdpGraph";
import { actionMaterials } from "../../../../src/solver/routeMap";
import { solvePolicy } from "../../../../src/solver/solveRoute";
import { dataset, RARE_GOALS } from "../../../../tests/fixtures";

const snapshot = JSON.parse(
  fs.readFileSync("bench/cost-balance/prices.json", "utf8"),
);
/** `expect` builds its message even when it holds, which is most of the run time over this many states. */
function ok(cond: boolean, message: () => string): void {
  if (!cond) throw new Error(message());
}

const stepsOf = (graph: MdpGraph) =>
  new Set(
    graph.actionsByState.flatMap((acts) =>
      acts.map((a) => parseAction(a.name).baseKey),
    ),
  );

/** Targets that count for each side, worked out here so that it does not rest on `isGoalStateC`. */
function isDone(st: LevelCState, { goal, targets }: MdpGraph["ctx"]): boolean {
  const have = { P: 0, S: 0 };
  const all = { P: 0, S: 0 };
  for (const t of targets) {
    all[t.side] += t.pool?.count ?? 1;
    if (t.pool) {
      const c = getPoolCounts(st.poolBits, t.pool.poolIdx);
      have.S += Math.min(t.pool.count, c.symHave + c.extraHave + c.extra2Have);
    } else if (st.mask & (1 << t.idx)) have[t.side]++;
  }
  return (
    st.rarity === 2 &&
    (["P", "S"] as const).every(
      (side) =>
        have[side] >= Math.min(goal.need?.[side] ?? Infinity, all[side]),
    )
  );
}

/** The pool modifiers that `fracPoolCode` and `craftedPoolCode` tell apart, in the order of their codes. */
const POOL_KINDS = [
  "symHave",
  "symBlk",
  "extraHave",
  "extraBlk",
  "extra2Have",
  "extra2Blk",
] as const satisfies readonly (keyof PoolCounts)[];

/** Every kind of code seen on any state, so that a goal list that no longer reaches one shows. */
const codesSeen = new Set<string>();

/** The codes in a state must describe modifiers that are on the item, and no modifier may stand for two of them. */
function checkCodes(
  st: LevelCState,
  ctx: MdpGraph["ctx"],
  fail: (what: string) => never,
): void {
  const holds = (i: number) => (st.mask & (1 << i)) !== 0;
  const blocks = (i: number) =>
    ((st.blk >> i) & 1) + (((st.blk2 ?? 0) >> i) & 1);
  if (st.mask & st.blk) fail("a held target is also blocked");
  if ((st.blk2 ?? 0) & ~st.blk) fail("blk2 without blk");
  if (st.blk2) codesSeen.add("blk2");

  // Junk of each kind that no code has claimed yet.
  const free = {
    P: { low: st.lowP, high: st.highP },
    S: { low: st.lowS, high: st.highS },
  };
  const claim = (side: "P" | "S", isLow: boolean, count = 1) =>
    (free[side][isLow ? "low" : "high"] -= count);
  for (const t of ctx.targets)
    if (!t.pool)
      claim(ctx.blockerSide[t.idx], ctx.blockerIsLow[t.idx], blocks(t.idx));
  const counts = ctx.pools.map((p) => {
    const c = getPoolCounts(st.poolBits, p.poolIdx);
    if (c.symHave) codesSeen.add(`target of pool ${p.poolIdx}`);
    const room = (have: number, blk: number, size: number) =>
      have + blk <= size;
    if (
      !room(c.symHave, c.symBlk, p.symMembers.length) ||
      !room(c.extraHave, c.extraBlk, p.extraMember ? 1 : 0) ||
      !room(c.extra2Have, c.extra2Blk, p.extra2Member ? 1 : 0)
    )
      fail("more pool modifiers than the pool has");
    claim("S", p.symBlockerIsLow, c.symBlk);
    claim("S", p.extraBlockerIsLow, c.extraBlk);
    claim("S", p.extra2BlockerIsLow, c.extra2Blk);
    return c;
  });
  if (!ctx.pools.length && st.poolBits) fail("poolBits without a pool");

  const known = st.known ?? 0;
  const kfrac = st.kfrac ?? 0;
  const own = ctx.known.filter((_, i) => known & (1 << i));
  if (known >> ctx.known.length) fail("known junk that the start never had");
  for (const k of own) claim(k.mod.side, k.isLow);
  if (own.length) codesSeen.add("known");

  const locked = fracJunkOf(st.fracId);
  const lockedPool = fracPoolOf(st.fracId);
  const shutOut = fracBlockOf(st.fracId);
  if (locked) {
    codesSeen.add(locked.isLow ? "locked low junk" : "locked high junk");
    if (!kfrac) claim(locked.side, locked.isLow);
  } else if (lockedPool) {
    codesSeen.add(
      lockedPool.kind % 2 ? "locked pool blocker" : "locked pool target",
    );
    if (!counts[lockedPool.poolIdx]?.[POOL_KINDS[lockedPool.kind]])
      fail("locked modifier is not on the item");
  } else if (shutOut >= 0) {
    codesSeen.add("locked blocker");
    if (!blocks(shutOut) || ctx.lockEnds[shutOut])
      fail("locked modifier is not on the item");
  } else if (st.fracId === FRAC_DEAD) {
    codesSeen.add("locked dead");
  } else if (st.fracId !== -1) {
    codesSeen.add("locked target");
    if (!holds(st.fracId)) fail("locked modifier is not on the item");
  }
  if (kfrac) {
    codesSeen.add("kfrac");
    const k = ctx.known[kfrac - 1];
    if (
      !(known & (1 << (kfrac - 1))) ||
      locked?.side !== k.mod.side ||
      locked.isLow !== k.isLow
    )
      fail("kfrac is not the locked modifier");
  }

  const craftedPool = craftedPoolOf(st.craftedId);
  if (st.craftedId === CRAFTED_JUNK) {
    codesSeen.add("crafted junk");
    const pooled = ctx.craftedPoolBlocker;
    const isBlocker =
      (ctx.craftedBlocks >= 0 && blocks(ctx.craftedBlocks) > 0) ||
      (pooled !== null && counts[pooled.poolIdx][pooled.count] > 0);
    if (!isBlocker && !own.some((k) => k.crafted))
      fail("crafted modifier is gone from the item");
  } else if (craftedPool) {
    codesSeen.add("crafted pool target");
    if (!counts[craftedPool.poolIdx]?.[POOL_KINDS[craftedPool.slot * 2]])
      fail("crafted modifier is gone from the item");
  } else if (st.craftedId !== -1) {
    codesSeen.add("crafted target");
    if (!holds(st.craftedId)) fail("crafted target is not held");
  }

  const abyss = desJunkOf(st.desSlot);
  const abyssPool = desPoolJunkOf(st.desSlot);
  const abyssHit = desPoolHitOf(st.desSlot);
  if (abyss) {
    codesSeen.add("abyss junk");
    claim(abyss.side, abyss.isLow);
    if (abyss.jams >= 0 && holds(abyss.jams))
      fail("abyss junk shares a group with a held target");
  } else if (abyssPool) {
    codesSeen.add("abyss junk in a pool");
    claim("S", abyssPool.isLow);
  } else if (abyssHit) {
    codesSeen.add("abyss slot holds a pool target");
    if (!counts[abyssHit.poolIdx]?.[POOL_KINDS[abyssHit.slot * 2]])
      fail("abyss slot names a target that is not held");
  } else if (st.desSlot === DES_PLAIN_TARGET) {
    codesSeen.add("abyss slot holds a plain target");
    if (ctx.desPlainTarget < 0 || !holds(ctx.desPlainTarget))
      fail("abyss slot names a target that is not held");
  } else if (st.desSlot !== 0) {
    codesSeen.add("abyss slot holds an abyss target");
    const side = st.desSlot === 1 ? "P" : "S";
    if (
      !ctx.targets.some(
        (t) => t.isDesecrated && t.side === side && holds(t.idx),
      )
    )
      fail("abyss slot names a target that is not held");
  }
  if (Math.min(free.P.low, free.P.high, free.S.low, free.S.high) < 0)
    fail("codes name more junk than is on the item");
}

function checkGraphInvariants(graph: MdpGraph, label: string): void {
  const n = graph.numStates;
  const { ctx } = graph;
  const { goal, ownStart, canRestart } = ctx;
  expect(n, `${label}: graph must be non-empty`).toBeGreaterThan(0);
  expect(graph.keyToId.size, `${label}: duplicate state keys detected`).toBe(n);
  expect(graph.stateKeys.length, `${label}: stateKeys length mismatch`).toBe(n);
  expect(
    graph.actionsByState.length,
    `${label}: actionsByState length mismatch`,
  ).toBe(n);
  expect(graph.probErrorCount, `${label}: probErrorCount must be 0`).toBe(0);
  // The solver sizes its arrays by this, and writes past the end of one are lost without an error.
  const transitions = graph.actionsByState.reduce(
    (sum, acts) => sum + acts.reduce((k, a) => k + a.targets.length, 0),
    0,
  );
  expect(graph.numTransitions, `${label}: numTransitions`).toBe(transitions);

  // State 0 is the start: the player's own item, or else a fresh base.
  const ownIds = goal.magicStart?.modIds ?? goal.rareStart?.modIds;
  expect(graph.stateKeys[0], `${label}: state 0 must be the start`).toBe(
    stateKeyC(ownStart?.state ?? startStateC()),
  );
  expect(graph.states[0].rarity, `${label}: rarity of the start`).toBe(
    goal.rareStart ? 2 : goal.magicStart ? 1 : 0,
  );
  expect(
    ownStart?.mods.map((m) => m.id),
    `${label}: modifiers of the start`,
  ).toEqual(ownIds);
  const onStart = getStateCountsC(graph.states[0], ctx.targets);
  const startMods = (side: "P" | "S") =>
    ownStart?.mods.filter((m) => m.side === side).length ?? 0;
  expect([onStart.p, onStart.s], `${label}: modifiers on state 0`).toEqual([
    startMods("P"),
    startMods("S"),
  ]);

  const fieldsSeen = new Set<string>();
  for (let s = 0; s < n; s++) {
    const key = graph.stateKeys[s];
    ok(
      graph.keyToId.get(key) === s,
      () => `${label}: keyToId mismatch at state ${s}`,
    );
    const st = graph.states[s];
    const { p, s: suffixes } = getStateCountsC(st, graph.ctx.targets);
    const [roomP, roomS] =
      st.rarity === 2
        ? [graph.ctx.maxP, graph.ctx.maxS]
        : st.rarity === 1
          ? [graph.ctx.profile.magicLimits.P, graph.ctx.profile.magicLimits.S]
          : [0, 0];
    ok(
      p <= roomP &&
        suffixes <= roomS &&
        Math.min(st.lowP, st.highP, st.lowS, st.highS) >= 0,
      () => `${label}: impossible modifier counts in ${key}`,
    );

    checkCodes(st, ctx, (what) => {
      throw new Error(`${label}: ${what} in ${key}`);
    });
    // A field that is missing from the key merges items that behave differently.
    for (const [field, value] of Object.entries(st)) {
      if (!value || st.rarity === 0 || fieldsSeen.has(field)) continue;
      fieldsSeen.add(field);
      ok(
        stateKeyC({ ...st, [field]: value + 1 }) !== key,
        () => `${label}: ${field} is not part of the state key`,
      );
    }
    ok(
      (graph.isGoal[s] === 1) === isDone(st, ctx),
      () => `${label}: wrong goal flag on ${key}`,
    );

    const acts = graph.actionsByState[s];
    if (graph.isGoal[s]) {
      ok(
        acts.length === 0,
        () => `${label}: goal state ${s} must have no actions`,
      );
      continue;
    }
    ok(
      acts.length > 0,
      () =>
        `${label}: non-goal state ${s} (${key}) must have at least one action`,
    );
    const restarts = acts.filter((a) => a.isRestart).length;
    ok(
      restarts === (canRestart && s !== 0 ? 1 : 0),
      () => `${label}: ${restarts} restarts at state ${s} (${key})`,
    );
    for (const act of acts) {
      ok(
        act.targets.length > 0 && act.targets.length === act.probs.length,
        () => `${label}: action ${act.name} at state ${s} has bad targets`,
      );
      if (act.isRestart) {
        ok(
          act.targets.length === 1 && act.targets[0] === 0,
          () => `${label}: restart at state ${s} must lead to the start`,
        );
        continue;
      }
      let sum = 0;
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        const p = act.probs[i];
        ok(
          Number.isInteger(t) && t >= 0 && t < n,
          () => `${label}: dangling target ${t} at state ${s}`,
        );
        ok(
          Number.isFinite(p) && p >= 0,
          () => `${label}: invalid prob ${p} in ${act.name} at state ${s}`,
        );
        ok(
          st.fracId === -1 ||
            (graph.states[t].fracId === st.fracId &&
              (graph.states[t].kfrac ?? 0) === (st.kfrac ?? 0)),
          () =>
            `${label}: ${act.name} changes the locked modifier of ${key}, giving ${graph.stateKeys[t]}`,
        );
        sum += p;
      }
      ok(
        Math.abs(sum - 1) <= 1e-6,
        () => `${label}: probs sum to ${sum} in ${act.name} at state ${s}`,
      );
    }
  }
}

/** Who pays for a base: a fresh one on first use, and the next of the player's own items on each restart. */
function checkPrices(
  graph: MdpGraph,
  moneyOf: ActionCostFn,
  costOf: ActionCostFn,
  label: string,
): void {
  const { ctx } = graph;
  const { prices, basePrice = 0, timeValue = 0 } = ctx.goal.costModel!;
  const base = ctx.pool.runes.reduce(
    (sum, r) => sum + prices[r.name],
    basePrice,
  );
  const close = (a: number, b: number) =>
    Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  graph.actionsByState.forEach((acts, s) =>
    acts.forEach((act, a) => {
      const paysBase = act.isRestart
        ? ctx.ownStart !== null
        : ctx.ownStart === null && s === 0;
      const items =
        act.isRestart || act.name === "NEW_MAGIC_BASE"
          ? []
          : actionMaterials(act.name, graph.states[s], ctx);
      const money = items.reduce(
        (sum, m) => sum + prices[m.name],
        paysBase ? base : 0,
      );
      ok(
        close(moneyOf(s, a), money),
        () =>
          `${label}: ${act.name} at state ${s} costs ${moneyOf(s, a)}, not ${money}`,
      );
      const hours = hoursOf(
        act.isRestart ? 0 : 1,
        paysBase ? 1 : 0,
        isReforgeAction(act.name) ? 1 : 0,
      );
      ok(
        close(costOf(s, a), money + timeValue * hours),
        () => `${label}: time of ${act.name} at state ${s}`,
      );
    }),
  );
}

const ONE_USE: ActionCostFn = () => 1;
const NOTHING: ActionCostFn = () => 0;

/** `costOf` is what the policy minimizes and `moneyOf` the part that is money; without them it counts uses. */
function checkSolutionInvariants(
  graph: MdpGraph,
  sol: SolverSolution,
  label: string,
  {
    penalty = 0,
    costOf,
    moneyOf,
  }: { penalty?: number; costOf?: ActionCostFn; moneyOf?: ActionCostFn } = {},
): void {
  const n = graph.numStates;
  expect(sol.nanCount, `${label}: solver produced NaN/negative values`).toBe(0);
  expect(
    Number.isFinite(sol.expectedSteps) && sol.expectedSteps >= 0,
    `${label}: bad expectedSteps`,
  ).toBe(true);
  expect(
    Number.isFinite(sol.expectedRestarts) && sol.expectedRestarts >= 0,
    `${label}: bad expectedRestarts`,
  ).toBe(true);
  if (!graph.ctx.canRestart)
    expect(
      sol.expectedRestarts,
      `${label}: nothing to restart with`,
    ).toBeLessThan(1e-6);

  expect(
    sol.converged,
    `${label}: policy not proven near the best (gap ${sol.gap})`,
  ).toBe(true);

  const rv = sol.objective + sol.restartPenalty;
  const bellmanTol = Math.max(1e-2, 1e-3 * Math.abs(rv));
  const stepTol = Math.max(1e-2, 1e-3 * sol.expectedSteps);
  expect(
    Math.abs(sol.stepV[0] - sol.expectedSteps),
    `${label}: stepV of the start`,
  ).toBeLessThanOrEqual(stepTol);
  if (moneyOf)
    expect(
      sol.costV[0] / sol.expectedCost,
      `${label}: costV of the start`,
    ).toBeCloseTo(1, 6);

  /** One way to count what the policy takes: each value is the cost of its action plus the values it leads to. */
  const follow = (
    name: string,
    values: Float64Array,
    cost: ActionCostFn,
    restart: ActionCostFn,
    extra = 0,
  ) => {
    let unit = Infinity;
    for (let s = 0; s < n; s++) {
      graph.actionsByState[s].forEach((act, a) => {
        const c = act.isRestart ? restart(s, a) : cost(s, a);
        if (c > 0 && c < unit) unit = c;
      });
    }
    return (s: number, a: number) => {
      const act = graph.actionsByState[s][a];
      let want = act.isRestart ? extra + restart(s, a) + values[0] : cost(s, a);
      let stay = 0;
      if (!act.isRestart)
        act.targets.forEach((t, i) =>
          t === s ? (stay += act.probs[i]) : (want += act.probs[i] * values[t]),
        );
      // The solver stops when no state is off by more than 1e-4 of its own action.
      const tol =
        1e-3 * Math.max(unit, act.isRestart ? 0 : cost(s, a)) +
        1e-9 * Math.abs(values[s]);
      ok(
        Math.abs(want - (1 - stay) * values[s]) <= tol,
        () =>
          `${label}: ${name} does not follow the policy at state ${s} (${graph.stateKeys[s]}, ${act.name}): ${values[s]}, not ${want / (1 - stay)}`,
      );
    };
  };
  const checks = [
    follow("V", sol.V, costOf ?? ONE_USE, costOf ?? NOTHING, penalty),
    // Uses only: a restart is none, and neither a penalty nor a price belongs here.
    follow("stepV", sol.stepV, ONE_USE, NOTHING),
    ...(moneyOf ? [follow("costV", sol.costV, moneyOf, moneyOf)] : []),
  ];

  // Reverse BFS on the policy-induced graph to prove every non-goal state reaches GOAL or a restart action.
  const rev: number[][] = Array.from({ length: n }, () => []);
  const reached = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let s = 0; s < n; s++) {
    ok(
      Number.isFinite(sol.stepV[s]) && sol.stepV[s] >= -1e-4,
      () => `${label}: invalid stepV at state ${s}`,
    );
    if (graph.isGoal[s]) {
      ok(
        sol.V[s] === 0 && sol.stepV[s] === 0 && sol.costV[s] === 0,
        () => `${label}: goal state ${s} must cost nothing`,
      );
      reached[s] = 1;
      queue[tail++] = s;
      continue;
    }
    const pIdx = sol.policy[s];
    const acts = graph.actionsByState[s];
    ok(
      pIdx >= 0 && pIdx < acts.length,
      () => `${label}: invalid policy index ${pIdx} at state ${s}`,
    );
    const chosen = acts[pIdx];
    if (chosen.isRestart) {
      reached[s] = 1;
      queue[tail++] = s;
    } else {
      for (let i = 0; i < chosen.targets.length; i++) {
        const t = chosen.targets[i];
        if (t !== s) rev[t].push(s);
      }
    }

    for (const check of checks) check(s, pIdx);

    const chosenQ = actionQValue(graph, s, pIdx, sol.V, rv, costOf?.(s, pIdx));
    for (let a = 0; a < acts.length; a++) {
      if (a === pIdx) continue;
      const altQ = actionQValue(graph, s, a, sol.V, rv, costOf?.(s, a));
      ok(
        altQ + bellmanTol >= chosenQ,
        () =>
          `${label}: Bellman violation at state ${s}: chosen=${chosen.name} (${chosenQ.toFixed(4)}) > alt=${acts[a].name} (${altQ.toFixed(4)})`,
      );
    }
  }

  while (head < tail) {
    const u = queue[head++];
    for (const prev of rev[u]) {
      if (!reached[prev]) {
        reached[prev] = 1;
        queue[tail++] = prev;
      }
    }
  }

  for (let s = 0; s < n; s++) {
    ok(
      reached[s] === 1,
      () =>
        `${label}: closed non-goal/non-restart policy cycle containing state ${s}`,
    );
  }
}

function buildGeneratedGoals(): CraftingGoal[] {
  const bowBaseId =
    dataset.bases.find(
      (b) => b.itemClass === "Bow" && b.properties?.physMax !== 0,
    )?.id ?? dataset.bases[0].id;
  const swordBaseId =
    dataset.bases.find(
      (b) =>
        b.id ===
        "Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16",
    )?.id ??
    dataset.bases.find((b) => b.itemClass === "Two Hand Sword")?.id ??
    dataset.bases[0].id;
  const configs: Array<{
    id: string;
    baseId: string;
    ilvl: number;
    targetCount: number;
    mechs: CraftingGoal["enabledMechanisms"];
    tier: CurrencyTier;
    /** Accept tiers from this level up instead of only the best one, so an essence can grant the target. */
    minReq?: number;
  }> = [
    {
      id: "bow_ilvl82_all_perfect_2t",
      baseId: bowBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: ALL_MECHANISMS_ENABLED,
      tier: "perfect",
    },
    {
      id: "sword_ilvl82_no_fracture_normal_2t",
      baseId: swordBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: { ...ALL_MECHANISMS_ENABLED, fracture: false },
      tier: "normal",
    },
    {
      id: "sword_ilvl65_no_abyss_greater_2t",
      baseId: swordBaseId,
      ilvl: 65,
      targetCount: 2,
      mechs: { ...ALL_MECHANISMS_ENABLED, desecration: false },
      tier: "greater",
    },
    {
      id: "bow_ilvl75_essences_only_1t",
      baseId: bowBaseId,
      ilvl: 75,
      targetCount: 1,
      minReq: 46,
      mechs: {
        essences: true,
        omens: false,
        fracture: false,
        desecration: false,
        forgemark: false,
        bloodmark: false,
      },
      tier: "normal",
    },
    {
      id: "bow_ilvl60_forgemark_normal",
      baseId: bowBaseId,
      ilvl: 60,
      targetCount: 2,
      mechs: {
        essences: false,
        omens: false,
        fracture: false,
        desecration: false,
        forgemark: true,
        bloodmark: false,
      },
      tier: "normal",
    },
    {
      id: "bow_ilvl82_forgemark_perfect",
      baseId: bowBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: {
        essences: false,
        omens: true,
        fracture: false,
        desecration: false,
        forgemark: true,
        bloodmark: false,
      },
      tier: "perfect",
    },
    {
      id: "sword_ilvl82_all_perfect_1p1s",
      baseId: swordBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: ALL_MECHANISMS_ENABLED,
      tier: "perfect",
    },
  ];

  const goals: CraftingGoal[] = [];
  for (const cfg of configs) {
    const base = dataset.bases.find((b) => b.id === cfg.baseId);
    if (!base) continue;
    const pool = resolveWeaponPool(
      dataset,
      cfg.baseId,
      cfg.ilvl,
      DEFAULT_COMMUNITY_OVERLAY,
    );
    const seenGroups = new Set<string>();
    const picked: CraftingGoal["targets"][number][] = [];
    const candidates = [...pool.prefixes, ...pool.suffixes];
    for (const mod of candidates) {
      if (seenGroups.has(mod.primaryGroup)) continue;
      if (
        cfg.id.endsWith("1p1s") &&
        picked.length === 1 &&
        mod.side === picked[0].side
      )
        continue;
      seenGroups.add(mod.primaryGroup);
      picked.push({
        id: mod.primaryGroup,
        label: mod.primaryGroup,
        side: mod.side,
        group: mod.primaryGroup,
        minReq: cfg.minReq ?? Math.min(mod.requiredLevel, cfg.ilvl),
        isDesecrated: false,
        isEssenceOnly: false,
      });
      if (picked.length >= cfg.targetCount) break;
    }
    if (picked.length === 0) continue;
    goals.push({
      id: cfg.id,
      title: cfg.id,
      description: "generated invariant check goal",
      baseId: cfg.baseId,
      ilvl: cfg.ilvl,
      targets: picked,
      enabledMechanisms: cfg.mechs,
      restartPenalty: 0,
      maxOrbTier: cfg.tier,
    });
  }

  const bowPool = resolveWeaponPool(
    dataset,
    bowBaseId,
    82,
    DEFAULT_COMMUNITY_OVERLAY,
  );
  const targetOf = (
    mod: ResolvedMod,
    isDesecrated = false,
  ): CraftingGoal["targets"][number] => ({
    id: mod.id,
    label: mod.id,
    side: mod.side,
    group: mod.primaryGroup,
    minReq: mod.requiredLevel,
    isDesecrated,
    isEssenceOnly: false,
  });
  const clash = (a: ResolvedMod, b: ResolvedMod) =>
    a.groups.some((g) => b.groups.includes(g));
  const lowP = bowPool.prefixes.find((lo) =>
    bowPool.prefixes.some(
      (hi) =>
        hi.primaryGroup === lo.primaryGroup &&
        hi.requiredLevel > lo.requiredLevel,
    ),
  )!;
  const highP = bowPool.prefixes
    .filter((m) => m.primaryGroup === lowP.primaryGroup)
    .reduce((a, b) => (b.requiredLevel > a.requiredLevel ? b : a));
  const suffix = bowPool.suffixes.find((m) => !clash(m, lowP))!;
  const junkS = bowPool.suffixes.find(
    (m) => !clash(m, lowP) && !clash(m, suffix),
  )!;
  const abyssS = bowPool.desecratedSuffixes.find(
    (m) => !clash(m, lowP) && !clash(m, suffix),
  )!;
  const abyssP = bowPool.desecratedPrefixes.find(
    (m) => lichOfModId(m.id) && !clash(m, lowP),
  )!;
  const perfectS = bowPool.essenceMods.find(
    (m) => m.side === "S" && !clash(m, lowP),
  )!;
  // Jewels hold two modifiers a side instead of three, and their abyss modifiers count as low-level.
  const jewelBaseId = dataset.bases.find((b) => b.itemClass === "Jewel")!.id;
  const jewelPool = resolveWeaponPool(
    dataset,
    jewelBaseId,
    82,
    DEFAULT_COMMUNITY_OVERLAY,
  );
  const jewelP = jewelPool.prefixes[0];
  const jewelAbyss = [
    ...jewelPool.desecratedSuffixes,
    ...jewelPool.desecratedPrefixes,
  ].find((m) => !clash(m, jewelP))!;
  const duskBaseId = "Metadata/Items/Rings/FourRingLake1";
  const duskPool = resolveWeaponPool(
    dataset,
    duskBaseId,
    82,
    DEFAULT_COMMUNITY_OVERLAY,
  );
  const duskPrefixes: ResolvedMod[] = [];
  for (const p of duskPool.prefixes) {
    if (duskPrefixes.every((x) => !clash(x, p))) duskPrefixes.push(p);
    if (duskPrefixes.length === 2) break;
  }
  const absentBaseId = "Metadata/Items/Amulets/FourAmuletB1c";
  const absentPool = resolveWeaponPool(
    dataset,
    absentBaseId,
    82,
    DEFAULT_COMMUNITY_OVERLAY,
  );

  const ring = "Metadata/Items/Rings/FourRing5";
  const rolled = (
    group: string,
    side: "P" | "S",
    minReq: number,
  ): CraftingGoal["targets"][number] => ({
    id: group,
    label: group,
    side,
    group,
    minReq,
    isDesecrated: false,
  });
  const anyRes = (count: number): CraftingGoal["targets"][number] => ({
    ...rolled("FireResistance", "S", 60),
    pool: { id: "any_res", count, includeChaos: true },
  });
  const ringPool = resolveWeaponPool(
    dataset,
    ring,
    82,
    DEFAULT_COMMUNITY_OVERLAY,
  );
  const ringEssence = ringPool.essenceMods.find((m) => m.side === "P")!;
  const isPooled = (m: ResolvedMod) =>
    m.groups.some((g) =>
      /Resistance$|^(Strength|Dexterity|Intelligence)$/.test(g),
    );
  const ringAbyss = ringPool.desecratedSuffixes.find((m) => !isPooled(m))!;
  const mind = {
    ...targetOf(ringEssence),
    modId: ringEssence.id,
    isEssenceOnly: true,
  };
  const extra: (Pick<CraftingGoal, "id" | "targets"> &
    Partial<CraftingGoal>)[] = [
    // Sources only the engine's crafted slot tracks, which needs a perfect essence target.
    {
      id: "ring_rare_crafted_junk",
      baseId: ring,
      targets: [mind, rolled("FireResistance", "S", 60)],
      rareStart: {
        modIds: ["FireResist7", "Dexterity1", "IncreasedLife1"],
        crafted: "Dexterity1",
      },
    },
    {
      id: "ring_rare_crafted_blocker",
      baseId: ring,
      targets: [mind, rolled("FireResistance", "S", 60)],
      rareStart: {
        modIds: ["FireResist4", "Dexterity1", "IncreasedLife1"],
        crafted: "FireResist4",
      },
    },
    {
      id: "ring_rare_crafted_pool_blocker",
      baseId: ring,
      targets: [mind, anyRes(1)],
      rareStart: {
        modIds: ["FireResist4", "Dexterity1", "IncreasedLife1"],
        crafted: "FireResist4",
      },
    },
    // Two blockers of one kind, and only one of them holds the crafted slot.
    {
      id: "ring_rare_crafted_pool_blockers",
      baseId: ring,
      targets: [mind, anyRes(1)],
      rareStart: {
        modIds: ["FireResist4", "ColdResist3", "IncreasedLife1"],
        crafted: "FireResist4",
      },
    },
    {
      id: "ring_any_res_perfect_essence",
      baseId: ring,
      targets: [mind, anyRes(1)],
    },
    {
      id: "ring_rare_any_res_desecrated",
      baseId: ring,
      targets: [mind, anyRes(2)],
      rareStart: {
        modIds: ["FireResist7", "ColdResist3", "IncreasedLife1"],
        desecrated: "FireResist7",
      },
    },
    {
      id: "ring_two_pools_abyss_target",
      baseId: ring,
      targets: [
        anyRes(1),
        { ...rolled("Strength", "S", 45), pool: { id: "any_attr", count: 1 } },
        targetOf(ringAbyss, true),
      ],
      enabledMechanisms: {
        ...ALL_MECHANISMS_ENABLED,
        essences: false,
        forgemark: false,
      },
      disabledCurrencies: ["omen_whittling"],
      maxOrbTier: "normal",
    },
    {
      id: "ring_spare_candidates",
      baseId: ring,
      targets: [
        rolled("IncreasedLife", "P", 46),
        rolled("ItemFoundRarityIncreasePrefix", "P", 29),
        rolled("FireResistance", "S", 60),
        rolled("ColdResistance", "S", 60),
      ],
      need: { P: 1, S: 1 },
    },
    ...RARE_GOALS.filter(({ name }) => name !== "crafted target").map(
      ({ name, goal }) => ({ ...goal, id: `rare: ${name}` }),
    ),

    {
      id: "bow_ilvl82_magic_fallback",
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, suffix.id] },
    },
    {
      id: "bow_ilvl82_magic_target_and_junk",
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, junkS.id] },
    },
    {
      // The prefix on the item is a lower tier of the wanted one, so it blocks its own target.
      id: "bow_ilvl82_magic_blocker_and_target",
      targets: [targetOf(highP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, suffix.id] },
    },
    {
      id: "bow_ilvl82_abyss_target",
      targets: [targetOf(lowP), targetOf(abyssS, true)],
    },
    {
      id: "bow_ilvl82_magic_abyss_target",
      targets: [targetOf(lowP), targetOf(abyssS, true)],
      magicStart: { modIds: [lowP.id, junkS.id] },
    },
    {
      id: "bow_ilvl82_abyss_prefix_target",
      targets: [targetOf(lowP), targetOf(abyssP, true)],
    },
    {
      id: "bow_ilvl82_perfect_essence",
      targets: [
        targetOf(lowP),
        { ...targetOf(perfectS), modId: perfectS.id, isEssenceOnly: true },
      ],
    },
    {
      id: "jewel_ilvl82_abyss_target",
      baseId: jewelBaseId,
      targets: [targetOf(jewelP), targetOf(jewelAbyss, true)],
    },
    {
      id: "dusk_ring_ilvl82_shifted_limits",
      baseId: duskBaseId,
      targets: ["ColdDamage", "FireDamage", "LightningDamage"]
        .map((g) => ({
          id: g,
          label: g,
          side: "P" as const,
          group: g,
          minReq: 45,
          isDesecrated: false,
          isEssenceOnly: false,
        }))
        .concat([
          {
            id: "ColdResistance",
            label: "ColdResistance",
            side: "S" as const,
            group: "ColdResistance",
            minReq: 45,
            isDesecrated: false,
            isEssenceOnly: false,
          },
        ]),
    },
    {
      id: "dusk_ring_ilvl82_magic_2p0s",
      baseId: duskBaseId,
      targets: [
        targetOf(duskPrefixes[0]),
        {
          id: "ColdResistance",
          label: "ColdResistance",
          side: "S" as const,
          group: "ColdResistance",
          minReq: 45,
          isDesecrated: false,
          isEssenceOnly: false,
        },
      ],
      magicStart: { modIds: duskPrefixes.map((p) => p.id) },
    },
    {
      id: "absent_amulet_ilvl82_0_0_magic",
      baseId: absentBaseId,
      targets: [
        targetOf(absentPool.prefixes[0]),
        targetOf(absentPool.suffixes[0]),
      ],
    },
    {
      id: "bow_ilvl82_greater_exalt_3p",
      targets: bowPool.prefixes.reduce<CraftingGoal["targets"][number][]>(
        (acc, m) => {
          if (acc.length < 3 && !acc.some((x) => x.group === m.primaryGroup))
            acc.push(targetOf(m));
          return acc;
        },
        [],
      ),
    },
    {
      id: "bow_ilvl82_bloodmark_komaki",
      targets: [
        targetOf(lowP),
        {
          id: "ConquerorsBowPoisonOnHit1",
          label: "ConquerorsBowPoisonOnHit1",
          side: "S",
          group: "PoisonOnHit",
          modId: "ConquerorsBowPoisonOnHit1",
          minReq: 65,
          isDesecrated: false,
          isBloodmarked: true,
        },
      ],
    },
    {
      id: "kolr_serle_gloves_4s",
      baseId: "Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame",
      runes: ["kolr", "serle"],
      targets: [
        {
          id: "proj",
          label: "MarksmanInfluenceProjectileSkills2",
          side: "S",
          group: "IncreaseSocketedGemLevel",
          modIds: ["MarksmanInfluenceProjectileSkills2"],
          minReq: 65,
          isDesecrated: false,
        },
        {
          id: "fire",
          label: "FireResistance",
          side: "S",
          group: "FireResistance",
          minReq: 71,
          isDesecrated: false,
        },
        {
          id: "cold",
          label: "ColdResistance",
          side: "S",
          group: "ColdResistance",
          minReq: 71,
          isDesecrated: false,
        },
        {
          id: "as",
          label: "IncreasedAttackSpeed",
          side: "S",
          group: "IncreasedAttackSpeed",
          minReq: 60,
          isDesecrated: false,
        },
      ],
    },
    {
      id: "serle_gloves_hybrid_attr_abyss",
      baseId: "Metadata/Items/Armours/Gloves/FourGlovesDexInt2Endgame",
      runes: ["serle"],
      targets: [
        {
          id: "dexint",
          label: "Dex+Int Abyss",
          side: "S",
          group: "Dexterity",
          modId: "AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence",
          minReq: 65,
          isDesecrated: true,
        },
        {
          id: "attrreq",
          label: "LocalAttributeRequirements",
          side: "S",
          group: "LocalAttributeRequirements",
          minReq: 60,
          isDesecrated: false,
        },
      ],
    },
  ];
  for (const goal of extra) {
    goals.push({
      baseId: bowBaseId,
      ilvl: 82,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      maxOrbTier: "perfect",
      ...goal,
      title: goal.id,
      description: "generated invariant check goal",
      restartPenalty: 0,
    });
  }
  return goals;
}

const contextOf = (goal: CraftingGoal) =>
  resolveGoalContext(
    resolveWeaponPool(
      dataset,
      goal.baseId,
      goal.ilvl,
      DEFAULT_COMMUNITY_OVERLAY,
      goal.runes,
    ),
    goal,
  );
const graphOf = (goal: CraftingGoal) => buildMdpGraph(contextOf(goal));

describe("MDP graph and solver invariants", () => {
  const goals = buildGeneratedGoals();
  const goalOf = (id: string) => goals.find((g) => g.id === id)!;
  it("generates every goal configuration", () => {
    expect(goals.length).toBe(39);
  });

  it("starts from every kind of item", () => {
    const start = (id: string) => {
      const { ownStart, canRestart } = contextOf(goalOf(id));
      const {
        rarity,
        mask,
        blk,
        lowP,
        highP,
        lowS,
        highS,
        fracId,
        desSlot,
        craftedId,
        known,
        kfrac,
      } = ownStart!.state;
      return {
        canRestart,
        rarity,
        mask,
        blk,
        junkP: lowP + highP,
        junkS: lowS + highS,
        fracId,
        desSlot,
        craftedId,
        known,
        kfrac,
      };
    };
    const magic = {
      canRestart: true,
      rarity: 1,
      mask: 0,
      blk: 0,
      junkP: 0,
      junkS: 0,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    };
    expect(start("bow_ilvl82_magic_fallback")).toEqual({
      ...magic,
      mask: 0b11,
    });
    expect(start("bow_ilvl82_magic_target_and_junk")).toEqual({
      ...magic,
      mask: 0b01,
      junkS: 1,
    });
    expect(start("bow_ilvl82_magic_blocker_and_target")).toEqual({
      ...magic,
      mask: 0b10,
      blk: 0b01,
      junkP: 1,
    });
    const rare = {
      ...magic,
      rarity: 2,
      mask: 1,
      junkP: 2,
      junkS: 2,
      known: 0b1111,
      kfrac: 0,
    };
    expect(start("rare: plain junk")).toEqual(rare);
    expect(start("rare: locked junk")).toEqual({
      ...rare,
      fracId: 101,
      kfrac: 3,
    });
    expect(start("rare: desecrated and crafted junk")).toMatchObject({
      known: 0b111,
      desSlot: 3,
    });
    expect(start("ring_rare_crafted_junk")).toMatchObject({
      mask: 0b10,
      craftedId: CRAFTED_JUNK,
      known: 0b11,
    });
    // Nothing replaces an item of a Rare-only base or one that keeps a modifier which cannot be added.
    for (const { id, rareStart } of goals.filter((g) => g.rareStart)) {
      expect(start(id).canRestart, `${id} ${rareStart!.modIds}`).toBe(
        !/Rare-only|kept/.test(id),
      );
    }
  });

  const steps = new Map<string, ReadonlySet<string>>();
  for (const goal of goals) {
    it(`invariants hold for ${goal.id}`, () => {
      const graph = graphOf(goal);
      steps.set(goal.id, stepsOf(graph));
      checkGraphInvariants(graph, goal.id);
      // Without a penalty V and stepV are the same numbers, so also solve with one.
      for (const penalty of [0, 25]) {
        checkSolutionInvariants(
          graph,
          solveMdp(graph, { restartPenalty: penalty }),
          `${goal.id} (penalty ${penalty})`,
          { penalty },
        );
      }
    });
  }

  // One goal for each way a base is paid for: fresh with runes, fresh Magic, own Magic with a rune, own Rare, never.
  for (const [id, more] of [
    ["kolr_serle_gloves_4s", {}],
    ["jewel_ilvl82_abyss_target", {}],
    ["bow_ilvl82_magic_target_and_junk", { runes: ["serle"] }],
    ["rare: locked junk", {}],
    ["rare: Rare-only base with locked junk", {}],
    ["ring_spare_candidates", {}],
  ] as const) {
    it(`invariants hold for ${id} when it minimizes money and time`, () => {
      const graph = graphOf({
        ...goalOf(id),
        ...more,
        costModel: costModelFor("balanced", snapshot, 7),
      });
      const moneyOf = buildActionCostFn(graph, graph.ctx.goal.costModel);
      const costOf = withTime(graph, moneyOf, graph.ctx.goal.costModel!);
      checkGraphInvariants(graph, id);
      checkPrices(graph, moneyOf, costOf, id);
      const sol = solvePolicy(graph);
      expect(sol.mode).toBe("cost");
      checkSolutionInvariants(graph, sol, `${id} (cost)`, { costOf, moneyOf });
    });
  }

  // A goal that never offers a step says nothing about it, and a data sync can silently make that happen.
  it("covers every step the engine can offer and every kind of state code", () => {
    const covered = new Set([...steps.values()].flatMap((names) => [...names]));
    expect(STEP_IDS.filter((id) => !covered.has(id))).toEqual([]);
    expect(steps.get("bow_ilvl75_essences_only_1t")).toContain("ESSENCE_REGAL");
    expect(steps.get("jewel_ilvl82_abyss_target")).toContain(
      "DESECRATE_DEXTRAL",
    );
    expect(steps.get("jewel_ilvl82_abyss_target")).toContain("NEW_MAGIC_BASE");
    expect(steps.get("bow_ilvl82_magic_abyss_target")).toContain(
      "DESECRATE_DEXTRAL",
    );
    expect([...codesSeen].sort()).toEqual([
      "abyss junk",
      "abyss junk in a pool",
      "abyss slot holds a plain target",
      "abyss slot holds a pool target",
      "abyss slot holds an abyss target",
      "blk2",
      "crafted junk",
      "crafted pool target",
      "crafted target",
      "kfrac",
      "known",
      "locked blocker",
      "locked dead",
      "locked high junk",
      "locked low junk",
      "locked pool blocker",
      "locked pool target",
      "locked target",
      "target of pool 0",
      "target of pool 1",
    ]);
  });

  const actionsOf = (graph: MdpGraph) =>
    new Set(graph.actionsByState.flatMap((acts) => acts.map((a) => a.name)));
  for (const id of [
    "bow_ilvl82_perfect_essence",
    "bow_ilvl82_bloodmark_komaki",
    "jewel_ilvl82_abyss_target",
    "bow_ilvl82_magic_target_and_junk",
    "rare: Rare-only base with locked junk",
  ]) {
    it(`invariants hold for ${id} with any one currency turned off`, () => {
      const goal = goalOf(id);
      const all = actionsOf(graphOf(goal)).size;
      const broken: string[] = [];
      let checked = 0;
      for (const { id: off } of CURRENCY_TOGGLES) {
        const label = `${id} without ${off}`;
        try {
          const graph = graphOf({ ...goal, disabledCurrencies: [off] });
          // Skip a currency this item never uses, and plans stagedSolve.ts reports as `unreachable` without solving.
          if (actionsOf(graph).size === all || !graph.isGoal.includes(1))
            continue;
          checked++;
          checkGraphInvariants(graph, label);
          checkSolutionInvariants(graph, solveMdp(graph), label);
        } catch (e) {
          broken.push(e instanceof Error ? e.message : String(e));
        }
      }
      expect(checked).toBeGreaterThan(10);
      expect(broken).toEqual([]);
    });
  }
});
