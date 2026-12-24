/**
 * Curated drop-layer and release rules that RePoE does not encode.
 *
 * Structural facts (mod domain, affix-limit shifts from implicit stats, tags, mod pool counts)
 * are derived automatically from RePoE inside `scripts/sync-repoe-weapons.mjs`.
 */

/**
 * Minimum non-unique rarity a class can drop or start at.
 * - `0`: Normal (white base), upgraded via Orb of Transmutation.
 * - `1`: Magic (blue base), no white base; restarting acquires a fresh random Magic base (`NEW_MAGIC_BASE`).
 *
 * Jewels in PoE2 are modeled as Magic-minimum (`1`) per user decision from the 2026-12-25 audit.
 */
export const MIN_RARITY_BY_CLASS: Readonly<Record<string, 0 | 1>> = {
  Jewel: 1,
};

export function minRarityOfClass(itemClass: string): 0 | 1 {
  return MIN_RARITY_BY_CLASS[itemClass] ?? 0;
}
