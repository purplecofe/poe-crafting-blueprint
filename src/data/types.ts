import { maxRuneSocketsOfClass, minRarityOfClass } from './baseRules';
import syncConstants from './syncConstants.json';

export type AffixSide = 'P' | 'S';
export type ModDomain = 'item' | 'desecrated' | 'bloodmarked';
export type BloodvialId = 'komaki' | 'eldra' | 'rithva' | 'sevira';
export type CraftingRuneId = keyof typeof syncConstants.warpingRuneIds;
export type CatalystTag = keyof typeof syncConstants.catalystTags;
export type WeightProvenance = 'repoe_exact' | 'community_estimated' | 'manual_override';
export type CurrencyTier = 'normal' | 'greater' | 'perfect';

export type OrbFamily = 'transmute' | 'augment' | 'regal' | 'exalt' | 'chaos' | 'forgemark';

/**
 * Official PoE2 minimum modifier level per tiered currency orb (verified from poe2db.tw/tw).
 * Modifiers with requiredLevel < minModLevel are excluded from that single roll.
 */
export const ORB_MIN_MOD_LEVEL: Readonly<Record<OrbFamily, Readonly<Record<CurrencyTier, number>>>> = {
  transmute: { normal: 1, greater: 44, perfect: 70 },
  augment: { normal: 1, greater: 44, perfect: 70 },
  regal: { normal: 1, greater: 35, perfect: 50 },
  exalt: { normal: 1, greater: 35, perfect: 50 },
  chaos: { normal: 1, greater: 35, perfect: 50 },
  forgemark: { normal: 1, greater: 35, perfect: 50 },
};

export const ALL_MIN_MOD_LEVELS: readonly number[] = [
  ...new Set(Object.values(ORB_MIN_MOD_LEVEL).flatMap((levels) => Object.values(levels))),
].sort((a, b) => a - b);

export const CURRENCY_TIER_ORDER: readonly CurrencyTier[] = ['normal', 'greater', 'perfect'];

export function enabledOrbTiers(maxTier: CurrencyTier = 'perfect'): readonly CurrencyTier[] {
  return CURRENCY_TIER_ORDER.slice(0, CURRENCY_TIER_ORDER.indexOf(maxTier) + 1);
}

/** Methods the player can switch off; basic orbs are always allowed. */
export const OPTIONAL_MECHANISMS = ['essences', 'omens', 'fracture', 'desecration', 'forgemark', 'bloodmark'] as const;
export type MechanismId = (typeof OPTIONAL_MECHANISMS)[number];

export const MAX_ITEM_LEVEL = 86;

export type MacroCategory = 'weapon' | 'armour' | 'offhand' | 'accessory' | 'jewel';
export type DefenceArchetype = 'str' | 'dex' | 'int' | 'str_dex' | 'str_int' | 'dex_int' | 'str_dex_int';
export type AbyssBoneId = 'jawbone' | 'rib' | 'collarbone' | 'cranium';

export interface AbyssBoneSpec {
  readonly id: AbyssBoneId;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  readonly minModLevel: number;
}

/** Share of each Desecration unveil choice drawn from the desecrated-domain pool vs normal explicits. */
export const DESECRATED_SLOT_SHARE = 0.45;

/** How many prefixes and suffixes an item can hold. */
export type AffixLimits = Readonly<Record<AffixSide, number>>;

export interface ForgemarkSpec {
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  /** Normal Forgemarks (except Raw Bloodstone) only work up to this item level. */
  readonly maxIlvl?: number;
  /** Raw Bloodstone can only be applied to a Rare jewel. */
  readonly rareOnly?: boolean;
}

export type ForgemarkFamilySpec = Readonly<Partial<Record<CurrencyTier, ForgemarkSpec>>>;

