import { CURRENCY_ICON_PATHS, getEssenceIconPath } from '../data/assets';
import { WEAPON_ESSENCES } from '../data/essences';
import {
  ABYSS_BONES,
  getItemProfile,
  ORB_MIN_MOD_LEVEL,
  type AbyssBoneSpec,
  type CurrencyTier,
  type EssenceOption,
  type MechanismId,
  type OrbFamily,
} from '../data/types';

export type ActionCategory = 'core' | 'essence' | 'omen' | 'fracture' | 'desecrate' | 'restart';

export interface ActionMeta {
  readonly key: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly category: ActionCategory;
  readonly mechanism: MechanismId | 'system';
  readonly ruleSummary: string;
  readonly iconPaths: readonly string[];
  readonly orbTier?: CurrencyTier;
  readonly minModLevel?: number;
}

export const TIERED_ACTION_BASES: Readonly<Record<string, OrbFamily>> = {
  NEW_BASE_TRANSMUTE: 'transmute',
  AUGMENT: 'augment',
  REGAL: 'regal',
  EXALT: 'exalt',
  OMEN_SINISTRAL_EXALT: 'exalt',
  OMEN_DEXTRAL_EXALT: 'exalt',
  CHAOS: 'chaos',
  OMEN_SINISTRAL_ERASURE_CHAOS: 'chaos',
  OMEN_DEXTRAL_ERASURE_CHAOS: 'chaos',
  OMEN_WHITTLING_CHAOS: 'chaos',
};

export function tieredActionKey(baseKey: string, tier: CurrencyTier): string {
  if (tier === 'normal') return baseKey;
  return `${baseKey}_${tier.toUpperCase()}`;
}

export function parseTieredAction(actionName: string): {
  baseKey: string;
  tier: CurrencyTier;
  family: OrbFamily | null;
  minModLevel: number;
} {
  let baseKey = actionName;
  let tier: CurrencyTier = 'normal';
  if (actionName.endsWith('_PERFECT')) {
    baseKey = actionName.slice(0, -'_PERFECT'.length);
    tier = 'perfect';
  } else if (actionName.endsWith('_GREATER')) {
    baseKey = actionName.slice(0, -'_GREATER'.length);
    tier = 'greater';
  }
  const family = TIERED_ACTION_BASES[baseKey] ?? null;
  const minModLevel = family ? ORB_MIN_MOD_LEVEL[family][tier] : 1;
  return { baseKey, tier, family, minModLevel };
}

export const MECHANISM_LABELS: Readonly<Record<MechanismId, { label: string; desc: string; iconPath: string }>> = {
  core_orbs: {
    label: '基礎通貨',
    desc: '蛻變、增幅、富豪、崇高、混沌與無效石',
    iconPath: CURRENCY_ICON_PATHS.exalt,
  },
  essences: {
    label: '精髓與結晶',
    desc: '高階精髓把藍裝點黃並保證一條詞；完美精髓在黃裝上換詞',
    iconPath: CURRENCY_ICON_PATHS.essence_haste,
  },
  omens: {
    label: '預兆控制',
    desc: '提升、抹除、廢止與削切之兆鎖定前後綴',
    iconPath: CURRENCY_ICON_PATHS.omen_sinistral_exalt,
  },
  fracture: {
    label: '破裂鎖詞',
    desc: '滿 4 詞稀有裝備使用破裂石永久鎖定 1 條',
    iconPath: CURRENCY_ICON_PATHS.fracture,
  },
  desecration: {
    label: '深淵揭示',
    desc: '古老的顎骨搭配深淵迴響之兆與光明之兆',
    iconPath: CURRENCY_ICON_PATHS.jawbone_ancient,
  },
};

export function getEssenceNameZh(name?: string | null): string {
  if (!name) return '精髓';
  return WEAPON_ESSENCES.find((e) => e.name === name)?.nameZh ?? name;
}

/**
 * Strongest essence whose guaranteed modifier satisfies one of `acceptedModIds` on this weapon class.
 * Accepted ids come from the item's own pool, so modifiers above its item level never match.
 */
export function findEssenceForMods(
  itemClass: string,
  acceptedModIds: ReadonlySet<string>
): EssenceOption | null {
  if (!getItemProfile(itemClass).allowEssences) return null;
  for (const e of WEAPON_ESSENCES) {
    const grant = e.grants.find((g) => g.classes.includes(itemClass));
    if (!grant) continue;
    const ids = grant.modIds ?? (grant.modId ? [grant.modId] : [`essence:${e.name}`]);
    const matched = ids.find((id) => acceptedModIds.has(id));
    if (matched) return { name: e.name, tier: e.tier, modId: matched };
  }
  return null;
}

