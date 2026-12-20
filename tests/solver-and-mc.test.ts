import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { CLASSIC_PRESETS } from '../src/data/presets';
import { ALL_MECHANISMS_ENABLED } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { evaluateLowWeightFirstHeuristic } from '../src/solver/heuristicBaseline';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractPolicyGraph } from '../src/solver/policyGraphExtractor';

const DATASET_PATH = path.resolve(process.cwd(), 'public/data/poe2-weapons.json');
const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8')));

describe('Layer C: Exact Howard MDP + 50,000-trial concrete MC backtests', () => {
  for (const preset of CLASSIC_PRESETS) {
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
      expect(model.nodes.every((n) => n.itemSnapshot.prefixes.length === 3 && n.itemSnapshot.suffixes.length === 3)).toBe(true);
      if (preset.id === 'endgame_bow_6') {
        expect(model.nodes.some((n) => n.action.key === 'FRACTURE')).toBe(true);
        expect(model.nodes.some((n) => n.action.key.startsWith('DESECRATE_'))).toBe(true);
      }
    });
  }
});
