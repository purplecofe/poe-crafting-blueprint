import { resolveWeaponPool } from '../data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  canStartFromMagic,
  CURRENCY_TIER_ORDER,
  MAX_ITEM_LEVEL,
  modsShareGroup,
  OPTIONAL_MECHANISMS,
  profileOfBase,
  type CurrencyTier,
  type MechanismId,
  type WeaponBase,
  type WeaponDataset,
} from '../data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../data/weightOverlay';
import { accepted, buildKinds, clashWith, findHeld, type AffixKind, type MagicPlan, type Pick } from './affixes';
import type { ItemRejection } from './itemText';

/** Everything the player chose; enough to solve the same route again. */
export interface Plan {
  readonly base: WeaponBase | null;
  readonly ilvl: number;
  readonly picks: readonly Pick[];
  readonly mechs: Readonly<Record<MechanismId, boolean>>;
  readonly orbTier: CurrencyTier;
  readonly magic: MagicPlan | null;
}

export const DEFAULT_PLAN: Plan = {
  base: null,
  ilvl: 82,
  picks: [],
  mechs: ALL_MECHANISMS_ENABLED,
  orbTier: 'perfect',
  magic: null,
};

const ID_PREFIX = 'Metadata/';
const isOrbTier = (s: string | null): s is CurrencyTier => CURRENCY_TIER_ORDER.some((t) => t === s);

/**
 * URL fragment for a plan, or '' before a base is chosen. Each affix is stored as the id of its lowest
 * accepted mod, because mod ids are short and outlive changes to how affixes are grouped.
 */
export function planToHash(plan: Plan, kinds: readonly AffixKind[]): string {
  if (!plan.base) return '';
  const q = new URLSearchParams({ base: plan.base.id.replace(ID_PREFIX, ''), ilvl: String(plan.ilvl) });
  const mods = plan.picks.flatMap((p) => {
    const kind = kinds.find((k) => k.key === p.key);
    return kind ? accepted(kind, p.minReq).slice(-1).map((m) => m.id) : [];
  });
  if (mods.length) q.set('mods', mods.join(','));
  const off = OPTIONAL_MECHANISMS.filter((m) => !plan.mechs[m]);
  if (off.length) q.set('off', off.join(','));
  if (plan.orbTier !== DEFAULT_PLAN.orbTier) q.set('orb', plan.orbTier);
  if (plan.magic !== null) {
    const pId = findHeld(kinds, 'P', plan.magic.prefixId)?.mod.id ?? '';
    const sId = findHeld(kinds, 'S', plan.magic.suffixId)?.mod.id ?? '';
    q.set('blue', `${pId},${sId}`);
  }
  return `#${q.toString().replace(/%2F/g, '/').replace(/%2C/g, ',').replace(/%3A/g, ':')}`;
}

const RETURN_KEY = 'plan';

/** Keep the plan's fragment while the player reads the FAQ in the same tab. Storage throws when site data is blocked. */
export function rememberPlan(hash: string): void {
  try {
    sessionStorage.setItem(RETURN_KEY, hash);
  } catch {}
}

export function rememberedPlan(): string {
  try {
    return sessionStorage.getItem(RETURN_KEY) ?? '';
  } catch {
    return '';
  }
}

/** What a paste did, or why the plan is not what the player asked for. */
export type PlanNote =
  | { readonly code: 'baseGone' }
  | { readonly code: 'affixesLost'; readonly count: number }
  | { readonly code: 'affixesDropped'; readonly kinds: readonly AffixKind[] }
  | { readonly code: 'itemImported'; readonly count: number; readonly skipped: readonly string[] }
  | { readonly code: 'itemRejected'; readonly reason: ItemRejection };

/** Links are hand-editable and outlive data syncs, so anything that no longer fits is dropped with a note. */
export function planFromHash(data: WeaponDataset, hash: string): { plan: Plan; note: PlanNote | null } {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const baseId = q.get('base');
  if (!baseId) return { plan: DEFAULT_PLAN, note: null };
  const base = data.bases.find((b) => b.id === ID_PREFIX + baseId);
  if (!base) return { plan: DEFAULT_PLAN, note: { code: 'baseGone' } };

  const level = Number(q.get('ilvl') ?? DEFAULT_PLAN.ilvl);
  const ilvl = Number.isInteger(level) && level >= 1 && level <= MAX_ITEM_LEVEL ? level : DEFAULT_PLAN.ilvl;
  const pool = resolveWeaponPool(data, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY);
  const kinds = buildKinds(pool);
  const profile = profileOfBase(base);
  const ids = q.get('mods')?.split(',').filter(Boolean) ?? [];
  const chosen: AffixKind[] = [];
  const picks: Pick[] = [];
  for (const id of ids) {
    const kind = kinds.find((k) => k.tiers.some((m) => m.id === id));
    if (!kind || clashWith(kind, chosen, profile)) continue;
    chosen.push(kind);
    picks.push({ key: kind.key, minReq: kind.tiers.find((m) => m.id === id)!.requiredLevel });
  }

  let magic: MagicPlan | null = null;
  let magicLost = 0;
  const rawBlue = q.get('blue');
  if (rawBlue !== null) {
    const [rawP = '', rawS = ''] = rawBlue.split(',');
    const canHold = canStartFromMagic(profile);
    const pMod = rawP && canHold ? pool.prefixes.find((m) => m.id === rawP) : undefined;
    let sMod = rawS && canHold ? pool.suffixes.find((m) => m.id === rawS) : undefined;
    magicLost = (rawP && !pMod ? 1 : 0) + (rawS && !sMod ? 1 : 0);
    if (pMod && sMod && modsShareGroup(pMod, sMod)) {
      sMod = undefined;
      magicLost++;
    }
    magic = { prefixId: pMod?.id ?? null, suffixId: sMod?.id ?? null };
  }

  const off = new Set(q.get('off')?.split(','));
  const mechs = { ...ALL_MECHANISMS_ENABLED };
  for (const m of OPTIONAL_MECHANISMS) mechs[m] = !off.has(m);
  const orb = q.get('orb');
  const lost = ids.length - picks.length + magicLost;
  return {
    plan: { base, ilvl, picks, mechs, orbTier: isOrbTier(orb) ? orb : DEFAULT_PLAN.orbTier, magic },
    note: lost ? { code: 'affixesLost', count: lost } : null,
  };
}