export const FORGEMARK_FAMILIES: Readonly<Record<'iron' | 'hide' | 'gold' | 'bloodstone', ForgemarkFamilySpec>> = {
  iron: {
    normal: {
      name: 'Crimson Iron',
      nameZh: '腥紅鐵錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/CrimsonIron.webp',
      maxIlvl: 64,
    },
    greater: {
      name: 'Sanguine Iron',
      nameZh: '緋紅鐵錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/RefinedCrimsonIron.webp',
    },
    perfect: {
      name: 'Sovereign Iron',
      nameZh: '君王鐵錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/PerfectCrimsonIron.webp',
    },
  },
  hide: {
    normal: {
      name: 'Scarlet Hide',
      nameZh: '鮮紅皮革',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/ScarletHide.webp',
      maxIlvl: 64,
    },
    greater: {
      name: 'Incurable Hide',
      nameZh: '無救皮革',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/RefinedScarletHide.webp',
    },
    perfect: {
      name: 'Undying Hide',
      nameZh: '不死皮革',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/PerfectScarletHide.webp',
    },
  },
  gold: {
    normal: {
      name: 'Vermilion Gold',
      nameZh: '朱紅金錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/VermilionGold.webp',
      maxIlvl: 64,
    },
    greater: {
      name: 'Auric Gold',
      nameZh: '燦燿金錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/RefinedVermilionGold.webp',
    },
    perfect: {
      name: 'Eternal Gold',
      nameZh: '永恆金錠',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/PerfectVermilionGold.webp',
    },
  },
  bloodstone: {
    normal: {
      name: 'Raw Bloodstone',
      nameZh: '粗劣血石',
      iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/RawBloodstone.webp',
      rareOnly: true,
    },
  },
};

export const BLOODVIALS: Readonly<Record<BloodvialId, CurrencyMeta>> = {
  komaki: {
    id: 'Metadata/Items/Currency/ConquerorsReforgeKarui',
    name: 'Bloodvial of Komaki',
    nameZh: '科馬凱的血瓶',
    iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/KaruiBossBloodVial.webp',
  },
  eldra: {
    id: 'Metadata/Items/Currency/ConquerorsReforgeEzomyte',
    name: 'Bloodvial of Eldra',
    nameZh: '艾爾德拉的血瓶',
    iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/EzomyteBossBloodVial.webp',
  },
  rithva: {
    id: 'Metadata/Items/Currency/ConquerorsReforgeMaraketh',
    name: 'Bloodvial of Rithva',
    nameZh: '瑞瑟瓦的血瓶',
    iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/MarakethBossBloodVial.webp',
  },
  sevira: {
    id: 'Metadata/Items/Currency/ConquerorsReforgeVampireJewellery',
    name: 'Bloodvial of Sevira',
    nameZh: '瑟薇拉的血瓶',
    iconPath: 'Art/2DItems/Currency/ConquerorsofWraeclast/VampireBossBloodVial1.webp',
  },
};

/** Every bloodmarked modifier has this level. */
export const BLOODMARK_MIN_ILVL = 65;

export interface ItemCategoryProfile {
  readonly macro: MacroCategory;
  /** Minimum non-unique rarity this class can drop or start at (0 = Normal white base, 1 = Magic blue base). */
  readonly minRarity: 0 | 1;
  readonly magicLimits: AffixLimits;
  readonly rareLimits: AffixLimits;
  readonly allowEssences: boolean;
  readonly abyssBone: AbyssBoneSpec;
  readonly forgemark: ForgemarkFamilySpec;
  readonly allowBloodmark: boolean;
  /** Whether an omen can guarantee a modifier of one Lich when desecrating. */
  readonly allowLichOmens: boolean;
  readonly defaultBloodvial: BloodvialId | null;
  readonly hasDefenceFilter: boolean;
  /** Chinese measure word; English does not use one. */
  readonly unitZh: string;
}

