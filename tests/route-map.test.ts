import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  SALVAGE_RESTART_PENALTY,
  type CraftingGoal,
  type CraftingTargetSpec,
  type MagicStartSpec,
  type MechanismId,
} from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { WORDS } from '../src/i18n';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { actionMaterials, extractRouteMap, type RouteMap } from '../src/solver/routeMap';
import { dataset, solveGoal, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from './fixtures';

const t = (group: string, side: 'P' | 'S', minReq: number): CraftingTargetSpec => ({
  id: group, label: group, side, group, minReq, isDesecrated: false, isEssenceOnly: group.startsWith('essence:'),
});
const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';

const cases: readonly GoalFixture[] = [
  ...TEST_GOALS,
  {
    id: 'sword_3', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [t('LocalPhysicalDamagePercent', 'P', 60), t('PhysicalDamage', 'P', 60), t('IncreasedAttackSpeed', 'S', 45)],
  },
  {
    id: 'sword_perfect_essence', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [t('LocalPhysicalDamagePercent', 'P', 60), t('essence:Perfect Essence of Battle', 'S', 57)],
  },
  {
    id: 'boots_rib', title: '', description: '', baseId: 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame', ilvl: 82,
    targets: [
      t('MovementVelocity', 'P', 70),
      t('FireResistance', 'S', 60),
      { id: 'cb', label: '腐化之血免疫', side: 'S', isDesecrated: true, group: 'CorruptedBlood', modId: 'AbyssModBootsUlamanSuffixCorruptedBloodImmunity', minReq: 65 },
    ],
  },
  {
    id: 'amulet_collarbone', title: '', description: '', baseId: 'Metadata/Items/Amulets/FourAmuletB1c', ilvl: 82,
    targets: [
      t('IncreasedLife', 'P', 54),
      t('AllResistances', 'S', 60),
      { id: 'aura', label: '光環效果', side: 'S', isDesecrated: true, group: 'AuraEffect', modId: 'AbyssModAmuletAmanamuSuffixAuraMagnitude', minReq: 65 },
    ],
  },
  {
    id: 'quiver_jawbone', title: '', description: '', baseId: 'Metadata/Items/Quivers/FourQuiver11', ilvl: 82,
    targets: [
      t('DamageWithWeaponTypeSkill', 'P', 60),
      { id: 'proj', label: '投射物傷害', side: 'P', isDesecrated: true, group: 'ProjectileDamage', modId: 'AbyssModQuiverAmanamuPrefixProjectileDamageCloseRange', minReq: 65 },
    ],
  },
  {
    id: 'timelost_ruby_route', title: '', description: '', baseId: TIMELOST_RUBY, ilvl: 82,
    targets: TIMELOST_RUBY_TARGETS,
  },
];

describe('Route map built from the solved policy', () => {
  for (const c of cases) {
    it(`${c.id}: branches are complete and reconcile with the solver`, () => {
      const { ctx, graph, sol } = solveGoal(c);
      const map = extractRouteMap(graph, sol);
      const situations = map.steps.flatMap((s) => s.situations);
      const ids = new Set(situations.map((s) => s.id));

      const uses = map.steps.reduce((a, s) => a + s.uses, 0);
      expect(uses / sol.expectedSteps).toBeCloseTo(1, 3);
      for (const s of situations) {
        if (s.rarity === 2) {
          expect(s.board.prefixes.length).toBe(ctx.maxP);
          expect(s.board.suffixes.length).toBe(ctx.maxS);
        }
        expect(s.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
        for (const o of s.outcomes) {
          if (o.nextSituationId) expect(ids.has(o.nextSituationId)).toBe(true);
        }
        // One full use from here lands, on average, one use closer to done.
        const after = s.outcomes.reduce((a, o) => a + o.prob * o.remaining, 0);
        expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
      }
      if (c.id === 'boots_rib') {
        expect(map.shopping.some((m) => m.name === 'Ancient Rib')).toBe(true);
      }
      if (c.id === 'amulet_collarbone') {
        expect(map.shopping.some((m) => m.name === 'Ancient Collarbone')).toBe(true);
      }
      if (c.id === 'quiver_jawbone') {
        expect(map.shopping.some((m) => m.name === 'Ancient Jawbone')).toBe(true);
      }
      if (c.id === 'timelost_ruby_route') {
        expect(map.shopping.some((m) => m.name === 'Preserved Cranium')).toBe(true);
        const twoPrefixOneSuffixJewel = {
          rarity: 2 as const,
          mask: 0b11,
          lowP: 0,
          highP: 0,
          lowS: 1,
          highS: 0,
          blk: 0,
          fracId: -1,
          desSlot: 0,
        };
        const mats = actionMaterials('DESECRATE_DEXTRAL:2', twoPrefixOneSuffixJewel, ctx);
        expect(mats.some((m) => m.name.includes('Necromancy'))).toBe(false);
        expect(mats.some((m) => m.name === 'Preserved Cranium')).toBe(true);
      }
      if (process.env.ROUTE_DUMP) {
        const { m, nameOf } = WORDS[process.env.ROUTE_DUMP === 'en' ? 'en' : 'zh'];
        const name = (i: number) => ctx.targets[i].label;
        console.log(`== ${c.id} E=${map.expectedSteps.toFixed(1)} bases=${map.bases.toFixed(1)} situations=${situations.length}`);
        console.log(map.shopping.map((x) => `${nameOf(x)}×${x.count.toFixed(1)}`).join(' '));
        for (const s of map.steps) {
          console.log(`# ${m.steps[s.id][0]} uses=${s.uses.toFixed(2)} sits=${s.situations.length}`);
          for (const x of s.situations.slice(0, 3)) {
            console.log('  ', x.visits.toFixed(2), x.materials.map(nameOf).join('+'), [...x.board.prefixes, ...x.board.suffixes].map((b) => m.slot(b, name)).join('/'), x.hint ? m.lowJunk(x.hint) : '');
            for (const o of x.outcomes) console.log('      ', (o.prob * 100).toFixed(1), o.tone, m.outcome(o.text, name), '→', o.nextStepId ?? o.kind);
          }
        }
      }
    });
  }
});

// Each of these once sent a concrete item round in circles: the model merged items that behave differently.
describe('Concrete items never get stuck on the solved policy', () => {
  const abyss = (group: string, side: 'P' | 'S'): CraftingTargetSpec => ({ ...t(group, side, 65), isDesecrated: true });
  const stuck: Readonly<Record<string, readonly [baseId: string, targets: readonly CraftingTargetSpec[]]>> = {
    'abyss target blocked from the other side, abyss junk fractured': [
      SWORD, [abyss('DamageWhileActiveBuriedBlades', 'P'), t('AilmentEffect', 'S', 55), t('MaximumRage', 'S', 55)],
    ],
    'low tiers of a target hold its group': [SWORD, [t('LocalPhysicalDamagePercent', 'P', 75), t('LightningDamage', 'P', 75)]],
    'Time-Lost Ruby 2P+1S with Preserved Cranium': [TIMELOST_RUBY, TIMELOST_RUBY_TARGETS],
    'only a level 1 abyss modifier wanted on a jewel': [
      'Metadata/Items/Jewels/JewelStr', [{ ...abyss('AbyssJewelMod', 'P'), modId: 'AbyssModJewelPrefixAbyssalWastingEffect', minReq: 1 }],
    ],
  };
  for (const [name, [baseId, targets]] of Object.entries(stuck)) {
    it(name, () => {
      const { ctx, graph, sol } = solveGoal({ id: '', title: '', description: '', baseId, ilvl: 82, targets });
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[graph.startId], { trials: 5000 });
      expect(mc.timeoutCount).toBe(0);
      expect(mc.missingPolicyHits).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(10);
    }, 60000);
  }

  const solveMagic = (
    fixture: GoalFixture,
    magicStart: MagicStartSpec,
    enabledMechanisms: Readonly<Record<MechanismId, boolean>> = ALL_MECHANISMS_ENABLED
  ) => {
    const goal: CraftingGoal = {
      ...fixture,
      enabledMechanisms,
      restartPenalty: magicStart.salvage ? SALVAGE_RESTART_PENALTY : 0,
      magicStart,
    };
    const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, goal);
    const graph = buildMdpGraph(ctx);
    const sol = solveMdp(graph, { restartPenalty: goal.restartPenalty });
    return { ctx, graph, sol };
  };

  const magicStuck: readonly {
    readonly name: string;
    readonly fixture: GoalFixture;
    readonly magicStart: MagicStartSpec;
  }[] = [
    {
      name: 'magic start (white fallback): phys_bow_4 2T',
      fixture: TEST_GOALS[0],
      magicStart: {
        prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
        suffixModId: 'GlobalProjectileSkillGemLevelWeapon5',
        salvage: false,
      },
    },
    {
      name: 'magic start (salvage): phys_bow_4 1T + low junk S',
      fixture: TEST_GOALS[0],
      magicStart: {
        prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
        suffixModId: 'LocalIncreasedCriticalStrikeChance1',
        salvage: true,
      },
    },
  ];
  for (const mcCase of magicStuck) {
    it(mcCase.name, () => {
      const { ctx, graph, sol } = solveMagic(mcCase.fixture, mcCase.magicStart);
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[graph.startId], { trials: 5000 });
      expect(mc.timeoutCount).toBe(0);
      expect(mc.missingPolicyHits).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(10);
    }, 60000);
  }
});