const STATIC_ACTIONS: Readonly<Record<string, ActionMeta>> = {
  GOAL: {
    key: 'GOAL',
    labelZh: '打造完成',
    labelEn: 'Goal Reached',
    category: 'core',
    mechanism: 'system',
    ruleSummary: '裝備已同時滿足所有指定目標詞綴與階級條件。',
    iconPaths: [],
  },
  RESTART: {
    key: 'RESTART',
    labelZh: '放棄並換新底子',
    labelEn: 'Restart Base',
    category: 'restart',
    mechanism: 'system',
    ruleSummary: '當前狀態繼續補救成本高於從頭製作，建議直接換新的普通基底重來。',
    iconPaths: [CURRENCY_ICON_PATHS.transmute],
  },
  NEW_BASE_TRANSMUTE: {
    key: 'NEW_BASE_TRANSMUTE',
    labelZh: '蛻變石（白底 → 魔法 1 詞）',
    labelEn: 'Orb of Transmutation',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對普通基底使用 [蛻變石]，升級為魔法裝備並隨機獲得 1 條前綴或後綴。',
    iconPaths: [CURRENCY_ICON_PATHS.transmute],
  },
  AUGMENT: {
    key: 'AUGMENT',
    labelZh: '增幅石（補上另一側）',
    labelEn: 'Orb of Augmentation',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對只有 1 條詞綴的魔法裝備使用 [增幅石]，補上另一側的隨機詞綴，達成 1 前 1 後。',
    iconPaths: [CURRENCY_ICON_PATHS.augment],
  },
  REGAL: {
    key: 'REGAL',
    labelZh: '富豪石（魔法 → 稀有）',
    labelEn: 'Regal Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '使用 [富豪石] 將魔法裝備升級為稀有裝備，並依空位隨機附加 1 條新詞綴。',
    iconPaths: [CURRENCY_ICON_PATHS.regal],
  },
  EXALT: {
    key: 'EXALT',
    labelZh: '崇高石（隨機 +1 詞）',
    labelEn: 'Exalted Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對未滿 6 詞的稀有裝備使用 [崇高石]，隨機附加 1 條前綴或後綴。',
    iconPaths: [CURRENCY_ICON_PATHS.exalt],
  },
  OMEN_SINISTRAL_EXALT: {
    key: 'OMEN_SINISTRAL_EXALT',
    labelZh: '左旋提升之兆 + 崇高石',
    labelEn: 'Omen of Sinistral Exaltation',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [左旋提升之兆] 後點 [崇高石]，保證這次只附加前綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_sinistral_exalt, CURRENCY_ICON_PATHS.exalt],
  },
  OMEN_DEXTRAL_EXALT: {
    key: 'OMEN_DEXTRAL_EXALT',
    labelZh: '右旋提升之兆 + 崇高石',
    labelEn: 'Omen of Dextral Exaltation',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [右旋提升之兆] 後點 [崇高石]，保證這次只附加後綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_dextral_exalt, CURRENCY_ICON_PATHS.exalt],
  },
  CHAOS: {
    key: 'CHAOS',
    labelZh: '混沌石（隨機 1 換 1）',
    labelEn: 'Chaos Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '使用 [混沌石] 隨機移除 1 條未鎖定詞綴，再隨機補上 1 條符合空位的新詞綴。',
    iconPaths: [CURRENCY_ICON_PATHS.chaos],
  },
  OMEN_SINISTRAL_ERASURE_CHAOS: {
    key: 'OMEN_SINISTRAL_ERASURE_CHAOS',
    labelZh: '左旋抹除之兆 + 混沌石',
    labelEn: 'Omen of Sinistral Erasure',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [左旋抹除之兆] 後點 [混沌石]，僅移除 1 條未鎖定前綴再隨機補回 1 條詞綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_sinistral_erasure, CURRENCY_ICON_PATHS.chaos],
  },
  OMEN_DEXTRAL_ERASURE_CHAOS: {
    key: 'OMEN_DEXTRAL_ERASURE_CHAOS',
    labelZh: '右旋抹除之兆 + 混沌石',
    labelEn: 'Omen of Dextral Erasure',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [右旋抹除之兆] 後點 [混沌石]，僅移除 1 條未鎖定後綴再隨機補回 1 條詞綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_dextral_erasure, CURRENCY_ICON_PATHS.chaos],
  },
  OMEN_WHITTLING_CHAOS: {
    key: 'OMEN_WHITTLING_CHAOS',
    labelZh: '削切之兆 + 混沌石',
    labelEn: 'Omen of Whittling',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [削切之兆] 後點 [混沌石]，強制洗掉需求等級最低的未鎖定雜詞再補回 1 條新詞。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_whittling, CURRENCY_ICON_PATHS.chaos],
  },
  ANNUL: {
    key: 'ANNUL',
    labelZh: '無效石（隨機移除 1 詞）',
    labelEn: 'Orb of Annulment',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '使用 [無效石] 隨機移除 1 條未鎖定詞綴，用來騰出需要的詞綴空位。',
    iconPaths: [CURRENCY_ICON_PATHS.annul],
  },
  OMEN_SINISTRAL_ANNUL: {
    key: 'OMEN_SINISTRAL_ANNUL',
    labelZh: '左旋廢止之兆 + 無效石',
    labelEn: 'Omen of Sinistral Annulment',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [左旋廢止之兆] 後點 [無效石]，保證只移除 1 條未鎖定前綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_sinistral_annul, CURRENCY_ICON_PATHS.annul],
  },
  OMEN_DEXTRAL_ANNUL: {
    key: 'OMEN_DEXTRAL_ANNUL',
    labelZh: '右旋廢止之兆 + 無效石',
    labelEn: 'Omen of Dextral Annulment',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '啟動 [右旋廢止之兆] 後點 [無效石]，保證只移除 1 條未鎖定後綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_dextral_annul, CURRENCY_ICON_PATHS.annul],
  },
  OMEN_LIGHT_ANNUL: {
    key: 'OMEN_LIGHT_ANNUL',
    labelZh: '光明之兆（移除深淵詞）',
    labelEn: 'Omen of Light',
    category: 'desecrate',
    mechanism: 'desecration',
    ruleSummary: '啟動 [光明之兆] 搭配 [無效石]，精準移除裝備上的未鎖定深淵詞綴，不傷其他詞綴。',
    iconPaths: [CURRENCY_ICON_PATHS.omen_light, CURRENCY_ICON_PATHS.annul],
  },
  FRACTURE: {
    key: 'FRACTURE',
    labelZh: '破裂石（永久鎖定 1 詞）',
    labelEn: 'Fracturing Orb',
    category: 'fracture',
    mechanism: 'fracture',
    ruleSummary: '使用 [破裂石] 隨機永久鎖定 1 條詞綴，!若鎖到無用雜詞建議直接換新底子!。',
    iconPaths: [CURRENCY_ICON_PATHS.fracture],
  },
};

