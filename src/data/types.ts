export type AffixSide = 'P' | 'S';
export type ModDomain = 'item' | 'desecrated';
export type WeightProvenance = 'repoe_exact' | 'community_estimated' | 'manual_override';
export type CurrencyTier = 'normal' | 'greater' | 'perfect';

export type OrbFamily = 'transmute' | 'augment' | 'regal' | 'exalt' | 'chaos';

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
};

export const ALL_MIN_MOD_LEVELS: readonly number[] = [
  ...new Set(Object.values(ORB_MIN_MOD_LEVEL).flatMap((levels) => Object.values(levels))),
].sort((a, b) => a - b);

export const CURRENCY_TIER_ORDER: readonly CurrencyTier[] = ['normal', 'greater', 'perfect'];

export function enabledOrbTiers(maxTier: CurrencyTier = 'perfect'): readonly CurrencyTier[] {
  return CURRENCY_TIER_ORDER.slice(0, CURRENCY_TIER_ORDER.indexOf(maxTier) + 1);
}

export type MechanismId =
  | 'core_orbs'
  | 'essences'
  | 'omens'
  | 'fracture'
  | 'desecration';

/** Methods the player can switch off; basic orbs are always allowed. */
export const OPTIONAL_MECHANISMS = ['essences', 'omens', 'fracture', 'desecration'] as const satisfies readonly MechanismId[];

export const MAX_ITEM_LEVEL = 86;

export type MacroCategory = 'weapon' | 'armour' | 'offhand' | 'accessory' | 'jewel';
export type DefenceArchetype = 'str' | 'dex' | 'int' | 'str_dex' | 'str_int' | 'dex_int' | 'str_dex_int';
export type AbyssBoneId = 'jawbone' | 'rib' | 'collarbone' | 'cranium';

export interface AbyssBoneSpec {
  readonly id: AbyssBoneId;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
}

export interface ItemCategoryProfile {
  readonly macro: MacroCategory;
  readonly maxPrefixes: 2 | 3;
  readonly maxSuffixes: 2 | 3;
  readonly allowEssences: boolean;
  readonly abyssBone: AbyssBoneSpec;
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
  },
  rib: {
    id: 'rib',
    name: 'Ancient Rib',
    nameZh: '古老的肋骨',
    iconPath: 'Art/2DItems/Currency/Abyss/AncientRibs.webp',
  },
  collarbone: {
    id: 'collarbone',
    name: 'Ancient Collarbone',
    nameZh: '古老的鎖骨',
    iconPath: 'Art/2DItems/Currency/Abyss/AncientClavicle.webp',
  },
  cranium: {
    id: 'cranium',
    name: 'Preserved Cranium',
    nameZh: '保存良好的顱骨',
    iconPath: 'Art/2DItems/Currency/Abyss/PreservedCranium.webp',
  },
};

const WEAPON_PROFILE: ItemCategoryProfile = {
  macro: 'weapon',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.jawbone,
  hasDefenceFilter: false,
  unitZh: '把',
};

const ARMOUR_PROFILE: ItemCategoryProfile = {
  macro: 'armour',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.rib,
  hasDefenceFilter: true,
  unitZh: '件',
};

const QUIVER_PROFILE: ItemCategoryProfile = {
  macro: 'offhand',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.jawbone,
  hasDefenceFilter: false,
  unitZh: '個',
};

const SHIELD_PROFILE: ItemCategoryProfile = {
  macro: 'offhand',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.rib,
  hasDefenceFilter: false,
  unitZh: '面',
};

const FOCUS_PROFILE: ItemCategoryProfile = {
  macro: 'offhand',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.rib,
  hasDefenceFilter: false,
  unitZh: '個',
};

const ACCESSORY_STRAP_PROFILE: ItemCategoryProfile = {
  macro: 'accessory',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.collarbone,
  hasDefenceFilter: false,
  unitZh: '條',
};

const RING_PROFILE: ItemCategoryProfile = {
  macro: 'accessory',
  maxPrefixes: 3,
  maxSuffixes: 3,
  allowEssences: true,
  abyssBone: ABYSS_BONES.collarbone,
  hasDefenceFilter: false,
  unitZh: '枚',
};

