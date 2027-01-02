import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, canStartFromMagic, profileOfBase, type CraftingTargetSpec, type LevelCState, type MagicStartSpec } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { AppError } from '../src/errors';
import { enumerateActionsC, resolveGoalContext, startStateC } from '../src/rules/transitionEngine';
import { solvePolicy } from '../src/solver/solveRoute';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { carryMagic, carryPicks, clashWith, defaultMinReq, kindsFor, type AffixKind, type MagicPlan } from '../src/ui/affixes';
import { importItem } from '../src/ui/itemText';
import { DEFAULT_PLAN, planFromHash, planToHash } from '../src/ui/planLink';
import { dataset } from './fixtures';

type Side = 'P' | 'S';
const baseNamed = (name: string) => dataset.bases.find((b) => b.name === name)!;
const target = (group: string, side: Side): CraftingTargetSpec => ({ id: group, label: group, side, group, minReq: 1, isDesecrated: false });
const ctxFor = (name: string, targets: readonly CraftingTargetSpec[], magicStart?: MagicStartSpec) => {
  const baseId = baseNamed(name).id;
  return resolveGoalContext(resolveWeaponPool(dataset, baseId, 82, DEFAULT_COMMUNITY_OVERLAY), {
    id: 't', title: 't', description: '', baseId, ilvl: 82, targets, magicStart,
    enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0,
  });
};
const junk = (rarity: 1 | 2, highP: number, highS: number): LevelCState => ({ ...startStateC(), rarity, highP, highS });
const GROUPS = {
  P: ['ColdDamage', 'FireDamage', 'LightningDamage', 'IncreasedLife', 'IncreasedMana'],
  S: ['ColdResistance', 'FireResistance', 'LightningResistance', 'Dexterity', 'Strength'],
};

