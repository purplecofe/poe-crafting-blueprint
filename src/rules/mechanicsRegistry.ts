import { CURRENCY_ICON_PATHS as ICON } from '../data/assets';
import { essenceGrantFor, perfectEssenceModId, WEAPON_ESSENCES } from '../data/essences';
import {
  ABYSS_BONES,
  BLOODVIALS,
  FORGEMARK_FAMILIES,
  getItemProfile,
  ORB_MIN_MOD_LEVEL,
  type AbyssBoneSpec,
  type CraftingRuneMeta,
  type CurrencyMeta,
  type CurrencyTier,
  type EssenceOption,
  type MechanismId,
  type OrbFamily,
  type PriceBook,
  type WeaponDataset,
} from '../data/types';

/** Every action a route can show: its name without the orb tier or target index. */
export const STEP_IDS = [
  'NEW_BASE_TRANSMUTE',
  'NEW_MAGIC_BASE',
  'AUGMENT',
  'REGAL',
  'EXALT',
  'OMEN_SINISTRAL_EXALT',
  'OMEN_DEXTRAL_EXALT',
  'OMEN_GREATER_EXALT',
  'OMEN_SINISTRAL_GREATER_EXALT',
  'OMEN_DEXTRAL_GREATER_EXALT',
  'CHAOS',
  'OMEN_SINISTRAL_ERASURE_CHAOS',
  'OMEN_DEXTRAL_ERASURE_CHAOS',
  'OMEN_WHITTLING_CHAOS',
  'ANNUL',
  'OMEN_SINISTRAL_ANNUL',
  'OMEN_DEXTRAL_ANNUL',
  'OMEN_LIGHT_ANNUL',
  'FRACTURE',
  'FORGEMARK_P',
  'FORGEMARK_S',
  'BLOODMARK',
  'ESSENCE_REGAL',
  'ESSENCE_PERFECT',
  'ESSENCE_SINISTRAL_CRYST',
  'ESSENCE_DEXTRAL_CRYST',
  'DESECRATE_SINISTRAL',
  'DESECRATE_DEXTRAL',
  'DESECRATE_SINISTRAL_ECHOES',
  'DESECRATE_DEXTRAL_ECHOES',
  'DESECRATE_SINISTRAL_LICH',
  'DESECRATE_DEXTRAL_LICH',
  'DESECRATE_SINISTRAL_LICH_ECHOES',
  'DESECRATE_DEXTRAL_LICH_ECHOES',
] as const;
export type StepId = (typeof STEP_IDS)[number];

/** `ESSENCE_REGAL:2` acts on target 2; `:extra` / `:extra2` act on asymmetric pool members. */
export type TargetedAction = StepId | `${StepId}:${number}` | `${StepId}:${number}:extra` | `${StepId}:${number}:extra2`;

export interface ActionMeta {
  readonly key: string;
  readonly labelZh: string;
  readonly ruleSummary: string;
}

export const TIERED_ACTION_BASES = {
  NEW_BASE_TRANSMUTE: 'transmute',
  AUGMENT: 'augment',
  REGAL: 'regal',
  EXALT: 'exalt',
  OMEN_SINISTRAL_EXALT: 'exalt',
  OMEN_DEXTRAL_EXALT: 'exalt',
  OMEN_GREATER_EXALT: 'exalt',
  OMEN_SINISTRAL_GREATER_EXALT: 'exalt',
  OMEN_DEXTRAL_GREATER_EXALT: 'exalt',
  CHAOS: 'chaos',
  OMEN_SINISTRAL_ERASURE_CHAOS: 'chaos',
  OMEN_DEXTRAL_ERASURE_CHAOS: 'chaos',
  OMEN_WHITTLING_CHAOS: 'chaos',
  FORGEMARK_P: 'forgemark',
  FORGEMARK_S: 'forgemark',
} as const satisfies Partial<Record<StepId, OrbFamily>>;
export type TieredStep = keyof typeof TIERED_ACTION_BASES;
const isTiered = (step: string): step is TieredStep => Object.hasOwn(TIERED_ACTION_BASES, step);

export function tieredActionKey(baseKey: string, tier: CurrencyTier): string {
  if (tier === 'normal') return baseKey;
  return `${baseKey}_${tier.toUpperCase()}`;
}

