import { resolveWeaponPool } from '../data/loader';
import {
  ALL_MECHANISMS_ENABLED,
  getItemProfile,
  type CurrencyTier,
  type MechanismId,
  type WeaponBase,
  type WeaponDataset,
} from '../data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../data/weightOverlay';
import { accepted, buildKinds, clashWith, type AffixKind, type Pick } from './affixes';

/** Everything the player chose; enough to solve the same route again. */
export interface Plan {
  readonly base: WeaponBase | null;
  readonly ilvl: number;
  readonly picks: readonly Pick[];
  readonly mechs: Readonly<Record<MechanismId, boolean>>;
  readonly orbTier: CurrencyTier;
}

export const DEFAULT_PLAN: Plan = { base: null, ilvl: 82, picks: [], mechs: ALL_MECHANISMS_ENABLED, orbTier: 'perfect' };

const ID_PREFIX = 'Metadata/';
const OPTIONAL_MECHS: readonly MechanismId[] = ['essences', 'omens', 'fracture', 'desecration'];
const isOrbTier = (s: string | null): s is CurrencyTier => s === 'normal' || s === 'greater' || s === 'perfect';

/**
 * URL fragment for a plan, or '' before a base is chosen. Each affix is stored as the id of its lowest
 * accepted mod, because pick keys contain display text that a data sync can change.
 */
export function planToHash(plan: Plan, kinds: readonly AffixKind[]): string {
  if (!plan.base) return '';
  const q = new URLSearchParams({ base: plan.base.id.replace(ID_PREFIX, ''), ilvl: String(plan.ilvl) });
  const mods = plan.picks.flatMap((p) => {
    const kind = kinds.find((k) => k.key === p.key);
    return kind ? accepted(kind, p.minReq).slice(-1).map((m) => m.id) : [];
  });
  if (mods.length) q.set('mods', mods.join(','));
  const off = OPTIONAL_MECHS.filter((m) => !plan.mechs[m]);
  if (off.length) q.set('off', off.join(','));
  if (plan.orbTier !== DEFAULT_PLAN.orbTier) q.set('orb', plan.orbTier);
  return `#${q.toString().replace(/%2F/g, '/').replace(/%2C/g, ',').replace(/%3A/g, ':')}`;
}

/** Links are hand-editable and outlive data syncs, so anything that no longer fits is dropped with a note. */
export function planFromHash(data: WeaponDataset, hash: string): { plan: Plan; note: string | null } {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const baseId = q.get('base');
  if (!baseId) return { plan: DEFAULT_PLAN, note: null };
  const base = data.bases.find((b) => b.id === ID_PREFIX + baseId);
  if (!base) return { plan: DEFAULT_PLAN, note: '找不到連結裡的底子，請重新選一個。' };

  const level = Number(q.get('ilvl') ?? DEFAULT_PLAN.ilvl);
  const ilvl = Number.isInteger(level) && level >= 1 && level <= 86 ? level : DEFAULT_PLAN.ilvl;
  const kinds = buildKinds(resolveWeaponPool(data, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY));
  const profile = getItemProfile(base.itemClass);
  const ids = q.get('mods')?.split(',').filter(Boolean) ?? [];
  const chosen: AffixKind[] = [];
  const picks: Pick[] = [];
  for (const id of ids) {
    const kind = kinds.find((k) => k.tiers.some((m) => m.id === id));
    if (!kind || clashWith(kind, chosen, profile)) continue;
    chosen.push(kind);
    picks.push({ key: kind.key, minReq: kind.tiers.find((m) => m.id === id)!.requiredLevel });
  }

  const off = new Set(q.get('off')?.split(','));
  const mechs = { ...ALL_MECHANISMS_ENABLED };
  for (const m of OPTIONAL_MECHS) mechs[m] = !off.has(m);
  const orb = q.get('orb');
  const lost = ids.length - picks.length;
  return {
    plan: { base, ilvl, picks, mechs, orbTier: isOrbTier(orb) ? orb : DEFAULT_PLAN.orbTier },
    note: lost ? `連結裡有 ${lost} 條詞綴不能用在這個底子上，已經拿掉` : null,
  };
}
