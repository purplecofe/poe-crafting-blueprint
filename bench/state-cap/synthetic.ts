/**
 * NOT real game data. No legal goal gets past ~60k states, so to measure bigger graphs this gives abyss
 * modifiers extra shared groups until `jams` targets can be shut out by abyss junk, as a future data sync might.
 */
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { poolOf, toGoal, type Case } from './lib';

export function syntheticContext(c: Case, jams: number) {
  const { pool, kinds } = poolOf(c.baseId, c.ilvl);
  const goal = toGoal(c);
  const abyss = kinds.find((k) => c.picks.some((p) => p.key === k.key) && k.source === 'abyss')!;
  const others = c.picks.map((p) => kinds.find((k) => k.key === p.key)!).filter((k) => k !== abyss).slice(0, jams);
  const field = abyss.side === 'P' ? 'desecratedPrefixes' : 'desecratedSuffixes';
  const own = new Set(abyss.tiers.map((t) => t.id));
  let i = 0;
  const list = pool[field].map((m) => (own.has(m.id) ? m : i < others.length ? { ...m, groups: [...others[i].groups], primaryGroup: [...others[i++].groups][0] } : m));
  return resolveGoalContext({ ...pool, [field]: list }, goal);
}