/** Split an action name into its step, orb tier, target index (-1 without a target), and optional `:extra` / `:extra2` slot. */
export function parseAction(actionName: string): {
  baseKey: string;
  targetIdx: number;
  extra: boolean;
  extraSlot: 0 | 1 | 2;
  tier: CurrencyTier;
  family: OrbFamily | null;
  minModLevel: number;
} {
  const [head, idx, tag] = actionName.split(':');
  const targetIdx = Number(idx ?? -1);
  const extraSlot: 0 | 1 | 2 = tag === 'extra2' ? 2 : tag === 'extra' ? 1 : 0;
  const extra = extraSlot !== 0;
  // Only orbs come in tiers: the PERFECT in ESSENCE_PERFECT is part of the step's name.
  const suffix = /_(GREATER|PERFECT)$/.exec(head);
  const untiered = suffix ? head.slice(0, suffix.index) : head;
  if (!isTiered(untiered)) return { baseKey: head, targetIdx, extra, extraSlot, tier: 'normal', family: null, minModLevel: 1 };
  const tier: CurrencyTier = !suffix ? 'normal' : suffix[1] === 'PERFECT' ? 'perfect' : 'greater';
  const family = TIERED_ACTION_BASES[untiered];
  return { baseKey: untiered, targetIdx, extra, extraSlot, tier, family, minModLevel: ORB_MIN_MOD_LEVEL[family][tier] };
}

const RES_ELE_ZH: Readonly<Record<string, string>> = {
  FireResistance: '火',
  ColdResistance: '冰',
  LightningResistance: '電',
};
const RES_ELE_EN: Readonly<Record<string, string>> = {
  FireResistance: 'Fire',
  ColdResistance: 'Cold',
  LightningResistance: 'Lightning',
};

export function poolEssenceName(
  tier: EssenceOption['tier'],
  locale: 'zh' | 'en',
  groups: readonly string[] = ['FireResistance', 'ColdResistance', 'LightningResistance']
): string {
  const listZh = groups.map((g) => RES_ELE_ZH[g] ?? g).join('/');
  const listEn = groups.map((g) => RES_ELE_EN[g] ?? g).join('/');
  if (locale === 'zh') {
    if (tier === 'greater') return `未持有的高階${listZh}精髓任選一顆`;
    if (tier === 'lesser') return `未持有的低階${listZh}精髓任選一顆`;
    return `未持有的${listZh}精髓任選一顆`;
  }
  if (tier === 'greater') return `Any unheld Greater ${listEn} Res Essence`;
  if (tier === 'lesser') return `Any unheld Lesser ${listEn} Res Essence`;
  return `Any unheld ${listEn} Res Essence`;
}

export function getEssenceNameZh(name?: string | null): string {
  if (!name) return '精髓';
  return WEAPON_ESSENCES.find((e) => e.name === name)?.nameZh ?? name;
}

export type CurrencyGroupId = 'orbs' | Exclude<MechanismId, 'fracture'>;
export const CURRENCY_GROUP_ORDER: readonly CurrencyGroupId[] = ['orbs', 'omens', 'essences', 'desecration', 'forgemark', 'bloodmark'];
export const ESSENCE_TIER_ORDER = ['lesser', 'normal', 'greater', 'perfect'] as const;
export type EssenceTier = (typeof ESSENCE_TIER_ORDER)[number];

export interface CurrencyToggleItem {
  readonly id: string;
  readonly group: CurrencyGroupId;
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  readonly essenceTier?: EssenceTier;
}

export const essenceTierToggleId = (tier: EssenceTier) => `essence_${tier}` as const;
export const abyssBoneToggleId = (boneId: AbyssBoneSpec['id']) => `bone_${boneId}`;
/** Forgemarks and Bloodvials are told apart by name: `Crimson Iron` is `crimson_iron`. */
export const markToggleId = (mark: { readonly name: string }) => mark.name.toLowerCase().replace(/\W+/g, '_');

const markToggle = (
  group: 'forgemark' | 'bloodmark',
  mark: { readonly name: string; readonly nameZh: string; readonly iconPath: string }
): CurrencyToggleItem => ({ id: markToggleId(mark), group, name: mark.name, nameZh: mark.nameZh, iconPath: mark.iconPath });