describe('Affix limits in the rules', () => {
  it('shifts the Magic and Rare limits by the implicit, and leaves every other base alone', () => {
    // Matched loosely, so an implicit worded in a way the parser misses shows up here.
    const shifted = dataset.bases.filter((b) => /allowed/i.test(b.implicitEn ?? '') || b.affixLimitShift);
    const limits = Object.fromEntries(
      shifted.map((b) => {
        const { magicLimits: m, rareLimits: r } = profileOfBase(b);
        return [b.name, `${m.P}/${m.S} ${r.P}/${r.S}`];
      })
    );
    expect(limits).toEqual({
      'Absent Amulet': '0/0 2/2', 'Lament Amulet': '0/1 2/3', 'Portent Amulet': '1/0 3/2', 'Distorted Amulet': '1/0 3/2',
      'Dusk Amulet': '2/0 4/2', 'Gloam Amulet': '0/2 2/4', 'Penumbra Amulet': '3/0 5/1', 'Tenebrous Amulet': '0/3 1/5',
      'Dusk Ring': '2/0 4/2', 'Gloam Ring': '0/2 2/4', 'Penumbra Ring': '3/0 5/1', 'Tenebrous Ring': '0/3 1/5',
      'Twisted Amulet': '0/1 2/3',
    });
    for (const b of dataset.bases) {
      if (shifted.includes(b)) continue;
      const rare = b.itemClass === 'Jewel' ? 2 : 3;
      expect(profileOfBase(b), b.name).toMatchObject({ magicLimits: { P: 1, S: 1 }, rareLimits: { P: rare, S: rare } });
    }
  });

  it('handles Absent Amulet as a 0/0 Magic base that upgrades via empty Magic to 2/2 Rare', () => {
    const absent = baseNamed('Absent Amulet');
    const profile = profileOfBase(absent);
    expect(canStartFromMagic(profile)).toBe(false);
    const ctx = ctxFor('Absent Amulet', [target('IncreasedLife', 'P'), target('ColdResistance', 'S')]);
    const transmutes = enumerateActionsC(startStateC(), ctx).filter((a) => a.action.startsWith('NEW_BASE_TRANSMUTE'));
    expect(transmutes.length).toBeGreaterThan(0);
    for (const act of transmutes) {
      expect(act.transitions).toHaveLength(1);
      expect(act.transitions[0].prob).toBeCloseTo(1, 6);
      const st = act.transitions[0].state;
      expect(st).toMatchObject({ rarity: 1, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0 });
    }
    const emptyMagic = transmutes[0].transitions[0].state;
    const regals = enumerateActionsC(emptyMagic, ctx).filter((a) => a.action.startsWith('REGAL'));
    expect(regals.length).toBeGreaterThan(0);
    expect(regals.every((a) => a.transitions.every((t) => t.state.rarity === 2))).toBe(true);
    const graph = buildMdpGraph(ctx);
    const sol = solvePolicy(graph);
    expect(sol.converged).toBe(true);
    expect(Number.isFinite(sol.expectedSteps)).toBe(true);
  });

  it('accepts as many targets as the base holds and no more', () => {
    for (const [name, maxP, maxS] of [['Dusk Ring', 4, 2], ['Gloam Ring', 2, 4]] as const) {
      for (const [side, max] of [['P', maxP], ['S', maxS]] as const) {
        const pick = (n: number) => GROUPS[side].slice(0, n).map((g) => target(g, side));
        expect(ctxFor(name, pick(max))).toMatchObject({ maxP, maxS });
        const used = { P: 0, S: 0, [side]: max + 1 };
        expect(() => ctxFor(name, pick(max + 1))).toThrow(new AppError({ code: 'sidesOverfull', used, maxP, maxS }));
      }
    }
  });

  it('fills a Magic item only on the sides it has', () => {
    for (const [name, side, room] of [['Dusk Ring', 'P', 2], ['Gloam Ring', 'S', 2], ['Penumbra Ring', 'P', 3], ['Twisted Amulet', 'S', 1]] as const) {
      const ctx = ctxFor(name, [target('IncreasedLife', 'P'), target('ColdResistance', 'S')]);
      const wrongTarget = side === 'P' ? 2 : 1;
      for (let held = 0; held <= room; held++) {
        const st = held === 0 ? startStateC() : junk(1, side === 'P' ? held : 0, side === 'S' ? held : 0);
        const adds = enumerateActionsC(st, ctx).filter((a) => /^(NEW_BASE_TRANSMUTE|AUGMENT)/.test(a.action));
        expect(adds.length > 0, `${name} holding ${held}`).toBe(held < room);
        for (const { state } of adds.flatMap((a) => a.transitions)) {
          expect(state.mask & wrongTarget).toBe(0);
          expect(side === 'P' ? state.lowS + state.highS : state.lowP + state.highP).toBe(0);
        }
      }
    }
  });

  it('fills a Rare item up to the shifted limits', () => {
    const ctx = ctxFor('Dusk Ring', [target('IncreasedLife', 'P')]);
    const adds = (highP: number, highS: number) =>
      enumerateActionsC(junk(2, highP, highS), ctx).map((a) => a.action).filter((a) => a.endsWith('EXALT')).sort();
    expect(adds(3, 1)).toEqual(['EXALT', 'OMEN_DEXTRAL_EXALT', 'OMEN_GREATER_EXALT', 'OMEN_SINISTRAL_EXALT']);
    expect(adds(2, 1)).toEqual([
      'EXALT',
      'OMEN_DEXTRAL_EXALT',
      'OMEN_GREATER_EXALT',
      'OMEN_SINISTRAL_EXALT',
      'OMEN_SINISTRAL_GREATER_EXALT',
    ]);
    expect(adds(3, 0)).toEqual([
      'EXALT',
      'OMEN_DEXTRAL_EXALT',
      'OMEN_DEXTRAL_GREATER_EXALT',
      'OMEN_GREATER_EXALT',
      'OMEN_SINISTRAL_EXALT',
    ]);
    expect(adds(2, 0)).toEqual([
      'EXALT',
      'OMEN_DEXTRAL_EXALT',
      'OMEN_DEXTRAL_GREATER_EXALT',
      'OMEN_GREATER_EXALT',
      'OMEN_SINISTRAL_EXALT',
      'OMEN_SINISTRAL_GREATER_EXALT',
    ]);
    expect(adds(3, 2)).toEqual(['EXALT', 'OMEN_SINISTRAL_EXALT']);
    expect(adds(4, 1)).toEqual(['EXALT', 'OMEN_DEXTRAL_EXALT']);
    expect(adds(4, 2)).toEqual([]);

    const penumbraCtx = ctxFor('Penumbra Ring', [target('IncreasedLife', 'P')]);
    const penumbraAdds = enumerateActionsC(junk(2, 0, 0), penumbraCtx)
      .map((a) => a.action)
      .filter((a) => a.endsWith('EXALT'))
      .sort();
    expect(penumbraAdds).toContain('OMEN_SINISTRAL_GREATER_EXALT');
    expect(penumbraAdds).toContain('OMEN_GREATER_EXALT');
    expect(penumbraAdds).not.toContain('OMEN_DEXTRAL_GREATER_EXALT');
  });

  it('accepts valid shifted Magic starts and rejects disallowed or overflowing sides', () => {
    const life = [target('IncreasedLife', 'P')];
    const { prefixes, suffixes } = ctxFor('Dusk Ring', life).pool;
    const distinctPrefixes: (typeof prefixes)[number][] = [];
    for (const p of prefixes) {
      if (distinctPrefixes.every((x) => !x.groups.some((g) => p.groups.includes(g)))) distinctPrefixes.push(p);
      if (distinctPrefixes.length === 3) break;
    }
    expect(ctxFor('Iron Ring', life, { modIds: [distinctPrefixes[0].id, suffixes[0].id] }).ownStart).not.toBeNull();
    expect(ctxFor('Dusk Ring', life, { modIds: [distinctPrefixes[0].id, distinctPrefixes[1].id] }).ownStart).not.toBeNull();
    expect(ctxFor('Penumbra Ring', life, { modIds: distinctPrefixes.map((p) => p.id) }).ownStart).not.toBeNull();
    expect(ctxFor('Twisted Amulet', life, { modIds: [suffixes[0].id] }).ownStart).not.toBeNull();
    expect(() => ctxFor('Dusk Ring', life, { modIds: [distinctPrefixes[0].id, suffixes[0].id] })).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'S', baseName: 'Dusk Ring', ilvl: 82 })
    );
    expect(() => ctxFor('Dusk Ring', life, { modIds: distinctPrefixes.map((p) => p.id) })).toThrow(
      new AppError({ code: 'magicModNotInPool', side: 'P', baseName: 'Dusk Ring', ilvl: 82 })
    );
  });
});

