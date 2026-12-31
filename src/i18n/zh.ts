import type { AffixSide, CurrencyTier, DefenceArchetype, MacroCategory, MechanismId } from '../data/types';
import { DIVINE_PER_HOUR, SECONDS_PER_BASE, SECONDS_PER_USE, type PlanMode, type PricedMode } from '../data/effort';
import type { ErrorDetail } from '../errors';
import type { CurrencyGroupId, EssenceTier } from '../rules/mechanicsRegistry';
import type { LowJunk, OutcomeText, RouteSlot, StepId, TargetRef } from '../solver/routeMap';
import type { AffixSource, ModSource } from '../ui/affixes';
import type { ItemLock, ItemRejection } from '../ui/itemText';

/** Looks up what the player calls a target, by its index in the solved goal and optional pool variant. */
export type TargetName = (target: number, variant?: 'sym' | 'extra' | 'extra2') => string;
const refName = (ref: TargetRef, name: TargetName) => (typeof ref === 'number' ? name(ref) : name(ref.target, ref.variant));
/** Looks up the text of a modifier the player's item came with, by its id. */
export type ModName = (modId: string) => string;
export type Method = MechanismId;

/*
 * Every sentence the UI shows. Numbers that need rounding arrive already formatted. Route text uses
 * [currency] {modifier} !warning! *number* markup, parsed in `ui/nodes.tsx`.
 */

const SIDE: Readonly<Record<AffixSide, string>> = { P: '前綴', S: '後綴' };
const list = (items: readonly string[]) => items.join('、');
const range = ({ min, max }: LowJunk) => (min === max ? `${min}` : `${min}–${max}`);
/** Ascending counts, with neighbours joined: 0, 1, 3 is "0–1" and "3". */
export const countRuns = (counts: readonly number[]): string[] => {
  const runs: { min: number; max: number }[] = [];
  for (const n of counts) {
    const last = runs.at(-1);
    if (last && last.max === n - 1) last.max = n;
    else runs.push({ min: n, max: n });
  }
  return runs.map(({ min, max }) => (min === max ? `${min}` : `${min}–${max}`));
};

const steps: Readonly<Record<StepId, readonly [name: string, why: string]>> = {
  NEW_BASE_TRANSMUTE: ['點蛻變', '白底隨機出一條詞，出什麼決定下一手。'],
  NEW_MAGIC_BASE: ['換新藍底', '取得一顆新的隨機藍底（1 前 1 後），計為 1 手。'],
  AUGMENT: ['補增幅', '幫藍裝再補一條詞，補在還有空位的那一側。'],
  REGAL: ['點富豪', '藍裝變黃裝，原本的詞留著，再隨機多一條。'],
  EXALT: ['丟崇高', '隨機補一條詞，前後綴都可能。'],
  OMEN_SINISTRAL_EXALT: ['補前綴', '預兆保證這手只補前綴。'],
  OMEN_DEXTRAL_EXALT: ['補後綴', '預兆保證這手只補後綴。'],
  OMEN_GREATER_EXALT: ['崇高補兩詞', '預兆讓這手崇高一次隨機補兩條詞，前後綴都可能。'],
  OMEN_SINISTRAL_GREATER_EXALT: ['一次補兩前綴', '同時開左旋和大幅提升之兆，這手崇高一次補兩條前綴。'],
  OMEN_DEXTRAL_GREATER_EXALT: ['一次補兩後綴', '同時開右旋和大幅提升之兆，這手崇高一次補兩條後綴。'],
  CHAOS: ['洗詞', '隨機拿掉一條，再隨機補一條。'],
  OMEN_SINISTRAL_ERASURE_CHAOS: ['洗前綴', '只會拿掉前綴。後綴滿了的話，補回來的也一定是前綴。'],
  OMEN_DEXTRAL_ERASURE_CHAOS: ['洗後綴', '只會拿掉後綴。前綴滿了的話，補回來的也一定是後綴。'],
  OMEN_WHITTLING_CHAOS: ['削掉低階詞', '一定拿掉需求等級最低的那條，再隨機補一條。'],
  ANNUL: ['丟無效', '隨機拿掉一條，騰出空位。'],
  OMEN_SINISTRAL_ANNUL: ['拔前綴', '只拿掉一條前綴，後綴不動。'],
  OMEN_DEXTRAL_ANNUL: ['拔後綴', '只拿掉一條後綴，前綴不動。'],
  OMEN_LIGHT_ANNUL: ['清掉深淵詞', '只拿掉深淵詞，其他詞都不動。'],
  FRACTURE: ['上破裂', '隨機鎖死一條詞。鎖對了，後面怎麼洗都不會丟。'],
  FORGEMARK_P: ['標記鎖前綴', '犧牲一條前綴雜詞，重骰並永久鎖死新前綴，裝備稀有度不變。'],
  FORGEMARK_S: ['標記鎖後綴', '犧牲一條後綴雜詞，重骰並永久鎖死新後綴，裝備稀有度不變。'],
  BLOODMARK: ['上血瓶標記', '犧牲一條後綴雜詞，從血瓶專屬池抽一條後綴並永久鎖死。'],
  ESSENCE_REGAL: ['上精髓', '藍裝變黃裝，而且必定拿到指定的詞。!黃裝點不下去。!'],
  ESSENCE_PERFECT: ['上完美精髓', '隨機拿掉一條詞，換成指定的詞。只能點黃裝。'],
  ESSENCE_SINISTRAL_CRYST: ['精髓換前綴', '預兆讓完美精髓只拿掉前綴。'],
  ESSENCE_DEXTRAL_CRYST: ['精髓換後綴', '預兆讓完美精髓只拿掉後綴。'],
  DESECRATE_SINISTRAL: ['揭深淵前綴', '三選一，看有沒有要的詞。'],
  DESECRATE_DEXTRAL: ['揭深淵後綴', '三選一，看有沒有要的詞。'],
  DESECRATE_SINISTRAL_ECHOES: ['揭深淵前綴', '三選一沒中，可以再重抽一次。'],
  DESECRATE_DEXTRAL_ECHOES: ['揭深淵後綴', '三選一沒中，可以再重抽一次。'],
  DESECRATE_SINISTRAL_LICH: ['揭氏族深淵前綴', '氏族預兆保證第一項出現該氏族的詞。'],
  DESECRATE_DEXTRAL_LICH: ['揭氏族深淵後綴', '氏族預兆保證第一項出現該氏族的詞。'],
  DESECRATE_SINISTRAL_LICH_ECHOES: ['揭氏族深淵前綴', '保證第一項是該氏族的詞，沒中還能重抽一次。'],
  DESECRATE_DEXTRAL_LICH_ECHOES: ['揭氏族深淵後綴', '保證第一項是該氏族的詞，沒中還能重抽一次。'],
};

