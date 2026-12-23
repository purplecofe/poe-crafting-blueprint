import { describe, expect, it } from 'vitest';
import { isoDateOf, parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { AppError } from '../src/errors';
import { dataset, TEST_GOALS } from './fixtures';
import { WEAPON_ESSENCES } from '../src/data/essences';
import { ALL_MECHANISMS_ENABLED, type CraftingTargetSpec, type LevelCState } from '../src/data/types';
import {
  DEFAULT_COMMUNITY_OVERLAY,
  parseWeightOverlayJson,
  REPOE_UNIFORM_OVERLAY,
  withGroupWeightOverride,
} from '../src/data/weightOverlay';
import { describeAction, findEssenceForMods } from '../src/rules/mechanicsRegistry';
import { classifyMagicMod, enumerateActionsC, resolveGoalContext, startStateC } from '../src/rules/transitionEngine';

describe('Layer A: RePoE weapon dataset & pluggable weight overlay', () => {
  it('loads released non-unique PoE2 weapon bases and includes desecrated mods', () => {
    expect(dataset.bases.length).toBeGreaterThan(200);
    expect(dataset.bases.some((b) => /Unique/i.test(b.id))).toBe(false);
    expect(dataset.bases.filter((b) => b.tags.includes('runeforged') || /^Rune(forged|mastered) /.test(b.name))).toEqual([]);
    expect(dataset.mods.some((m) => m.domain === 'item')).toBe(true);
    expect(dataset.mods.some((m) => m.domain === 'desecrated')).toBe(true);
    expect(dataset.bases.every((b) => Boolean(b.nameZh) && Boolean(b.iconPath))).toBe(true);
    expect(dataset.mods.every((m) => Boolean(m.textZh))).toBe(true);
    expect(Object.keys(dataset.weaponClassMeta).length).toBe(dataset.weaponClasses.length);
  });

  it('records live RePoE version metadata and parses optional fields safely', () => {
    expect(dataset.gameVersion).toMatch(/^\d+(?:\.\d+)+$/);
    expect(isoDateOf(dataset.upstreamUpdatedAt)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(dataset.fromCache).toBeUndefined();

    const baseRaw = {
      schemaVersion: '2.0',
      generatedAt: '2026-12-23T02:00:00.000Z',
      source: 'repoe-fork.github.io/poe2 + poe2db.tw/tw',
      bases: [],
      mods: [],
      weaponClasses: [],
      currencies: {},
    };
    const withMeta = parseWeaponDataset({
      ...baseRaw,
      gameVersion: ' 1.0.0.5.3 ',
      upstreamUpdatedAt: '2026-12-22T08:33:29.000Z',
      fromCache: true,
    });
    expect(withMeta.gameVersion).toBe('1.0.0.5.3');
    expect(withMeta.upstreamUpdatedAt).toBe('2026-12-22T08:33:29.000Z');
    expect(withMeta.fromCache).toBe(true);

    const legacy = parseWeaponDataset(baseRaw);
    expect(legacy.gameVersion).toBeUndefined();
    expect(legacy.upstreamUpdatedAt).toBeUndefined();
    expect(legacy.fromCache).toBeUndefined();

    const malformed = parseWeaponDataset({
      ...baseRaw,
      gameVersion: '   ',
      upstreamUpdatedAt: 'not-a-date',
      fromCache: 'yes',
    });
    expect(malformed.gameVersion).toBeUndefined();
    expect(malformed.upstreamUpdatedAt).toBeUndefined();
    expect(malformed.fromCache).toBeUndefined();
    expect(isoDateOf('not-a-date')).toBeNull();
  });

  it('gives each modifier its own Chinese text, not that of another one in its group', () => {
    const numbers = (s: string) => s.replace(/[–—]/g, '-').match(/\d+(?:\.\d+)?/g) ?? [];
    const englishOf = new Map<string, { id: string; text: string }>();
    for (const m of dataset.mods) {
      expect(numbers(m.textZh!), `${m.id}: ${m.text} / ${m.textZh}`).toEqual(expect.arrayContaining(numbers(m.text)));
      const key = `${m.domain}|${m.side}|${m.primaryGroup}|${m.textZh}`;
      const same = englishOf.get(key);
      if (same) expect(m.text, `${m.id} reads the same as ${same.id}`).toBe(same.text);
      else englishOf.set(key, m);
    }
  });

  it('contains no raw internal English stat strings or bracket codes in Traditional Chinese fields', () => {
    const englishWord = /[a-zA-Z]{3,}/;
    const rawBracket = /\[\d+(?:,\d+)?\]/;
    for (const b of dataset.bases) {
      expect(b.nameZh, b.id).not.toMatch(englishWord);
      if (b.implicitZh) expect(b.implicitZh, b.id).not.toMatch(englishWord);
    }
    for (const j of dataset.bases.filter((b) => b.itemClass === 'Jewel' && b.tags.includes('radius_jewel'))) {
      expect(j.implicitZh, j.id).toBe('範圍：小');
    }
    for (const m of dataset.mods) {
      expect(m.textZh, m.id).not.toMatch(englishWord);
      expect(m.textZh, m.id).not.toMatch(rawBracket);
    }
    for (const [k, v] of Object.entries(dataset.groupLabelsZh)) {
      expect(v, k).not.toMatch(englishWord);
    }
    const largeRadius = dataset.mods.find((m) => m.id === 'JewelRadiusLargeSize');
    const mediumRadius = dataset.mods.find((m) => m.id === 'JewelRadiusMediumSize');
    const minionArea = dataset.mods.find((m) => m.id === 'AbyssModJewelPrefixMinionAreaAndLife');
    expect(largeRadius?.textZh).toContain('至大');
    expect(largeRadius?.textZh).toContain('減少');
    expect(mediumRadius?.textZh).toContain('至中');
    expect(minionArea?.textZh).toContain('召喚物');
    expect(minionArea?.textZh).toContain('範圍效果');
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

  it('includes Talisman and TrapTool weapon classes with item, desecrated, and essence mods', () => {
    expect(dataset.weaponClasses).toContain('Talisman');
    expect(dataset.weaponClasses).toContain('TrapTool');
    for (const [cls, baseId] of [
      ['Talisman', 'Metadata/Items/Weapons/TwoHandWeapons/Talismans/Talisman7Endgame'],
      ['TrapTool', 'Metadata/Items/Weapons/TwoHandWeapons/Traps/FourTrap12Endgame'],
    ] as const) {
      expect(dataset.bases.some((b) => b.itemClass === cls)).toBe(true);
      const pool = resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
      expect(pool.prefixes.length).toBeGreaterThan(0);
      expect(pool.suffixes.length).toBeGreaterThan(0);
      expect(pool.desecratedPrefixes.length).toBeGreaterThan(0);
      expect(pool.desecratedSuffixes.length).toBeGreaterThan(0);
      expect(pool.essenceMods.length).toBeGreaterThan(0);
    }
    const trapGemMod = dataset.mods.find((m) => m.id === 'GlobalTrapSkillGemLevelWeapon5');
    expect(trapGemMod?.textZh).toContain('陷阱');
  });

  it('populates all 32 equipment classes with released bases, mod pools, TW text, and icons', () => {
    expect(dataset.weaponClasses.length).toBe(32);
    for (const cls of dataset.weaponClasses) {
      const clsBases = dataset.bases.filter((b) => b.itemClass === cls);
      expect(clsBases.length, cls).toBeGreaterThan(0);
      expect(clsBases.every((b) => Boolean(b.nameZh) && Boolean(b.iconPath)), cls).toBe(true);
      const pool = resolveWeaponPool(dataset, clsBases[0].id, 82, DEFAULT_COMMUNITY_OVERLAY);
      expect(pool.prefixes.length, `${cls} prefixes`).toBeGreaterThan(0);
      expect(pool.suffixes.length, `${cls} suffixes`).toBeGreaterThan(0);
    }
    expect(dataset.mods.every((m) => Boolean(m.textZh))).toBe(true);
    expect(dataset.bases.find((b) => b.id === 'Metadata/Items/Rings/FourRing13a')?.implicitZh).toContain('火焰與冰冷');
    expect(dataset.bases.find((b) => b.id === 'Metadata/Items/Rings/FourRing13b')?.implicitZh).toContain('火焰與閃電');
    expect(dataset.bases.find((b) => b.id === 'Metadata/Items/Rings/FourRing13c')?.implicitZh).toContain('冰冷與閃電');
  });

  it('isolates pure str_armour and pure int_armour Body Armour defence pools', () => {
    const strPool = resolveWeaponPool(
      dataset,
      'Metadata/Items/Armours/BodyArmours/FourBodyStr10Endgame',
      82,
      DEFAULT_COMMUNITY_OVERLAY
    );
    const intPool = resolveWeaponPool(
      dataset,
      'Metadata/Items/Armours/BodyArmours/FourBodyInt10Endgame',
      82,
      DEFAULT_COMMUNITY_OVERLAY
    );
    expect(strPool.prefixes.some((m) => m.id.startsWith('LocalIncreasedPhysicalDamageReductionRatingPercent'))).toBe(true);
    expect(strPool.prefixes.some((m) => m.id.startsWith('LocalIncreasedEnergyShieldPercent'))).toBe(false);
    expect(intPool.prefixes.some((m) => m.id.startsWith('LocalIncreasedEnergyShieldPercent'))).toBe(true);
    expect(intPool.prefixes.some((m) => m.id.startsWith('LocalIncreasedPhysicalDamageReductionRatingPercent'))).toBe(false);
  });
});

describe('Layer B: Declarative action transition engine invariants', () => {
  it('enforces transition probabilities sum to 1.0 and strict fracture/desecration preconditions', () => {
    const preset = TEST_GOALS[2]; // endgame_bow_6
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
    expect(rare4DesJunkActs.some((a) => a.action === 'FRACTURE')).toBe(false);
    expect(rare4DesJunkActs.some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(true);
    expect(rare4DesJunkActs.some((a) => a.action.startsWith('DESECRATE_'))).toBe(false);

    for (const act of rare4DesJunkActs) {
      const sum = act.transitions.reduce((s, t) => s + t.prob, 0);
      expect(sum).toBeCloseTo(1, 6);
    }

    const rare5DesJunkFrac = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 1, highP: 1, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 3 },
      ctx
    ).find((a) => a.action === 'FRACTURE');
    expect(rare5DesJunkFrac).toBeDefined();
    expect(rare5DesJunkFrac!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(rare5DesJunkFrac!.transitions).toHaveLength(4);
    for (const tr of rare5DesJunkFrac!.transitions) {
      expect(tr.prob).toBeCloseTo(0.25, 6);
    }
    expect(rare5DesJunkFrac!.transitions.map((t) => t.state.fracId).sort((a, b) => a - b)).toEqual([0, 101, 103, 104]);

    const rare5DesTargetFrac = enumerateActionsC(
      { rarity: 2, mask: (1 << 0) | (1 << 1) | (1 << 2), lowP: 0, highP: 0, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 1 },
      ctx
    ).find((a) => a.action === 'FRACTURE');
    expect(rare5DesTargetFrac).toBeDefined();
    expect(rare5DesTargetFrac!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(rare5DesTargetFrac!.transitions).toHaveLength(4);
    for (const tr of rare5DesTargetFrac!.transitions) {
      expect(tr.prob).toBeCloseTo(0.25, 6);
    }
    expect(rare5DesTargetFrac!.transitions.some((t) => t.state.fracId === 2)).toBe(false);
    expect(rare5DesTargetFrac!.transitions.map((t) => t.state.fracId).sort((a, b) => a - b)).toEqual([0, 1, 101, 104]);
  });

  it('excludes overlapping plain junk groups from desecrated unveil odds', () => {
    const bootsId = 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame';
    const pool = resolveWeaponPool(dataset, bootsId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, {
      id: 'boots-des-unveil',
      title: 'Boots desecrated unveil exclusion',
      description: '',
      baseId: bootsId,
      ilvl: 82,
      targets: [
        { id: 'ms', label: 'MovementVelocity', side: 'P', isDesecrated: false, group: 'MovementVelocity', minReq: 70 },
        { id: 'fres', label: 'FireResistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60 },
        {
          id: 'cb',
          label: 'CorruptedBlood',
          side: 'S',
          isDesecrated: true,
          group: 'CorruptedBlood',
          modId: 'AbyssModBootsUlamanSuffixCorruptedBloodImmunity',
          minReq: 65,
        },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });

    const noJunk: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
    const withSuffixJunk: LevelCState = { ...noJunk, highS: 1 };
    const pNoJunk = ctx.getDesUnveilHitProb('S', 2, 3, noJunk.mask, noJunk);
    const pWithJunk = ctx.getDesUnveilHitProb('S', 2, 3, withSuffixJunk.mask, withSuffixJunk);
    expect(pWithJunk).toBeGreaterThan(pNoJunk);
    expect(ctx.getDesUnveilHitProb('S', 2, 3, noJunk.mask)).toBeCloseTo(pNoJunk, 10);
  });

  it('never unveils an abyss modifier that shares a group with a held target', () => {
    const bowId = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow7Endgame';
    const pool = resolveWeaponPool(dataset, bowId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const wanted = pool.desecratedSuffixes.find((m) => m.id === 'AbyssModBowSpearKurgalSuffixProjectileCriticalHitChanceFar')!;
    const ctx = resolveGoalContext(pool, {
      id: 'bow-des-held-group',
      title: '',
      description: '',
      baseId: bowId,
      ilvl: 82,
      targets: [
        { id: 'speed', label: 'speed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 1 },
        { id: 'crit', label: 'crit', side: 'S', isDesecrated: true, group: wanted.primaryGroup, modId: wanted.id, minReq: 65 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    const share = (open: typeof pool.desecratedSuffixes) => wanted.weight / open.reduce((sum, m) => sum + m.weight, 0);
    const compatible = pool.desecratedSuffixes.filter((m) => !m.groups.includes('IncreasedAttackSpeed'));
    expect(compatible.length).toBeLessThan(pool.desecratedSuffixes.length);

    const empty: LevelCState = { rarity: 2, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
    const holding: LevelCState = { ...empty, mask: 1 };
    expect(ctx.getDesUnveilHitProb('S', 1, 1, empty.mask, empty)).toBeCloseTo(share(pool.desecratedSuffixes), 10);
    expect(ctx.getDesUnveilHitProb('S', 1, 1, holding.mask, holding)).toBeCloseTo(share(compatible), 10);
  });

  it('enforces tiered orb minimum modifier levels accurately', () => {
    const preset = TEST_GOALS[0]; // phys_bow_4 (AtkSpeed T1-2 max req = 37, %Phys T1-2 min req = 73)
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

  it('offers OMEN_SINISTRAL_ANNUL and OMEN_DEXTRAL_ANNUL on Magic items according to present sides and omens flag', () => {
    const preset = TEST_GOALS.find((g) => g.id === 'phys_bow_4')!;
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxOn = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    const ctxOff = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: { ...ALL_MECHANISMS_ENABLED, omens: false },
      restartPenalty: 0,
    });

    const magic2: LevelCState = { rarity: 1, mask: 1, lowP: 0, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
    const acts2 = enumerateActionsC(magic2, ctxOn);
    const sinAnnul2 = acts2.find((a) => a.action === 'OMEN_SINISTRAL_ANNUL');
    const dexAnnul2 = acts2.find((a) => a.action === 'OMEN_DEXTRAL_ANNUL');
    expect(sinAnnul2).toBeDefined();
    expect(sinAnnul2!.transitions).toHaveLength(1);
    expect(sinAnnul2!.transitions[0].prob).toBeCloseTo(1, 6);
    expect(sinAnnul2!.transitions[0].state).toEqual({ ...magic2, mask: 0 });
    expect(dexAnnul2).toBeDefined();
    expect(dexAnnul2!.transitions).toHaveLength(1);
    expect(dexAnnul2!.transitions[0].prob).toBeCloseTo(1, 6);
    expect(dexAnnul2!.transitions[0].state).toEqual({ ...magic2, lowS: 0 });

    const magic1P: LevelCState = { rarity: 1, mask: 1, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
    const names1P = enumerateActionsC(magic1P, ctxOn).map((a) => a.action);
    expect(names1P).toContain('OMEN_SINISTRAL_ANNUL');
    expect(names1P).not.toContain('OMEN_DEXTRAL_ANNUL');

    const magic1S: LevelCState = { rarity: 1, mask: 0, lowP: 0, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0 };
    const names1S = enumerateActionsC(magic1S, ctxOn).map((a) => a.action);
    expect(names1S).not.toContain('OMEN_SINISTRAL_ANNUL');
    expect(names1S).toContain('OMEN_DEXTRAL_ANNUL');

    const namesOff = enumerateActionsC(magic2, ctxOff).map((a) => a.action);
    expect(namesOff).toContain('ANNUL');
    expect(namesOff).not.toContain('OMEN_SINISTRAL_ANNUL');
    expect(namesOff).not.toContain('OMEN_DEXTRAL_ANNUL');
  });

  it('resolves magicStart states for targets, blockers, low/high junk, and rejects invalid or clashing mods', () => {
    const preset = TEST_GOALS.find((g) => g.id === 'phys_bow_4')!;
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const makeCtx = (prefixModId: string, suffixModId: string) =>
      resolveGoalContext(pool, {
        ...preset,
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
        magicStart: { prefixModId, suffixModId },
      });

    const ctx2T = makeCtx('LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5');
    expect(ctx2T.magicStart).not.toBeNull();
    expect(ctx2T.magicStart!.state).toEqual({
      rarity: 1,
      mask: (1 << 0) | (1 << 3),
      lowP: 0,
      highP: 0,
      lowS: 0,
      highS: 0,
      blk: 0,
      fracId: -1,
      desSlot: 0,
    });
    expect(classifyMagicMod(ctx2T, ctx2T.magicStart!.prefixMod)).toEqual({ kind: 'target', targetIdx: 0 });
    expect(classifyMagicMod(ctx2T, ctx2T.magicStart!.suffixMod)).toEqual({ kind: 'target', targetIdx: 3 });

    const ctxBlkLow = makeCtx('LocalIncreasedPhysicalDamagePercent6', 'LocalIncreasedCriticalStrikeChance1');
    expect(ctxBlkLow.blockerIsLow[0]).toBe(false);
    expect(ctxBlkLow.magicStart!.state).toEqual({
      rarity: 1,
      mask: 0,
      lowP: 0,
      highP: 1,
      lowS: 1,
      highS: 0,
      blk: 1 << 0,
      fracId: -1,
      desSlot: 0,
    });
    expect(classifyMagicMod(ctxBlkLow, ctxBlkLow.magicStart!.prefixMod)).toEqual({ kind: 'blocker', targetIdx: 0 });
    expect(classifyMagicMod(ctxBlkLow, ctxBlkLow.magicStart!.suffixMod)).toEqual({ kind: 'low' });

    const restart = enumerateActionsC(ctxBlkLow.magicStart!.state, ctxBlkLow).find((a) => a.action === 'RESTART');
    expect(restart?.transitions).toHaveLength(1);
    expect(restart?.transitions[0].state).toEqual(startStateC());

    const ctxHighJunk = makeCtx('LocalIncreasedPhysicalDamagePercent7', 'AdditionalArrowChance4');
    expect(ctxHighJunk.magicStart!.state).toEqual({
      rarity: 1,
      mask: 1 << 0,
      lowP: 0,
      highP: 0,
      lowS: 0,
      highS: 1,
      blk: 0,
      fracId: -1,
      desSlot: 0,
    });
    expect(classifyMagicMod(ctxHighJunk, ctxHighJunk.magicStart!.suffixMod)).toEqual({ kind: 'high' });

    const bootsId = 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame';
    const bootsPool = resolveWeaponPool(dataset, bootsId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bootsCtx = resolveGoalContext(bootsPool, {
      id: 'boots-blk',
      title: 'boots-blk',
      description: '',
      baseId: bootsId,
      ilvl: 82,
      targets: [
        { id: 'ms', label: 'MovementVelocity', side: 'P', isDesecrated: false, group: 'MovementVelocity', minReq: 70 },
        { id: 'fres', label: 'FireResistance', side: 'S', isDesecrated: false, group: 'FireResistance', minReq: 60 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      magicStart: { prefixModId: 'MovementVelocity6', suffixModId: 'FireResist1' },
    });
    expect(bootsCtx.blockerIsLow[1]).toBe(true);
    expect(bootsCtx.magicStart!.state).toEqual({
      rarity: 1,
      mask: 1 << 0,
      lowP: 0,
      highP: 0,
      lowS: 1,
      highS: 0,
      blk: 1 << 1,
      fracId: -1,
      desSlot: 0,
    });

    expect(() => makeCtx('NoSuchPrefixMod', 'GlobalProjectileSkillGemLevelWeapon5')).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'P', baseName: pool.base.name, ilvl: 82 })
    );
    expect(() => makeCtx('LocalIncreasedPhysicalDamagePercent7', 'NoSuchSuffixMod')).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'S', baseName: pool.base.name, ilvl: 82 })
    );

    const jewelPool = resolveWeaponPool(dataset, 'Metadata/Items/Jewels/JewelDex', 82, DEFAULT_COMMUNITY_OVERLAY);
    expect(() =>
      resolveGoalContext(jewelPool, {
        id: 'clash',
        title: 'clash',
        description: '',
        baseId: 'Metadata/Items/Jewels/JewelDex',
        ilvl: 82,
        targets: [
          {
            id: 't0',
            label: 't0',
            side: 'P',
            isDesecrated: false,
            group: jewelPool.prefixes[0].primaryGroup,
            modId: jewelPool.prefixes[0].id,
            minReq: 1,
          },
        ],
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
        magicStart: { prefixModId: 'JewelFragmentDamage', suffixModId: 'JewelHazardRearmChance' },
      })
    ).toThrow(new AppError({ code: 'magicModsClash' }));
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

  it('every ordinary essence grant exists in the dataset on the stated side and resolves on every listed class', () => {
    for (const e of WEAPON_ESSENCES.filter((x) => x.tier !== 'perfect')) {
      for (const g of e.grants) {
        const ids = g.modIds ?? [g.modId!];
        for (const modId of ids) {
          expect(dataset.mods.find((m) => m.id === modId)?.side, `${e.name}:${modId}`).toBe(e.side);
        }
        for (const cls of g.classes) {
          const bases = dataset.bases.filter((b) => b.itemClass === cls);
          expect(bases.length, `${e.name}:${cls}`).toBeGreaterThan(0);
          const resolved = bases.some((b) => {
            const pool = resolveWeaponPool(dataset, b.id, 82, DEFAULT_COMMUNITY_OVERLAY);
            const poolIds = new Set([...pool.prefixes, ...pool.suffixes].map((m) => m.id));
            return findEssenceForMods(cls, poolIds)?.name !== undefined &&
              ids.some((id) => poolIds.has(id));
          });
          expect(resolved, `${e.name}:${cls}`).toBe(true);
        }
      }
    }
    expect(dataset.mods.find((m) => m.id === 'IncreasedLife8')?.side).toBe('P');
    expect(WEAPON_ESSENCES.find((e) => e.name === 'Perfect Essence of Ruin')?.side).toBe('P');
    expect(findEssenceForMods('Jewel', new Set(['IncreasedLife8', 'LocalIncreasedEnergyShieldPercent5']))).toBeNull();
  });

  it('enforces Jewel 2P+2S slot limits, forbids essences/exalts at cap, and labels Preserved Cranium', () => {
    const ruby = 'Metadata/Items/Jewels/JewelStr';
    const tlRuby = 'Metadata/Items/Jewels/JewelRadiusStr';
    for (const baseId of [ruby, tlRuby]) {
      const pool = resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
      const pMods = pool.prefixes.slice(0, 3);
      expect(() =>
        resolveGoalContext(pool, {
          id: 'j-over', title: 'j', description: '', baseId, ilvl: 82,
          targets: pMods.map((m) => ({
            id: m.id, label: m.textZh ?? m.id, side: 'P', isDesecrated: false, group: m.primaryGroup, modId: m.id, minReq: 1,
          })),
          enabledMechanisms: ALL_MECHANISMS_ENABLED,
          restartPenalty: 0,
        })
      ).toThrow(new AppError({ code: 'sidesOverfull', used: { P: 3, S: 0 }, maxP: 2, maxS: 2 }));

      const ctx = resolveGoalContext(pool, {
        id: 'j-ok', title: 'j', description: '', baseId, ilvl: 82,
        targets: [
          {
            id: pool.prefixes[0].id,
            label: pool.prefixes[0].textZh ?? pool.prefixes[0].id,
            side: 'P', isDesecrated: false, group: pool.prefixes[0].primaryGroup, modId: pool.prefixes[0].id, minReq: 1,
          },
          {
            id: pool.desecratedSuffixes[0].id,
            label: pool.desecratedSuffixes[0].textZh ?? pool.desecratedSuffixes[0].id,
            side: 'S', isDesecrated: true, group: pool.desecratedSuffixes[0].primaryGroup, modId: pool.desecratedSuffixes[0].id, minReq: 1,
          },
        ],
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
      });
      const full4 = enumerateActionsC(
        { rarity: 2, mask: 1, lowP: 1, highP: 0, lowS: 2, highS: 0, blk: 0, fracId: -1, desSlot: 0 },
        ctx
      ).map((a) => a.action);
      expect(full4).toContain('CHAOS');
      expect(full4).toContain('ANNUL');
      expect(full4).toContain('FRACTURE');
      expect(full4.some((n) => n.startsWith('EXALT') || n.startsWith('OMEN_SINISTRAL_EXALT') || n.startsWith('OMEN_DEXTRAL_EXALT'))).toBe(false);
      expect(full4.some((n) => n.startsWith('ESSENCE_'))).toBe(false);
      expect(full4.some((n) => n.endsWith('_GREATER') || n.endsWith('_PERFECT'))).toBe(false);

      const desMeta = describeAction('DESECRATE_DEXTRAL:1', ['P', 'S'], [null, null], ctx.profile.abyssBone);
      expect(desMeta.labelZh).toContain('保存良好的顱骨');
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

  it('assigns melee vs ranged Haste essence tiers accurately to Talisman and TrapTool', () => {
    const talisman = 'Metadata/Items/Weapons/TwoHandWeapons/Talismans/Talisman7Endgame';
    const trap = 'Metadata/Items/Weapons/TwoHandWeapons/Traps/FourTrap12Endgame';
    expect(ctxFor(talisman, [speed(60)]).targets[0].essence?.modId).toBe('LocalIncreasedAttackSpeed7');
    expect(ctxFor(trap, [speed(30)]).targets[0].essence?.modId).toBe('LocalIncreasedAttackSpeed4');
    expect(ctxFor(trap, [speed(37)]).targets[0].essence).toBeNull();
  });
});

describe('Omen of Greater Exaltation (B3) and per-currency toggles', () => {
  const BOW = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
  const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';
  const WAND = 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand6';

  it('enforces >= 2 open slots, prunes redundant directional variants, and spills over on small pools', () => {
    const bowCtx = resolveGoalContext(resolveWeaponPool(dataset, BOW, 82, DEFAULT_COMMUNITY_OVERLAY), {
      id: 'g-bow', title: '', description: '', baseId: BOW, ilvl: 82,
      targets: [
        { id: 'p', label: 'p', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
        { id: 's', label: 's', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    const oneOpen = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 2, lowS: 0, highS: 3, blk: 0, fracId: -1, desSlot: 0 },
      bowCtx
    ).map((a) => a.action);
    expect(oneOpen.some((n) => n.startsWith('OMEN_GREATER_'))).toBe(false);

    const onlyPOpen = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 3, blk: 0, fracId: -1, desSlot: 0 },
      bowCtx
    ).map((a) => a.action);
    expect(onlyPOpen).toContain('OMEN_GREATER_EXALT');
    expect(onlyPOpen.some((n) => n.startsWith('OMEN_GREATER_SINISTRAL_EXALT'))).toBe(false);
    expect(onlyPOpen.some((n) => n.startsWith('OMEN_GREATER_DEXTRAL_EXALT'))).toBe(false);

    const bothOpen = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0 },
      bowCtx
    ).map((a) => a.action);
    expect(bothOpen).toContain('OMEN_GREATER_EXALT');
    expect(bothOpen).toContain('OMEN_GREATER_SINISTRAL_EXALT');
    expect(bothOpen).toContain('OMEN_GREATER_DEXTRAL_EXALT');

    const wandCtx = resolveGoalContext(resolveWeaponPool(dataset, WAND, 55, DEFAULT_COMMUNITY_OVERLAY), {
      id: 'g-wand', title: '', description: '', baseId: WAND, ilvl: 55,
      targets: [
        { id: 'mana', label: 'mana', side: 'P', isDesecrated: false, group: 'IncreasedMana', minReq: 54 },
        { id: 'int', label: 'int', side: 'S', isDesecrated: false, group: 'Intelligence', minReq: 55 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    const perfGreater = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0 },
      wandCtx
    ).find((a) => a.action === 'OMEN_GREATER_EXALT_PERFECT');
    expect(perfGreater).toBeDefined();
    expect(perfGreater!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
  });

  it('gates individual omens, falls back across essence tiers, and requires necromancy only when both sides are open', () => {
    const swordPool = resolveWeaponPool(dataset, SWORD, 82, DEFAULT_COMMUNITY_OVERLAY);
    const hasteTarget = { id: 'speed', label: 'speed', side: 'S' as const, isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 37 };
    const noGreaterEss = resolveGoalContext(swordPool, {
      id: 'ess-fb', title: '', description: '', baseId: SWORD, ilvl: 82,
      targets: [hasteTarget],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      disabledCurrencies: ['essence_greater'],
      restartPenalty: 0,
    });
    expect(noGreaterEss.targets[0].essence?.name).toBe('Essence of Haste');

    const bowPool = resolveWeaponPool(dataset, BOW, 82, DEFAULT_COMMUNITY_OVERLAY);
    const noGreaterExalt = resolveGoalContext(bowPool, {
      id: 'no-ge', title: '', description: '', baseId: BOW, ilvl: 82,
      targets: [
        { id: 'p', label: 'p', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
        { id: 'a', label: 'a', side: 'P', isDesecrated: true, group: 'LightningResistancePenetration', modId: 'AbyssModGenWeaponUlamanPrefixLightningPenetration', minReq: 65 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      disabledCurrencies: ['omen_greater_exalt', 'omen_abyssal_echoes', 'omen_sinistral_necromancy'],
      restartPenalty: 0,
    });
    const rareOpen = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0 },
      noGreaterExalt
    ).map((a) => a.action);
    expect(rareOpen.some((n) => n.startsWith('OMEN_GREATER_'))).toBe(false);
    expect(rareOpen).toContain('OMEN_SINISTRAL_EXALT');
    expect(rareOpen.some((n) => n.startsWith('DESECRATE_SINISTRAL'))).toBe(false);

    const suffixFull = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 3, blk: 0, fracId: -1, desSlot: 0 },
      noGreaterExalt
    ).map((a) => a.action);
    expect(suffixFull).toContain('DESECRATE_SINISTRAL:1');
    expect(suffixFull).not.toContain('DESECRATE_SINISTRAL_ECHOES:1');
  });
});
