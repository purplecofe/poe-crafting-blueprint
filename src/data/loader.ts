import { AppError } from '../errors';
import { essenceGrantFor, PERFECT_ESSENCE_MOD_LEVEL, perfectEssenceModId, WEAPON_ESSENCES } from './essences';
import { getItemProfile, resolveRunes } from './types';
import type {
  CraftingRuneMeta,
  DatasetVersionMeta,
  RawWeaponMod,
  ResolvedMod,
  ResolvedWeaponPool,
  SpawnWeightOverlay,
  WeaponDataset,
  WeightProvenance,
} from './types';

export function isoDateOf(iso?: string): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  return iso.slice(0, 10);
}

export function parseDatasetVersionMeta(root: Record<string, unknown>): DatasetVersionMeta {
  const gameVersion =
    typeof root.gameVersion === 'string' && root.gameVersion.trim() ? root.gameVersion.trim() : undefined;
  const upstreamUpdatedAt =
    typeof root.upstreamUpdatedAt === 'string' && !Number.isNaN(Date.parse(root.upstreamUpdatedAt))
      ? root.upstreamUpdatedAt
      : undefined;
  const generatedAt = typeof root.generatedAt === 'string' ? root.generatedAt : '';
  const source =
    typeof root.source === 'string' && root.source.trim() ? root.source.trim() : 'repoe-fork.github.io/poe2';
  const fromCache = root.fromCache === true ? true : undefined;
  return {
    ...(gameVersion ? { gameVersion } : {}),
    ...(upstreamUpdatedAt ? { upstreamUpdatedAt } : {}),
    generatedAt,
    source,
    ...(fromCache ? { fromCache } : {}),
  };
}

function assertObject(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new AppError({ code: 'badDataset', field: label });
  }
  return val as Record<string, unknown>;
}

/**
 * Boundary parser for public/data/poe2-weapons.json.
 * Validates structure once at load time so downstream pure code trusts internal types.
 */
export function parseWeaponDataset(raw: unknown): WeaponDataset {
  const root = assertObject(raw, 'dataset');
  if (!Array.isArray(root.bases) || !Array.isArray(root.mods) || !Array.isArray(root.weaponClasses)) {
    throw new AppError({ code: 'datasetIncomplete' });
  }
  const cur = assertObject(root.currencies, 'currencies');
  return {
    schemaVersion: String(root.schemaVersion ?? '1.0'),
    ...parseDatasetVersionMeta(root),
    weightNote: String(root.weightNote ?? ''),
    weaponClasses: root.weaponClasses as string[],
    weaponClassMeta: (root.weaponClassMeta && typeof root.weaponClassMeta === 'object'
      ? root.weaponClassMeta
      : {}) as WeaponDataset['weaponClassMeta'],
    groupLabelsZh: (root.groupLabelsZh && typeof root.groupLabelsZh === 'object'
      ? root.groupLabelsZh
      : {}) as WeaponDataset['groupLabelsZh'],
    bases: root.bases as WeaponDataset['bases'],
    mods: root.mods as WeaponDataset['mods'],
    runes: (Array.isArray(root.runes) ? root.runes : []) as WeaponDataset['runes'],
    currencies: {
      orbs: (Array.isArray(cur.orbs) ? cur.orbs : []) as WeaponDataset['currencies']['orbs'],
      essences: (Array.isArray(cur.essences) ? cur.essences : []) as WeaponDataset['currencies']['essences'],
      omens: (Array.isArray(cur.omens) ? cur.omens : []) as WeaponDataset['currencies']['omens'],
      fracture: (Array.isArray(cur.fracture) ? cur.fracture : []) as WeaponDataset['currencies']['fracture'],
      desecrate: (Array.isArray(cur.desecrate) ? cur.desecrate : []) as WeaponDataset['currencies']['desecrate'],
      forgemark: (Array.isArray(cur.forgemark) ? cur.forgemark : []) as WeaponDataset['currencies']['forgemark'],
      bloodmark: (Array.isArray(cur.bloodmark) ? cur.bloodmark : []) as WeaponDataset['currencies']['bloodmark'],
      catalysts: (Array.isArray(cur.catalysts) ? cur.catalysts : []) as WeaponDataset['currencies']['catalysts'],
      emotions: (Array.isArray(cur.emotions) ? cur.emotions : []) as WeaponDataset['currencies']['emotions'],
      verisium: (Array.isArray(cur.verisium) ? cur.verisium : []) as WeaponDataset['currencies']['verisium'],
    },
  };
}

