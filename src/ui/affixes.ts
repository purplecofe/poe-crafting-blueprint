import type { Locale } from '../i18n/locale';
import { resolveWeaponPool } from '../data/loader';
import {
  canStartFromMagic,
  modsShareGroup,
  type AffixSide,
  type CraftingTargetSpec,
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
}

export interface Pick {
  readonly key: string;
  /** Lowest accepted tier is the one at this required level. */
  readonly minReq: number;
}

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

/** The format the trade site uses: "#% increased Attack Speed". */
const nameEn = (text: string) => text.replace(/\(?\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\)?/g, '#').replaceAll(' / ', ', ');

export function buildKinds(pool: ResolvedWeaponPool): AffixKind[] {
  const kinds = new Map<string, AffixKind & { tiers: ResolvedMod[]; groups: Set<string> }>();
  const add = (mods: readonly ResolvedMod[], source: AffixSource) => {
    const weight = { P: 0, S: 0 };
    for (const m of mods) weight[m.side] += m.weight;
    for (const m of mods) {
      const key = `${source}|${m.side}|${m.primaryGroup}|${m.stats.join('+')}`;
      let kind = kinds.get(key);
      if (!kind) {
        kind = { key, label: { zh: '', en: '' }, side: m.side, source, groups: new Set(), tiers: [], sideWeight: weight[m.side] };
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
  return [...kinds.values()].map((k) => {
    const tiers = k.tiers.sort((a, b) => b.requiredLevel - a.requiredLevel);
    const { text, textZh = text } = tiers[0];
    // With a single tier the numbers are part of what it is.
    const label = tiers.length === 1 ? { zh: textZh, en: text } : { zh: nameZh(textZh), en: nameEn(text) };
    return { ...k, label, tiers };
  });
}

/** Every affix a base can have at an item level. */
export function kindsFor(data: WeaponDataset, baseId: string, ilvl: number): readonly AffixKind[] {
  const cache = kindsCache.get(data) ?? new Map<string, readonly AffixKind[]>();
  kindsCache.set(data, cache);
  const key = `${baseId} ${ilvl}`;
  let kinds = cache.get(key);
  if (!kinds) {
    kinds = buildKinds(resolveWeaponPool(data, baseId, ilvl, DEFAULT_COMMUNITY_OVERLAY));
    if (cache.size >= MAX_KINDS) cache.clear();
    cache.set(key, kinds);
  }
  return kinds;
}
const kindsCache = new WeakMap<WeaponDataset, Map<string, readonly AffixKind[]>>();
/** Bounded, because the server reads plans from anyone. One page of search results needs up to 220. */
const MAX_KINDS = 256;

/** An item can have one of these, but nothing the planner knows can add it, so it is only a target while the item has it. */
export const isHeldOnly = (kind: AffixKind) => kind.source === 'genesis' || kind.source === 'otherworldly';
/** Whether `kind` can be a target, given the Rare item it may have to be on already. */
export const canTarget = (kind: AffixKind, item: RarePlan | null) =>
  !isHeldOnly(kind) || Boolean(item?.mods.some((x) => kind.tiers.some((t) => t.id === x.modId)));
const isDesecrated = (kind: AffixKind) => kind.source === 'abyss' || kind.source === 'otherworldly';

export const accepted = (kind: AffixKind, minReq: number) => kind.tiers.filter((m) => m.requiredLevel >= minReq);

/** Share of one random roll on this side, for orbs without a minimum modifier level. */
export function rollChance(kind: AffixKind, minReq: number): number {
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

export const overlaps = (a: AffixKind, b: AffixKind) => [...a.groups].some((g) => b.groups.has(g));

/** Case and word order do not matter: "res fire" finds "+#% to Fire Resistance". */
export function matchesSearch(kind: AffixKind, query: string, locale: Locale): boolean {
  const label = kind.label[locale].toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => label.includes(word));
}

export type Clash =
  | { readonly code: 'sideFull'; readonly side: AffixSide }
  | { readonly code: 'sameGroup'; readonly other: AffixKind }
  | { readonly code: 'oneAbyss' }
  | { readonly code: 'oneEssence' }
  | { readonly code: 'oneBloodmark' };

/** Why `kind` cannot join the affixes already chosen on one item, or null if it can. */
export function clashWith(kind: AffixKind, chosen: readonly AffixKind[], profile: ItemCategoryProfile): Clash | null {
  if (chosen.filter((c) => c.side === kind.side).length >= profile.rareLimits[kind.side]) return { code: 'sideFull', side: kind.side };
  const clash = chosen.find((c) => overlaps(c, kind));
  if (clash) return { code: 'sameGroup', other: clash };
  if (isDesecrated(kind) && chosen.some(isDesecrated)) return { code: 'oneAbyss' };
  if (kind.source === 'essence' && chosen.some((c) => c.source === 'essence')) return { code: 'oneEssence' };
  if (kind.source === 'bloodmark' && chosen.some((c) => c.source === 'bloodmark')) return { code: 'oneBloodmark' };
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
export const canKeep = (held: Held, picked: readonly AffixKind[], profile: ItemCategoryProfile) =>
  clashWith(held.kind, picked, profile) === null;

export function toTarget(kind: AffixKind, minReq: number): CraftingTargetSpec {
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
  const room = { ...profile.rareLimits };
  const kept: Pick[] = [];
  const dropped: AffixKind[] = [];
  for (const p of picks) {
    const kind = to.find((k) => k.key === p.key);
    if (kind && room[kind.side] > 0) {
      room[kind.side]--;
      kept.push({ key: p.key, minReq: Math.min(p.minReq, kind.tiers[0].requiredLevel) });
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
