import type { Locale } from '../i18n/locale';
import { resolveWeaponPool } from '../data/loader';
import {
  ATTR_GROUPS,
  CHAOS_RES_GROUP,
  chaosMinReqForEle,
  ELE_RES_GROUPS,
  poolCommonMaxReq,
  resolvePoolMemberGroups,
} from '../data/pools';
import {
  canStartFromMagic,
  modsShareGroup,
  type AffixSide,
  type CraftingRuneId,
  type CraftingTargetSpec,
  type FlexPoolId,
  type ItemCategoryProfile,
  type ResolvedMod,
  type RareStartSpec,
  type ResolvedWeaponPool,
  type WeaponDataset,
} from '../data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../data/weightOverlay';
import { findEssenceForMods, type EssenceTier } from '../rules/mechanicsRegistry';

/** `genesis` modifiers come from the Genesis Tree, `otherworldly` ones from an Altered Collarbone; see `isHeldOnly`. */
export type AffixSource = 'roll' | 'abyss' | 'essence' | 'bloodmark' | 'genesis' | 'otherworldly';

/** How a modifier got onto a Rare item, as far as it changes what can be done with it. */
export type ModSource = 'plain' | 'fractured' | 'desecrated' | 'crafted';

export interface FlexPoolKindMeta {
  readonly id: FlexPoolId;
  readonly symGroups: readonly string[];
  readonly memberTiers: readonly ResolvedMod[];
  readonly extraGroup: string | null;
  readonly extraTiers: readonly ResolvedMod[];
}

/** One thing a player would call "an affix", with its tiers from best to worst. */
export interface AffixKind {
  /** Independent of language, base and item level, so picks survive a change of any of them. */
  readonly key: string;
  readonly label: Readonly<Record<Locale, string>>;
  readonly side: AffixSide;
  readonly source: AffixSource;
  readonly groups: ReadonlySet<string>;
  readonly tiers: readonly ResolvedMod[];
  readonly sideWeight: number;
  readonly runeId?: CraftingRuneId;
  readonly pool?: FlexPoolKindMeta;
}

export interface Pick {
  readonly key: string;
  /** Lowest accepted tier is the one at this required level. */
  readonly minReq: number;
  /** Only for flexible pools: required count of distinct members (1..3). */
  readonly count?: number;
  /** Only for `any_res`: also accept Chaos Resistance. */
  readonly includeChaos?: boolean;
  /**
   * How the pick depends on the player's item; absent when it does not. Links do not carry it.
   * `follows`: while the Magic item has the modifier, the target is the tier on the item. The pick counts again once it is gone.
   * `ticked`: made by ticking "keep" on a Rare item's modifier, so it goes when that modifier does.
   */
  readonly via?: 'follows' | 'ticked';
}

export const slotsOf = (pick?: Pick): number => pick?.count ?? 1;

/** How many candidates a side can have beyond what fits on the item. */
const EXTRA_CANDIDATES = 2;
/** Candidates on both sides together. One more already takes about a minute to solve. */
export const MAX_CANDIDATES = 8;

/** The limits for picking targets, which may be more than fit: any of them will do then. */
export const pickingProfile = (profile: ItemCategoryProfile): ItemCategoryProfile => {
  const room = (slots: number) => (slots > 0 ? slots + EXTRA_CANDIDATES : 0);
  return { ...profile, rareLimits: { P: room(profile.rareLimits.P), S: room(profile.rareLimits.S) } };
};

/** How many modifiers of a side the finished item should have. Absent sides take as many as fit. */
export type Need = Readonly<Partial<Record<AffixSide, number>>>;

export const neededOf = (need: Need, side: AffixSide, offered: number, profile: ItemCategoryProfile): number =>
  Math.min(need[side] ?? Infinity, offered, profile.rareLimits[side]);

export const usedSlots = (items: readonly { readonly pick?: Pick }[]): number =>
  items.reduce((sum, x) => sum + slotsOf(x.pick), 0);

/**
 * Entries in `chosen` that can block `kind`. For a flexible pool, auto-kept Magic modifiers
 * (present in `chosen` but not explicit `picked`) whose group belongs to the pool are absorbed rather than blocking it.
 */