const TIER_PREFIX_ZH: Readonly<Record<CurrencyTier, string>> = {
  normal: '',
  greater: '高階',
  perfect: '完美',
};

const TIER_PREFIX_EN: Readonly<Record<CurrencyTier, string>> = {
  normal: '',
  greater: 'Greater ',
  perfect: 'Perfect ',
};

const ORB_BASE_ZH: Readonly<Record<OrbFamily, string>> = {
  transmute: '蛻變石',
  augment: '增幅石',
  regal: '富豪石',
  exalt: '崇高石',
  chaos: '混沌石',
};

function withTierMeta(
  actionName: string,
  base: ActionMeta,
  tier: CurrencyTier,
  family: OrbFamily
): ActionMeta {
  const minModLevel = ORB_MIN_MOD_LEVEL[family][tier];
  if (tier === 'normal') {
    return { ...base, key: actionName, orbTier: tier, minModLevel };
  }
  const orbPlain = ORB_BASE_ZH[family];
  const orbTiered = `${TIER_PREFIX_ZH[tier]}${orbPlain}`;
  const labelZh = base.labelZh.replace(orbPlain, orbTiered);
  const labelEn = `${TIER_PREFIX_EN[tier]}${base.labelEn}`;
  const ruleSummary = `${base.ruleSummary.replace(`[${orbPlain}]`, `[${orbTiered}]`)}（詞綴等級 ≥ ${minModLevel}）`;
  return {
    ...base,
    key: actionName,
    labelZh,
    labelEn,
    ruleSummary,
    orbTier: tier,
    minModLevel,
  };
}

