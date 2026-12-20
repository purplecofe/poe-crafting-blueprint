import type { AffixSide } from './types';

export interface EssenceGrant {
  readonly classes: readonly string[];
  /** Lesser / normal / Greater: the ordinary modifier it always adds. */
  readonly modId?: string;
  /** Lesser / normal / Greater: multiple alternative ordinary modifiers (e.g. local % defence variants). */
  readonly modIds?: readonly string[];
  /** Perfect: a modifier that cannot roll naturally. */
  readonly textZh?: string;
}

export interface WeaponEssence {
  readonly name: string;
  readonly nameZh: string;
  readonly tier: 'lesser' | 'normal' | 'greater' | 'perfect';
  readonly side: AffixSide;
  readonly iconPath: string;
  readonly grants: readonly EssenceGrant[];
}

/** Level of the essence-only modifiers added by Perfect essences. */
export const PERFECT_ESSENCE_MOD_LEVEL = 57;

const ARMOUR_AND_SHIELD_CLASSES = [
  "Body Armour",
  "Helmet",
  "Gloves",
  "Boots",
  "TowerShield",
  "Targe",
  "Buckler",
  "CrestShield",
  "Focus",
] as const;

const GEAR_AND_JEWELRY_CLASSES = [
  "Body Armour",
  "Helmet",
  "Gloves",
  "Boots",
  "TowerShield",
  "Targe",
  "Buckler",
  "CrestShield",
  "Focus",
  "Amulet",
  "Ring",
  "Belt",
] as const;

const ENHANCEMENT_MOD_IDS_T5 = [
  "LocalIncreasedPhysicalDamageReductionRatingPercent5",
  "LocalIncreasedEvasionRatingPercent5",
  "LocalIncreasedEnergyShieldPercent5",
  "LocalIncreasedArmourAndEvasion5",
  "LocalIncreasedArmourAndEnergyShield5",
  "LocalIncreasedEvasionAndEnergyShield5_",
  "LocalIncreasedArmourAndEvasionAndEnergyShield5",
] as const;

const ENHANCEMENT_MOD_IDS_T4 = [
  "LocalIncreasedPhysicalDamageReductionRatingPercent4",
  "LocalIncreasedEvasionRatingPercent4",
  "LocalIncreasedEnergyShieldPercent4",
  "LocalIncreasedArmourAndEvasion4",
  "LocalIncreasedArmourAndEnergyShield4",
  "LocalIncreasedEvasionAndEnergyShield4",
  "LocalIncreasedArmourAndEvasionAndEnergyShield4",
] as const;

const ENHANCEMENT_MOD_IDS_T2 = [
  "LocalIncreasedPhysicalDamageReductionRatingPercent2",
  "LocalIncreasedEvasionRatingPercent2",
  "LocalIncreasedEnergyShieldPercent2",
  "LocalIncreasedArmourAndEvasion2",
  "LocalIncreasedArmourAndEnergyShield2",
  "LocalIncreasedEvasionAndEnergyShield2",
  "LocalIncreasedArmourAndEvasionAndEnergyShield2",
] as const;

/**
 * Equipment essences from poe2db.tw/tw, checked 2026-12-20. Strongest first within the non-Perfect ones.
 * Omitted: Essence of the Infinite (random attribute) and corrupted essences. poe2db lists none for claws.
 * Note: Perfect Essence of Ruin grants a PREFIX (physical taken as chaos), unlike its ordinary suffix tiers.
 */