export function clashEntriesFor<T extends { readonly kind: AffixKind; readonly pick?: Pick }>(
  kind: AffixKind,
  chosen: readonly T[],
  picked: readonly { readonly kind: AffixKind; readonly pick?: Pick }[],
  pick?: Pick
): readonly T[] {
  if (!kind.pool) return chosen;
  const explicitKeys = new Set(picked.map((p) => p.kind.key));
  const myGroups = effectiveGroups(kind, pick);
  return chosen.filter(
    (c) => explicitKeys.has(c.kind.key) || ![...c.kind.groups].some((g) => myGroups.has(g))
  );
}

/** Maximum slot count a pool target can expand to on its side, freeing auto-kept Magic modifiers it absorbs. */
export function availablePoolSlots(
  kind: AffixKind,
  nextPick: Pick,
  chosen: readonly { readonly kind: AffixKind; readonly pick?: Pick }[],
  picked: readonly { readonly kind: AffixKind; readonly pick?: Pick }[],
  maxSide: number
): number {
  const explicitKeys = new Set(picked.map((p) => p.kind.key));
  const myGroups = effectiveGroups(kind, nextPick);
  const others = chosen.filter((c) => {
    if (c.kind.key === kind.key || c.kind.side !== kind.side) return false;
    if (!explicitKeys.has(c.kind.key) && [...c.kind.groups].some((g) => myGroups.has(g))) return false;
    return true;
  });
  return maxSide - usedSlots(others);
}

export const effectiveGroups = (kind: AffixKind, pick?: Pick): ReadonlySet<string> => {
  if (kind.pool?.extraGroup && pick?.includeChaos) {
    return new Set([...kind.groups, kind.pool.extraGroup]);
  }
  return kind.groups;
};

export const poolMatchesMod = (kind: AffixKind, pick: Pick, mod: ResolvedMod): boolean => {
  if (!kind.pool) return false;
  if (kind.groups.has(mod.primaryGroup)) return mod.requiredLevel >= pick.minReq;
  if (kind.pool.extraGroup && pick.includeChaos && mod.primaryGroup === kind.pool.extraGroup) {
    const min = chaosMinReqForEle(pick.minReq, kind.pool.extraTiers);
    return min !== null && mod.requiredLevel >= min;
  }
  return false;
};

export interface MagicPlan {
  readonly modIds: readonly string[];
}

export interface RareMod {
  readonly modId: string;
  readonly source: ModSource;
}

/** A Rare item to start from. */
export interface RarePlan {
  readonly mods: readonly RareMod[];
  /** Lines of a pasted item no modifier explains; empty text for ones that came through a link. */
  readonly unread: readonly string[];
}

/** A Rare item with these modifiers, before the player says where any came from. */
export const plainRare = (modIds: readonly string[]): RarePlan => ({
  mods: modIds.map((modId) => ({ modId, source: 'plain' })),
  unread: [],
});

/** An item with no modifiers is a fresh base, not a Magic item waiting to be filled in. */
export const heldMagic = (magic: MagicPlan | null) => (magic && magic.modIds.length > 0 ? magic : null);

const NUM = String.raw`\(?[\d.]+(?:–[\d.]+)?\)?`;

function nameZh(textZh: string): string {
  return textZh
    .split(' / ')
    .map((part) => {
      const percent = new RegExp(`${NUM}\\s*%`).test(part);
      const bare = part
        .replace(new RegExp(`${NUM}至${NUM}`, 'g'), '')
        .replace(new RegExp(`(.)${NUM}\\s*(?=[個發次])`, 'g'), '$1N')
        .replace(new RegExp(`\\+?\\s*${NUM}\\s*%?`, 'g'), '')
        .replace(/\s+/g, '')
        .replace(/^(增加|[層點的])/, '');
      return percent && !/機率|，/.test(bare) ? `${bare} %` : bare;
    })
    .join(' + ');
}

/** Lines the game prints for one modifier; "+# to Armour" and "+# to Evasion Rating" can be a single prefix. */
export const lineCount = (kind: AffixKind) => kind.tiers[0].text.split(' / ').length;

/** The format the trade site uses: "#% increased Attack Speed". */
const nameEn = (text: string) => text.replace(/\(?\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\)?/g, '#').replaceAll(' / ', ', ');