export const ABYSS_BONES: Readonly<Record<AbyssBoneId, AbyssBoneSpec>> = {
  jawbone: {
    id: 'jawbone',
    name: 'Ancient Jawbone',
    nameZh: '古老的顎骨',
    iconPath: 'Art/2DItems/Currency/Abyss/AncientJawbone.webp',
    minModLevel: 40,
  },
  rib: {
    id: 'rib',
    name: 'Ancient Rib',
    nameZh: '古老的肋骨',
    iconPath: 'Art/2DItems/Currency/Abyss/AncientRibs.webp',
    minModLevel: 40,
  },
  collarbone: {
    id: 'collarbone',
    name: 'Ancient Collarbone',
    nameZh: '古老的鎖骨',
    iconPath: 'Art/2DItems/Currency/Abyss/AncientClavicle.webp',
    minModLevel: 40,
  },
  cranium: {
    id: 'cranium',
    name: 'Preserved Cranium',
    nameZh: '保存良好的顱骨',
    iconPath: 'Art/2DItems/Currency/Abyss/PreservedCranium.webp',
    minModLevel: 1,
  },
};

/** What every class but jewels has in common. */
const GEAR = {
  minRarity: 0,
  magicLimits: { P: 1, S: 1 },
  rareLimits: { P: 3, S: 3 },
  allowEssences: true,
  allowBloodmark: true,
  allowLichOmens: false,
  hasDefenceFilter: false,
} as const;

const WEAPON_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'weapon',
  allowLichOmens: true,
  abyssBone: ABYSS_BONES.jawbone,
  forgemark: FORGEMARK_FAMILIES.iron,
  defaultBloodvial: 'komaki',
  unitZh: '把',
};

const ARMOUR_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'armour',
  abyssBone: ABYSS_BONES.rib,
  forgemark: FORGEMARK_FAMILIES.hide,
  defaultBloodvial: 'eldra',
  hasDefenceFilter: true,
  unitZh: '件',
};

const QUIVER_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'offhand',
  abyssBone: ABYSS_BONES.jawbone,
  forgemark: FORGEMARK_FAMILIES.iron,
  allowBloodmark: false,
  defaultBloodvial: null,
  unitZh: '個',
};

const SHIELD_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'offhand',
  abyssBone: ABYSS_BONES.rib,
  forgemark: FORGEMARK_FAMILIES.hide,
  defaultBloodvial: 'eldra',
  unitZh: '面',
};

const FOCUS_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'offhand',
  abyssBone: ABYSS_BONES.rib,
  forgemark: FORGEMARK_FAMILIES.hide,
  defaultBloodvial: 'eldra',
  unitZh: '個',
};

const AMULET_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'accessory',
  allowLichOmens: true,
  abyssBone: ABYSS_BONES.collarbone,
  forgemark: FORGEMARK_FAMILIES.gold,
  defaultBloodvial: 'rithva',
  unitZh: '條',
};

const BELT_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'accessory',
  allowLichOmens: true,
  abyssBone: ABYSS_BONES.collarbone,
  forgemark: FORGEMARK_FAMILIES.hide,
  defaultBloodvial: 'sevira',
  unitZh: '條',
};

const RING_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'accessory',
  allowLichOmens: true,
  abyssBone: ABYSS_BONES.collarbone,
  forgemark: FORGEMARK_FAMILIES.gold,
  defaultBloodvial: 'rithva',
  unitZh: '枚',
};

const JEWEL_PROFILE: ItemCategoryProfile = {
  ...GEAR,
  macro: 'jewel',
  minRarity: minRarityOfClass('Jewel'),
  abyssBone: ABYSS_BONES.cranium,
  forgemark: FORGEMARK_FAMILIES.bloodstone,
  allowBloodmark: false,
  defaultBloodvial: null,
  rareLimits: { P: 2, S: 2 },
  allowEssences: false,
  unitZh: '顆',
};

