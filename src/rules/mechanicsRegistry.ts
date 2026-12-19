import type { AffixSide, EssenceOption, MechanismId } from '../data/types';

export type ActionCategory = 'core' | 'essence' | 'omen' | 'fracture' | 'desecrate' | 'restart';

export interface ActionMeta {
  readonly key: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly category: ActionCategory;
  readonly mechanism: MechanismId | 'system';
  readonly ruleSummary: string;
}

export const MECHANISM_LABELS: Readonly<Record<MechanismId, { label: string; desc: string }>> = {
  core_orbs: { label: '基礎通貨', desc: 'Transmute / Augment / Regal / Exalt / Chaos (1換1) / Annul' },
  essences: { label: '精髓 Essence', desc: 'Greater/Perfect Essence 搭配 Crystallisation 預兆定向覆寫' },
  omens: { label: '預兆 Omen', desc: 'Sinistral/Dextral Exalt、Erasure、Annul 與 Whittling' },
  fracture: { label: '破裂 Fracture', desc: 'Fracturing Orb 鎖定 1 條詞綴（4 詞以上稀有裝可用）' },
  desecration: { label: '深淵 Desecration', desc: '深淵骨材 + Abyssal Echoes 重抽揭示 + Omen of Light 移除' },
};

/**
 * Declarative mapping from PoE2 weapon Essences to target mod groups.
 * Tagged as `declarative_rule` because RePoE PoE2 does not export Essence->Mod bindings.
 */
export const WEAPON_ESSENCE_TABLE: readonly EssenceOption[] = [
  { name: 'Perfect Essence of Abrasion', tier: 'perfect', targetGroup: 'PhysicalDamage', side: 'P', minReq: 65 },
  { name: 'Perfect Essence of Flames', tier: 'perfect', targetGroup: 'FireDamage', side: 'P', minReq: 65 },
  { name: 'Perfect Essence of Ice', tier: 'perfect', targetGroup: 'ColdDamage', side: 'P', minReq: 65 },
  { name: 'Perfect Essence of Electricity', tier: 'perfect', targetGroup: 'LightningDamage', side: 'P', minReq: 65 },
  { name: 'Perfect Essence of Haste', tier: 'perfect', targetGroup: 'IncreasedAttackSpeed', side: 'S', minReq: 30 },
  { name: 'Perfect Essence of Sorcery', tier: 'perfect', targetGroup: 'IncreasedCastSpeed', side: 'S', minReq: 65 },
  { name: 'Perfect Essence of Seeking', tier: 'perfect', targetGroup: 'CriticalStrikeChanceIncrease', side: 'S', minReq: 55 },
  { name: 'Perfect Essence of Battle', tier: 'perfect', targetGroup: 'CriticalStrikeMultiplier', side: 'S', minReq: 55 },
];

export function findEssenceForTarget(
  group: string,
  side: AffixSide,
  explicitName?: string | null
): EssenceOption | null {
  if (explicitName === null) return null;
  if (explicitName) {
    const byName = WEAPON_ESSENCE_TABLE.find((e) => e.name === explicitName && e.targetGroup === group);
    if (byName) return byName;
  }
  return WEAPON_ESSENCE_TABLE.find((e) => e.targetGroup === group && e.side === side) ?? null;
}

