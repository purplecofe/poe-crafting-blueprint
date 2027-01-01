import { describe, expect, it } from 'vitest';
import {
  activePicks, canKeep, carryPicks, defaultMinReq, findHeldById, findOnRare, isHeldOnly, kindsFor, picksAfterAdding, picksAfterRemoving, plainRare, withoutAbsorbed,
  type Pick,
} from '../src/ui/affixes';
import { getItemProfile } from '../src/data/types';
import { dataset } from './fixtures';

const RING = 'Metadata/Items/Rings/FourRing1';
const kinds = kindsFor(dataset, RING, 82);
const ring = getItemProfile('Ring');
const kindOf = (modId: string) => findHeldById(kinds, modId)!.kind;
const life = kindOf('IncreasedLife8');
const fire = kindOf('FireResist8');
const cold = kindOf('ColdResist8');
const picks: readonly Pick[] = [life, fire, cold].map((k) => ({ key: k.key, minReq: defaultMinReq(k) }));
/** What a pick asks for, without how it depends on the item. */
const wanted = (list: readonly Pick[]) => list.map(({ via: _, ...p }) => p);

describe('Picks made before the starting item is filled in', () => {
  it('come back when the modifier is taken off the Magic item again', () => {
    const t5 = findHeldById(kinds, 'IncreasedLife4')!;
    const after = picksAfterAdding(picks, life, 'magic');
    // While it is on the item, the target is the item's own tier instead of the pick.
    expect(wanted(activePicks(after, [t5]))).toEqual(picks.slice(1));
    expect(wanted(activePicks(after, []))).toEqual(picks);
  });

  it('keep a tier the player chose, whether or not the Magic item has the modifier', () => {
    const own = [{ key: life.key, minReq: life.tiers[0].requiredLevel }];
    const after = picksAfterAdding(own, life, 'magic');
    expect(activePicks(after, [findHeldById(kinds, 'IncreasedLife4')!])).toEqual(own);
  });

  it('stay when the modifier is taken off a Rare item, unless only "keep" made them', () => {
    const empty = plainRare([]);
    expect(picksAfterRemoving(picksAfterAdding(picks, life, 'rare'), kinds, life, empty)).toEqual(picks);
    const ticked: readonly Pick[] = [{ ...picks[0], via: 'ticked' }, ...picks.slice(1)];
    expect(picksAfterRemoving(ticked, kinds, life, empty)).toEqual(picks.slice(1));
    // Filled in again after the item was replaced, it is the player's own pick.
    expect(picksAfterRemoving(picksAfterAdding(ticked, life, 'rare'), kinds, life, empty)).toEqual(picks);
  });

  it('never stay for a modifier nothing can add', () => {
    const base = dataset.bases.find((b) => b.itemClass === 'Ring' && kindsFor(dataset, b.id, 82).some(isHeldOnly))!;
    const own = kindsFor(dataset, base.id, 82);
    const genesis = own.find(isHeldOnly)!;
    expect(findOnRare(own, genesis.tiers[0].id)?.kind).toBe(genesis);
    expect(picksAfterRemoving([{ key: genesis.key, minReq: 1 }], own, genesis, plainRare([]))).toEqual([]);
  });

  it('survive a change of base while the Magic item stands in for them', () => {
    const after = picksAfterAdding(picks, life, 'magic');
    expect(carryPicks(after, kinds, kinds, ring).kept).toEqual(after);
  });

  it('give way to a flexible pool that covers them', () => {
    const pool = kinds.find((k) => k.pool?.id === 'any_res')!;
    const held = findHeldById(kinds, 'FireResist8')!;
    const after = picksAfterAdding([picks[0], picks[1]], fire, 'magic');
    const pick: Pick = { key: pool.key, minReq: defaultMinReq(pool), count: 1 };
    const next = [...withoutAbsorbed(after, kinds, pool, pick), pick];
    expect(next).toEqual([picks[0], pick]);
    expect(canKeep(held, [{ kind: pool, pick }], ring)).toBe(false);
  });
});
