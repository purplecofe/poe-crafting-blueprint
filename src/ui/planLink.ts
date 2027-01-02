import { resolveWeaponPool } from '../data/loader';
import type { PlanOptionalParam } from '../planHashParams';
import {
  ALL_MECHANISMS_ENABLED,
  canStartFromMagic,
  CURRENCY_TIER_ORDER,
  MAX_ITEM_LEVEL,
  modsShareGroup,
  profileOfBase,
  resolveRunes,
  type AffixSide,
  type CraftingRuneId,
  type CurrencyTier,
  type MechanismId,
  type PriceUnit,
  type WeaponBase,
  type WeaponDataset,
} from '../data/types';
import { DEFAULT_BASE_PRICE, DEFAULT_PLAN_MODE, isBasePrice, type PlanMode } from '../data/effort';
import { DEFAULT_COMMUNITY_OVERLAY } from '../data/weightOverlay';
import {
  CURRENCY_GROUP_ORDER,
  CURRENCY_ITEMS_BY_GROUP,
  CURRENCY_TOGGLE_BY_ID,
  normalizeOffSet,
  offSetFromGoal,
  type CurrencyGroupId,
} from '../rules/mechanicsRegistry';
import { accepted, buildKinds, canTarget, clashWith, findHeldById, fitRare, pickingProfile, type AffixKind, type MagicPlan, type ModSource, type Need, type Pick, type RarePlan } from './affixes';
import type { ItemLock, ItemRejection } from './itemText';

/** Everything the player chose; enough to solve the same route again. */
export interface Plan {
  readonly base: WeaponBase | null;
  readonly ilvl: number;
  readonly picks: readonly Pick[];
  /** Sides that are done with fewer modifiers than could fit. */
  readonly need?: Need;
  readonly mechs: Readonly<Record<MechanismId, boolean>>;
  /** Individual currency toggle IDs turned off inside an otherwise active group. */
  readonly disabled?: readonly string[];
  readonly orbTier: CurrencyTier;
  readonly magic: MagicPlan | null;
  /** Set while the plan starts from a Rare item; `magic` is null then. */
  readonly rare?: RarePlan | null;
  /** Active Warping Runes socketed into the base item. */
  readonly runes?: readonly CraftingRuneId[];
  /** Optimization objective (`'balanced'` omitted in links as the default). */
  readonly mode?: PlanMode;
  /**
   * Price of one base to start from, in `basePriceUnit` (defaults to Exalted Orbs). Only used with prices. Absent while
   * it is the default for a fresh base, or while the player has not entered one for their own item.
   */
  readonly basePrice?: number;
  /** Currency unit for `basePrice`; omitted when `'exalted'`. */
  readonly basePriceUnit?: PriceUnit;
}

export const offSetOfPlan = (plan: { readonly mechs: Plan['mechs']; readonly disabled?: Plan['disabled'] }) =>
  offSetFromGoal(plan.mechs, plan.disabled);

/** Starts from an item of the player's own, whose price nobody can guess. */
const ownsItem = ({ magic, rare }: { readonly magic: MagicPlan | null; readonly rare?: RarePlan | null }) => Boolean(rare || magic?.modIds.length);

export const DEFAULT_PLAN: Plan = {
  base: null,
  ilvl: 82,
  picks: [],
  mechs: ALL_MECHANISMS_ENABLED,
  orbTier: 'perfect',
  magic: null,
};

/** `'balanced'` is the default and omitted from links; `'cost'` stays accepted when reading older links. */
const MODE_CODE: Readonly<Record<Exclude<PlanMode, 'balanced'>, string>> = {
  steps: 'steps',
  thrifty: 'thrifty',
  fast: 'fast',
};
const BASE_PRICE_SUFFIX: Readonly<Record<PriceUnit, string>> = { exalted: '', divine: 'div', chaos: 'c' };
const BASE_PRICE_UNIT: Readonly<Record<string, PriceUnit>> = { '': 'exalted', ex: 'exalted', div: 'divine', c: 'chaos' };
const SIDES = ['P', 'S'] as const;
const ID_PREFIX = 'Metadata/';
/** One letter after the modifier id; none for `plain`. An unread modifier is a bare `-`. */
const SOURCE_CODE: Readonly<Record<ModSource, string>> = { plain: '', fractured: ':f', desecrated: ':d', crafted: ':c' };
const UNREAD = '-';
const isOrbTier = (s: string | null): s is CurrencyTier => CURRENCY_TIER_ORDER.some((t) => t === s);
const setParam = (q: URLSearchParams, key: PlanOptionalParam, value: string) => q.set(key, value);
const getParam = (q: URLSearchParams, key: PlanOptionalParam) => q.get(key);

