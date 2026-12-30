import type { PriceableMaterial } from '../rules/mechanicsRegistry';

/** Filled in by `vite.config.ts` from the game data, so that a stored board can draw its icons without waiting for the download. */
declare const __MATERIALS__: readonly PriceableMaterial[];
/** Everything the game data has. The board is not limited to what the planner can use. */
export const MATERIALS = __MATERIALS__;
