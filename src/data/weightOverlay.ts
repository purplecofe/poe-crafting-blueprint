import type { SpawnWeightOverlay, WeightOverrideEntry, WeightProvenance } from './types';

export const DEFAULT_COMMUNITY_OVERLAY: SpawnWeightOverlay = {
  id: 'community-poe2-est-v1',
  label: '社群估算權重 (v1)',
  mode: 'community_estimated',
  defaultProvenance: 'community_estimated',
  groupWeights: {
    // Common filler groups
    IncreasedAccuracy: 1000,
    IncreasedMana: 1000,
    ManaRegeneration: 900,
    LocalAttributeRequirements: 800,
    LifeGainedFromEnemyDeath: 850,
    ManaGainedFromEnemyDeath: 850,
    LifeGainPerTarget: 800,
    LightRadiusAndAccuracy: 700,
    LightRadiusAndManaRegeneration: 700,
    Dexterity: 800,
    Strength: 800,
    Intelligence: 800,
    LifeLeech: 650,
    ManaLeech: 650,
    IgniteChanceIncrease: 600,
    // Mid-value crafting groups
    FireDamage: 550,
    ColdDamage: 550,
    LightningDamage: 550,
    PhysicalDamage: 450,
    LocalPhysicalDamagePercent: 320,
    LocalIncreasedPhysicalDamagePercentAndAccuracyRating: 260,
    IncreasedWeaponElementalDamagePercent: 400,
    WeaponCasterDamagePrefix: 320,
    SpellDamageAndMana: 280,
    IncreasedAttackSpeed: 420,
    IncreasedCastSpeed: 400,
    CriticalStrikeChanceIncrease: 360,
    SpellCriticalStrikeChanceIncrease: 360,
    CriticalStrikeMultiplier: 360,
    AilmentEffect: 300,
    CurseEffectiveness: 280,
    ExposureEffect: 280,
    MovementVelocityPenalty: 250,
    AdditionalChargeChance: 220,
    ElementalInfusion: 200,
    SpellsFire2AdditionalProjectileChance: 150,
    // Chase endgame groups
    IncreaseSocketedGemLevel: 90,
    AdditionalArrows: 75,
    StunThreshold: 900,
    LifeRegeneration: 850,
    ReducedAilmentDuration: 850,
    BeltFlaskChargesGained: 850,
    BeltFlaskChargesUsed: 850,
    BeltCharmChargesGained: 850,
    BeltCharmChargesUsed: 850,
    Thorns: 850,
    IncreasedLife: 750,
    FireResistance: 750,
    ColdResistance: 750,
    LightningResistance: 750,
    IncreasedShieldBlockPercentage: 700,
    EnergyShieldRegeneration: 680,
    BeltFlaskRecoveryRate: 700,
    BeltCharmDuration: 720,
    BaseLocalDefences: 480,
    DefencesPercent: 450,
    BaseLocalDefencesAndLife: 420,
    BaseLocalDefencesAndMana: 420,
    BaseLocalDefencesAndDefencePercent: 380,
    DefencesPercentAndStunThreshold: 400,
    IncreasedEnergyShield: 460,
    IncreasedEvasionRating: 460,
    EnergyShieldPercent: 420,
    EvasionRatingPercent: 420,
    ArmourAppliesToElementalDamage: 380,
    EvasionAppliesToDeflection: 380,
    ChaosResistance: 360,
    ItemFoundRarityIncrease: 340,
    ItemFoundRarityIncreasePrefix: 340,
    AllAttributes: 360,
    DamageTakenGainedAsLife: 380,
    PercentDamageGoesToMana: 380,
    SpellDamage: 360,
    ReducedExtraDamageFromCrits: 350,
    MovementVelocity: 160,
    BaseSpirit: 120,
    LocalIncreasedSpiritPercent: 140,
    LocalIncreasedSpiritAndMana: 180,
    AllResistances: 200,
    MaximumResistances: 110,
    MaximumChaosResistance: 140,
    MaximumFireResist: 160,
    MaximumColdResist: 160,
    MaximumLightningResistance: 160,
    MaximumLifeIncreasePercent: 150,
    MaximumManaIncreasePercent: 150,
  },
  tierDecay: {
    topMultiplier: 1.45,
    minMultiplier: 0.35,
    curveBase: 0.28,
  },
  chaseMultipliers: [
    { group: 'IncreaseSocketedGemLevel', minReq: 75, multiplier: 0.45 },
    { group: 'AdditionalArrows', minReq: 75, multiplier: 0.45 },
    { group: 'MovementVelocity', minReq: 80, multiplier: 0.5 },
    { group: 'BaseSpirit', minReq: 75, multiplier: 0.5 },
    { group: 'AllResistances', minReq: 78, multiplier: 0.6 },
  ],
  overrides: {},
};

