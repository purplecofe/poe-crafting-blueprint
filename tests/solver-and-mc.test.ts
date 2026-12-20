import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { TEST_GOALS } from './fixtures';
import { ALL_MECHANISMS_ENABLED, type CraftingGoal } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { evaluateLowWeightFirstHeuristic } from '../src/solver/heuristicBaseline';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractPolicyGraph } from '../src/solver/policyGraphExtractor';

const DATASET_PATH = path.resolve(process.cwd(), 'public/data/poe2-weapons.json');
const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8')));

const NON_WEAPON_GOALS: readonly Omit<CraftingGoal, 'enabledMechanisms' | 'restartPenalty'>[] = [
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
    baseId: 'Metadata/Items/Jewels/JewelRadiusStr',
    ilvl: 82,
    targets: [
      { id: 'aoe', label: '範圍效果', side: 'P', isDesecrated: false, group: 'AreaOfEffect', modId: 'JewelRadiusAreaofEffect', minReq: 1 },
      { id: 'atk', label: '攻擊傷害', side: 'P', isDesecrated: false, group: 'AttackDamage', modId: 'JewelRadiusAttackDamage', minReq: 1 },
      { id: 'abyss_s', label: '魔力消耗效用', side: 'S', isDesecrated: true, group: 'AbyssRadiusJewelMod', modId: 'AbyssModRadiusJewelPrefixManaCostEfficiency', minReq: 1 },
    ],
  },
];

describe('Layer C: Exact Howard MDP + 50,000-trial concrete MC backtests', () => {
  for (const preset of [...TEST_GOALS, ...NON_WEAPON_GOALS]) {
    it(`backtests ${preset.id} against 50,000 concrete-item MC trials`, () => {
      const pool = resolveWeaponPool(dataset, preset.baseId, preset.ilvl, DEFAULT_COMMUNITY_OVERLAY);
      const ctx = resolveGoalContext(pool, {
        ...preset,
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
      });
      const graph = buildMdpGraph(ctx);
      expect(graph.probErrorCount).toBe(0);

      const sol = solveMdp(graph, { restartPenalty: 0 });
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
      expect(mc.invalidStateCount).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      const maxGap = preset.id === 'lightning_wand_5' ? 12 : 5;
      expect(Math.abs(mc.gapPct)).toBeLessThan(maxGap);

      const model = extractPolicyGraph(graph, sol, heur.expectedSteps);
      expect(model.nodes.length).toBeGreaterThanOrEqual(4);
      expect(model.edges.length).toBeGreaterThanOrEqual(3);
      expect(model.baseNameZh).toBeTruthy();
      expect(model.baseIconPath).toBeTruthy();
      expect(model.nodes.every((n) => n.itemSnapshot.prefixes.length === ctx.maxP && n.itemSnapshot.suffixes.length === ctx.maxS)).toBe(true);
      if (preset.id === 'endgame_bow_6') {
        expect(model.nodes.some((n) => n.action.key === 'FRACTURE')).toBe(true);
        expect(model.nodes.some((n) => n.action.key.startsWith('DESECRATE_'))).toBe(true);
      }
    });
  }
});