/** Every currency the player can turn off on its own. The ids are part of shared links, so they must not change. */
export const CURRENCY_TOGGLES: readonly CurrencyToggleItem[] = [
  { id: 'transmute', group: 'orbs', name: 'Orb of Transmutation', nameZh: '蛻變石', iconPath: ICON.transmute },
  { id: 'augment', group: 'orbs', name: 'Orb of Augmentation', nameZh: '增幅石', iconPath: ICON.augment },
  { id: 'regal', group: 'orbs', name: 'Regal Orb', nameZh: '富豪石', iconPath: ICON.regal },
  { id: 'exalt', group: 'orbs', name: 'Exalted Orb', nameZh: '崇高石', iconPath: ICON.exalt },
  { id: 'chaos', group: 'orbs', name: 'Chaos Orb', nameZh: '混沌石', iconPath: ICON.chaos },
  { id: 'annul', group: 'orbs', name: 'Orb of Annulment', nameZh: '無效石', iconPath: ICON.annul },
  { id: 'fracture', group: 'orbs', name: 'Fracturing Orb', nameZh: '破裂石', iconPath: ICON.fracture },
  { id: 'omen_greater_exalt', group: 'omens', name: 'Omen of Greater Exaltation', nameZh: '大幅提升之兆', iconPath: ICON.omen_greater_exalt },
  { id: 'omen_sinistral_exalt', group: 'omens', name: 'Omen of Sinistral Exaltation', nameZh: '左旋提升之兆', iconPath: ICON.omen_sinistral_exalt },
  { id: 'omen_dextral_exalt', group: 'omens', name: 'Omen of Dextral Exaltation', nameZh: '右旋提升之兆', iconPath: ICON.omen_dextral_exalt },
  { id: 'omen_whittling', group: 'omens', name: 'Omen of Whittling', nameZh: '削切之兆', iconPath: ICON.omen_whittling },
  { id: 'omen_sinistral_erasure', group: 'omens', name: 'Omen of Sinistral Erasure', nameZh: '左旋抹除之兆', iconPath: ICON.omen_sinistral_erasure },
  { id: 'omen_dextral_erasure', group: 'omens', name: 'Omen of Dextral Erasure', nameZh: '右旋抹除之兆', iconPath: ICON.omen_dextral_erasure },
  { id: 'omen_sinistral_annul', group: 'omens', name: 'Omen of Sinistral Annulment', nameZh: '左旋廢止之兆', iconPath: ICON.omen_sinistral_annul },
  { id: 'omen_dextral_annul', group: 'omens', name: 'Omen of Dextral Annulment', nameZh: '右旋廢止之兆', iconPath: ICON.omen_dextral_annul },
  { id: 'omen_light', group: 'omens', name: 'Omen of Light', nameZh: '光明之兆', iconPath: ICON.omen_light },
  { id: 'omen_sinistral_cryst', group: 'omens', name: 'Omen of Sinistral Crystallisation', nameZh: '左旋結晶之兆', iconPath: ICON.omen_sinistral_cryst },
  { id: 'omen_dextral_cryst', group: 'omens', name: 'Omen of Dextral Crystallisation', nameZh: '右旋結晶之兆', iconPath: ICON.omen_dextral_cryst },
  { id: 'omen_sinistral_necromancy', group: 'omens', name: 'Omen of Sinistral Necromancy', nameZh: '左旋死靈術之兆', iconPath: ICON.omen_sinistral_necromancy },
  { id: 'omen_dextral_necromancy', group: 'omens', name: 'Omen of Dextral Necromancy', nameZh: '右旋死靈術之兆', iconPath: ICON.omen_dextral_necromancy },
  { id: 'omen_abyssal_echoes', group: 'omens', name: 'Omen of Abyssal Echoes', nameZh: '深淵迴響之兆', iconPath: ICON.omen_abyssal_echoes },
  { id: 'omen_sovereign', group: 'omens', name: 'Omen of the Sovereign', nameZh: '領主之兆', iconPath: ICON.omen_sovereign },
  { id: 'omen_liege', group: 'omens', name: 'Omen of the Liege', nameZh: '諸侯之兆', iconPath: ICON.omen_liege },
  { id: 'omen_blackblooded', group: 'omens', name: 'Omen of the Blackblooded', nameZh: '黑血者之兆', iconPath: ICON.omen_blackblooded },
  { id: 'essence_lesser', group: 'essences', name: 'Lesser Essences', nameZh: '低階精髓', iconPath: 'Art/2DItems/Currency/Essence/SpeedEssenceLesser.webp', essenceTier: 'lesser' },
  { id: 'essence_normal', group: 'essences', name: 'Regular Essences', nameZh: '一般精髓', iconPath: 'Art/2DItems/Currency/Essence/SpeedEssence.webp', essenceTier: 'normal' },
  { id: 'essence_greater', group: 'essences', name: 'Greater Essences', nameZh: '高階精髓', iconPath: 'Art/2DItems/Currency/Essence/GreaterSpeedEssence.webp', essenceTier: 'greater' },
  { id: 'essence_perfect', group: 'essences', name: 'Perfect Essences', nameZh: '完美精髓', iconPath: 'Art/2DItems/Currency/Essence/SpeedEssencePerfect.webp', essenceTier: 'perfect' },
  ...(['jawbone', 'rib', 'collarbone', 'cranium'] as const).map((b): CurrencyToggleItem => ({
    id: abyssBoneToggleId(b),
    group: 'desecration',
    name: ABYSS_BONES[b].name,
    nameZh: ABYSS_BONES[b].nameZh,
    iconPath: ABYSS_BONES[b].iconPath,
  })),
  ...Object.values(FORGEMARK_FAMILIES)
    .flatMap((family) => Object.values(family))
    .filter((mark) => mark !== undefined)
    .map((mark) => markToggle('forgemark', mark)),
  ...Object.values(BLOODVIALS).map((vial) => markToggle('bloodmark', vial)),
];

