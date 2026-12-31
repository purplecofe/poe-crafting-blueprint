import { toExaltedPriceBook } from './prices';
import type { CostModel, OptimizeMode, PriceSnapshot } from './types';

/**
 * How much a player gives up to save time. `steps` counts uses and needs no prices; the others weigh money against time.
 * bench/cost-balance compares these with other ways to keep cheap routes realistic.
 */
export type PlanMode = 'steps' | 'thrifty' | 'balanced' | 'fast';
export const PLAN_MODES: readonly PlanMode[] = ['steps', 'thrifty', 'balanced', 'fast'];
export const DEFAULT_PLAN_MODE = 'balanced' as const satisfies PlanMode;

/** Divine Orbs an hour is worth. Not income: what the player would pay to be done an hour sooner. */
export const DIVINE_PER_HOUR: Readonly<Record<PricedMode, number>> = { thrifty: 10, balanced: 30, fast: 80 };

export type PricedMode = Exclude<PlanMode, 'steps'>;
export const objectiveOf = (mode: PlanMode): OptimizeMode => (mode === 'steps' ? 'steps' : 'cost');

/** Assumed, not measured: seconds to use one currency item, to reforge a Forgemark/Bloodmark at the Reforging Bench, and to buy, fetch and place one fresh base. */
export const SECONDS_PER_USE = 5;
export const SECONDS_PER_REFORGE = 25;
export const SECONDS_PER_BASE = 20;

export const isReforgeAction = (name: string) => name.startsWith('FORGEMARK_') || name.startsWith('BLOODMARK');

export const hoursOf = (uses: number, bases: number, reforges = 0) =>
  (uses * SECONDS_PER_USE + bases * SECONDS_PER_BASE + reforges * (SECONDS_PER_REFORGE - SECONDS_PER_USE)) / 3600;

/** Exalted Orbs. Most Normal bases sell for about this; the player can enter another price. */
export const DEFAULT_BASE_PRICE = 1;
export const MAX_BASE_PRICE = 1_000_000;
export const isBasePrice = (n: number) => Number.isFinite(n) && n >= 0 && n <= MAX_BASE_PRICE;

export const costModelFor = (mode: PricedMode, snapshot: PriceSnapshot, basePrice: number): CostModel => ({
  mode: 'cost',
  prices: toExaltedPriceBook(snapshot),
  basePrice,
  timeValue: DIVINE_PER_HOUR[mode] * snapshot.rates.exalted,
});