function missed(o: Extract<OutcomeText, { type: 'abyssMissed' }>, name: TargetName): string {
  if (o.poolJam) {
    if (o.poolJam.kind === 'extra') return `沒揭到，拿到會卡住 {${name(o.poolJam.target, 'extra')}} 的深淵雜詞`;
    if (o.poolJam.kind === 'extra2') return `沒揭到，拿到會卡住 {${name(o.poolJam.target, 'extra2')}} 的深淵雜詞`;
    if (o.poolJam.kind === 'sym1_extra') {
      return `沒揭到，拿到會卡住 {${name(o.poolJam.target, 'sym')}} 與 {${name(o.poolJam.target, 'extra')}} 的深淵雜詞`;
    }
    return o.poolJam.kind === 'sym2'
      ? `沒揭到，拿到會卡住 2 條 {${name(o.poolJam.target, 'sym')}} 的深淵雜詞`
      : `沒揭到，拿到會卡住 {${name(o.poolJam.target, 'sym')}} 的深淵雜詞`;
  }
  return o.blocks === null ? '沒揭到，只能先拿一條深淵雜詞' : `沒揭到，拿到會卡住 {${refName(o.blocks, name)}} 的深淵雜詞`;
}

function outcome(o: OutcomeText, name: TargetName): string {
  const names = (targets: readonly TargetRef[]) => list(targets.map((t) => `{${refName(t, name)}}`));
  const replacing = (side: AffixSide | null, freed?: readonly TargetRef[]) =>
    freed ? `，換掉卡住 ${names(freed)} 的同類詞` : side ? `，換掉一條${SIDE[side]}雜詞` : '';
  switch (o.type) {
    case 'lockedBlocker': return '鎖到擋住目標的詞';
    case 'lockedPoolBlocker': return `鎖到卡住 ${names([o.target])} 的同類詞`;
    case 'lockedTarget': return `鎖到 ${names([o.target])}`;
    case 'lockedJunk': return `鎖到沒用的${SIDE[o.side]}`;
    case 'gainedAndLost': return `出 ${names(o.gained)}，但洗掉 ${names(o.lost)}`;
    case 'gainedAndBlocked': return `出 ${names(o.gained)}，但也出了卡住 ${names(o.blocked)} 的同類詞`;
    case 'gained': {
      const verb = { roll: '出', essence: '必定拿到', abyss: '揭到', forgemark: '標記鎖出', bloodmark: '血瓶鎖出' }[o.via];
      return `${verb} ${names(o.gained)}${replacing(o.replaced, o.freed)}${o.junk ? `，另出一條沒用的${SIDE[o.junk]}` : ''}`;
    }
    case 'lostToBlocker': return `洗掉 ${names(o.lost)}，補回卡住 ${names(o.blocked)} 的同類詞`;
    case 'blocked': return `出 ${names(o.targets)} 的同類詞，但不合格，位子被卡住${replacing(o.replaced, o.freed)}${o.junk ? `，另出一條沒用的${SIDE[o.junk]}` : ''}`;
    case 'unblocked': return `拿掉卡住 ${names(o.targets)} 的同類詞${o.added ? `，補回沒用的${SIDE[o.added]}` : ''}`;
    case 'lost': return `洗掉 ${names(o.lost)}${o.added ? `，補回沒用的${SIDE[o.added]}` : ''}`;
    case 'abyssMissed': {
      const went = o.lost ? `，並洗掉 ${names(o.lost)}` : o.freed ? `，並拿掉卡住 ${names(o.freed)} 的同類詞` : '';
      return missed(o, name) + went;
    }
    case 'removedJunk': return `拿掉一條${o.side ? SIDE[o.side] : ''}雜詞`;
    case 'swappedJunk': return `${SIDE[o.removed]}雜詞換成${SIDE[o.added]}雜詞`;
    case 'addedTwoJunk':
      return o.p === 2 ? '出兩條沒用的前綴' : o.s === 2 ? '出兩條沒用的後綴' : '各出一條沒用的前綴和後綴';
    case 'addedJunk': return `出沒用的${SIDE[o.side]}`;
    case 'becameMagicEmpty': return '變為無詞綴藍裝';
    case 'stillJunk': return '還是雜詞';
  }
}

function slot(s: RouteSlot, name: TargetName, modName: ModName): string {
  switch (s.kind) {
    case 'hit': return s.desecrated ? `${name(s.target, s.variant)}（深淵）` : name(s.target, s.variant);
    case 'locked': return name(s.target, s.variant);
    case 'blocker':
    case 'lockedBlocker': return `卡住${name(s.target, s.variant)}的同類詞`;
    case 'junk':
    case 'lockedJunk': return `雜詞${SIDE[s.side]}`;
    case 'empty': return `空${SIDE[s.side]}`;
    case 'ownJunk':
    case 'lockedOwnJunk': return modName(s.modId);
    case 'abyssJunk':
      if (s.poolJam) {
        if (s.poolJam.kind === 'extra') return `深淵雜詞，卡住${name(s.poolJam.target, 'extra')}`;
        if (s.poolJam.kind === 'extra2') return `深淵雜詞，卡住${name(s.poolJam.target, 'extra2')}`;
        if (s.poolJam.kind === 'sym1_extra') {
          return `深淵雜詞，卡住${name(s.poolJam.target, 'sym')}與${name(s.poolJam.target, 'extra')}`;
        }
        return s.poolJam.kind === 'sym2'
          ? `深淵雜詞，卡住 2 條${name(s.poolJam.target, 'sym')}`
          : `深淵雜詞，卡住${name(s.poolJam.target, 'sym')}`;
      }
      return s.blocks === null ? '深淵雜詞' : `深淵雜詞，卡住${name(s.blocks)}`;
  }
}

function error(e: ErrorDetail, name: TargetName): string {
  switch (e.code) {
    case 'badDataset': return `無效的資料結構: ${e.field}`;
    case 'datasetIncomplete': return '資料檔缺少 bases、mods 或 weaponClasses 陣列。';
    case 'unknownBase': return `找不到指定的裝備基底: ${e.baseId}`;
    case 'noTargets': return '請至少選擇 1 條目標詞綴。';
    case 'tooManyTargets': return `目標詞綴數量最多為 ${e.max} 條（${e.maxP} 前綴 + ${e.maxS} 後綴）。`;
    case 'sidesOverfull': return `詞綴槽位超限：前綴 ${e.used.P}/${e.maxP}，後綴 ${e.used.S}/${e.maxS}。`;
    case 'targetNotInPool':
      return `目標「${name(e.target)}」在 ${e.baseName} (ilvl ${e.ilvl}) 詞綴池中無符合條件的詞綴（可能被基底標籤排除或等級不足）。`;
    case 'magicModNotInPool':
      return `起始藍裝的${SIDE[e.side]}在 ${e.baseName}（物品等級 ${e.ilvl}）詞綴池中不存在。`;
    case 'magicModsClash':
      return '起始裝備上有兩條詞屬於同一詞綴群組，無法並存。';
    case 'rareModNotOnBase':
      return `起始黃裝的第 ${e.mod + 1} 條詞在 ${e.baseName}（物品等級 ${e.ilvl}）上不會出現。`;
    case 'rareModsOverfull':
      return `起始黃裝的詞太多或沒有填：前綴 ${e.used.P}/${e.maxP}，後綴 ${e.used.S}/${e.maxS}。`;
    case 'rareSourcesClash': return '起始黃裝最多一條破裂詞、一條深淵詞，而且不能是同一條。';
    case 'tooManyStates': return `狀態數超過上限 (${e.max})，請減少目標數量或檢查詞綴條件。`;
    case 'unreachable': return '這組詞綴在目前允許的做法下做不出來，請放寬做法或換一條詞綴。';
    case 'noSafeRoute':
      return '這件沒有不會做壞的做法，而且這個底子做壞了沒得換。可能是鎖住的雜詞佔了目標的位置。請換一條目標，或放寬做法。';
    case 'badProbabilities': return `轉移機率總和異常: ${e.sum}`;
    case 'missingPrice': return `缺少通貨價格：${e.item}`;
    case 'priceFetchFailed': return '暫時無法取得 poe.ninja 市價，請稍後重試。';
    case 'notSolvedYet': return '請先推導最佳路線，再執行 Monte Carlo 驗證。';
    case 'solveTimedOut': return `計算超過 ${e.seconds} 秒上限，請減少目標數量或簡化條件。`;
    case 'workerCrashed': return '計算程式沒有回應，請重新整理頁面再試。';
    case 'unexpected': return e.message;
  }
}