export const ITEM_CLASS_PROFILE: Readonly<Record<string, ItemCategoryProfile>> = {
  Bow: WEAPON_PROFILE,
  Crossbow: WEAPON_PROFILE,
  Wand: WEAPON_PROFILE,
  Staff: WEAPON_PROFILE,
  Warstaff: WEAPON_PROFILE,
  'One Hand Mace': WEAPON_PROFILE,
  'Two Hand Mace': WEAPON_PROFILE,
  'One Hand Sword': WEAPON_PROFILE,
  'Two Hand Sword': WEAPON_PROFILE,
  Spear: WEAPON_PROFILE,
  Dagger: WEAPON_PROFILE,
  Sceptre: WEAPON_PROFILE,
  Talisman: WEAPON_PROFILE,
  TrapTool: WEAPON_PROFILE,
  'Body Armour': ARMOUR_PROFILE,
  Helmet: ARMOUR_PROFILE,
  Gloves: ARMOUR_PROFILE,
  Boots: ARMOUR_PROFILE,
  Quiver: QUIVER_PROFILE,
  TowerShield: SHIELD_PROFILE,
  Targe: SHIELD_PROFILE,
  Buckler: SHIELD_PROFILE,
  CrestShield: SHIELD_PROFILE,
  Focus: FOCUS_PROFILE,
  Amulet: AMULET_PROFILE,
  Belt: BELT_PROFILE,
  Ring: RING_PROFILE,
  Jewel: JEWEL_PROFILE,
};

export function getItemProfile(itemClass: string): ItemCategoryProfile {
  return ITEM_CLASS_PROFILE[itemClass] ?? WEAPON_PROFILE;
}

/** What a base's implicit adds to its limits, such as "+1 Prefix Modifier allowed / -1 Suffix Modifier allowed". */
export function affixLimitShift(implicitEn: string | undefined): AffixLimits {
  const shift = { P: 0, S: 0 };
  for (const [, amount, side] of implicitEn?.matchAll(/([+-]\d+) (Prefix|Suffix) Modifiers? allowed/g) ?? []) {
    shift[side === 'Prefix' ? 'P' : 'S'] += Number(amount);
  }
  return shift;
}

const shiftLimits = (limits: AffixLimits, shift: AffixLimits): AffixLimits => ({
  P: Math.max(0, limits.P + shift.P),
  S: Math.max(0, limits.S + shift.S),
});

/**
 * The class profile with the base's and socketed runes' affix limits. The game shifts the limit of the
 * item's rarity, so a Magic Dusk Ring holds two prefixes and no suffix, and Serle's Triumph gives +1 suffix
 * to both Magic (1P+2S) and Rare (3P+4S) items.
 */
export function profileOfBase(base: WeaponBase, runes?: readonly CraftingRuneMeta[]): ItemCategoryProfile {
  const profile = getItemProfile(base.itemClass);
  const baseShift = base.affixLimitShift ?? affixLimitShift(base.implicitEn);
  let P = baseShift.P;
  let S = baseShift.S;
  if (runes) {
    for (const r of runes) {
      if (r.affixLimitShift) {
        P += r.affixLimitShift.P;
        S += r.affixLimitShift.S;
      }
    }
  }
  if (P === 0 && S === 0) return profile;
  const shift: AffixLimits = { P, S };
  return {
    ...profile,
    magicLimits: shiftLimits(profile.magicLimits, shift),
    rareLimits: shiftLimits(profile.rareLimits, shift),
  };
}

/**
 * Valid, deduplicated Warping Runes compatible with `base`, capped by `maxRuneSocketsOfClass`.
 * All Phase-1 Warping Runes have `limit: 1`.
 */
export function resolveRunes(
  dataset: Pick<WeaponDataset, 'runes'>,
  base: WeaponBase,
  runeIds?: readonly string[]
): readonly CraftingRuneMeta[] {
  if (!runeIds || runeIds.length === 0) return [];
  const cap = maxRuneSocketsOfClass(base.itemClass);
  if (cap <= 0) return [];
  const out: CraftingRuneMeta[] = [];
  const seen = new Set<string>();
  for (const id of runeIds) {
    if (seen.has(id)) continue;
    const rune = dataset.runes.find((r) => r.id === id);
    if (!rune || !rune.itemClasses.includes(base.itemClass)) continue;
    seen.add(id);
    out.push(rune);
    if (out.length >= cap) break;
  }
  return out;
}