function canSpawnOn(mod: RawWeaponMod, baseTags: ReadonlySet<string>): boolean {
  for (let i = 0; i < mod.spawnWeights.length; i++) {
    const [tag, binaryW] = mod.spawnWeights[i];
    if (baseTags.has(tag)) return binaryW > 0;
  }
  return false;
}

function estimateTierDecay(
  mod: RawWeaponMod,
  groupMods: readonly RawWeaponMod[],
  overlay: SpawnWeightOverlay
): number {
  if (mod.domain === 'desecrated') return 1.0;
  const sortedReqs = [...new Set(groupMods.map((m) => m.requiredLevel))].sort((a, b) => a - b);
  const n = sortedReqs.length;
  if (n <= 1) return 1.0;
  const idx = sortedReqs.indexOf(mod.requiredLevel);
  const frac = idx / (n - 1);
  return Math.max(
    overlay.tierDecay.minMultiplier,
    overlay.tierDecay.topMultiplier * Math.pow(overlay.tierDecay.curveBase, frac)
  );
}

function resolveSideWeights(
  candidates: readonly RawWeaponMod[],
  overlay: SpawnWeightOverlay,
  itemClass: string
): ResolvedMod[] {
  const decayKey = (mod: RawWeaponMod) => (mod.runeId ? `${mod.primaryGroup}\0${mod.runeId}` : mod.primaryGroup);
  const byGroup = new Map<string, RawWeaponMod[]>();
  for (const mod of candidates) {
    const k = decayKey(mod);
    const list = byGroup.get(k);
    if (list) list.push(mod);
    else byGroup.set(k, [mod]);
  }

  return candidates.map((mod) => {
    const exactOverride = overlay.overrides[mod.id];
    const groupOverride = overlay.overrides[`group:${mod.primaryGroup}`];

    let weight: number;
    let provenance: WeightProvenance;

    if (
      exactOverride &&
      (exactOverride.provenance === 'manual_override' || groupOverride?.provenance !== 'manual_override')
    ) {
      weight = Math.max(1, exactOverride.weight);
      provenance = exactOverride.provenance;
    } else if (mod.domain !== 'item') {
      // Desecrated and bloodmarked pools have unknown real weights and use flat weights.
      weight = overlay.mode === 'repoe_uniform' ? 1 : 100;
      provenance = overlay.mode === 'repoe_uniform' ? 'repoe_exact' : overlay.defaultProvenance;
    } else if (overlay.mode === 'repoe_uniform') {
      if (groupOverride) {
        weight = Math.max(1, groupOverride.weight);
        provenance = groupOverride.provenance;
      } else {
        weight = 1;
        provenance = 'repoe_exact';
      }
    } else {
      const gBase = groupOverride
        ? groupOverride.weight
        : (overlay.groupWeights[mod.primaryGroup] ?? 400);
      provenance = groupOverride ? groupOverride.provenance : overlay.defaultProvenance;
      const tMult = estimateTierDecay(mod, byGroup.get(decayKey(mod)) ?? [mod], overlay);
      let chaseMult = 1.0;
      for (const ch of overlay.chaseMultipliers) {
        if (ch.group === mod.primaryGroup && mod.requiredLevel >= ch.minReq) {
          chaseMult *= ch.multiplier;
        }
      }
      let classMult = 1.0;
      if (!groupOverride && overlay.classGroupMultipliers) {
        for (const cm of overlay.classGroupMultipliers) {
          if (cm.group === mod.primaryGroup && cm.classes.includes(itemClass)) {
            classMult *= cm.multiplier;
          }
        }
      }
      weight = Math.max(5, Math.round(gBase * tMult * chaseMult * classMult));
    }

    const { spawnWeights: _spawnWeights, ...rest } = mod;
    return { ...rest, weight, provenance };
  });
}