export const CURRENCY_TOGGLE_BY_ID: ReadonlyMap<string, CurrencyToggleItem> = new Map(
  CURRENCY_TOGGLES.map((item) => [item.id, item])
);

export const CURRENCY_ITEMS_BY_GROUP: Readonly<Record<CurrencyGroupId, readonly CurrencyToggleItem[]>> = {
  orbs: CURRENCY_TOGGLES.filter((i) => i.group === 'orbs'),
  omens: CURRENCY_TOGGLES.filter((i) => i.group === 'omens'),
  essences: CURRENCY_TOGGLES.filter((i) => i.group === 'essences'),
  desecration: CURRENCY_TOGGLES.filter((i) => i.group === 'desecration'),
  forgemark: CURRENCY_TOGGLES.filter((i) => i.group === 'forgemark'),
  bloodmark: CURRENCY_TOGGLES.filter((i) => i.group === 'bloodmark'),
};

export function offSetFromGoal(
  mechs: Readonly<Record<MechanismId, boolean>>,
  disabled?: readonly string[]
): Set<string> {
  const off = new Set<string>();
  if (!mechs.fracture) off.add('fracture');
  for (const m of ['essences', 'omens', 'desecration', 'forgemark', 'bloodmark'] as const) {
    if (!mechs[m]) {
      for (const item of CURRENCY_ITEMS_BY_GROUP[m]) off.add(item.id);
    }
  }
  if (disabled) {
    for (const id of disabled) {
      if (CURRENCY_TOGGLE_BY_ID.has(id)) off.add(id);
    }
  }
  return off;
}

export function disabledEssenceTiersFromOffSet(offSet: ReadonlySet<string>): Set<EssenceTier> {
  const tiers = new Set<EssenceTier>();
  for (const item of CURRENCY_ITEMS_BY_GROUP.essences) {
    if (item.essenceTier && offSet.has(item.id)) tiers.add(item.essenceTier);
  }
  return tiers;
}

