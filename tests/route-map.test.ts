import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costModelFor, DEFAULT_BASE_PRICE } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  type CraftingGoal,
  type CraftingTargetSpec,
  type MagicStartSpec,
  type PriceSnapshot,
} from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { WORDS } from '../src/i18n';
import { resolveGoalContext, type ResolvedGoalContext } from '../src/rules/transitionEngine';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { actionMaterials, extractRouteMap, type LowJunk, type RouteMap } from '../src/solver/routeMap';
import { routeOf, solvePolicy } from '../src/solver/solveRoute';
import { dataset, JUNK_HEAVY_GOALS, SHIFTED_LIMIT_GOALS, solveGoal, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from './fixtures';

const t = (group: string, side: 'P' | 'S', minReq: number): CraftingTargetSpec => ({
  id: group, label: group, side, group, minReq, isDesecrated: false, isEssenceOnly: group.startsWith('essence:'),
});
const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';

const cases: readonly GoalFixture[] = [
  ...TEST_GOALS,
  ...SHIFTED_LIMIT_GOALS,
  JUNK_HEAVY_GOALS[0],
  {
    id: 'sword_3', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [t('LocalPhysicalDamagePercent', 'P', 60), t('PhysicalDamage', 'P', 60), t('IncreasedAttackSpeed', 'S', 45)],
  },
  {
    id: 'sword_perfect_essence', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [
      t('LocalPhysicalDamagePercent', 'P', 60),
      { id: 'battle', label: 'battle', side: 'S', isDesecrated: false, isEssenceOnly: true, group: 'IncreaseSocketedGemLevel', modId: 'essence:Perfect Essence of Battle', minReq: 72 },
    ],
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

/** Look-alikes whose low junk counts both fit the same item, so the player cannot tell which card is theirs. */
function ambiguousLowJunk(map: RouteMap): string[] {
  const clash = (a: LowJunk, b: LowJunk) => {
    if (!a.sides || !b.sides) return a.min <= b.max && b.min <= a.max;
    return a.sides.some((x) =>
      b.sides!.some((y) => x.prefixes.some((n) => y.prefixes.includes(n)) && x.suffixes.some((n) => y.suffixes.includes(n)))
    );
  };
  const situations = map.steps.flatMap((s) => s.situations);
  const groups = new Map<string, { id: string; low: LowJunk }[]>();
  const add = (key: string, id: string, low: LowJunk | null) => {
    if (low) (groups.get(key) ?? groups.set(key, []).get(key)!).push({ id, low });
  };
  for (const s of situations) {
    add(s.id.split('|')[0], s.id, s.hint);
    for (const o of s.outcomes) add(`${s.id}>${JSON.stringify(o.text)}${o.desecrated}`, o.id, o.note);
  }
  return [...groups.values()].flatMap((g) =>
    g.flatMap((a, i) => g.slice(i + 1).filter((b) => clash(a.low, b.low)).map((b) => `${a.id} / ${b.id}`))
  );
}

function assertRouteMap(ctx: ResolvedGoalContext, map: RouteMap, expectedSteps = map.expectedSteps) {
  const stepIds = new Set(map.steps.map((s) => s.id));
  expect(stepIds.size).toBe(map.steps.length);
  const stepById = new Map(map.steps.map((s) => [s.id, s]));
  const situations = map.steps.flatMap((s) => s.situations);
  const ids = new Set(situations.map((s) => s.id));
  expect(ids.size).toBe(situations.length);
  const uses = map.steps.reduce((a, s) => a + s.uses, 0);
  expect(uses / expectedSteps).toBeCloseTo(1, 3);
  for (const s of situations) {
    if (s.rarity > 0) {
      const limits = s.rarity === 2 ? ctx.profile.rareLimits : ctx.profile.magicLimits;
      expect(s.board.prefixes.length).toBe(limits.P);
      expect(s.board.suffixes.length).toBe(limits.S);
    }
    expect(s.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
    for (const o of s.outcomes) {
      if (o.nextSituationId) {
        expect(ids.has(o.nextSituationId)).toBe(true);
        expect(o.nextStepId).not.toBeNull();
        const targetStep = stepById.get(o.nextStepId!);
        expect(targetStep).toBeDefined();
        expect(targetStep!.situations.some((x) => x.id === o.nextSituationId)).toBe(true);
      } else {
        expect(o.nextStepId).toBeNull();
      }
    }
    // One full use from here lands, on average, one use closer to done.
    const after = s.outcomes.reduce((a, o) => a + o.prob * o.remaining, 0);
    expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
  }
  // Items that look alike share a look, or the "how many are low" hint that tells them apart goes missing.
  const looks = new Map<string, Set<string>>();
  for (const s of situations) {
    const look = s.id.split('|')[0];
    const shown = JSON.stringify([s.rarity, s.board, look.split('.').at(-1)]);
    looks.set(shown, (looks.get(shown) ?? new Set()).add(look));
  }
  expect([...looks.values()].filter((x) => x.size > 1).map((x) => [...x])).toEqual([]);
  expect(ambiguousLowJunk(map)).toEqual([]);
  return situations;
}

describe('Route map built from the solved policy', () => {
  for (const c of cases) {
    it(`${c.id}: branches are complete and reconcile with the solver`, () => {
      const { ctx, graph, sol } = solveGoal(c);
      const map = extractRouteMap(graph, sol);
      const situations = assertRouteMap(ctx, map, sol.expectedSteps);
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
        expect(map.baseRarity).toBe(1);
        expect(map.steps[0].id).toBe('NEW_MAGIC_BASE');
        expect(map.steps.some((s) => s.id === 'NEW_BASE_TRANSMUTE')).toBe(false);
        expect(map.bases).toBeGreaterThan(0);
        expect(map.bases).toBeCloseTo(map.steps.find((s) => s.id === 'NEW_MAGIC_BASE')!.uses, 4);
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
          craftedId: -1,
        };
        const mats = actionMaterials('DESECRATE_DEXTRAL:2', twoPrefixOneSuffixJewel, ctx);
        expect(mats.some((m) => m.name.includes('Necromancy'))).toBe(false);
        expect(mats.some((m) => m.name === 'Preserved Cranium')).toBe(true);
      }
      if (c.id === 'amulet_junk_3') {
        const ge = map.steps.find((s) => s.id === 'OMEN_GREATER_EXALT');
        const gSin = map.steps.find((s) => s.id === 'OMEN_SINISTRAL_GREATER_EXALT');
        expect(ge?.icons).toHaveLength(2);
        expect(gSin?.icons).toHaveLength(3);
        expect(map.shopping.some((m) => m.name === 'Omen of Greater Exaltation')).toBe(true);
      }
      if (process.env.ROUTE_DUMP) {
        const { m, nameOf } = WORDS[process.env.ROUTE_DUMP === 'en' ? 'en' : 'zh'];
        const name = (i: number) => ctx.targets[i].label;
        console.log(`== ${c.id} E=${map.expectedSteps.toFixed(1)} bases=${map.bases.toFixed(1)} situations=${situations.length}`);
        console.log(map.shopping.map((x) => `${nameOf(x)}×${x.count.toFixed(1)}`).join(' '));
        for (const s of map.steps) {
          console.log(`# ${m.steps[s.stepId][0]} (${s.id}) uses=${s.uses.toFixed(2)} sits=${s.situations.length}`);
          for (const x of s.situations.slice(0, 3)) {
            console.log('  ', x.visits.toFixed(2), x.materials.map(nameOf).join('+'), [...x.board.prefixes, ...x.board.suffixes].map((b) => m.slot(b, name, String)).join('/'), x.hint ? m.lowJunk(x.hint) : '');
            for (const o of x.outcomes) console.log('      ', (o.prob * 100).toFixed(1), o.tone, m.outcome(o.text, name), '→', o.nextStepId ?? o.kind);
          }
        }
      }
    });
  }
  it('names the sides when the low junk total fits two look-alikes', () => {
    const wand = TEST_GOALS.find((g) => g.id === 'lightning_wand_5')!;
    const { graph, sol } = solveGoal(wand);
    const map = extractRouteMap(graph, sol);
    expect(ambiguousLowJunk(map)).toEqual([]);
    const notes = map.steps.flatMap((s) => s.situations).flatMap((s) => s.outcomes).flatMap((o) => o.note ?? []);
    expect(notes.some((n) => n.sides)).toBe(true);
    expect(notes.some((n) => !n.sides)).toBe(true);
    const low: LowJunk = { below: 65, min: 0, max: 2, sides: [{ prefixes: [0], suffixes: [0, 1, 2] }, { prefixes: [1], suffixes: [0, 2] }] };
    expect(WORDS.en.m.lowJunk(low)).toBe(
      'Unlocked junk modifiers below level 65: 0 prefixes and 0–2 suffixes, or 1 prefix and 0 or 2 suffixes'
    );
    expect(WORDS.zh.m.lowJunk(low).replaceAll('\u00a0', ' ')).toBe(
      '沒鎖的雜詞裡，需求等級低於 65 的有：前綴 0 條、後綴 0–2 條，或前綴 1 條、後綴 0或2 條'
    );
  });

  it('lists single and stacked Greater Exaltation omens with tiered Exalted Orb materials', () => {
    const { ctx } = solveGoal(TEST_GOALS[0]);
    const st = { rarity: 2 as const, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    expect(actionMaterials('OMEN_GREATER_EXALT', st, ctx).map((m) => m.name)).toEqual([
      'Omen of Greater Exaltation',
      'Exalted Orb',
    ]);
    expect(actionMaterials('OMEN_GREATER_EXALT_PERFECT', st, ctx).map((m) => m.name)).toEqual([
      'Omen of Greater Exaltation',
      'Perfect Exalted Orb',
    ]);
    expect(actionMaterials('OMEN_SINISTRAL_GREATER_EXALT_GREATER', st, ctx).map((m) => m.name)).toEqual([
      'Omen of Sinistral Exaltation',
      'Omen of Greater Exaltation',
      'Greater Exalted Orb',
    ]);
    expect(actionMaterials('OMEN_DEXTRAL_GREATER_EXALT', st, ctx).map((m) => m.name)).toEqual([
      'Omen of Dextral Exaltation',
      'Omen of Greater Exaltation',
      'Exalted Orb',
    ]);
  });
});

// Each of these once sent a concrete item round in circles: the model merged items that behave differently.
describe('Concrete items never get stuck on the solved policy', () => {
  const abyss = (group: string, side: 'P' | 'S'): CraftingTargetSpec => ({ ...t(group, side, 65), isDesecrated: true });
  const stuck: Readonly<Record<string, readonly [baseId: string, targets: readonly CraftingTargetSpec[]]>> = {
    'abyss target blocked from the other side, abyss junk fractured': [
      SWORD, [abyss('DamageWhileActiveBuriedBlades', 'P'), t('AilmentEffect', 'S', 55), t('MaximumRage', 'S', 55)],
    ],
    'low tiers of a target hold its group': [SWORD, [t('LocalPhysicalDamagePercent', 'P', 75), t('LightningDamage', 'P', 75)]],
    'only a level 1 abyss modifier wanted on a jewel': [
      'Metadata/Items/Jewels/JewelStr', [{ ...abyss('AbyssJewelMod', 'P'), modId: 'AbyssModJewelPrefixAbyssalWastingEffect', minReq: 1 }],
    ],
    'Dusk Ring, 4 / 2, with an abyss prefix': [
      'Metadata/Items/Rings/FourRingLake1',
      [abyss('AttackDamage', 'P'), t('ColdDamage', 'P', 60), t('ColdDamagePercentage', 'P', 45), t('FireDamage', 'P', 60), t('ColdResistance', 'S', 60)],
    ],
    'Gloam Amulet, 2 / 4, with an abyss suffix': [
      'Metadata/Items/Amulets/FourAmuletLake2',
      [t('IncreasedLife', 'P', 54), abyss('AuraEffect', 'S'), t('AllResistances', 'S', 45), t('Dexterity', 'S', 45), t('Strength', 'S', 45)],
    ],
    'Penumbra Ring, 5 / 1': [
      'Metadata/Items/Rings/FourRingLake3',
      [...['ColdDamage', 'ColdDamagePercentage', 'FireDamage', 'FireDamagePercentage'].map((g) => t(g, 'P', 45)), t('ColdResistance', 'S', 45)],
    ],
    'Tenebrous Ring, 1 / 5': [
      'Metadata/Items/Rings/FourRingLake4',
      [t('IncreasedLife', 'P', 45), ...['ColdResistance', 'FireResistance', 'LightningResistance', 'Dexterity'].map((g) => t(g, 'S', 45))],
    ],
    'Twisted Amulet, 2 / 3': [
      'Metadata/Items/Amulets/FourAmuletDelirium1',
      [t('IncreasedLife', 'P', 54), t('AllResistances', 'S', 45), t('Dexterity', 'S', 45)],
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

  const extraStuck: readonly {
    readonly name: string;
    readonly fixture: GoalFixture;
    readonly magicStart?: MagicStartSpec;
    readonly off?: readonly string[];
    readonly trials?: number;
    readonly maxStepsPerTrial?: number;
  }[] = [
    {
      name: 'magic start without Transmutation, so no new base',
      fixture: { ...TEST_GOALS[0], targets: TEST_GOALS[0].targets.slice(0, 2) },
      magicStart: {
        modIds: ['LocalIncreasedPhysicalDamagePercent7', 'LocalIncreasedCriticalStrikeChance1'],
      },
      off: ['transmute'],
    },
    {
      name: 'Elegant Wraps + Serle with two-attribute abyss suffix',
      fixture: {
        id: '',
        title: '',
        description: '',
        baseId: 'Metadata/Items/Armours/Gloves/FourGlovesDexInt2Endgame',
        ilvl: 82,
        runes: ['serle'],
        targets: [
          { ...abyss('Dexterity', 'S'), modId: 'AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence' },
          t('LocalAttributeRequirements', 'S', 60),
        ],
      },
      maxStepsPerTrial: 3000,
    },
    {
      name: 'Sirenscale Gloves + Serle with two-attribute abyss suffix',
      fixture: {
        id: '',
        title: '',
        description: '',
        baseId: 'Metadata/Items/Armours/Gloves/FourGlovesInt6Endgame',
        ilvl: 82,
        runes: ['serle'],
        targets: [
          { ...abyss('Dexterity', 'S'), modId: 'AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence' },
          t('IncreasedAttackSpeed', 'S', 60),
        ],
      },
      maxStepsPerTrial: 3000,
    },
    {
      name: 'Warded Helm Magic start Strength2 with Strength+Intelligence abyss suffix',
      fixture: {
        id: '',
        title: '',
        description: '',
        baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrDex2Endgame',
        ilvl: 82,
        targets: [
          { ...abyss('Strength', 'S'), modId: 'AbyssModArmourJewelleryAmanamuSuffixStrengthAndIntelligence' },
          t('BaseLocalDefences', 'P', 46),
        ],
      },
      magicStart: { modIds: ['Strength2'] },
      maxStepsPerTrial: 3000,
    },
  ];
  for (const mcCase of extraStuck) {
    it(mcCase.name, () => {
      const { ctx, graph, sol } = solveGoal({
        ...mcCase.fixture,
        ...(mcCase.magicStart ? { magicStart: mcCase.magicStart } : {}),
        ...(mcCase.off ? { disabledCurrencies: mcCase.off } : {}),
      });
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[graph.startId], {
        trials: mcCase.trials ?? 5000,
        ...(mcCase.maxStepsPerTrial ? { maxStepsPerTrial: mcCase.maxStepsPerTrial } : {}),
      });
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
    enabledMechanisms: CraftingGoal['enabledMechanisms'] = ALL_MECHANISMS_ENABLED
  ) => {
    const { ctx, graph, sol } = solveGoal({ ...fixture, magicStart }, enabledMechanisms);
    const map = extractRouteMap(graph, sol);
    return { ctx, graph, sol, map };
  };

  const assertBellmanAndUses = (map: RouteMap) => {
    const stepById = new Map(map.steps.map((s) => [s.id, s]));
    expect(stepById.size).toBe(map.steps.length);
    const uses = map.steps.reduce((a, s) => a + s.uses, 0);
    expect(uses / map.expectedSteps).toBeCloseTo(1, 3);
    const situations = map.steps.flatMap((s) => s.situations);
    const ids = new Set(situations.map((s) => s.id));
    expect(ids.size).toBe(situations.length);
    for (const s of situations) {
      expect(s.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
      for (const o of s.outcomes) {
        if (o.nextSituationId) {
          expect(ids.has(o.nextSituationId)).toBe(true);
          expect(o.nextStepId).not.toBeNull();
          const targetStep = stepById.get(o.nextStepId!);
          expect(targetStep).toBeDefined();
          expect(targetStep!.situations.some((x) => x.id === o.nextSituationId)).toBe(true);
        } else {
          expect(o.nextStepId).toBeNull();
        }
      }
      const after = s.outcomes.reduce((a, o) => a + o.prob * o.remaining, 0);
      expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
    }
  };

  it('never sends a Magic item back to a white base when Transmutation is off', () => {
    const magicStart = { modIds: ['LocalIncreasedPhysicalDamagePercent7', 'LocalIncreasedCriticalStrikeChance1'] };
    const fixture = { ...physBow4, targets: physBow4.targets.slice(0, 2), disabledCurrencies: ['transmute'] };
    const { graph, sol, map } = solveMagicRoute(fixture, magicStart);
    expect(sol.converged).toBe(true);
    expect(graph.actionsByState.flat().some((a) => a.isRestart)).toBe(false);
    expect(map.magic).toMatchObject({ freshSteps: Infinity, discardFirst: false });
    expect(map.bases).toBe(0);
    expect(map.steps.flatMap((s) => s.situations.flatMap((x) => x.outcomes)).some((o) => o.kind === 'restart')).toBe(false);
    assertBellmanAndUses(map);
    // Being able to replace the item can only help.
    const free = solveMagicRoute({ ...fixture, disabledCurrencies: [] }, magicStart).map;
    expect(map.expectedSteps).toBeGreaterThanOrEqual(free.expectedSteps * 0.999);
    // With no way to undo a bad modifier, nothing is certain to work.
    const goal = { ...fixture, magicStart, disabledCurrencies: ['transmute', 'annul', 'chaos'], enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
    const doomed = buildMdpGraph(resolveGoalContext(resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY), goal));
    expect(doomed.isGoal.includes(1)).toBe(false);
  });

  it('phys_bow_4 2T magic start (white fallback) starts from the magic item and beats white bases', () => {
    const { map } = solveMagicRoute(physBow4, {
      modIds: ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'],
    });
    expect(map.magic).not.toBeNull();
    expect(map.expectedSteps).toBeLessThan(map.magic!.freshSteps);
    expect(map.magic!.discardFirst).toBe(false);
    expect(map.bases).toBeGreaterThanOrEqual(0);
    expect(map.steps[0].stepId).toBe('ESSENCE_REGAL');
    expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
    assertBellmanAndUses(map);
  });

  it('phys_bow_4 2T magic start (omens off) and endgame_bow_6 2T include white-base fallback NEW_BASE_TRANSMUTE', () => {
    const noOmens = solveMagicRoute(
      physBow4,
      {
        modIds: ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'],
      },
      { ...ALL_MECHANISMS_ENABLED, omens: false }
    ).map;
    const endgame = solveMagicRoute(TEST_GOALS[2], {
      modIds: ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'],
    }).map;

    for (const map of [noOmens, endgame]) {
      expect(map.magic).not.toBeNull();
      expect(map.expectedSteps).toBeLessThan(map.magic!.freshSteps);
      expect(map.magic!.discardFirst).toBe(false);
      expect(map.bases).toBeGreaterThan(0);
      expect(map.steps.some((s) => s.stepId === 'NEW_BASE_TRANSMUTE')).toBe(true);
      expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
      const restartSit = map.steps.flatMap((s) => s.situations).find((s) => s.id === map.restartSituationId);
      expect(restartSit?.stepId).toBe('NEW_BASE_TRANSMUTE');
      assertBellmanAndUses(map);
    }
  });

  it('phys_bow_4 1T + low junk S (white fallback) keeps the rare T2 %Phys prefix under calibrated weights', () => {
    const { map } = solveMagicRoute(physBow4, {
      modIds: ['LocalIncreasedPhysicalDamagePercent7', 'LocalIncreasedCriticalStrikeChance1'],
    });
    expect(map.magic).not.toBeNull();
    expect(map.magic!.discardFirst).toBe(false);
    expect(map.expectedSteps).toBeLessThan(map.magic!.freshSteps);
    expect(map.steps.length).toBeGreaterThan(0);
    assertBellmanAndUses(map);
  });

  it('boots_rib 1T + low-tier FireResistance blocker picks forgemark/annul on the suffix', () => {
    const withAll = solveMagicRoute(bootsRib, {
      modIds: ['MovementVelocity6', 'FireResist1'],
    });
    expect(withAll.map.steps[0].stepId).toBe('FORGEMARK_S');
    expect(withAll.map.bases).toBe(0);
    assertBellmanAndUses(withAll.map);

    const withOmensNoFm = solveMagicRoute(
      bootsRib,
      {
        modIds: ['MovementVelocity6', 'FireResist1'],
      },
      { ...ALL_MECHANISMS_ENABLED, forgemark: false }
    );
    expect(withOmensNoFm.map.steps[0].stepId).toBe('OMEN_DEXTRAL_ANNUL');
    expect(withOmensNoFm.map.bases).toBe(0);
    assertBellmanAndUses(withOmensNoFm.map);

    const withoutOmens = solveMagicRoute(
      bootsRib,
      {
        modIds: ['MovementVelocity6', 'FireResist1'],
      },
      { ...ALL_MECHANISMS_ENABLED, forgemark: false, omens: false }
    );
    expect(withoutOmens.map.steps[0].stepId).toBe('ANNUL');
    assertBellmanAndUses(withoutOmens.map);
  });

  it('isolates Magic-start Step 1 from post-restart REGAL on Slipstrike Vest (gyIgpUi)', () => {
    const slipstrikeFixture: GoalFixture = {
      id: 'gyIgpUi_slipstrike',
      title: 'Slipstrike Vest 3P Evasion + Deflection + Any 2 Ele Res T1',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex6Endgame',
      ilvl: 82,
      targets: [
        t('DefencesPercent', 'P', 75),
        t('EvasionAppliesToDeflection', 'S', 81),
        t('BaseLocalDefencesAndDefencePercent', 'P', 78),
        t('BaseLocalDefences', 'P', 79),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 82, pool: { id: 'any_res', count: 2 } },
      ],
    };
    const startMods: MagicStartSpec = {
      modIds: ['LocalIncreasedEvasionRatingPercent8', 'EvasionGrantsDeflection6'],
    };

    const { ctx, map } = solveMagicRoute(slipstrikeFixture, startMods);
    assertRouteMap(ctx, map);
    expect(map.magic).not.toBeNull();
    expect(map.magic!.discardFirst).toBe(false);
    expect(map.bases).toBeGreaterThan(1);

    // Step 1 contains strictly the starting Magic item with 1 use.
    const step1 = map.steps[0];
    expect(step1.stepId).toBe('REGAL');
    expect(step1.isStartOnly).toBe(true);
    expect(step1.situations).toHaveLength(1);
    expect(step1.situations[0].id).toBe(map.startSituationId);
    expect(step1.uses).toBeCloseTo(1, 6);
    expect(step1.situations[0].visits).toBeCloseTo(1, 6);

    // Post-restart REGAL is a separate step placed in its natural chronological order after NEW_BASE_TRANSMUTE.
    const regalSteps = map.steps.filter((s) => s.stepId === 'REGAL');
    expect(regalSteps).toHaveLength(2);
    const postRegal = regalSteps[1];
    expect(postRegal.id).not.toBe(step1.id);
    expect(postRegal.afterRestartOnly).toBe(true);
    expect(postRegal.situations.length).toBeGreaterThan(1);
    const transmuteIdx = map.steps.findIndex((s) => s.stepId === 'NEW_BASE_TRANSMUTE');
    const augmentIdx = map.steps.findIndex((s) => s.stepId === 'AUGMENT');
    const postRegalIdx = map.steps.findIndex((s) => s.id === postRegal.id);
    expect(transmuteIdx).toBeGreaterThan(0);
    expect(augmentIdx).toBeGreaterThan(transmuteIdx);
    expect(postRegalIdx).toBeGreaterThan(transmuteIdx);

    // Total Regal uses match shopping list and conserve visits across Step 1 + post-restart REGAL.
    const totalRegalUses = step1.uses + postRegal.uses;
    const regalMat = map.shopping.filter((m) => m.name.includes('Regal Orb')).reduce((a, m) => a + m.count, 0);
    expect(regalMat).toBeCloseTo(totalRegalUses, 6);

    // Re-rolling the starting item's exact mods on a fresh base lives in postRegal, not Step 1.
    const startLook = step1.situations[0].id.split('|')[0];
    const rerolledStartSit = postRegal.situations.find((s) => s.id.split('|')[0] === startLook);
    expect(rerolledStartSit).toBeDefined();
    expect(rerolledStartSit!.id).not.toBe(map.startSituationId);

    // No non-Step-1 situation links back to Step 1; white-base steps reaching startId link to postRegal.
    const nonStartSits = map.steps.slice(1).flatMap((s) => s.situations);
    let linksToRerolledStart = 0;
    for (const s of nonStartSits) {
      for (const o of s.outcomes) {
        expect(o.nextStepId).not.toBe(step1.id);
        expect(o.nextSituationId).not.toBe(map.startSituationId);
        if (o.nextSituationId === rerolledStartSit!.id) {
          expect(o.nextStepId).toBe(postRegal.id);
          linksToRerolledStart++;
        }
      }
    }
    expect(linksToRerolledStart).toBeGreaterThan(0);

    // Edge case: canRestart = false (Transmutation off) does not create a duplicate REGAL step.
    const noRestart = solveMagicRoute({ ...slipstrikeFixture, disabledCurrencies: ['transmute'] }, startMods);
    assertRouteMap(noRestart.ctx, noRestart.map);
    const noRestartRegals = noRestart.map.steps.filter((s) => s.stepId === 'REGAL');
    expect(noRestartRegals).toHaveLength(1);
    expect(noRestartRegals[0].isStartOnly).toBeUndefined();
    expect(noRestartRegals[0].afterRestartOnly).toBeUndefined();
    expect(noRestartRegals[0].situations).toHaveLength(1);

    // Edge case: white-base start (startId === 0) is unchanged.
    const white = solveGoal(slipstrikeFixture);
    const whiteMap = extractRouteMap(white.graph, white.sol);
    assertRouteMap(white.ctx, whiteMap);
    expect(whiteMap.steps[0].stepId).toBe('NEW_BASE_TRANSMUTE');
    expect(whiteMap.steps.some((s) => s.isStartOnly || s.afterRestartOnly)).toBe(false);
    expect(whiteMap.steps.filter((s) => s.stepId === 'REGAL')).toHaveLength(1);

    // Edge case: discardFirst = true (worthless double-blocker Magic start with forgemark off) is unchanged.
    const junkStart = solveMagicRoute(
      slipstrikeFixture,
      { modIds: ['LocalIncreasedEvasionRating1', 'FireResist1'] },
      { ...ALL_MECHANISMS_ENABLED, forgemark: false }
    );
    assertRouteMap(junkStart.ctx, junkStart.map);
    expect(junkStart.map.magic?.discardFirst).toBe(true);
    expect(junkStart.map.steps[0].stepId).toBe('NEW_BASE_TRANSMUTE');
    expect(junkStart.map.steps.some((s) => s.isStartOnly || s.afterRestartOnly)).toBe(false);
  });

  it('handles non-REGAL Magic starts cleanly (ESSENCE_REGAL split and 1-mod AUGMENT start)', () => {
    // Non-REGAL split: endgame_bow_6 2T starts with ESSENCE_REGAL and restarts onto white bases that also use ESSENCE_REGAL.
    const { ctx: bowCtx, map: bowMap } = solveMagicRoute(TEST_GOALS[2], {
      modIds: ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'],
    });
    assertRouteMap(bowCtx, bowMap);
    expect(bowMap.steps[0].stepId).toBe('ESSENCE_REGAL');
    expect(bowMap.steps[0].situations).toHaveLength(1);
    expect(bowMap.steps[0].situations[0].id).toBe(bowMap.startSituationId);
    expect(bowMap.steps[0].uses).toBeCloseTo(1, 6);
    const essSteps = bowMap.steps.filter((s) => s.stepId === 'ESSENCE_REGAL');
    if (essSteps.length > 1) {
      expect(bowMap.steps[0].isStartOnly).toBe(true);
      const transmuteIdx = bowMap.steps.findIndex((s) => s.stepId === 'NEW_BASE_TRANSMUTE');
      const postEssIdx = bowMap.steps.findIndex((s) => s.id === essSteps[1].id);
      expect(postEssIdx).toBeGreaterThan(transmuteIdx);
      for (const s of bowMap.steps.slice(1).flatMap((x) => x.situations)) {
        for (const o of s.outcomes) {
          expect(o.nextStepId).not.toBe(bowMap.steps[0].id);
          expect(o.nextSituationId).not.toBe(bowMap.startSituationId);
        }
      }
    }

    // 1-mod Magic start with AUGMENT (can have non-restarting occB loop via Annul or post-restart AUGMENT).
    const { ctx: augCtx, map: augMap } = solveMagicRoute(physBow4, {
      modIds: ['LocalIncreasedPhysicalDamagePercent7'],
    });
    assertRouteMap(augCtx, augMap);
    expect(augMap.magic?.discardFirst).toBe(false);
    expect(augMap.steps[0].situations).toHaveLength(1);
    expect(augMap.steps[0].situations[0].id).toBe(augMap.startSituationId);
    if (augMap.steps[0].isStartOnly) {
      const sameSteps = augMap.steps.filter((s) => s.stepId === augMap.steps[0].stepId);
      expect(sameSteps).toHaveLength(2);
      const transmuteIdx = augMap.steps.findIndex((s) => s.stepId === 'NEW_BASE_TRANSMUTE');
      const postIdx = augMap.steps.findIndex((s) => s.id === sameSteps[1].id);
      expect(postIdx).toBeGreaterThan(transmuteIdx);
    }
  });
});

describe('Flexible resistance and attribute pool route maps', () => {
  const poolCases: readonly GoalFixture[] = [
    {
      id: 'corsair_any_res_t2',
      title: 'Corsair Coat 3P + Defl + Any 2 of 4 Res T2+',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        t('BaseLocalDefences', 'P', 75),
        t('DefencesPercent', 'P', 65),
        t('BaseLocalDefencesAndDefencePercent', 'P', 60),
        t('EvasionAppliesToDeflection', 'S', 66),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
    },
    {
      id: 'corsair_any_res_t3_essence',
      title: 'Corsair Coat 1P + Defl + Any 2 of 4 Res T3+ (Magic FireResist7)',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        t('BaseLocalDefences', 'P', 60),
        t('EvasionAppliesToDeflection', 'S', 48),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
      magicStart: { modIds: ['FireResist7'] },
    },
    {
      id: 'amulet_any_attr_desecrated',
      title: 'Amulet Life + Any 2 Attr + Desecrated Aura',
      description: '',
      baseId: 'Metadata/Items/Amulets/FourAmulet8',
      ilvl: 82,
      targets: [
        t('IncreasedLife', 'P', 54),
        { id: 'pool|S|any_attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 66, pool: { id: 'any_attr', count: 2 } },
        { id: 'aura', label: '光環效果', side: 'S', isDesecrated: true, group: 'AuraEffect', modId: 'AbyssModAmuletAmanamuSuffixAuraMagnitude', minReq: 65 },
      ],
    },
    {
      id: 'gloam_ring_dual_pools',
      title: 'Gloam Ring Life + Any 2 Res (incl Chaos) + Any 1 Attr',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        t('IncreasedLife', 'P', 46),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
        { id: 'pool|S|any_attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 66, pool: { id: 'any_attr', count: 1 } },
      ],
    },
    {
      id: 'gloam_ring_desecrated_fire7',
      title: 'Gloam Ring Rare desecrated FireResist7 -> Life + Any 2 Res',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        t('IncreasedLife', 'P', 54),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2 } },
      ],
      rareStart: { modIds: ['FireResist7', 'IncreasedLife7'], desecrated: 'FireResist7' },
    },
    {
      id: 'gloves_str_dex_any_attr2_t74',
      title: 'Gloves Str/Dex Life + Any 2 Attr T74+',
      description: '',
      baseId: 'Metadata/Items/Armours/Gloves/FourGlovesStrDex4Endgame',
      ilvl: 82,
      targets: [
        t('IncreasedLife', 'P', 54),
        { id: 'pool|S|any_attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 74, pool: { id: 'any_attr', count: 2 } },
      ],
    },
    {
      id: 'helmet_ilvl50_any_res2',
      title: 'Helmet ilvl 50 Life + Any 2 Res minReq 48',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 50,
      targets: [
        t('IncreasedLife', 'P', 16),
        { id: 'pool|S|any_res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 48, pool: { id: 'any_res', count: 2 } },
      ],
    },
  ];

  for (const c of poolCases) {
    it(`${c.id}: reconciles and avoids look-alike collisions`, () => {
      const { ctx, graph, sol } = solveGoal(c);
      const map = extractRouteMap(graph, sol);
      assertRouteMap(ctx, map);
      if (c.id === 'corsair_any_res_t3_essence') {
        expect(map.shopping.some((m) => m.nameZh === '未持有的高階火/冰/電精髓任選一顆')).toBe(true);
        expect(map.shopping.some((m) => m.name === 'Any unheld Greater Fire/Cold/Lightning Res Essence')).toBe(true);
      }
    });
  }

  it('tracks Warping Rune consumption in route.runes and shopping and never gets stuck', () => {
    const glovesId = 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame';
    const { ctx, graph, sol } = solveGoal({
      id: 'kolr_serle_route',
      title: 'Kolr + Serle Gloves',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['kolr', 'serle'],
      targets: [
        t('IncreasedLife', 'P', 60),
        { id: 'proj', label: '+2 Proj Skills', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modIds: ['MarksmanInfluenceProjectileSkills2'], minReq: 65 },
        t('FireResistance', 'S', 71),
        t('ColdResistance', 'S', 71),
      ],
    });
    const map = extractRouteMap(graph, sol);
    assertRouteMap(ctx, map);
    expect(map.bases).toBeGreaterThan(1);
    expect(map.runes?.map((r) => r.name)).toEqual(["Kolr's Hunt", "Serle's Triumph"]);
    for (const r of map.runes!) {
      expect(r.count).toBeCloseTo(map.bases, 6);
      const inShop = map.shopping.find((m) => m.name === r.name);
      expect(inShop?.count).toBeCloseTo(map.bases, 6);
    }
  });

  it('orders frequent early Magic steps ahead of rare or late-stage Forgemark steps', () => {
    const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));

    // Balanced boots_3: rare FORGEMARK_S (~0.1 uses) must not sort ahead of high-frequency early AUGMENT.
    const bootsGoal: CraftingGoal = {
      id: 'boots_3_balanced_order',
      title: '',
      description: '',
      baseId: 'Metadata/Items/Armours/Boots/FourBootsStr6Endgame',
      ilvl: 82,
      targets: [t('MovementVelocity', 'P', 82), t('FireResistance', 'S', 60), t('ChaosResistance', 'S', 30)],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      costModel: costModelFor('balanced', snapshot, DEFAULT_BASE_PRICE),
    };
    const bootsPool = resolveWeaponPool(dataset, bootsGoal.baseId, bootsGoal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const bootsGraph = buildMdpGraph(resolveGoalContext(bootsPool, bootsGoal));
    const bootsSol = solvePolicy(bootsGraph);
    const bootsMap = routeOf(bootsGraph, bootsSol);
    expect(ambiguousLowJunk(bootsMap)).toEqual([]);
    expect(bootsMap.steps[0].stepId).toBe('NEW_BASE_TRANSMUTE');
    const bootsAugIdx = bootsMap.steps.findIndex((s) => s.stepId === 'AUGMENT');
    const bootsFmIdx = bootsMap.steps.findIndex((s) => s.stepId === 'FORGEMARK_P' || s.stepId === 'FORGEMARK_S');
    expect(bootsAugIdx).toBe(1);
    if (bootsFmIdx !== -1) expect(bootsFmIdx).toBeGreaterThan(bootsAugIdx);

    // Rare-only Raw Bloodstone on Jewel: Forgemark must always appear after early Magic REGAL.
    const jewelGoal: CraftingGoal = {
      id: 'jewel_3_balanced_order',
      title: '',
      description: '',
      baseId: TIMELOST_RUBY,
      ilvl: 82,
      targets: TIMELOST_RUBY_TARGETS,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      costModel: costModelFor('balanced', snapshot, DEFAULT_BASE_PRICE),
    };
    const jewelPool = resolveWeaponPool(dataset, jewelGoal.baseId, jewelGoal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const jewelGraph = buildMdpGraph(resolveGoalContext(jewelPool, jewelGoal));
    const jewelSol = solvePolicy(jewelGraph);
    const jewelMap = routeOf(jewelGraph, jewelSol);
    expect(ambiguousLowJunk(jewelMap)).toEqual([]);
    expect(jewelMap.steps[0].stepId).toBe('NEW_MAGIC_BASE');
    const jewelRegalIdx = jewelMap.steps.findIndex((s) => s.stepId === 'REGAL');
    const jewelFmIdx = jewelMap.steps.findIndex((s) => s.stepId === 'FORGEMARK_P' || s.stepId === 'FORGEMARK_S');
    expect(jewelRegalIdx).toBeGreaterThan(0);
    if (jewelFmIdx !== -1) expect(jewelFmIdx).toBeGreaterThan(jewelRegalIdx);
  }, 60_000);
});