export function describeAction(
  actionName: string,
  targetLabels: readonly string[],
  targetEssenceNames?: readonly (string | null)[],
  abyssBone: AbyssBoneSpec = ABYSS_BONES.jawbone
): ActionMeta {
  const parsed = parseTieredAction(actionName);
  const staticHit = STATIC_ACTIONS[parsed.baseKey];
  if (staticHit) {
    if (parsed.family) {
      return withTierMeta(actionName, staticHit, parsed.tier, parsed.family);
    }
    return staticHit;
  }

  const [prefix, idxStr] = actionName.split(':');
  const idx = Number(idxStr);
  const tLabel = targetLabels[idx] ?? `目標 #${idxStr}`;
  const essName = targetEssenceNames?.[idx] ?? null;
  const essNameZh = getEssenceNameZh(essName);
  const essIcon = getEssenceIconPath(essName);

  if (prefix === 'ESSENCE_REGAL') {
    return {
      key: actionName,
      labelZh: `${essNameZh}（點黃）`,
      labelEn: `Essence → Rare (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `以 [${essNameZh}] 將魔法裝備升級為稀有，必定獲得 {${tLabel}}。`,
      iconPaths: [essIcon],
    };
  }
  if (prefix === 'ESSENCE_PERFECT') {
    return {
      key: actionName,
      labelZh: essNameZh,
      labelEn: `Perfect Essence (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `對稀有裝備使用 [${essNameZh}]，隨機移除 1 條未鎖定詞綴並必定獲得 {${tLabel}}。`,
      iconPaths: [essIcon],
    };
  }
  if (prefix === 'ESSENCE_SINISTRAL_CRYST') {
    return {
      key: actionName,
      labelZh: `左旋結晶之兆 + ${essNameZh}`,
      labelEn: `Sinistral Crystallisation (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `啟動 [左旋結晶之兆] 並使用 [${essNameZh}]，移除 1 條未鎖定前綴並必定注入 {${tLabel}}。`,
      iconPaths: [CURRENCY_ICON_PATHS.omen_sinistral_cryst, essIcon],
    };
  }
  if (prefix === 'ESSENCE_DEXTRAL_CRYST') {
    return {
      key: actionName,
      labelZh: `右旋結晶之兆 + ${essNameZh}`,
      labelEn: `Dextral Crystallisation (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `啟動 [右旋結晶之兆] 並使用 [${essNameZh}]，移除 1 條未鎖定後綴並必定注入 {${tLabel}}。`,
      iconPaths: [CURRENCY_ICON_PATHS.omen_dextral_cryst, essIcon],
    };
  }
  if (prefix === 'DESECRATE_SINISTRAL') {
    return {
      key: actionName,
      labelZh: `${abyssBone.nameZh}（深淵前綴）`,
      labelEn: `Sinistral Desecration (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `使用 [${abyssBone.nameZh}] 注入深淵前綴，三選一揭示尋找 {${tLabel}}。`,
      iconPaths: [abyssBone.iconPath],
    };
  }
  if (prefix === 'DESECRATE_SINISTRAL_ECHOES') {
    return {
      key: actionName,
      labelZh: `深淵迴響之兆 + ${abyssBone.nameZh}`,
      labelEn: `Desecrate + Abyssal Echoes (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `搭配 [深淵迴響之兆] 與 [${abyssBone.nameZh}] 進行 2 次三選一揭示前綴，鎖定 {${tLabel}}。`,
      iconPaths: [CURRENCY_ICON_PATHS.omen_abyssal_echoes, abyssBone.iconPath],
    };
  }
  if (prefix === 'DESECRATE_DEXTRAL') {
    return {
      key: actionName,
      labelZh: `${abyssBone.nameZh}（深淵後綴）`,
      labelEn: `Dextral Desecration (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `使用 [${abyssBone.nameZh}] 注入深淵後綴，三選一揭示尋找 {${tLabel}}。`,
      iconPaths: [abyssBone.iconPath],
    };
  }
  if (prefix === 'DESECRATE_DEXTRAL_ECHOES') {
    return {
      key: actionName,
      labelZh: `深淵迴響之兆 + ${abyssBone.nameZh}`,
      labelEn: `Desecrate + Abyssal Echoes (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `搭配 [深淵迴響之兆] 與 [${abyssBone.nameZh}] 進行 2 次三選一揭示後綴，鎖定 {${tLabel}}。`,
      iconPaths: [CURRENCY_ICON_PATHS.omen_abyssal_echoes, abyssBone.iconPath],
    };
  }

  return {
    key: actionName,
    labelZh: actionName,
    labelEn: actionName,
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '執行對應做裝步驟。',
    iconPaths: [],
  };
}