describe('Magic-item starting route maps', () => {
  const bootsRib = cases.find((c) => c.id === 'boots_rib')!;
  const physBow4 = TEST_GOALS[0];

  const solveMagicRoute = (
    fixture: GoalFixture,
    magicStart: MagicStartSpec,
    enabledMechanisms: Readonly<Record<MechanismId, boolean>> = ALL_MECHANISMS_ENABLED
  ) => {
    const goal: CraftingGoal = {
      ...fixture,
      enabledMechanisms,
      restartPenalty: magicStart.salvage ? SALVAGE_RESTART_PENALTY : 0,
      magicStart,
    };
    const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, goal);
    const graph = buildMdpGraph(ctx);
    const sol = solveMdp(graph, { restartPenalty: goal.restartPenalty });
    const map = extractRouteMap(graph, sol);
    return { ctx, graph, sol, map };
  };

  const assertBellmanAndUses = (map: RouteMap) => {
    const uses = map.steps.reduce((a, s) => a + s.uses, 0);
    expect(uses / map.expectedSteps).toBeCloseTo(1, 3);
    const situations = map.steps.flatMap((s) => s.situations);
    const ids = new Set(situations.map((s) => s.id));
    for (const s of situations) {
      expect(s.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
      for (const o of s.outcomes) {
        if (o.nextSituationId) expect(ids.has(o.nextSituationId)).toBe(true);
      }
      const after = s.outcomes.reduce((a, o) => a + o.prob * o.remaining, 0);
      expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
    }
  };

  it('phys_bow_4 2T magic start (white fallback) starts from the magic item and beats white bases', () => {
    const { map } = solveMagicRoute(physBow4, {
      prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
      suffixModId: 'GlobalProjectileSkillGemLevelWeapon5',
      salvage: false,
    });
    expect(map.magic).not.toBeNull();
    expect(map.magic!.whiteSteps).not.toBeNull();
    expect(map.expectedSteps).toBeLessThan(map.magic!.whiteSteps!);
    expect(map.magic!.discardFirst).toBe(false);
    expect(map.magic!.salvage).toBe(false);
    expect(map.bases).toBe(0);
    expect(map.steps[0].id).toBe('ESSENCE_REGAL');
    expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
    expect(map.restartSituationId).toBeNull();
    assertBellmanAndUses(map);
  });

  it('phys_bow_4 2T magic start (omens off) and endgame_bow_6 2T include white-base fallback NEW_BASE_TRANSMUTE', () => {
    const noOmens = solveMagicRoute(
      physBow4,
      {
        prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
        suffixModId: 'GlobalProjectileSkillGemLevelWeapon5',
        salvage: false,
      },
      { ...ALL_MECHANISMS_ENABLED, omens: false }
    ).map;
    const endgame = solveMagicRoute(TEST_GOALS[2], {
      prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
      suffixModId: 'GlobalProjectileSkillGemLevelWeapon5',
      salvage: false,
    }).map;

    for (const map of [noOmens, endgame]) {
      expect(map.magic).not.toBeNull();
      expect(map.magic!.whiteSteps).not.toBeNull();
      expect(map.expectedSteps).toBeLessThan(map.magic!.whiteSteps!);
      expect(map.magic!.discardFirst).toBe(false);
      expect(map.magic!.salvage).toBe(false);
      expect(map.bases).toBeGreaterThan(0);
      expect(map.steps.some((s) => s.id === 'NEW_BASE_TRANSMUTE')).toBe(true);
      expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
      const restartSit = map.steps.flatMap((s) => s.situations).find((s) => s.id === map.restartSituationId);
      expect(restartSit?.stepId).toBe('NEW_BASE_TRANSMUTE');
      assertBellmanAndUses(map);
    }
  });

  it('phys_bow_4 1T + low junk S (white fallback) discards the magic item first', () => {
    const { map } = solveMagicRoute(physBow4, {
      prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
      suffixModId: 'LocalIncreasedCriticalStrikeChance1',
      salvage: false,
    });
    expect(map.magic).not.toBeNull();
    expect(map.magic!.discardFirst).toBe(true);
    expect(Number.isFinite(map.bases) && map.bases > 0).toBe(true);
    expect(map.steps.length).toBeGreaterThan(0);
    assertBellmanAndUses(map);
  });

  it('phys_bow_4 1T + low junk S (salvage) strips the junk suffix with OMEN_DEXTRAL_ANNUL and uses 0 white bases', () => {
    const { map } = solveMagicRoute(physBow4, {
      prefixModId: 'LocalIncreasedPhysicalDamagePercent7',
      suffixModId: 'LocalIncreasedCriticalStrikeChance1',
      salvage: true,
    });
    expect(map.bases).toBe(0);
    expect(map.magic).not.toBeNull();
    expect(map.magic!.salvage).toBe(true);
    expect(map.magic!.salvageBrickProb).toBeCloseTo(0, 6);
    expect(map.steps[0].id).toBe('OMEN_DEXTRAL_ANNUL');
    expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
    assertBellmanAndUses(map);
  });

  it('boots_rib 1T + low-tier FireResistance blocker annuls the suffix (with and without omens)', () => {
    const withOmens = solveMagicRoute(bootsRib, {
      prefixModId: 'MovementVelocity6',
      suffixModId: 'FireResist1',
      salvage: false,
    });
    expect(withOmens.map.steps[0].id).toBe('OMEN_DEXTRAL_ANNUL');
    expect(withOmens.map.bases).toBe(0);
    assertBellmanAndUses(withOmens.map);

    const withoutOmens = solveMagicRoute(
      bootsRib,
      {
        prefixModId: 'MovementVelocity6',
        suffixModId: 'FireResist1',
        salvage: false,
      },
      { ...ALL_MECHANISMS_ENABLED, omens: false }
    );
    expect(withoutOmens.map.steps[0].id).toBe('ANNUL');
    assertBellmanAndUses(withoutOmens.map);
  });
});
