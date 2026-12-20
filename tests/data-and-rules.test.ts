import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { CLASSIC_PRESETS } from '../src/data/presets';
import { WEAPON_ESSENCES } from '../src/data/essences';
import { ALL_MECHANISMS_ENABLED, type CraftingTargetSpec, type LevelCState } from '../src/data/types';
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
    expect(dataset.bases.every((b) => Boolean(b.nameZh) && Boolean(b.iconPath))).toBe(true);
    expect(dataset.mods.every((m) => Boolean(m.textZh))).toBe(true);
    expect(Object.keys(dataset.weaponClassMeta).length).toBe(dataset.weaponClasses.length);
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
    expect(startActs.map((a) => a.action)).toEqual([
      'NEW_BASE_TRANSMUTE',
      'NEW_BASE_TRANSMUTE_GREATER',
      'NEW_BASE_TRANSMUTE_PERFECT',
    ]);
    for (const sa of startActs) {
      expect(sa.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    }

    // 3-mod Rare cannot Fracture; 4-mod unfractured Rare can Fracture
    const rare3Acts = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 1, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0 },
      ctx
    );
    expect(rare3Acts.some((a) => a.action === 'FRACTURE')).toBe(false);
    expect(rare3Acts.some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(false);
    expect(rare3Acts.some((a) => a.action.startsWith('DESECRATE_SINISTRAL_ECHOES'))).toBe(true);

    const rare4DesJunkActs = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 3 },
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

  it('enforces tiered orb minimum modifier levels accurately', () => {
    const preset = CLASSIC_PRESETS[0]; // phys_bow_4 (AtkSpeed T1-2 max req = 37, %Phys T1-2 min req = 73)
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });

    // IncreasedAttackSpeed (idx 2, reqs 30 & 37) must have ZERO chance under Perfect Chaos/Exalt (minModLevel=50)
    const distS50 = ctx.getRollDist(0, 0, 0, 'S', 50);
    expect(distS50.some((o) => o.kind === 'target' && o.targetIdx === 2)).toBe(false);
    const distS35 = ctx.getRollDist(0, 0, 0, 'S', 35);
    expect(distS35.some((o) => o.kind === 'target' && o.targetIdx === 2 && o.prob > 0)).toBe(true);

    // Perfect Transmute (>=70) must hit %Phys T1-2 (idx 0, >=73) much more often than Greater (>=44) and Normal (>=1)
    const pNorm = ctx.getRollDist(0, 0, 0, 'P', 1).find((o) => o.targetIdx === 0)?.prob ?? 0;
    const pGreater = ctx.getRollDist(0, 0, 0, 'P', 44).find((o) => o.targetIdx === 0)?.prob ?? 0;
    const pPerfect = ctx.getRollDist(0, 0, 0, 'P', 70).find((o) => o.targetIdx === 0)?.prob ?? 0;
    expect(pPerfect).toBeGreaterThan(pGreater);
    expect(pGreater).toBeGreaterThan(pNorm);

    // ilvl=60 item must NOT offer Perfect Transmute (minModLevel=70)
    const pool60 = resolveWeaponPool(dataset, preset.baseId, 60, DEFAULT_COMMUNITY_OVERLAY);
    const ctx60 = resolveGoalContext(pool60, {
      ...preset,
      ilvl: 60,
      targets: [
        { id: 't_atk_spd', label: 'AtkSpeed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const acts60 = enumerateActionsC(startStateC(), ctx60);
    expect(acts60.some((a) => a.action === 'NEW_BASE_TRANSMUTE_PERFECT')).toBe(false);
  });
});

describe('Essence rules (poe2db)', () => {
  const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';
  const BOW = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
  const speed = (minReq: number) => ({
    id: 'speed', label: '攻擊速度', side: 'S' as const, isDesecrated: false, group: 'IncreasedAttackSpeed', minReq,
  });
  const onslaught = {
    id: 'ons', label: '猛攻', side: 'S' as const, isDesecrated: false, isEssenceOnly: true,
    group: 'essence:Perfect Essence of Haste', minReq: 57,
  };
  const ctxFor = (baseId: string, targets: CraftingTargetSpec[], ilvl = 82) =>
    resolveGoalContext(resolveWeaponPool(dataset, baseId, ilvl, DEFAULT_COMMUNITY_OVERLAY), {
      id: 't', title: 't', description: '', baseId, ilvl, targets,
      enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0,
    });
  const magic: LevelCState = { rarity: 1, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 };

  it('every ordinary essence grant exists in the dataset on the stated side', () => {
    for (const e of WEAPON_ESSENCES.filter((x) => x.tier !== 'perfect')) {
      for (const g of e.grants) {
        expect(dataset.mods.find((m) => m.id === g.modId)?.side, e.name).toBe(e.side);
      }
    }
  });

  it('uses the strongest non-Perfect essence that meets the tier for the weapon class', () => {
    expect(ctxFor(SWORD, [speed(60)]).targets[0].essence?.name).toBe('Greater Essence of Haste');
    expect(ctxFor(BOW, [speed(30)]).targets[0].essence?.modId).toBe('LocalIncreasedAttackSpeed4');
    // 14–16% is all a bow gets, so a higher tier has no essence.
    expect(ctxFor(BOW, [speed(37)]).targets[0].essence).toBeNull();
    // Low item level falls back to a weaker essence.
    expect(ctxFor(SWORD, [speed(11)], 40).targets[0].essence?.name).toBe('Essence of Haste');
  });

  it('ordinary essences upgrade Magic items and never touch Rare ones', () => {
    const ctx = ctxFor(SWORD, [speed(45)]);
    const names = (st: LevelCState) => enumerateActionsC(st, ctx).map((a) => a.action);
    expect(names(magic)).toContain('ESSENCE_REGAL:0');
    expect(names({ ...magic, rarity: 2 }).filter((n) => n.startsWith('ESSENCE'))).toEqual([]);
  });

  it('Perfect essences replace a modifier on Rare items only, on the full side when needed', () => {
    const ctx = ctxFor(SWORD, [onslaught]);
    const acts = (st: LevelCState) => enumerateActionsC(st, ctx).filter((a) => a.action.startsWith('ESSENCE'));
    expect(acts(magic)).toEqual([]);
    const full = acts({ ...magic, rarity: 2, highP: 2, highS: 3 }).find((a) => a.action === 'ESSENCE_PERFECT:0');
    expect(full?.transitions.map((t) => [t.state.highP, t.state.highS, t.state.mask])).toEqual([[2, 2, 1]]);
    const open = acts({ ...magic, rarity: 2, highP: 2, highS: 1 }).find((a) => a.action === 'ESSENCE_PERFECT:0');
    expect(open?.transitions.map((t) => t.prob).sort()).toEqual([expect.closeTo(1 / 3), expect.closeTo(2 / 3)]);
  });
});
