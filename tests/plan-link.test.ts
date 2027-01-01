import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, profileOfBase } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { carryMagic, defaultMinReq, isHeldOnly, kindsFor, type MagicPlan } from '../src/ui/affixes';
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
        // Only a target while the Rare item has it; see the Rare links below.
        if (isHeldOnly(kind)) continue;
        for (const minReq of new Set(kind.tiers.map((m) => m.requiredLevel))) {
          const pick = kind.pool ? { key: kind.key, minReq, count: 1 } : { key: kind.key, minReq };
          const plan: Plan = { ...DEFAULT_PLAN, base, picks: [pick] };
          expect(planFromHash(data, planToHash(plan, kinds)), `${itemClass} ${kind.key}`).toEqual({ plan, note: null });
        }
      }
    }
  });

  it('tells an entered price of 1 Ex from none when the player has an item', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id);
    const mod = kinds.find((k) => k.source === 'roll' && !k.pool)!;
    const owned: Plan[] = [
      { ...DEFAULT_PLAN, base, magic: { modIds: [mod.tiers[0].id] } },
      { ...DEFAULT_PLAN, base, rare: { mods: [{ modId: mod.tiers[0].id, source: 'plain' }], unread: [] } },
    ];
    for (const plan of owned) {
      expect(planToHash(plan, kinds)).not.toContain('baseprice');
      expect(planFromHash(data, planToHash(plan, kinds)).plan.basePrice).toBeUndefined();
      const priced = planToHash({ ...plan, basePrice: 1 }, kinds);
      expect(priced).toContain('baseprice=1');
      expect(planFromHash(data, priced)).toEqual({ plan: { ...plan, basePrice: 1 }, note: null });
    }
  });

  it('keeps candidates and how many of them are needed', () => {
    const base = data.bases.find((b) => b.id === 'Metadata/Items/Rings/FourRing5')!;
    const kinds = kindsOf(base.id);
    const groups = new Set<string>();
    const picks = kinds
      .filter((k) => k.source === 'roll' && !k.pool && k.side === 'P' && ![...k.groups].some((g) => groups.has(g)) && k.groups.forEach((g) => groups.add(g)) === undefined)
      .slice(0, 5)
      .map((k) => ({ key: k.key, minReq: defaultMinReq(k) }));
    for (const plan of [{ ...DEFAULT_PLAN, base, picks }, { ...DEFAULT_PLAN, base, picks, need: { P: 2 } }] satisfies Plan[]) {
      expect(planFromHash(data, planToHash(plan, kinds))).toEqual({ plan, note: null });
    }
    const hash = planToHash({ ...DEFAULT_PLAN, base, picks }, kinds);
    for (const bad of ['p0', 'p4', 'x1', 'p', 'p1.5', '']) expect(planFromHash(data, `${hash}&need=${bad}`).plan.need).toBeUndefined();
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
    expect(hash).not.toContain('mode=');
    expect(planFromHash(data, hash)).toEqual({ plan, note: null });

    // Non-default modes are encoded; balanced (the default) is omitted, and legacy `mode=cost` still decodes as balanced.
    for (const mode of ['thrifty', 'fast'] as const) {
      const costPlan: Plan = { ...plan, mode, basePrice: 2.5 };
      const costHash = planToHash(costPlan, kinds);
      expect(costHash).toContain(`mode=${mode}&baseprice=2.5`);
      expect(planFromHash(data, costHash)).toEqual({ plan: costPlan, note: null });
    }
    const balancedCostHash = planToHash({ ...plan, mode: 'balanced', basePrice: 2.5 }, kinds);
    expect(balancedCostHash).not.toContain('mode=');
    expect(balancedCostHash).toContain('baseprice=2.5');
    expect(planFromHash(data, balancedCostHash)).toEqual({ plan: { ...plan, basePrice: 2.5 }, note: null });
    expect(planToHash({ ...plan, mode: 'balanced', basePrice: 1 }, kinds)).toBe(hash);
    expect(planToHash({ ...plan, mode: 'steps', basePrice: 2.5 }, kinds)).toBe(`${hash}&mode=steps`);
    for (const bad of ['-1', 'x', '', 'Infinity', '5foo', 'div']) {
      expect(planFromHash(data, `${hash}&mode=cost&baseprice=${bad}`).plan).toEqual(plan);
    }
    for (const [basePrice, basePriceUnit, token] of [
      [1, 'divine', '1div'],
      [2.5, 'divine', '2.5div'],
      [15, 'chaos', '15c'],
    ] as const) {
      const unitPlan: Plan = { ...plan, basePrice, basePriceUnit };
      const unitHash = planToHash({ ...unitPlan, mode: 'balanced' }, kinds);
      expect(unitHash).not.toContain('mode=');
      expect(unitHash).toContain(`baseprice=${token}`);
      expect(planFromHash(data, unitHash)).toEqual({ plan: unitPlan, note: null });
    }
    expect(planFromHash(data, `${hash}&mode=cost&baseprice=10ex`).plan).toEqual({ ...plan, basePrice: 10 });
    expect(planFromHash(data, `${hash}&mode=cost&baseprice=1ex`).plan).toEqual(plan);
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

  it('round-trips full, partial, legacy, and shifted magic-start plans', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 82);
    const pMod = kinds.find((k) => k.source === 'roll' && k.side === 'P')!.tiers[0];
    const sMod = kinds.find((k) => k.source === 'roll' && k.side === 'S')!.tiers[0];

    const cases: readonly MagicPlan[] = [
      { modIds: [pMod.id, sMod.id] },
      { modIds: [pMod.id] },
    ];
    for (const magic of cases) {
      const plan: Plan = { ...DEFAULT_PLAN, base, ilvl: 82, magic };
      const hash = planToHash(plan, kinds);
      expect(hash).toContain(`blue=${magic.modIds.join(',')}`);
      expect(planFromHash(data, hash)).toEqual({ plan, note: null });
    }
    expect(planToHash({ ...DEFAULT_PLAN, base, ilvl: 82, magic: { modIds: [] } }, kinds)).not.toContain('blue=');

    // Legacy empty/partial blue= formats remain readable.
    expect(planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=${pMod.id},${sMod.id}`).plan.magic).toEqual({ modIds: [pMod.id, sMod.id] });
    expect(planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=${pMod.id},`).plan.magic).toEqual({ modIds: [pMod.id] });
    expect(planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=,${sMod.id}`).plan.magic).toEqual({ modIds: [sMod.id] });
    expect(planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=,`).plan.magic).toBeNull();

    // Shifted Magic bases: Dusk Ring (2P0S), Penumbra Ring (3P0S), Twisted Amulet (0P1S), Absent Amulet (0P0S).
    const pickDistinct = (itemId: string, side: 'P' | 'S', count: number) => {
      const pool = resolveWeaponPool(data, itemId, 82, DEFAULT_COMMUNITY_OVERLAY);
      const src = side === 'P' ? pool.prefixes : pool.suffixes;
      const picked: (typeof src)[number][] = [];
      for (const m of src) {
        if (picked.every((x) => !x.groups.some((g) => m.groups.includes(g)))) picked.push(m);
        if (picked.length === count) break;
      }
      return picked.map((m) => m.id);
    };
    for (const [suffix, side, count] of [
      ['Items/Rings/FourRingLake1', 'P', 2],
      ['Items/Rings/FourRingLake3', 'P', 3],
      ['Items/Amulets/FourAmuletDelirium1', 'S', 1],
    ] as const) {
      const b = data.bases.find((x) => x.id === `Metadata/${suffix}`)!;
      const ks = kindsOf(b.id, 82);
      const modIds = pickDistinct(b.id, side, count);
      const plan: Plan = { ...DEFAULT_PLAN, base: b, ilvl: 82, magic: { modIds } };
      expect(planFromHash(data, planToHash(plan, ks))).toEqual({ plan, note: null });
    }
    const absent = data.bases.find((x) => x.name === 'Absent Amulet')!;
    const absentRead = planFromHash(data, `#base=${absent.id.replace('Metadata/', '')}&ilvl=82&blue=${pickDistinct(absent.id, 'P', 1)[0]}`);
    expect(absentRead.plan.magic).toBeNull();
    expect(absentRead.note).toEqual({ code: 'affixesLost', count: 1 });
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
    expect(nonRoll.plan.magic).toBeNull();
    expect(nonRoll.note).toEqual({ code: 'affixesLost', count: 2 });

    const aboveIlvl = planFromHash(data, `#base=Items/${BOW}&ilvl=30&blue=${highLevelP.id},${validS30.id}`);
    expect(aboveIlvl.plan.magic).toEqual({ modIds: [validS30.id] });
    expect(aboveIlvl.note).toEqual({ code: 'affixesLost', count: 1 });

    const missingBoth = planFromHash(data, `#base=Items/${BOW}&ilvl=82&blue=NoSuchP,NoSuchS&salvage=1&keep=P`);
    expect(missingBoth.plan.magic).toBeNull();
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
    expect(clashed.plan.magic).toEqual({ modIds: [clashP.id] });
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
    const initial: MagicPlan = { modIds: [highPKind.tiers[0].id, lowSKind.tiers[0].id] };

    expect(carryMagic(initial, bow82, bow82, profileOfBase(bow))).toEqual({ magic: initial, dropped: [] });

    const lowered = carryMagic(initial, bow82, bow30, profileOfBase(bow));
    expect(lowered.magic).toEqual({ modIds: [lowSKind.tiers[0].id] });
    expect(lowered.dropped).toEqual([highPKind]);

    const bowOnlyP = bow82.find(
      (k) => k.source === 'roll' && k.side === 'P' && !wand82.some((x) => x.source === 'roll' && x.tiers.some((t) => t.id === k.tiers[0].id))
    )!;
    const movedClass = carryMagic({ modIds: [bowOnlyP.tiers[0].id] }, bow82, wand82, profileOfBase(wand));
    expect(movedClass.magic).toBeNull();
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

  it('round-trips flexible pool picks and drops clashing member affixes', () => {
    const base = data.bases.find((b) => b.id === 'Metadata/Items/Armours/BodyArmours/FourBodyDex10Endgame')!;
    const kinds = kindsOf(base.id, 82);
    const anyRes = kinds.find((k) => k.pool?.id === 'any_res')!;
    const fire = kinds.find((k) => k.groups.has('FireResistance') && !k.pool)!;
    const chaos = kinds.find((k) => k.groups.has('ChaosResistance') && !k.pool)!;
    const elePlan: Plan = { ...DEFAULT_PLAN, base, picks: [{ key: anyRes.key, minReq: 71, count: 2 }] };
    expect(planToHash(elePlan, kinds)).toContain('mods=pool:res:2:FireResist7');
    expect(planFromHash(data, planToHash(elePlan, kinds))).toEqual({ plan: elePlan, note: null });

    const chaosPlan: Plan = { ...DEFAULT_PLAN, base, picks: [{ key: anyRes.key, minReq: 60, count: 2, includeChaos: true }] };
    expect(planToHash(chaosPlan, kinds)).toContain('mods=pool:resc:2:FireResist6');
    expect(planFromHash(data, planToHash(chaosPlan, kinds))).toEqual({ plan: chaosPlan, note: null });

    // Coexistence with Fire or Chaos (when includeChaos is on) is rejected.
    expect(planFromHash(data, `${planToHash(chaosPlan, kinds)},${fire.tiers[0].id}`).note).toEqual({ code: 'affixesLost', count: 1 });
    expect(planFromHash(data, `${planToHash(chaosPlan, kinds)},${chaos.tiers[0].id}`).note).toEqual({ code: 'affixesLost', count: 1 });
    // Chaos alone IS allowed when includeChaos is off.
    const co = planFromHash(data, `${planToHash(elePlan, kinds)},${chaos.tiers[0].id}`);
    expect(co.note).toBeNull();
    expect(co.plan.picks).toHaveLength(2);
    // Past the three that fit, a target is a candidate; past two of those it is dropped.
    const others = kinds
      .filter((k) => k.source === 'roll' && k.side === 'S' && !k.pool && ![fire, chaos].includes(k) && !/Resistance/.test([...k.groups].join()))
      .reduce<typeof kinds>((list, k) => (list.some((x) => [...x.groups].some((g) => k.groups.has(g))) ? list : [...list, k]), []);
    const three = planToHash({ ...elePlan, picks: [{ key: anyRes.key, minReq: 71, count: 3 }] }, kinds);
    const withOthers = (n: number) => planFromHash(data, [three, ...others.slice(0, n).map((k) => k.tiers[0].id)].join());
    expect(withOthers(2).note).toBeNull();
    expect(withOthers(3).note).toEqual({ code: 'affixesLost', count: 1 });
  });

  it('starts empty without a usable base', () => {
    expect(planToHash(DEFAULT_PLAN, [])).toBe('');
    expect(planFromHash(data, '')).toEqual({ plan: DEFAULT_PLAN, note: null });
    expect(planFromHash(data, '#base=Nope').plan).toEqual(DEFAULT_PLAN);
    expect(planFromHash(data, '#base=Nope').note).toBeTruthy();
  });

  it('round-trips Warping Runes and pool:resc:4 and drops incompatible runes', () => {
    const gloves = data.bases.find((b) => b.id === 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame')!;
    const kinds = kindsFor(data, gloves.id, 82, ['kolr', 'serle']);
    const anyRes = kinds.find((k) => k.pool?.id === 'any_res')!;
    const plan: Plan = {
      ...DEFAULT_PLAN,
      base: gloves,
      runes: ['kolr', 'serle'],
      picks: [{ key: anyRes.key, minReq: 60, count: 4, includeChaos: true }],
    };
    const hash = planToHash(plan, kinds);
    expect(hash).toContain('runes=kolr,serle');
    expect(hash).toContain('mods=pool:resc:4:FireResist6');
    expect(planFromHash(data, hash)).toEqual({ plan, note: null });

    const trimmed = planFromHash(data, '#base=Items/Armours/Gloves/FourGlovesDex6Endgame&ilvl=82&runes=kolr,serle,katla,thrud,bogus');
    expect(trimmed.plan.runes).toEqual(['kolr', 'serle']);
  });

  it('round-trips Katla faster and slower leech as separate mods in plan links', () => {
    const gloves = data.bases.find((b) => b.id === 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame')!;
    const kinds = kindsFor(data, gloves.id, 82, ['katla']);
    const fasterKind = kinds.find((k) => k.tiers.some((t) => t.id === 'DecayInfluenceFasterLeech1'))!;
    const slowerKind = kinds.find((k) => k.tiers.some((t) => t.id === 'DecayInfluenceSlowerLeech1'))!;
    expect(fasterKind.key).not.toBe(slowerKind.key);

    const fasterPlan: Plan = {
      ...DEFAULT_PLAN,
      base: gloves,
      runes: ['katla'],
      picks: [{ key: fasterKind.key, minReq: 45 }],
    };
    const fasterHash = planToHash(fasterPlan, kinds);
    expect(fasterHash).toContain('mods=DecayInfluenceFasterLeech1');
    expect(planFromHash(data, fasterHash)).toEqual({ plan: fasterPlan, note: null });

    const slowerPlan: Plan = {
      ...DEFAULT_PLAN,
      base: gloves,
      runes: ['katla'],
      picks: [{ key: slowerKind.key, minReq: 45 }],
    };
    const slowerHash = planToHash(slowerPlan, kinds);
    expect(slowerHash).toContain('mods=DecayInfluenceSlowerLeech1');
    expect(planFromHash(data, slowerHash)).toEqual({ plan: slowerPlan, note: null });
  });

  it('omits mode for default balanced, encodes steps/thrifty/fast, and accepts legacy mode=cost', () => {
    const bow = data.bases.find((b) => b.id === `Metadata/Items/${BOW}`)!;
    const kinds = kindsFor(data, bow.id, 82);
    const phys = kinds.find((k) => !k.pool && k.groups.has('LocalPhysicalDamagePercent'))!;
    const basePlan: Plan = { ...DEFAULT_PLAN, base: bow, picks: [{ key: phys.key, minReq: phys.tiers[1].requiredLevel }] };

    // Default (balanced): omits mode, preserves custom basePrice.
    const defaultHash = planToHash(basePlan, kinds);
    expect(defaultHash).not.toContain('mode=');
    expect(planFromHash(data, defaultHash)).toEqual({ plan: basePlan, note: null });

    const balancedPriced: Plan = { ...basePlan, basePrice: 2.5, basePriceUnit: 'divine' };
    const balancedPricedHash = planToHash({ ...balancedPriced, mode: 'balanced' }, kinds);
    expect(balancedPricedHash).not.toContain('mode=');
    expect(balancedPricedHash).toContain('baseprice=2.5div');
    expect(planFromHash(data, balancedPricedHash)).toEqual({ plan: balancedPriced, note: null });

    // Explicit steps mode round-trips and drops baseprice.
    const stepsPlan: Plan = { ...basePlan, mode: 'steps' };
    const stepsHash = planToHash({ ...stepsPlan, basePrice: 10 }, kinds);
    expect(stepsHash).toContain('mode=steps');
    expect(stepsHash).not.toContain('baseprice=');
    expect(planFromHash(data, stepsHash)).toEqual({ plan: stepsPlan, note: null });
    expect(planFromHash(data, `${stepsHash}&baseprice=10div`)).toEqual({ plan: stepsPlan, note: null });

    // Thrifty and fast round-trip cleanly with baseprice.
    for (const mode of ['thrifty', 'fast'] as const) {
      const pricedPlan: Plan = { ...basePlan, mode, basePrice: 15, basePriceUnit: 'chaos' };
      const hash = planToHash(pricedPlan, kinds);
      expect(hash).toContain(`mode=${mode}`);
      expect(hash).toContain('baseprice=15c');
      expect(planFromHash(data, hash)).toEqual({ plan: pricedPlan, note: null });
    }

    // Legacy mode=cost still decodes as default balanced with baseprice intact.
    const legacy = planFromHash(data, `${defaultHash}&mode=cost&baseprice=3.5`);
    expect(legacy).toEqual({ plan: { ...basePlan, basePrice: 3.5 }, note: null });
  });
});
