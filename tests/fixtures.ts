import type { CraftingTargetSpec } from '../src/data/types';

export interface TestGoalFixture {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly baseId: string;
  readonly ilvl: number;
  readonly targets: readonly CraftingTargetSpec[];
}

export const TEST_GOALS: readonly TestGoalFixture[] = [
  {
    id: 'phys_bow_4',
    title: '雙子之弓・4 詞物理',
    description: '雙物理前綴（物理傷害 %、附加物理點傷）搭配攻擊速度與 +4 全部投射物技能等級。',
    baseId: 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame',
    ilvl: 82,
    targets: [
      { id: 't_phys_pct', label: '物理傷害 % (T1–2)', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
      { id: 't_flat_phys', label: '附加物理點傷 (T1–2)', side: 'P', isDesecrated: false, group: 'PhysicalDamage', minReq: 65 },
      { id: 't_atk_spd', label: '攻擊速度 (T1–2)', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30 },
      { id: 't_proj_4', label: '+4 投射物技能等級', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalProjectileSkillGemLevelWeapon5', minReq: 81 },
    ],
  },
  {
    id: 'lightning_wand_5',
    title: '電能法杖・5 詞閃電',
    description: '利用電能法杖排除其他元素法術標籤的優勢，衝刺 +4 閃電法術技能等級與法術核心詞綴。',
    baseId: 'Metadata/Items/Weapons/OneHandWeapons/Wands/FourWand6',
    ilvl: 82,
    targets: [
      { id: 't_light_4', label: '+4 閃電法術技能等級', side: 'P', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalLightningSpellGemsLevelWeaponPrefix4', minReq: 75 },
      { id: 't_spell_dmg', label: '法術傷害 % (T1–2)', side: 'P', isDesecrated: false, group: 'WeaponCasterDamagePrefix', minReq: 68 },
      { id: 't_extra_light', label: '獲得額外閃電傷害 (T1–2)', side: 'P', isDesecrated: false, group: 'LightningDamage', minReq: 68 },
      { id: 't_cast_spd', label: '施放速度 (T1–2)', side: 'S', isDesecrated: false, group: 'IncreasedCastSpeed', minReq: 65 },
      { id: 't_spell_crit', label: '法術暴擊率 (T1–2)', side: 'S', isDesecrated: false, group: 'SpellCriticalStrikeChanceIncrease', minReq: 64 },
    ],
  },
  {
    id: 'endgame_bow_6',
    title: '雙子之弓・6 詞終局',
    description: '完整 3 前綴＋3 後綴配置：以破裂石鎖定關鍵稀有後綴，最後透過古老的顎骨與光明之兆完成深淵穿透收尾。',
    baseId: 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame',
    ilvl: 82,
    targets: [
      { id: 't_phys_pct', label: '物理傷害 % (T1–2)', side: 'P', isDesecrated: false, group: 'LocalPhysicalDamagePercent', minReq: 73 },
      { id: 't_flat_phys', label: '附加物理點傷 (T1–2)', side: 'P', isDesecrated: false, group: 'PhysicalDamage', minReq: 65 },
      { id: 't_des_light_pen', label: '烏拉曼：穿透閃電抗性', side: 'P', isDesecrated: true, group: 'LightningResistancePenetration', modId: 'AbyssModGenWeaponUlamanPrefixLightningPenetration', minReq: 65 },
      { id: 't_add_arrows', label: '額外箭矢 +2', side: 'S', isDesecrated: false, group: 'AdditionalArrows', modId: 'AdditionalArrowChance4', minReq: 82 },
      { id: 't_proj_4', label: '+4 投射物技能等級', side: 'S', isDesecrated: false, group: 'IncreaseSocketedGemLevel', modId: 'GlobalProjectileSkillGemLevelWeapon5', minReq: 81 },
      { id: 't_atk_spd', label: '攻擊速度 (T1–2)', side: 'S', isDesecrated: false, group: 'IncreasedAttackSpeed', minReq: 30 },
    ],
  },
];