export function normalizeOffSet(offSet: ReadonlySet<string>): {
  mechs: Record<MechanismId, boolean>;
  disabled?: string[];
} {
  const mechs: Record<MechanismId, boolean> = {
    essences: !CURRENCY_ITEMS_BY_GROUP.essences.every((i) => offSet.has(i.id)),
    omens: !CURRENCY_ITEMS_BY_GROUP.omens.every((i) => offSet.has(i.id)),
    fracture: !offSet.has('fracture'),
    desecration: !CURRENCY_ITEMS_BY_GROUP.desecration.every((i) => offSet.has(i.id)),
    forgemark: !CURRENCY_ITEMS_BY_GROUP.forgemark.every((i) => offSet.has(i.id)),
    bloodmark: !CURRENCY_ITEMS_BY_GROUP.bloodmark.every((i) => offSet.has(i.id)),
  };
  const disabled = CURRENCY_TOGGLES
    .filter((i) => offSet.has(i.id) && i.id !== 'fracture' && (i.group === 'orbs' || mechs[i.group]))
    .map((i) => i.id);
  return disabled.length > 0 ? { mechs, disabled } : { mechs };
}

/**
 * Strongest essence whose guaranteed modifier satisfies one of `acceptedModIds` on this weapon class,
 * or the cheapest qualifying one when `prices` is supplied for Cost Mode.
 * Accepted ids come from the item's own pool, so modifiers above its item level never match.
 */
export function findEssenceForMods(
  itemClass: string,
  acceptedModIds: ReadonlySet<string>,
  disabledEssenceTiers?: ReadonlySet<EssenceTier>,
  prices?: PriceBook
): EssenceOption | null {
  if (!getItemProfile(itemClass).allowEssences) return null;
  let best: { ess: EssenceOption; price: number } | null = null;
  for (const e of WEAPON_ESSENCES) {
    if (disabledEssenceTiers?.has(e.tier)) continue;
    const grant = essenceGrantFor(e, itemClass);
    if (!grant) continue;
    const ids = grant.modIds ?? (grant.modId ? [grant.modId] : [perfectEssenceModId(e)]);
    const matched = ids.find((id) => acceptedModIds.has(id));
    if (!matched) continue;
    const ess: EssenceOption = { name: e.name, tier: e.tier, modId: matched };
    if (!prices) return ess;
    const price = prices[e.name] ?? Infinity;
    if (!best || price < best.price) best = { ess, price };
  }
  return best?.ess ?? null;
}

export interface PriceableMaterial {
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
  readonly group: CurrencyGroupId | 'runes';
}

/** Single canonical list of every consumable currency and Warping Rune priced in Cost Mode. */
export function listPriceableMaterials(runes: readonly CraftingRuneMeta[]): readonly PriceableMaterial[] {
  const out: PriceableMaterial[] = [];
  const seen = new Set<string>();
  const push = (item: PriceableMaterial) => {
    if (seen.has(item.name)) return;
    seen.add(item.name);
    out.push(item);
  };
  for (const family of ['transmute', 'augment', 'regal', 'exalt', 'chaos'] as const) {
    for (const tier of ['normal', 'greater', 'perfect'] as const) {
      push({
        name: TIER_PREFIX_EN[tier] + ORB_BASE_EN[family],
        nameZh: TIER_PREFIX_ZH[tier] + ORB_BASE_ZH[family],
        iconPath: ICON[family],
        group: 'orbs',
      });
    }
  }
  push({ name: 'Orb of Annulment', nameZh: '無效石', iconPath: ICON.annul, group: 'orbs' });
  push({ name: 'Fracturing Orb', nameZh: '破裂石', iconPath: ICON.fracture, group: 'orbs' });
  for (const item of CURRENCY_ITEMS_BY_GROUP.omens) {
    push({ name: item.name, nameZh: item.nameZh, iconPath: item.iconPath, group: 'omens' });
  }
  for (const e of WEAPON_ESSENCES) {
    push({ name: e.name, nameZh: e.nameZh, iconPath: e.iconPath, group: 'essences' });
  }
  for (const bone of Object.values(ABYSS_BONES)) {
    push({ name: bone.name, nameZh: bone.nameZh, iconPath: bone.iconPath, group: 'desecration' });
  }
  for (const family of Object.values(FORGEMARK_FAMILIES)) {
    for (const spec of Object.values(family)) {
      if (spec) push({ name: spec.name, nameZh: spec.nameZh, iconPath: spec.iconPath, group: 'forgemark' });
    }
  }
  for (const vial of Object.values(BLOODVIALS)) {
    push({ name: vial.name, nameZh: vial.nameZh, iconPath: vial.iconPath, group: 'bloodmark' });
  }
  for (const rune of runes) {
    push({ name: rune.name, nameZh: rune.nameZh, iconPath: rune.iconPath, group: 'runes' });
  }
  return out;
}

