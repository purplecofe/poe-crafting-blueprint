import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { CLASSIC_PRESETS } from '../src/data/presets';
import { ALL_MECHANISMS_ENABLED, type CraftingTargetSpec } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { extractRouteMap } from '../src/solver/routeMap';

const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8')));
const t = (group: string, side: 'P' | 'S', minReq: number): CraftingTargetSpec => ({
  id: group, label: group, side, group, minReq, isDesecrated: false, isEssenceOnly: group.startsWith('essence:'),
});
const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';

const cases = [
  ...CLASSIC_PRESETS,
  {
    id: 'sword_3', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [t('LocalPhysicalDamagePercent', 'P', 60), t('PhysicalDamage', 'P', 60), t('IncreasedAttackSpeed', 'S', 45)],
  },
  {
    id: 'sword_perfect_essence', title: '', description: '', baseId: SWORD, ilvl: 82,
    targets: [t('LocalPhysicalDamagePercent', 'P', 60), t('essence:Perfect Essence of Battle', 'S', 57)],
  },
];

describe('Route map built from the solved policy', () => {
  for (const c of cases) {
    it(`${c.id}: branches are complete and reconcile with the solver`, () => {
      const pool = resolveWeaponPool(dataset, c.baseId, c.ilvl, DEFAULT_COMMUNITY_OVERLAY);
      const ctx = resolveGoalContext(pool, { ...c, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 });
      const graph = buildMdpGraph(ctx);
      const sol = solveMdp(graph, { restartPenalty: 0 });
      const map = extractRouteMap(graph, sol);
      const situations = map.steps.flatMap((s) => s.situations);
      const ids = new Set(situations.map((s) => s.id));

      const uses = map.steps.reduce((a, s) => a + s.uses, 0);
      expect(uses / sol.expectedSteps).toBeCloseTo(1, 3);
      for (const s of situations) {
        expect(s.outcomes.reduce((a, o) => a + o.prob, 0)).toBeCloseTo(1, 6);
        for (const o of s.outcomes) {
          if (o.nextSituationId) expect(ids.has(o.nextSituationId)).toBe(true);
        }
        // One full use from here lands, on average, one use closer to done.
        const after = s.outcomes.reduce((a, o) => a + o.prob * o.remaining, 0);
        expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
      }
      if (process.env.ROUTE_DUMP) {
        console.log(`== ${c.id} E=${map.expectedSteps.toFixed(1)} bases=${map.bases.toFixed(1)} situations=${situations.length}`);
        console.log(map.shopping.map((m) => `${m.name}×${m.count.toFixed(1)}`).join(' '));
        for (const s of map.steps) {
          console.log(`# ${s.name} uses=${s.uses.toFixed(2)} sits=${s.situations.length}`);
          for (const x of s.situations.slice(0, 3)) {
            console.log('  ', x.visits.toFixed(2), x.materials.map((m) => m.name).join('+'), [...x.board.prefixes, ...x.board.suffixes].map((b) => b.label).join('/'), x.hint ?? '');
            for (const o of x.outcomes) console.log('      ', (o.prob * 100).toFixed(1), o.tone, o.label, '→', o.nextStepId ?? o.kind);
          }
        }
      }
    });
  }
});

// Each of these once sent a concrete item round in circles: the model merged items that behave differently.
describe('Concrete items never get stuck on the solved policy', () => {
  const abyss = (group: string, side: 'P' | 'S'): CraftingTargetSpec => ({ ...t(group, side, 65), isDesecrated: true });
  const stuck = {
    'abyss target blocked from the other side, abyss junk fractured': [
      abyss('DamageWhileActiveBuriedBlades', 'P'), t('AilmentEffect', 'S', 55), t('MaximumRage', 'S', 55),
    ],
    'low tiers of a target hold its group': [t('LocalPhysicalDamagePercent', 'P', 75), t('LightningDamage', 'P', 75)],
  };
  for (const [name, targets] of Object.entries(stuck)) {
    it(name, () => {
      const pool = resolveWeaponPool(dataset, SWORD, 82, DEFAULT_COMMUNITY_OVERLAY);
      const ctx = resolveGoalContext(pool, {
        id: '', title: '', description: '', baseId: SWORD, ilvl: 82, targets,
        enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0,
      });
      const graph = buildMdpGraph(ctx);
      const sol = solveMdp(graph, { restartPenalty: 0 });
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.expectedSteps, { trials: 5000 });
      expect(mc.timeoutCount).toBe(0);
      expect(mc.missingPolicyHits).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(10);
    }, 60000);
  }
});
