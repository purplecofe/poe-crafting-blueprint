import type { AffixSide, WeaponDataset, ResolvedMod } from '../data/types';
import { accepted, effectiveGroups, findHeldById, findOnRare, kindsFor, poolMatchesMod, slotsOf, type AffixKind, type Pick as AffixPick } from './affixes';
import { planFromHash, planToHash, type Plan, type PlanNote } from './planLink';

/** Rules for saved items that the page and the server share. */
export const MAX_NAME = 60;
export const MAX_ITEMS = 20;

/** Names are shown to other players, so nothing invisible, reordering or towering gets through. */
export function cleanName(raw: string): string {
  const text = raw
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, MAX_NAME).join('').trim();
}

export interface GearItem {
  readonly name: string;
  /** What `planToHash` writes, without the `#`. */
  readonly plan: string;
  /** `stamp` of the plan when it was saved. */
  readonly stamp: string;
}

/** What GET /api/sets answers with. */
export interface SharedSet {
  readonly code: string;
  readonly name: string;
  readonly updated: string;
  readonly items: readonly GearItem[];
}
export interface SharedItem extends GearItem {
  readonly set: { readonly code: string; readonly name: string };
}
export interface Page<T> {
  readonly found: readonly T[];
  readonly next: string | null;
}
/** Null for the kind that a request for more of the other leaves out. */
export interface Found {
  readonly sets: Page<SharedSet> | null;
  readonly items: Page<SharedItem> | null;
}

export interface Want {
  readonly key: string;
  readonly side: AffixSide;
  /** The lowest tier they accept. A flexible target has its generic wording first, then each modifier that counts. */
  readonly mods: readonly ResolvedMod[];
  readonly flexible: { readonly label: AffixKind['label']; readonly count: number; readonly chaos: boolean } | null;
}

export interface OpenedPlan {
  readonly plan: Plan;
  readonly note: PlanNote | null;
  readonly wants: readonly Want[];
  /** Changes when the plan would now mean something else, even if every id still exists. */
  readonly stamp: string;
}

function lowestAccepted(kind: AffixKind, pick: AffixPick): ResolvedMod[] {
  const own = accepted(kind, pick.minReq).slice(-1);
  if (!kind.pool) return own;
  const lowest = new Map<string, ResolvedMod>();
  for (const mod of [...kind.pool.memberTiers, ...kind.pool.extraTiers]) {
    const known = lowest.get(mod.primaryGroup);
    if (poolMatchesMod(kind, pick, mod) && (!known || mod.requiredLevel < known.requiredLevel)) lowest.set(mod.primaryGroup, mod);
  }
  return [...own, ...lowest.values()];
}

export function openPlan(data: WeaponDataset, hash: string): OpenedPlan {
  const { plan, note } = planFromHash(data, hash);
  if (!plan.base) return { plan, note, wants: [], stamp: '' };
  const kinds = kindsFor(data, plan.base.id, plan.ilvl, plan.runes);
  const picked = plan.picks.flatMap((pick) => {
    const kind = kinds.find((k) => k.key === pick.key);
    return kind ? [{ kind, pick }] : [];
  });
  // What a Magic start already has is wanted too, unless the player picked another tier for it or a flexible target takes it.
  const held = (plan.magic?.modIds ?? []).flatMap((id) => findHeldById(kinds, id) ?? []);
  const taken = (h: AffixKind) => picked.some((p) => p.kind === h || (p.kind.pool && [...effectiveGroups(p.kind, p.pick)].some((g) => h.groups.has(g))));
  const wants: Want[] = [
    ...held.filter((h) => !taken(h.kind)).map((h) => ({ key: h.kind.key, side: h.kind.side, mods: [h.mod], flexible: null })),
    ...picked.map(({ kind, pick }) => ({
      key: kind.key,
      side: kind.side,
      mods: lowestAccepted(kind, pick),
      flexible: kind.pool ? { label: kind.label, count: slotsOf(pick), chaos: pick.includeChaos === true } : null,
    })),
  ];
  const start = [...held, ...(plan.rare?.mods ?? []).flatMap((x) => findOnRare(kinds, x.modId) ?? [])].map((h) => h.mod);
  const meaning = [planToHash(plan, kinds), ...[...wants.flatMap((w) => w.mods), ...start].map((x) => `${x.requiredLevel} ${x.text}`)].join('\n');
  // FNV-1a: this only has to notice a data change, not resist anyone.
  let n = 0x811c9dc5;
  for (let i = 0; i < meaning.length; i++) n = Math.imul(n ^ meaning.charCodeAt(i), 0x01000193);
  return { plan, note, wants, stamp: (n >>> 0).toString(36) };
}

/** Why a saved plan is no longer what its player made, or null while it still is. */
export function staleness(opened: OpenedPlan, saved: Pick<GearItem, 'plan' | 'stamp'>): PlanNote | { readonly code: 'changed' } | null {
  return opened.note ?? (opened.stamp && opened.stamp === saved.stamp ? null : { code: 'changed' });
}