/** A material of the game data. The groups priced in Cost Mode, and those no route uses. */
export type Material = Omit<PriceableMaterial, 'group'> & { readonly group: PriceableMaterial['group'] | 'catalysts' | 'emotions' | 'verisium' };

/** Every material in the game data, whether or not a route can use it. The ones a route can use come first in their group. */
export function listAllMaterials({ currencies: c, runes }: Pick<WeaponDataset, 'currencies' | 'runes'>): readonly Material[] {
  const known = listPriceableMaterials(runes);
  const seen = new Set(known.map((x) => x.name));
  const groups = {
    orbs: [...c.orbs, ...c.fracture], omens: c.omens, essences: c.essences, desecration: c.desecrate, forgemark: c.forgemark, bloodmark: c.bloodmark, runes,
    catalysts: c.catalysts, emotions: c.emotions, verisium: c.verisium,
  } satisfies Record<Material['group'], readonly CurrencyMeta[]>;
  return (Object.keys(groups) as (keyof typeof groups)[]).flatMap((group) => [
    ...known.filter((x) => x.group === group),
    ...groups[group].filter((x) => !seen.has(x.name)).map(({ name, nameZh, iconPath }) => ({ name, nameZh, iconPath, group })),
  ]);
}

const STATIC_ACTIONS: Readonly<Record<string, Omit<ActionMeta, 'key'>>> = {
  GOAL: {
    labelZh: '打造完成',
    ruleSummary: '裝備已同時滿足所有指定目標詞綴與階級條件。',
  },
  RESTART: {
    labelZh: '放棄並換新底子',
    ruleSummary: '當前狀態繼續補救成本高於從頭製作，建議直接換新的普通基底重來。',
  },
  NEW_BASE_TRANSMUTE: {
    labelZh: '蛻變石（白底 → 魔法 1 詞）',
    ruleSummary: '對普通基底使用 [蛻變石]，升級為魔法裝備並隨機獲得 1 條前綴或後綴。',
  },
  NEW_MAGIC_BASE: {
    labelZh: '換新藍底（取得隨機 2 詞藍裝）',
    ruleSummary: '取得一顆新的隨機魔法基底（依藍裝詞綴上限生成），計為 1 手。',
  },
  AUGMENT: {
    labelZh: '增幅石（補上另一側）',
    ruleSummary: '對只有 1 條詞綴的魔法裝備使用 [增幅石]，補上另一側的隨機詞綴，達成 1 前 1 後。',
  },
  REGAL: {
    labelZh: '富豪石（魔法 → 稀有）',
    ruleSummary: '使用 [富豪石] 將魔法裝備升級為稀有裝備，並依空位隨機附加 1 條新詞綴。',
  },
  EXALT: {
    labelZh: '崇高石（隨機 +1 詞）',
    ruleSummary: '對未滿 6 詞的稀有裝備使用 [崇高石]，隨機附加 1 條前綴或後綴。',
  },
  OMEN_SINISTRAL_EXALT: {
    labelZh: '左旋提升之兆 + 崇高石',
    ruleSummary: '啟動 [左旋提升之兆] 後點 [崇高石]，保證這次只附加前綴。',
  },
  OMEN_DEXTRAL_EXALT: {
    labelZh: '右旋提升之兆 + 崇高石',
    ruleSummary: '啟動 [右旋提升之兆] 後點 [崇高石]，保證這次只附加後綴。',
  },
  OMEN_GREATER_EXALT: {
    labelZh: '大幅提升之兆 + 崇高石',
    ruleSummary: '啟動 [大幅提升之兆] 後點 [崇高石]，一次隨機附加 2 條前綴或後綴。',
  },
  OMEN_SINISTRAL_GREATER_EXALT: {
    labelZh: '左旋＋大幅提升之兆 + 崇高石',
    ruleSummary: '同時啟動 [左旋提升之兆] 與 [大幅提升之兆] 後點 [崇高石]，保證一次附加 2 條前綴。',
  },
  OMEN_DEXTRAL_GREATER_EXALT: {
    labelZh: '右旋＋大幅提升之兆 + 崇高石',
    ruleSummary: '同時啟動 [右旋提升之兆] 與 [大幅提升之兆] 後點 [崇高石]，保證一次附加 2 條後綴。',
  },
  CHAOS: {
    labelZh: '混沌石（隨機 1 換 1）',
    ruleSummary: '使用 [混沌石] 隨機移除 1 條未鎖定詞綴，再隨機補上 1 條符合空位的新詞綴。',
  },
  OMEN_SINISTRAL_ERASURE_CHAOS: {
    labelZh: '左旋抹除之兆 + 混沌石',
    ruleSummary: '啟動 [左旋抹除之兆] 後點 [混沌石]，僅移除 1 條未鎖定前綴再隨機補回 1 條詞綴。',
  },
  OMEN_DEXTRAL_ERASURE_CHAOS: {
    labelZh: '右旋抹除之兆 + 混沌石',
    ruleSummary: '啟動 [右旋抹除之兆] 後點 [混沌石]，僅移除 1 條未鎖定後綴再隨機補回 1 條詞綴。',
  },
  OMEN_WHITTLING_CHAOS: {
    labelZh: '削切之兆 + 混沌石',
    ruleSummary: '啟動 [削切之兆] 後點 [混沌石]，強制洗掉需求等級最低的未鎖定雜詞再補回 1 條新詞。',
  },
  ANNUL: {
    labelZh: '無效石（隨機移除 1 詞）',
    ruleSummary: '使用 [無效石] 隨機移除 1 條未鎖定詞綴，用來騰出需要的詞綴空位。',
  },
  OMEN_SINISTRAL_ANNUL: {
    labelZh: '左旋廢止之兆 + 無效石',
    ruleSummary: '啟動 [左旋廢止之兆] 後點 [無效石]，保證只移除 1 條未鎖定前綴。',
  },
  OMEN_DEXTRAL_ANNUL: {
    labelZh: '右旋廢止之兆 + 無效石',
    ruleSummary: '啟動 [右旋廢止之兆] 後點 [無效石]，保證只移除 1 條未鎖定後綴。',
  },
  OMEN_LIGHT_ANNUL: {
    labelZh: '光明之兆（移除深淵詞）',
    ruleSummary: '啟動 [光明之兆] 搭配 [無效石]，精準移除裝備上的未鎖定深淵詞綴，不傷其他詞綴。',
  },
  FRACTURE: {
    labelZh: '破裂石（永久鎖定 1 詞）',
    ruleSummary: '使用 [破裂石] 隨機永久鎖定 1 條詞綴，!若鎖到無用雜詞建議直接換新底子!。',
  },
  FORGEMARK_P: {
    labelZh: '熔爐標記（重鑄並鎖定前綴）',
    ruleSummary: '犧牲 1 條未保留前綴雜詞，重鑄並永久鎖定 1 條新前綴（保留稀有度）。',
  },
  FORGEMARK_S: {
    labelZh: '熔爐標記（重鑄並鎖定後綴）',
    ruleSummary: '犧牲 1 條未保留後綴雜詞，重鑄並永久鎖定 1 條新後綴（保留稀有度）。',
  },
};

