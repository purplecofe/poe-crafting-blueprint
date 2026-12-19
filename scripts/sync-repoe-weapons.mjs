import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.join(PROJECT_ROOT, 'public', 'data', 'poe2-weapons.json');
const REPOE_BASE_URL = 'https://repoe-fork.github.io/poe2/';

// Reuse the local prototype cache if present to avoid redundant downloads.
const PROTO_CACHE_DIR =
  'C:\\Users\\user\\.gemini\\antigravity\\brain\\a55fcd91-9f78-4c57-8632-cd9665ff0e59\\scratch\\proto-poe2-craft\\cache';

const WEAPON_CLASSES = [
  'Bow',
  'Crossbow',
  'Wand',
  'Staff',
  'Warstaff',
  'One Hand Mace',
  'Two Hand Mace',
  'One Hand Sword',
  'Two Hand Sword',
  'One Hand Axe',
  'Two Hand Axe',
  'Spear',
  'Dagger',
  'Claw',
  'Flail',
  'Sceptre',
];

const WEAPON_CLASS_SET = new Set(WEAPON_CLASSES);

async function loadRePoEJson(filename) {
  const localPath = path.join(PROTO_CACHE_DIR, filename);
  try {
    const raw = await fs.readFile(localPath, 'utf8');
    if (raw.length > 0) {
      return { data: JSON.parse(raw), source: 'local_cache' };
    }
  } catch {
    // Fall through to live fetch
  }
  const url = `${REPOE_BASE_URL}${filename}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return { data: await res.json(), source: url };
}

function cleanModText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\n+/g, ' / ')
    .trim();
}

async function main() {
  const [baseItemsRes, modsRes] = await Promise.all([
    loadRePoEJson('base_items.min.json'),
    loadRePoEJson('mods.min.json'),
  ]);

  const baseItems = baseItemsRes.data;
  const rawMods = modsRes.data;

  // 1. Collect all released, non-unique, non-DNT PoE2 weapon bases
  const bases = [];
  const allWeaponTags = new Set();

  for (const [id, b] of Object.entries(baseItems)) {
    if (!WEAPON_CLASS_SET.has(b.item_class)) continue;
    if (b.release_state !== 'released') continue;
    if (/Unique/i.test(id)) continue;
    if (!b.name || /\[DNT\]/i.test(b.name)) continue;

    const tags = Array.isArray(b.tags) ? b.tags : [];
    for (const t of tags) {
      if (t !== 'default') allWeaponTags.add(t);
    }

    bases.push({
      id,
      name: b.name,
      itemClass: b.item_class,
      dropLevel: Number(b.drop_level || 0),
      tags,
    });
  }

  bases.sort((a, b) => {
    if (a.itemClass !== b.itemClass) return a.itemClass.localeCompare(b.itemClass);
    if (b.dropLevel !== a.dropLevel) return b.dropLevel - a.dropLevel;
    return a.name.localeCompare(b.name);
  });

  // 2. Collect all item & desecrated prefix/suffix mods applicable to any weapon tag
  const mods = [];
  let itemModCount = 0;
  let desecratedModCount = 0;

  for (const [id, m] of Object.entries(rawMods)) {
    if (m.domain !== 'item' && m.domain !== 'desecrated') continue;
    if (m.generation_type !== 'prefix' && m.generation_type !== 'suffix') continue;
    if (!Array.isArray(m.spawn_weights) || m.spawn_weights.length === 0) continue;

    const canSpawnOnWeapon = m.spawn_weights.some(
      (sw) => sw.weight > 0 && allWeaponTags.has(sw.tag)
    );
    if (!canSpawnOnWeapon) continue;

    const groups = Array.isArray(m.groups) && m.groups.length > 0 ? m.groups : [m.type || id];
    // Trim irrelevant trailing zero-weight non-weapon tags only if safe?
    // Keep exact ordered spawn_weights that match weapon tags or default so tag-order
    // exclusions like `no_lightning_spell_mods` remain 100% faithful to RePoE.
    const relevantWeights = m.spawn_weights
      .filter((sw) => allWeaponTags.has(sw.tag) || sw.tag === 'default')
      .map((sw) => [sw.tag, sw.weight > 0 ? 1 : 0]);

    if (m.domain === 'item') itemModCount++;
    else desecratedModCount++;

    mods.push({
      id,
      name: m.name || id,
      side: m.generation_type === 'prefix' ? 'P' : 'S',
      domain: m.domain,
      groups,
      primaryGroup: groups[0],
      requiredLevel: Number(m.required_level || 0),
      text: cleanModText(m.text),
      spawnWeights: relevantWeights,
    });
  }

  // Sort deterministically by domain, side, primaryGroup, requiredLevel
  mods.sort((a, b) => {
    if (a.domain !== b.domain) return a.domain.localeCompare(b.domain);
    if (a.side !== b.side) return a.side.localeCompare(b.side);
    if (a.primaryGroup !== b.primaryGroup) return a.primaryGroup.localeCompare(b.primaryGroup);
    if (a.requiredLevel !== b.requiredLevel) return b.requiredLevel - a.requiredLevel;
    return a.id.localeCompare(b.id);
  });

  // 3. Extract crafting currency metadata (orbs, essences, omens, fracture, abyss bones)
  const currencies = {
    orbs: [],
    essences: [],
    omens: [],
    fracture: [],
    desecrate: [],
  };

  for (const [id, b] of Object.entries(baseItems)) {
    if (b.release_state !== 'released' || !b.name) continue;
    const nm = b.name;
    const cls = b.item_class || '';
    if (/\bOmen of\b/i.test(nm)) {
      currencies.omens.push({ id, name: nm });
    } else if (/Essence/i.test(nm) && /Currency/i.test(cls)) {
      currencies.essences.push({ id, name: nm });
    } else if (/^Fracturing Orb$/i.test(nm)) {
      currencies.fracture.push({ id, name: nm });
    } else if (/Jawbone|Collarbone|\bRib\b/i.test(nm)) {
      currencies.desecrate.push({ id, name: nm });
    } else if (
      /^(Greater |Perfect )?(Orb of Transmutation|Orb of Augmentation|Regal Orb|Exalted Orb|Chaos Orb|Orb of Annulment)$/i.test(
        nm
      )
    ) {
      currencies.orbs.push({ id, name: nm });
    }
  }

  for (const k of Object.keys(currencies)) {
    currencies[k].sort((a, b) => a.name.localeCompare(b.name));
  }

  const dataset = {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    source: 'repoe-fork.github.io/poe2',
    weightNote: 'RePoE PoE2 client exports contain binary (0/1) spawn weights only. Real numeric weights come from pluggable WeightOverlay layers.',
    weaponClasses: WEAPON_CLASSES,
    bases,
    mods,
    currencies,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(dataset);
  await fs.writeFile(OUT_PATH, json, 'utf8');

  const stat = await fs.stat(OUT_PATH);
  const uniqueCheck = bases.filter((b) => /Unique/i.test(b.id)).length;
  console.log(`Synced RePoE PoE2 weapon dataset -> ${OUT_PATH}`);
  console.log(`  Source: ${baseItemsRes.source}`);
  console.log(`  Size: ${(stat.size / 1024).toFixed(1)} KB (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`  Bases: ${bases.length} (Unique leaks: ${uniqueCheck})`);
  console.log(`  Mods: ${mods.length} (item=${itemModCount}, desecrated=${desecratedModCount})`);
  console.log(
    `  Currencies: orbs=${currencies.orbs.length}, essences=${currencies.essences.length}, omens=${currencies.omens.length}, fracture=${currencies.fracture.length}, desecrate=${currencies.desecrate.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