export function buildKinds(pool: ResolvedWeaponPool): AffixKind[] {
  const kinds = new Map<string, AffixKind & { tiers: ResolvedMod[]; groups: Set<string> }>();
  const add = (mods: readonly ResolvedMod[], source: AffixSource) => {
    const weight = { P: 0, S: 0 };
    for (const m of mods) weight[m.side] += m.weight;
    for (const m of mods) {
      const runePart = source === 'roll' && m.runeId ? `:rune:${m.runeId}:${m.id.replace(/\d+$/, '')}` : '';
      const key = `${source}|${m.side}|${m.primaryGroup}|${m.stats.join('+')}${runePart}`;
      let kind = kinds.get(key);
      if (!kind) {
        kind = {
          key,
          label: { zh: '', en: '' },
          side: m.side,
          source,
          groups: new Set(),
          tiers: [],
          sideWeight: weight[m.side],
          ...(source === 'roll' && m.runeId ? { runeId: m.runeId } : {}),
        };
        kinds.set(key, kind);
      }
      kind.tiers.push(m);
      for (const g of m.groups) kind.groups.add(g);
    }
  };
  add([...pool.prefixes, ...pool.suffixes], 'roll');
  add(pool.essenceMods, 'essence');
  add([...pool.desecratedPrefixes, ...pool.desecratedSuffixes], 'abyss');
  add(pool.bloodmarkedSuffixes, 'bloodmark');
  add(pool.heldOnlyMods.filter((m) => m.domain === 'item'), 'genesis');
  add(pool.heldOnlyMods.filter((m) => m.domain === 'desecrated'), 'otherworldly');
  const out: AffixKind[] = [...kinds.values()].map((k) => {
    const tiers = k.tiers.sort((a, b) => b.requiredLevel - a.requiredLevel);
    const { text, textZh = text } = tiers[0];
    // With a single tier the numbers are part of what it is.
    const label = tiers.length === 1 ? { zh: textZh, en: text } : { zh: nameZh(textZh), en: nameEn(text) };
    return { ...k, label, tiers };
  });

  const suffixWeight = pool.suffixes.reduce((s, m) => s + m.weight, 0);
  const resDef = resolvePoolMemberGroups(pool, 'any_res', true);
  if (resDef) {
    const commonMax = poolCommonMaxReq(pool, ELE_RES_GROUPS);
    const fireTiers = pool.suffixes
      .filter((m) => m.primaryGroup === ELE_RES_GROUPS[0] && m.requiredLevel <= commonMax)
      .sort((a, b) => b.requiredLevel - a.requiredLevel)
      .map((m) => ({
        ...m,
        text: m.text.replace('Fire Resistance', 'Elemental Resistance'),
        ...(m.textZh ? { textZh: m.textZh.replace('火焰抗性', '元素抗性') } : {}),
      }));
    const eleSet = new Set<string>(ELE_RES_GROUPS);
    const memberTiers = pool.suffixes.filter((m) => eleSet.has(m.primaryGroup));
    const extraTiers = pool.suffixes
      .filter((m) => m.primaryGroup === CHAOS_RES_GROUP)
      .sort((a, b) => b.requiredLevel - a.requiredLevel);
    if (fireTiers.length > 0) {
      out.push({
        key: 'pool|S|any_res',
        label: { zh: '任意抗性', en: 'Any Resistance' },
        side: 'S',
        source: 'roll',
        groups: eleSet,
        tiers: fireTiers,
        sideWeight: suffixWeight,
        pool: {
          id: 'any_res',
          symGroups: ELE_RES_GROUPS,
          memberTiers,
          extraGroup: CHAOS_RES_GROUP,
          extraTiers,
        },
      });
    }
  }
  const attrAvail = ATTR_GROUPS.filter((g) => pool.suffixes.some((m) => m.primaryGroup === g));
  if (attrAvail.length >= 2) {
    const attrShortZh: Readonly<Record<string, string>> = { Strength: '力量', Dexterity: '敏捷', Intelligence: '智慧' };
    const attrShortEn: Readonly<Record<string, string>> = { Strength: 'Str', Dexterity: 'Dex', Intelligence: 'Int' };
    const commonMax = poolCommonMaxReq(pool, attrAvail);
    const isAllAttr = attrAvail.length === ATTR_GROUPS.length;
    const firstGroup = attrAvail[0];
    const firstZh = attrShortZh[firstGroup] ?? firstGroup;
    const targetEn = isAllAttr ? 'Attribute' : attrAvail.map((g) => attrShortEn[g] ?? g).join('/');
    const targetZh = isAllAttr ? '屬性' : attrAvail.map((g) => attrShortZh[g] ?? g).join('/');
    const firstTiers = pool.suffixes
      .filter((m) => m.primaryGroup === firstGroup && m.requiredLevel <= commonMax)
      .sort((a, b) => b.requiredLevel - a.requiredLevel)
      .map((m) => ({
        ...m,
        text: m.text.replace(firstGroup, targetEn),
        ...(m.textZh ? { textZh: m.textZh.replace(firstZh, targetZh) } : {}),
      }));
    const attrSet = new Set<string>(attrAvail);
    const memberTiers = pool.suffixes.filter((m) => attrSet.has(m.primaryGroup));
    const label = isAllAttr
      ? { zh: '任意屬性', en: 'Any Attribute' }
      : { zh: `任意屬性（${targetZh}）`, en: `Any Attribute (${targetEn})` };
    if (firstTiers.length > 0) {
      out.push({
        key: 'pool|S|any_attr',
        label,
        side: 'S',
        source: 'roll',
        groups: attrSet,
        tiers: firstTiers,
        sideWeight: suffixWeight,
        pool: {
          id: 'any_attr',
          symGroups: attrAvail,
          memberTiers,
          extraGroup: null,
          extraTiers: [],
        },
      });
    }
  }
  return out;
}

