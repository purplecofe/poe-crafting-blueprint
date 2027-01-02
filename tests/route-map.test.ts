import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costModelFor, DEFAULT_BASE_PRICE } from '../src/data/effort';
import { resolveWeaponPool } from '../src/data/loader';
import { toExaltedPriceBook } from '../src/data/prices';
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
import { solvePolicy } from '../src/solver/solveRoute';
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
          console.log(`# ${m.steps[s.id][0]} (${s.id}) uses=${s.uses.toFixed(2)} sits=${s.situations.length}`);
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
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[0], { trials: 5000 });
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
      name: 'magic start without Transmutation',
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
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[0], {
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

  const TWO_TARGETS = ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'];
  const NO_OMENS = { ...ALL_MECHANISMS_ENABLED, omens: false };

  it.each<[string, GoalFixture, readonly string[], CraftingGoal['enabledMechanisms']]>([
    ['two targets', physBow4, TWO_TARGETS, NO_OMENS],
    ['two targets of six', TEST_GOALS[2], TWO_TARGETS, ALL_MECHANISMS_ENABLED],
    ['a target and junk', physBow4, ['LocalIncreasedPhysicalDamagePercent7', 'LocalIncreasedCriticalStrikeChance1'], NO_OMENS],
    ['one target', physBow4, ['LocalIncreasedPhysicalDamagePercent7'], ALL_MECHANISMS_ENABLED],
    ['Transmutation off', { ...physBow4, disabledCurrencies: ['transmute'] }, TWO_TARGETS, NO_OMENS],
  ])('starts over from the same Magic item, never from a white base: %s', (_, fixture, modIds, mechanisms) => {
    const { ctx, graph, sol, map } = solveMagicRoute(fixture, { modIds }, mechanisms);
    expect(sol.converged).toBe(true);
    expect(graph.states[0]).toEqual(ctx.ownStart!.state);
    expect(graph.states.every((st) => st.rarity > 0)).toBe(true);
    for (const a of graph.actionsByState.flat()) if (a.isRestart) expect([...a.targets]).toEqual([0]);

    assertRouteMap(ctx, map);
    assertBellmanAndUses(map);
    expect(map.ownRarity).toBe(1);
    expect(map.steps.some((s) => s.id === 'NEW_BASE_TRANSMUTE')).toBe(false);
    expect(map.startSituationId).toBe(map.steps[0].situations[0].id);
    const gaveUp = map.steps.flatMap((s) => s.situations).reduce(
      (sum, s) => sum + s.visits * s.outcomes.reduce((p, o) => p + (o.kind === 'restart' ? o.prob : 0), 0), 0);
    expect(map.bases).toBeGreaterThan(0);
    expect(gaveUp / map.bases).toBeCloseTo(1, 3);

    const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[0], { trials: 3000, values: sol.stepV });
    expect(mc.missingPolicyHits + mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(5);
  }, 60_000);

  it('boots_rib 1T + low-tier FireResistance blocker picks forgemark/annul on the suffix', () => {
    const withAll = solveMagicRoute(bootsRib, {
      modIds: ['MovementVelocity6', 'FireResist1'],
    });
    expect(withAll.map.steps[0].id).toBe('FORGEMARK_S');
    expect(withAll.map.bases).toBe(0);
    assertBellmanAndUses(withAll.map);

    const withOmensNoFm = solveMagicRoute(
      bootsRib,
      {
        modIds: ['MovementVelocity6', 'FireResist1'],
      },
      { ...ALL_MECHANISMS_ENABLED, forgemark: false }
    );
    expect(withOmensNoFm.map.steps[0].id).toBe('OMEN_DEXTRAL_ANNUL');
    expect(withOmensNoFm.map.bases).toBe(0);
    assertBellmanAndUses(withOmensNoFm.map);

    const withoutOmens = solveMagicRoute(
      bootsRib,
      {
        modIds: ['MovementVelocity6', 'FireResist1'],
      },
      { ...ALL_MECHANISMS_ENABLED, forgemark: false, omens: false }
    );
    expect(withoutOmens.map.steps[0].id).toBe('ANNUL');
    assertBellmanAndUses(withoutOmens.map);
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
    const bootsMap = extractRouteMap(bootsGraph, bootsSol);
    expect(ambiguousLowJunk(bootsMap)).toEqual([]);
    expect(bootsMap.steps[0].id).toBe('NEW_BASE_TRANSMUTE');
    const bootsAugIdx = bootsMap.steps.findIndex((s) => s.id === 'AUGMENT');
    const bootsFmIdx = bootsMap.steps.findIndex((s) => s.id === 'FORGEMARK_P' || s.id === 'FORGEMARK_S');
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
    const jewelMap = extractRouteMap(jewelGraph, jewelSol);
    expect(ambiguousLowJunk(jewelMap)).toEqual([]);
    expect(jewelMap.steps[0].id).toBe('NEW_MAGIC_BASE');
    const jewelRegalIdx = jewelMap.steps.findIndex((s) => s.id === 'REGAL');
    const jewelFmIdx = jewelMap.steps.findIndex((s) => s.id === 'FORGEMARK_P' || s.id === 'FORGEMARK_S');
    expect(jewelRegalIdx).toBeGreaterThan(0);
    if (jewelFmIdx !== -1) expect(jewelFmIdx).toBeGreaterThan(jewelRegalIdx);
  }, 60_000);

  it('downgrades non-advancing target hits and locks to neutral and sorts advancing outcomes first', () => {
    const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));

    // a. 80-div Magic-start Holy Longsword: hitting flat phys or hybrid on AUGMENT_PERFECT goes straight to ANNUL.
    const swordGoal: CraftingGoal = {
      id: 'holy_longsword_80div_magic',
      title: '',
      description: '',
      baseId: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword14Endgame',
      ilvl: 82,
      targets: [
        { ...t('PhysicalDamage', 'P', 75), modId: 'LocalAddedPhysicalDamageTwoHand9' },
        { ...t('MaximumRage', 'S', 75), modId: 'MaximumRageTwoHand2' },
        { ...t('LocalPhysicalDamagePercent', 'P', 82), modId: 'LocalIncreasedPhysicalDamagePercent8' },
        { ...t('LocalIncreasedPhysicalDamagePercentAndAccuracyRating', 'P', 81), modId: 'LocalIncreasedPhysicalDamagePercentAndAccuracyRating8' },
        { ...t('IncreaseSocketedGemLevel', 'S', 81), modId: 'GlobalMeleeSkillGemLevelTwoHandWeapon5' },
        { ...t('IncreasedAttackSpeed', 'S', 77), modId: 'LocalIncreasedAttackSpeed8' },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      magicStart: { modIds: ['LocalAddedPhysicalDamageTwoHand9', 'MaximumRageTwoHand2'] },
      costModel: costModelFor('balanced', snapshot, 80 * snapshot.rates.exalted),
    };
    const swordPool = resolveWeaponPool(dataset, swordGoal.baseId, swordGoal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const swordGraph = buildMdpGraph(resolveGoalContext(swordPool, swordGoal));
    const swordSol = solvePolicy(swordGraph);
    const swordMap = extractRouteMap(swordGraph, swordSol);
    expect(swordMap.steps[0].id).toBe('ANNUL');
    const augStep = swordMap.steps.find((s) => s.id === 'AUGMENT')!;
    const holdingRage = augStep.situations.find(
      (s) =>
        s.rarity === 1 &&
        s.board.prefixes.every((x) => x.kind === 'empty') &&
        s.board.suffixes.length === 1 &&
        s.board.suffixes[0].kind === 'hit' &&
        s.board.suffixes[0].target === 1 &&
        s.materials.some((m) => m.name === 'Perfect Orb of Augmentation')
    );
    expect(holdingRage).toBeDefined();
    expect(holdingRage!.outcomes[0].tone).toBe('good');
    expect(holdingRage!.outcomes[0].text).toMatchObject({ type: 'gained', gained: [2] });
    expect(holdingRage!.outcomes[0].nextStepId).toBe('REGAL');
    const setbackFlat = holdingRage!.outcomes.find(
      (o) => o.text.type === 'gained' && o.text.gained.includes(0)
    );
    const setbackHybrid = holdingRage!.outcomes.find(
      (o) => o.text.type === 'gained' && o.text.gained.includes(3)
    );
    expect(setbackFlat).toBeDefined();
    expect(setbackFlat!.tone).toBe('neutral');
    expect(setbackFlat!.nextStepId).toBe('ANNUL');
    expect(holdingRage!.outcomes.indexOf(setbackFlat!)).toBeGreaterThan(0);
    expect(setbackHybrid).toBeDefined();
    expect(setbackHybrid!.tone).toBe('neutral');
    expect(setbackHybrid!.nextStepId).toBe('ANNUL');
    expect(holdingRage!.outcomes.indexOf(setbackHybrid!)).toBeGreaterThan(0);

    // b. phys_bow_4 Fracture in steps mode: locking target 0 improves expected steps; locking the others increases them.
    const { graph: bowGraph, sol: bowSol } = solveGoal(TEST_GOALS[0]);
    const bowMap = extractRouteMap(bowGraph, bowSol);
    const fracStep = bowMap.steps.find((s) => s.id === 'FRACTURE')!;
    const fracSit = fracStep.situations.find((s) => s.id === '2.13.0.1.0.-1.0.-1|FRACTURE');
    expect(fracSit).toBeDefined();
    expect(fracSit!.outcomes[0].tone).toBe('good');
    expect(fracSit!.outcomes[0].text).toEqual({ type: 'lockedTarget', target: 0 });
    const otherLocks = fracSit!.outcomes.filter(
      (o) => o.text.type === 'lockedTarget' && o.text.target !== 0
    );
    expect(otherLocks.length).toBeGreaterThan(0);
    for (const o of otherLocks) {
      expect(o.tone).toBe('neutral');
      expect(fracSit!.outcomes.indexOf(o)).toBeGreaterThan(0);
    }

    // c. Zero-cost NEW_MAGIC_BASE guard: basePrice=0 and no timeValue must not downgrade advancing hits with deltaV === 0.
    const jewelGoal: CraftingGoal = {
      id: 'timelost_ruby_zero_cost',
      title: '',
      description: '',
      baseId: TIMELOST_RUBY,
      ilvl: 82,
      targets: TIMELOST_RUBY_TARGETS,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      costModel: { mode: 'cost', prices: toExaltedPriceBook(snapshot), basePrice: 0 },
    };
    const jewelPool = resolveWeaponPool(dataset, jewelGoal.baseId, jewelGoal.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const jewelGraph = buildMdpGraph(resolveGoalContext(jewelPool, jewelGoal));
    const jewelSol = solvePolicy(jewelGraph);
    const jewelMap = extractRouteMap(jewelGraph, jewelSol);
    const newMagicSit = jewelMap.steps.find((s) => s.id === 'NEW_MAGIC_BASE')!.situations[0];
    const goodHits = newMagicSit.outcomes.filter((o) => o.text.type === 'gained' && o.tone === 'good');
    expect(goodHits.length).toBeGreaterThan(0);
  }, 60_000);
});
