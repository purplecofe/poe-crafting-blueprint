/** What decides which states a goal can reach: which outcomes are possible, never how likely they are. */
import { ALL_MIN_MOD_LEVELS } from '../../src/data/types';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { poolOf, toGoal, type Case } from './lib';

export function signatureOf(c: Case): string {
  const ctx = resolveGoalContext(poolOf(c.baseId, c.ilvl).pool, toGoal(c));
  const rolls = new Map<number, Set<string>>(ctx.targets.map((t) => [t.idx, new Set<string>()]));
  const junk = new Set<string>();
  for (const lvl of ALL_MIN_MOD_LEVELS) for (const side of ['P', 'S'] as const) {
    if (!ctx.canRollWithMinLevel(side, lvl)) continue;
    for (const o of ctx.getRollDist(0, 0, 0, side, lvl)) {
      if (o.targetIdx !== undefined) rolls.get(o.targetIdx)!.add(o.kind[0]); else junk.add(side + o.kind.slice(5));
    }
  }
  const jams = new Set<number>(); let clean = false;
  for (const t of ctx.targets) if (t.isDesecrated) for (const j of ctx.getDesUnveilDist(t.side, t.idx, 1, 0).missByJams) { if (j.jams >= 0) jams.add(j.jams); else clean = true; }
  const ts = ctx.targets.map((t) => [t.side, t.isDesecrated ? 'D' : '', t.essence ? (t.essence.tier === 'perfect' ? 'Ep' : 'E') : '', [...rolls.get(t.idx)!].sort().join(''), ctx.blockerSide[t.idx] === t.side ? '' : 'x', rolls.get(t.idx)!.has('b') && ctx.blockerIsLow[t.idx] ? 'l' : '', jams.has(t.idx) ? 'J' : ''].join('')).sort();
  return [`${ctx.maxP}${ctx.maxS}/${ctx.profile.magicLimits.P}${ctx.profile.magicLimits.S}`, ts.join(','), [...junk].sort().join(','), ctx.desJunkIsLow ? 'dl' : 'dh', clean ? 'c' : '', c.orbTier, c.ilvl, Object.values(c.mechs).map(Number).join('')].join(' ');
}