const STATIC_ACTIONS: Readonly<Record<string, ActionMeta>> = {
  GOAL: {
    key: 'GOAL',
    labelZh: '目標達成',
    labelEn: 'Goal Reached',
    category: 'core',
    mechanism: 'system',
    ruleSummary: '裝備已同時滿足所有指定目標詞綴群組與階級條件。',
  },
  RESTART: {
    key: 'RESTART',
    labelZh: '放棄並換新基底',
    labelEn: 'Restart Base',
    category: 'restart',
    mechanism: 'system',
    ruleSummary: '當前裝備已破裂歪掉或繼續補救的期望步數高於從頭製作，直接換新白底重來。',
  },
  NEW_BASE_TRANSMUTE: {
    key: 'NEW_BASE_TRANSMUTE',
    labelZh: '蛻變石（白→藍 1 詞）',
    labelEn: 'Orb of Transmutation',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對普通基底使用蛻變石，升級為魔法裝備並隨機附加 1 條前綴或後綴（50/50）。',
  },
  AUGMENT: {
    key: 'AUGMENT',
    labelZh: '增幅石（補另一側）',
    labelEn: 'Orb of Augmentation',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對僅有 1 條詞綴的魔法裝備補上另一側的隨機詞綴，達成 1P+1S。',
  },
  REGAL: {
    key: 'REGAL',
    labelZh: '富豪石（藍→黃 +1 詞）',
    labelEn: 'Regal Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '將魔法裝備升級為稀有裝備，並依空位與詞綴群組互斥隨機附加 1 條詞綴。',
  },
  EXALT: {
    key: 'EXALT',
    labelZh: '崇高石（+1 詞）',
    labelEn: 'Exalted Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '對未滿 6 詞的稀有裝備隨機附加 1 條前綴或後綴（雙側皆有空位時 50/50）。',
  },
  OMEN_SINISTRAL_EXALT: {
    key: 'OMEN_SINISTRAL_EXALT',
    labelZh: '左崇高預兆 + 崇高石',
    labelEn: 'Omen of Sinistral Exaltation',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '保證下一次崇高石只附加前綴（Prefix），需前綴少於 3 條。',
  },
  OMEN_DEXTRAL_EXALT: {
    key: 'OMEN_DEXTRAL_EXALT',
    labelZh: '右崇高預兆 + 崇高石',
    labelEn: 'Omen of Dextral Exaltation',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '保證下一次崇高石只附加後綴（Suffix），需後綴少於 3 條。',
  },
  CHAOS: {
    key: 'CHAOS',
    labelZh: '混沌石（1 換 1）',
    labelEn: 'Chaos Orb',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: 'PoE2 混沌石會隨機移除 1 條未破裂詞綴，再隨機補上 1 條符合空位的新詞綴。',
  },
  OMEN_SINISTRAL_ERASURE_CHAOS: {
    key: 'OMEN_SINISTRAL_ERASURE_CHAOS',
    labelZh: '左抹除預兆 + 混沌石',
    labelEn: 'Omen of Sinistral Erasure',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '混沌石僅移除 1 條未破裂前綴，再隨機附加 1 條新詞綴（符合 3P/3S 上限）。',
  },
  OMEN_DEXTRAL_ERASURE_CHAOS: {
    key: 'OMEN_DEXTRAL_ERASURE_CHAOS',
    labelZh: '右抹除預兆 + 混沌石',
    labelEn: 'Omen of Dextral Erasure',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '混沌石僅移除 1 條未破裂後綴，再隨機附加 1 條新詞綴（符合 3P/3S 上限）。',
  },
  OMEN_WHITTLING_CHAOS: {
    key: 'OMEN_WHITTLING_CHAOS',
    labelZh: '削切預兆 + 混沌石',
    labelEn: 'Omen of Whittling',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '混沌石強制移除需求等級（required_level）最低的未破裂詞綴，再隨機補上 1 條新詞綴。',
  },
  ANNUL: {
    key: 'ANNUL',
    labelZh: '無效石（移除 1 詞）',
    labelEn: 'Orb of Annulment',
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '隨機移除 1 條未破裂詞綴，用來騰出指定側的詞綴空位。',
  },
  OMEN_SINISTRAL_ANNUL: {
    key: 'OMEN_SINISTRAL_ANNUL',
    labelZh: '左無效預兆 + 無效石',
    labelEn: 'Omen of Sinistral Annulment',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '保證無效石只移除 1 條未破裂前綴。',
  },
  OMEN_DEXTRAL_ANNUL: {
    key: 'OMEN_DEXTRAL_ANNUL',
    labelZh: '右無效預兆 + 無效石',
    labelEn: 'Omen of Dextral Annulment',
    category: 'omen',
    mechanism: 'omens',
    ruleSummary: '保證無效石只移除 1 條未破裂後綴。',
  },
  OMEN_LIGHT_ANNUL: {
    key: 'OMEN_LIGHT_ANNUL',
    labelZh: '光明預兆（清除深淵詞）',
    labelEn: 'Omen of Light',
    category: 'desecrate',
    mechanism: 'desecration',
    ruleSummary: '精準移除裝備上唯一的未破裂深淵詞綴（Desecrated），不會誤傷其他詞綴。',
  },
  FRACTURE: {
    key: 'FRACTURE',
    labelZh: '破裂石（鎖定 1 詞）',
    labelEn: 'Fracturing Orb',
    category: 'fracture',
    mechanism: 'fracture',
    ruleSummary: '對至少 4 詞且尚未破裂的稀有裝備施放，隨機永久鎖定 1 條詞綴（1/N），後續不受混沌、無效與精髓影響。',
  },
};