export const REPOE_UNIFORM_OVERLAY: SpawnWeightOverlay = {
  id: 'repoe-binary-uniform',
  label: 'RePoE 原始二元等權重 (1:1)',
  mode: 'repoe_uniform',
  defaultProvenance: 'repoe_exact',
  groupWeights: {},
  tierDecay: {
    topMultiplier: 1,
    minMultiplier: 1,
    curveBase: 1,
  },
  chaseMultipliers: [],
  overrides: {},
};

export function cloneOverlay(overlay: SpawnWeightOverlay): SpawnWeightOverlay {
  return {
    ...overlay,
    groupWeights: { ...overlay.groupWeights },
    tierDecay: { ...overlay.tierDecay },
    chaseMultipliers: overlay.chaseMultipliers.map((c) => ({ ...c })),
    overrides: Object.fromEntries(
      Object.entries(overlay.overrides).map(([k, v]) => [k, { ...v }])
    ),
  };
}

export function withGroupWeightOverride(
  overlay: SpawnWeightOverlay,
  group: string,
  weight: number
): SpawnWeightOverlay {
  const safe = Math.max(1, Math.round(weight));
  return {
    ...overlay,
    groupWeights: { ...overlay.groupWeights, [group]: safe },
    overrides: {
      ...overlay.overrides,
      [`group:${group}`]: { weight: safe, provenance: 'manual_override' },
    },
  };
}

export function withModWeightOverride(
  overlay: SpawnWeightOverlay,
  modId: string,
  weight: number
): SpawnWeightOverlay {
  const safe = Math.max(1, Math.round(weight));
  return {
    ...overlay,
    overrides: {
      ...overlay.overrides,
      [modId]: { weight: safe, provenance: 'manual_override' },
    },
  };
}

export function parseWeightOverlayJson(raw: string): SpawnWeightOverlay {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('權重覆蓋檔必須是 JSON 物件。');
  }
  const obj = parsed as Record<string, unknown>;
  const mode = obj.mode === 'repoe_uniform' ? 'repoe_uniform' : 'community_estimated';
  const defaultProvenance: WeightProvenance =
    obj.defaultProvenance === 'repoe_exact' || obj.defaultProvenance === 'manual_override'
      ? obj.defaultProvenance
      : 'community_estimated';

  const groupWeights: Record<string, number> = {};
  if (obj.groupWeights && typeof obj.groupWeights === 'object') {
    for (const [k, v] of Object.entries(obj.groupWeights as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        groupWeights[k] = Math.round(v);
      }
    }
  }

  const overrides: Record<string, WeightOverrideEntry> = {};
  if (obj.overrides && typeof obj.overrides === 'object') {
    for (const [k, v] of Object.entries(obj.overrides as Record<string, unknown>)) {
      if (v && typeof v === 'object') {
        const entry = v as Record<string, unknown>;
        if (typeof entry.weight === 'number' && Number.isFinite(entry.weight) && entry.weight > 0) {
          const prov: WeightProvenance =
            entry.provenance === 'repoe_exact' || entry.provenance === 'manual_override'
              ? entry.provenance
              : 'community_estimated';
          overrides[k] = {
            weight: Math.round(entry.weight),
            provenance: prov,
            note: typeof entry.note === 'string' ? entry.note : undefined,
          };
        }
      }
    }
  }

  const td = (obj.tierDecay && typeof obj.tierDecay === 'object'
    ? obj.tierDecay
    : DEFAULT_COMMUNITY_OVERLAY.tierDecay) as Record<string, unknown>;

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : 'imported-overlay',
    label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : '匯入權重檔',
    mode,
    defaultProvenance,
    groupWeights,
    tierDecay: {
      topMultiplier: typeof td.topMultiplier === 'number' && td.topMultiplier > 0 ? td.topMultiplier : 1.8,
      minMultiplier: typeof td.minMultiplier === 'number' && td.minMultiplier > 0 ? td.minMultiplier : 0.22,
      curveBase: typeof td.curveBase === 'number' && td.curveBase > 0 ? td.curveBase : 0.18,
    },
    chaseMultipliers: Array.isArray(obj.chaseMultipliers)
      ? obj.chaseMultipliers
          .filter((c): c is { group: string; minReq: number; multiplier: number } =>
            Boolean(
              c &&
                typeof c === 'object' &&
                typeof (c as Record<string, unknown>).group === 'string' &&
                typeof (c as Record<string, unknown>).minReq === 'number' &&
                typeof (c as Record<string, unknown>).multiplier === 'number'
            )
          )
          .map((c) => ({ group: c.group, minReq: c.minReq, multiplier: c.multiplier }))
      : DEFAULT_COMMUNITY_OVERLAY.chaseMultipliers.map((c) => ({ ...c })),
    overrides,
  };
}