const JEWEL_PROFILE: ItemCategoryProfile = {
  macro: 'jewel',
  maxPrefixes: 2,
  maxSuffixes: 2,
  allowEssences: false,
  abyssBone: ABYSS_BONES.cranium,
  hasDefenceFilter: false,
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
  'One Hand Axe': WEAPON_PROFILE,
  'Two Hand Axe': WEAPON_PROFILE,
  Spear: WEAPON_PROFILE,
  Dagger: WEAPON_PROFILE,
  Claw: WEAPON_PROFILE,
  Flail: WEAPON_PROFILE,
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
  Amulet: ACCESSORY_STRAP_PROFILE,
  Belt: ACCESSORY_STRAP_PROFILE,
  Ring: RING_PROFILE,
  Jewel: JEWEL_PROFILE,
};

export function getItemProfile(itemClass: string): ItemCategoryProfile {
  return ITEM_CLASS_PROFILE[itemClass] ?? WEAPON_PROFILE;
}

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
  readonly defenceArchetype?: DefenceArchetype;
  readonly isRuneforged?: boolean;
}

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
}

export interface CurrencyMeta {
  readonly id: string;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
}

export interface WeaponDataset {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly source: string;
  readonly weightNote: string;
  readonly weaponClasses: readonly string[];
  readonly weaponClassMeta: Readonly<Record<string, WeaponClassMeta>>;
  readonly groupLabelsZh: Readonly<Record<string, string>>;
  readonly bases: readonly WeaponBase[];
  readonly mods: readonly RawWeaponMod[];
  readonly currencies: {
    readonly orbs: readonly CurrencyMeta[];
    readonly essences: readonly CurrencyMeta[];
    readonly omens: readonly CurrencyMeta[];
    readonly fracture: readonly CurrencyMeta[];
    readonly desecrate: readonly CurrencyMeta[];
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
  readonly overrides: Record<string, WeightOverrideEntry>;
}

export interface ResolvedMod {
  readonly id: string;
  readonly name: string;
  readonly nameZh?: string;
  readonly side: AffixSide;
  readonly domain: ModDomain;
  readonly groups: readonly string[];
  readonly primaryGroup: string;
  readonly requiredLevel: number;
  readonly stats: readonly string[];
  readonly text: string;
  readonly textZh?: string;
  readonly weight: number;
  readonly provenance: WeightProvenance;
}

export interface ResolvedWeaponPool {
  readonly base: WeaponBase;
  readonly ilvl: number;
  readonly overlayLabel: string;
  readonly prefixes: readonly ResolvedMod[];
  readonly suffixes: readonly ResolvedMod[];
  readonly desecratedPrefixes: readonly ResolvedMod[];
  readonly desecratedSuffixes: readonly ResolvedMod[];
  /** Added by Perfect essences only; weight 0 because they never roll. */
  readonly essenceMods: readonly ResolvedMod[];
}

export interface EssenceOption {
  readonly name: string;
  readonly tier: 'lesser' | 'normal' | 'greater' | 'perfect';
  /** The exact modifier this essence always adds to the item. */
  readonly modId: string;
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
  /** null disables essences for this target; otherwise the best one is derived. */
  readonly essenceName?: string | null;
}

export const SALVAGE_RESTART_PENALTY = 1_000_000;

export interface MagicStartSpec {
  readonly prefixModId: string;
  readonly suffixModId: string;
  /** True: salvage only this Magic item (no white-base fallback). False/omitted: restart returns to a free white base. */
  readonly salvage?: boolean;
}

export interface CraftingGoal {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly baseId: string;
  readonly ilvl: number;
  readonly targets: readonly CraftingTargetSpec[];
  readonly enabledMechanisms: Readonly<Record<MechanismId, boolean>>;
  readonly restartPenalty: number;
  /** Highest tiered core orb allowed (defaults to 'perfect'). */
  readonly maxOrbTier?: CurrencyTier;
  readonly magicStart?: MagicStartSpec;
}

export interface ResolvedTarget {
  readonly idx: number;
  readonly label: string;
  readonly side: AffixSide;
  readonly isDesecrated: boolean;
  readonly essence: EssenceOption | null;
  readonly matchingMods: readonly ResolvedMod[];
  readonly matchingIds: ReadonlySet<string>;
  readonly blockedGroups: ReadonlySet<string>;
  readonly minReq: number;
  readonly baseSideRollProb: number;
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
  /** -1 = none, 0..n-1 = target idx, 100/101 = high junk P/S, 103/104 = low junk P/S, 102 = junk that shuts a target out (dead item) */
  readonly fracId: number;
  /** 0 = none, 1 = targetP, 2 = targetS, 3+ = abyss junk, see `desJunkOf` */
  readonly desSlot: number;
}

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
  core_orbs: true,
  essences: true,
  omens: true,
  fracture: true,
  desecration: true,
};