const macros: Readonly<Record<MacroCategory, string>> = {
  weapon: '武器',
  armour: '防具',
  offhand: '副手',
  accessory: '飾品',
  jewel: '珠寶',
};
const defences: Readonly<Record<DefenceArchetype, string>> = {
  str: '純護甲',
  dex: '純閃避',
  int: '純護盾',
  str_dex: '護甲/閃避',
  str_int: '護甲/護盾',
  dex_int: '閃避/護盾',
  str_dex_int: '全能力',
};
const methods: Readonly<Record<Method, string>> = {
  essences: '精髓',
  omens: '預兆',
  fracture: '破裂石',
  desecration: '深淵揭示',
  forgemark: '熔爐標記',
  bloodmark: '鮮血標記',
};
const currencyGroups: Readonly<Record<CurrencyGroupId, string>> = {
  orbs: '基礎通貨',
  omens: '預兆',
  essences: '精髓',
  desecration: '深淵揭示',
  forgemark: '熔爐標記',
  bloodmark: '鮮血標記',
};
const essenceTiers: Readonly<Record<EssenceTier, string>> = {
  lesser: '低階精髓',
  normal: '一般精髓',
  greater: '高階精髓',
  perfect: '完美精髓',
};
const orbTiers: Readonly<Record<CurrencyTier, string>> = { normal: '一般', greater: '高階', perfect: '完美' };
const sources: Readonly<Record<AffixSource, string>> = { roll: '一般', essence: '完美精髓', abyss: '深淵', bloodmark: '鮮血標記', genesis: '創生之樹', otherworldly: '異界' };
const modSources: Readonly<Record<ModSource, string>> = { plain: '一般', fractured: '破裂', desecrated: '深淵', crafted: '工藝' };

/** `columns` sets the order of the cells; the first one names the row. */
export interface FaqTable {
  readonly columns: Readonly<Record<string, string>>;
  readonly rows: Readonly<Record<string, Readonly<Record<string, string>>>>;
}
/** One part of an answer: plain text, text around a link, a table, or the colour legend. */
export type FaqPart =
  | string
  | { readonly before: string; readonly link: 'issues' | 'source'; readonly after: string }
  | FaqTable
  | { readonly show: 'colours' };
export interface FaqItem {
  readonly q: string;
  readonly a: readonly FaqPart[];
}
export const faq = (q: string, ...a: readonly FaqPart[]): FaqItem => ({ q, a });

