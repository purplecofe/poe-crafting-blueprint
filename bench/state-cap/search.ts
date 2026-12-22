/**
 * search.mjs sample <shard> <shards>        one random goal per (affix pool, target count) cell
 * search.mjs climb <shard> <shards> <steps> hill-climb from the largest goals found so far
 * Seeded and bounded by step count, never by time, so a rerun visits the same goals.
 * search.mjs ceiling <shard> <shards> <n>  build the goals with the most blockable and jammable targets in every pool, expand the top n structures
 * search.mjs guided <shard> <shards> <per>  draw <per> full goals per pool, expand each distinct structure once
 */
import fs from 'node:fs';
import { ALL_ON, basesByPool, data, maxSlots, poolOf, profileOf, randomPicks, rng, sizeOf, type Case, type Size } from './lib';
import { clashWith, type AffixKind } from '../../src/ui/affixes';
import { signatureOf } from './signature';
import { canStartFromMagic, modsShareGroup, type CurrencyTier } from '../../src/data/types';

const DIR = 'bench/state-cap/results';
const HARD_STOP = 400_000;
const [mode, shardArg, shardsArg, stepsArg] = process.argv.slice(2);
const shard = Number(shardArg); const shards = Number(shardsArg);
type Row = Size & { from: string; c: Case; sig?: string; seen?: number };
const file = `${DIR}/${mode}-${shard}.jsonl`;
const rows: Row[] = [];
const run = (c: Case, from: string): Row => {
  const row = { ...sizeOf(c, HARD_STOP), from, c };
  rows.push(row);
  return row;
};
const pick = <T,>(l: readonly T[], r: () => number) => l[Math.floor(r() * l.length)];
const groups = basesByPool();