/** A starting Magic item requires at least one available Magic modifier slot on the base. */
export const canStartFromMagic = (profile: ItemCategoryProfile) =>
  profile.magicLimits.P + profile.magicLimits.S > 0;

export interface WeaponProperties {
  readonly physMin?: number;
  readonly physMax?: number;
  readonly critChance?: number;
  readonly attackTimeMs?: number;
  readonly aps?: number;
  readonly range?: number;
  readonly armour?: number;
  readonly evasion?: number;
  readonly energyShield?: number;
  readonly block?: number;
}

export interface WeaponRequirements {
  readonly level?: number;
  readonly str?: number;
  readonly dex?: number;
  readonly int?: number;
}

export interface WeaponClassMeta {
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  readonly slug: string;
  readonly macro?: MacroCategory;
}

export interface WeaponBase {
  readonly id: string;
  readonly name: string;
  readonly nameZh: string;
  readonly itemClass: string;
  readonly dropLevel: number;
  readonly tags: readonly string[];
  readonly iconPath: string;
  readonly inventoryWidth: number;
  readonly inventoryHeight: number;
  readonly properties?: WeaponProperties;
  readonly requirements?: WeaponRequirements;
  readonly implicitZh?: string;
  readonly implicitEn?: string;
  readonly domain?: 'item' | 'misc';
  readonly affixLimitShift?: AffixLimits;
  readonly defenceArchetype?: DefenceArchetype;
}

export const requiredLevelOf = (base: WeaponBase) => base.requirements?.level ?? base.dropLevel;

export interface RawWeaponMod {
  readonly id: string;
  readonly name: string;
  readonly nameZh?: string;
  readonly side: AffixSide;
  readonly domain: ModDomain;
  readonly groups: readonly string[];
  readonly primaryGroup: string;
  readonly requiredLevel: number;
  /** Sorted game stat ids: what the modifier does, whatever the language or tier. */
  readonly stats: readonly string[];
  readonly text: string;
  readonly textZh?: string;
  /** Ordered [tag, binaryWeight] pairs preserved from RePoE spawn_weights. */
  readonly spawnWeights: readonly (readonly [string, number])[];
  /** What catalyst quality can enhance this modifier, e.g. `mana`. */
  readonly tags?: readonly string[];
  /** Bloodvials that can grant this modifier when domain === 'bloodmarked'. */
  readonly bloodvials?: readonly BloodvialId[];
  /** Warping Rune whose item tag unlocks this modifier. */
  readonly runeId?: CraftingRuneId;
}

export interface CraftingRuneMeta {
  readonly id: CraftingRuneId;
  readonly rawId: string;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  readonly itemClasses: readonly string[];
  readonly addsTags?: readonly string[];
  readonly affixLimitShift?: AffixLimits;
  readonly effectEn: string;
  readonly effectZh: string;
  readonly bondedEn?: string;
  readonly bondedZh?: string;
}

export interface CurrencyMeta {
  readonly id: string;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
}

export interface DatasetVersionMeta {
  readonly gameVersion?: string;
  readonly upstreamUpdatedAt?: string;
  readonly generatedAt: string;
  readonly source: string;
  readonly fromCache?: boolean;
}

export interface WeaponDataset extends DatasetVersionMeta {
  readonly schemaVersion: string;
  readonly weightNote: string;
  readonly weaponClasses: readonly string[];
  readonly weaponClassMeta: Readonly<Record<string, WeaponClassMeta>>;
  readonly groupLabelsZh: Readonly<Record<string, string>>;
  readonly bases: readonly WeaponBase[];
  readonly mods: readonly RawWeaponMod[];
  readonly runes: readonly CraftingRuneMeta[];
  readonly currencies: {
    readonly orbs: readonly CurrencyMeta[];
    readonly essences: readonly CurrencyMeta[];
    readonly omens: readonly CurrencyMeta[];
    readonly fracture: readonly CurrencyMeta[];
    readonly desecrate: readonly CurrencyMeta[];
    readonly forgemark: readonly CurrencyMeta[];
    readonly bloodmark: readonly CurrencyMeta[];
  };
}

