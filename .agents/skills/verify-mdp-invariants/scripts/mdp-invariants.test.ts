import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../../../../src/data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  type CraftingGoal,
  type CurrencyTier,
  lichOfModId,
  type ResolvedMod,
} from '../../../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../../../src/data/weightOverlay';
import { CURRENCY_TOGGLES, parseAction, STEP_IDS } from '../../../../src/rules/mechanicsRegistry';
import { desJunkOf, FRAC_DEAD, fracJunkOf, getStateCountsC, resolveGoalContext, stateKeyC } from '../../../../src/rules/transitionEngine';
import { actionQValue, solveMdp, type SolverSolution } from '../../../../src/solver/howardSolver';
import { buildMdpGraph, type MdpGraph } from '../../../../src/solver/mdpGraph';

const dataset = parseWeaponDataset(
  JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8'))
);

/** `expect` builds its message even when it holds, which is most of the run time over this many states. */
function ok(cond: boolean, message: () => string): void {
  if (!cond) throw new Error(message());
}

const stepsOf = (graph: MdpGraph) => new Set(graph.actionsByState.flatMap((acts) => acts.map((a) => parseAction(a.name).baseKey)));

function checkGraphInvariants(graph: MdpGraph, label: string): void {
  const n = graph.numStates;
  expect(n, `${label}: graph must be non-empty`).toBeGreaterThan(0);
  expect(graph.keyToId.size, `${label}: duplicate state keys detected`).toBe(n);
  expect(graph.stateKeys.length, `${label}: stateKeys length mismatch`).toBe(n);
  expect(graph.actionsByState.length, `${label}: actionsByState length mismatch`).toBe(n);
  expect(graph.probErrorCount, `${label}: probErrorCount must be 0`).toBe(0);

  // The solver restarts at state 0: a white base when white bases exist, or the internal fresh-Magic hub when
  // minRarity === 1 (emitting NEW_MAGIC_BASE). An irreplaceable Magic item takes state 0 itself, and nothing restarts.
  const magic = graph.ctx.magicStart;
  const irreplaceable = magic !== null && !graph.ctx.canRestart;
  if (irreplaceable) {
    expect(graph.stateKeys[0], `${label}: state 0 must be the Magic item`).toBe(stateKeyC(magic.state));
    expect(graph.actionsByState.flat().some((a) => a.isRestart), `${label}: nothing to restart from`).toBe(false);
  } else {
    expect(graph.states[0].rarity, `${label}: state 0 must be the white base`).toBe(0);
  }
  expect(graph.startId, `${label}: startId must be the starting item`).toBe(
    magic ? graph.keyToId.get(stateKeyC(magic.state)) : 0
  );
  if (magic && !irreplaceable) expect(graph.startId, `${label}: a Magic start must not be the white base`).not.toBe(0);

  for (let s = 0; s < n; s++) {
    const key = graph.stateKeys[s];
    ok(graph.keyToId.get(key) === s, () => `${label}: keyToId mismatch at state ${s}`);
    const st = graph.states[s];
    const { p, s: suffixes } = getStateCountsC(st, graph.ctx.targets);
    const [roomP, roomS] =
      st.rarity === 2
        ? [graph.ctx.maxP, graph.ctx.maxS]
        : st.rarity === 1
        ? [graph.ctx.profile.magicLimits.P, graph.ctx.profile.magicLimits.S]
        : [0, 0];
    ok(
      p <= roomP && suffixes <= roomS && Math.min(st.lowP, st.highP, st.lowS, st.highS) >= 0,
      () => `${label}: impossible modifier counts in ${key}`
    );

    // The codes in a state must describe modifiers that are on the item.
    const holds = (i: number) => (st.mask & (1 << i)) !== 0;
    const junkOn = (side: 'P' | 'S', isLow: boolean) => (side === 'P' ? (isLow ? st.lowP : st.highP) : isLow ? st.lowS : st.highS);
    const lockedJunk = fracJunkOf(st.fracId);
    const abyssJunk = desJunkOf(st.desSlot);
    ok((st.mask & st.blk) === 0, () => `${label}: a held target is also blocked in ${key}`);
    ok(((st.blk2 ?? 0) & ~st.blk) === 0, () => `${label}: blk2 without blk in ${key}`);
    ok((st.mask & (st.blk2 ?? 0)) === 0, () => `${label}: a held target is also double-blocked in ${key}`);
    ok(st.craftedId === -1 || holds(st.craftedId), () => `${label}: crafted target is not held in ${key}`);
    ok(
      st.fracId === -1 || st.fracId === FRAC_DEAD || (lockedJunk ? junkOn(lockedJunk.side, lockedJunk.isLow) > 0 : holds(st.fracId)),
      () => `${label}: locked modifier is not on the item in ${key}`
    );
    ok(!abyssJunk || junkOn(abyssJunk.side, abyssJunk.isLow) > 0, () => `${label}: abyss junk is not on the item in ${key}`);

    const acts = graph.actionsByState[s];
    if (graph.isGoal[s]) {
      ok(acts.length === 0, () => `${label}: goal state ${s} must have no actions`);
      continue;
    }
    ok(acts.length > 0, () => `${label}: non-goal state ${s} (${key}) must have at least one action`);
    for (const act of acts) {
      ok(act.targets.length > 0 && act.targets.length === act.probs.length, () => `${label}: action ${act.name} at state ${s} has bad targets`);
      if (act.isRestart) {
        ok(act.targets.length === 1 && act.targets[0] === 0, () => `${label}: restart at state ${s} must lead to a white base`);
        continue;
      }
      let sum = 0;
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        const p = act.probs[i];
        ok(Number.isInteger(t) && t >= 0 && t < n, () => `${label}: dangling target ${t} at state ${s}`);
        ok(Number.isFinite(p) && p >= 0, () => `${label}: invalid prob ${p} in ${act.name} at state ${s}`);
        ok(
          st.fracId === -1 || graph.states[t].fracId === st.fracId,
          () => `${label}: ${act.name} changes the locked modifier of ${key}, giving ${graph.stateKeys[t]}`
        );
        sum += p;
      }
      ok(Math.abs(sum - 1) <= 1e-6, () => `${label}: probs sum to ${sum} in ${act.name} at state ${s}`);
    }
  }
}

