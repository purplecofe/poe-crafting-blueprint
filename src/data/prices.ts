import type { EssenceOption, PriceBook, PriceRates, PriceSnapshot, PriceUnit, ResolvedPoolTarget } from './types';

export const POE_NINJA_CATEGORIES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Forgemarks', 'Runes'] as const;
export const POE_NINJA_USER_AGENT = 'poe-crafting-blueprint/0.1 (+https://github.com/purplecofe/poe-crafting-blueprint)';

interface NinjaLeague {
  readonly name?: unknown;
  readonly indexed?: unknown;
}

export function isPriceSnapshot(value: unknown): value is PriceSnapshot {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const r = v.rates as Record<string, unknown> | undefined;
  if (
    typeof v.league !== 'string' ||
    typeof v.updatedAt !== 'string' ||
    !r ||
    typeof r.exalted !== 'number' ||
    !Number.isFinite(r.exalted) ||
    r.exalted <= 0 ||
    typeof r.chaos !== 'number' ||
    !Number.isFinite(r.chaos) ||
    r.chaos <= 0 ||
    !v.pricesDiv ||
    typeof v.pricesDiv !== 'object' ||
    Array.isArray(v.pricesDiv)
  ) {
    return false;
  }
  const values = Object.values(v.pricesDiv as Record<string, unknown>);
  return values.length > 0 && values.some((p) => typeof p === 'number' && Number.isFinite(p) && p > 0);
}

/** Parse one poe.ninja PoE2 exchange overview payload into Divine-denominated prices. */
export function parseNinjaOverview(payload: unknown): { rates?: PriceRates; pricesDiv: Record<string, number> } {
  if (!payload || typeof payload !== 'object') return { pricesDiv: {} };
  const data = payload as Record<string, unknown>;
  const core = data.core as Record<string, unknown> | undefined;
  const rawRates = core?.rates as Record<string, unknown> | undefined;
  const rates =
    core?.primary === 'divine' &&
    rawRates &&
    typeof rawRates.exalted === 'number' &&
    rawRates.exalted > 0 &&
    typeof rawRates.chaos === 'number' &&
    rawRates.chaos > 0
      ? { exalted: rawRates.exalted, chaos: rawRates.chaos }
      : undefined;

  const lineById = new Map<string, number>();
  if (Array.isArray(data.lines)) {
    for (const raw of data.lines) {
      if (!raw || typeof raw !== 'object') continue;
      const line = raw as Record<string, unknown>;
      if (typeof line.id === 'string' && typeof line.primaryValue === 'number' && Number.isFinite(line.primaryValue) && line.primaryValue > 0) {
        lineById.set(line.id, line.primaryValue);
      }
    }
  }

  const pricesDiv: Record<string, number> = {};
  if (Array.isArray(data.items)) {
    for (const raw of data.items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      if (typeof item.id !== 'string' || typeof item.name !== 'string') continue;
      const price = lineById.get(item.id);
      if (price !== undefined) pricesDiv[item.name] = price;
    }
  }
  return { rates, pricesDiv };
}