/** Every affix a base can have at an item level, with optional active Warping Runes. */
export const kindsFor = (data: WeaponDataset, baseId: string, ilvl: number, runeIds?: readonly string[]) =>
  buildKinds(resolveWeaponPool(data, baseId, ilvl, DEFAULT_COMMUNITY_OVERLAY, runeIds));

/** An item can have one of these, but nothing the planner knows can add it, so it is only a target while the item has it. */
export const isHeldOnly = (kind: AffixKind) => kind.source === 'genesis' || kind.source === 'otherworldly';
/** Whether `kind` can be a target, given the Rare item it may have to be on already. */
export const canTarget = (kind: AffixKind, item: RarePlan | null) =>
  !isHeldOnly(kind) || Boolean(item?.mods.some((x) => kind.tiers.some((t) => t.id === x.modId)));
const isDesecrated = (kind: AffixKind) => kind.source === 'abyss' || kind.source === 'otherworldly';

export const accepted = (kind: AffixKind, minReq: number) => kind.tiers.filter((m) => m.requiredLevel >= minReq);

/** Share of one random roll on this side, for orbs without a minimum modifier level. */
export function rollChance(kind: AffixKind, minReq: number, includeChaos = false): number {
  if (kind.pool) {
    let w = kind.pool.memberTiers.reduce((a, m) => a + (m.requiredLevel >= minReq ? m.weight : 0), 0);
    if (includeChaos && kind.pool.extraTiers.length > 0) {
      const cMin = chaosMinReqForEle(minReq, kind.pool.extraTiers);
      if (cMin !== null) {
        w += kind.pool.extraTiers.reduce((a, m) => a + (m.requiredLevel >= cMin ? m.weight : 0), 0);
      }
    }
    return kind.sideWeight > 0 ? w / kind.sideWeight : 0;
  }
  const w = accepted(kind, minReq).reduce((a, m) => a + m.weight, 0);
  return kind.sideWeight > 0 ? w / kind.sideWeight : 0;
}

export function essenceFor(
  kind: AffixKind,
  minReq: number,
  itemClass: string,
  disabledEssenceTiers?: ReadonlySet<EssenceTier>
) {
  if (kind.source !== 'roll' && kind.source !== 'essence') return null;
  return findEssenceForMods(itemClass, new Set(accepted(kind, minReq).map((m) => m.id)), disabledEssenceTiers);
}

export const defaultMinReq = (kind: AffixKind) => kind.tiers[Math.min(1, kind.tiers.length - 1)].requiredLevel;

/** The picks that are targets by themselves, without those a modifier on the Magic item stands in for. */
export const activePicks = (picks: readonly Pick[], onMagic: readonly Held[]): readonly Pick[] =>
  picks.filter((p) => p.via !== 'follows' || !onMagic.some((h) => h.kind.key === p.key));