function checkSolutionInvariants(graph: MdpGraph, sol: SolverSolution, label: string): void {
  const n = graph.numStates;
  expect(sol.nanCount, `${label}: solver produced NaN/negative values`).toBe(0);
  expect(Number.isFinite(sol.expectedSteps) && sol.expectedSteps >= 0, `${label}: bad expectedSteps`).toBe(true);
  expect(Number.isFinite(sol.expectedRestarts) && sol.expectedRestarts >= 0, `${label}: bad expectedRestarts`).toBe(
    true
  );

  expect(sol.converged, `${label}: policy not proven near the best (gap ${sol.gap})`).toBe(true);

  const rv = sol.objective + sol.restartPenalty;
  const bellmanTol = Math.max(1e-2, 1e-3 * Math.abs(rv));
  const stepTol = Math.max(1e-2, 1e-3 * sol.expectedSteps);
  expect(Math.abs(sol.stepV[0] - sol.expectedSteps), `${label}: stepV of a white base`).toBeLessThanOrEqual(stepTol);

  // Reverse BFS on the policy-induced graph to prove every non-goal state reaches GOAL or a restart action.
  const rev: number[][] = Array.from({ length: n }, () => []);
  const reached = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let s = 0; s < n; s++) {
    ok(Number.isFinite(sol.stepV[s]) && sol.stepV[s] >= -1e-4, () => `${label}: invalid stepV at state ${s}`);
    if (graph.isGoal[s]) {
      ok(sol.V[s] === 0 && sol.stepV[s] === 0, () => `${label}: goal state ${s} must have V=0 and stepV=0`);
      reached[s] = 1;
      queue[tail++] = s;
      continue;
    }
    const pIdx = sol.policy[s];
    const acts = graph.actionsByState[s];
    ok(pIdx >= 0 && pIdx < acts.length, () => `${label}: invalid policy index ${pIdx} at state ${s}`);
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

    // stepV counts uses only: a restart costs what a white base costs, without the penalty that V includes.
    let steps = chosen.isRestart ? sol.stepV[0] : 1;
    if (!chosen.isRestart) chosen.targets.forEach((t, i) => (steps += chosen.probs[i] * sol.stepV[t]));
    ok(Math.abs(steps - sol.stepV[s]) <= stepTol, () => `${label}: stepV does not follow the policy at state ${s}`);

    const chosenQ = actionQValue(graph, s, pIdx, sol.V, rv);
    for (let a = 0; a < acts.length; a++) {
      if (a === pIdx) continue;
      const altQ = actionQValue(graph, s, a, sol.V, rv);
      ok(
        altQ + bellmanTol >= chosenQ,
        () => `${label}: Bellman violation at state ${s}: chosen=${chosen.name} (${chosenQ.toFixed(4)}) > alt=${acts[a].name} (${altQ.toFixed(4)})`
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
    ok(reached[s] === 1, () => `${label}: closed non-goal/non-restart policy cycle containing state ${s}`);
  }
}

function buildGeneratedGoals(): CraftingGoal[] {
  const bowBaseId =
    dataset.bases.find((b) => b.itemClass === 'Bow' && b.properties?.physMax !== 0)?.id ??
    dataset.bases[0].id;
  const swordBaseId =
    dataset.bases.find((b) => b.id === 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16')?.id ??
    dataset.bases.find((b) => b.itemClass === 'Two Hand Sword')?.id ??
    dataset.bases[0].id;
  const configs: Array<{
    id: string;
    baseId: string;
    ilvl: number;
    targetCount: number;
    mechs: CraftingGoal['enabledMechanisms'];
    tier: CurrencyTier;
    /** Accept tiers from this level up instead of only the best one, so an essence can grant the target. */
    minReq?: number;
  }> = [
    {
      id: 'bow_ilvl82_all_perfect_2t',
      baseId: bowBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: ALL_MECHANISMS_ENABLED,
      tier: 'perfect',
    },
    {
      id: 'sword_ilvl82_no_fracture_normal_2t',
      baseId: swordBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: { ...ALL_MECHANISMS_ENABLED, fracture: false },
      tier: 'normal',
    },
    {
      id: 'sword_ilvl65_no_abyss_greater_2t',
      baseId: swordBaseId,
      ilvl: 65,
      targetCount: 2,
      mechs: { ...ALL_MECHANISMS_ENABLED, desecration: false },
      tier: 'greater',
    },
    {
      id: 'bow_ilvl75_essences_only_1t',
      baseId: bowBaseId,
      ilvl: 75,
      targetCount: 1,
      minReq: 46,
      mechs: { essences: true, omens: false, fracture: false, desecration: false, forgemark: false, bloodmark: false },
      tier: 'normal',
    },
    {
      id: 'bow_ilvl60_forgemark_normal',
      baseId: bowBaseId,
      ilvl: 60,
      targetCount: 2,
      mechs: { essences: false, omens: false, fracture: false, desecration: false, forgemark: true, bloodmark: false },
      tier: 'normal',
    },
    {
      id: 'bow_ilvl82_forgemark_perfect',
      baseId: bowBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: { essences: false, omens: true, fracture: false, desecration: false, forgemark: true, bloodmark: false },
      tier: 'perfect',
    },
    {
      id: 'sword_ilvl82_all_perfect_1p1s',
      baseId: swordBaseId,
      ilvl: 82,
      targetCount: 2,
      mechs: ALL_MECHANISMS_ENABLED,
      tier: 'perfect',
    },
  ];

  const goals: CraftingGoal[] = [];
  for (const cfg of configs) {
    const base = dataset.bases.find((b) => b.id === cfg.baseId);
    if (!base) continue;
    const pool = resolveWeaponPool(dataset, cfg.baseId, cfg.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const seenGroups = new Set<string>();
    const picked: CraftingGoal['targets'][number][] = [];
    const candidates = [...pool.prefixes, ...pool.suffixes];
    for (const mod of candidates) {
      if (seenGroups.has(mod.primaryGroup)) continue;
      if (cfg.id.endsWith('1p1s') && picked.length === 1 && mod.side === picked[0].side) continue;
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
      description: 'generated invariant check goal',
      baseId: cfg.baseId,
      ilvl: cfg.ilvl,
      targets: picked,
      enabledMechanisms: cfg.mechs,
      restartPenalty: 0,
      maxOrbTier: cfg.tier,
    });
  }

  const bowPool = resolveWeaponPool(dataset, bowBaseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const targetOf = (mod: ResolvedMod, isDesecrated = false): CraftingGoal['targets'][number] => ({
    id: mod.id,
    label: mod.id,
    side: mod.side,
    group: mod.primaryGroup,
    minReq: mod.requiredLevel,
    isDesecrated,
    isEssenceOnly: false,
  });
  const clash = (a: ResolvedMod, b: ResolvedMod) => a.groups.some((g) => b.groups.includes(g));
  const lowP = bowPool.prefixes.find((lo) =>
    bowPool.prefixes.some((hi) => hi.primaryGroup === lo.primaryGroup && hi.requiredLevel > lo.requiredLevel)
  )!;
  const highP = bowPool.prefixes
    .filter((m) => m.primaryGroup === lowP.primaryGroup)
    .reduce((a, b) => (b.requiredLevel > a.requiredLevel ? b : a));
  const suffix = bowPool.suffixes.find((m) => !clash(m, lowP))!;
  const junkS = bowPool.suffixes.find((m) => !clash(m, lowP) && !clash(m, suffix))!;
  const abyssS = bowPool.desecratedSuffixes.find((m) => !clash(m, lowP) && !clash(m, suffix))!;
  const abyssP = bowPool.desecratedPrefixes.find((m) => lichOfModId(m.id) && !clash(m, lowP))!;
  const perfectS = bowPool.essenceMods.find((m) => m.side === 'S' && !clash(m, lowP))!;
  // Jewels hold two modifiers a side instead of three, and their abyss modifiers count as low-level.
  const jewelBaseId = dataset.bases.find((b) => b.itemClass === 'Jewel')!.id;
  const jewelPool = resolveWeaponPool(dataset, jewelBaseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const jewelP = jewelPool.prefixes[0];
  const jewelAbyss = [...jewelPool.desecratedSuffixes, ...jewelPool.desecratedPrefixes].find((m) => !clash(m, jewelP))!;
  const duskBaseId = 'Metadata/Items/Rings/FourRingLake1';
  const duskPool = resolveWeaponPool(dataset, duskBaseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const duskPrefixes: ResolvedMod[] = [];
  for (const p of duskPool.prefixes) {
    if (duskPrefixes.every((x) => !clash(x, p))) duskPrefixes.push(p);
    if (duskPrefixes.length === 2) break;
  }
  const absentBaseId = 'Metadata/Items/Amulets/FourAmuletB1c';
  const absentPool = resolveWeaponPool(dataset, absentBaseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const extra: { id: string; baseId?: string; targets: CraftingGoal['targets']; magicStart?: CraftingGoal['magicStart'] }[] = [
    {
      id: 'bow_ilvl82_magic_fallback',
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, suffix.id] },
    },
    {
      id: 'bow_ilvl82_magic_target_and_junk',
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, junkS.id] },
    },
    {
      // The prefix on the item is a lower tier of the wanted one, so it blocks its own target.
      id: 'bow_ilvl82_magic_blocker_and_target',
      targets: [targetOf(highP), targetOf(suffix)],
      magicStart: { modIds: [lowP.id, suffix.id] },
    },
    { id: 'bow_ilvl82_abyss_target', targets: [targetOf(lowP), targetOf(abyssS, true)] },
    {
      id: 'bow_ilvl82_magic_abyss_target',
      targets: [targetOf(lowP), targetOf(abyssS, true)],
      magicStart: { modIds: [lowP.id, junkS.id] },
    },
    { id: 'bow_ilvl82_abyss_prefix_target', targets: [targetOf(lowP), targetOf(abyssP, true)] },
    {
      id: 'bow_ilvl82_perfect_essence',
      targets: [targetOf(lowP), { ...targetOf(perfectS), modId: perfectS.id, isEssenceOnly: true }],
    },
    { id: 'jewel_ilvl82_abyss_target', baseId: jewelBaseId, targets: [targetOf(jewelP), targetOf(jewelAbyss, true)] },
    {
      id: 'dusk_ring_ilvl82_shifted_limits',
      baseId: duskBaseId,
      targets: ['ColdDamage', 'FireDamage', 'LightningDamage'].map((g) => ({
        id: g,
        label: g,
        side: 'P' as const,
        group: g,
        minReq: 45,
        isDesecrated: false,
        isEssenceOnly: false,
      })).concat([{
        id: 'ColdResistance',
        label: 'ColdResistance',
        side: 'S' as const,
        group: 'ColdResistance',
        minReq: 45,
        isDesecrated: false,
        isEssenceOnly: false,
      }]),
    },
    {
      id: 'dusk_ring_ilvl82_magic_2p0s',
      baseId: duskBaseId,
      targets: [targetOf(duskPrefixes[0]), { id: 'ColdResistance', label: 'ColdResistance', side: 'S' as const, group: 'ColdResistance', minReq: 45, isDesecrated: false, isEssenceOnly: false }],
      magicStart: { modIds: duskPrefixes.map((p) => p.id) },
    },
    {
      id: 'absent_amulet_ilvl82_0_0_magic',
      baseId: absentBaseId,
      targets: [targetOf(absentPool.prefixes[0]), targetOf(absentPool.suffixes[0])],
    },
    {
      id: 'bow_ilvl82_greater_exalt_3p',
      targets: bowPool.prefixes.reduce<CraftingGoal['targets'][number][]>((acc, m) => {
        if (acc.length < 3 && !acc.some((x) => x.group === m.primaryGroup)) acc.push(targetOf(m));
        return acc;
      }, []),
    },
    {
      id: 'bow_ilvl82_bloodmark_komaki',
      targets: [
        targetOf(lowP),
        {
          id: 'ConquerorsBowPoisonOnHit1',
          label: 'ConquerorsBowPoisonOnHit1',
          side: 'S',
          group: 'PoisonOnHit',
          modId: 'ConquerorsBowPoisonOnHit1',
          minReq: 65,
          isDesecrated: false,
          isBloodmarked: true,
        },
      ],
    },
    {
      id: 'kolr_serle_gloves_4s',
      baseId: 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame',
      runes: ['kolr', 'serle'],
      targets: [
        { id: 'proj', label: 'MarksmanInfluenceProjectileSkills2', side: 'S', group: 'IncreaseSocketedGemLevel', modIds: ['MarksmanInfluenceProjectileSkills2'], minReq: 65, isDesecrated: false },
        { id: 'fire', label: 'FireResistance', side: 'S', group: 'FireResistance', minReq: 71, isDesecrated: false },
        { id: 'cold', label: 'ColdResistance', side: 'S', group: 'ColdResistance', minReq: 71, isDesecrated: false },
        { id: 'as', label: 'IncreasedAttackSpeed', side: 'S', group: 'IncreasedAttackSpeed', minReq: 60, isDesecrated: false },
      ],
    },
    {
      id: 'serle_gloves_hybrid_attr_abyss',
      baseId: 'Metadata/Items/Armours/Gloves/FourGlovesDexInt2Endgame',
      runes: ['serle'],
      targets: [
        {
          id: 'dexint',
          label: 'Dex+Int Abyss',
          side: 'S',
          group: 'Dexterity',
          modId: 'AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence',
          minReq: 65,
          isDesecrated: true,
        },
        {
          id: 'attrreq',
          label: 'LocalAttributeRequirements',
          side: 'S',
          group: 'LocalAttributeRequirements',
          minReq: 60,
          isDesecrated: false,
        },
      ],
    },
  ];
  for (const goal of extra) {
    goals.push({
      baseId: bowBaseId,
      ...goal,
      title: goal.id,
      description: 'generated invariant check goal',
      ilvl: 82,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
  }
  return goals;
}

const graphOf = (goal: CraftingGoal) =>
  buildMdpGraph(resolveGoalContext(resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY, goal.runes), goal));

describe('MDP graph and solver invariants', () => {
  const goals = buildGeneratedGoals();
  const goalOf = (id: string) => goals.find((g) => g.id === id)!;
  it('generates every goal configuration', () => {
    expect(goals.length).toBe(22);
  });

  it('starts from every kind of Magic item', () => {
    const start = (id: string) => {
      const goal = goalOf(id);
      const { mask, blk, lowP, highP, lowS, highS } = resolveGoalContext(
        resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY),
        goal
      ).magicStart!.state;
      return { mask, blk, junkP: lowP + highP, junkS: lowS + highS };
    };
    expect(start('bow_ilvl82_magic_fallback')).toEqual({ mask: 0b11, blk: 0, junkP: 0, junkS: 0 });
    expect(start('bow_ilvl82_magic_target_and_junk')).toEqual({ mask: 0b01, blk: 0, junkP: 0, junkS: 1 });
    expect(start('bow_ilvl82_magic_blocker_and_target')).toEqual({ mask: 0b10, blk: 0b01, junkP: 1, junkS: 0 });
  });

  const steps = new Map<string, ReadonlySet<string>>();
  for (const goal of goals) {
    it(`invariants hold for ${goal.id}`, () => {
      const graph = graphOf(goal);
      steps.set(goal.id, stepsOf(graph));
      checkGraphInvariants(graph, goal.id);
      // Without a penalty V and stepV are the same numbers, so also solve with one.
      for (const restartPenalty of [goal.restartPenalty, 25]) {
        checkSolutionInvariants(graph, solveMdp(graph, { restartPenalty }), `${goal.id} (penalty ${restartPenalty})`);
      }
    });
  }

  // A goal that never offers a step says nothing about it, and a data sync can silently make that happen.
  it('covers every step the engine can offer', () => {
    const covered = new Set([...steps.values()].flatMap((names) => [...names]));
    expect(STEP_IDS.filter((id) => !covered.has(id))).toEqual([]);
    expect(steps.get('bow_ilvl75_essences_only_1t')).toContain('ESSENCE_REGAL');
    expect(steps.get('jewel_ilvl82_abyss_target')).toContain('DESECRATE_DEXTRAL');
    expect(steps.get('jewel_ilvl82_abyss_target')).toContain('NEW_MAGIC_BASE');
    expect(steps.get('bow_ilvl82_magic_abyss_target')).toContain('DESECRATE_DEXTRAL');
  });

  const actionsOf = (graph: MdpGraph) => new Set(graph.actionsByState.flatMap((acts) => acts.map((a) => a.name)));
  for (const id of ['bow_ilvl82_perfect_essence', 'bow_ilvl82_bloodmark_komaki', 'jewel_ilvl82_abyss_target', 'bow_ilvl82_magic_target_and_junk']) {
    it(`invariants hold for ${id} with any one currency turned off`, () => {
      const goal = goalOf(id);
      const all = actionsOf(graphOf(goal)).size;
      const broken: string[] = [];
      let checked = 0;
      for (const { id: off } of CURRENCY_TOGGLES) {
        const label = `${id} without ${off}`;
        try {
          const graph = graphOf({ ...goal, disabledCurrencies: [off] });
          // Skip a currency this item never uses, and plans solver.worker.ts reports as `unreachable` without solving.
          if (actionsOf(graph).size === all || !graph.isGoal.includes(1)) continue;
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
