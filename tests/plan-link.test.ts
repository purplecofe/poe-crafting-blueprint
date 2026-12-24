import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, profileOfBase } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { carryMagic, defaultMinReq, kindsFor, type MagicPlan } from '../src/ui/affixes';
import { DEFAULT_PLAN, planFromHash, planToHash, type Plan } from '../src/ui/planLink';
import { dataset as data } from './fixtures';

const BOW = 'Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
const JEWEL_DEX = 'Items/Jewels/JewelDex';
const kindsOf = (id: string, ilvl = 82) => kindsFor(data, id, ilvl);

describe('plan links', () => {
  it('restores every affix and tier of every item class', () => {
    for (const itemClass of data.weaponClasses) {
      const base = data.bases.find((b) => b.itemClass === itemClass);
      if (!base) continue;
      const kinds = kindsOf(base.id);
      for (const kind of kinds) {
        for (const minReq of new Set(kind.tiers.map((m) => m.requiredLevel))) {
          const plan: Plan = { ...DEFAULT_PLAN, base, picks: [{ key: kind.key, minReq }] };
          expect(planFromHash(data, planToHash(plan, kinds)), `${itemClass} ${kind.key}`).toEqual({ plan, note: null });
        }
      }
    }
  });

  it('restores item level and method limits', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 70);
    const plan: Plan = {
      base,
      ilvl: 70,
      picks: ['P', 'S'].map((side) => kinds.find((k) => k.side === side)!).map((k) => ({ key: k.key, minReq: defaultMinReq(k) })),
      mechs: { ...ALL_MECHANISMS_ENABLED, omens: false, fracture: false },
      orbTier: 'greater',
      magic: null,
    };
    const hash = planToHash(plan, kinds);
    expect(hash).not.toContain('blue=');
    expect(planFromHash(data, hash)).toEqual({ plan, note: null });
  });

  it('round-trips individual disabled currencies and compact inverted essence groups', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 82);
    const singleOff: Plan = {
      ...DEFAULT_PLAN,
      base,
      disabled: ['chaos', 'omen_greater_exalt', 'essence_perfect'],
    };
    const singleHash = planToHash(singleOff, kinds);
    expect(singleHash).toContain('off=essence_perfect,omen_greater_exalt,chaos');
    expect(planFromHash(data, singleHash)).toEqual({ plan: singleOff, note: null });

    const allEssButOne = planFromHash(data, `#base=Items/${BOW}&ilvl=82&off=essences,+essence_perfect`);
    expect(allEssButOne.plan.mechs.essences).toBe(true);
    expect(allEssButOne.plan.disabled).toEqual(['essence_lesser', 'essence_normal', 'essence_greater']);
    const reEncoded = planToHash(allEssButOne.plan, kinds);
    expect(reEncoded).toContain('off=essences,+essence_perfect');
    expect(planFromHash(data, reEncoded)).toEqual({ plan: allEssButOne.plan, note: null });

    const allOrbsOff: Plan = {
      ...DEFAULT_PLAN,
      base,
      mechs: { ...ALL_MECHANISMS_ENABLED, fracture: false },
      disabled: ['transmute', 'augment', 'regal', 'exalt', 'chaos', 'annul'],
    };
    const allOrbsHash = planToHash(allOrbsOff, kinds);
    expect(allOrbsHash).toContain('off=orbs');
    expect(planFromHash(data, allOrbsHash)).toEqual({ plan: allOrbsOff, note: null });

    // Links made before single currencies could be turned off name whole groups.
    const marksOff = planFromHash(data, `#base=Items/${BOW}&ilvl=82&off=forgemark,bloodmark`);
    expect(marksOff.plan.mechs).toEqual({ ...ALL_MECHANISMS_ENABLED, forgemark: false, bloodmark: false });
    expect(marksOff.plan.disabled).toBeUndefined();
    expect(planToHash(marksOff.plan, kinds)).toContain('off=forgemark,bloodmark');
    const oneVialOff: Plan = { ...DEFAULT_PLAN, base, disabled: ['crimson_iron', 'bloodvial_of_eldra'] };
    expect(planFromHash(data, planToHash(oneVialOff, kinds))).toEqual({ plan: oneVialOff, note: null });
  });

  it('ignores retired coronation omens in legacy shared links, including inverted groups', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 82);

    const onlyRetired = planFromHash(data, `#base=Items/${BOW}&ilvl=82&off=omen_sinistral_coronation,omen_dextral_coronation`);
    expect(onlyRetired.note).toBeNull();
    expect(onlyRetired.plan.mechs.omens).toBe(true);
    expect(onlyRetired.plan.disabled).toBeUndefined();
    expect(planToHash(onlyRetired.plan, kinds)).not.toContain('off=');

    const mixedWithActive = planFromHash(data, `#base=Items/${BOW}&ilvl=82&off=omen_sinistral_coronation,chaos`);
    expect(mixedWithActive.note).toBeNull();
    expect(mixedWithActive.plan.mechs.omens).toBe(true);
    expect(mixedWithActive.plan.disabled).toEqual(['chaos']);
    const mixedHash = planToHash(mixedWithActive.plan, kinds);
    expect(mixedHash).toContain('off=chaos');
    expect(mixedHash).not.toContain('coronation');

    const invertedRetiredOnly = planFromHash(
      data,
      `#base=Items/${BOW}&ilvl=82&off=omens,+omen_sinistral_coronation,+omen_dextral_coronation`
    );
    expect(invertedRetiredOnly.note).toBeNull();
    expect(invertedRetiredOnly.plan.mechs.omens).toBe(false);
    expect(invertedRetiredOnly.plan.disabled).toBeUndefined();
    const invertedRetiredHash = planToHash(invertedRetiredOnly.plan, kinds);
    expect(invertedRetiredHash).toContain('off=omens');
    expect(invertedRetiredHash).not.toContain('coronation');

    const invertedMixed = planFromHash(
      data,
      `#base=Items/${BOW}&ilvl=82&off=omens,+omen_sinistral_coronation,+omen_whittling`
    );
    expect(invertedMixed.note).toBeNull();
    expect(invertedMixed.plan.mechs.omens).toBe(true);
    expect(invertedMixed.plan.disabled).toHaveLength(16);
    expect(invertedMixed.plan.disabled).not.toContain('omen_whittling');
    expect(planToHash(invertedMixed.plan, kinds)).toContain('off=omens,+omen_whittling');
  });

  it('decodes legacy hashes without blue to magic: null and re-encodes identically', () => {
    const legacy = `#base=Items/${BOW}&ilvl=82&mods=LocalIncreasedPhysicalDamagePercent7`;
    const { plan, note } = planFromHash(data, legacy);
    expect(note).toBeNull();
    expect(plan.magic).toBeNull();
    expect(planToHash(plan, kindsOf(plan.base!.id, plan.ilvl))).toBe(legacy);
  });

  it('round-trips full and partial magic-start plans', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 82);
    const pMod = kinds.find((k) => k.source === 'roll' && k.side === 'P')!.tiers[0];
    const sMod = kinds.find((k) => k.source === 'roll' && k.side === 'S')!.tiers[0];

    const cases: readonly MagicPlan[] = [
      { prefixId: pMod.id, suffixId: sMod.id },
      { prefixId: pMod.id, suffixId: null },
      { prefixId: null, suffixId: null },
    ];
    for (const magic of cases) {
      const plan: Plan = { ...DEFAULT_PLAN, base, ilvl: 82, magic };
      const hash = planToHash(plan, kinds);
      expect(hash).toContain(`blue=${magic.prefixId ?? ''},${magic.suffixId ?? ''}`);
      expect(planFromHash(data, hash)).toEqual({ plan, note: null });
    }
  });

  it('drops invalid, non-rollable, above-ilvl, and clashing magic mods with affixesLost', () => {
    const bow = data.bases.find((b) => b.id.endsWith(BOW))!;
    const bowPool82 = resolveWeaponPool(data, bow.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    const bowPool30 = resolveWeaponPool(data, bow.id, 30, DEFAULT_COMMUNITY_OVERLAY);
    const essenceMod = bowPool82.essenceMods[0];
    const abyssMod = bowPool82.desecratedSuffixes[0];
    const highLevelP = bowPool82.prefixes.find((m) => !bowPool30.prefixes.some((x) => x.id === m.id))!;
    const validS30 = bowPool30.suffixes[0];

    const nonRoll = planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=${essenceMod.id},${abyssMod.id}`);
    expect(nonRoll.plan.magic).toEqual({ prefixId: null, suffixId: null });
    expect(nonRoll.note).toEqual({ code: 'affixesLost', count: 2 });

    const aboveIlvl = planFromHash(data, `#base=Items/${BOW}&ilvl=30&blue=${highLevelP.id},${validS30.id}`);
    expect(aboveIlvl.plan.magic).toEqual({ prefixId: null, suffixId: validS30.id });
    expect(aboveIlvl.note).toEqual({ code: 'affixesLost', count: 1 });

    const missingBoth = planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=NoSuchP,NoSuchS&salvage=1&keep=P`);
    expect(missingBoth.plan.magic).toEqual({ prefixId: null, suffixId: null });
    expect(missingBoth.note).toEqual({ code: 'affixesLost', count: 2 });

    const jewel = data.bases.find((b) => b.id === `Metadata/${JEWEL_DEX}`)!;
    const jewelPool = resolveWeaponPool(data, jewel.id, 82, DEFAULT_COMMUNITY_OVERLAY);
    let clashP = jewelPool.prefixes[0];
    let clashS = jewelPool.suffixes[0];
    let foundClash = false;
    for (const p of jewelPool.prefixes) {
      const s = jewelPool.suffixes.find((x) => p.groups.some((g) => x.groups.includes(g)));
      if (s) {
        clashP = p;
        clashS = s;
        foundClash = true;
        break;
      }
    }
    expect(foundClash).toBe(true);
    const clashed = planFromHash(data, `#base=${JEWEL_DEX}&ilvl=82&blue=${clashP.id},${clashS.id}`);
    expect(clashed.plan.magic).toEqual({ prefixId: clashP.id, suffixId: null });
    expect(clashed.note).toEqual({ code: 'affixesLost', count: 1 });
  });

  it('carryMagic keeps valid mods and drops out-of-ilvl or incompatible mods', () => {
    const bow = data.bases.find((b) => b.id.endsWith(BOW))!;
    const wand = data.bases.find((b) => b.itemClass === 'Wand')!;
    expect(carryMagic(null, [], [], profileOfBase(bow))).toEqual({ magic: null, dropped: [] });

    const bow82 = kindsOf(bow.id, 82);
    const bow30 = kindsOf(bow.id, 30);
    const wand82 = kindsOf(wand.id, 82);

    const highPKind = bow82.find(
      (k) => k.source === 'roll' && k.side === 'P' && !bow30.some((x) => x.source === 'roll' && x.tiers.some((t) => t.id === k.tiers[0].id))
    )!;
    const lowSKind = bow30.find((k) => k.source === 'roll' && k.side === 'S')!;
    const initial: MagicPlan = { prefixId: highPKind.tiers[0].id, suffixId: lowSKind.tiers[0].id };

    expect(carryMagic(initial, bow82, bow82, profileOfBase(bow))).toEqual({ magic: initial, dropped: [] });

    const lowered = carryMagic(initial, bow82, bow30, profileOfBase(bow));
    expect(lowered.magic).toEqual({ prefixId: null, suffixId: lowSKind.tiers[0].id });
    expect(lowered.dropped).toEqual([highPKind]);

    const bowOnlyP = bow82.find(
      (k) => k.source === 'roll' && k.side === 'P' && !wand82.some((x) => x.source === 'roll' && x.tiers.some((t) => t.id === k.tiers[0].id))
    )!;
    const movedClass = carryMagic({ prefixId: bowOnlyP.tiers[0].id, suffixId: null }, bow82, wand82, profileOfBase(wand));
    expect(movedClass.magic).toEqual({ prefixId: null, suffixId: null });
    expect(movedClass.dropped).toEqual([bowOnlyP]);
  });

  it('drops what no longer fits and says so', () => {
    const phys = 'LocalIncreasedPhysicalDamagePercent7';
    const { plan, note } = planFromHash(data, `#base=Items/${BOW}&ilvl=999&mods=${phys},${phys},Gone&orb=x`);
    expect(plan.picks).toHaveLength(1);
    expect(plan.ilvl).toBe(82);
    expect(plan.orbTier).toBe('perfect');
    expect(note).toEqual({ code: 'affixesLost', count: 2 });
  });

  it('starts empty without a usable base', () => {
    expect(planToHash(DEFAULT_PLAN, [])).toBe('');
    expect(planFromHash(data, '')).toEqual({ plan: DEFAULT_PLAN, note: null });
    expect(planFromHash(data, '#base=Nope').plan).toEqual(DEFAULT_PLAN);
    expect(planFromHash(data, '#base=Nope').note).toBeTruthy();
  });
});
