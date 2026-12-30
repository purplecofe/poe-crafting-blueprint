/**
 * Curated drop-layer and release rules that RePoE does not encode.
 *
 * Structural facts (mod domain, affix-limit shifts from implicit stats, tags, mod pool counts)
 * are derived automatically from RePoE inside `scripts/sync-repoe-weapons.mjs`.
 */

/**
 * Bases that only ever exist as Rare items: Breach rings, amulets, belts and body armours, and the shifted-limit
 * accessories. There is no Normal or Magic one to craft from or start over with. By id, because rings and
 * amulets share names. No RePoE field says so; found by looking for Normal and Magic trade listings.
 */
const RARE_ONLY_BASES: ReadonlySet<string> = new Set([
  ...['FourRingBreach', 'FourRingBreach2', 'FourRingB1', 'FourRingB2', 'FourRingB3', 'FourRingB4', 'FourRingB5', 'FourRingB6',
    'FourRingLake1', 'FourRingLake2', 'FourRingLake3', 'FourRingLake4'].map((id) => `Metadata/Items/Rings/${id}`),
  ...['FourAmuletB1a', 'FourAmuletB1b', 'FourAmuletB1c', 'FourAmuletB2',
    'FourAmuletLake1', 'FourAmuletLake2', 'FourAmuletLake3', 'FourAmuletLake4'].map((id) => `Metadata/Items/Amulets/${id}`),
  ...['FourBeltB1', 'FourBeltB2', 'FourBeltB3', 'FourBeltB4'].map((id) => `Metadata/Items/Belts/${id}`),
  'Metadata/Items/Armours/BodyArmours/FourBodyStrDexInt3',
]);

export const isRareOnlyBase = (baseId: string): boolean => RARE_ONLY_BASES.has(baseId);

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

/**
 * Maximum craftable Augment (rune) sockets per item class, including Exceptional (+1 socket) bases.
 * Corruption sockets are excluded because corrupted items cannot be crafted further.
 * Classes at 0 cannot hold runes.
 */
export const MAX_RUNE_SOCKETS_BY_CLASS: Readonly<Record<string, number>> = {
  // Socketless classes
  Sceptre: 0,
  Quiver: 0,
  Ring: 0,
  Amulet: 0,
  Belt: 0,
  Jewel: 0,
  // 1 default + 1 Exceptional
  'One Hand Mace': 2,
  'One Hand Sword': 2,
  Spear: 2,
  Dagger: 2,
  Wand: 2,
  Helmet: 2,
  Gloves: 2,
  Boots: 2,
  TowerShield: 2,
  Buckler: 2,
  Targe: 2,
  CrestShield: 2,
  Focus: 2,
  // 2 default + 1 Exceptional
  'Body Armour': 3,
  Bow: 3,
  Crossbow: 3,
  Staff: 3,
  Warstaff: 3,
  'Two Hand Mace': 3,
  'Two Hand Sword': 3,
  Talisman: 3,
  TrapTool: 3,
};

export function maxRuneSocketsOfClass(itemClass: string): number {
  return MAX_RUNE_SOCKETS_BY_CLASS[itemClass] ?? 0;
}
