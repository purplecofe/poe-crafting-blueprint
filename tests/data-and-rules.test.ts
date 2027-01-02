import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_RUNE_SOCKETS_BY_CLASS } from '../src/data/baseRules';
import { costModelFor, DEFAULT_BASE_PRICE, PLAN_MODES } from '../src/data/effort';
import syncConstants from '../src/data/syncConstants.json';
import { isoDateOf, parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { AppError } from '../src/errors';
import { dataset, TEST_GOALS } from './fixtures';
import { WEAPON_ESSENCES } from '../src/data/essences';
import { ALL_MECHANISMS_ENABLED, getItemProfile, profileOfBase, resolveRunes, type CraftingGoal, type CraftingTargetSpec, type LevelCState, type PriceSnapshot } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { describeAction, findEssenceForMods } from '../src/rules/mechanicsRegistry';
import { enumerateActionsC, getStateCountsC, resolveGoalContext, startStateC } from '../src/rules/transitionEngine';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { extractRouteMap } from '../src/solver/routeMap';
import { solvePolicy } from '../src/solver/solveRoute';
import { availablePoolSlots, canKeep, clashEntriesFor, clashWith, kindsFor, toTarget } from '../src/ui/affixes';

describe('Layer A: RePoE weapon dataset & pluggable weight overlay', () => {
  it('keeps dataset classes and runes in sync with syncConstants.json', () => {
    for (const itemClass of dataset.weaponClasses) {
      expect(Object.hasOwn(MAX_RUNE_SOCKETS_BY_CLASS, itemClass), itemClass).toBe(true);
    }
    expect(dataset.runes.map((r) => r.id).sort()).toEqual(Object.keys(syncConstants.warpingRuneIds).sort());
  });

  it('loads released non-unique PoE2 weapon bases and includes desecrated mods', () => {
    expect(dataset.bases.length).toBeGreaterThan(200);
    expect(dataset.bases.some((b) => /Unique/i.test(b.id))).toBe(false);
    expect(dataset.bases.filter((b) => b.tags.includes('runeforged') || /^Rune(forged|mastered) /.test(b.name))).toEqual([]);
    expect(dataset.mods.some((m) => m.domain === 'item')).toBe(true);
    expect(dataset.mods.some((m) => m.domain === 'desecrated')).toBe(true);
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

  it('applies PoE2 1.0.1 classGroupMultipliers per itemClass and resolves new Sceptre Puppet Master mods', () => {
    const noClassMult = { ...DEFAULT_COMMUNITY_OVERLAY, classGroupMultipliers: [] };
    const ring = dataset.bases
      .filter((b) => b.itemClass === 'Ring')
      .reduce((a, b) => (b.dropLevel > a.dropLevel ? b : a));
    const body = dataset.bases
      .filter((b) => b.itemClass === 'Body Armour')
      .reduce((a, b) => (b.dropLevel > a.dropLevel ? b : a));
    const wand = dataset.bases
      .filter((b) => b.itemClass === 'Wand')
      .reduce((a, b) => (b.dropLevel > a.dropLevel ? b : a));
    const sceptre = dataset.bases
      .filter((b) => b.itemClass === 'Sceptre')
      .reduce((a, b) => (b.dropLevel > a.dropLevel ? b : a));

    const ringNew = resolveWeaponPool(dataset, ring.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ringBase = resolveWeaponPool(dataset, ring.id, 82, noClassMult);

    const findMod = (list: readonly { id: string; weight: number }[], id: string) => {
      const m = list.find((x) => x.id === id);
      expect(m, id).toBeDefined();
      return m!;
    };

    const fdNew = findMod(ringNew.prefixes, 'FireDamagePercent6').weight;
    const fdBase = findMod(ringBase.prefixes, 'FireDamagePercent6').weight;
    expect(fdNew).toBeGreaterThan(fdBase);
    expect(fdNew / fdBase).toBeCloseTo(1.5, 1);

    const csNew = findMod(ringNew.suffixes, 'CastSpeedJewellery5').weight;
    const csBase = findMod(ringBase.suffixes, 'CastSpeedJewellery5').weight;
    expect(csNew).toBeGreaterThan(csBase);
    expect(csNew / csBase).toBeCloseTo(1.25, 1);

    const lrNew = findMod(ringNew.suffixes, 'LifeRegeneration7').weight;
    const lrBase = findMod(ringBase.suffixes, 'LifeRegeneration7').weight;
    expect(lrNew).toBeLessThan(lrBase);
    expect(lrNew / lrBase).toBeCloseTo(0.8, 1);

    const bodyNew = resolveWeaponPool(dataset, body.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bodyBase = resolveWeaponPool(dataset, body.id, 82, noClassMult);
    expect(findMod(bodyNew.suffixes, 'LifeRegeneration7').weight).toBe(
      findMod(bodyBase.suffixes, 'LifeRegeneration7').weight
    );

    const wandNew = resolveWeaponPool(dataset, wand.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    const wandBase = resolveWeaponPool(dataset, wand.id, 82, noClassMult);
    const wandCsNew = wandNew.suffixes.find((m) => m.primaryGroup === 'IncreasedCastSpeed');
    const wandCsBase = wandBase.suffixes.find((m) => m.primaryGroup === 'IncreasedCastSpeed');
    expect(wandCsNew).toBeDefined();
    expect(wandCsNew!.weight).toBe(wandCsBase!.weight);

    const sceptrePool = resolveWeaponPool(dataset, sceptre.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    for (const id of ['PuppetMasterChance1', 'PuppetMasterChance2']) {
      const m = sceptrePool.suffixes.find((x) => x.id === id);
      expect(m, id).toBeDefined();
      expect(m!.primaryGroup).toBe('MinionGainPuppetMasterOnCommand');
    }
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

  it('populates all 28 equipment classes with released bases, mod pools, TW text, and icons', () => {
    expect(dataset.weaponClasses.length).toBe(28);
    for (const removed of ['One Hand Axe', 'Two Hand Axe', 'Flail', 'Claw']) {
      expect(dataset.weaponClasses).not.toContain(removed);
      expect(dataset.bases.some((b) => b.itemClass === removed)).toBe(false);
    }
    expect(dataset.bases.some((b) => /Demigod/i.test(b.id) || b.tags.includes('demigods'))).toBe(false);
    expect(dataset.bases.some((b) => /EtherealBlade1|FourGlovesDexIntAscendancy/.test(b.id))).toBe(false);
    expect(getItemProfile('Quiver').allowBloodmark).toBe(false);
    expect(getItemProfile('Jewel').minRarity).toBe(1);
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

  it('applies CoE tier weight overrides to two-handed flat physical damage mods while preserving manual group overrides', () => {
    const swordId = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword14Endgame';
    const bowId = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow7Endgame';
    const swordPool = resolveWeaponPool(dataset, swordId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bowPool = resolveWeaponPool(dataset, bowId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const expected = [1000, 1000, 1000, 1000, 1000, 600, 400, 200, 100];
    for (let tier = 1; tier <= 9; tier++) {
      const twoHand = swordPool.prefixes.find((m) => m.id === `LocalAddedPhysicalDamageTwoHand${tier}`);
      const oneHandOrBow = bowPool.prefixes.find((m) => m.id === `LocalAddedPhysicalDamage${tier}`);
      expect(twoHand, `LocalAddedPhysicalDamageTwoHand${tier}`).toBeDefined();
      expect(twoHand!.weight).toBe(expected[tier - 1]);
      expect(twoHand!.weight).toBe(oneHandOrBow!.weight);
      expect(twoHand!.provenance).toBe('community_estimated');
    }

    const manualGroupOverride = {
      'group:PhysicalDamage': { weight: 321, provenance: 'manual_override' as const },
    };
    const manualGroupPool = resolveWeaponPool(dataset, swordId, 82, {
      ...DEFAULT_COMMUNITY_OVERLAY,
      overrides: { ...DEFAULT_COMMUNITY_OVERLAY.overrides, ...manualGroupOverride },
    });
    const manualOnlyPool = resolveWeaponPool(dataset, swordId, 82, {
      ...DEFAULT_COMMUNITY_OVERLAY,
      overrides: manualGroupOverride,
    });
    const overridden = manualGroupPool.prefixes.find((m) => m.id === 'LocalAddedPhysicalDamageTwoHand9');
    const manualOnly = manualOnlyPool.prefixes.find((m) => m.id === 'LocalAddedPhysicalDamageTwoHand9');
    expect(overridden?.provenance).toBe('manual_override');
    expect(overridden?.weight).toBe(manualOnly?.weight);
    expect(overridden?.weight).not.toBe(100);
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

    // Weight-proportional P vs S roll on a white base matches remaining pool weights, not 50/50.
    const wP0 = pool.prefixes.reduce((s, m) => s + m.weight, 0);
    const wS0 = pool.suffixes.reduce((s, m) => s + m.weight, 0);
    const pShare = startActs[0].transitions
      .filter((t) => (t.state.mask & 0b000011) !== 0 || t.state.lowP + t.state.highP > 0)
      .reduce((s, t) => s + t.prob, 0);
    expect(pShare).toBeCloseTo(wP0 / (wP0 + wS0), 6);

    // 3-mod Rare cannot Fracture; 4-mod unfractured Rare can Fracture
    const rare3Acts = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 1, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 },
      ctx
    );
    expect(rare3Acts.some((a) => a.action === 'FRACTURE')).toBe(false);
    expect(rare3Acts.some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(false);
    expect(rare3Acts.some((a) => a.action.startsWith('DESECRATE_SINISTRAL_ECHOES'))).toBe(true);

    const rare4DesJunkActs = enumerateActionsC(
      { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 3, craftedId: -1 },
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
      { rarity: 2, mask: 1, lowP: 1, highP: 1, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 3, craftedId: -1 },
      ctx
    ).find((a) => a.action === 'FRACTURE');
    expect(rare5DesJunkFrac).toBeDefined();
    expect(rare5DesJunkFrac!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    // All six slots hold a target, so locked junk ends the item and its level no longer matters.
    const fracOdds = (acts: typeof rare5DesJunkFrac) => Object.fromEntries(acts!.transitions.map((t) => [t.state.fracId, t.prob]));
    expect(fracOdds(rare5DesJunkFrac)).toEqual({ 0: expect.closeTo(0.25, 6), 100: expect.closeTo(0.25, 6), 101: expect.closeTo(0.5, 6) });

    const rare5DesTargetFrac = enumerateActionsC(
      { rarity: 2, mask: (1 << 0) | (1 << 1) | (1 << 2), lowP: 0, highP: 0, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 1, craftedId: -1 },
      ctx
    ).find((a) => a.action === 'FRACTURE');
    expect(rare5DesTargetFrac).toBeDefined();
    expect(rare5DesTargetFrac!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    // The abyss target (2) cannot be fractured.
    expect(fracOdds(rare5DesTargetFrac)).toEqual({ 0: expect.closeTo(0.25, 6), 1: expect.closeTo(0.25, 6), 101: expect.closeTo(0.5, 6) });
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

    const noJunk: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const withSuffixJunk: LevelCState = { ...noJunk, highS: 1 };
    const pNoJunk = ctx.getDesUnveilHitProb('S', 2, 0, noJunk.mask, noJunk);
    const pWithJunk = ctx.getDesUnveilHitProb('S', 2, 0, withSuffixJunk.mask, withSuffixJunk);
    expect(pWithJunk).toBeGreaterThan(pNoJunk);
    expect(ctx.getDesUnveilHitProb('S', 2, 0, noJunk.mask)).toBeCloseTo(pNoJunk, 10);
  });

  it('models Omen of Abyssal Echoes as an independent 3-choice reroll and excludes held groups', () => {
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
    const empty: LevelCState = { rarity: 2, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const holding: LevelCState = { ...empty, mask: 1 };
    const pEmpty = ctx.getDesUnveilHitProb('S', 1, 0, empty.mask, empty);
    const pHolding = ctx.getDesUnveilHitProb('S', 1, 0, holding.mask, holding);
    const pEcho = ctx.getDesUnveilHitProb('S', 1, 1, empty.mask, empty);
    expect(pEmpty).toBeGreaterThan(0);
    expect(pEmpty).toBeLessThan(0.5);
    expect(pHolding).toBeGreaterThan(pEmpty);
    expect(pEcho).toBeCloseTo(1 - (1 - pEmpty) * (1 - pEmpty), 10);
  });

  it('gates OMEN_LIGHT_ANNUL, ECHOES, and non-forced DESECRATE when omens are disabled, and allows full-side DESECRATE with omens', () => {
    const preset = TEST_GOALS[2]; // endgame_bow_6 (target 2 is desecrated P)
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxOn = resolveGoalContext(pool, { ...preset, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 });
    const ctxOff = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: { ...ALL_MECHANISMS_ENABLED, omens: false },
      restartPenalty: 0,
    });

    const withDesJunk: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 1, blk: 0, fracId: -1, desSlot: 3, craftedId: -1 };
    expect(enumerateActionsC(withDesJunk, ctxOff).some((a) => a.action === 'OMEN_LIGHT_ANNUL')).toBe(false);

    // Open both P and S: without omens, targeting P requires Necromancy so it is forbidden.
    const openBoth: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    expect(enumerateActionsC(openBoth, ctxOff).some((a) => a.action.startsWith('DESECRATE_'))).toBe(false);
    expect(enumerateActionsC(openBoth, ctxOn).some((a) => a.action === 'DESECRATE_SINISTRAL:2')).toBe(true);
    expect(enumerateActionsC(openBoth, ctxOn).some((a) => a.action === 'DESECRATE_SINISTRAL_ECHOES:2')).toBe(true);

    // Suffixes full (3/3), Prefixes open (2/3): bone is forced onto P without Necromancy, Echoes still forbidden.
    const forcedP: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 2, highS: 1, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const forcedNames = enumerateActionsC(forcedP, ctxOff).map((a) => a.action);
    expect(forcedNames).toContain('DESECRATE_SINISTRAL:2');
    expect(forcedNames).not.toContain('DESECRATE_SINISTRAL_ECHOES:2');

    // Prefixes full (3/3): allowed with omens (replaces 1 prefix and unveils on P).
    const fullP: LevelCState = { rarity: 2, mask: 1, lowP: 1, highP: 1, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const fullPActs = enumerateActionsC(fullP, ctxOn);
    const fullPDes = fullPActs.find((a) => a.action === 'DESECRATE_SINISTRAL:2');
    expect(fullPDes).toBeDefined();
    expect(fullPDes!.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(enumerateActionsC(fullP, ctxOff).some((a) => a.action.startsWith('DESECRATE_'))).toBe(false);
  });

  it('upgrades Magic items to Rare 3P+3S limits on Regal and restricts Lich Desecration omens to weapons and jewellery', () => {
    const bowPreset = TEST_GOALS[2]; // endgame_bow_6 (target 2 is Ulaman prefix)
    const bowPool = resolveWeaponPool(dataset, bowPreset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bowCtx = resolveGoalContext(bowPool, { ...bowPreset, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 });
    expect(bowCtx.targets[2].lich).toBe('ulaman');

    const magic1P: LevelCState = { rarity: 1, mask: 1, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const magic1PActs = enumerateActionsC(magic1P, bowCtx);
    const magicActs = magic1PActs.map((a) => a.action);
    expect(magicActs).toContain('AUGMENT');
    expect(magicActs).toContain('REGAL');
    const augment1P = magic1PActs.find((a) => a.action === 'AUGMENT')!;
    expect(augment1P.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(
      augment1P.transitions.every(
        (t) =>
          t.state.rarity === 1 &&
          t.state.lowP + t.state.highP === 0 &&
          (t.state.mask & ~1) === (t.state.mask & 0b111000) &&
          (t.state.lowS + t.state.highS > 0 || (t.state.mask & 0b111000) !== 0)
      )
    ).toBe(true);

    // Regal upgrades to Rare (3P+3S), so a 1P Magic bow can roll either a 2nd prefix or a suffix.
    const regal1P = magic1PActs.find((a) => a.action === 'REGAL')!;
    expect(regal1P.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(regal1P.transitions.every((t) => t.state.rarity === 2)).toBe(true);
    expect(regal1P.transitions.some((t) => t.state.lowP + t.state.highP > 0 || (t.state.mask & 0b110) !== 0)).toBe(true);
    expect(regal1P.transitions.some((t) => t.state.lowS + t.state.highS > 0 || (t.state.mask & 0b111000) !== 0)).toBe(true);

    const magicEmpty: LevelCState = { rarity: 1, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const emptyActs = enumerateActionsC(magicEmpty, bowCtx);
    expect(emptyActs.some((a) => a.action === 'AUGMENT')).toBe(false);
    const regalEmpty = emptyActs.find((a) => a.action === 'REGAL')!;
    expect(regalEmpty.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    expect(regalEmpty.transitions.every((t) => t.state.rarity === 2)).toBe(true);

    const rare: LevelCState = { rarity: 2, mask: 1, lowP: 0, highP: 1, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    expect(enumerateActionsC(rare, bowCtx).some((a) => a.action === 'DESECRATE_SINISTRAL_LICH:2')).toBe(true);
    const pPlain = bowCtx.getDesUnveilHitProb('P', 2, 0, rare.mask, rare, null);
    const pLich = bowCtx.getDesUnveilHitProb('P', 2, 0, rare.mask, rare, 'ulaman');
    expect(pLich).toBeGreaterThan(pPlain);

    // Boots (armour) must NOT offer Lich Desecration omens.
    const bootsId = 'Metadata/Items/Armours/Boots/FourBootsDexInt4Endgame';
    const bootsPool = resolveWeaponPool(dataset, bootsId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bootsCtx = resolveGoalContext(bootsPool, {
      id: 'boots-no-lich',
      title: '',
      description: '',
      baseId: bootsId,
      ilvl: 82,
      targets: [
        { id: 'cb', label: 'cb', side: 'S', isDesecrated: true, group: 'CorruptedBlood', modId: 'AbyssModBootsUlamanSuffixCorruptedBloodImmunity', minReq: 65 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    expect(bootsCtx.targets[0].lich).toBeNull();
    expect(enumerateActionsC(rare, bootsCtx).some((a) => a.action.includes('_LICH'))).toBe(false);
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

    const magic2: LevelCState = { rarity: 1, mask: 1, lowP: 0, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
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

    const magic1P: LevelCState = { rarity: 1, mask: 1, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const names1P = enumerateActionsC(magic1P, ctxOn).map((a) => a.action);
    expect(names1P).toContain('OMEN_SINISTRAL_ANNUL');
    expect(names1P).not.toContain('OMEN_DEXTRAL_ANNUL');

    const magic1S: LevelCState = { rarity: 1, mask: 0, lowP: 0, highP: 0, lowS: 1, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const names1S = enumerateActionsC(magic1S, ctxOn).map((a) => a.action);
    expect(names1S).not.toContain('OMEN_SINISTRAL_ANNUL');
    expect(names1S).toContain('OMEN_DEXTRAL_ANNUL');

    const namesOff = enumerateActionsC(magic2, ctxOff).map((a) => a.action);
    expect(namesOff).toContain('ANNUL');
    expect(namesOff).not.toContain('OMEN_SINISTRAL_ANNUL');
    expect(namesOff).not.toContain('OMEN_DEXTRAL_ANNUL');
  });

  it('starts Jewels from a fresh 1P+1S Magic base via NEW_MAGIC_BASE instead of Transmutation', () => {
    const jewelId = 'Metadata/Items/Jewels/JewelStr';
    const pool = resolveWeaponPool(dataset, jewelId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctx = resolveGoalContext(pool, {
      id: 'jewel-start',
      title: 'jewel-start',
      description: '',
      baseId: jewelId,
      ilvl: 82,
      targets: [
        {
          id: pool.prefixes[0].id,
          label: pool.prefixes[0].textZh ?? pool.prefixes[0].id,
          side: 'P',
          isDesecrated: false,
          group: pool.prefixes[0].primaryGroup,
          modId: pool.prefixes[0].id,
          minReq: 1,
        },
        {
          id: pool.suffixes[0].id,
          label: pool.suffixes[0].textZh ?? pool.suffixes[0].id,
          side: 'S',
          isDesecrated: false,
          group: pool.suffixes[0].primaryGroup,
          modId: pool.suffixes[0].id,
          minReq: 1,
        },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    expect(ctx.canRestart).toBe(true);
    const startActs = enumerateActionsC(startStateC(), ctx);
    expect(startActs.map((a) => a.action)).toEqual(['NEW_MAGIC_BASE']);
    const act = startActs[0];
    expect(act.transitions.reduce((s, t) => s + t.prob, 0)).toBeCloseTo(1, 6);
    for (const tr of act.transitions) {
      expect(tr.state.rarity).toBe(1);
      const counts = getStateCountsC(tr.state, ctx.targets);
      expect([counts.p, counts.s]).toEqual([1, 1]);
    }
  });

  it('resolves magicStart states for targets, blockers, low/high junk, and rejects invalid or clashing mods', () => {
    const preset = TEST_GOALS.find((g) => g.id === 'phys_bow_4')!;
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const makeCtx = (...modIds: string[]) =>
      resolveGoalContext(pool, {
        ...preset,
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
        magicStart: { modIds },
      });

    const ctx1T = makeCtx('LocalIncreasedPhysicalDamagePercent7');
    expect(ctx1T.ownStart!.state).toEqual({
      rarity: 1,
      mask: 1 << 0,
      lowP: 0,
      highP: 0,
      lowS: 0,
      highS: 0,
      blk: 0,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    });

    const ctx2T = makeCtx('LocalIncreasedPhysicalDamagePercent7', 'GlobalProjectileSkillGemLevelWeapon5');
    expect(ctx2T.ownStart).not.toBeNull();
    expect(ctx2T.ownStart!.state).toEqual({
      rarity: 1,
      mask: (1 << 0) | (1 << 3),
      lowP: 0,
      highP: 0,
      lowS: 0,
      highS: 0,
      blk: 0,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    });

    const ctxBlkLow = makeCtx('LocalIncreasedPhysicalDamagePercent6', 'LocalIncreasedCriticalStrikeChance1');
    expect(ctxBlkLow.blockerIsLow[0]).toBe(false);
    expect(ctxBlkLow.ownStart!.state).toEqual({
      rarity: 1,
      mask: 0,
      lowP: 0,
      highP: 1,
      lowS: 1,
      highS: 0,
      blk: 1 << 0,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    });

    const restart = enumerateActionsC(ctxBlkLow.ownStart!.state, ctxBlkLow).find((a) => a.action === 'RESTART');
    expect(restart?.transitions).toHaveLength(1);
    expect(restart?.transitions[0].state).toEqual(ctxBlkLow.ownStart!.state);

    const ctxHighJunk = makeCtx('LocalIncreasedPhysicalDamagePercent7', 'AdditionalArrowChance4');
    expect(ctxHighJunk.ownStart!.state).toEqual({
      rarity: 1,
      mask: 1 << 0,
      lowP: 0,
      highP: 0,
      lowS: 0,
      highS: 1,
      blk: 0,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    });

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
      magicStart: { modIds: ['MovementVelocity6', 'FireResist1'] },
    });
    expect(bootsCtx.blockerIsLow[1]).toBe(true);
    expect(bootsCtx.ownStart!.state).toEqual({
      rarity: 1,
      mask: 1 << 0,
      lowP: 0,
      highP: 0,
      lowS: 1,
      highS: 0,
      blk: 1 << 1,
      fracId: -1,
      desSlot: 0,
      craftedId: -1,
    });

    expect(() => makeCtx('NoSuchPrefixMod', 'GlobalProjectileSkillGemLevelWeapon5')).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'P', baseName: pool.base.name, ilvl: 82 })
    );
    expect(() => makeCtx('LocalIncreasedPhysicalDamagePercent7', 'NoSuchSuffixMod')).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'P', baseName: pool.base.name, ilvl: 82 })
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
        magicStart: { modIds: ['JewelFragmentDamage', 'JewelHazardRearmChance'] },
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
    group: 'Onslaught', modId: 'essence:Perfect Essence of Haste', minReq: 72,
  };
  const ctxFor = (baseId: string, targets: CraftingTargetSpec[], ilvl = 82) =>
    resolveGoalContext(resolveWeaponPool(dataset, baseId, ilvl, DEFAULT_COMMUNITY_OVERLAY), {
      id: 't', title: 't', description: '', baseId, ilvl, targets,
      enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0,
    });
  const magic: LevelCState = { rarity: 1, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };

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
        { rarity: 2, mask: 1, lowP: 1, highP: 0, lowS: 2, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 },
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
    // 1-crafted-mod cap: applying an essence sets craftedId, blocking another essence until removed.
    const withCrafted = enumerateActionsC(
      { ...magic, rarity: 2, mask: 1, highP: 2, highS: 1, craftedId: 0 },
      ctx
    );
    expect(withCrafted.filter((a) => a.action.startsWith('ESSENCE_'))).toEqual([]);
    const bowCtx = ctxFor(BOW, [
      speed(30),
      onslaught,
    ]);
    const regaled = enumerateActionsC(magic, bowCtx).find((a) => a.action === 'ESSENCE_REGAL:0');
    expect(regaled?.transitions[0].state.craftedId).toBe(0);
    const afterRegal = enumerateActionsC(regaled!.transitions[0].state, bowCtx);
    expect(afterRegal.filter((a) => a.action.startsWith('ESSENCE_'))).toEqual([]);
  });

  it('assigns real RePoE groups and ilvl 72 to Perfect Essence modifiers', () => {
    const bowPool = resolveWeaponPool(dataset, BOW, 82, DEFAULT_COMMUNITY_OVERLAY);
    const battle = bowPool.essenceMods.find((m) => m.id === 'essence:Perfect Essence of Battle')!;
    const abrasion = bowPool.essenceMods.find((m) => m.id === 'essence:Perfect Essence of Abrasion')!;
    const flames = bowPool.essenceMods.find((m) => m.id === 'essence:Perfect Essence of Flames')!;
    expect(battle.requiredLevel).toBe(72);
    expect(battle.groups).toContain('IncreaseSocketedGemLevel');
    expect(abrasion.groups).toContain('MartialWeaponGainedDamage');
    expect(flames.groups).toContain('MartialWeaponGainedDamage');
    expect(abrasion.stats).not.toEqual(flames.stats);
  });

  it('assigns melee vs ranged Haste essence tiers accurately to Talisman and TrapTool', () => {
    const talisman = 'Metadata/Items/Weapons/TwoHandWeapons/Talismans/Talisman7Endgame';
    const trap = 'Metadata/Items/Weapons/TwoHandWeapons/Traps/FourTrap12Endgame';
    expect(ctxFor(talisman, [speed(60)]).targets[0].essence?.modId).toBe('LocalIncreasedAttackSpeed7');
    expect(ctxFor(trap, [speed(30)]).targets[0].essence?.modId).toBe('LocalIncreasedAttackSpeed4');
    expect(ctxFor(trap, [speed(37)]).targets[0].essence).toBeNull();
  });

  it('supports Forgemarks and Bloodmarks with exact ilvl, profile, sacrifice, and vial selection rules', () => {
    // Dataset: 71 bloodmarked mods, all with bloodvials, requiredLevel 65, suffix only.
    const bmMods = dataset.mods.filter((m) => m.domain === 'bloodmarked');
    expect(bmMods.length).toBe(71);
    expect(bmMods.every((m) => m.side === 'S' && m.requiredLevel === 65 && (m.bloodvials?.length ?? 0) > 0)).toBe(true);

    // Belt uses Hide Forgemark & Sevira default; Amulet uses Gold Forgemark & Rithva default; Jewel uses Raw Bloodstone & no Bloodmark.
    expect(getItemProfile('Belt').forgemark.normal?.name).toBe('Scarlet Hide');
    expect(getItemProfile('Belt').defaultBloodvial).toBe('sevira');
    expect(getItemProfile('Amulet').forgemark.normal?.name).toBe('Vermilion Gold');
    expect(getItemProfile('Amulet').defaultBloodvial).toBe('rithva');
    expect(getItemProfile('Jewel').forgemark.normal?.name).toBe('Raw Bloodstone');
    expect(getItemProfile('Jewel').forgemark.greater).toBeUndefined();
    expect(getItemProfile('Jewel').allowBloodmark).toBe(false);

    // Normal Forgemark capped at ilvl 64 on non-jewels; allowed at ilvl 60; Greater >= 35, Perfect >= 50.
    const bow60 = resolveWeaponPool(dataset, BOW, 60, DEFAULT_COMMUNITY_OVERLAY);
    const ctxBow60 = resolveGoalContext(bow60, {
      id: 'bow60', title: '', description: '', baseId: BOW, ilvl: 60,
      targets: [{ id: 'p', label: 'p', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 30 }],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const magicJunkP: LevelCState = { rarity: 1, mask: 0, lowP: 1, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const fm60 = enumerateActionsC(magicJunkP, ctxBow60).filter((a) => a.action.startsWith('FORGEMARK_P'));
    expect(fm60.map((a) => a.action)).toEqual(['FORGEMARK_P', 'FORGEMARK_P_GREATER', 'FORGEMARK_P_PERFECT']);
    expect(fm60[0].transitions.every((t) => t.state.rarity === 1 && t.state.fracId !== -1)).toBe(true);

    // At ilvl 82, normal Forgemark is excluded on Bow but Raw Bloodstone is allowed on Jewel.
    const bow82 = resolveWeaponPool(dataset, BOW, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxBow82 = resolveGoalContext(bow82, {
      id: 'bow82', title: '', description: '', baseId: BOW, ilvl: 82,
      targets: [
        { id: 'p', label: 'p', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 60 },
        { id: 'bm', label: 'bm', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'PoisonOnHit', modId: 'ConquerorsBowPoisonOnHit1', minReq: 65 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const fm82 = enumerateActionsC(magicJunkP, ctxBow82).map((a) => a.action);
    expect(fm82).not.toContain('FORGEMARK_P');
    expect(fm82).toContain('FORGEMARK_P_GREATER');
    expect(fm82).toContain('FORGEMARK_P_PERFECT');

    // Already fractured -> no Forgemark or Bloodmark.
    const alreadyFrac: LevelCState = { ...magicJunkP, rarity: 2, lowS: 1, fracId: 100 };
    expect(enumerateActionsC(alreadyFrac, ctxBow82).some((a) => a.action.startsWith('FORGEMARK_') || a.action.startsWith('BLOODMARK'))).toBe(false);

    // Blocker-first sacrifice on Forgemark: blk bit 0 on P is cleared before plain junk.
    const rareWithBlocker: LevelCState = { rarity: 2, mask: 0, lowP: 1, highP: 1, lowS: 0, highS: 0, blk: 1, fracId: -1, desSlot: 0, craftedId: -1 };
    const fmBlk = enumerateActionsC(rareWithBlocker, ctxBow82).find((a) => a.action === 'FORGEMARK_P_PERFECT')!;
    expect(fmBlk.transitions.every((t) => (t.state.blk & 1) === 0 || t.state.fracId === 102)).toBe(true);

    // Jewel at ilvl 82: Raw Bloodstone is Rare-jewel only (GGPK directions).
    const jewelId = 'Metadata/Items/Jewels/JewelDex';
    const jewel82 = resolveWeaponPool(dataset, jewelId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxJewel = resolveGoalContext(jewel82, {
      id: 'jewel82', title: '', description: '', baseId: jewelId, ilvl: 82,
      targets: [{ id: 'j0', label: 'j0', side: 'P', isDesecrated: false, group: jewel82.prefixes[0].primaryGroup, minReq: 1 }],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const magicJewelActions = enumerateActionsC({ ...magicJunkP, highS: 1 }, ctxJewel).map((a) => a.action);
    expect(magicJewelActions).not.toContain('FORGEMARK_P');
    expect(magicJewelActions).not.toContain('FORGEMARK_S');
    const rareJewelActions = enumerateActionsC({ ...magicJunkP, rarity: 2, highS: 1 }, ctxJewel).map((a) => a.action);
    expect(rareJewelActions).toContain('FORGEMARK_P');
    expect(rareJewelActions).toContain('FORGEMARK_S');

    // Regression: jewel_ruby_3 never outputs NEW_MAGIC_BASE -> FORGEMARK_P (or any Magic-state Forgemark) across all 4 modes.
    const snapshot: PriceSnapshot = JSON.parse(fs.readFileSync('bench/cost-balance/prices.json', 'utf8'));
    const rubyId = 'Metadata/Items/Jewels/JewelStr';
    const rubyPool = resolveWeaponPool(dataset, rubyId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const rubyTargets: CraftingTargetSpec[] = [
      { id: 'p0', label: 'p0', side: 'P', isDesecrated: false, group: rubyPool.prefixes[0].primaryGroup, minReq: 1 },
      { id: 'p1', label: 'p1', side: 'P', isDesecrated: false, group: rubyPool.prefixes[1].primaryGroup, minReq: 1 },
      { id: 's0', label: 's0', side: 'S', isDesecrated: false, group: rubyPool.suffixes[0].primaryGroup, minReq: 1 },
    ];
    for (const mode of PLAN_MODES) {
      const rubyGoal: CraftingGoal = {
        id: `jewel_ruby_3_${mode}`,
        title: '',
        description: '',
        baseId: rubyId,
        ilvl: 82,
        targets: rubyTargets,
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        restartPenalty: 0,
        maxOrbTier: 'perfect',
        ...(mode === 'steps' ? {} : { costModel: costModelFor(mode, snapshot, DEFAULT_BASE_PRICE) }),
      };
      const g = buildMdpGraph(resolveGoalContext(rubyPool, rubyGoal));
      const sol = solvePolicy(g);
      const map = extractRouteMap(g, sol);
      expect(map.steps[0].id, mode).toBe('NEW_MAGIC_BASE');
      expect(map.steps[1]?.id, mode).not.toBe('FORGEMARK_P');
      expect(map.steps[1]?.id, mode).not.toBe('FORGEMARK_S');
      for (const s of map.steps) {
        if (s.id === 'FORGEMARK_P' || s.id === 'FORGEMARK_S') {
          expect(s.situations.every((sit) => sit.rarity === 2), `${mode} ${s.id}`).toBe(true);
        }
      }
    }

    // Bloodmark legality: requires ilvl >= 65, otherS > 0, fracId === -1.
    const noJunkS: LevelCState = { rarity: 2, mask: 0, lowP: 1, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    expect(enumerateActionsC(noJunkS, ctxBow82).some((a) => a.action.startsWith('BLOODMARK'))).toBe(false);
    const withJunkS: LevelCState = { ...noJunkS, highS: 1 };
    expect(enumerateActionsC(withJunkS, ctxBow82).some((a) => a.action === 'BLOODMARK:1')).toBe(true);
    expect(ctxBow82.targets[1].bloodvial?.name).toBe('Bloodvial of Komaki');

    // Amulet picks Bloodvial of Rithva for Warcry levels and Bloodvial of Sevira for Darkness Chaos Skills.
    const amuletId = 'Metadata/Items/Amulets/FourAmuletB1c';
    const amulet82 = resolveWeaponPool(dataset, amuletId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxAmulet = resolveGoalContext(amulet82, {
      id: 'amulet82', title: '', description: '', baseId: amuletId, ilvl: 82,
      targets: [
        { id: 'warcry', label: 'warcry', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'IncreaseSocketedGemLevel', modId: 'ConquerorsAmuletWarcrySkillLevels1', minReq: 65 },
        { id: 'dark', label: 'dark', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'GainDarkness', modId: 'ConquerorsAmuletGainDarknessChaosSkills1', minReq: 65 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
    });
    expect(ctxAmulet.targets[0].bloodvial?.name).toBe('Bloodvial of Rithva');
    expect(ctxAmulet.targets[1].bloodvial?.name).toBe('Bloodvial of Sevira');
  });

  it('models Omen of Greater Exaltation and stacked directional variants with slot, omen, tier, and Jewel limits', () => {
    const preset = TEST_GOALS[0]; // phys_bow_4 (target 2 = IncreasedAttackSpeed, max req 37)
    const pool = resolveWeaponPool(dataset, preset.baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const ctxOn = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const ctxOff = resolveGoalContext(pool, {
      ...preset,
      enabledMechanisms: { ...ALL_MECHANISMS_ENABLED, omens: false },
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });

    const rare2: LevelCState = { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const acts2 = enumerateActionsC(rare2, ctxOn);
    for (const base of ['OMEN_GREATER_EXALT', 'OMEN_SINISTRAL_GREATER_EXALT', 'OMEN_DEXTRAL_GREATER_EXALT'] as const) {
      const variants = acts2.filter((a) => a.action === base || a.action.startsWith(`${base}_`));
      expect(variants.map((a) => a.action), base).toEqual([base, `${base}_GREATER`, `${base}_PERFECT`]);
      for (const act of variants) {
        expect(act.transitions.reduce((s, t) => s + t.prob, 0), act.action).toBeCloseTo(1, 6);
        for (const tr of act.transitions) {
          const next = getStateCountsC(tr.state, ctxOn.targets);
          expect(next.total, act.action).toBe(4);
          if (base === 'OMEN_SINISTRAL_GREATER_EXALT') expect(next.p, act.action).toBe(3);
          if (base === 'OMEN_DEXTRAL_GREATER_EXALT') expect(next.s, act.action).toBe(3);
        }
      }
    }

    // Perfect tier (minModLevel=50) must apply to both rolls: IncreasedAttackSpeed (idx 2, max req 37) cannot hit.
    for (const perfectName of ['OMEN_GREATER_EXALT_PERFECT', 'OMEN_DEXTRAL_GREATER_EXALT_PERFECT'] as const) {
      const perfectAct = acts2.find((a) => a.action === perfectName)!;
      expect(perfectAct.transitions.some((tr) => (tr.state.mask & (1 << 2)) !== 0), perfectName).toBe(false);
    }

    // omens: false disables all three Greater Exalt actions.
    expect(enumerateActionsC(rare2, ctxOff).some((a) => a.action.includes('GREATER_EXALT'))).toBe(false);

    // 5/6 Rare (1 open slot) cannot use any Greater Exalt action.
    const rare5: LevelCState = { ...rare2, highP: 3, highS: 2 };
    expect(enumerateActionsC(rare5, ctxOn).some((a) => a.action.includes('GREATER_EXALT'))).toBe(false);
    // 6/6 Rare (full) cannot use any Greater Exalt action.
    const rare6: LevelCState = { ...rare2, highP: 3, highS: 3 };
    expect(enumerateActionsC(rare6, ctxOn).some((a) => a.action.includes('GREATER_EXALT'))).toBe(false);
    // 4/6 Rare (2P + 2S): only OMEN_GREATER_EXALT fits; neither side has 2 open slots.
    const rare4: LevelCState = { ...rare2, highP: 2, highS: 2 };
    const names4 = enumerateActionsC(rare4, ctxOn).map((a) => a.action);
    expect(names4).toContain('OMEN_GREATER_EXALT');
    expect(names4).not.toContain('OMEN_SINISTRAL_GREATER_EXALT');
    expect(names4).not.toContain('OMEN_DEXTRAL_GREATER_EXALT');
    // 4/6 Rare (1P + 3S): OMEN_GREATER_EXALT precedes OMEN_SINISTRAL_GREATER_EXALT so ties favor the single omen.
    const rare4OpenP: LevelCState = { ...rare2, highP: 1, highS: 3 };
    const names4OpenP = enumerateActionsC(rare4OpenP, ctxOn).map((a) => a.action);
    expect(names4OpenP.indexOf('OMEN_GREATER_EXALT')).toBeGreaterThanOrEqual(0);
    expect(names4OpenP.indexOf('OMEN_GREATER_EXALT')).toBeLessThan(names4OpenP.indexOf('OMEN_SINISTRAL_GREATER_EXALT'));
    expect(names4OpenP).not.toContain('OMEN_DEXTRAL_GREATER_EXALT');

    // ilvl 45 omits _PERFECT tiers on Greater Exalt actions.
    const pool45 = resolveWeaponPool(dataset, preset.baseId, 45, DEFAULT_COMMUNITY_OVERLAY);
    const ctx45 = resolveGoalContext(pool45, {
      ...preset,
      ilvl: 45,
      targets: [
        { id: 't_atk_spd', label: 'AtkSpeed', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30 },
      ],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const names45 = enumerateActionsC(rare2, ctx45).map((a) => a.action);
    expect(names45).toContain('OMEN_GREATER_EXALT_GREATER');
    expect(names45).not.toContain('OMEN_GREATER_EXALT_PERFECT');
    expect(names45).not.toContain('OMEN_DEXTRAL_GREATER_EXALT_PERFECT');

    // Jewel 2P+2S gating.
    const jewelId = 'Metadata/Items/Jewels/JewelDex';
    const jewelPool = resolveWeaponPool(dataset, jewelId, 82, DEFAULT_COMMUNITY_OVERLAY);
    const jewelCtx = resolveGoalContext(jewelPool, {
      id: 'jewel-ge', title: '', description: '', baseId: jewelId, ilvl: 82,
      targets: [{ id: 'j0', label: 'j0', side: 'P', isDesecrated: false, group: jewelPool.prefixes[0].primaryGroup, minReq: 1 }],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      maxOrbTier: 'perfect',
    });
    const jewel2P: LevelCState = { ...rare2, highP: 2, highS: 0 };
    const jewel2PNames = enumerateActionsC(jewel2P, jewelCtx).map((a) => a.action);
    expect(jewel2PNames).toContain('OMEN_GREATER_EXALT');
    expect(jewel2PNames).toContain('OMEN_DEXTRAL_GREATER_EXALT');
    expect(jewel2PNames).not.toContain('OMEN_SINISTRAL_GREATER_EXALT');
    expect(jewel2PNames.some((n) => n.endsWith('_GREATER') || n.endsWith('_PERFECT'))).toBe(false);

    const jewel3: LevelCState = { ...rare2, highP: 2, highS: 1 };
    expect(enumerateActionsC(jewel3, jewelCtx).some((a) => a.action.includes('GREATER_EXALT'))).toBe(false);
  });
});

describe('Per-currency toggles and flexible pools', () => {
  const BOW = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
  const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';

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
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 },
      noGreaterExalt
    ).map((a) => a.action);
    expect(rareOpen.some((n) => n.startsWith('OMEN_GREATER_'))).toBe(false);
    expect(rareOpen).toContain('OMEN_SINISTRAL_EXALT');
    expect(rareOpen.some((n) => n.startsWith('DESECRATE_SINISTRAL'))).toBe(false);

    const suffixFull = enumerateActionsC(
      { rarity: 2, mask: 0, lowP: 0, highP: 1, lowS: 0, highS: 3, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 },
      noGreaterExalt
    ).map((a) => a.action);
    expect(suffixFull).toContain('DESECRATE_SINISTRAL:1');
    expect(suffixFull).not.toContain('DESECRATE_SINISTRAL_ECHOES:1');
  });

  it('gates individual Magic and Rare omens, Forgemarks and Bloodvials one by one', () => {
    const bowPool = resolveWeaponPool(dataset, BOW, 82, DEFAULT_COMMUNITY_OVERLAY);
    const actionsOf = (disabledCurrencies: readonly string[], rarity: 1 | 2) => {
      const ctx = resolveGoalContext(bowPool, {
        id: 'marks', title: '', description: '', baseId: BOW, ilvl: 82,
        targets: [
          { id: 'p', label: 'p', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
          { id: 'a', label: 'a', side: 'P', isDesecrated: true, group: 'LightningResistancePenetration', modId: 'AbyssModGenWeaponUlamanPrefixLightningPenetration', minReq: 65 },
          { id: 'b', label: 'b', side: 'S', isDesecrated: false, isBloodmarked: true, group: 'PoisonOnHit', modId: 'ConquerorsBowPoisonOnHit1', minReq: 65 },
        ],
        enabledMechanisms: ALL_MECHANISMS_ENABLED,
        disabledCurrencies,
        restartPenalty: 0,
      });
      const highP = rarity === 1 ? 0 : 1;
      return enumerateActionsC(
        { rarity, mask: 0, lowP: 0, highP, lowS: 0, highS: 1, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 },
        ctx
      ).map((a) => a.action);
    };
    const has = (actions: readonly string[], start: string) => actions.some((a) => a.startsWith(start));

    for (const [id, rarity, action] of [
      ['omen_dextral_annul', 1, 'OMEN_DEXTRAL_ANNUL'],
      ['omen_sovereign', 2, 'DESECRATE_SINISTRAL_LICH'],
      ['bloodvial_of_komaki', 2, 'BLOODMARK'],
      ['sovereign_iron', 2, 'FORGEMARK_S_PERFECT'],
    ] as const) {
      expect(has(actionsOf([], rarity), action), `${action} allowed`).toBe(true);
      expect(has(actionsOf([id], rarity), action), `${action} without ${id}`).toBe(false);
    }
    // Turning off one Lich omen or one Forgemark leaves the others alone.
    expect(has(actionsOf(['omen_liege'], 2), 'DESECRATE_SINISTRAL_LICH')).toBe(true);
    expect(has(actionsOf(['sovereign_iron'], 2), 'FORGEMARK_S_GREATER')).toBe(true);
  });

  it('every offered flexible pool tier resolves across item classes and item levels', () => {
    const seen = new Set<string>();
    const ilvls = [12, 13, 24, 25, 37, 48, 60, 71, 75, 82, 86];
    for (const base of dataset.bases) {
      const arch = base.defenceArchetype ?? '';
      if (seen.has(`${base.itemClass}|${arch}`)) continue;
      seen.add(`${base.itemClass}|${arch}`);
      for (const ilvl of ilvls) {
        const pool = resolveWeaponPool(dataset, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY);
        const kinds = kindsFor(dataset, base.id, ilvl);
        for (const kind of kinds) {
          if (!kind.pool) continue;
          expect(kind.tiers.length, `${base.id} ilvl=${ilvl} ${kind.key}`).toBeGreaterThan(0);
          for (const t of kind.tiers) {
            const target = toTarget(kind, { key: kind.key, minReq: t.requiredLevel, count: 1 });
            expect(
              () => resolveGoalContext(pool, {
                id: 'pool-tier-check',
                title: '',
                description: '',
                baseId: base.id,
                ilvl,
                targets: [target],
                enabledMechanisms: ALL_MECHANISMS_ENABLED,
                restartPenalty: 0,
              }),
              `${base.itemClass}(${arch}) ${base.id} ilvl=${ilvl} ${kind.key} minReq=${t.requiredLevel}`
            ).not.toThrow();
            if (kind.pool.extraGroup && kind.pool.extraTiers.length > 0) {
              const targetChaos = toTarget(kind, { key: kind.key, minReq: t.requiredLevel, count: 1, includeChaos: true });
              expect(
                () => resolveGoalContext(pool, {
                  id: 'pool-tier-check-chaos',
                  title: '',
                  description: '',
                  baseId: base.id,
                  ilvl,
                  targets: [targetChaos],
                  enabledMechanisms: ALL_MECHANISMS_ENABLED,
                  restartPenalty: 0,
                }),
                `${base.itemClass}(${arch}) ${base.id} ilvl=${ilvl} ${kind.key}+chaos minReq=${t.requiredLevel}`
              ).not.toThrow();
            }
          }
        }
      }
    }
  });

  it('absorbs auto-kept Magic modifiers into flexible pools regardless of selection order', () => {
    const coatId = 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame';
    const coatProfile = getItemProfile('Body Armour');
    const coatKinds = kindsFor(dataset, coatId, 82);
    const anyRes = coatKinds.find((k) => k.pool?.id === 'any_res')!;
    const fire = coatKinds.find((k) => !k.pool && k.groups.has('FireResistance'))!;
    const chaos = coatKinds.find((k) => !k.pool && k.groups.has('ChaosResistance'))!;
    const dex = coatKinds.find((k) => !k.pool && k.groups.has('Dexterity'))!;

    const autoFire = { kind: fire, pick: { key: fire.key, minReq: 71 }, held: fire.tiers[0] };
    const autoChaos = { kind: chaos, pick: { key: chaos.key, minReq: 68 }, held: chaos.tiers[0] };

    // Order A: Magic FireResist held first -> auto-kept Fire does not block adding Any Resistance.
    expect(clashWith(anyRes, clashEntriesFor(anyRes, [autoFire], []), coatProfile, 1)).toBeNull();
    // Order B: Any Resistance picked first -> auto-kept Fire is dropped by canKeep.
    const poolResEntry = { kind: anyRes, pick: { key: anyRes.key, minReq: 60, count: 2 } };
    expect(canKeep({ kind: fire, mod: fire.tiers[0] }, [poolResEntry], coatProfile)).toBe(false);
    // Same for Magic Strength -> Any Attribute (on an Amulet that rolls all three attributes).
    const amuletProfile = getItemProfile('Amulet');
    const amuletKinds = kindsFor(dataset, 'Metadata/Items/Amulets/FourAmulet8', 82);
    const anyAttr = amuletKinds.find((k) => k.pool?.id === 'any_attr')!;
    const str = amuletKinds.find((k) => !k.pool && k.groups.has('Strength'))!;
    const autoStr = { kind: str, pick: { key: str.key, minReq: 66 }, held: str.tiers[0] };
    expect(clashWith(anyAttr, clashEntriesFor(anyAttr, [autoStr], []), amuletProfile, 1)).toBeNull();
    // Auto-kept Chaos does not block expanding Any Resistance with includeChaos.
    const resWithChaosPick = { key: anyRes.key, minReq: 60, count: 2, includeChaos: true };
    const chosenWithAutoChaos = [autoChaos, { kind: anyRes, pick: { key: anyRes.key, minReq: 60, count: 2 } }];
    const pickedOnlyPool = [{ kind: anyRes, pick: { key: anyRes.key, minReq: 60, count: 2 } }];
    expect(clashWith(anyRes, clashEntriesFor(anyRes, [autoChaos], [], resWithChaosPick), coatProfile, 1, resWithChaosPick)).toBeNull();
    expect(availablePoolSlots(anyRes, resWithChaosPick, chosenWithAutoChaos, pickedOnlyPool, coatProfile.rareLimits.S)).toBe(3);
    // Full suffix side with auto-kept Fire still frees Fire's slot when picking Any Resistance.
    const defl = coatKinds.find((k) => !k.pool && k.groups.has('EvasionAppliesToDeflection'))!;
    const explicit1 = { kind: defl, pick: { key: defl.key, minReq: 66 } };
    const explicit2 = { kind: dex, pick: { key: dex.key, minReq: 66 } };
    const chosenFull = [autoFire, explicit1, explicit2];
    const pickedTwo = [explicit1, explicit2];
    expect(clashWith(anyRes, clashEntriesFor(anyRes, chosenFull, pickedTwo), coatProfile, 1)).toBeNull();
    expect(availablePoolSlots(anyRes, { key: anyRes.key, minReq: 60, count: 1 }, chosenFull, pickedTwo, coatProfile.rareLimits.S)).toBe(1);
    // Explicit Fire in `picked` STILL blocks Any Resistance with sameGroup.
    const explicitFire = { kind: fire, pick: { key: fire.key, minReq: 71 } };
    expect(clashWith(anyRes, clashEntriesFor(anyRes, [explicitFire], [explicitFire]), coatProfile, 1)).toEqual({
      code: 'sameGroup',
      other: fire,
    });
  });

  it('uses generic tier descriptions for flexible pool kinds', () => {
    const resKinds = kindsFor(dataset, 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame', 82);
    const anyRes = resKinds.find((k) => k.pool?.id === 'any_res')!;
    expect(anyRes.tiers.length).toBeGreaterThan(0);
    for (const t of anyRes.tiers) {
      expect(t.text).toContain('Elemental Resistance');
      expect(t.text).not.toContain('Fire');
      expect(t.textZh).toContain('元素抗性');
      expect(t.textZh).not.toContain('火焰');
    }

    const amuletKinds = kindsFor(dataset, 'Metadata/Items/Amulets/FourAmulet8', 82);
    const anyAttr3 = amuletKinds.find((k) => k.pool?.id === 'any_attr')!;
    expect(anyAttr3.tiers.length).toBeGreaterThan(0);
    for (const t of anyAttr3.tiers) {
      expect(t.text).toContain('Attribute');
      expect(t.text).not.toContain('Strength');
      expect(t.textZh).toContain('屬性');
      expect(t.textZh).not.toContain('力量');
    }

    const strDexKinds = kindsFor(dataset, 'Metadata/Items/Armours/Gloves/FourGlovesStrDex4Endgame', 82);
    const anyAttrStrDex = strDexKinds.find((k) => k.pool?.id === 'any_attr')!;
    expect(anyAttrStrDex.tiers.length).toBeGreaterThan(0);
    for (const t of anyAttrStrDex.tiers) {
      expect(t.text).toContain('Str/Dex');
      expect(t.text).not.toMatch(/\b(Strength|Dexterity|Intelligence)\b/);
      expect(t.textZh).toContain('力量/敏捷');
      expect(t.textZh).not.toMatch(/點(力量|敏捷|智慧)$/);
    }

    const dexIntBase = dataset.bases.find((b) => b.defenceArchetype === 'dex_int')!;
    const dexIntKinds = kindsFor(dataset, dexIntBase.id, 82);
    const anyAttrDexInt = dexIntKinds.find((k) => k.pool?.id === 'any_attr')!;
    expect(anyAttrDexInt.tiers.length).toBeGreaterThan(0);
    for (const t of anyAttrDexInt.tiers) {
      expect(t.text).toContain('Dex/Int');
      expect(t.text).not.toMatch(/\b(Strength|Dexterity|Intelligence)\b/);
      expect(t.textZh).toContain('敏捷/智慧');
      expect(t.textZh).not.toMatch(/點(力量|敏捷|智慧)$/);
    }
  });
});

describe('Warping Runes data, ordered spawn weights, split groups, and socket caps', () => {
  it('ships all 7 supported Warping Runes and all 126 warping mods with bilingual text', () => {
    expect(dataset.runes.map((r) => r.id).sort()).toEqual(['katla', 'kolr', 'medved', 'serle', 'thrud', 'uhtred', 'vorana']);
    for (const r of dataset.runes) {
      expect(r.nameZh.length).toBeGreaterThan(0);
      expect(r.effectZh.length).toBeGreaterThan(0);
      expect(r.effectEn.length).toBeGreaterThan(0);
      expect(r.iconPath.length).toBeGreaterThan(0);
    }
    const warpingMods = dataset.mods.filter((m) => m.runeId !== undefined);
    expect(warpingMods.length).toBe(126);
    expect(warpingMods.every((m) => m.text.length > 0 && Boolean(m.textZh))).toBe(true);
  });

  it('respects ordered spawn_weights exclusions when rune tags are added', () => {
    const bodyInt = dataset.bases.find((b) => b.id === 'Metadata/Items/Armours/BodyArmours/FourBodyInt10Endgame')!;
    const bodyStrDex = dataset.bases.find((b) => b.id === 'Metadata/Items/Armours/BodyArmours/FourBodyStrDex8Endgame')!;
    const mace1h = dataset.bases.find((b) => b.id === 'Metadata/Items/Weapons/OneHandWeapons/OneHandMaces/FourOneHandMace8Endgame')!;

    const intSoul = resolveWeaponPool(dataset, bodyInt.id, 82, DEFAULT_COMMUNITY_OVERLAY, ['medved']).prefixes.concat(
      resolveWeaponPool(dataset, bodyInt.id, 82, DEFAULT_COMMUNITY_OVERLAY, ['medved']).suffixes
    ).filter((m) => m.runeId === 'medved');
    expect(intSoul.length).toBe(11);
    expect(intSoul.some((m) => m.id === 'SoulInfluenceSpiritDefencesHybridArmourEvasion')).toBe(false);

    const sdSoul = resolveWeaponPool(dataset, bodyStrDex.id, 82, DEFAULT_COMMUNITY_OVERLAY, ['medved']).prefixes.filter((m) => m.runeId === 'medved');
    expect(sdSoul.some((m) => m.id === 'SoulInfluenceSpiritDefencesHybridArmourEvasion')).toBe(true);
    expect(sdSoul.some((m) => m.id === 'SoulInfluenceManaDefencesHybridArmourEvasion')).toBe(true);

    const maceDestr = resolveWeaponPool(dataset, mace1h.id, 82, DEFAULT_COMMUNITY_OVERLAY, ['thrud']).suffixes.filter((m) => m.runeId === 'thrud');
    expect(maceDestr.length).toBe(6);
    expect(maceDestr.some((m) => m.id === 'DestructionInfluenceManaModifierEffect')).toBe(false);
  });

  it('keeps rune crit separate from normal crit while blocking the shared group', () => {
    const glovesId = 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame';
    const pool = resolveWeaponPool(dataset, glovesId, 82, DEFAULT_COMMUNITY_OVERLAY, ['kolr']);
    const kinds = kindsFor(dataset, glovesId, 82, ['kolr']);
    const runeCrit = kinds.find((k) => k.runeId === 'kolr' && k.groups.has('CriticalStrikeChanceIncrease'))!;
    const normalCrit = kinds.find((k) => !k.runeId && k.source === 'roll' && k.groups.has('CriticalStrikeChanceIncrease'))!;
    expect(runeCrit).toBeTruthy();
    expect(normalCrit).toBeTruthy();
    expect(runeCrit.key).not.toBe(normalCrit.key);
    expect(clashWith(runeCrit, [normalCrit], profileOfBase(pool.base, pool.runes))).toEqual({ code: 'sameGroup', other: normalCrit });

    const ctx = resolveGoalContext(pool, {
      id: 'split-crit',
      title: '',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      targets: [toTarget(runeCrit, 75)],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      runes: ['kolr'],
    });
    expect([...ctx.targets[0].matchingIds]).toEqual(['MarksmanInfluenceCriticalHitChance3']);
    expect(ctx.targets[0].matchingIds.has('CriticalStrikeChance5')).toBe(false);
    expect(ctx.targets[0].blockedGroups.has('CriticalStrikeChanceIncrease')).toBe(true);
  });

  it('applies Serle limits to Magic and Rare items and enforces socket and limit-1 rules', () => {
    const gloves = dataset.bases.find((b) => b.id === 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame')!;
    const serle = resolveRunes(dataset, gloves, ['serle']);
    const profile = profileOfBase(gloves, serle);
    expect(profile.magicLimits).toEqual({ P: 1, S: 2 });
    expect(profile.rareLimits).toEqual({ P: 3, S: 4 });

    for (const cls of ['Ring', 'Sceptre', 'Quiver', 'Jewel']) {
      const b = dataset.bases.find((x) => x.itemClass === cls)!;
      expect(resolveRunes(dataset, b, ['serle', 'thrud'])).toEqual([]);
    }
    expect(resolveRunes(dataset, gloves, ['kolr', 'kolr', 'serle', 'katla']).map((r) => r.id)).toEqual(['kolr', 'serle']);
    expect(resolveRunes(dataset, gloves, ['thrud']).map((r) => r.id)).toEqual([]);
  });

  it('keeps ordinary modifier weights unchanged when Warping Runes are enabled', () => {
    const glovesId = 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame';
    const glovesNoRune = resolveWeaponPool(dataset, glovesId, 82, DEFAULT_COMMUNITY_OVERLAY, []);
    const glovesKolr = resolveWeaponPool(dataset, glovesId, 82, DEFAULT_COMMUNITY_OVERLAY, ['kolr']);
    for (const id of ['GlobalMeleeSkillGemLevel2', 'CriticalStrikeChance5']) {
      const baseW = glovesNoRune.suffixes.find((m) => m.id === id)!.weight;
      const runeW = glovesKolr.suffixes.find((m) => m.id === id)!.weight;
      expect(runeW, id).toBe(baseW);
    }

    const sigBases = new Map<string, (typeof dataset.bases)[number]>();
    for (const b of dataset.bases) {
      const sig = `${b.itemClass}|${[...b.tags].sort().join(',')}`;
      if (!sigBases.has(sig)) sigBases.set(sig, b);
    }
    for (const ilvl of [65, 82]) {
      for (const base of sigBases.values()) {
        const compat = dataset.runes
          .filter((r) => r.addsTags?.length && resolveRunes(dataset, base, [r.id]).length > 0)
          .map((r) => r.id);
        if (compat.length === 0) continue;
        const combos: string[][] = [];
        for (let i = 0; i < compat.length; i++) {
          combos.push([compat[i]]);
          for (let j = i + 1; j < compat.length; j++) combos.push([compat[i], compat[j]]);
        }
        const basePool = resolveWeaponPool(dataset, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY, []);
        const baseWeights = new Map([...basePool.prefixes, ...basePool.suffixes].map((m) => [m.id, m.weight]));
        for (const runes of combos) {
          const pool = resolveWeaponPool(dataset, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY, runes);
          for (const m of [...pool.prefixes, ...pool.suffixes]) {
            if (!m.runeId) {
              expect(m.weight, `${base.id} ilvl=${ilvl} runes=${runes.join(',')} mod=${m.id}`).toBe(baseWeights.get(m.id));
            }
          }
        }
      }
    }
  });

  it('keeps Katla faster and slower leech as distinct targets with no duplicate-level rune kinds', () => {
    const sigBases = new Map<string, (typeof dataset.bases)[number]>();
    for (const b of dataset.bases) {
      const sig = `${b.itemClass}|${[...b.tags].sort().join(',')}`;
      if (!sigBases.has(sig)) sigBases.set(sig, b);
    }
    for (const base of sigBases.values()) {
      const compat = dataset.runes
        .filter((r) => r.addsTags?.length && resolveRunes(dataset, base, [r.id]).length > 0)
        .map((r) => r.id);
      if (compat.length === 0) continue;
      const combos: string[][] = [];
      for (let i = 0; i < compat.length; i++) {
        combos.push([compat[i]]);
        for (let j = i + 1; j < compat.length; j++) combos.push([compat[i], compat[j]]);
      }
      for (const runes of combos) {
        const kinds = kindsFor(dataset, base.id, 82, runes);
        for (const k of kinds) {
          if (!k.runeId) continue;
          const reqs = new Set(k.tiers.map((t) => t.requiredLevel));
          expect(reqs.size, `${base.id} runes=${runes.join(',')} kind=${k.key}`).toBe(k.tiers.length);
        }
      }
    }

    const glovesId = 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame';
    const pool = resolveWeaponPool(dataset, glovesId, 82, DEFAULT_COMMUNITY_OVERLAY, ['katla']);
    const kinds = kindsFor(dataset, glovesId, 82, ['katla']);
    const fasterKind = kinds.find((k) => k.tiers.some((t) => t.id === 'DecayInfluenceFasterLeech1'))!;
    const slowerKind = kinds.find((k) => k.tiers.some((t) => t.id === 'DecayInfluenceSlowerLeech1'))!;
    expect(fasterKind).toBeTruthy();
    expect(slowerKind).toBeTruthy();
    expect(fasterKind.key).not.toBe(slowerKind.key);

    const fasterTarget = toTarget(fasterKind, 45);
    const slowerTarget = toTarget(slowerKind, 45);
    expect(fasterTarget.modIds).toEqual(['DecayInfluenceFasterLeech1']);
    expect(slowerTarget.modIds).toEqual(['DecayInfluenceSlowerLeech1']);

    const fasterMod = pool.suffixes.find((m) => m.id === 'DecayInfluenceFasterLeech1')!;
    const slowerMod = pool.suffixes.find((m) => m.id === 'DecayInfluenceSlowerLeech1')!;

    const fasterCtx = resolveGoalContext(pool, {
      id: 'faster-leech',
      title: '',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      targets: [fasterTarget],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      runes: ['katla'],
    });
    expect([...fasterCtx.targets[0].matchingIds]).toEqual(['DecayInfluenceFasterLeech1']);
    expect(fasterCtx.targets[0].matchingIds.has('DecayInfluenceSlowerLeech1')).toBe(false);
    expect(fasterCtx.targets[0].blockedGroups.has('LifeLeech')).toBe(true);
    expect(slowerMod.groups.some((g) => fasterCtx.targets[0].blockedGroups.has(g))).toBe(true);

    const slowerCtx = resolveGoalContext(pool, {
      id: 'slower-leech',
      title: '',
      description: '',
      baseId: glovesId,
      ilvl: 82,
      targets: [slowerTarget],
      enabledMechanisms: ALL_MECHANISMS_ENABLED,
      restartPenalty: 0,
      runes: ['katla'],
    });
    expect([...slowerCtx.targets[0].matchingIds]).toEqual(['DecayInfluenceSlowerLeech1']);
    expect(slowerCtx.targets[0].matchingIds.has('DecayInfluenceFasterLeech1')).toBe(false);
    expect(slowerCtx.targets[0].blockedGroups.has('LifeLeech')).toBe(true);
    expect(fasterMod.groups.some((g) => slowerCtx.targets[0].blockedGroups.has(g))).toBe(true);
  });
});