export function describeAction(actionName: string, targetLabels: readonly string[]): ActionMeta {
  const staticHit = STATIC_ACTIONS[actionName];
  if (staticHit) return staticHit;

  const [prefix, idxStr] = actionName.split(':');
  const tLabel = targetLabels[Number(idxStr)] ?? `目標#${idxStr}`;

  if (prefix === 'ESSENCE_REGAL') {
    return {
      key: actionName,
      labelZh: `精髓點黃：${tLabel}`,
      labelEn: `Essence → Rare (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `將魔法裝備升級為稀有裝備，必定附加目標詞綴「${tLabel}」。`,
    };
  }
  if (prefix === 'ESSENCE_SINISTRAL_CRYST') {
    return {
      key: actionName,
      labelZh: `左結晶預兆 + 精髓：${tLabel}`,
      labelEn: `Sinistral Crystallisation (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `強制移除 1 條未破裂前綴，並保證注入目標詞綴「${tLabel}」。`,
    };
  }
  if (prefix === 'ESSENCE_DEXTRAL_CRYST') {
    return {
      key: actionName,
      labelZh: `右結晶預兆 + 精髓：${tLabel}`,
      labelEn: `Dextral Crystallisation (${tLabel})`,
      category: 'essence',
      mechanism: 'essences',
      ruleSummary: `強制移除 1 條未破裂後綴，並保證注入目標詞綴「${tLabel}」。`,
    };
  }
  if (prefix === 'DESECRATE_SINISTRAL') {
    return {
      key: actionName,
      labelZh: `深淵前綴揭示：${tLabel}`,
      labelEn: `Sinistral Desecration (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `注入深淵前綴並於靈魂之井三選一揭示（不放回），命中「${tLabel}」即選取。`,
    };
  }
  if (prefix === 'DESECRATE_SINISTRAL_ECHOES') {
    return {
      key: actionName,
      labelZh: `深淵前綴 + 回音重抽：${tLabel}`,
      labelEn: `Desecrate + Abyssal Echoes (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `搭配深淵回音預兆進行 2 次三選一揭示（共 6 抽不放回），大幅提高命中「${tLabel}」機率。`,
    };
  }
  if (prefix === 'DESECRATE_DEXTRAL') {
    return {
      key: actionName,
      labelZh: `深淵後綴揭示：${tLabel}`,
      labelEn: `Dextral Desecration (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `注入深淵後綴並於靈魂之井三選一揭示（不放回），命中「${tLabel}」即選取。`,
    };
  }
  if (prefix === 'DESECRATE_DEXTRAL_ECHOES') {
    return {
      key: actionName,
      labelZh: `深淵後綴 + 回音重抽：${tLabel}`,
      labelEn: `Desecrate + Abyssal Echoes (${tLabel})`,
      category: 'desecrate',
      mechanism: 'desecration',
      ruleSummary: `搭配深淵回音預兆進行 2 次三選一揭示（共 6 抽不放回），大幅提高命中「${tLabel}」機率。`,
    };
  }

  return {
    key: actionName,
    labelZh: actionName,
    labelEn: actionName,
    category: 'core',
    mechanism: 'core_orbs',
    ruleSummary: '自訂做裝動作。',
  };
}
