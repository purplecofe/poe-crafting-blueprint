import { PERFECT_ESSENCE_MOD_LEVEL, WEAPON_ESSENCES } from './essences';
import { getItemProfile } from './types';
import type {
  RawWeaponMod,
  ResolvedMod,
  ResolvedWeaponPool,
  SpawnWeightOverlay,
  WeaponDataset,
  WeightProvenance,
} from './types';

function assertObject(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`無效的資料結構: ${label}`);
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
    throw new Error('資料檔缺少 bases、mods 或 weaponClasses 陣列。');
  }
  const cur = assertObject(root.currencies, 'currencies');
  return {
    schemaVersion: String(root.schemaVersion ?? '1.0'),
    generatedAt: String(root.generatedAt ?? ''),
    source: String(root.source ?? 'repoe-fork.github.io/poe2'),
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
    currencies: {
      orbs: (Array.isArray(cur.orbs) ? cur.orbs : []) as WeaponDataset['currencies']['orbs'],
      essences: (Array.isArray(cur.essences) ? cur.essences : []) as WeaponDataset['currencies']['essences'],
      omens: (Array.isArray(cur.omens) ? cur.omens : []) as WeaponDataset['currencies']['omens'],
      fracture: (Array.isArray(cur.fracture) ? cur.fracture : []) as WeaponDataset['currencies']['fracture'],
      desecrate: (Array.isArray(cur.desecrate) ? cur.desecrate : []) as WeaponDataset['currencies']['desecrate'],
    },
  };
}

function matchOrderedSpawnWeight(mod: RawWeaponMod, baseTags: ReadonlySet<string>): string | null {
  for (let i = 0; i < mod.spawnWeights.length; i++) {
    const [tag, binaryW] = mod.spawnWeights[i];
    if (baseTags.has(tag)) {
      return binaryW > 0 ? tag : null;
    }
  }
  return null;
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
  candidates: readonly { mod: RawWeaponMod; matchedTag: string }[],
  overlay: SpawnWeightOverlay
): ResolvedMod[] {
  const byGroup = new Map<string, RawWeaponMod[]>();
  for (const c of candidates) {
    const list = byGroup.get(c.mod.primaryGroup);
    if (list) list.push(c.mod);
    else byGroup.set(c.mod.primaryGroup, [c.mod]);
  }

  return candidates.map(({ mod, matchedTag }) => {
    const exactOverride = overlay.overrides[mod.id];
    const groupOverride = overlay.overrides[`group:${mod.primaryGroup}`];

    let weight = 1;
    let provenance: WeightProvenance = overlay.defaultProvenance;

    if (exactOverride) {
      weight = Math.max(1, exactOverride.weight);
      provenance = exactOverride.provenance;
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
      const tMult = estimateTierDecay(mod, byGroup.get(mod.primaryGroup) ?? [mod], overlay);
      let chaseMult = 1.0;
      for (const ch of overlay.chaseMultipliers) {
        if (ch.group === mod.primaryGroup && mod.requiredLevel >= ch.minReq) {
          chaseMult *= ch.multiplier;
        }
      }
      weight = Math.max(5, Math.round(gBase * tMult * chaseMult));
    }

    return {
      id: mod.id,
      name: mod.name,
      nameZh: mod.nameZh,
      side: mod.side,
      domain: mod.domain,
      groups: mod.groups,
      primaryGroup: mod.primaryGroup,
      requiredLevel: mod.requiredLevel,
      text: mod.text,
      textZh: mod.textZh,
      matchedTag,
      repoeWeight: 1,
      weight,
      provenance,
    };
  });
}

function perfectEssenceMods(itemClass: string, ilvl: number): ResolvedMod[] {
  if (!getItemProfile(itemClass).allowEssences) return [];
  if (ilvl < PERFECT_ESSENCE_MOD_LEVEL) return [];
  return WEAPON_ESSENCES.filter((e) => e.tier === 'perfect').flatMap((e) => {
    const grant = e.grants.find((g) => g.classes.includes(itemClass));
    if (!grant?.textZh) return [];
    const id = `essence:${e.name}`;
    return [{
      id,
      name: e.name,
      nameZh: e.nameZh,
      side: e.side,
      domain: 'item' as const,
      groups: [id],
      primaryGroup: id,
      requiredLevel: PERFECT_ESSENCE_MOD_LEVEL,
      text: grant.textZh,
      textZh: grant.textZh,
      matchedTag: itemClass,
      repoeWeight: 0,
      weight: 0,
      provenance: 'repoe_exact' as const,
    }];
  });
}

/**
 * Resolve exact spawnable prefix/suffix pools (item + desecrated) for a weapon base and ilvl.
 * Preserves RePoE ordered spawn_weights matching (honoring `no_*_spell_mods` exclusions).
 */
export function resolveWeaponPool(
  dataset: WeaponDataset,
  baseId: string,
  ilvl: number,
  overlay: SpawnWeightOverlay
): ResolvedWeaponPool {
  const base = dataset.bases.find((b) => b.id === baseId);
  if (!base) {
    throw new Error(`找不到指定的裝備基底: ${baseId}`);
  }
  const baseTags = new Set(base.tags);

  const itemP: { mod: RawWeaponMod; matchedTag: string }[] = [];
  const itemS: { mod: RawWeaponMod; matchedTag: string }[] = [];
  const desP: { mod: RawWeaponMod; matchedTag: string }[] = [];
  const desS: { mod: RawWeaponMod; matchedTag: string }[] = [];

  for (const mod of dataset.mods) {
    if (mod.requiredLevel > ilvl) continue;
    const matchedTag = matchOrderedSpawnWeight(mod, baseTags);
    if (!matchedTag) continue;
    const entry = { mod, matchedTag };
    if (mod.domain === 'item') {
      (mod.side === 'P' ? itemP : itemS).push(entry);
    } else {
      (mod.side === 'P' ? desP : desS).push(entry);
    }
  }

  return {
    base,
    ilvl,
    overlayId: overlay.id,
    overlayLabel: overlay.label,
    prefixes: resolveSideWeights(itemP, overlay),
    suffixes: resolveSideWeights(itemS, overlay),
    desecratedPrefixes: resolveSideWeights(desP, overlay),
    desecratedSuffixes: resolveSideWeights(desS, overlay),
    essenceMods: perfectEssenceMods(base.itemClass, ilvl),
  };
}