export interface WeightOverrideEntry {
  readonly weight: number;
  readonly provenance: WeightProvenance;
  readonly note?: string;
}

export interface SpawnWeightOverlay {
  readonly id: string;
  readonly label: string;
  readonly mode: 'community_estimated' | 'repoe_uniform';
  readonly defaultProvenance: WeightProvenance;
  readonly groupWeights: Record<string, number>;
  readonly tierDecay: {
    readonly topMultiplier: number;
    readonly minMultiplier: number;
    readonly curveBase: number;
  };
  readonly chaseMultipliers: readonly {
    readonly group: string;
    readonly minReq: number;
    readonly multiplier: number;
  }[];
  readonly classGroupMultipliers?: readonly {
    readonly classes: readonly string[];
    readonly group: string;
    readonly multiplier: number;
  }[];
  readonly overrides: Record<string, WeightOverrideEntry>;
}

export interface ResolvedMod extends Omit<RawWeaponMod, 'spawnWeights'> {
  readonly weight: number;
  readonly provenance: WeightProvenance;
}

/** An item never holds two modifiers of one group. */
export const modsShareGroup = (a: ResolvedMod, b: ResolvedMod) => a.groups.some((g) => b.groups.includes(g));

export interface ResolvedWeaponPool {
  readonly base: WeaponBase;
  readonly ilvl: number;
  readonly overlayLabel: string;
  readonly prefixes: readonly ResolvedMod[];
  readonly suffixes: readonly ResolvedMod[];
  readonly desecratedPrefixes: readonly ResolvedMod[];
  readonly desecratedSuffixes: readonly ResolvedMod[];
  /** Granted exclusively by Bloodvials (domain === 'bloodmarked', suffix only). */
  readonly bloodmarkedSuffixes: readonly ResolvedMod[];
  /** Added by Perfect essences only; weight 0 because they never roll. */
  readonly essenceMods: readonly ResolvedMod[];
  /**
   * What an accessory can hold though no currency modelled here adds it, hence weight 0: Genesis Tree modifiers
   * (domain 'item') and the Otherworldly ones an Altered Collarbone reveals (domain 'desecrated').
   */
  readonly heldOnlyMods: readonly ResolvedMod[];
  /** Active Warping Runes socketed in this base. */
  readonly runes: readonly CraftingRuneMeta[];
}

export interface EssenceOption {
  readonly name: string;
  readonly tier: 'lesser' | 'normal' | 'greater' | 'perfect';
  /** The exact modifier this essence always adds to the item. */
  readonly modId: string;
}

export type FlexPoolId = 'any_res' | 'any_attr';

export interface CraftingTargetPool {
  readonly id: FlexPoolId;
  /** Number of distinct pool members required (1..4). */
  readonly count: number;
  /** Only for `any_res`: also accept ChaosResistance as an asymmetric member. */
  readonly includeChaos?: boolean;
}

export interface CraftingTargetSpec {
  readonly id: string;
  /** For logs and tests; the UI words targets itself. */
  readonly label: string;
  readonly side: AffixSide;
  readonly isDesecrated: boolean;
  /** Primary group or exact mod ID filter. */
  readonly group: string;
  readonly modId?: string;
  /** Accept any of these exact modifiers; takes precedence over group + minReq. */
  readonly modIds?: readonly string[];
  readonly minReq: number;
  /** Modifier that only a Perfect essence can add. */
  readonly isEssenceOnly?: boolean;
  /** Modifier that only a Bloodvial can add (domain === 'bloodmarked'). */
  readonly isBloodmarked?: boolean;
  /** One of the pool's `heldOnlyMods`: the starting item must already have it. */
  readonly isHeldOnly?: boolean;
  /** null disables essences for this target; otherwise the best one is derived. */
  readonly essenceName?: string | null;
  /** When set, this target requires `pool.count` distinct modifiers from a flexible suffix pool. */
  readonly pool?: CraftingTargetPool;
}

