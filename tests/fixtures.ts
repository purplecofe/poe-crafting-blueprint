import fs from 'node:fs';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, type CraftingGoal, type CraftingTargetSpec } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';

export const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8')));

export type GoalFixture = Omit<CraftingGoal, 'enabledMechanisms' | 'restartPenalty'>;

/** Solve a goal, by default with every method allowed as in the app. */
export function solveGoal(goal: GoalFixture, enabledMechanisms: CraftingGoal['enabledMechanisms'] = ALL_MECHANISMS_ENABLED) {
  const pool = resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY, goal.runes);
  const ctx = resolveGoalContext(pool, { ...goal, enabledMechanisms, restartPenalty: 0 });
  const graph = buildMdpGraph(ctx);
  return { ctx, graph, sol: solveMdp(graph, { restartPenalty: 0 }) };
}

export const TIMELOST_RUBY = 'Metadata/Items/Jewels/JewelRadiusStr';
export const TIMELOST_RUBY_TARGETS: readonly CraftingTargetSpec[] = [
  { id: 'aoe', label: '範圍效果', side: 'P', isDesecrated: false, group: 'AreaOfEffect', modId: 'JewelRadiusAreaofEffect', minReq: 1 },
  { id: 'atk', label: '攻擊傷害', side: 'P', isDesecrated: false, group: 'AttackDamage', modId: 'JewelRadiusAttackDamage', minReq: 1 },
  { id: 'abyss_s', label: '魔力消耗效用', side: 'S', isDesecrated: true, group: 'AbyssRadiusJewelMod', modId: 'AbyssModRadiusJewelPrefixManaCostEfficiency', minReq: 1 },
];

const ringTarget = (group: string, side: 'P' | 'S'): CraftingTargetSpec => ({
  id: group, label: group, side, group, minReq: 45, isDesecrated: false,
});

/** Bases whose implicit moves an affix slot to the other side, filled completely: 4 / 2 and 2 / 4. */
export const SHIFTED_LIMIT_GOALS: readonly GoalFixture[] = [
  {
    id: 'dusk_ring_6', title: '', description: '', baseId: 'Metadata/Items/Rings/FourRingLake1', ilvl: 82,
    targets: [
      ...['ColdDamage', 'FireDamage', 'LightningDamage', 'IncreasedLife'].map((g) => ringTarget(g, 'P')),
      ...['ColdResistance', 'FireResistance'].map((g) => ringTarget(g, 'S')),
    ],
  },
  {
    id: 'gloam_ring_6', title: '', description: '', baseId: 'Metadata/Items/Rings/FourRingLake2', ilvl: 82,
    targets: [
      ...['IncreasedLife', 'ColdDamage'].map((g) => ringTarget(g, 'P')),
      ...['ColdResistance', 'FireResistance', 'LightningResistance', 'Dexterity'].map((g) => ringTarget(g, 'S')),
    ],
  },
];

/** Three prefixes rolled among mostly unknown junk, so the odds hinge on which junk is likely to be there. */
export const JUNK_HEAVY_GOALS: readonly GoalFixture[] = [
  ['amulet_junk_3', 'FourAmulet1'],
  ['dusk_amulet_junk_3', 'FourAmuletLake1'],
  ['penumbra_amulet_junk_3', 'FourAmuletLake3'],
].map(([id, base]) => ({
  id, title: '', description: '', baseId: `Metadata/Items/Amulets/${base}`, ilvl: 82,
  targets: [
    { id: 'spirit', label: 'Spirit', side: 'P', isDesecrated: false, group: 'BaseSpirit', minReq: 46 },
    { id: 'es', label: 'Energy Shield %', side: 'P', isDesecrated: false, group: 'EnergyShieldPercent', minReq: 65 },
    { id: 'eva', label: 'Evasion %', side: 'P', isDesecrated: false, group: 'EvasionRatingPercent', minReq: 70 },
  ],
}));