if (mode === 'sample') {
  let cell = 0;
  groups.forEach((g, gi) => {
    for (let n = 1; n <= maxSlots(g[0].id); n++) {
      if (cell++ % shards !== shard) continue;
      const picks = randomPicks(g[0].id, 86, n, rng(gi * 10 + n));
      if (picks) run({ baseId: g[0].id, ilvl: 86, picks, mechs: ALL_ON, orbTier: 'perfect', magic: null }, `pool${gi}/n${n}`);
    }
  });
} else if (mode === 'ceiling') {
  // Per pool and abyss affix, rank the others by whether abyss junk can shut them out, then by whether rolled junk can.
  const found = new Map<string, { score: number; c: Case; n: number }>();
  let built = 0;
  for (const ilvl of [86, 82, 75, 65]) for (const [gi, g] of basesByPool(ilvl).entries()) {
    if (gi % shards !== shard) continue;
    const id = g[0].id; const { kinds, pool } = poolOf(id, ilvl); const profile = profileOf(id);
    const rolled = [...pool.prefixes, ...pool.suffixes];
    const abyss = kinds.filter((k) => k.source === 'abyss');
    for (const a of abyss.length ? abyss : [null]) {
      const drawn = a ? (a.side === 'P' ? pool.desecratedPrefixes : pool.desecratedSuffixes).filter((m) => !a.tiers.some((t) => t.id === m.id)) : [];
      const score = (k: AffixKind) => {
        const hits = (m: { groups: readonly string[] }) => m.groups.some((x) => k.groups.has(x));
        return (drawn.some(hits) ? 10 : 0) + (rolled.filter(hits).length > 1 ? 2 : 0) + (k.source === 'roll' ? 1 : 0);
      };
      const ranked = kinds.filter((k) => k.source !== 'abyss').map((k) => ({ k, s: score(k) })).sort((x, y) => y.s - x.s);
      // Start greedily from each of the best few, so one bad first choice cannot hide the best set.
      for (let from = 0; from < Math.min(8, ranked.length); from++) {
        const chosen: AffixKind[] = a ? [a] : [];
        for (const { k } of [ranked[from], ...ranked]) if (!chosen.includes(k) && !clashWith(k, chosen, profile)) chosen.push(k);
        for (const at of [0.25, 0.5, 0.75]) {
          const picks = chosen.map((k) => ({ key: k.key, minReq: k.tiers[Math.floor((k.tiers.length - 1) * (1 - at))].requiredLevel }));
          const c: Case = { baseId: id, ilvl, picks, mechs: ALL_ON, orbTier: 'perfect', magic: null };
          const sig = signatureOf(c).replace(/E(?!p)/g, '').replace(/ \d+ 1111$/, ''); built++;
          const n = (re: RegExp) => sig.match(re)?.length ?? 0;
          const sc = 3 * n(/J/g) + 2 * n(/b/g) + n(/low|high/g);
          const old = found.get(sig);
          if (old) old.n++; else found.set(sig, { score: sc, c, n: 1 });
        }
      }
    }
  }
  const all = [...found].sort((x, y) => y[1].score - x[1].score);
  console.log(`built ${built}, distinct ${all.length}, most jams ${Math.max(...all.map(([s]) => s.match(/J/g)?.length ?? 0))}, most blockable ${Math.max(...all.map(([s]) => s.match(/b/g)?.length ?? 0))}`);
  console.log(`generated in ${performance.now() | 0} ms`);
  // Expand the top N overall plus the top 4 for each prefix/suffix limit shape so shifted bases are never crowded out.
  const picked = new Map<string, (typeof all)[number]>();
  for (const e of all.slice(0, Number(stepsArg))) picked.set(e[0], e);
  const byShape = new Map<string, number>();
  for (const e of all) {
    const shape = e[0].split(' ')[0];
    const count = byShape.get(shape) ?? 0;
    if (count < 4) { byShape.set(shape, count + 1); picked.set(e[0], e); }
  }
  for (const [sig, v] of picked.values()) Object.assign(run(v.c, 'ceiling'), { sig, seen: v.n });
} else if (mode === 'guided') {
  // Same draw in every shard, so together they expand each structure exactly once, plus a repeat to test the claim.
  const seen = new Map<string, { n: number; cases: Case[] }>();
  let drawn = 0;
  groups.forEach((g, gi) => {
    const r = rng(5000 + gi);
    for (let i = 0; i < Number(stepsArg); i++) {
      const picks = randomPicks(g[0].id, 86, maxSlots(g[0].id), r);
      if (!picks) continue;
      const c: Case = { baseId: g[0].id, ilvl: 86, picks, mechs: ALL_ON, orbTier: 'perfect', magic: null };
      const s = signatureOf(c); drawn++;
      const hit = seen.get(s);
      if (hit) { hit.n++; if (hit.cases.length < 2) hit.cases.push(c); } else seen.set(s, { n: 1, cases: [c] });
    }
  });
  const weight = (s: string) => (s.match(/b/g)?.length ?? 0) + 2 * (s.match(/J/g)?.length ?? 0) + (s.match(/low|high/g)?.length ?? 0);
  const all = [...seen].sort((a, b) => weight(b[0]) - weight(a[0]));
  if (shard === 0) console.log('drawn', drawn, 'distinct structures', all.length, 'seen once', all.filter(([, v]) => v.n === 1).length, all.slice(0, 3).map(([s]) => s));
  const t0 = performance.now(); let done = 0;
  const mine = all.filter((_, i) => i % shards === shard);
  for (const [sig, v] of mine) {
    if (performance.now() - t0 > 48_000) break;
    v.cases.slice(0, done % 5 === 0 ? 2 : 1).forEach((c) => Object.assign(run(c, 'guided'), { sig, seen: v.n }));
    done++;
  }
  console.log(`shard ${shard}: expanded ${done} of ${mine.length}`);
} else {
  const prior: Row[] = fs.readdirSync(DIR).filter((f) => /^(sample|guided|ceiling)-/.test(f)).flatMap((f) => fs.readFileSync(`${DIR}/${f}`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  const val = (r: Row) => ('states' in r ? (shard % 3 === 2 ? r.transitions / 150 : r.states) : 'stopped' in r && r.stopped === 'tooManyStates' ? Infinity : -1);
  // Best goal per (class, affix limits), then every shard takes its own starts.
  const best = new Map<string, Row>();
  for (const r of prior) {
    const b = data.bases.find((x) => x.id === r.c.baseId)!;
    const { P, S } = profileOf(b.id).rareLimits;
    const key = `${b.itemClass}:${P}+${S}`;
    if (!best.has(key) || val(r) > val(best.get(key)!)) best.set(key, r);
  }
  const starts = [...best.values()].sort((a, b) => val(b) - val(a));
  let cur = starts[shard % starts.length];
  const rand = rng(1000 + shard);
  const mutate = (c: Case): Case | null => {
    const { kinds, pool } = poolOf(c.baseId, c.ilvl);
    switch (pick(['swap', 'swap', 'swap', 'reroll', 'tier', 'tier', 'ilvl', 'pool', 'mech', 'orb', 'magic', 'magic'], rand)) {
      case 'swap': {
        const fresh = randomPicks(c.baseId, c.ilvl, maxSlots(c.baseId), rand);
        if (!fresh) return null;
        const drop = Math.floor(rand() * c.picks.length);
        return { ...c, picks: [...c.picks.filter((_, i) => i !== drop), pick(fresh, rand)] };
      }
      case 'reroll': { const p = randomPicks(c.baseId, c.ilvl, c.picks.length, rand); return p && { ...c, picks: p }; }
      case 'tier': {
        const i = Math.floor(rand() * c.picks.length);
        const k = kinds.find((x) => x.key === c.picks[i].key)!;
        return { ...c, picks: c.picks.map((p, j) => (j === i ? { ...p, minReq: pick(k.tiers, rand).requiredLevel } : p)) };
      }
      case 'ilvl': return { ...c, ilvl: pick([65, 70, 75, 80, 81, 82, 86], rand), magic: null };
      case 'pool': { const b = pick(groups, rand)[0]; const p = randomPicks(b.id, c.ilvl, maxSlots(b.id), rand); return p && { ...c, baseId: b.id, picks: p, magic: null }; }
      case 'mech': { const k = pick(['essences', 'omens', 'fracture', 'desecration'] as const, rand); return { ...c, mechs: { ...c.mechs, [k]: !c.mechs[k] } }; }
      case 'orb': return { ...c, orbTier: pick(['normal', 'greater', 'perfect'] as CurrencyTier[], rand) };
      default: {
        if (c.magic) return { ...c, magic: null };
        if (!canStartFromMagic(profileOf(c.baseId)) || !pool.prefixes.length || !pool.suffixes.length) return null;
        const p = pick(pool.prefixes, rand); const s = pick(pool.suffixes, rand);
        return modsShareGroup(p, s) ? null : { ...c, magic: { prefixModId: p.id, suffixModId: s.id } };
      }
    }
  };
  for (let i = 0; i < Number(stepsArg); i++) {
    const c = mutate(cur.c);
    if (!c) continue;
    let r: Row;
    try { r = run(c, `climb${shard}/${i}`); } catch (e) { if (String(e).includes('illegal')) continue; throw e; }
    if (val(r) >= val(cur)) cur = r;
  }
}
fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
const ok = rows.filter((r) => 'states' in r) as (Row & { states: number; transitions: number })[];
const top = ok.sort((a, b) => b.states - a.states)[0];
const stops: Record<string, number> = {};
for (const r of rows) if ('stopped' in r) stops[r.stopped] = (stops[r.stopped] ?? 0) + 1;
console.log(`${mode}-${shard}: ${rows.length} goals, stopped ${JSON.stringify(stops)}, top ${top?.states}/${top?.transitions}, ${data.bases.find((b) => b.id === top?.c.baseId)?.itemClass} ilvl${top?.c.ilvl} magic=${!!top?.c.magic} ${top?.c.picks.map((p) => p.key + '@' + p.minReq).join(' ; ')}`);
