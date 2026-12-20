import type { AffixSide, CraftingTargetSpec, ItemCategoryProfile, ResolvedMod, ResolvedWeaponPool } from '../data/types';
import { findEssenceForMods } from '../rules/mechanicsRegistry';

export type AffixSource = 'roll' | 'abyss' | 'essence';

/** One thing a player would call "an affix", with its tiers from best to worst. */
export interface AffixKind {
  readonly key: string;
  readonly label: string;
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

const NUM = String.raw`\(?[\d.]+(?:–[\d.]+)?\)?`;

function plainName(textZh: string): string {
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

export function buildKinds(pool: ResolvedWeaponPool): AffixKind[] {
  const kinds = new Map<string, AffixKind & { tiers: ResolvedMod[]; groups: Set<string> }>();
  const add = (mods: readonly ResolvedMod[], source: AffixSource) => {
    const weight = { P: 0, S: 0 };
    for (const m of mods) weight[m.side] += m.weight;
    for (const m of mods) {
      const label = plainName(m.textZh || m.text);
      const key = `${source}|${m.side}|${m.primaryGroup}|${label}`;
      let kind = kinds.get(key);
      if (!kind) {
        kind = { key, label, side: m.side, source, groups: new Set(), tiers: [], sideWeight: weight[m.side] };
        kinds.set(key, kind);
      }
      kind.tiers.push(m);
      for (const g of m.groups) kind.groups.add(g);
    }
  };
  add([...pool.prefixes, ...pool.suffixes], 'roll');
  add(pool.essenceMods, 'essence');
  add([...pool.desecratedPrefixes, ...pool.desecratedSuffixes], 'abyss');
  return [...kinds.values()].map((k) => ({
    ...k,
    // With a single tier the numbers are part of what it is.
    label: k.tiers.length === 1 ? k.tiers[0].textZh || k.tiers[0].text : k.label,
    tiers: k.tiers.sort((a, b) => b.requiredLevel - a.requiredLevel),
  }));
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

export const SIDE: Readonly<Record<AffixSide, string>> = { P: '前綴', S: '後綴' };

/** Why `kind` cannot join the affixes already chosen on one item, or null if it can. */
export function clashWith(kind: AffixKind, chosen: readonly AffixKind[], profile: ItemCategoryProfile): string | null {
  const maxSide = kind.side === 'P' ? profile.maxPrefixes : profile.maxSuffixes;
  if (chosen.filter((c) => c.side === kind.side).length >= maxSide) return `${SIDE[kind.side]}已滿`;
  const clash = chosen.find((c) => overlaps(c, kind));
  if (clash) return `和「${clash.label}」不能並存`;
  if (kind.source === 'abyss' && chosen.some((c) => c.source === 'abyss')) return '一件只能有一條深淵詞';
  return null;
}

export function toTarget(kind: AffixKind, minReq: number): CraftingTargetSpec {
  return {
    id: kind.key,
    label: kind.label,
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
  const dropped: string[] = [];
  for (const p of picks) {
    const kind = to.find((k) => k.key === p.key);
    if (kind && room[kind.side] > 0) {
      room[kind.side]--;
      kept.push({ key: p.key, minReq: Math.min(p.minReq, kind.tiers[0].requiredLevel) });
    } else {
      dropped.push((kind ?? from.find((k) => k.key === p.key))?.label ?? '');
    }
  }
  return { kept, dropped: dropped.filter(Boolean) };
}