function perfectEssenceMods(itemClass: string, ilvl: number): ResolvedMod[] {
  if (!getItemProfile(itemClass).allowEssences) return [];
  if (ilvl < PERFECT_ESSENCE_MOD_LEVEL) return [];
  return WEAPON_ESSENCES.filter((e) => e.tier === 'perfect').flatMap((e) => {
    const grant = essenceGrantFor(e, itemClass);
    if (!grant?.text) return [];
    const id = perfectEssenceModId(e);
    const groups = grant.groups ?? [id];
    return [{
      id,
      name: e.name,
      nameZh: e.nameZh,
      side: e.side,
      domain: 'item' as const,
      groups,
      primaryGroup: groups[0],
      requiredLevel: PERFECT_ESSENCE_MOD_LEVEL,
      stats: [id],
      text: grant.text,
      textZh: grant.textZh,
      weight: 0,
      provenance: 'repoe_exact' as const,
    }];
  });
}

/**
 * Tags an item only has while a Genesis Tree makes it, or an Altered Collarbone desecrates it. Only accessories come
 * out with modifiers they cannot roll.
 */
const HELD_ONLY_TAGS = ['genesis_tree_caster', 'genesis_tree_minion', 'breach_desecration'];
const ACCESSORY_CLASSES: ReadonlySet<string> = new Set(['Ring', 'Amulet', 'Belt']);

/**
 * Resolve exact spawnable prefix/suffix pools (item + desecrated) for a weapon base and ilvl.
 * Preserves RePoE ordered spawn_weights matching (honoring `no_*_spell_mods` exclusions).
 */
export function resolveWeaponPool(
  dataset: WeaponDataset,
  baseId: string,
  ilvl: number,
  overlay: SpawnWeightOverlay,
  runeIds?: readonly string[]
): ResolvedWeaponPool {
  const base = dataset.bases.find((b) => b.id === baseId);
  if (!base) {
    throw new AppError({ code: 'unknownBase', baseId });
  }
  const runes: readonly CraftingRuneMeta[] = resolveRunes(dataset, base, runeIds);
  const baseTags = new Set([...base.tags, ...runes.flatMap((r) => r.addsTags ?? [])]);

  const itemP: RawWeaponMod[] = [];
  const itemS: RawWeaponMod[] = [];
  const desP: RawWeaponMod[] = [];
  const desS: RawWeaponMod[] = [];
  const bmS: RawWeaponMod[] = [];
  const heldOnly: ResolvedMod[] = [];
  const heldTags = ACCESSORY_CLASSES.has(base.itemClass) ? new Set([...baseTags, ...HELD_ONLY_TAGS]) : null;

  for (const mod of dataset.mods) {
    if (mod.requiredLevel > ilvl) continue;
    if (!canSpawnOn(mod, baseTags)) {
      if (heldTags && canSpawnOn(mod, heldTags)) {
        const { spawnWeights: _spawnWeights, ...rest } = mod;
        heldOnly.push({ ...rest, weight: 0, provenance: 'repoe_exact' });
      }
      continue;
    }
    if (mod.domain === 'item') {
      (mod.side === 'P' ? itemP : itemS).push(mod);
    } else if (mod.domain === 'desecrated') {
      (mod.side === 'P' ? desP : desS).push(mod);
    } else if (mod.domain === 'bloodmarked' && mod.side === 'S') {
      bmS.push(mod);
    }
  }

  return {
    base,
    ilvl,
    overlayLabel: overlay.label,
    prefixes: resolveSideWeights(itemP, overlay, base.itemClass),
    suffixes: resolveSideWeights(itemS, overlay, base.itemClass),
    desecratedPrefixes: resolveSideWeights(desP, overlay, base.itemClass),
    desecratedSuffixes: resolveSideWeights(desS, overlay, base.itemClass),
    bloodmarkedSuffixes: resolveSideWeights(bmS, overlay, base.itemClass),
    essenceMods: perfectEssenceMods(base.itemClass, ilvl),
    heldOnlyMods: heldOnly,
    runes,
  };
}