/** A Magic item to start from. When it cannot be saved, crafting restarts from another one like it. */
export interface MagicStartSpec {
  readonly modIds: readonly string[];
}

/** A Rare item to start from, with every modifier it has. */
export interface RareStartSpec {
  readonly modIds: readonly string[];
  /** Which of `modIds` is fractured, desecrated or crafted. */
  readonly fractured?: string;
  readonly desecrated?: string;
  readonly crafted?: string;
}

export type OptimizeMode = 'steps' | 'cost';
export type PriceUnit = 'exalted' | 'divine' | 'chaos';
/** Keyed by canonical English material name (`RouteMaterial.name` / `CraftingRuneMeta.name`), denominated in Exalted Orbs. */
export type PriceBook = Readonly<Record<string, number>>;

export interface PriceRates {
  readonly exalted: number;
  readonly chaos: number;
}

export interface PriceSnapshot {
  readonly league: string;
  readonly updatedAt: string;
  readonly rates: PriceRates;
  /** Item price in Divine Orbs, keyed by canonical English name. */
  readonly pricesDiv: PriceBook;
}

export interface CostModel {
  readonly mode: OptimizeMode;
  readonly prices: PriceBook;
  /** What one base to start from costs, in Exalted Orbs: a fresh one, or another item like the player's own. */
  readonly basePrice?: number;
  /** What an hour of the player's time is worth, in Exalted Orbs. Without it, a route may use bases by the ten thousand. */
  readonly timeValue?: number;
}

export interface CraftingGoal {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly baseId: string;
  readonly ilvl: number;
  readonly targets: readonly CraftingTargetSpec[];
  /**
   * How many of the targets on each side the finished item has to have; any of them will do. Absent means all of them.
   * With more targets than that, they are candidates.
   */
  readonly need?: Readonly<Record<AffixSide, number>>;
  readonly enabledMechanisms: Readonly<Record<MechanismId, boolean>>;
  /** Individual currency toggle IDs turned off by the player. */
  readonly disabledCurrencies?: readonly string[];
  readonly restartPenalty: number;
  /** Highest tiered core orb allowed (defaults to 'perfect'). */
  readonly maxOrbTier?: CurrencyTier;
  readonly magicStart?: MagicStartSpec;
  /** At most one of `magicStart` and `rareStart`. */
  readonly rareStart?: RareStartSpec;
  /** Active Warping Runes socketed into the base item (limit 1 each). */
  readonly runes?: readonly CraftingRuneId[];
  /** Optional optimization mode and Exalted-denominated consumable prices (omitted means Steps Mode). */
  readonly costModel?: CostModel;
}

export type LichId = 'ulaman' | 'amanamu' | 'kurgal';

export function lichOfModId(id: string): LichId | null {
  if (id.includes('Ulaman')) return 'ulaman';
  if (id.includes('Amanamu')) return 'amanamu';
  if (id.includes('Kurgal')) return 'kurgal';
  return null;
}

export interface ResolvedPoolMember {
  readonly group: string;
  readonly minReq: number;
  readonly matchingMods: readonly ResolvedMod[];
  readonly matchingIds: ReadonlySet<string>;
  readonly blockerMods: readonly ResolvedMod[];
  readonly blockerIds: ReadonlySet<string>;
  readonly blockerIsLow: boolean;
  readonly essence: EssenceOption | null;
}

export interface ResolvedPoolTarget {
  readonly poolIdx: number;
  readonly targetIdx: number;
  readonly id: FlexPoolId;
  readonly count: number;
  readonly symMembers: readonly ResolvedPoolMember[];
  readonly extraMember: ResolvedPoolMember | null;
  readonly extra2Member: ResolvedPoolMember | null;
  readonly symBlockerIsLow: boolean;
  readonly extraBlockerIsLow: boolean;
  readonly extra2BlockerIsLow: boolean;
  readonly symGroups: ReadonlySet<string>;
  readonly allGroups: ReadonlySet<string>;
  /** Shared Essence tier for symmetric members (e.g. greater for Fire/Cold/Lightning T3+); null if none enabled. */
  readonly symEssenceTier: EssenceOption['tier'] | null;
  readonly symEssences: readonly EssenceOption[];
  readonly extraEssence: EssenceOption | null;
  readonly extra2Essence: EssenceOption | null;
}

