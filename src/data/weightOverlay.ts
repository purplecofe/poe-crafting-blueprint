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
    // PoE2 1.0 equipment groups
    DamageWithWeaponTypeSkill: 420,
    SpecificWeaponDamage: 450,
    TrapCooldownRecoveryWeapon: 360,
    TrapCooldownRecovery: 360,
    TrapGlobalLimit: 180,
    TrapAdditionalCooldown: 200,
    DruidShapeshiftEffect: 320,
    ImpaleEffect: 360,
    AdditionalMaximumImpale: 220,
    AftershockChance: 320,
    SurpassingChanceFissure: 280,
    FissureChance: 300,
    CompanionDamage: 400,
    CompanionLife: 450,
    SpiritReservationEfficiency: 180,
    CriticalAilmentEffect: 300,
    ChanceToPierce: 350,
    ChainFromTerrain: 260,
    AdditionalProjectiles: 180,
    AdditionalAmmo: 220,
    CrossbowReloadSpeed: 400,
    CrossbowDamage: 420,
    AreaOfEffect: 420,
    AttackDamage: 450,
    ProjectileDamage: 420,
    MeleeDamage: 420,
    ElementalDamagePercent: 450,
    FireDamagePercentage: 450,
    ColdDamagePercentage: 450,
    LightningDamagePercentage: 450,
    PhysicalDamagePercent: 450,
    IncreasedChaosDamage: 380,
    FireResistancePenetration: 350,
    ColdResistancePenetration: 350,
    LightningResistancePenetration: 350,
    BlindEffect: 500,
    BleedDuration: 550,
    PoisonDuration: 550,
    PoisonEffect: 400,
    BleedingDamage: 400,
    ArmourBreak: 550,
    ArmourBreakDuration: 550,
    FlaskDuration: 650,
    FlaskLifeRecovery: 700,
    FlaskManaRecovery: 700,
    CharmDuration: 650,
    CharmChargesGained: 700,
    EnergyShieldDelay: 550,
    // PoE2 1.0.1 equipment groups
    MinionGainPuppetMasterOnCommand: 320,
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
  // Official PoE2 1.0.1 patch-note relative weight changes on jewellery.
  classGroupMultipliers: [
    { classes: ['Ring', 'Amulet'], group: 'IncreasedCastSpeed', multiplier: 1.25 },
    { classes: ['Ring'], group: 'FireDamagePercentage', multiplier: 1.5 },
    { classes: ['Ring'], group: 'ColdDamagePercentage', multiplier: 1.5 },
    { classes: ['Ring'], group: 'LightningDamagePercentage', multiplier: 1.5 },
    { classes: ['Ring'], group: 'IncreasedChaosDamage', multiplier: 1.5 },
    { classes: ['Ring', 'Amulet'], group: 'LifeRegeneration', multiplier: 0.8 },
  ],
  // PoE2 1.0.0.5.2 tier weights observed on beta.craftofexile.com (community estimates, overridable by manual group overrides).
  overrides: {
    LocalIncreasedPhysicalDamagePercent1: { weight: 1000, provenance: 'community_estimated', note: 'CoE 1.0.0.5.2 bow' },
    LocalIncreasedPhysicalDamagePercent2: { weight: 1000, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent3: { weight: 1000, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent4: { weight: 400, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent5: { weight: 200, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent6: { weight: 100, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent7: { weight: 50, provenance: 'community_estimated' },
    LocalIncreasedPhysicalDamagePercent8: { weight: 25, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage1: { weight: 1000, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage2: { weight: 1000, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage3: { weight: 1000, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage4: { weight: 1000, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage5: { weight: 1000, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage6: { weight: 600, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage7: { weight: 400, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage8: { weight: 200, provenance: 'community_estimated' },
    LocalAddedPhysicalDamage9: { weight: 100, provenance: 'community_estimated' },
    LocalIncreasedAttackSpeed1: { weight: 1000, provenance: 'community_estimated' },
    LocalIncreasedAttackSpeed2: { weight: 1000, provenance: 'community_estimated' },
    LocalIncreasedAttackSpeed3: { weight: 1000, provenance: 'community_estimated' },
    LocalIncreasedAttackSpeed4: { weight: 500, provenance: 'community_estimated' },
    LocalIncreasedAttackSpeed5: { weight: 400, provenance: 'community_estimated' },
    GlobalProjectileSkillGemLevelWeapon2: { weight: 750, provenance: 'community_estimated' },
    GlobalProjectileSkillGemLevelWeapon3: { weight: 500, provenance: 'community_estimated' },
    GlobalProjectileSkillGemLevelWeapon4: { weight: 250, provenance: 'community_estimated' },
    GlobalProjectileSkillGemLevelWeapon5: { weight: 100, provenance: 'community_estimated' },
    AdditionalArrowChance1: { weight: 400, provenance: 'community_estimated' },
    AdditionalArrowChance2: { weight: 300, provenance: 'community_estimated' },
    AdditionalArrowChance3: { weight: 200, provenance: 'community_estimated' },
    AdditionalArrowChance4: { weight: 125, provenance: 'community_estimated' },
  },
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
  classGroupMultipliers: [],
  overrides: {},
};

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
    classGroupMultipliers: Array.isArray(obj.classGroupMultipliers)
      ? obj.classGroupMultipliers
          .filter((c): c is { classes: string[]; group: string; multiplier: number } =>
            Boolean(
              c &&
                typeof c === 'object' &&
                Array.isArray((c as Record<string, unknown>).classes) &&
                ((c as Record<string, unknown>).classes as unknown[]).every((x) => typeof x === 'string') &&
                typeof (c as Record<string, unknown>).group === 'string' &&
                typeof (c as Record<string, unknown>).multiplier === 'number' &&
                Number.isFinite((c as Record<string, unknown>).multiplier) &&
                ((c as Record<string, unknown>).multiplier as number) > 0
            )
          )
          .map((c) => ({ classes: [...c.classes], group: c.group, multiplier: c.multiplier }))
      : mode === 'repoe_uniform'
      ? []
      : (DEFAULT_COMMUNITY_OVERLAY.classGroupMultipliers ?? []).map((c) => ({
          classes: [...c.classes],
          group: c.group,
          multiplier: c.multiplier,
        })),
    overrides,
  };
}