export const WEAPON_ESSENCES: readonly WeaponEssence[] = [
  {name: "Greater Essence of Abrasion", nameZh: "高階磨礪精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterPhysicalEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedPhysicalDamage7"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedPhysicalDamageTwoHand7"}]},
  {name: "Greater Essence of Alacrity", nameZh: "高階輕快精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterSpeedCasterEssence.webp", grants: [{classes: ["Wand", "Focus"], modId: "IncreasedCastSpeed5"},{classes: ["Staff"], modId: "IncreasedCastSpeedTwoHand5"}]},
  {name: "Greater Essence of Battle", nameZh: "高階戰鬥精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterAttackEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedAccuracy7"},{classes: ["Gloves", "Quiver"], modId: "IncreasedAccuracy7"}]},
  {name: "Greater Essence of Command", nameZh: "高階命令精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterAllyEssence.webp", grants: [{classes: ["Sceptre"], modId: "NearbyAlliesAllDamage6"}]},
  {name: "Greater Essence of Electricity", nameZh: "高階電能精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterLightningEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedLightningDamage7"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedLightningDamageTwoHand7"}]},
  {name: "Greater Essence of Enhancement", nameZh: "高階強化精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterDefencesEssence.webp", grants: [{classes: ARMOUR_AND_SHIELD_CLASSES, modIds: ENHANCEMENT_MOD_IDS_T5}]},
  {name: "Greater Essence of Flames", nameZh: "高階烈焰精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterFireEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedFireDamage7"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedFireDamageTwoHand7"}]},
  {name: "Greater Essence of Grounding", nameZh: "高階接地精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterLightningResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "LightningResist6"}]},
  {name: "Greater Essence of Haste", nameZh: "高階迅捷精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterSpeedEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Warstaff", "Dagger", "Flail", "Talisman"], modId: "LocalIncreasedAttackSpeed7"},{classes: ["Bow", "Crossbow", "TrapTool"], modId: "LocalIncreasedAttackSpeed4"}]},
  {name: "Greater Essence of Ice", nameZh: "高階寒冰精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterColdEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedColdDamage7"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedColdDamageTwoHand7"}]},
  {name: "Greater Essence of Insulation", nameZh: "高階隔絕精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterFireResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "FireResist6"}]},
  {name: "Greater Essence of Opulence", nameZh: "高階豐裕精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterRarityResistanceEssence.webp", grants: [{classes: ["Boots", "Gloves", "Helmet", "Amulet", "Ring"], modId: "ItemFoundRarityIncrease3"}]},
  {name: "Greater Essence of Ruin", nameZh: "高階毀滅精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterChaosEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ChaosResist4"}]},
  {name: "Greater Essence of Seeking", nameZh: "高階探尋精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterCriticalEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedCriticalStrikeChance4"},{classes: ["Wand", "Focus"], modId: "SpellCriticalStrikeChance4"},{classes: ["Staff"], modId: "SpellCriticalStrikeChanceTwoHand4"}]},
  {name: "Greater Essence of Sorcery", nameZh: "高階巫術精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterCasterEssence.webp", grants: [{classes: ["Wand"], modId: "MoreSpellDamageOnWeapon6"},{classes: ["Focus"], modId: "MoreSpellDamageOnFocus4"},{classes: ["Staff"], modId: "MoreSpellDamageOnTwoHandWeapon6"}]},
  {name: "Greater Essence of Thawing", nameZh: "高階解凍精髓", tier: "greater", side: "S", iconPath: "Art/2DItems/Currency/Essence/GreaterColdResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ColdResist6"}]},
  {name: "Greater Essence of the Body", nameZh: "高階肉體精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterLifeEssence.webp", grants: [{classes: ["Belt", "Body Armour", "Helmet", "TowerShield", "Targe", "Buckler", "CrestShield"], modId: "IncreasedLife8"},{classes: ["Amulet", "Boots", "Gloves"], modId: "IncreasedLife7"}]},
  {name: "Greater Essence of the Mind", nameZh: "高階心智精髓", tier: "greater", side: "P", iconPath: "Art/2DItems/Currency/Essence/GreaterManaEssence.webp", grants: [{classes: ["Ring", "Amulet"], modId: "IncreasedMana8"},{classes: ["Boots", "Gloves", "Helmet", "Belt"], modId: "IncreasedMana7"}]},
  {name: "Essence of Abrasion", nameZh: "磨礪精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/PhysicalEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedPhysicalDamage5"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedPhysicalDamageTwoHand5"}]},
  {name: "Essence of Alacrity", nameZh: "輕快精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedCasterEssence.webp", grants: [{classes: ["Wand", "Focus"], modId: "IncreasedCastSpeed3"},{classes: ["Staff"], modId: "IncreasedCastSpeedTwoHand3"}]},
  {name: "Essence of Battle", nameZh: "戰鬥精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/AttackEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedAccuracy5"}]},
  {name: "Essence of Command", nameZh: "命令精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/AllyEssence.webp", grants: [{classes: ["Sceptre"], modId: "NearbyAlliesAllDamage4"}]},
  {name: "Essence of Electricity", nameZh: "電能精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/LightningEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedLightningDamage5"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedLightningDamageTwoHand5"}]},
  {name: "Essence of Enhancement", nameZh: "強化精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/DefencesEssence.webp", grants: [{classes: ARMOUR_AND_SHIELD_CLASSES, modIds: ENHANCEMENT_MOD_IDS_T4}]},
  {name: "Essence of Flames", nameZh: "烈焰精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/FireEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedFireDamage5"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedFireDamageTwoHand5"}]},
  {name: "Essence of Grounding", nameZh: "接地精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/LightningResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "LightningResist4"}]},
  {name: "Essence of Haste", nameZh: "迅捷精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Warstaff", "Dagger", "Flail", "Talisman"], modId: "LocalIncreasedAttackSpeed5"},{classes: ["Bow", "Crossbow", "TrapTool"], modId: "LocalIncreasedAttackSpeed3"}]},
  {name: "Essence of Ice", nameZh: "寒冰精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/ColdEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedColdDamage5"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedColdDamageTwoHand5"}]},
  {name: "Essence of Insulation", nameZh: "隔絕精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/FireResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "FireResist4"}]},
  {name: "Essence of Opulence", nameZh: "豐裕精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/RarityResistanceEssence.webp", grants: [{classes: ["Boots", "Gloves", "Helmet", "Amulet", "Ring"], modId: "ItemFoundRarityIncrease2"}]},
  {name: "Essence of Ruin", nameZh: "毀滅精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/ChaosEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ChaosResist2"}]},
  {name: "Essence of Seeking", nameZh: "探尋精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/CriticalEssence.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedCriticalStrikeChance3"},{classes: ["Wand", "Focus"], modId: "SpellCriticalStrikeChance3"},{classes: ["Staff"], modId: "SpellCriticalStrikeChanceTwoHand3"}]},
  {name: "Essence of Sorcery", nameZh: "巫術精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/CasterEssence.webp", grants: [{classes: ["Wand"], modId: "MoreSpellDamageOnWeapon4"},{classes: ["Focus"], modId: "MoreSpellDamageOnFocus3"},{classes: ["Staff"], modId: "MoreSpellDamageOnTwoHandWeapon4"}]},
  {name: "Essence of Thawing", nameZh: "解凍精髓", tier: "normal", side: "S", iconPath: "Art/2DItems/Currency/Essence/ColdResistanceEssence.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ColdResist4"}]},
  {name: "Essence of the Body", nameZh: "肉體精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/LifeEssence.webp", grants: [{classes: ["Belt", "Body Armour", "Helmet", "TowerShield", "Targe", "Buckler", "CrestShield"], modId: "IncreasedLife7"},{classes: ["Amulet", "Boots", "Gloves", "Ring"], modId: "IncreasedLife6"}]},
  {name: "Essence of the Mind", nameZh: "心智精髓", tier: "normal", side: "P", iconPath: "Art/2DItems/Currency/Essence/ManaEssence.webp", grants: [{classes: ["Ring", "Amulet"], modId: "IncreasedMana7"},{classes: ["Boots", "Gloves", "Helmet", "Belt"], modId: "IncreasedMana6"}]},
  {name: "Lesser Essence of Abrasion", nameZh: "低階磨礪精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/PhysicalEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedPhysicalDamage2"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedPhysicalDamageTwoHand2"}]},
  {name: "Lesser Essence of Alacrity", nameZh: "低階輕快精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedCasterEssenceLesser.webp", grants: [{classes: ["Wand", "Focus"], modId: "IncreasedCastSpeed2"},{classes: ["Staff"], modId: "IncreasedCastSpeedTwoHand2"}]},
  {name: "Lesser Essence of Battle", nameZh: "低階戰鬥精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/AttackEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedAccuracy3"}]},
  {name: "Lesser Essence of Command", nameZh: "低階命令精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/AllyEssenceLesser.webp", grants: [{classes: ["Sceptre"], modId: "NearbyAlliesAllDamage2"}]},
  {name: "Lesser Essence of Electricity", nameZh: "低階電能精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/LightningEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedLightningDamage2"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedLightningDamageTwoHand2"}]},
  {name: "Lesser Essence of Enhancement", nameZh: "低階強化精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/DefencesEssenceLesser.webp", grants: [{classes: ARMOUR_AND_SHIELD_CLASSES, modIds: ENHANCEMENT_MOD_IDS_T2}]},
  {name: "Lesser Essence of Flames", nameZh: "低階烈焰精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/FireEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedFireDamage2"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedFireDamageTwoHand2"}]},
  {name: "Lesser Essence of Grounding", nameZh: "低階接地精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/LightningResistanceEssenceLesser.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "LightningResist2"}]},
  {name: "Lesser Essence of Haste", nameZh: "低階迅捷精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Warstaff", "Dagger", "Flail", "Talisman"], modId: "LocalIncreasedAttackSpeed3"},{classes: ["Bow", "Crossbow", "TrapTool"], modId: "LocalIncreasedAttackSpeed2"}]},
  {name: "Lesser Essence of Ice", nameZh: "低階寒冰精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/ColdEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], modId: "LocalAddedColdDamage2"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], modId: "LocalAddedColdDamageTwoHand2"}]},
  {name: "Lesser Essence of Insulation", nameZh: "低階隔絕精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/FireResistanceEssenceLesser.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "FireResist2"}]},
  {name: "Lesser Essence of Opulence", nameZh: "低階豐裕精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/RarityResistanceEssenceLesser.webp", grants: [{classes: ["Boots", "Gloves", "Helmet", "Amulet", "Ring"], modId: "ItemFoundRarityIncrease1"}]},
  {name: "Lesser Essence of Ruin", nameZh: "低階毀滅精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/ChaosEssenceLesser.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ChaosResist1"}]},
  {name: "Lesser Essence of Seeking", nameZh: "低階探尋精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/CriticalEssenceLesser.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], modId: "LocalIncreasedCriticalStrikeChance2"},{classes: ["Wand", "Focus"], modId: "SpellCriticalStrikeChance2"},{classes: ["Staff"], modId: "SpellCriticalStrikeChanceTwoHand2"}]},
  {name: "Lesser Essence of Sorcery", nameZh: "低階巫術精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/CasterEssenceLesser.webp", grants: [{classes: ["Wand"], modId: "MoreSpellDamageOnWeapon2"},{classes: ["Focus"], modId: "MoreSpellDamageOnFocus2"},{classes: ["Staff"], modId: "MoreSpellDamageOnTwoHandWeapon2"}]},
  {name: "Lesser Essence of Thawing", nameZh: "低階解凍精髓", tier: "lesser", side: "S", iconPath: "Art/2DItems/Currency/Essence/ColdResistanceEssenceLesser.webp", grants: [{classes: GEAR_AND_JEWELRY_CLASSES, modId: "ColdResist2"}]},
  // Note: PoE2DB lists Focus under Lesser Essence of the Body via the generic armour tag, but Focus cannot roll IncreasedLife in RePoE or poe2db/tw/Foci ModsView.
  {name: "Lesser Essence of the Body", nameZh: "低階肉體精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/LifeEssenceLesser.webp", grants: [{classes: ["Helmet", "Body Armour", "Gloves", "Boots", "TowerShield", "Belt", "Buckler", "Targe", "CrestShield"], modId: "IncreasedLife3"},{classes: ["Ring", "Amulet"], modId: "IncreasedLife2"}]},
  {name: "Lesser Essence of the Mind", nameZh: "低階心智精髓", tier: "lesser", side: "P", iconPath: "Art/2DItems/Currency/Essence/ManaEssenceLesser.webp", grants: [{classes: ["Belt", "Boots", "Gloves", "Helmet", "Amulet", "Ring"], modId: "IncreasedMana3"}]},
  {name: "Perfect Essence of Abrasion", nameZh: "完美磨礪精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/PhysicalEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], textZh: "獲得等同於傷害(15–20)%的額外物理傷害"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], textZh: "獲得等同於傷害(25–33)%的額外物理傷害"}]},
  {name: "Perfect Essence of Alacrity", nameZh: "完美輕快精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedCasterEssencePerfect.webp", grants: [{classes: ["Wand", "Focus"], textZh: "增加(18–20)%魔力消耗效用"},{classes: ["Staff"], textZh: "增加(28–32)%魔力消耗效用"}]},
  {name: "Perfect Essence of Battle", nameZh: "完美戰鬥精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/AttackEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], textZh: "+2全部攻擊技能等級"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], textZh: "+3全部攻擊技能等級"}]},
  {name: "Perfect Essence of Command", nameZh: "完美命令精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/AllyEssencePerfect.webp", grants: [{classes: ["Sceptre"], textZh: "光環技能增加(15–20)%幅度"}]},
  {name: "Perfect Essence of Electricity", nameZh: "完美電能精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/LightningEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], textZh: "獲得等同於傷害(15–20)%的額外閃電傷害"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], textZh: "獲得等同於傷害(25–33)%的額外閃電傷害"}]},
  {name: "Perfect Essence of Enhancement", nameZh: "完美強化精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/DefencesEssencePerfect.webp", grants: [{classes: ["Amulet"], textZh: "增加(20–30)%全域護甲、閃避、和能量護盾"}]},
  {name: "Perfect Essence of Flames", nameZh: "完美烈焰精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/FireEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], textZh: "獲得等同於傷害(15–20)%的額外火焰傷害"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], textZh: "獲得等同於傷害(25–33)%的額外火焰傷害"}]},
  {name: "Perfect Essence of Grounding", nameZh: "完美接地精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/LightningResistanceEssencePerfect.webp", grants: [{classes: ["Gloves"], textZh: "承受的(26–30)%閃電傷害補償為生命"}]},
  {name: "Perfect Essence of Haste", nameZh: "完美迅捷精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/SpeedEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Spear", "Bow", "Warstaff", "Dagger", "Crossbow", "Flail", "Talisman", "TrapTool"], textZh: "以此武器擊中且為最後一擊時，有(20–25)%機率獲得猛攻"}]},
  {name: "Perfect Essence of Ice", nameZh: "完美寒冰精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/ColdEssencePerfect.webp", grants: [{classes: ["One Hand Sword", "One Hand Axe", "One Hand Mace", "Spear", "Dagger", "Bow", "Flail"], textZh: "獲得等同於傷害(15–20)%的額外冰冷傷害"},{classes: ["Two Hand Sword", "Two Hand Axe", "Two Hand Mace", "Warstaff", "Crossbow", "Talisman", "TrapTool"], textZh: "獲得等同於傷害(25–33)%的額外冰冷傷害"}]},
  {name: "Perfect Essence of Insulation", nameZh: "完美隔絕精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/FireResistanceEssencePerfect.webp", grants: [{classes: ["Belt"], textZh: "承受的(26–30)%火焰傷害補償為生命"}]},
  {name: "Perfect Essence of Opulence", nameZh: "完美豐裕精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/RarityResistanceEssencePerfect.webp", grants: [{classes: ["Gloves"], textZh: "增加(10–15)%殺死敵人時掉落的金幣數量"}]},
  {name: "Perfect Essence of Ruin", nameZh: "完美毀滅精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/ChaosEssencePerfect.webp", grants: [{classes: ["Body Armour"], textZh: "承受(10–15)%的擊中物理傷害視為混沌傷害"}]},
  {name: "Perfect Essence of Seeking", nameZh: "完美探尋精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/CriticalEssencePerfect.webp", grants: [{classes: ["Body Armour"], textZh: "對你的擊中減少(40–50)%暴擊傷害加成"}]},
  {name: "Perfect Essence of Sorcery", nameZh: "完美巫術精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/CasterEssencePerfect.webp", grants: [{classes: ["Wand"], textZh: "+2全部法術技能等級"},{classes: ["Staff"], textZh: "+3全部法術技能等級"}]},
  {name: "Perfect Essence of Thawing", nameZh: "完美解凍精髓", tier: "perfect", side: "S", iconPath: "Art/2DItems/Currency/Essence/ColdResistanceEssencePerfect.webp", grants: [{classes: ["Helmet"], textZh: "承受的(26–30)%冰冷傷害補償為生命"}]},
  {name: "Perfect Essence of the Body", nameZh: "完美肉體精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/LifeEssencePerfect.webp", grants: [{classes: ["Body Armour"], textZh: "增加(8–10)%最大生命"}]},
  {name: "Perfect Essence of the Mind", nameZh: "完美心智精髓", tier: "perfect", side: "P", iconPath: "Art/2DItems/Currency/Essence/ManaEssencePerfect.webp", grants: [{classes: ["Ring"], textZh: "增加(4–6)%最大魔力"}]},
];
