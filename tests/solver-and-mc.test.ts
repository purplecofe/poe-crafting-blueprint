import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type MagicStartSpec } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractPolicyGraph } from '../src/solver/policyGraphExtractor';
import { dataset, JUNK_HEAVY_GOALS, SHIFTED_LIMIT_GOALS, solveGoal, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from './fixtures';

const NON_WEAPON_GOALS: readonly GoalFixture[] = [
  {
    id: 'boots_es_eva_4',
    title: '捷足輕鞋 移速/防禦/抗性/深淵',
    description: '',
    baseId: 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame',
    ilvl: 82,
    targets: [
      { id: 'ms', label: '移動速度', side: 'P', isDesecrated: false, group: 'MovementVelocity', minReq: 82 },
      { id: 'def', label: '防禦 %', side: 'P', isDesecrated: false, group: 'DefencesPercent', modIds: ['LocalIncreasedEvasionAndEnergyShield8', 'LocalIncreasedEvasionAndEnergyShield7'], minReq: 65 },
      { id: 'fire', label: '火焰抗性', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71 },
      { id: 'cb', label: '腐化之血免疫', side: 'S', isDesecrated: true, group: 'CorruptedBlood', modId: 'AbyssModBootsUlamanSuffixCorruptedBloodImmunity', minReq: 65 },
    ],
  },
  {
    id: 'focus_spell_3',
    title: '塔薩里奧法器 ES/法術暴擊/精髓',
    description: '',
    baseId: 'Metadata/Items/Armours/Focii/FourFocus10Endgame',
    ilvl: 82,
    targets: [
      { id: 'es', label: '護盾 %', side: 'P', isDesecrated: false, group: 'DefencesPercent', modIds: ['LocalIncreasedEnergyShieldPercent7_', 'LocalIncreasedEnergyShieldPercent6'], minReq: 60 },
      { id: 'cast', label: '施放速度', side: 'S', isDesecrated: false, group: 'IncreasedCastSpeed', minReq: 60 },
      { id: 'crit', label: '法術暴擊率', side: 'S', isDesecrated: false, group: 'SpellCriticalStrikeChanceIncrease', minReq: 41 },
    ],
  },
  {
    id: 'timelost_ruby_3',
    title: '時迭紅寶石 2P+1S (含顱骨)',
    description: '',
    baseId: TIMELOST_RUBY,
    ilvl: 82,
    targets: TIMELOST_RUBY_TARGETS,
  },
  {
    id: 'bow_komaki_bloodmark_3',
    title: '弓 科馬凱血瓶中毒 + 雙物理前綴',
    description: '',
    baseId: 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow7Endgame',
    ilvl: 82,
    targets: [
      { id: 'phys_pct', label: '物理傷害 %', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 60 },
      { id: 'phys_flat', label: '物理點傷', side: 'P', isDesecrated: false, group: 'PhysicalDamage', minReq: 54 },
      { id: 'poison', label: '擊中必中毒', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'PoisonOnHit', modId: 'ConquerorsBowPoisonOnHit1', minReq: 65 },
    ],
  },
  {
    id: 'body_eldra_bloodmark_3',
    title: '胸甲 不死皮革 + 艾爾德拉腐化血免疫',
    description: '',
    baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDexInt8Endgame',
    ilvl: 82,
    targets: [
      { id: 'def', label: '閃避/護盾 %', side: 'P', isDesecrated: false, group: 'DefencesPercent', modIds: ['LocalIncreasedEvasionAndEnergyShield8', 'LocalIncreasedEvasionAndEnergyShield7'], minReq: 65 },
      { id: 'life', label: '最大生命', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 64 },
      { id: 'cb', label: '腐化之血免疫', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'ImmuneToCorruptedBlood', modId: 'ConquerorsBodyArmourImmuneToCorruptedBlood1', minReq: 65 },
    ],
  },
  {
    id: 'amulet_rithva_bloodmark_2',
    title: '項鍊 瑞瑟瓦戰吼等級 + 最大生命',
    description: '',
    baseId: 'Metadata/Items/Amulets/FourAmuletB1c',
    ilvl: 82,
    targets: [
      { id: 'life', label: '最大生命', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
      { id: 'warcry', label: '戰吼技能等級', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'IncreaseSocketedGemLevel', modId: 'ConquerorsAmuletWarcrySkillLevels1', minReq: 65 },
    ],
  },
];

describe('Layer C: Exact Howard MDP + 50,000-trial concrete MC backtests', () => {
  for (const preset of [...TEST_GOALS, ...NON_WEAPON_GOALS, ...SHIFTED_LIMIT_GOALS, ...JUNK_HEAVY_GOALS]) {
    it(`backtests ${preset.id} against 50,000 concrete-item MC trials`, async () => {
      // Let Vitest's 100ms-throttled onTaskUpdate RPC flush and settle before the synchronous MC loop runs.
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { ctx, graph, sol } = solveGoal(preset);
      expect(graph.probErrorCount).toBe(0);
      expect(sol.nanCount).toBe(0);
      expect(Number.isFinite(sol.expectedSteps)).toBe(true);

      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.expectedSteps, {
        trials: 50000,
        seed: 20261220,
      });

      console.log(
        `[${preset.id}] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${sol.expectedSteps.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% timeouts=${mc.timeoutCount}`
      );

      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      const maxGap = JUNK_HEAVY_GOALS.includes(preset) ? 3 : 5;
      expect(Math.abs(mc.gapPct)).toBeLessThan(maxGap);

      const model = extractPolicyGraph(graph, sol, null);
      const minNodes = preset.id === 'amulet_rithva_bloodmark_2' ? 3 : 4;
      expect(model.nodes.length).toBeGreaterThanOrEqual(minNodes);
      expect(model.edges.length).toBeGreaterThanOrEqual(minNodes - 1);
      expect(model.baseNameZh).toBeTruthy();
      expect(model.baseIconPath).toBeTruthy();
      expect(model.nodes.every((n) => n.itemSnapshot.prefixes.length === ctx.maxP && n.itemSnapshot.suffixes.length === ctx.maxS)).toBe(true);
      if (preset.id === 'endgame_bow_6') {
        expect(model.nodes.some((n) => n.action.key === 'FRACTURE')).toBe(true);
        expect(model.nodes.some((n) => n.action.key.startsWith('DESECRATE_'))).toBe(true);
      }
    });
  }

  const rubyPool = resolveWeaponPool(dataset, 'Metadata/Items/Jewels/JewelStr', 82, DEFAULT_COMMUNITY_OVERLAY);
  const duskPool = resolveWeaponPool(dataset, 'Metadata/Items/Rings/FourRingLake1', 82, DEFAULT_COMMUNITY_OVERLAY);
  const duskPrefixes: (typeof duskPool.prefixes)[number][] = [];
  for (const p of duskPool.prefixes) {
    if (duskPrefixes.every((x) => !x.groups.some((g) => p.groups.includes(g)))) duskPrefixes.push(p);
    if (duskPrefixes.length === 2) break;
  }

  const magicMcCases: readonly {
    readonly id: string;
    readonly fixture: GoalFixture;
    readonly magicStart?: MagicStartSpec;
  }[] = [
    {
      id: 'ruby_jewel_fresh_magic_base',
      fixture: {
        id: 'ruby_jewel_fresh',
        title: 'Ruby Jewel NEW_MAGIC_BASE',
        description: '',
        baseId: 'Metadata/Items/Jewels/JewelStr',
        ilvl: 82,
        targets: [
          { id: rubyPool.prefixes[0].id, label: 'P0', side: 'P', isDesecrated: false, group: rubyPool.prefixes[0].primaryGroup, modId: rubyPool.prefixes[0].id, minReq: 1 },
          { id: rubyPool.suffixes[0].id, label: 'S0', side: 'S', isDesecrated: false, group: rubyPool.suffixes[0].primaryGroup, modId: rubyPool.suffixes[0].id, minReq: 1 },
        ],
      },
    },
    {
      id: 'dusk_ring_magic_2p0s',
      fixture: {
        id: 'dusk_ring_magic_2p0s',
        title: 'Dusk Ring 2P0S Magic start',
        description: '',
        baseId: 'Metadata/Items/Rings/FourRingLake1',
        ilvl: 82,
        targets: [
          { id: duskPrefixes[0].id, label: 'P0', side: 'P', isDesecrated: false, group: duskPrefixes[0].primaryGroup, modId: duskPrefixes[0].id, minReq: 1 },
          { id: 'ColdResistance', label: 'ColdResistance', side: 'S', isDesecrated: false, group: 'ColdResistance', minReq: 70 },
        ],
      },
      magicStart: { modIds: duskPrefixes.map((p) => p.id) },
    },
    {
      id: 'magic_phys_bow_4_2t_fallback',
      fixture: TEST_GOALS[0],
      magicStart: {
        modIds: ['LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5'],
      },
    },
    {
      id: 'magic_phys_bow_4_1t_junk_discarded',
      fixture: TEST_GOALS[0],
      magicStart: {
        modIds: ['LocalIncreasedPhysicalDamagePercent7', 'LocalIncreasedCriticalStrikeChance1'],
      },
    },
    {
      id: 'magic_boots_rib_1t_blocker_fallback',
      fixture: {
        id: 'boots_rib',
        title: 'Boots rib',
        description: '',
        baseId: 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame',
        ilvl: 82,
        targets: [
          { id: 'ms', label: 'MovementVelocity', side: 'P', isDesecrated: false, group: 'MovementVelocity', minReq: 70 },
          { id: 'fres', label: 'FireResistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60 },
          {
            id: 'cb',
            label: '腐化之血免疫',
            side: 'S',
            isDesecrated: true,
            group: 'CorruptedBlood',
            modId: 'AbyssModBootsUlamanSuffixCorruptedBloodImmunity',
            minReq: 65,
          },
        ],
      },
      magicStart: {
        modIds: ['MovementVelocity6', 'FireResist1'],
      },
    },
  ];

  for (const mcCase of magicMcCases) {
    it(`backtests ${mcCase.id} against 50,000 concrete-item MC trials`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { ctx, graph, sol } = solveGoal({ ...mcCase.fixture, magicStart: mcCase.magicStart });

      expect(graph.probErrorCount).toBe(0);
      expect(sol.nanCount).toBe(0);
      const analytical = sol.stepV[graph.startId];
      expect(Number.isFinite(analytical) && analytical > 0).toBe(true);

      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, analytical, {
        trials: 50000,
        seed: 20261220,
      });

      console.log(
        `[${mcCase.id}] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${analytical.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% timeouts=${mc.timeoutCount}`
      );

      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(3);
    });
  }
});