export async function fetchNinjaSnapshot(fetchImpl: typeof fetch = fetch): Promise<PriceSnapshot> {
  const headers = { 'User-Agent': POE_NINJA_USER_AGENT };
  const idxRes = await fetchImpl('https://poe.ninja/poe2/api/data/index-state', { headers });
  if (!idxRes.ok) throw new Error(`poe.ninja index-state returned ${idxRes.status}`);
  const idxData = (await idxRes.json()) as { economyLeagues?: readonly NinjaLeague[] };
  const leagues = Array.isArray(idxData.economyLeagues) ? idxData.economyLeagues : [];
  const chosen = leagues.find((l) => l.indexed === true && typeof l.name === 'string') ?? leagues.find((l) => typeof l.name === 'string');
  if (!chosen || typeof chosen.name !== 'string') throw new Error('No active economy league found');
  const league = chosen.name;

  const payloads = await Promise.all(
    POE_NINJA_CATEGORIES.map(async (cat) => {
      const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(cat)}`;
      const res = await fetchImpl(url, { headers });
      if (!res.ok) throw new Error(`poe.ninja ${cat} returned ${res.status}`);
      return res.json() as Promise<unknown>;
    })
  );

  const pricesDiv: Record<string, number> = { 'Divine Orb': 1 };
  let rates: PriceRates | undefined;
  for (const payload of payloads) {
    const parsed = parseNinjaOverview(payload);
    if (!rates && parsed.rates) rates = parsed.rates;
    Object.assign(pricesDiv, parsed.pricesDiv);
  }
  if (!rates) throw new Error('poe.ninja exchange overview did not include Divine exchange rates');

  return { league, updatedAt: new Date().toISOString(), rates, pricesDiv };
}

/** Convert a Divine-denominated snapshot to Exalted Orbs. */
export function toExaltedPriceBook(snapshot: PriceSnapshot): PriceBook {
  const out: Record<string, number> = {};
  const exPerDiv = snapshot.rates.exalted;
  for (const [name, divPrice] of Object.entries(snapshot.pricesDiv)) {
    if (typeof divPrice === 'number' && Number.isFinite(divPrice) && divPrice >= 0) {
      out[name] = divPrice * exPerDiv;
    }
  }
  out['Exalted Orb'] = 1;
  out['Divine Orb'] = exPerDiv;
  return out;
}

export function fromExalted(ex: number, unit: PriceUnit, rates: PriceRates): number {
  if (unit === 'exalted') return ex;
  const div = ex / rates.exalted;
  return unit === 'divine' ? div : div * rates.chaos;
}

export function toExalted(amount: number, unit: PriceUnit, rates: PriceRates): number {
  if (unit === 'exalted') return amount;
  const div = unit === 'divine' ? amount : amount / rates.chaos;
  return div * rates.exalted;
}

/** Dynamic decimal precision so tiny Divine/Chaos amounts (e.g. 0.0025 Div) do not round to 0.00. */
export function formatPrice(amount: number, numberFormat: Intl.NumberFormat): string {
  if (!Number.isFinite(amount)) return '—';
  if (amount === 0) return '0';
  const abs = Math.abs(amount);
  if (abs >= 100) return numberFormat.format(Math.round(amount));
  if (abs >= 10) return numberFormat.format(Number(amount.toFixed(1)));
  if (abs >= 1) return numberFormat.format(Number(amount.toFixed(2)));
  if (abs >= 0.01) return String(Number(amount.toFixed(3)));
  return String(Number(amount.toPrecision(2)));
}

/** Cheapest qualifying symmetric essence in a flexible suffix pool (`any_res` / `any_attr`). */
export function cheapestSymPoolEssence(pool: ResolvedPoolTarget, prices: PriceBook): EssenceOption | null {
  let best: { ess: EssenceOption; price: number } | null = null;
  for (const ess of pool.symEssences) {
    const price = prices[ess.name];
    if (typeof price !== 'number' || !Number.isFinite(price)) continue;
    if (!best || price < best.price) best = { ess, price };
  }
  return best?.ess ?? null;
}

/**
 * Exact selection weights over `pool.symEssences` when `occupied` members are already on the item
 * and the player picks the cheapest remaining essence (uniform subsets, m <= 4).
 */
export function poolSymEssenceWeights(
  pool: ResolvedPoolTarget,
  occupied: number,
  prices: PriceBook
): { ess: EssenceOption; weight: number }[] {
  const ranked = pool.symEssences
    .map((ess) => ({ ess, price: prices[ess.name] }))
    .filter((x): x is { ess: EssenceOption; price: number } => typeof x.price === 'number' && Number.isFinite(x.price))
    .sort((a, b) => a.price - b.price);
  const m = ranked.length;
  if (m === 0) return [];
  const k = Math.max(0, Math.min(occupied, m - 1));
  if (k === 0) return [{ ess: ranked[0].ess, weight: 1 }];
  const comb = (n: number, r: number): number => {
    if (r < 0 || r > n) return 0;
    let num = 1;
    for (let i = 1; i <= r; i++) num = (num * (n - i + 1)) / i;
    return num;
  };
  const denom = comb(m, k);
  const out: { ess: EssenceOption; weight: number }[] = [];
  for (let i = 0; i <= k; i++) {
    const weight = comb(m - 1 - i, m - 1 - k) / denom;
    if (weight > 0) out.push({ ess: ranked[i].ess, weight });
  }
  return out;
}

/**
 * Expected price of picking the cheapest unheld/unblocked symmetric essence when `occupied` members
 * of `pool.symEssences` are already taken on the item (exact over uniform subsets; m <= 4).
 */
export function expectedPoolSymEssenceCost(pool: ResolvedPoolTarget, occupied: number, prices: PriceBook): number {
  const weights = poolSymEssenceWeights(pool, occupied, prices);
  if (weights.length === 0) return Infinity;
  return weights.reduce((sum, { ess, weight }) => sum + weight * prices[ess.name], 0);
}
