import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { CLASSIC_PRESETS } from '../src/data/presets';
import { ALL_MECHANISMS_ENABLED } from '../src/data/types';
import {
  DEFAULT_COMMUNITY_OVERLAY,
  parseWeightOverlayJson,
  REPOE_UNIFORM_OVERLAY,
  withGroupWeightOverride,
} from '../src/data/weightOverlay';
import { enumerateActionsC, resolveGoalContext, startStateC } from '../src/rules/transitionEngine';

const DATASET_PATH = path.resolve(process.cwd(), 'public/data/poe2-weapons.json');
const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8')));

describe('Layer A: RePoE weapon dataset & pluggable weight overlay', () => {
  it('loads released non-unique PoE2 weapon bases and includes desecrated mods', () => {
    expect(dataset.bases.length).toBeGreaterThan(200);
    expect(dataset.bases.some((b) => /Unique/i.test(b.id))).toBe(false);
    expect(dataset.mods.some((m) => m.domain === 'item')).toBe(true);
    expect(dataset.mods.some((m) => m.domain === 'desecrated')).toBe(true);
  });

  it('honors ordered RePoE tag exclusions on elemental wands', () => {
    const volatilePool = resolveWeaponPool(
      dataset,
      'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand5',
      82,
      DEFAULT_COMMUNITY_OVERLAY
    );
    const galvanicPool = resolveWeaponPool(
      dataset,
      'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand6',
      82,
      DEFAULT_COMMUNITY_OVERLAY
    );
    expect(volatilePool.prefixes.some((m) => m.id === 'GlobalLightningSpellGemsLevelWeaponPrefix4')).toBe(false);
    expect(galvanicPool.prefixes.some((m) => m.id === 'GlobalLightningSpellGemsLevelWeaponPrefix4')).toBe(true);
    expect(galvanicPool.prefixes.some((m) => m.id === 'GlobalFireSpellGemsLevelWeaponPrefix4')).toBe(false);
  });

  it('supports switching between community estimated weights, RePoE uniform, and manual overrides', () => {
    const bowId = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
    const uniformPool = resolveWeaponPool(dataset, bowId, 82, REPOE_UNIFORM_OVERLAY);
    expect(uniformPool.prefixes.every((m) => m.weight === 1 && m.provenance === 'repoe_exact')).toBe(true);

    const overridden = withGroupWeightOverride(DEFAULT_COMMUNITY_OVERLAY, 'LocalPhysicalDamagePercent', 777);
    const roundTripped = parseWeightOverlayJson(JSON.stringify(overridden));
    const overPool = resolveWeaponPool(dataset, bowId, 82, roundTripped);
    const physMod = overPool.prefixes.find((m) => m.primaryGroup === 'LocalPhysicalDamagePercent');
    expect(physMod?.provenance).toBe('manual_override');
  });
});

describe('Layer B: Declarative action transition engine invariants', () => {
  it('enforces transition probabilities sum to 1.0 and strict fracture/desecration preconditions', () => {
    const preset = CLASSIC_PRESETS[2]; // endgame_bow_6
    const pool = resolveWeaponPool(dataset, preset.baseId, preset.ilvl, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });

    const startActs = enumerateActionsC(startStateC(), ctx);
    expect(startActs.map((a) => a.action)).toEqual(['NEW_BASE_TRANSMUTE']);
    expect(startActs[0].transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);

    // 3-mod Rare cannot Fracture; 4-mod unfractured Rare can Fracture
    const rare3Acts = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 1, highP: 0, lowS: 1, highS: 0, fracId: -1, desSlot: 0 },
      ctx
    );
    expect(rare3Acts.some((a) => a.action === 'FRACTURE')).toBe(false);
    expect(rare3Acts.some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(false);
    expect(rare3Acts.some((a) => a.action.startsWith('DESECRATE_SINISTRAL_ECHOES'))).toBe(true);

    const rare4DesJunkActs = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 1, fracId: -1, desSlot: 3 },
      ctx
    );
    expect(rare4DesJunkActs.some((a) => a.action === 'FRACTURE')).toBe(true);
    expect(rare4DesJunkActs.some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(true);
    expect(rare4DesJunkActs.some((a) => a.action.startsWith('DESECRATE_'))).toBe(false);

    for (const act of rare4DesJunkActs) {
      const sum = act.transitions.reduce((s, t) => s + t.prob, 0);
      expect(sum).toBeCloseTo(1, 6);
    }
  });
});
