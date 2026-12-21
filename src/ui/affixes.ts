import type { Locale } from '../i18n/locale';
import type { AffixSide, CraftingTargetSpec, ItemCategoryProfile, ResolvedMod, ResolvedWeaponPool } from '../data/types';
import { findEssenceForMods } from '../rules/mechanicsRegistry';

export type AffixSource = 'roll' | 'abyss' | 'essence';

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
  readonly prefixId: string | null;
  readonly suffixId: string | null;
}

/** An item with no modifiers is a white base, not a Magic item waiting to be filled in. */
export const heldMagic = (magic: MagicPlan | null) => (magic?.prefixId || magic?.suffixId ? magic : null);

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
  return [...kinds.values()].map((k) => {
    const tiers = k.tiers.sort((a, b) => b.requiredLevel - a.requiredLevel);
    const { text, textZh = text } = tiers[0];
    // With a single tier the numbers are part of what it is.
    const label = tiers.length === 1 ? { zh: textZh, en: text } : { zh: nameZh(textZh), en: nameEn(text) };
    return { ...k, label, tiers };
  });
}

export const accepted = (kind: AffixKind, minReq: number) => kind.tiers.filter((m) => m.requiredLevel >= minReq);

/** Share of one random roll on this side, for orbs without a minimum modifier level. */
export function rollChance(kind: AffixKind, minReq: number): number {
  const w = accepted(kind, minReq).reduce((a, m) => a + m.weight, 0);
  return kind.sideWeight > 0 ? w / kind.sideWeight : 0;
}

export function essenceFor(kind: AffixKind, minReq: number, itemClass: string) {
  if (kind.source === 'abyss') return null;
  return findEssenceForMods(itemClass, new Set(accepted(kind, minReq).map((m) => m.id)));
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
  | { readonly code: 'oneAbyss' };

/** Why `kind` cannot join the affixes already chosen on one item, or null if it can. */
export function clashWith(kind: AffixKind, chosen: readonly AffixKind[], profile: ItemCategoryProfile): Clash | null {
  const maxSide = kind.side === 'P' ? profile.maxPrefixes : profile.maxSuffixes;
  if (chosen.filter((c) => c.side === kind.side).length >= maxSide) return { code: 'sideFull', side: kind.side };
  const clash = chosen.find((c) => overlaps(c, kind));
  if (clash) return { code: 'sameGroup', other: clash };
  if (kind.source === 'abyss' && chosen.some((c) => c.source === 'abyss')) return { code: 'oneAbyss' };
  return null;
}

export interface Held {
  readonly kind: AffixKind;
  readonly mod: ResolvedMod;
}

/** Whether a modifier already on the item can be a target of its own, next to the ones the player picked. */
export const canKeep = (held: Held, picked: readonly AffixKind[], profile: ItemCategoryProfile) =>
  clashWith(held.kind, picked, profile) === null;

export function toTarget(kind: AffixKind, minReq: number): CraftingTargetSpec {
  return {
    id: kind.key,
    label: kind.label.en,
    side: kind.side,
    isDesecrated: kind.source === 'abyss',
    isEssenceOnly: kind.source === 'essence',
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
  const room = { P: profile.maxPrefixes as number, S: profile.maxSuffixes as number };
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
  to: readonly AffixKind[]
): { magic: MagicPlan | null; dropped: AffixKind[] } {
  if (!magic) return { magic: null, dropped: [] };
  const findRoll = (kinds: readonly AffixKind[], side: AffixSide, modId: string) =>
    kinds.find((k) => k.source === 'roll' && k.side === side && k.tiers.some((m) => m.id === modId));
  const dropped: AffixKind[] = [];

  let prefixId = magic.prefixId;
  const pKind = prefixId ? findRoll(to, 'P', prefixId) : undefined;
  if (prefixId && !pKind) {
    const lost = findRoll(from, 'P', prefixId);
    if (lost) dropped.push(lost);
    prefixId = null;
  }

  let suffixId = magic.suffixId;
  let sKind = suffixId ? findRoll(to, 'S', suffixId) : undefined;
  if (suffixId && !sKind) {
    const lost = findRoll(from, 'S', suffixId);
    if (lost) dropped.push(lost);
    suffixId = null;
  }

  if (prefixId && suffixId && pKind && sKind) {
    const pMod = pKind.tiers.find((m) => m.id === prefixId)!;
    const sMod = sKind.tiers.find((m) => m.id === suffixId)!;
    if (pMod.groups.some((g) => sMod.groups.includes(g))) {
      dropped.push(sKind);
      suffixId = null;
      sKind = undefined;
    }
  }

  return { magic: { prefixId, suffixId }, dropped };
}