/** Picks once the player's item gets `kind`. None is dropped, so taking the modifier off again brings the pick back. */
export const picksAfterAdding = (picks: readonly Pick[], kind: AffixKind, rarity: 'magic' | 'rare'): readonly Pick[] =>
  picks.map((p) => {
    if (p.key !== kind.key) return p;
    const { via: _, ...own } = p;
    // A pick still at the default tier was not a choice of tier, so let it follow the item.
    return rarity === 'magic' && p.minReq === defaultMinReq(kind) ? { ...own, via: 'follows' } : own;
  });

/** Picks once a Rare item turns out not to have `kind`, and is left as `item`. */
export const picksAfterRemoving = (picks: readonly Pick[], kinds: readonly AffixKind[], kind: AffixKind, item: RarePlan): readonly Pick[] =>
  withoutLost(picks.filter((p) => p.key !== kind.key || p.via !== 'ticked'), kinds, item);

/** Drops targets nothing can add once the item no longer has them. */
export const withoutLost = (picks: readonly Pick[], kinds: readonly AffixKind[], item: RarePlan | null): readonly Pick[] =>
  picks.filter((p) => {
    const kind = kinds.find((k) => k.key === p.key);
    return !kind || canTarget(kind, item);
  });

/** Drops picks waiting behind the Magic item that `pool` now covers, because both can never be targets together. */
export const withoutAbsorbed = (picks: readonly Pick[], kinds: readonly AffixKind[], pool: AffixKind, pick: Pick): readonly Pick[] => {
  const groups = effectiveGroups(pool, pick);
  return picks.filter((p) => p.via !== 'follows' || ![...(kinds.find((k) => k.key === p.key)?.groups ?? [])].some((g) => groups.has(g)));
};

export const overlaps = (a: AffixKind, b: AffixKind) => [...a.groups].some((g) => b.groups.has(g));

/** Case and word order do not matter: "res fire" finds "+#% to Fire Resistance". */
export function matchesSearch(kind: AffixKind, query: string, locale: Locale): boolean {
  const label = kind.label[locale].toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => label.includes(word));
}

export type Clash =
  | { readonly code: 'sideFull'; readonly side: AffixSide }
  | { readonly code: 'sameGroup'; readonly other: AffixKind }
  | { readonly code: 'tooMany' }
  | { readonly code: 'oneAbyss' }
  | { readonly code: 'oneEssence' }
  | { readonly code: 'oneBloodmark' };

export type ClashEntry = AffixKind | { readonly kind: AffixKind; readonly pick?: Pick };
const asEntry = (e: ClashEntry): { readonly kind: AffixKind; readonly pick?: Pick } =>
  'kind' in e ? e : { kind: e, pick: undefined };

/** Why `kind` cannot join the affixes already chosen on one item, or null if it can. */
export function clashWith(
  kind: AffixKind,
  chosen: readonly ClashEntry[],
  profile: ItemCategoryProfile,
  slotsNeeded = 1,
  pick?: Pick
): Clash | null {
  const entries = chosen.map(asEntry);
  const used = entries.filter((c) => c.kind.side === kind.side).reduce((sum, c) => sum + slotsOf(c.pick), 0);
  if (used + slotsNeeded > profile.rareLimits[kind.side]) return { code: 'sideFull', side: kind.side };
  if (usedSlots(entries) + slotsNeeded > MAX_CANDIDATES) return { code: 'tooMany' };
  const myGroups = effectiveGroups(kind, pick);
  const clash = entries.find((c) => {
    const cg = effectiveGroups(c.kind, c.pick);
    return [...cg].some((g) => myGroups.has(g));
  });
  if (clash) return { code: 'sameGroup', other: clash.kind };
  if (isDesecrated(kind) && entries.some((c) => isDesecrated(c.kind))) return { code: 'oneAbyss' };
  if (kind.source === 'essence' && entries.some((c) => c.kind.source === 'essence')) return { code: 'oneEssence' };
  if (kind.source === 'bloodmark' && entries.some((c) => c.kind.source === 'bloodmark')) return { code: 'oneBloodmark' };
  return null;
}

export interface Held {
  readonly kind: AffixKind;
  readonly mod: ResolvedMod;
}