export const TIER_PREFIX_ZH: Readonly<Record<CurrencyTier, string>> = {
  normal: '',
  greater: '高階',
  perfect: '完美',
};

export const TIER_PREFIX_EN: Readonly<Record<CurrencyTier, string>> = {
  normal: '',
  greater: 'Greater ',
  perfect: 'Perfect ',
};

export const ORB_BASE_EN: Readonly<Record<OrbFamily, string>> = {
  transmute: 'Orb of Transmutation',
  augment: 'Orb of Augmentation',
  regal: 'Regal Orb',
  exalt: 'Exalted Orb',
  chaos: 'Chaos Orb',
  forgemark: 'Forgemark',
};

export const ORB_BASE_ZH: Readonly<Record<OrbFamily, string>> = {
  transmute: '蛻變石',
  augment: '增幅石',
  regal: '富豪石',
  exalt: '崇高石',
  chaos: '混沌石',
  forgemark: '熔爐標記',
};

function withTierMeta(
  actionName: string,
  base: Omit<ActionMeta, 'key'>,
  tier: CurrencyTier,
  family: OrbFamily
): ActionMeta {
  const minModLevel = ORB_MIN_MOD_LEVEL[family][tier];
  if (tier === 'normal') {
    return { ...base, key: actionName };
  }
  const orbPlain = ORB_BASE_ZH[family];
  const orbTiered = `${TIER_PREFIX_ZH[tier]}${orbPlain}`;
  const labelZh = base.labelZh.replace(orbPlain, orbTiered);
  const ruleSummary = `${base.ruleSummary.replace(`[${orbPlain}]`, `[${orbTiered}]`)}（詞綴等級 ≥ ${minModLevel}）`;
  return {
    key: actionName,
    labelZh,
    ruleSummary,
  };
}

