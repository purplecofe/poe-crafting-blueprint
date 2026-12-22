/** Exact, over every pool and abyss affix: how many compatible targets can abyss junk shut out at once? */
import { basesByPool, poolOf, profileOf } from './lib';
import { clashWith, type AffixKind } from '../../src/ui/affixes';
import fs from 'node:fs';
import { syntheticContext } from './synthetic';
import { buildMdpGraph } from '../../src/solver/mdpGraph';
const tally: Record<number, number> = {};
for (const ilvl of [86, 82, 81, 80, 75, 70, 65, 50, 30, 1]) for (const [b] of basesByPool(ilvl)) {
  const { pool, kinds } = poolOf(b.id, ilvl); const prof = profileOf(b.id);
  for (const a of kinds.filter((k) => k.source === 'abyss')) {
    const own = new Set(a.tiers.map((t) => t.id));
    const drawn = (a.side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter((m) => !own.has(m.id));
    const cand = kinds.filter((k) => k.source !== 'abyss' && drawn.some((m) => m.groups.some((g) => k.groups.has(g))));
    const go = (from: number, chosen: AffixKind[]): number => {
      let best = chosen.length - 1;
      for (let i = from; i < cand.length; i++) if (!clashWith(cand[i], chosen, prof)) best = Math.max(best, go(i + 1, [...chosen, cand[i]]));
      return best;
    };
    const n = go(0, [a]); tally[n] = (tally[n] ?? 0) + 1;
  }
}
console.log('abyss affixes by most jammable targets (exact):', JSON.stringify(tally));
const D = 'bench/state-cap/results/';
const rows = fs.readdirSync(D).filter((f) => /^(sample|guided|ceiling|climb)-\d+\.jsonl$/.test(f)).sort()
  .flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)))
  .filter((r) => r.states && r.c.picks.some((p: { key: string }) => p.key.startsWith('abyss|')));
const byShape = new Map<string, any>();
for (const r of rows) {
  const { P, S } = profileOf(r.c.baseId).rareLimits;
  const key = `${P}+${S}`;
  if (!byShape.has(key) || r.states > byShape.get(key).states) byShape.set(key, r);
}
for (const [shape, top] of [...byShape].sort((a, b) => b[1].states - a[1].states)) {
  console.log(`\nshape ${shape}: real top ${top.states}/${top.transitions} (${top.c.baseId.split('/').pop()} ilvl${top.c.ilvl})`);
  const maxJ = Math.min(5, top.c.picks.length - 1);
  for (let j = 0; j <= maxJ; j++) {
    const g = buildMdpGraph(syntheticContext(top.c, j), 400000);
    console.log(`  synthetic jams=${j}`, g.numStates, g.numTransitions, `${g.buildMs | 0}ms`);
  }
}