/**
 * URL fragment for a plan, or '' before a base is chosen. Each affix is stored as the id of its lowest
 * accepted mod, because mod ids are short and outlive changes to how affixes are grouped.
 */
export function planToHash(plan: Plan, kinds: readonly AffixKind[]): string {
  if (!plan.base) return '';
  const q = new URLSearchParams({ base: plan.base.id.replace(ID_PREFIX, ''), ilvl: String(plan.ilvl) });
  const mods = plan.picks.flatMap((p) => {
    const kind = kinds.find((k) => k.key === p.key);
    if (!kind) return [];
    const low = accepted(kind, p.minReq).slice(-1).map((m) => m.id);
    if (!low.length) return [];
    if (kind.pool) {
      const code = kind.pool.id === 'any_res' ? (p.includeChaos ? 'resc' : 'res') : 'attr';
      return [`pool:${code}:${p.count ?? 1}:${low[0]}`];
    }
    return low;
  });
  if (mods.length) setParam(q, 'mods', mods.join(','));
  const need = SIDES.flatMap((side) => (plan.need?.[side] ? [`${side.toLowerCase()}${plan.need[side]}`] : []));
  if (need.length) setParam(q, 'need', need.join(','));
  const offSet = offSetOfPlan(plan);
  const offTokens: string[] = [];
  for (const g of ['essences', 'omens', 'desecration', 'forgemark', 'bloodmark', 'orbs'] as const) {
    const items = CURRENCY_ITEMS_BY_GROUP[g];
    const offItems = items.filter((i) => offSet.has(i.id));
    if (offItems.length === 0) continue;
    const onItems = items.filter((i) => !offSet.has(i.id));
    if (offItems.length === items.length) {
      offTokens.push(g);
    } else if (items.length >= 4 && offItems.length > onItems.length + 1) {
      offTokens.push(g, ...onItems.map((i) => `+${i.id}`));
    } else {
      offTokens.push(...offItems.map((i) => i.id));
    }
  }
  if (offTokens.length) setParam(q, 'off', offTokens.join(','));
  if (plan.orbTier !== DEFAULT_PLAN.orbTier) setParam(q, 'orb', plan.orbTier);
  if (plan.magic !== null && plan.magic.modIds.length > 0) {
    const held = plan.magic.modIds
      .map((id) => findHeldById(kinds, id))
      .filter((h): h is NonNullable<typeof h> => h !== null);
    const ordered = [
      ...held.filter((h) => h.kind.side === 'P'),
      ...held.filter((h) => h.kind.side === 'S'),
    ];
    if (ordered.length > 0) setParam(q, 'blue', ordered.map((h) => h.mod.id).join(','));
  }
  if (plan.rare) {
    setParam(q, 'rare', [...plan.rare.mods.map((x) => x.modId + SOURCE_CODE[x.source]), ...plan.rare.unread.map(() => UNREAD)].join(','));
  }
  if (plan.runes?.length) setParam(q, 'runes', plan.runes.join(','));
  const effectiveMode: PlanMode = plan.mode ?? DEFAULT_PLAN_MODE;
  if (effectiveMode !== DEFAULT_PLAN_MODE) {
    setParam(q, 'mode', MODE_CODE[effectiveMode]);
  }
  if (effectiveMode !== 'steps') {
    const unit = plan.basePriceUnit ?? 'exalted';
    const price = plan.basePrice ?? DEFAULT_BASE_PRICE;
    const entered = plan.basePrice !== undefined && ownsItem(plan);
    if (entered || price !== DEFAULT_BASE_PRICE || unit !== 'exalted') {
      setParam(q, 'baseprice', `${price}${BASE_PRICE_SUFFIX[unit]}`);
    }
  }
  return `#${q.toString().replace(/%2F/g, '/').replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2B/g, '+')}`;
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
  | { readonly code: 'itemImported'; readonly count: number; readonly skipped: readonly string[]; readonly unread?: readonly string[] }
  | { readonly code: 'itemRejected'; readonly reason: ItemRejection }
  | { readonly code: 'itemLocked'; readonly reason: ItemLock };

/** Links are hand-editable and outlive data syncs, so anything that no longer fits is dropped with a note. */
export function planFromHash(data: WeaponDataset, hash: string): { plan: Plan; note: PlanNote | null } {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const baseId = q.get('base');
  if (!baseId) return { plan: DEFAULT_PLAN, note: null };
  const base = data.bases.find((b) => b.id === ID_PREFIX + baseId);
  if (!base) return { plan: DEFAULT_PLAN, note: { code: 'baseGone' } };

  const level = Number(q.get('ilvl') ?? DEFAULT_PLAN.ilvl);
  const ilvl = Number.isInteger(level) && level >= 1 && level <= MAX_ITEM_LEVEL ? level : DEFAULT_PLAN.ilvl;
  const rawRunes = getParam(q, 'runes')?.split(',').filter(Boolean);
  const resolvedRunes = resolveRunes(data, base, rawRunes);
  const runeIds = resolvedRunes.map((r) => r.id);
  const pool = resolveWeaponPool(data, base.id, ilvl, DEFAULT_COMMUNITY_OVERLAY, runeIds);
  const kinds = buildKinds(pool);
  const profile = profileOfBase(base, resolvedRunes);
  let rare: RarePlan | null = null;
  let rareLost = 0;
  const rawRare = getParam(q, 'rare')?.split(',').filter(Boolean);
  if (rawRare) {
    const mods = rawRare.filter((s) => s !== UNREAD).map((s) => {
      const source = (Object.keys(SOURCE_CODE) as ModSource[]).find((k) => SOURCE_CODE[k] && s.endsWith(SOURCE_CODE[k])) ?? 'plain';
      return { modId: s.slice(0, s.length - SOURCE_CODE[source].length), source };
    });
    const { kept, lost } = fitRare(mods, kinds, profile);
    rare = { mods: kept, unread: rawRare.filter((s) => s === UNREAD).map(() => '') };
    rareLost = lost.length;
  }

  const ids = getParam(q, 'mods')?.split(',').filter(Boolean) ?? [];
  const picking = pickingProfile(profile);
  const chosenEntries: { kind: AffixKind; pick: Pick }[] = [];
  const picks: Pick[] = [];
  for (const id of ids) {
    const pm = /^pool:(res|resc|attr):([1-4]):(\w+)$/.exec(id);
    if (pm) {
      const [, code, rawCount, modId] = pm;
      const poolId = code === 'attr' ? 'any_attr' : 'any_res';
      const count = Number(rawCount);
      const kind = kinds.find((k) => k.pool?.id === poolId && k.tiers.some((m) => m.id === modId));
      if (!kind?.pool) continue;
      const includeChaos = code === 'resc' && Boolean(kind.pool.extraGroup && kind.pool.extraTiers.length > 0);
      if (code === 'resc' && !includeChaos) continue;
      const maxCount = Math.min(profile.rareLimits.S, kind.pool.symGroups.length + (includeChaos ? 1 : 0));
      if (count < 1 || count > maxCount) continue;
      const pick: Pick = {
        key: kind.key,
        minReq: kind.tiers.find((m) => m.id === modId)!.requiredLevel,
        count,
        ...(includeChaos ? { includeChaos: true } : {}),
      };
      if (clashWith(kind, chosenEntries, picking, count, pick)) continue;
      chosenEntries.push({ kind, pick });
      picks.push(pick);
      continue;
    }
    const kind = kinds.find((k) => !k.pool && k.tiers.some((m) => m.id === id));
    if (!kind || clashWith(kind, chosenEntries, picking)) continue;
    if (!canTarget(kind, rare)) continue;
    const pick: Pick = { key: kind.key, minReq: kind.tiers.find((m) => m.id === id)!.requiredLevel };
    chosenEntries.push({ kind, pick });
    picks.push(pick);
  }

  const need: Partial<Record<AffixSide, number>> = {};
  for (const token of getParam(q, 'need')?.split(',') ?? []) {
    const side = SIDES.find((s) => s.toLowerCase() === token[0]);
    const count = Number(token.slice(1));
    if (side && Number.isInteger(count) && count >= 1 && count <= profile.rareLimits[side]) need[side] = count;
  }

  let magic: MagicPlan | null = null;
  let magicLost = 0;
  const rawBlue = getParam(q, 'blue');
  if (rawBlue !== null && !rare) {
    const rawIds = rawBlue.split(',').filter(Boolean);
    const canHold = canStartFromMagic(profile);
    const room = { ...profile.magicLimits };
    const keptMods: typeof pool.prefixes[number][] = [];
    for (const rawId of rawIds) {
      const mod = canHold ? (pool.prefixes.find((m) => m.id === rawId) ?? pool.suffixes.find((m) => m.id === rawId)) : undefined;
      if (!mod || room[mod.side] <= 0 || keptMods.some((existing) => modsShareGroup(existing, mod))) {
        magicLost++;
        continue;
      }
      room[mod.side]--;
      keptMods.push(mod);
    }
    magic = keptMods.length > 0 ? { modIds: keptMods.map((m) => m.id) } : null;
  }

  const offSet = new Set<string>();
  const rawOff = /(?:^|[#&])off=([^&]*)/.exec(hash)?.[1];
  for (const tok of rawOff ? decodeURIComponent(rawOff).split(',').filter(Boolean) : []) {
    if ((CURRENCY_GROUP_ORDER as readonly string[]).includes(tok)) {
      for (const item of CURRENCY_ITEMS_BY_GROUP[tok as CurrencyGroupId]) offSet.add(item.id);
    } else if (tok.startsWith('+')) {
      offSet.delete(tok.slice(1));
    } else if (CURRENCY_TOGGLE_BY_ID.has(tok)) {
      offSet.add(tok);
    }
  }
  const { mechs, disabled } = normalizeOffSet(offSet);
  const orb = getParam(q, 'orb');
  const rawMode = getParam(q, 'mode');
  const mode = (Object.keys(MODE_CODE) as (keyof typeof MODE_CODE)[]).find((k) => MODE_CODE[k] === rawMode);
  const effectiveMode: PlanMode = mode ?? DEFAULT_PLAN_MODE;
  const rawPrice = getParam(q, 'baseprice');
  const priceMatch = effectiveMode !== 'steps' && rawPrice ? /^(\d+(?:\.\d+)?)(ex|div|c)?$/i.exec(rawPrice) : null;
  const parsedPrice = priceMatch ? Number(priceMatch[1]) : NaN;
  const parsedUnit = priceMatch ? BASE_PRICE_UNIT[(priceMatch[2] ?? '').toLowerCase()] : undefined;
  const hasCustomPrice =
    parsedUnit !== undefined &&
    isBasePrice(parsedPrice) &&
    (ownsItem({ magic, rare }) || parsedPrice !== DEFAULT_BASE_PRICE || parsedUnit !== 'exalted');
  const basePrice = hasCustomPrice ? parsedPrice : undefined;
  const basePriceUnit = hasCustomPrice && parsedUnit !== 'exalted' ? parsedUnit : undefined;
  const lost = ids.length - picks.length + magicLost + rareLost;
  return {
    plan: {
      base,
      ilvl,
      picks,
      ...(need.P || need.S ? { need } : {}),
      mechs,
      ...(disabled ? { disabled } : {}),
      orbTier: isOrbTier(orb) ? orb : DEFAULT_PLAN.orbTier,
      magic,
      ...(rare ? { rare } : {}),
      ...(runeIds.length ? { runes: runeIds } : {}),
      ...(mode ? { mode } : {}),
      ...(basePrice !== undefined ? { basePrice } : {}),
      ...(basePriceUnit !== undefined ? { basePriceUnit } : {}),
    },
    note: lost ? { code: 'affixesLost', count: lost } : null,
  };
}