/** The modifier `modId` wherever it comes from, as a Rare item can hold it. */
export function findOnRare(kinds: readonly AffixKind[], modId: string): Held | null {
  for (const kind of kinds) {
    const mod = kind.tiers.find((t) => t.id === modId);
    if (mod) return { kind, mod };
  }
  return null;
}

/** The modifier `modId` as something a Magic item can hold on either side, or null if these affixes do not have it. */
export const findHeldById = (kinds: readonly AffixKind[], modId: string | null | undefined): Held | null =>
  modId ? findOnRare(kinds.filter((k) => k.source === 'roll'), modId) : null;

/** Sources a modifier can have, the usual one first. */
export const SOURCES_OF: Readonly<Record<AffixSource, readonly ModSource[]>> = {
  roll: ['plain', 'fractured', 'desecrated', 'crafted'],
  genesis: ['plain', 'fractured'],
  abyss: ['desecrated'],
  otherworldly: ['desecrated'],
  essence: ['crafted'],
  bloodmark: ['fractured'],
};

/** An item has at most one modifier of each source but `plain`, so giving it to one takes it from the others. */
export function withSource(mods: readonly RareMod[], kinds: readonly AffixKind[], modId: string, source: ModSource): readonly RareMod[] {
  return mods.map((x) => {
    if (x.modId === modId) return { modId, source };
    if (source === 'plain' || x.source !== source) return x;
    const kind = findOnRare(kinds, x.modId)?.kind;
    return kind && SOURCES_OF[kind.source].includes('plain') ? { ...x, source: 'plain' as const } : x;
  });
}

/** Whether another modifier can only ever have this source, which leaves none for `modId`. */
export const sourceTaken = (mods: readonly RareMod[], kinds: readonly AffixKind[], modId: string, source: ModSource) =>
  source !== 'plain' &&
  mods.some((x) => {
    const kind = x.modId !== modId && x.source === source ? findOnRare(kinds, x.modId)?.kind : null;
    return kind ? !SOURCES_OF[kind.source].includes('plain') : false;
  });

export const addRareMod = (mods: readonly RareMod[], kinds: readonly AffixKind[], held: Held): readonly RareMod[] => {
  const source = SOURCES_OF[held.kind.source][0];
  return withSource([...mods, { modId: held.mod.id, source }], kinds, held.mod.id, source);
};

/** Tells the player's items apart, for what depends on the exact one, such as its price. Empty for a fresh base. */
export const startKeyOf = (magic: MagicPlan | null, rare: RarePlan | null): string =>
  rare
    ? `rare:${rare.mods.map((x) => `${x.modId}/${x.source}`).sort().join()}`
    : heldMagic(magic)
    ? `magic:${[...magic!.modIds].sort().join()}`
    : '';

export function toRareStart(mods: readonly RareMod[]): RareStartSpec {
  const idOf = (source: ModSource) => mods.find((x) => x.source === source)?.modId;
  const [fractured, desecrated, crafted] = [idOf('fractured'), idOf('desecrated'), idOf('crafted')];
  return {
    modIds: mods.map((x) => x.modId),
    ...(fractured ? { fractured } : {}),
    ...(desecrated ? { desecrated } : {}),
    ...(crafted ? { crafted } : {}),
  };
}

/** The modifiers a Rare item of this base can really have together, and those it cannot. */
export function fitRare(mods: readonly RareMod[], kinds: readonly AffixKind[], profile: ItemCategoryProfile) {
  let kept: readonly RareMod[] = [];
  const onItem: AffixKind[] = [];
  const lost: RareMod[] = [];
  for (const x of mods) {
    const held = findOnRare(kinds, x.modId);
    if (!held || clashWith(held.kind, onItem, profile)) {
      lost.push(x);
      continue;
    }
    onItem.push(held.kind);
    const allowed = SOURCES_OF[held.kind.source];
    const source = allowed.includes(x.source) && !sourceTaken(kept, kinds, x.modId, x.source) ? x.source : allowed[0];
    kept = withSource([...kept, { modId: x.modId, source }], kinds, x.modId, source);
  }
  return { kept, lost };
}

/** The modifier `modId` as something a Magic item can hold on this side, or null if these affixes do not have it. */
export function findHeld(kinds: readonly AffixKind[], side: AffixSide, modId: string | null | undefined): Held | null {
  if (!modId) return null;
  for (const kind of kinds) {
    if (kind.source !== 'roll' || kind.side !== side) continue;
    const mod = kind.tiers.find((t) => t.id === modId);
    if (mod) return { kind, mod };
  }
  return null;
}