export const TEST_GOALS: readonly GoalFixture[] = [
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

/** A Rare item: `kept` targets it already has, then the first `junk` modifiers of each side that fit around them. */
function rareItem(baseId: string, targets: readonly CraftingTargetSpec[], kept: number, junk: { readonly P: number; readonly S: number }) {
  const pool = resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY);
  const of = (side: 'P' | 'S') => (side === 'P' ? pool.prefixes : pool.suffixes);
  const keptMods = targets.slice(0, kept).map((t) => of(t.side).find((m) => m.primaryGroup === t.group && m.requiredLevel >= t.minReq)!);
  const taken = new Set(keptMods.flatMap((m) => m.groups));
  const wanted = new Set(targets.map((t) => t.group));
  const extra = (['P', 'S'] as const).map((side) => {
    const out: string[] = [];
    for (const m of of(side)) {
      if (out.length >= junk[side] || m.groups.some((g) => taken.has(g) || wanted.has(g))) continue;
      m.groups.forEach((g) => taken.add(g));
      out.push(m.id);
    }
    return out;
  });
  return { keptIds: keptMods.map((m) => m.id), junkP: extra[0], junkS: extra[1], modIds: [...keptMods.map((m) => m.id), ...extra.flat()] };
}

const rolled = (group: string, side: 'P' | 'S', minReq: number): CraftingTargetSpec => ({ id: group, label: group, side, group, minReq, isDesecrated: false });

/** Starts from a Rare item, one for each way its modifiers can be stuck to it. */
export const RARE_GOALS: readonly { readonly name: string; readonly goal: GoalFixture }[] = (() => {
  const goal = (baseId: string, targets: readonly CraftingTargetSpec[], rareStart: CraftingGoal['rareStart']): GoalFixture => ({
    id: '', title: '', description: '', baseId, ilvl: 82, targets, rareStart,
  });
  const SWORD = 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword16';
  const PORTENT = 'Metadata/Items/Amulets/FourAmuletB1b';
  const sword = [rolled('LocalPhysicalDamagePercent', 'P', 60), rolled('PhysicalDamage', 'P', 60), rolled('IncreasedAttackSpeed', 'S', 45)];
  const amulet = [rolled('IncreasedLife', 'P', 54), rolled('AllResistances', 'S', 45), rolled('Dexterity', 'S', 45)];
  const RING = 'Metadata/Items/Rings/FourRing5';
  const FIRE_BREATHER = 'GenesisTreeRingSpellDamageAsExtraFire';
  const otherworldly: CraftingTargetSpec = {
    id: FIRE_BREATHER, label: FIRE_BREATHER, side: 'P', isDesecrated: true, isHeldOnly: true, group: 'FireDamage', modIds: [FIRE_BREATHER], minReq: 1,
  };
  const ring = [rolled('IncreasedMana', 'P', 54), rolled('FireResistance', 'S', 60)];
  const c = rareItem(RING, ring, 1, { P: 0, S: 2 });
  const a = rareItem(SWORD, sword, 1, { P: 2, S: 2 });
  const b = rareItem(PORTENT, amulet, 2, { P: 1, S: 1 });
  return [
    { name: 'plain junk', goal: goal(SWORD, sword, { modIds: a.modIds }) },
    { name: 'locked target', goal: goal(SWORD, sword, { modIds: a.modIds, fractured: a.keptIds[0] }) },
    { name: 'locked junk', goal: goal(SWORD, sword, { modIds: a.modIds, fractured: a.junkS[0] }) },
    { name: 'desecrated and crafted junk', goal: goal(SWORD, sword, { modIds: a.modIds, desecrated: a.junkP[0], crafted: a.junkS[0] }) },
    { name: 'desecrated target that also rolls', goal: goal(SWORD, sword, { modIds: a.modIds, desecrated: a.keptIds[0] }) },
    { name: 'crafted target', goal: goal(SWORD, sword, { modIds: a.modIds, crafted: a.keptIds[0] }) },
    { name: 'Rare-only base', goal: goal(PORTENT, amulet, { modIds: b.modIds }) },
    { name: 'Rare-only base with locked junk', goal: goal(PORTENT, amulet, { modIds: b.modIds, fractured: b.junkP[0] }) },
    { name: 'kept Otherworldly target', goal: goal(RING, [otherworldly, ...ring], { modIds: [FIRE_BREATHER, ...c.modIds] }) },
    { name: 'Otherworldly junk that blocks a target', goal: goal(RING, [rolled('FireDamage', 'P', 60), ...ring], { modIds: [FIRE_BREATHER, ...c.modIds] }) },
  ];
})();