describe('Affix limits in the planner', () => {
  const [dusk, gloam, iron] = ['Dusk Ring', 'Gloam Ring', 'Iron Ring'].map(baseNamed);
  const kinds = kindsFor(dataset, dusk.id, 82);
  const rolled = (side: Side): AffixKind[] =>
    GROUPS[side].map((g) => kinds.find((k) => k.source === 'roll' && k.side === side && k.tiers[0].primaryGroup === g)!);
  const picksOf = (ks: readonly AffixKind[]) => ks.map((k) => ({ key: k.key, minReq: defaultMinReq(k) }));

  it('offers, carries over and reads from links what the base holds', () => {
    for (const [base, side, room] of [[dusk, 'P', 4], [dusk, 'S', 2], [gloam, 'P', 2], [gloam, 'S', 4], [iron, 'P', 3], [iron, 'S', 3]] as const) {
      const five = rolled(side);
      const profile = profileOfBase(base);
      expect(clashWith(five[room - 1], five.slice(0, room - 1), profile)).toBeNull();
      expect(clashWith(five[room], five.slice(0, room), profile)).toEqual({ code: 'sideFull', side });
      const { kept, dropped } = carryPicks(picksOf(five), kinds, kinds, profile);
      const most = Math.min(5, room + 2);
      expect([kept.length, dropped.length]).toEqual([most, 5 - most]);
      const read = planFromHash(dataset, planToHash({ ...DEFAULT_PLAN, base, picks: picksOf(five) }, kinds));
      expect(read.plan.picks).toEqual(picksOf(five.slice(0, most)));
      expect(read.note).toEqual(most < 5 ? { code: 'affixesLost', count: 5 - most } : null);
    }
  });

  it('keeps only the sides a starting Magic item can hold', () => {
    const [p, s] = [rolled('P')[0], rolled('S')[0]];
    const absent = baseNamed('Absent Amulet');
    const magic: MagicPlan = { modIds: [p.tiers[0].id, s.tiers[0].id] };
    expect(carryMagic(magic, kinds, kinds, profileOfBase(iron))).toEqual({ magic, dropped: [] });
    expect(carryMagic(magic, kinds, kinds, profileOfBase(dusk))).toEqual({ magic: { modIds: [p.tiers[0].id] }, dropped: [s] });
    expect(carryMagic(magic, kinds, kinds, profileOfBase(absent))).toEqual({ magic: null, dropped: [p, s] });
    const read = planFromHash(dataset, planToHash({ ...DEFAULT_PLAN, base: dusk, magic }, kinds));
    expect(read.plan.magic).toEqual({ modIds: [p.tiers[0].id] });
    expect(read.note).toEqual({ code: 'affixesLost', count: 1 });
  });

  it('reads four prefixes off a pasted Dusk Ring', () => {
    const wanted = [...rolled('P').slice(0, 4), ...rolled('S').slice(0, 2)];
    const mods = wanted.flatMap((k) => {
      const mod = k.tiers[0];
      const lines = mod.text.replace(/\((\d+(?:\.\d+)?)[-–]\d+(?:\.\d+)?\)/g, '$1').split(' / ');
      return [`{ ${k.side === 'P' ? 'Prefix' : 'Suffix'} Modifier "${mod.name}" (Tier: 1) }`, ...lines];
    });
    const text = [
      ['Item Class: Rings', 'Rarity: Rare', 'Synthetic Name', dusk.name],
      ['Item Level: 82'],
      ['{ Implicit Modifier }', ...dusk.implicitEn!.split(' / ')],
      mods,
    ].map((s) => s.join('\n')).join('\n--------\n');
    const result = importItem(dataset, text);
    if (!result || 'rejected' in result) throw new Error(JSON.stringify(result));
    expect(result.plan.base).toBe(dusk);
    expect(result.skipped).toEqual([]);
    expect(result.plan.picks.map((x) => x.key)).toEqual(wanted.map((k) => k.key));
  });
});