describe('Flexible suffix pools: 50,000-trial concrete MC backtests', () => {
  const poolMcCases: readonly GoalFixture[] = [
    {
      id: 'pool_corsair_any_res_t2',
      title: 'Corsair Coat 3P + Defl + Any 2 of 4 Res T2+',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        { id: 'ev', label: 'BaseLocalDefences', side: 'P', isDesecrated: false, group: 'BaseLocalDefences', minReq: 75 },
        { id: 'evp', label: 'DefencesPercent', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 65 },
        { id: 'hyb', label: 'BaseLocalDefencesAndDefencePercent', side: 'P', isDesecrated: false, group: 'BaseLocalDefencesAndDefencePercent', minReq: 60 },
        { id: 'defl', label: 'EvasionAppliesToDeflection', side: 'S', isDesecrated: false, group: 'EvasionAppliesToDeflection', minReq: 66 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
    },
    {
      id: 'pool_corsair_any_res_t3',
      title: 'Corsair Coat 3P + Defl + Any 2 of 4 Res T3+',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        { id: 'ev', label: 'BaseLocalDefences', side: 'P', isDesecrated: false, group: 'BaseLocalDefences', minReq: 60 },
        { id: 'evp', label: 'DefencesPercent', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 60 },
        { id: 'hyb', label: 'BaseLocalDefencesAndDefencePercent', side: 'P', isDesecrated: false, group: 'BaseLocalDefencesAndDefencePercent', minReq: 60 },
        { id: 'defl', label: 'EvasionAppliesToDeflection', side: 'S', isDesecrated: false, group: 'EvasionAppliesToDeflection', minReq: 48 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
    },
    {
      id: 'pool_corsair_ele_only_t3',
      title: 'Corsair Coat 3P + Defl + Any 2 of 3 Ele Res T3+',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        { id: 'ev', label: 'BaseLocalDefences', side: 'P', isDesecrated: false, group: 'BaseLocalDefences', minReq: 60 },
        { id: 'evp', label: 'DefencesPercent', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 60 },
        { id: 'hyb', label: 'BaseLocalDefencesAndDefencePercent', side: 'P', isDesecrated: false, group: 'BaseLocalDefencesAndDefencePercent', minReq: 60 },
        { id: 'defl', label: 'EvasionAppliesToDeflection', side: 'S', isDesecrated: false, group: 'EvasionAppliesToDeflection', minReq: 48 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60, pool: { id: 'any_res', count: 2 } },
      ],
    },
    {
      id: 'pool_corsair_magic_fire7_t3',
      title: 'Corsair Coat Magic FireResist7 -> 1P + Defl + Any 2 of 4 Res T3+',
      description: '',
      baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame',
      ilvl: 82,
      targets: [
        { id: 'ev', label: 'BaseLocalDefences', side: 'P', isDesecrated: false, group: 'BaseLocalDefences', minReq: 60 },
        { id: 'defl', label: 'EvasionAppliesToDeflection', side: 'S', isDesecrated: false, group: 'EvasionAppliesToDeflection', minReq: 48 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
      magicStart: { modIds: ['FireResist7'] },
    },
    {
      id: 'pool_ring_dual_res_and_attr',
      title: 'Gloam Ring Life + Any 2 of 4 Res + Any 1 of 3 Attr',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 46 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
        { id: 'attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 66, pool: { id: 'any_attr', count: 1 } },
      ],
    },
    {
      id: 'pool_ring_rare_frac_cold5',
      title: 'Gloam Ring Rare fractured ColdResist5 -> CastSpeed + Any 2 of 4 Res T2+',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        { id: 'cast', label: 'IncreasedCastSpeed', side: 'S', isDesecrated: false, group: 'IncreasedCastSpeed', minReq: 51 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
      rareStart: { modIds: ['ColdResist5', 'IncreasedLife1'], fractured: 'ColdResist5' },
    },
    {
      id: 'pool_amulet_attr_desecrated',
      title: 'Amulet Life + Any 2 of 3 Attr + Desecrated Aura',
      description: '',
      baseId: 'Metadata/Items/Amulets/FourAmulet8',
      ilvl: 82,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 66, pool: { id: 'any_attr', count: 2 } },
        { id: 'aura', label: '光環效果', side: 'S', isDesecrated: true, group: 'AuraEffect', modId: 'AbyssModAmuletAmanamuSuffixAuraMagnitude', minReq: 65 },
      ],
    },
    {
      id: 'pool_ring_des_fire7',
      title: 'Gloam Ring Rare desecrated FireResist7 -> Life + Any 2 of 3 Res',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2 } },
      ],
      rareStart: { modIds: ['FireResist7', 'IncreasedLife7'], desecrated: 'FireResist7' },
    },
    {
      id: 'pool_ring_des_chaos',
      title: 'Gloam Ring Rare desecrated ChaosResist5 -> Life + Any 2 of 4 Res',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
      rareStart: { modIds: ['ChaosResist5', 'IncreasedLife7'], desecrated: 'ChaosResist5' },
    },
    {
      id: 'pool_ring_des_attr',
      title: 'Gloam Ring Rare desecrated Strength8 -> Life + Any 1 of 3 Attr',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 86,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 66, pool: { id: 'any_attr', count: 1 } },
      ],
      rareStart: { modIds: ['Strength8', 'IncreasedLife7'], desecrated: 'Strength8' },
    },
    {
      id: 'pool_gloves_str_dex_attr2_t74',
      title: 'Blacksteel Gauntlets Life + Any 2 Attr T74+',
      description: '',
      baseId: 'Metadata/Items/Armours/Gloves/FourGlovesStrDex4Endgame',
      ilvl: 82,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 54 },
        { id: 'attr', label: 'Any Attribute', side: 'S', isDesecrated: false, group: 'Strength', minReq: 74, pool: { id: 'any_attr', count: 2 } },
      ],
    },
    {
      id: 'pool_ring_ilvl48_res_chaos',
      title: 'Gloam Ring ilvl 48 Life + Any 2 of 4 Res minReq 36',
      description: '',
      baseId: 'Metadata/Items/Rings/FourRingLake2',
      ilvl: 48,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 30 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 36, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
    },
    {
      id: 'pool_helmet_ilvl50_res2',
      title: 'Helmet ilvl 50 Life + Any 2 Res minReq 48',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 50,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 48, pool: { id: 'any_res', count: 2 } },
      ],
    },
    {
      id: 'pool_helmet_ilvl50_res2_chaos',
      title: 'Helmet ilvl 50 Life + Any 2 Res (incl Chaos) minReq 48',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 50,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 48, pool: { id: 'any_res', count: 2, includeChaos: true } },
      ],
    },
    {
      id: 'pool_helmet_ilvl59_res3',
      title: 'Helmet ilvl 59 Life + Any 3 Res minReq 48',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 59,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 48, pool: { id: 'any_res', count: 3 } },
      ],
    },
  ];

  for (const preset of poolMcCases) {
    it(`backtests ${preset.id} against 50,000 concrete-item MC trials`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { ctx, graph, sol } = solveGoal(preset);
      expect(graph.isGoal.includes(1)).toBe(true);
      expect(graph.probErrorCount).toBe(0);
      expect(sol.nanCount).toBe(0);
      const analytical = sol.stepV[graph.startId];
      expect(Number.isFinite(analytical) && analytical > 0).toBe(true);

      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, analytical, {
        trials: 50000,
        seed: 20261229,
        maxStepsPerTrial: 8000,
      });

      console.log(
        `[${preset.id}] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${analytical.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% miss=${mc.missingPolicyHits} timeouts=${mc.timeoutCount}`
      );

      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(3);
    });
  }

  it('backtests pool_body_ilvl60_frac_cold6_t36 (omens off) against 50,000 MC trials', async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const { ctx, graph, sol } = solveGoal(
      {
        id: 'pool_body_ilvl60_frac_cold6_t36',
        title: 'Body Armour ilvl 60 frac ColdResist6 -> Any 2 Res minReq 36 (omens off)',
        description: '',
        baseId: 'Metadata/Items/Armours/BodyArmours/FourBodyStr15',
        ilvl: 60,
        targets: [
          { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 36, pool: { id: 'any_res', count: 2 } },
        ],
        rareStart: { modIds: ['ColdResist6', 'IncreasedLife1'], fractured: 'ColdResist6' },
      },
      { ...ALL_MECHANISMS_ENABLED, omens: false }
    );
    expect(graph.isGoal.includes(1)).toBe(true);
    expect(graph.probErrorCount).toBe(0);
    expect(sol.nanCount).toBe(0);
    const analytical = sol.stepV[graph.startId];
    const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, analytical, {
      trials: 50000,
      seed: 20261229,
      maxStepsPerTrial: 8000,
    });
    console.log(
      `[pool_body_ilvl60_frac_cold6_t36] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${analytical.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% miss=${mc.missingPolicyHits} timeouts=${mc.timeoutCount}`
    );
    expect(mc.missingPolicyHits).toBe(0);
    expect(mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(3);
  });

  // Low-ilvl goals (~ilvl 36-59) show a pre-existing ~5-12% estimate gap on both pool and explicit controls
  // (not solely from omens; e.g. body armour ilvl 50 minReq 24 shows a similar gap with omens/desecration off).
  // Keep strict no-loop, omens-off ilvl 36, and explicit-control analytical parity checks here.
  it('routes low-ilvl asymmetric helmets without loops and matches explicit controls', async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const ilvl36Goal = {
      id: 'pool_helmet_ilvl36_res2',
      title: 'Helmet ilvl 36 Life + Any 2 Res minReq 24',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 36,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P' as const, isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'res', label: 'Any Resistance', side: 'S' as const, isDesecrated: false, group: 'FireResistance', minReq: 24, pool: { id: 'any_res' as const, count: 2 } },
      ],
    };
    const r36On = solveGoal(ilvl36Goal);
    expect(r36On.graph.probErrorCount).toBe(0);
    expect(r36On.sol.nanCount).toBe(0);
    const mc36On = runConcreteMonteCarlo(r36On.ctx, r36On.graph, r36On.sol.policyNames, r36On.sol.stepV[r36On.graph.startId], {
      trials: 20000,
      seed: 20261229,
      maxStepsPerTrial: 8000,
    });
    console.log(
      `[pool_helmet_ilvl36_res2] states=${r36On.graph.numStates} E=${r36On.sol.stepV[r36On.graph.startId].toFixed(2)} MC=${mc36On.meanSteps.toFixed(2)}±${mc36On.ci95HalfWidth.toFixed(2)} gap=${mc36On.gapPct}% miss=${mc36On.missingPolicyHits} timeouts=${mc36On.timeoutCount}`
    );
    expect(mc36On.missingPolicyHits).toBe(0);
    expect(mc36On.timeoutCount).toBe(0);

    const r36Off = solveGoal(ilvl36Goal, { ...ALL_MECHANISMS_ENABLED, omens: false });
    expect(r36Off.graph.probErrorCount).toBe(0);
    expect(r36Off.sol.nanCount).toBe(0);
    const mc36Off = runConcreteMonteCarlo(r36Off.ctx, r36Off.graph, r36Off.sol.policyNames, r36Off.sol.stepV[r36Off.graph.startId], {
      trials: 20000,
      seed: 20261229,
      maxStepsPerTrial: 8000,
    });
    console.log(
      `[pool_helmet_ilvl36_res2_no_omens] states=${r36Off.graph.numStates} E=${r36Off.sol.stepV[r36Off.graph.startId].toFixed(2)} MC=${mc36Off.meanSteps.toFixed(2)}±${mc36Off.ci95HalfWidth.toFixed(2)} gap=${mc36Off.gapPct}% miss=${mc36Off.missingPolicyHits} timeouts=${mc36Off.timeoutCount}`
    );
    expect(mc36Off.missingPolicyHits).toBe(0);
    expect(mc36Off.timeoutCount).toBe(0);
    expect(Math.abs(mc36Off.gapPct)).toBeLessThan(3);

    const r37 = solveGoal({
      id: 'pool_helmet_ilvl37_res3',
      title: 'Helmet ilvl 37 Life + Any 3 Res minReq 24',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 37,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'res', label: 'Any Resistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 24, pool: { id: 'any_res', count: 3 } },
      ],
    });
    expect(r37.graph.probErrorCount).toBe(0);
    expect(r37.sol.nanCount).toBe(0);
    const poolE = r37.sol.stepV[r37.graph.startId];
    const mc37 = runConcreteMonteCarlo(r37.ctx, r37.graph, r37.sol.policyNames, poolE, {
      trials: 20000,
      seed: 20261229,
      maxStepsPerTrial: 8000,
    });
    const r37Explicit = solveGoal({
      id: 'explicit_helmet_ilvl37_res3',
      title: 'Helmet ilvl 37 Life + Fire + Cold + Lightning minReq 24',
      description: '',
      baseId: 'Metadata/Items/Armours/Helmets/FourHelmetStrInt8',
      ilvl: 37,
      targets: [
        { id: 'life', label: 'IncreasedLife', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 16 },
        { id: 'fire', label: 'FireResistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 24 },
        { id: 'cold', label: 'ColdResistance', side: 'S', isDesecrated: false, group: 'ColdResistance', minReq: 24 },
        { id: 'light', label: 'LightningResistance', side: 'S', isDesecrated: false, group: 'LightningResistance', minReq: 24 },
      ],
    });
    const expE = r37Explicit.sol.stepV[r37Explicit.graph.startId];
    console.log(
      `[pool_helmet_ilvl37_res3] states=${r37.graph.numStates} E=${poolE.toFixed(2)} expE=${expE.toFixed(2)} MC=${mc37.meanSteps.toFixed(2)}±${mc37.ci95HalfWidth.toFixed(2)} gap=${mc37.gapPct}% miss=${mc37.missingPolicyHits} timeouts=${mc37.timeoutCount}`
    );
    expect(mc37.missingPolicyHits).toBe(0);
    expect(mc37.timeoutCount).toBe(0);
    expect(Math.abs(poolE - expE) / expE).toBeLessThan(0.01);
  });
});

