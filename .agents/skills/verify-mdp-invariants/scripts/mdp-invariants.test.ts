import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../../../../src/data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  type CraftingGoal,
  type CurrencyTier,
  type ResolvedMod,
} from '../../../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../../../src/data/weightOverlay';
import { getStateCountsC, resolveGoalContext, stateKeyC } from '../../../../src/rules/transitionEngine';
import { actionQValue, solveMdp, type SolverSolution } from '../../../../src/solver/howardSolver';
import { buildMdpGraph, type MdpGraph } from '../../../../src/solver/mdpGraph';

const dataset = parseWeaponDataset(
  JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8'))
);

function checkGraphInvariants(graph: MdpGraph, label: string): void {
  const n = graph.numStates;
  expect(n, `${label}: graph must be non-empty`).toBeGreaterThan(0);
  expect(graph.keyToId.size, `${label}: duplicate state keys detected`).toBe(n);
  expect(graph.stateKeys.length, `${label}: stateKeys length mismatch`).toBe(n);
  expect(graph.actionsByState.length, `${label}: actionsByState length mismatch`).toBe(n);
  expect(graph.probErrorCount, `${label}: probErrorCount must be 0`).toBe(0);

  // The solver restarts at state 0, which stays a white base even when crafting starts from a Magic item.
  const magic = graph.ctx.magicStart;
  expect(graph.states[0].rarity, `${label}: state 0 must be the white base`).toBe(0);
  expect(graph.startId, `${label}: startId must be the starting item`).toBe(
    magic ? graph.keyToId.get(stateKeyC(magic.state)) : 0
  );
  if (magic) expect(graph.startId, `${label}: a Magic start must not be the white base`).not.toBe(0);

  for (let s = 0; s < n; s++) {
    expect(graph.keyToId.get(graph.stateKeys[s]), `${label}: keyToId mismatch at state ${s}`).toBe(s);
    const st = graph.states[s];
    const { p, s: suffixes } = getStateCountsC(st, graph.ctx.targets);
    const [roomP, roomS] =
      st.rarity === 2
        ? [graph.ctx.maxP, graph.ctx.maxS]
        : st.rarity === 1
        ? [graph.ctx.profile.magicLimits.P, graph.ctx.profile.magicLimits.S]
        : [0, 0];
    expect(
      p <= roomP && suffixes <= roomS && Math.min(st.lowP, st.highP, st.lowS, st.highS) >= 0,
      `${label}: impossible modifier counts in ${graph.stateKeys[s]}`
    ).toBe(true);
    const acts = graph.actionsByState[s];
    if (graph.isGoal[s]) {
      expect(acts.length, `${label}: goal state ${s} must have no actions`).toBe(0);
      continue;
    }
    expect(acts.length, `${label}: non-goal state ${s} must have at least one action`).toBeGreaterThan(0);
    for (const act of acts) {
      expect(act.targets.length, `${label}: action ${act.name} at state ${s} has empty targets`).toBe(
        act.probs.length
      );
      if (act.isRestart) {
        expect([...act.targets], `${label}: restart at state ${s} must lead to a white base`).toEqual([0]);
        continue;
      }
      let sum = 0;
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        const p = act.probs[i];
        expect(Number.isInteger(t) && t >= 0 && t < n, `${label}: dangling target ${t} at state ${s}`).toBe(true);
        expect(Number.isFinite(p) && p >= 0, `${label}: invalid prob ${p} in ${act.name} at state ${s}`).toBe(true);
        sum += p;
      }
      expect(Math.abs(sum - 1), `${label}: probs sum to ${sum} in ${act.name} at state ${s}`).toBeLessThanOrEqual(
        1e-6
      );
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
    expect(Number.isFinite(sol.stepV[s]) && sol.stepV[s] >= -1e-4, `${label}: invalid stepV at state ${s}`).toBe(true);
    if (graph.isGoal[s]) {
      expect(sol.V[s], `${label}: goal state ${s} must have V=0`).toBe(0);
      expect(sol.stepV[s], `${label}: goal state ${s} must have stepV=0`).toBe(0);
      reached[s] = 1;
      queue[tail++] = s;
      continue;
    }
    const pIdx = sol.policy[s];
    const acts = graph.actionsByState[s];
    expect(pIdx >= 0 && pIdx < acts.length, `${label}: invalid policy index ${pIdx} at state ${s}`).toBe(true);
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
    expect(Math.abs(steps - sol.stepV[s]), `${label}: stepV does not follow the policy at state ${s}`).toBeLessThanOrEqual(
      stepTol
    );

    const chosenQ = actionQValue(graph, s, pIdx, sol.V, rv);
    for (let a = 0; a < acts.length; a++) {
      if (a === pIdx) continue;
      const altQ = actionQValue(graph, s, a, sol.V, rv);
      expect(
        altQ + bellmanTol >= chosenQ,
        `${label}: Bellman violation at state ${s}: chosen=${chosen.name} (${chosenQ.toFixed(4)}) > alt=${acts[a].name} (${altQ.toFixed(4)})`
      ).toBe(true);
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
    expect(reached[s], `${label}: closed non-goal/non-restart policy cycle containing state ${s}`).toBe(1);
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
        minReq: Math.min(mod.requiredLevel, cfg.ilvl),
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
  // Jewels hold two modifiers a side instead of three, and their abyss modifiers count as low-level.
  const jewelBaseId = dataset.bases.find((b) => b.itemClass === 'Jewel')!.id;
  const jewelPool = resolveWeaponPool(dataset, jewelBaseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const jewelP = jewelPool.prefixes[0];
  const jewelAbyss = [...jewelPool.desecratedSuffixes, ...jewelPool.desecratedPrefixes].find((m) => !clash(m, jewelP))!;
  const extra: { id: string; baseId?: string; targets: CraftingGoal['targets']; magicStart?: CraftingGoal['magicStart'] }[] = [
    {
      id: 'bow_ilvl82_magic_fallback',
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { prefixModId: lowP.id, suffixModId: suffix.id },
    },
    {
      id: 'bow_ilvl82_magic_target_and_junk',
      targets: [targetOf(lowP), targetOf(suffix)],
      magicStart: { prefixModId: lowP.id, suffixModId: junkS.id },
    },
    {
      // The prefix on the item is a lower tier of the wanted one, so it blocks its own target.
      id: 'bow_ilvl82_magic_blocker_and_target',
      targets: [targetOf(highP), targetOf(suffix)],
      magicStart: { prefixModId: lowP.id, suffixModId: suffix.id },
    },
    { id: 'bow_ilvl82_abyss_target', targets: [targetOf(lowP), targetOf(abyssS, true)] },
    {
      id: 'bow_ilvl82_magic_abyss_target',
      targets: [targetOf(lowP), targetOf(abyssS, true)],
      magicStart: { prefixModId: lowP.id, suffixModId: junkS.id },
    },
    { id: 'jewel_ilvl82_abyss_target', baseId: jewelBaseId, targets: [targetOf(jewelP), targetOf(jewelAbyss, true)] },
    {
      id: 'dusk_ring_ilvl82_shifted_limits',
      baseId: 'Metadata/Items/Rings/FourRingLake1',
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

describe('MDP graph and solver invariants', () => {
  const goals = buildGeneratedGoals();
  it('generates every goal configuration', () => {
    expect(goals.length).toBe(16);
  });

  it('starts from every kind of Magic item', () => {
    const start = (id: string) => {
      const goal = goals.find((g) => g.id === id)!;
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

  for (const goal of goals) {
    it(`invariants hold for ${goal.id}`, () => {
      const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
      const ctx = resolveGoalContext(pool, goal);
      const graph = buildMdpGraph(ctx);
      checkGraphInvariants(graph, goal.id);
      if (goal.id.includes('abyss_target')) {
        const names = new Set(graph.actionsByState.flat().map((a) => a.name.split(':')[0]));
        expect(names, `${goal.id}: must reveal abyss modifiers`).toContain(
          goal.targets[1].side === 'P' ? 'DESECRATE_SINISTRAL' : 'DESECRATE_DEXTRAL'
        );
      }
      // Without a penalty V and stepV are the same numbers, so also solve with one.
      for (const restartPenalty of [goal.restartPenalty, 25]) {
        const sol = solveMdp(graph, { restartPenalty });
        checkSolutionInvariants(graph, sol, `${goal.id} (penalty ${restartPenalty})`);
      }
    });
  }
});
