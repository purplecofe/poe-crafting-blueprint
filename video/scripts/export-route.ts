/**
 * Solves the demo weapon with the app's real solver and writes what the video shows.
 * Run from the repo root: npx vite-node video/scripts/export-route.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { getFallbackAssetUrl, getPrimaryAssetUrl } from '../../src/data/assets';
import { parseWeaponDataset, resolveWeaponPool } from '../../src/data/loader';
import { ALL_MECHANISMS_ENABLED } from '../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../src/data/weightOverlay';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { solveMdp } from '../../src/solver/howardSolver';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
import { extractRouteMap } from '../../src/solver/routeMap';
import { buildKinds, defaultMinReq, toTarget } from '../../src/ui/affixes';

const BASE = 'Metadata/Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
const WANTED = ['LocalPhysicalDamagePercent', 'PhysicalDamage', 'IncreasedAttackSpeed'];
const ILVL = 82;

const data = parseWeaponDataset(JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8')));
const base = data.bases.find((b) => b.id === BASE)!;
const pool = resolveWeaponPool(data, BASE, ILVL, DEFAULT_COMMUNITY_OVERLAY);
const kinds = buildKinds(pool);
const targets = WANTED.map((group) => {
  const kind = kinds.find((k) => k.source === 'roll' && k.tiers[0].primaryGroup === group)!;
  return { kind, target: toTarget(kind, defaultMinReq(kind)) };
});
const ctx = resolveGoalContext(pool, {
  id: 'video', title: base.nameZh, description: '', baseId: BASE, ilvl: ILVL,
  targets: targets.map((x) => x.target), enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, maxOrbTier: 'perfect',
} as Parameters<typeof resolveGoalContext>[1]);
const graph = buildMdpGraph(ctx);
const route = extractRouteMap(graph, solveMdp(graph, { restartPenalty: 0 }));

const iconDir = 'video/public/icons';
fs.mkdirSync(iconDir, { recursive: true });
const classes = data.weaponClasses
  .filter((c) => data.bases.some((b) => b.itemClass === c))
  .map((c) => ({ id: c, name: data.weaponClassMeta[c].nameZh, icon: data.weaponClassMeta[c].iconPath }));
const icons = new Set<string>([
  base.iconPath, ...classes.map((c) => c.icon), ...route.shopping.map((m) => m.iconPath),
  ...route.steps.flatMap((s) => s.icons),
]);
for (const icon of icons) {
  const file = path.join(iconDir, path.basename(icon));
  if (fs.existsSync(file)) continue;
  let res = await fetch(getPrimaryAssetUrl(icon));
  if (!res.ok) res = await fetch(getFallbackAssetUrl(icon));
  if (!res.ok) throw new Error(`${icon}: HTTP ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const local = JSON.stringify({
  base: { name: base.nameZh, icon: base.iconPath, itemClass: base.itemClass },
  classes,
  targets: targets.map(({ kind }) => ({ side: kind.side, label: kind.label })),
  states: graph.isGoal.length,
  route,
}, null, 1).replace(/"Art\/[^"]*\/([^"/]+)"/g, '"icons/$1"');
fs.writeFileSync('video/src/data/route.json', local);
console.log(`${icons.size} icons, ${graph.isGoal.length} states, ${route.expectedSteps} steps, ${route.bases} bases`);