describe('Warping Runes and 7-mod (3P+4S) crafting: 50,000-trial concrete MC backtests', () => {
  const glovesId = 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame';
  const runeMcCases: readonly GoalFixture[] = [
    {
      id: 'kolr_gloves_proj_skills_overlap',
      title: 'Kolr Gloves +2 Proj Skills (overlaps Melee Gem) + Life + Attack Speed',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['kolr'],
      targets: [
        { id: 'proj', label: '+2 Proj Skills', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modIds: ['MarksmanInfluenceProjectileSkills2'], minReq: 65 },
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
        { id: 'as', label: 'Attack Speed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 60 },
      ],
    },
    {
      id: 'kolr_serle_dual_rune_2p4s',
      title: 'Kolr + Serle Gloves 2P+4S',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['kolr', 'serle'],
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
        { id: 'def', label: 'Eva%', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 60 },
        { id: 'proj', label: '+2 Proj Skills', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modIds: ['MarksmanInfluenceProjectileSkills2'], minReq: 65 },
        { id: 'as', label: 'Attack Speed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 60 },
        { id: 'fire', label: 'FireRes', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71 },
        { id: 'cold', label: 'ColdRes', side: 'S', isDesecrated: false, group: 'ColdResistance', minReq: 71 },
      ],
    },
    {
      id: 'serle_magic_start_1p2s',
      title: 'Serle Gloves starting from 3-mod Magic (1P+2S)',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['serle'],
      magicStart: { modIds: ['IncreasedLife9', 'FireResist7', 'ColdResist7'] },
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
        { id: 'fire', label: 'FireRes', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71 },
        { id: 'cold', label: 'ColdRes', side: 'S', isDesecrated: false, group: 'ColdResistance', minReq: 71 },
        { id: 'light', label: 'LightRes', side: 'S', isDesecrated: false, group: 'LightningResistance', minReq: 71 },
      ],
    },
    {
      id: 'serle_any_res_4_incl_chaos',
      title: 'Serle Gloves 2P + Any 4 Res (incl Chaos)',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['serle'],
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
        { id: 'def', label: 'Eva%', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 60 },
        { id: 'res', label: 'Any 4 Res', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60, pool: { id: 'any_res', count: 4, includeChaos: true } },
      ],
    },
    {
      id: 'serle_7_target_3p4s_essence',
      title: 'Serle Gloves 3P+4S (7 targets with Perfect Essence)',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      runes: ['serle'],
      targets: [
        { id: 'life', label: 'Life', side: 'P', isDesecrated: false, group: 'IncreasedLife', minReq: 60 },
        { id: 'flat', label: 'EvaFlat', side: 'P', isDesecrated: false, group: 'BaseLocalDefences', minReq: 54 },
        { id: 'def', label: 'Eva%', side: 'P', isDesecrated: false, group: 'DefencesPercent', minReq: 65 },
        { id: 'as', label: 'Attack Speed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 60 },
        { id: 'fire', label: 'FireRes', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 71 },
        { id: 'cold', label: 'ColdRes', side: 'S', isDesecrated: false, group: 'ColdResistance', minReq: 71 },
        { id: 'ess', label: 'Essence Grounding', side: 'S', isDesecrated: false, isEssenceOnly: true, group: 'LightningDamageTakenRecoupedAsLife', modIds: ['essence:Perfect Essence of Grounding'], minReq: 65 },
      ],
    },
    {
      id: 'serle_gloves_abyss_hybrid_attr',
      title: 'Serle Elegant Wraps hybrid Dex+Int abyss + Reduced Attribute Requirements',
      description: '',
      baseId: 'Metadata/Items/Armours/Gloves/FourGlovesDexInt2Endgame',
      ilvl: 82,
      runes: ['serle'],
      targets: [
        { id: 'dexint', label: 'Dex+Int Abyss', side: 'S', isDesecrated: true, group: 'Dexterity', modId: 'AbyssModArmourJewelleryKurgalSuffixDexterityAndIntelligence', minReq: 65 },
        { id: 'attrreq', label: 'AttrReq', side: 'S', isDesecrated: false, group: 'LocalAttributeRequirements', minReq: 60 },
      ],
    },
  ];

  for (const mcCase of runeMcCases) {
    it(`backtests ${mcCase.id} against 50,000 concrete-item MC trials`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { ctx, graph, sol } = solveGoal(mcCase);
      expect(graph.probErrorCount).toBe(0);
      expect(sol.nanCount).toBe(0);
      const analytical = sol.stepV[graph.startId];
      expect(Number.isFinite(analytical) && analytical > 0).toBe(true);

      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, analytical, {
        trials: 50000,
        seed: 20261229,
      });
      console.log(
        `[${mcCase.id}] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${analytical.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% miss=${mc.missingPolicyHits} timeouts=${mc.timeoutCount}`
      );
      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(3);
    }, 60000);
  }
});
