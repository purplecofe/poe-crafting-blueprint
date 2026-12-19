import type { PresetDefinition } from './types';

export const CLASSIC_PRESETS: readonly PresetDefinition[] = [
  {
    id: 'phys_bow_4',
    shortLabel: '物理弓 4 詞',
    title: '案例 1：4 詞綴物理弓 (Gemini Bow ilvl 82)',
    description: '雙物理前綴（%物理、點傷物理）搭配攻速與極稀有 +4 投射物技能等級，驗證 Essence + Omen + Fracture 的基礎路線。',
    baseId: 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame',
    ilvl: 82,
    targets: [
      { id: 't_phys_pct', label: '%Phys T1-2', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
      { id: 't_flat_phys', label: 'FlatPhys T1-2', side: 'P', isDesecrated: false, group: 'PhysicalDamage', minReq: 65, essenceName: 'Perfect Essence of Abrasion' },
      { id: 't_atk_spd', label: 'AtkSpeed T1-2', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30, essenceName: 'Perfect Essence of Haste' },
      { id: 't_proj_4', label: '+4 Proj Skills', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalProjectileSkillGemLevelWeapon5', minReq: 81 },
    ],
  },
  {
    id: 'lightning_wand_5',
    shortLabel: '閃電法杖 5 詞',
    title: '案例 2：5 詞綴閃電法杖 (Galvanic Wand ilvl 82)',
    description: '利用 Galvanic Wand 的原生元素排除標籤提高 +4 閃電法術技能等級命中率，並測試小詞綴池的精確阻塞計算。',
    baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand6',
    ilvl: 82,
    targets: [
      { id: 't_light_4', label: '+4 Light Gems', side: 'P', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalLightningSpellGemsLevelWeaponPrefix4', minReq: 75 },
      { id: 't_spell_dmg', label: 'SpellDmg T1-2', side: 'P', isDesecrated: false, group: 'WeaponCasterDamagePrefix', minReq: 68 },
      { id: 't_extra_light', label: 'ExtraLight T1-2', side: 'P', isDesecrated: false, group: 'LightningDamage', minReq: 68, essenceName: 'Perfect Essence of Electricity' },
      { id: 't_cast_spd', label: 'CastSpeed T1-2', side: 'S', isDesecrated: false, group: 'IncreasedCastSpeed', minReq: 65, essenceName: 'Perfect Essence of Sorcery' },
      { id: 't_spell_crit', label: 'SpellCrit T1-2', side: 'S', isDesecrated: false, group: 'SpellCriticalStrikeChanceIncrease', minReq: 64 },
    ],
  },
  {
    id: 'endgame_bow_6',
    shortLabel: '終局弓 6 詞',
    title: '案例 3：6 詞綴終局弓 (Essence + Fracture + Desecrate)',
    description: '完整涵蓋 3P+3S 終局神裝目標：鎖詞追雙極稀有後綴（+2 額外箭矢與 +4 投射物），最後以深淵揭示與光明預兆收尾。',
    baseId: 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame',
    ilvl: 82,
    targets: [
      { id: 't_phys_pct', label: '%Phys T1-2', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
      { id: 't_flat_phys', label: 'FlatPhys T1-2', side: 'P', isDesecrated: false, group: 'PhysicalDamage', minReq: 65, essenceName: 'Perfect Essence of Abrasion' },
      { id: 't_des_light_pen', label: "Ulaman's LightPen", side: 'P', isDesecrated: true, group: 'LightningResistancePenetration', modId: 'AbyssModGenWeaponUlamanPrefixLightningPenetration', minReq: 65 },
      { id: 't_add_arrows', label: '+2 AddArrows', side: 'S', isDesecrated: false, group: 'AdditionalArrows', modId: 'AdditionalArrowChance4', minReq: 82 },
      { id: 't_proj_4', label: '+4 Proj Skills', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalProjectileSkillGemLevelWeapon5', minReq: 81 },
      { id: 't_atk_spd', label: 'AtkSpeed T1-2', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30, essenceName: 'Perfect Essence of Haste' },
    ],
  },
];
