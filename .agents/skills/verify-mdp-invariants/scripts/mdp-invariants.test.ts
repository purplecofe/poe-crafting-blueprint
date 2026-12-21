import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../../../../src/data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  SALVAGE_RESTART_PENALTY,
  type CraftingGoal,
  type CurrencyTier,
  type EnabledMechanisms,
} from '../../../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../../../src/data/weightOverlay';
import { resolveGoalContext } from '../../../../src/rules/transitionEngine';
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

  for (let s = 0; s < n; s++) {
    expect(graph.keyToId.get(graph.stateKeys[s]), `${label}: keyToId mismatch at state ${s}`).toBe(s);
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
      if (act.isRestart) continue;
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
    mechs: EnabledMechanisms;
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
      mechs: { essences: true, omens: false, fracture: false, desecration: false },
      tier: 'normal',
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
  const pMod = bowPool.prefixes[0];
  const sMod = bowPool.suffixes.find((s) => !pMod.groups.some((g) => s.groups.includes(g)));
  if (pMod && sMod) {
    const magicTargets: CraftingGoal['targets'] = [
      {
        id: pMod.primaryGroup,
        label: pMod.primaryGroup,
        side: 'P',
        group: pMod.primaryGroup,
        minReq: Math.min(pMod.requiredLevel, 82),
        isDesecrated: false,
        isEssenceOnly: false,
      },
      {
        id: sMod.primaryGroup,
        label: sMod.primaryGroup,
        side: 'S',
        group: sMod.primaryGroup,
        minReq: Math.min(sMod.requiredLevel, 82),
        isDesecrated: false,
        isEssenceOnly: false,
      },
    ];
    goals.push({
      id: 'bow_ilvl82_magic_fallback',
      title: 'bow_ilvl82_magic_fallback',
      description: 'generated magic-start invariant check goal (white fallback)',
      baseId: bowBaseId,
      ilvl: 82,
      targets: magicTargets,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
      magicStart: { prefixModId: pMod.id, suffixModId: sMod.id, salvage: false },
    });
    goals.push({
      id: 'bow_ilvl82_magic_salvage',
      title: 'bow_ilvl82_magic_salvage',
      description: 'generated magic-start invariant check goal (salvage)',
      baseId: bowBaseId,
      ilvl: 82,
      targets: magicTargets,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: SALVAGE_RESTART_PENALTY,
      maxOrbTier: 'perfect',
      magicStart: { prefixModId: pMod.id, suffixModId: sMod.id, salvage: true },
    });
  }
  return goals;
}

describe('MDP graph and solver invariants', () => {
  const goals = buildGeneratedGoals();
  it('generates at least 3 valid goal configurations', () => {
    expect(goals.length).toBeGreaterThanOrEqual(3);
  });

  for (const goal of goals) {
    it(`invariants hold for ${goal.id}`, () => {
      const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
      const ctx = resolveGoalContext(pool, goal);
      const graph = buildMdpGraph(ctx);
      checkGraphInvariants(graph, goal.id);
      const sol = solveMdp(graph, { restartPenalty: goal.restartPenalty });
      checkSolutionInvariants(graph, sol, goal.id);
    });
  }
});
