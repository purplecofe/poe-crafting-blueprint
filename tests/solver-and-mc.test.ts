import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import type { MagicStartSpec } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { evaluateLowWeightFirstHeuristic } from '../src/solver/heuristicBaseline';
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

      const heur = evaluateLowWeightFirstHeuristic(graph);
      expect(sol.expectedSteps).toBeLessThan(heur.expectedSteps);

      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.expectedSteps, {
        trials: 50000,
        seed: 20261220,
      });

      console.log(
        `[${preset.id}] states=${graph.numStates} solve=${sol.solveMs.toFixed(1)}ms E=${sol.expectedSteps.toFixed(2)} MC=${mc.meanSteps.toFixed(2)}±${mc.ci95HalfWidth.toFixed(2)} gap=${mc.gapPct}% heur=${heur.expectedSteps.toFixed(0)} timeouts=${mc.timeoutCount}`
      );

      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      const maxGap = JUNK_HEAVY_GOALS.includes(preset) ? 3 : 5;
      expect(Math.abs(mc.gapPct)).toBeLessThan(maxGap);

      const model = extractPolicyGraph(graph, sol, heur.expectedSteps);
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
