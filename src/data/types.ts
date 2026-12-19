export type AffixSide = 'P' | 'S';
export type ModDomain = 'item' | 'desecrated';
export type WeightProvenance = 'repoe_exact' | 'community_estimated' | 'manual_override';

export type MechanismId =
  | 'core_orbs'
  | 'essences'
  | 'omens'
  | 'fracture'
  | 'desecration';

export interface WeaponBase {
  readonly id: string;
  readonly name: string;
  readonly itemClass: string;
  readonly dropLevel: number;
  readonly tags: readonly string[];
}

export interface RawWeaponMod {
  readonly id: string;
  readonly name: string;
  readonly side: AffixSide;
  readonly domain: ModDomain;
  readonly groups: readonly string[];
  readonly primaryGroup: string;
  readonly requiredLevel: number;
  readonly text: string;
  /** Ordered [tag, binaryWeight] pairs preserved from RePoE spawn_weights. */
  readonly spawnWeights: readonly (readonly [string, number])[];
}

export interface CurrencyMeta {
  readonly id: string;
  readonly name: string;
}

export interface WeaponDataset {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly source: string;
  readonly weightNote: string;
  readonly weaponClasses: readonly string[];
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
  readonly side: AffixSide;
  readonly domain: ModDomain;
  readonly groups: readonly string[];
  readonly primaryGroup: string;
  readonly requiredLevel: number;
  readonly text: string;
  readonly matchedTag: string;
  readonly repoeWeight: 1;
  readonly weight: number;
  readonly provenance: WeightProvenance;
}

export interface ResolvedWeaponPool {
  readonly base: WeaponBase;
  readonly ilvl: number;
  readonly overlayId: string;
  readonly overlayLabel: string;
  readonly prefixes: readonly ResolvedMod[];
  readonly suffixes: readonly ResolvedMod[];
  readonly desecratedPrefixes: readonly ResolvedMod[];
  readonly desecratedSuffixes: readonly ResolvedMod[];
}

export interface EssenceOption {
  readonly name: string;
  readonly tier: 'greater' | 'perfect';
  readonly targetGroup: string;
  readonly side: AffixSide;
  readonly minReq: number;
  readonly weaponClasses?: readonly string[];
}

export interface CraftingTargetSpec {
  readonly id: string;
  readonly label: string;
  readonly side: AffixSide;
  readonly isDesecrated: boolean;
  /** Primary group or exact mod ID filter. */
  readonly group: string;
  readonly modId?: string;
  readonly minReq: number;
  /** Automatically derived from Essence registry when null. */
  readonly essenceName?: string | null;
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
}

export interface ResolvedTarget {
  readonly idx: number;
  readonly specId: string;
  readonly label: string;
  readonly side: AffixSide;
  readonly isDesecrated: boolean;
  readonly essence: EssenceOption | null;
  readonly matchingMods: readonly ResolvedMod[];
  readonly matchingIds: ReadonlySet<string>;
  readonly blockedGroups: ReadonlySet<string>;
  readonly minReq: number;
  readonly maxReq: number;
  readonly totalWeight: number;
  readonly baseSideRollProb: number;
}

export interface LevelCState {
  readonly rarity: 0 | 1 | 2;
  readonly mask: number;
  readonly lowP: number;
  readonly highP: number;
  readonly lowS: number;
  readonly highS: number;
  /** -1 = none, 0..n-1 = target idx, 100 = junkP, 101 = junkS */
  readonly fracId: number;
  /** 0 = none, 1 = targetP, 2 = targetS, 3 = junkP, 4 = junkS */
  readonly desSlot: 0 | 1 | 2 | 3 | 4;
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

export interface PresetDefinition {
  readonly id: string;
  readonly shortLabel: string;
  readonly title: string;
  readonly description: string;
  readonly baseId: string;
  readonly ilvl: number;
  readonly targets: readonly CraftingTargetSpec[];
}

export const ALL_MECHANISMS_ENABLED: Readonly<Record<MechanismId, boolean>> = {
  core_orbs: true,
  essences: true,
  omens: true,
  fracture: true,
  desecration: true,
};
