/** Legal inputs only: everything here goes through the same helpers the UI uses. */
import fs from 'node:fs';
import { parseWeaponDataset, resolveWeaponPool } from '../../src/data/loader';
import { canStartFromMagic, profileOfBase, MAX_ITEM_LEVEL, modsShareGroup, type CraftingGoal, type CurrencyTier, type MechanismId, type WeaponBase } from '../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../src/data/weightOverlay';
import { AppError } from '../../src/errors';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
import { buildKinds, clashWith, toTarget, type AffixKind } from '../../src/ui/affixes';

export const data = parseWeaponDataset(JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8')));

export interface Case {
  readonly baseId: string;
  readonly ilvl: number;
  readonly picks: readonly { readonly key: string; readonly minReq: number }[];
  readonly mechs: Readonly<Record<MechanismId, boolean>>;
  readonly orbTier: CurrencyTier;
  readonly magic: { readonly prefixModId: string; readonly suffixModId: string } | null;
}

const kindCache = new Map<string, { pool: ReturnType<typeof resolveWeaponPool>; kinds: AffixKind[] }>();
export function poolOf(baseId: string, ilvl: number) {
  const key = `${baseId}@${ilvl}`;
  let hit = kindCache.get(key);
  if (!hit) {
    const pool = resolveWeaponPool(data, baseId, ilvl, DEFAULT_COMMUNITY_OVERLAY);
    kindCache.set(key, (hit = { pool, kinds: buildKinds(pool) }));
  }
  return hit;
}

export const profileOf = (baseId: string) => profileOfBase(data.bases.find((b) => b.id === baseId)!);
export const maxSlots = (baseId: string) => { const { P, S } = profileOf(baseId).rareLimits; return P + S; };

/** Throws unless the UI would accept the picks. */
export function toGoal(c: Case): CraftingGoal {
  const { pool, kinds } = poolOf(c.baseId, c.ilvl);
  const profile = profileOf(c.baseId);
  const chosen: AffixKind[] = [];
  const targets = c.picks.map((p) => {
    const kind = kinds.find((k) => k.key === p.key);
    if (!kind || !kind.tiers.some((t) => t.requiredLevel === p.minReq)) throw new Error(`illegal pick ${p.key}@${p.minReq}`);
    const clash = clashWith(kind, chosen, profile);
    if (clash) throw new Error(`illegal pick ${p.key}: ${clash.code}`);
    chosen.push(kind);
    return toTarget(kind, p.minReq);
  });
  if (c.magic) {
    if (!canStartFromMagic(profile)) throw new Error('illegal magic start');
    const p = pool.prefixes.find((m) => m.id === c.magic!.prefixModId);
    const s = pool.suffixes.find((m) => m.id === c.magic!.suffixModId);
    if (!p || !s || modsShareGroup(p, s)) throw new Error('illegal magic start');
  }
  return {
    id: 'custom', title: '', description: '', baseId: c.baseId, ilvl: c.ilvl, targets,
    enabledMechanisms: c.mechs, restartPenalty: 0, maxOrbTier: c.orbTier,
    ...(c.magic ? { magicStart: c.magic } : {}),
  };
}

/** Bases with the same class and the same pool solve identically, so one stands for all of them. */
export function basesByPool(ilvl = MAX_ITEM_LEVEL): WeaponBase[][] {
  const groups = new Map<string, WeaponBase[]>();
  for (const b of data.bases) {
    const { pool } = poolOf(b.id, ilvl);
    const sig = JSON.stringify([b.itemClass, profileOfBase(b).rareLimits, profileOfBase(b).magicLimits, ...[pool.prefixes, pool.suffixes, pool.essenceMods, pool.desecratedPrefixes, pool.desecratedSuffixes].map((l) => l.map((m) => `${m.id}:${m.weight}`))]);
    const g = groups.get(sig);
    if (g) g.push(b); else groups.set(sig, [b]);
  }
  return [...groups.values()];
}

export type Size = { states: number; transitions: number; buildMs: number } | { stopped: string };
export function sizeOf(c: Case, hardStop: number): Size {
  const { pool } = poolOf(c.baseId, c.ilvl);
  try {
    const g = buildMdpGraph(resolveGoalContext(pool, toGoal(c)), hardStop);
    return { states: g.numStates, transitions: g.numTransitions, buildMs: g.buildMs };
  } catch (e) {
    if (e instanceof AppError) return { stopped: e.detail.code };
    throw e;
  }
}

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ALL_ON = { essences: true, omens: true, fracture: true, desecration: true } as Case['mechs'];

/** A random legal set of `size` picks, or null when this pool cannot hold that many. */
export function randomPicks(baseId: string, ilvl: number, size: number, rand: () => number): Case['picks'] | null {
  const { kinds } = poolOf(baseId, ilvl);
  const profile = profileOf(baseId);
  const chosen: AffixKind[] = [];
  while (chosen.length < size) {
    const free = kinds.filter((k) => !clashWith(k, chosen, profile));
    if (!free.length) return null;
    // Pick the source first, or the many rolled affixes would crowd out essence and abyss ones.
    const sources = [...new Set(free.map((k) => k.source))];
    const src = sources[Math.floor(rand() * sources.length)];
    const list = free.filter((k) => k.source === src);
    chosen.push(list[Math.floor(rand() * list.length)]);
  }
  return chosen.map((k) => ({ key: k.key, minReq: k.tiers[Math.floor(rand() * k.tiers.length)].requiredLevel }));
}