export const zh = {
  /** Same as <title> in index.html. */
  title: '流亡藍圖｜PoE2 做裝路線規劃器',
  site: '流亡藍圖',
  side: SIDE,
  macros,
  defences,
  methods,
  currencyGroups,
  essenceTiers,
  orbTiers,
  sources,
  modSources,
  numberFormat: new Intl.NumberFormat('zh-Hant'),
  underTenth: '不到 0.1',
  dataVersion: (v: string) => `PoE2 ${v}`,
  dataSyncedOn: (date: string) => `資料同步 ${date}`,
  dataVersionTitle: '查看資料同步版本與來源',

  steps,
  outcome,
  slot,
  error,
  desecratedLeft: { kept: '深淵詞還在', gone: '深淵詞已經不在' },
  lowJunk: (j: LowJunk) =>
    j.sides
      ? `沒鎖的雜詞裡，需求等級低於 ${j.below} 的有：${j.sides
          .map((x) => `前綴\u00a0${countRuns(x.prefixes).join('或')}\u00a0條、後綴\u00a0${countRuns(x.suffixes).join('或')}\u00a0條`)
          .join('，或')}`
      : `沒鎖的雜詞裡，需求等級低於 ${j.below} 的有\u00a0${range(j)}\u00a0條`,
  loading: '載入中…',
  loadingSlow: '載入得比平常久',
  loadingSlowNote: '請再等一下。如果一直沒有畫面，請重新整理。',
  crashed: '網頁發生錯誤',
  reload: '重新整理',
  loadFailed: '裝備資料載入失敗',
  reloadBecause: (reason: string) => `請重新整理。原因：${reason}`,

  solving: '正在算做法',
  unsolvable: '算不出做法',
  averageUses: (n: string) => `平均 ${n} 手`,
  averageCost: (cost: string) => `平均 ${cost}`,
  costAndUses: (cost: string, uses: string) => `${cost}（${uses} 手）`,
  solved: (uses: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `平均 *${uses}* 手做成，用掉 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,
  solvedCost: (cost: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `平均花費 *${cost}*，用掉 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,
  solvedMagicOnly: (uses: string) => `從這件藍裝平均 *${uses}* 手做成`,
  solvedCostMagicOnly: (cost: string) => `從這件藍裝平均花費 *${cost}*`,
  solvedMagicNoFresh: (uses: string, saved: string, baseRarity: 0 | 1 = 0) =>
    `從這件藍裝平均 *${uses}* 手做成，比${baseRarity === 1 ? '新藍底' : '白底'}省 *${saved}* 手`,
  solvedCostMagicNoFresh: (cost: string, fresh: string, baseRarity: 0 | 1 = 0) =>
    `從這件藍裝平均花費 *${cost}*，從${baseRarity === 1 ? '新藍底' : '白底'}做要 *${fresh}*`,
  solvedMagicWithFresh: (uses: string, saved: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `從這件藍裝平均 *${uses}* 手做成，比${baseRarity === 1 ? '新藍底' : '白底'}省 *${saved}* 手，做壞平均補 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,
  solvedCostMagicWithFresh: (cost: string, fresh: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `從這件藍裝平均花費 *${cost}*，從${baseRarity === 1 ? '新藍底' : '白底'}做要 *${fresh}*。做壞平均補 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,
  solvedMagicDiscard: (uses: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `!這件藍裝不值得留（省 0 手）!，直接換${baseRarity === 1 ? '新藍底' : '白底'}平均 *${uses}* 手做成，用掉 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,
  solvedCostMagicDiscard: (cost: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) =>
    `!這件藍裝不值得留!，直接換${baseRarity === 1 ? '新藍底' : '白底'}平均花費 *${cost}*，用掉 *${bases}* ${unit}${baseRarity === 1 ? '藍底' : '白底'}`,

  solvedRareOnly: (uses: string) => `從這件黃裝平均 *${uses}* 手做成`,
  solvedCostRareOnly: (cost: string) => `從這件黃裝平均花費 *${cost}*`,
  /** `bases` is null when no fresh base is ever needed. */
  solvedRare: (uses: string, fresh: string, bases: string | null, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `從這件黃裝平均 *${uses}* 手做成，從${base}做要 *${fresh}* 手${bases === null ? '' : `。做壞平均補 *${bases}* ${unit}${base}`}`;
  },
  solvedCostRare: (cost: string, fresh: string, bases: string | null, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `從這件黃裝平均花費 *${cost}*，從${base}做要 *${fresh}*${bases === null ? '' : `。做壞平均補 *${bases}* ${unit}${base}`}`;
  },
  /** `keep` is null when the item cannot be finished at all. */
  solvedRareDiscard: (fresh: string, keep: string | null, bases: string, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `!這件黃裝不值得留!：${keep === null ? '這件做不成' : `繼續做約要 *${keep}* 手`}，換${base}平均 *${fresh}* 手做成，用掉 *${bases}* ${unit}${base}`;
  },
  solvedCostRareDiscard: (fresh: string, keep: string | null, bases: string, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `!這件黃裝不值得留!：${keep === null ? '這件做不成' : `繼續做約要 *${keep}*`}，換${base}平均花費 *${fresh}*，用掉 *${bases}* ${unit}${base}`;
  },
  /** Near enough to call it even, though the fresh base comes out ahead and is what the route starts from. */
  solvedRareClose: (fresh: string, keep: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `留不留差不多：這件黃裝繼續做約要 *${keep}* 手，換${base}平均 *${fresh}* 手做成，用掉 *${bases}* ${unit}${base}。做法從${base}開始`;
  },
  solvedCostRareClose: (fresh: string, keep: string, bases: string, unit: string, baseRarity: 0 | 1 = 0) => {
    const base = baseRarity === 1 ? '藍底' : '白底';
    return `留不留差不多：這件黃裝繼續做約要 *${keep}*，換${base}平均花費 *${fresh}*，用掉 *${bases}* ${unit}${base}。做法從${base}開始`;
  },
  aboutEqual: '兩種手數差不多，留不留都可以。',
  aboutEqualCost: '把時間算進去，兩種差不多，留不留都可以。',
  /** `omen` is null when only what is known about the player's own junk was simplified. */
  improving: (omen: string | null) => `這是先算出來的簡化版${omen ? `，還沒考慮${omen}` : ''}。正在算更準的版本，算好會自動更新；跟著做的時候不會換掉。`,
  /** The goal only fitted without this omen. */
  skippedOmen: (omen: string) => `這個組合太大，做法沒有考慮${omen}。用上它可能更省，有些組合會差很多。`,
  skippedOmenCost: (omen: string) => `這個組合太大，做法沒有考慮${omen}。用上它成本可能更低，有些組合會差很多。`,
  refining: '正在用模擬校正手數…',
  refiningCost: '正在用模擬校正成本…',
  refined: (trials: string, percent: string) =>
    `手數已用 ${trials} 次模擬校正，計算誤差在 ±${percent}% 內（權重是估算的，不算在內）。`,
  refinedCost: (trials: string, percent: string) =>
    `成本已用 ${trials} 次模擬校正，計算誤差在 ±${percent}% 內（權重與市價波動不算在內）。`,

  pickClass: '選一種',
  classGroups: '裝備大類',
  base: '底子',
  pickBase: (unit: string) => `選一${unit}`,
  pickClassFirst: (macro: string) => `先選${macro}`,
  pickBaseFirst: '先選底子',
  defenceTypes: '防禦類型',
  all: '全部',
  showAllBases: (count: number, unit: string) => `看全部 ${count} ${unit}`,
  showTopBases: '只看高等底子',
  physicalDamage: (min: number, max: number) => `物理 ${min}–${max}`,
  attacksPerSecond: (n: string) => `每秒攻擊 ${n}`,
  armour: (n: number) => `護甲 ${n}`,
  evasion: (n: number) => `閃避 ${n}`,
  energyShield: (n: number) => `能量護盾 ${n}`,
  block: (n: number) => `格擋 ${n}%`,
  jewelBase: '珠寶基底',
  requiresLevel: (n: number) => `需求等級 ${n}`,

  findAffix: (side: AffixSide) => `找${SIDE[side]}`,
  noAffixFound: (side: AffixSide) => `沒有符合的${SIDE[side]}。`,
  rollChanceNote: (side: AffixSide) => `百分比是隨機補一條${SIDE[side]}時，出到最高兩階的機率。`,
  canUseEssence: (essence: string) => `可用${essence}`,
  essenceGuarantees: (essence: string) => `${essence}必出`,
  remove: (affix: string) => `移除${affix}`,
  lowestTier: '最低接受階級',
  atLeast: (affix: string) => `最低 ${affix}`,
  /** For a modifier the game prints on several lines. */
  oneModifier: (lines: number) => `這是同一條詞，遊戲裡分成 ${lines} 行`,
  poolCount: '需要條數',
  poolIncludeChaos: '含混沌抗',
  poolProgress: (have: number, need: number) => `已有 ${have} / ${need} 條`,
  poolNeedMore: (n: number) => `再補 ${n} 條`,
  poolChaosAlso: (text: string) => `混沌抗最低 ${text}`,
  poolEleName: '元素抗性',
  poolChaosName: '混沌抗性',
  poolGroupName: {
    FireResistance: '火抗',
    ColdResistance: '冰抗',
    LightningResistance: '電抗',
    ChaosResistance: '混沌抗',
    Strength: '力量',
    Dexterity: '敏捷',
    Intelligence: '智慧',
  } as Readonly<Record<string, string>>,
  poolAttrShort: { Strength: '力量', Dexterity: '敏捷', Intelligence: '智慧' } as Readonly<Record<string, string>>,
  poolAttrName: '屬性',
  sideFull: (side: AffixSide) => `${SIDE[side]}已滿`,
  sameGroup: (other: string) => `和「${other}」不能並存`,
  oneAbyss: '一件只能有一條深淵詞',
  oneEssence: '一件只能有一條完美精髓詞',
  oneBloodmark: '一件只能有一條鮮血標記詞',
  methodOff: (method: Method) => `${methods[method]}已關閉`,
  baseGone: '找不到連結裡的底子，請重新選一個。',
  affixesLost: (count: number) => `連結裡有 ${count} 條詞綴不能用在這個底子上，已經拿掉`,
  affixesDropped: (affixes: readonly string[]) => `這個底子出不了或放不下「${list(affixes)}」，已經拿掉`,
  pasteItem: '貼上裝備',
  copyFirst: '先在遊戲裡按 Ctrl+C 或 Ctrl+Alt+C 複製',
  itemImported: (affixes: number) => `已貼上，讀到 ${affixes} 條詞綴。`,
  itemSkipped: (lines: readonly string[]) => `這些詞綴做不出來，已略過：${list(lines)}`,
  itemRejected: {
    poe1: '這是流亡黯道 1 的裝備，這裡只做流亡黯道 2。',
    unique: '傳奇裝備的詞綴是固定的，沒辦法做。',
    notEquipment: '只能匯入有詞綴的裝備。',
    unknownBase: '找不到這件裝備的底子。',
    unidentified: '這件還沒鑑定，鑑定後再貼一次。',
  } satisfies Readonly<Record<ItemRejection, string>>,
  itemLocked: {
    corrupted: '這件已汙染，不能再做。上面的詞已設成目標。',
    mirrored: '這件是複製品，不能再做。上面的詞已設成目標。',
    sanctified: '這件已聖化，不能再做。上面的詞已設成目標。',
  } satisfies Readonly<Record<ItemLock, string>>,

  limits: '做法',
  modeAndPrices: '模式與價格',
  modePriceBlindShort: '不計市價',
  modes: { steps: '最少手數', thrifty: '省錢', balanced: '平衡', fast: '省時' } satisfies Readonly<Record<PlanMode, string>>,
  modeNoteSteps: '只求手數最少，不看價格。',
  stepsPriceBlindHint: '目前為「最少手數」模式：只最小化操作次數，不計通貨市價。',
  priceFallbackNotice: '暫時無法載入 poe.ninja 市價，已自動改用「最少手數」模式（只求手數最少，不計通貨市價）。',
  switchToBalanced: '改用平衡模式',
  retryPrices: '重試市價',
  modeNote: (mode: PricedMode, divine: number) =>
    `${{ thrifty: '多花時間和底材，換比較低的花費', balanced: '在花費和時間之間取平衡', fast: '多花通貨，少換底材、少點幾手' }[mode]}。算法是把一小時當作 ${divine} 神聖石。`,
  basePrice: (base: string) => `一件${base}價格`,
  basePriceUnit: '底材價格單位',
  basePriceNote: 'poe.ninja 沒有底材價格，請照交易站的價格填。',
  displayUnit: '花費顯示單位',
  unitLabels: { exalted: '崇高石', divine: '神聖石', chaos: '混沌石' },
  unitShort: { exalted: 'Ex', divine: 'Div', chaos: 'C' },
  priceSource: '市價來源：poe.ninja',
  priceLoading: '正在取得 poe.ninja 市價…',
  priceError: '暫時無法取得 poe.ninja 市價，請重試或稍後再切回。',
  priceNeedData: '請先等待 poe.ninja 市價載入。',
  refreshPrices: '更新市價',
  priceRateNote: (league: string, exPerDiv: string, chaosPerDiv: string) => `${league}・1 Div = ${exPerDiv} Ex = ${chaosPerDiv} C`,
  everythingAllowed: '全部可用',
  without: (off: readonly Method[]) => `不用${list(off.map((m) => methods[m]))}`,
  withoutItems: (names: readonly string[]) => `不用${list(names)}`,
  disabledCount: (n: number) => `已關閉 ${n} 項通貨`,
  currencyOff: (name: string) => `${name}已關閉`,
  turnAllOn: '全開',
  turnAllOff: '全關',
  noTransmuteOnJewels: '珠寶沒有白底，不適用蛻變石',
  noEssenceOnJewels: '珠寶不適用精髓',
  noBloodmarkOnJewels: '珠寶不適用鮮血標記',
  noBloodmarkOnItem: '此裝備不適用鮮血標記',
  highestOrb: '通貨最高用到',
  itemLevel: '物品等級',
  runes: '符文插槽',
  runeSockets: (used: number, max: number) => `已選 ${used} / ${max} 孔`,
  runeSocketsFull: (max: number) => `已達上限（${max} 孔，含卓越基底）`,
  runeSummary: (names: readonly string[], count: string) => `（另需 ${list(names)} 各約 *${count}* 顆）`,

  startWhite: '白裝',
  startMagicBase: '藍底',
  itemState: (rarity: string, ilvl: number) => `${rarity}・物品等級 ${ilvl}`,
  heldMods: '這件現在有的詞',
  heldNone: '沒有',
  heldHint: '全新的白裝不用填。手上是藍裝就點開來選。',
  heldHintMagicBase: '不填會從隨機藍底起手。手上已有特定藍裝就點開來選。',
  askHeldMod: (side: AffixSide) => `這件藍裝的${SIDE[side]}是？`,
  startFrom: '起手裝備',
  startFresh: (baseRarity: 0 | 1): string => (baseRarity === 1 ? '藍裝' : '白裝或藍裝'),
  haveRare: '手上是黃裝，先點「黃裝」。',
  heldHintRare: '把這件黃裝現有的詞全部填上，再勾選要留的。',
  rareOnlyBase: '這個底子只有黃裝，做壞了沒有底子可以換，所以只列不會做壞的做法。',
  askHeldRare: (side: AffixSide) => `這件黃裝的${SIDE[side]}是？`,
  keep: '要留',
  keepMod: (affix: string) => `留下${affix}`,
  modSource: '這條詞的來源',
  unread: (line: string) => (line ? `讀不懂：${line}` : '有一條詞讀不懂'),
  pickAs: (side: AffixSide) => `選${SIDE[side]}`,
  notAModifier: '這不是詞綴，略過',
  askUnread: (n: number) => `還有 ${n} 條詞讀不懂。請照遊戲裡的內容選出來，才能算做法。`,
  askRareMods: '先填上這件黃裝現有的詞。',
  askKeep: '勾選要留的詞，再選想加上的詞。',
  makeFromFresh: (baseRarity: 0 | 1) => `改從${baseRarity === 1 ? '藍底' : '白底'}做一件一樣的`,
  rareBase: '起手黃裝',
  yourTargets: '你的目標',
  otherAffixes: '其他詞',
  wantMods: '要做成',
  addMods: '還想加上',
  onItem: (tier: number) => `手上 T${tier}`,
  onItemReplace: (tier: number, want: number) => `手上 T${tier}，要換成 T${want}${want > 1 ? ' 以上' : ''}`,
  replaceWith: (want: number) => `要換成 T${want}${want > 1 ? ' 以上' : ''}`,
  askMoreMods: '想要的詞這件都有了，再選還想加上的詞。',
  exactTier: '裝備上的詞綴階級',
  magicRole: { blocker: '卡住目標同類詞', junk: '一般雜詞' },
  magicBase: '起手藍裝',

  legend: { act: '黑色 操作', good: '綠色 好結果', plain: '白色 沒進展', alt: '橙色 變差', brick: '紅色 換底' },
  askItem: '想做哪件裝備？',
  intro: '先選裝備種類和想要的詞綴，這裡就會長出做法。',
  askAffixes: '接著選想要的前綴和後綴。',
  shopping: '平均備料',
  shoppingTotal: '預估總花費',
  whiteBase: '白底',
  blueBase: '藍底',
  freshMagicBase: '新藍底',
  disclaimer: '機率用社群估算的權重計算，不是官方數字。做法只求手數最少，沒有算通貨價格。',
  costDisclaimer: (league: string) =>
    `機率用社群估算的權重計算。通貨依 ${league || 'poe.ninja'} 市價，底材依你填的價格。`,
  costNoteRune: '（含每次重來的符文成本）',

  startHere: '從這裡開始',
  afterRestart: '換底後',
  startStepNav: (step: string) => `${step}（起手）`,
  restartStepNav: (step: string) => `${step}（換底後）`,
  rarelyUsed: '少數情況才用',
  usedOnce: '用 1 次',
  usedTimes: (n: string) => `平均用 ${n} 次`,
  moreSituations: (n: number) => `再看 ${n} 種情況`,
  hiddenSituations: (n: number, visits: string) => `還有 ${n} 種，合計平均遇到 ${visits} 次`,
  moreOutcomes: (n: number) => `再看 ${n} 種小機率結果`,
  hiddenOutcomes: (restPct: string, head: number, headPct: string) => `合計 ${restPct}（前 ${head} 項已涵蓋 ${headPct}）`,
  showAllOutcomes: (n: number) => `展開全部 ${n} 種`,
  onlyGoodOutcomes: (n: number) => `只看中目標 (${n})`,
  onlyBlockedOutcomes: (n: number) => `只看出卡詞 (${n})`,
  foldOutcomes: '收合小機率結果',
  rarity: { 1: '藍裝', 2: '黃裝' },
  locked: '已鎖',
  use: (materials: readonly string[]) => {
    if (materials.length === 0) return '換一顆新的藍底';
    const used = materials.map((m) => `[${m}]`);
    const last = used.pop();
    return used.length ? `開 ${list(used)}，再用 ${last}` : `用一顆 ${last}`;
  },
  useNewMagicBase: '換一顆新的藍底',
  essenceCaveat: '藍裝上的雜詞若是同一種詞的低階版，精髓點不下去，直接換底',
  done: '收工',
  nextBase: '換下一件白底',
  nextMagicBase: '換下一顆藍底',
  again: '再來一手',
  removedOwn: (mods: readonly string[]) => `拿掉的是 ${mods.join(' 或 ')}`,
  then: (step: string, uses: string) => `接著「${step}」，平均再 ${uses} 手`,
  thenCost: (step: string, cost: string) => `接著「${step}」，平均再 ${cost}`,

  moveView: '移動畫面',
  usesDone: (n: number) => `已做 ${n} 手`,
  stepBack: '上一步',
  stopFollowing: '結束跟做',
  showBetter: (uses: string) => `改看更準的做法（平均 ${uses} 手）`,
  showBetterCost: (cost: string) => `改看更準的做法（平均 ${cost}）`,
  toChoices: '選裝備',
  fitAll: '看全圖',
  zoomOut: '縮小',
  zoomIn: '放大',
  follow: '跟著做',

  toItem: '回到裝備',
  copied: '已複製',
  copyLink: '複製連結',
  linkCopied: '已複製連結',
  fullLinkCopied: '暫時無法產生短網址，已複製完整連結。',
  copyBlocked: '瀏覽器不允許複製，請直接複製網址列的網址。',
  menu: '選單',
  undo: '復原',
  startOver: '重新開始',
  help: '說明',
  close: '關閉',

  /** Colour names and meanings for the legend in the FAQ. */
  helpColourList: {
    act: ['黑色', '要做的操作'],
    good: ['綠色', '好結果'],
    plain: ['白色', '沒進展'],
    alt: ['橙色', '變差'],
    brick: ['紅色', '換一個新底子重來'],
  },

  /** The creator board (`src/creator`). */
  creator: {
    /** Same as <title> and the description in creator/index.html. */
    title: '創作者畫板｜流亡藍圖',
    description: '自己排《流亡黯道 2》做裝流程圖的畫板：放上步驟、物品狀態、通貨和結果，再用路徑連起來。',
    name: '創作者畫板',
    toPlanner: '回做裝規劃器',

    parts: { step: '步驟', item: '物品狀態', currency: '通貨', outcome: '結果', note: '筆記', frame: '分組框' },
    about: {
      step: '這一步要做什麼',
      item: '目前有哪些前綴、後綴',
      currency: '這裡要用的通貨',
      outcome: '可能的結果和機率',
      note: '提醒或補充',
      frame: '把相關卡片圈在一起',
    },
    toolbar: '元件',
    toolbarHint: '點一下或拖到畫板上。從卡片右側的圓點拉到另一張卡片，就能畫出路徑。',
    boxSelect: '框選',
    showJumps: '顯示跳接線',
    /** What a new part says until the creator changes it. */
    fresh: { step: '新步驟', prefix: '空前綴', suffix: '空後綴', outcome: '新結果', frame: '新分組' },
    sample: { step: '完美混沌石', prefix: '物理傷害', suffix: '攻擊速度', outcome: '出 {物理傷害}', note: '先別急著用崇高石，看後綴再決定。', frame: '第一階段' },
    pickCurrency: '選一種通貨',
    writeNote: '寫點什麼…',

    boardName: '畫板名稱',
    untitled: '未命名畫板',
    newBoard: '新畫板',
    switchBoard: '切換畫板',
    more: '更多',
    importFile: '匯入檔案',
    exportFile: '匯出',
    deleteBoard: '刪除這張畫板',
    askDelete: (title: string) => `刪除「${title}」？刪除後無法復原。`,
    undo: '復原',
    redo: '重做',
    saved: '已存在這個瀏覽器',
    saving: '儲存中…',
    conflict: '另一個分頁改過這張畫板，這裡的修改沒有存。請先匯出，再重新整理。',
    saveFailed: (reason: string) => `沒有存成功，請先匯出檔案。${reason}`,
    createFailed: (reason: string) => `建立失敗：${reason}`,
    importFailed: (reason: string) => `匯入失敗：${reason}`,
    deleteFailed: (reason: string) => `刪除失敗：${reason}`,
    badFile: '這不是可用的畫板檔案，目前的畫板沒有變動。',
    unreadable: '這張畫板讀不出來',
    unreadableNote: '原始資料還在，沒有被覆寫。',
    downloadRaw: '下載原始資料',
    openNew: '開新畫板',
    unavailable: '畫板打不開',
    unavailableNote: (reason: string) => `這個瀏覽器可能停用了網站儲存空間。${reason}`,

    edit: '編輯',
    closeEdit: '關閉編輯',
    path: '路徑',
    picked: (n: number) => `選了 ${n} 個`,
    connect: '由左連到右',
    duplicate: '複製',
    remove: '刪除',
    removeItem: (name: string) => `移除${name}`,
    heading: '標題',
    text: '說明',
    foot: '底部小字',
    rarity: '稀有度',
    hint: '補充說明',
    outcome: '結果',
    chance: '機率（可留空）',
    chanceRange: '請填 0 到 100',
    tone: '好壞',
    tones: { good: '好', neutral: '普通', loss: '變差', brick: '報廢' },
    next: '接著做什麼',
    nextExample: '例如：回到上一步',
    note: '筆記',
    side: SIDE,
    addLine: (side: AffixSide) => `＋ 加一條${SIDE[side]}`,
    line: (side: AffixSide, n: number) => `${SIDE[side]}第 ${n} 條`,
    lineKind: (line: string) => `${line}的種類`,
    lineKinds: { hit: '想要的詞', blocker: '卡位的詞', junk: '雜詞', ownJunk: '原本的雜詞', abyssJunk: '深淵雜詞', empty: '空位' },
    lock: '鎖定',
    lockLine: (line: string) => `鎖定${line}`,
    materials: '通貨',
    materialGroups: { all: '全部', orbs: '通貨', omens: '預兆', essences: '精髓', desecration: '深淵揭示', forgemark: '熔爐標記', bloodmark: '鮮血標記', runes: '符文', catalysts: '催化劑', emotions: '液態情感', verisium: '維里西姆' },
    findMaterial: '搜尋全部通貨材料',
    addMaterial: '加入通貨',
    noMaterial: (query: string) => `找不到「${query}」`,
    materialsFull: (max: number) => `一張卡最多放 ${max} 種。`,
    wireText: '線上的文字',
    wireExample: '例如：沒中就再來',
    wireKind: '線的種類',
    wire: ['一般線', '一直看得到'],
    jump: ['跳接線', '選到兩端的卡片才顯示'],

    findAffix: '搜尋或輸入詞綴',
    insertAffix: '＋ 插入詞綴',
    insertMaterial: '＋ 插入通貨',
    /** The list under a text field: of modifiers or of currency. */
    choices: {
      mod: { name: '詞綴', loading: '載入詞綴…', failed: '詞綴清單載入失敗，仍可自己輸入。', none: '沒有符合的詞綴，會保留你輸入的文字。' },
      cur: { name: '通貨', loading: '載入通貨…', failed: '通貨清單載入失敗，仍可自己輸入。', none: '沒有符合的通貨，會保留你輸入的文字。' },
    },

    /** Read out by screen readers. */
    a11y: {
      node: '按 Enter 選取，選取後用方向鍵移動，按 Delete 刪除。',
      edge: '按 Enter 選取，按 Delete 刪除。',
      zoom: '縮放',
      handle: '連接點',
    },
  },

  faq: {
    /** Same as <title> and the description in faq/index.html. */
    title: '使用說明與常見問題｜流亡藍圖',
    description: '流亡藍圖怎麼用、做法怎麼看、機率準不準，以及哪些功能還沒做。',
    heading: '使用說明與常見問題',
    contents: '目錄',
    planner: '回到做裝',
    start: {
      title: '開始使用',
      items: {
        how: faq('怎麼開始？', '選裝備種類、底子和想要的詞綴，就會依目前模式（預設「平衡」，兼顧市價與時間）算出建議做法；也可以切換成「省錢」「省時」或「最少手數」。'),
        paste: faq(
          '可以直接貼上遊戲裡的裝備嗎？',
          '可以。在遊戲裡對裝備按 Ctrl+C，回到做裝的頁面按 Ctrl+V，就會讀出底子、物品等級和詞綴。白裝和藍裝會把詞綴當成你要做的目標；黃裝會當成手上這件，從它開始算。',
          '有讀不懂的詞時，要先手動選出來才會算。已汙染、已複製或已聖化的裝備不能再做，只會把它的詞當成目標。',
          '只有電腦版能貼，手機可以手動填。傳奇裝備和流亡黯道 1 的裝備不能用。'
        ),
        blue: faq(
          '手上已經有藍裝，能接著做嗎？',
          '可以。點開「這件現在有的詞」，填上藍裝目前已有的詞綴（會依該底子的藍裝詞綴上限顯示對應格數），做法就會從這件開始算，並告訴你比新底子省幾手。不值得留的話也會直說。'
        ),
        rare: faq(
          '手上已經有黃裝，能接著做嗎？',
          '可以。直接貼上，或選底子後點「黃裝」，把現有的詞全部填上，並標出哪條是破裂、深淵或工藝詞。接著勾選要留的詞，預設都不留，再選想加上的詞。',
          '做法會比較從這件做和從新底子重做各要幾手，不值得留就會直接說。有些底子只有黃裝，做壞了沒得換，這時只會列出不會做壞的做法。',
          '畫面會先給出估計的手數，再用模擬校正，通常幾秒到一分鐘。'
        ),
        lines: faq(
          '為什麼找不到單獨的「護甲值」和「閃避值」？',
          '遊戲裡一條詞可能分成好幾行。護甲與閃避的混合底子上，「+護甲值」和「+閃避值」是同一條前綴，清單裡寫成「護甲值 + 閃避值」。這種詞都會標出是同一條。',
          '想知道自己裝備上哪幾行是同一條，用 Ctrl+Alt+C 複製，每條詞都有自己的標題。'
        ),
        limits: faq(
          '不想用某些通貨怎麼辦？',
          '點「做法」，可以逐一開關每種基礎通貨、預兆、各階精髓、深淵骨頭、熔爐標記和鮮血標記，也可以限制通貨最高用到一般、高階或完美。改完會重新算。'
        ),
        currencies: faq(
          '支援哪些通貨？',
          {
            columns: { kind: '種類', items: '支援的項目' },
            rows: {
              orbs: {
                kind: '基礎通貨',
                items: '蛻變石、增幅石、富豪石、崇高石、混沌石、無效石、破裂石',
              },
              essences: {
                kind: '精髓',
                items: '磨礪、輕快、戰鬥、命令、電能、強化、烈焰、接地、迅捷、寒冰、隔絕、豐裕、毀滅、探尋、巫術、解凍、肉體、心智',
              },
              omens: {
                kind: '預兆',
                items: '左旋提升之兆、右旋提升之兆、大幅提升之兆、左旋抹除之兆、右旋抹除之兆、削切之兆、左旋廢止之兆、右旋廢止之兆、光明之兆、左旋結晶之兆、右旋結晶之兆、左旋死靈術之兆、右旋死靈術之兆、深淵迴響之兆、領主之兆、諸侯之兆、黑血者之兆',
              },
              bones: {
                kind: '深淵骨頭',
                items: '古老的顎骨、古老的肋骨、古老的鎖骨、保存良好的顱骨',
              },
              forgemarks: {
                kind: '熔爐標記',
                items: '腥紅鐵錠、緋紅鐵錠、君王鐵錠、鮮紅皮革、無救皮革、不死皮革、朱紅金錠、燦燿金錠、永恆金錠、粗劣血石（僅限稀有珠寶）',
              },
              bloodmarks: {
                kind: '鮮血標記',
                items: '科馬凱的血瓶、艾爾德拉的血瓶、瑞瑟瓦的血瓶、瑟薇拉的血瓶',
              },
            },
          },
          '高階和完美通貨、各級精髓也都支援。其他沒列出的還不支援，常見的幾種寫在「還沒做和限制」。'
        ),
        follow: faq(
          '「跟著做」是什麼？',
          '邊做邊看的模式。在遊戲裡點完一手，就在這裡點你得到的結果，畫面會帶你到下一步。點錯可以按「上一步」。'
        ),
        move: faq('畫面怎麼移動？', '拖曳可以移動畫面，滾輪可以縮放，「看全圖」會把整張圖縮進畫面。手機上是一般的清單，直接往下滑。'),
      },
    },
    read: {
      title: '看懂做法',
      items: {
        colours: faq('顏色代表什麼？', { show: 'colours' }),
        average: faq(
          '「平均 18 手」是什麼意思？',
          '在「最少手數」模式裡，用一次通貨算一手，開一個或多個預兆再點通貨也都算一手，沒有白底的珠寶換一顆新藍底也計為一手，且未計算預兆與通貨市價。平均 18 手，是同樣的目標做很多次的平均，你這次可能更快，也可能更久。'
        ),
        cost: faq(
          '「省錢」「平衡」「省時」怎麼算？',
          '這三個模式會從 poe.ninja 抓取目前聯盟的通貨、精髓、預兆、深淵骨頭、熔爐標記、鮮血標記與符文市價，並可切換崇高石、神聖石或混沌石顯示。價格快取與顯示單位存在你的瀏覽器裡，分享連結只會帶上模式和你填的底材價格。',
          `除了通貨、符文和底材的花費，時間也算成本：每手當作 ${SECONDS_PER_USE} 秒，每件底材 ${SECONDS_PER_BASE} 秒，一小時在「省錢」「平衡」「省時」分別當作 ${DIVINE_PER_HOUR.thrifty}、${DIVINE_PER_HOUR.balanced}、${DIVINE_PER_HOUR.fast} 神聖石。秒數是假設，不是實測。`,
          '如果只看花費，算出來的做法會為了省通貨丟掉上萬件白底。算進時間之後，完美階通貨和預兆會用在划算的地方。同一件裝備在不同模式也可能得到一樣的做法。'
        ),
        shopping: faq('平均備料要照著買嗎？', '那是平均會用掉的數量，不是保證夠用的數量。運氣差的時候會超過，建議多備一些。'),
        brick: faq('為什麼一直叫我換底？', '因為繼續補救這件，平均要花的手數或成本比拿新底子重做還高。做法會依目前模式選擇最划算的決定。'),
      },
    },
    accuracy: {
      title: '準確度',
      items: {
        odds: faq('機率準嗎？', '機率用社群估算的權重計算，不是官方數字，適合拿來比較做法，不適合當成精確的成功率。'),
        only: faq('這是唯一正確的做法嗎？', '不是。這裡的流程僅供參考、提供做裝思路，不代表一定是百分之百正確或唯一正確的做裝流程。'),
        checked: faq(
          '算出來的結果有檢查過嗎？',
          '有。我們另外寫了一套模擬程式，把測試用的目標各做五萬次，和算出來的平均比對。這能抓出計算錯誤，但權重不準時兩邊會一起不準。'
        ),
      },
    },
    missing: {
      title: '還沒做和限制',
      columns: { what: '項目', why: '原因', instead: '現在可以怎麼做' },
      rows: {
        forgemarks: {
          what: '熔爐標記（低等線材與多標記疊加）',
          why: '已支援單顆熔爐標記重鑄並鎖定詞綴（粗劣血石僅限稀有珠寶）。低於 35 等的桑古亞線材升級，以及重鑄前一次疊加多個標記，暫時還沒納入模型。',
          instead: '單顆標記會直接排進路線，多標記疊加請自行判斷。',
        },
        modifierRunes: {
          what: '其餘會改變詞綴的符文（阿斯垂德的創造、阿德爾元素轉換）',
          why: '已支援 6 顆解鎖詞綴的符文（克洛爾的狩獵、卡特拉的愁悵、烏特雷的星空、沃拉娜的殘殺、索魯德的強權、梅德偉的照料）與瑟雷的凱旋（+1 後綴上限）。阿斯垂德的創造（+1 工藝詞）與四顆阿德爾元素轉換符文尚未納入模型。',
          instead: '這兩類效果目前不會出現在路線中，需要請另外處理。',
        },
        sockets: {
          what: '一般符文、靈魂核心、品質',
          why: '只是另外加數值，不佔前綴和後綴，也不會換掉詞綴，所以不影響做法。',
          instead: '自己另外加就好。',
        },
        corruption: {
          what: '汙染（瓦爾寶珠）',
          why: '結果難以預料，而且汙染後就不能再用通貨改，只適合放在最後。',
          instead: '詞綴做完，再決定要不要賭。',
        },
        values: {
          what: '詞綴的數值（神聖石）',
          why: '這裡只看詞綴的階級，不看同一階裡數值高低。',
          instead: '詞綴做完，再用神聖石重骰數值。',
        },
        alloys: {
          what: '合金、汙染與桑古爾精髓',
          why: '還不支援，它們給的詞都還沒加進資料。',
          instead: '先用完美精髓能給的詞來規劃。',
        },
        infinite: {
          what: '無限精髓',
          why: '給的是力量、敏捷或智慧其中一種，不能保證是你要的那種。',
          instead: '其他一般精髓都能用。',
        },
        otherCurrency: {
          what: '點金石、部分預兆',
          why: '像點金石一次出四條詞，催化喜悅之兆等規則還沒寫進來。',
          instead: '目前的做法會用其他通貨和已支援的預兆代替。',
        },
        liquids: {
          what: '珠寶用的液態蔑視等材料',
          why: '能給珠寶專屬的詞，甚至多開一條詞綴位置，這些還沒加進資料。',
          instead: '珠寶目前以前後綴各兩條來算。',
        },
        otherworldly: {
          what: '用畸變的鎖骨做異界詞綴',
          why: '只有畸變的鎖骨能加上這類詞，目前的做法還不支援它。',
          instead: '戒指、項鍊或腰帶上已經有的話，可以從那件黃裝開始，這裡認得，也能保留。',
        },
        manyTargets: {
          what: '目標很多的裝備',
          why: '全部在你的瀏覽器裡算，組合很大時會先給不考慮削切之兆的簡化版，再算更準的。連簡化版都超過 15 萬種裝備狀態，或 30 秒內算不出來，就會停下來。',
          instead: '拿掉一兩條目標再試。',
        },
      },
    },
    data: {
      gameVersion: 'PoE2 遊戲版本',
      upstreamUpdated: 'RePoE 上游更新',
      source: '資料來源',
      fromCache: '此次同步使用本地快取，版本資訊可能與線上不同。',
      unknown: '未記錄',
    },
    share: {
      title: '保存和回報',
      items: {
        save: faq('怎麼保存或分享做法？', '你的選擇都存在網址列的網址裡，加到書籤就能保存。按「複製連結」會把這些選擇存到本站，換成一個短網址；傳給別人，打開就是同一份做法。'),
        creator: faq(
          '可以自己畫做法圖嗎？',
          '可以，用「創作者畫板」。畫面上的步驟、機率和文字都由你填，不會自動計算。',
          '畫板只存在你的瀏覽器裡，清除網站資料就會消失。重要的作品請按「匯出」存成檔案；把檔案傳給別人，對方匯入就能看到。手機上只能看，不能編輯。'
        ),
        report: faq('發現錯誤要去哪裡說？', {
          before: '詞綴翻譯、權重或做裝規則有錯，請到 ',
          link: 'issues',
          after: ' 回報，並附上「複製連結」的網址，方便重現同一份做法。',
        }),
        source: faq('看得到原始碼嗎？', { before: '可以，原始碼在 ', link: 'source', after: '。' }),
      },
    },
  },
};