export function describeAction(
  actionName: string,
  targetLabels: readonly string[],
  targetEssenceNames?: readonly (string | null)[],
  abyssBone: AbyssBoneSpec = ABYSS_BONES.jawbone
): ActionMeta {
  const parsed = parseAction(actionName);
  const { baseKey: step, targetIdx } = parsed;
  const staticHit = STATIC_ACTIONS[step];
  if (staticHit) {
    if (parsed.family) {
      return withTierMeta(actionName, staticHit, parsed.tier, parsed.family);
    }
    return { key: actionName, ...staticHit };
  }

  const tLabel = targetLabels[targetIdx] ?? `目標 #${targetIdx}`;
  const essName = targetEssenceNames?.[targetIdx] ?? null;
  const essNameZh = getEssenceNameZh(essName);

  if (step === 'BLOODMARK') {
    return {
      key: actionName,
      labelZh: `血瓶標記（鎖定後綴）`,
      ruleSummary: `犧牲 1 條未保留後綴雜詞，使用血瓶重鑄並永久鎖定 {${tLabel}}（保留稀有度）。`,
    };
  }
  if (step === 'ESSENCE_REGAL') {
    return {
      key: actionName,
      labelZh: `${essNameZh}（點黃）`,
      ruleSummary: `以 [${essNameZh}] 將魔法裝備升級為稀有，必定獲得 {${tLabel}}。`,
    };
  }
  if (step === 'ESSENCE_PERFECT') {
    return {
      key: actionName,
      labelZh: essNameZh,
      ruleSummary: `對稀有裝備使用 [${essNameZh}]，隨機移除 1 條未鎖定詞綴並必定獲得 {${tLabel}}。`,
    };
  }

  const [turn, sideZh] = step.includes('SINISTRAL') ? ['左旋', '前綴'] : ['右旋', '後綴'];
  if (step.endsWith('_CRYST')) {
    return {
      key: actionName,
      labelZh: `${turn}結晶之兆 + ${essNameZh}`,
      ruleSummary: `啟動 [${turn}結晶之兆] 並使用 [${essNameZh}]，移除 1 條未鎖定${sideZh}並必定注入 {${tLabel}}。`,
    };
  }
  if (step.startsWith('DESECRATE_')) {
    const bone = abyssBone.nameZh;
    const isLich = step.includes('_LICH');
    const isEcho = step.endsWith('_ECHOES');
    if (isLich) {
      return isEcho
        ? {
            key: actionName,
            labelZh: `氏族之兆 + 深淵迴響之兆 + ${bone}`,
            ruleSummary: `搭配氏族之兆、[深淵迴響之兆] 與 [${bone}] 進行 2 次三選一揭示${sideZh}，鎖定 {${tLabel}}。`,
          }
        : {
            key: actionName,
            labelZh: `氏族之兆 + ${bone}（深淵${sideZh}）`,
            ruleSummary: `搭配氏族之兆與 [${bone}] 揭示深淵${sideZh}（首項必出該氏族），鎖定 {${tLabel}}。`,
          };
    }
    return isEcho
      ? {
          key: actionName,
          labelZh: `深淵迴響之兆 + ${bone}`,
          ruleSummary: `搭配 [深淵迴響之兆] 與 [${bone}] 進行 2 次三選一揭示${sideZh}，鎖定 {${tLabel}}。`,
        }
      : {
          key: actionName,
          labelZh: `${bone}（深淵${sideZh}）`,
          ruleSummary: `使用 [${bone}] 注入深淵${sideZh}，三選一揭示尋找 {${tLabel}}。`,
        };
  }

  return {
    key: actionName,
    labelZh: actionName,
    ruleSummary: '執行對應做裝步驟。',
  };
}