export interface ResolvedTarget {
  readonly idx: number;
  readonly label: string;
  readonly side: AffixSide;
  readonly isDesecrated: boolean;
  readonly isBloodmarked: boolean;
  /** The Bloodvial with the best odds; null unless `isBloodmarked`. */
  readonly bloodvialId: BloodvialId | null;
  readonly bloodvial: CurrencyMeta | null;
  readonly lich: LichId | null;
  readonly essence: EssenceOption | null;
  readonly matchingMods: readonly ResolvedMod[];
  readonly matchingIds: ReadonlySet<string>;
  readonly blockedGroups: ReadonlySet<string>;
  readonly minReq: number;
  readonly baseSideRollProb: number;
  readonly pool: ResolvedPoolTarget | null;
}

export interface LevelCState {
  readonly rarity: 0 | 1 | 2;
  readonly mask: number;
  readonly lowP: number;
  readonly highP: number;
  readonly lowS: number;
  readonly highS: number;
  /**
   * Unheld targets whose modifier group is occupied by junk (a lower tier or sibling). They cannot
   * roll until that junk is removed. The junk itself is also counted in lowP..highS.
   */
  readonly blk: number;
  /**
   * Targets currently blocked by a second natural modifier (for multi-group targets such as hybrid
   * attribute abyss suffixes). Always a subset of `blk`.
   */
  readonly blk2?: number;
  /** -1 = none, 0..n-1 = target idx, 10..19 = fractured pool mod (`fracPoolCode`), 100/101 = high junk P/S, 103/104 = low junk P/S, 102 = junk that shuts a needed target out (dead item), 110..119 = junk that shuts out a target the item can do without (`fracBlockCode`) */
  readonly fracId: number;
  /**
   * 0 = none, 1 = targetP, 2 = targetS, 3..34 and 60..71 = abyss junk, see `desJunkOf`, 35 = the starting item's
   * ordinary target that a desecration put there, 36..53 = abyss junk overlapping a pool (`desPoolJunkCode`),
   * 54..58 = the starting item's ordinary pool hit from desecration (`desPoolHitCode`)
   */
  readonly desSlot: number;
  /** -1 = none, 0..n-1 = target idx added via Essence (crafted modifier cap = 1), 10..14 = crafted pool mod (`craftedPoolCode`), 15 = the starting item's crafted modifier, when not a target */
  readonly craftedId: number;
  /** Which of the starting item's own junk is still on it, by index in `ctx.known`. Also counted in lowP..highS. */
  readonly known?: number;
  /** Index + 1 in `ctx.known` of the fractured junk, 0 or unset when that is not known junk. */
  readonly kfrac?: number;
  /** 14-bit packed counts for flexible suffix pools (see `src/data/pools.ts`). Omitted/0 when no pool targets exist. */
  readonly poolBits?: number;
}

/** Compile-time check that every `LevelCState` field is accounted for at each serializer/packer site. */
export const checkLevelCFields = <V extends string>(fields: Readonly<Record<keyof LevelCState, V>>) => fields;

export interface ActionTransitionOutcome {
  readonly state: LevelCState;
  readonly key: string;
  readonly prob: number;
}

export interface ActionTransitionList {
  readonly action: string;
  readonly isRestart: boolean;
  readonly transitions: readonly ActionTransitionOutcome[];
}

export const ALL_MECHANISMS_ENABLED: Readonly<Record<MechanismId, boolean>> = {
  essences: true,
  omens: true,
  fracture: true,
  desecration: true,
  forgemark: true,
  bloodmark: true,
};