/** Whether a modifier already on the item can be a target of its own, next to the ones the player picked. */
export function canKeep(held: Held, picked: readonly ClashEntry[], profile: ItemCategoryProfile) {
  return clashWith(held.kind, picked, profile) === null;
}

export function toTarget(kind: AffixKind, minReqOrPick: number | Pick): CraftingTargetSpec {
  const minReq = typeof minReqOrPick === 'number' ? minReqOrPick : minReqOrPick.minReq;
  const pick = typeof minReqOrPick === 'number' ? undefined : minReqOrPick;
  if (kind.pool) {
    const includeChaos = Boolean(pick?.includeChaos && kind.pool.extraGroup && kind.pool.extraTiers.length > 0);
    return {
      id: kind.key,
      label: kind.label.en,
      side: kind.side,
      isDesecrated: false,
      group: kind.tiers[0].primaryGroup,
      minReq,
      pool: { id: kind.pool.id, count: pick?.count ?? 1, ...(includeChaos ? { includeChaos: true } : {}) },
    };
  }
  return {
    id: kind.key,
    label: kind.label.en,
    side: kind.side,
    isDesecrated: isDesecrated(kind),
    isEssenceOnly: kind.source === 'essence',
    isBloodmarked: kind.source === 'bloodmark',
    ...(isHeldOnly(kind) ? { isHeldOnly: true } : {}),
    group: kind.tiers[0].primaryGroup,
    modIds: accepted(kind, minReq).map((m) => m.id),
    minReq,
  };
}

/** Carry picks over to another base or item level, dropping what that item cannot have. */
export function carryPicks(
  picks: readonly Pick[],
  from: readonly AffixKind[],
  to: readonly AffixKind[],
  profile: ItemCategoryProfile
) {
  const room = { ...pickingProfile(profile).rareLimits };
  const kept: Pick[] = [];
  const dropped: AffixKind[] = [];
  for (const p of picks) {
    const kind = to.find((k) => k.key === p.key);
    if (kind?.pool) {
      const includeChaos = Boolean(p.includeChaos && kind.pool.extraGroup && kind.pool.extraTiers.length > 0);
      const maxCount = Math.min(kind.pool.symGroups.length + (includeChaos ? 1 : 0), room[kind.side], profile.rareLimits[kind.side]);
      if (maxCount >= 1) {
        const count = Math.min(p.count ?? 1, maxCount);
        room[kind.side] -= count;
        kept.push({
          key: p.key,
          minReq: Math.min(p.minReq, kind.tiers[0].requiredLevel),
          count,
          ...(includeChaos ? { includeChaos: true } : {}),
        });
      } else {
        dropped.push(kind);
      }
      continue;
    }
    if (kind && room[kind.side] > 0) {
      room[kind.side]--;
      kept.push({ key: p.key, minReq: Math.min(p.minReq, kind.tiers[0].requiredLevel), ...(p.via ? { via: p.via } : {}) });
    } else {
      const lost = kind ?? from.find((k) => k.key === p.key);
      if (lost) dropped.push(lost);
    }
  }
  return { kept, dropped };
}

/** Carry a starting Magic item's modifiers over to another base or item level, clearing any that no longer fit. */
export function carryMagic(
  magic: MagicPlan | null,
  from: readonly AffixKind[],
  to: readonly AffixKind[],
  profile: ItemCategoryProfile
): { magic: MagicPlan | null; dropped: AffixKind[] } {
  if (!magic) return { magic: null, dropped: [] };
  const room = { ...profile.magicLimits };
  const kept: Held[] = [];
  const dropped: AffixKind[] = [];
  for (const modId of magic.modIds) {
    const held = canStartFromMagic(profile) ? findHeldById(to, modId) : null;
    if (
      held &&
      room[held.kind.side] > 0 &&
      !kept.some((existing) => modsShareGroup(existing.mod, held.mod))
    ) {
      room[held.kind.side]--;
      kept.push(held);
    } else {
      const lost = findHeldById(from, modId);
      if (lost) dropped.push(lost.kind);
    }
  }
  return {
    magic: kept.length > 0 ? { modIds: kept.map((h) => h.mod.id) } : null,
    dropped,
  };
}
