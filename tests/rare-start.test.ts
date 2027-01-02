import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isRareOnlyBase } from '../src/data/baseRules';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, MAX_ITEM_LEVEL, profileOfBase, type CraftingGoal } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { errorDetail } from '../src/errors';
import { WORDS } from '../src/i18n';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { solveMdp } from '../src/solver/howardSolver';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../src/solver/monteCarlo';
import { REFINE_ERROR, refineSteps } from '../src/solver/refine';
import { extractRouteMap } from '../src/solver/routeMap';
import { addRareMod, clashWith, findOnRare, fitRare, kindsFor, sourceTaken, toRareStart, withSource, type ModSource } from '../src/ui/affixes';
import { importItem } from '../src/ui/itemText';
import { DEFAULT_PLAN, planFromHash, planToHash, type Plan } from '../src/ui/planLink';
import { dataset, RARE_GOALS, solveGoal } from './fixtures';

const FIXTURES: { rare: { source: string; unread: number; text: string }[] } = JSON.parse(fs.readFileSync('tests/item-text-fixtures.json', 'utf8'));
const GRASPING_MAIL = 'Metadata/Items/Armours/BodyArmours/FourBodyStrDexInt3';
const BREACH_RING = dataset.bases.find((b) => b.name === 'Breach Ring')!;
const PORTENT = 'Metadata/Items/Amulets/FourAmuletB1b';
const poolOf = (id: string, ilvl = 82) => resolveWeaponPool(dataset, id, ilvl, DEFAULT_COMMUNITY_OVERLAY);

const genesisMods = (pool: ReturnType<typeof poolOf>) => pool.heldOnlyMods.filter((m) => m.domain === 'item');
const otherworldlyMods = (pool: ReturnType<typeof poolOf>) => pool.heldOnlyMods.filter((m) => m.domain === 'desecrated');

describe('data for Rare items', () => {
  it('gives Grasping Mail the modifiers its implicit adds', () => {
    const pool = poolOf(GRASPING_MAIL, MAX_ITEM_LEVEL);
    expect([pool.prefixes.length, pool.suffixes.length]).toEqual([212, 195]);
  });

  it('knows Genesis Tree modifiers on jewellery without letting them roll', () => {
    for (const itemClass of ['Ring', 'Amulet', 'Belt']) {
      const pool = poolOf(dataset.bases.find((b) => b.itemClass === itemClass)!.id);
      expect(genesisMods(pool).length, itemClass).toBeGreaterThan(0);
      const rollable = new Set([...pool.prefixes, ...pool.suffixes].map((m) => m.id));
      expect(genesisMods(pool).filter((m) => rollable.has(m.id))).toEqual([]);
    }
    expect(genesisMods(poolOf(PORTENT.replace('FourAmuletB1b', 'FourAmulet1'))).every((m) => m.weight === 0)).toBe(true);
  });

  it('knows Otherworldly modifiers on jewellery without letting them roll or be revealed', () => {
    const found = Object.fromEntries(dataset.weaponClasses.map((c) => {
      const pool = poolOf(dataset.bases.find((b) => b.itemClass === c)!.id);
      const addable = new Set([...pool.prefixes, ...pool.suffixes, ...pool.desecratedPrefixes, ...pool.desecratedSuffixes].map((m) => m.id));
      expect(otherworldlyMods(pool).filter((m) => m.weight !== 0 || addable.has(m.id)), c).toEqual([]);
      return [c, otherworldlyMods(pool).length] as const;
    }).filter(([, n]) => n > 0));
    expect(found).toEqual({ Ring: 16, Amulet: 4, Belt: 16 });
  });

  it('marks the bases that are never Normal or Magic', () => {
    const byClass = dataset.bases.filter((b) => isRareOnlyBase(b.id)).reduce<Record<string, number>>((n, b) => ({ ...n, [b.itemClass]: (n[b.itemClass] ?? 0) + 1 }), {});
    expect(byClass).toEqual({ Ring: 12, Amulet: 8, Belt: 4, 'Body Armour': 1 });
  });
});

describe('pasted Rare items', () => {
  /** What the item's own headers say of each modifier. */
  const headersOf = (text: string) => {
    const heads = [...text.matchAll(/^\{ .*\}$/gm)].map((m) => m[0]);
    const bodies = text.split(/^\{ .*\}$/m).slice(1).map((b) => b.split('--------')[0]);
    const source = (s: string): ModSource => (/Desecrated|\(desecrated\)/.test(s) ? 'desecrated' : /Crafted|\(crafted\)/.test(s) ? 'crafted' : /Fractured|\(fractured\)/.test(s) ? 'fractured' : 'plain');
    return heads.flatMap((h, i) => (/Prefix|Suffix/.test(h) ? [{ side: /Prefix/.test(h) ? 'P' : 'S', source: source(h + bodies[i]), lines: bodies[i].trim().split('\n').length }] : []));
  };

  it('restores real items line by line, with the source of each modifier', () => {
    expect(FIXTURES.rare.filter((x) => x.unread === 0).length).toBeGreaterThanOrEqual(10);
    for (const { source, unread, text } of FIXTURES.rare) {
      const item = importItem(dataset, text);
      if (!item || 'rejected' in item || !item.rare) throw new Error(`not imported: ${source}`);
      expect(item.locked).toBeNull();
      expect(item.rare.unread.length, source).toBe(unread);
      const kinds = kindsFor(dataset, item.plan.base!.id, item.plan.ilvl);
      const got = item.rare.mods.map((x) => {
        const { mod } = findOnRare(kinds, x.modId)!;
        return `${mod.side} ${x.source} ${mod.text.split(' / ').length}`;
      });
      const want = headersOf(text).map((h) => `${h.side} ${h.source} ${h.lines}`);
      // The amulet's old spell damage tier shares its name with a Genesis Tree one.
      if (source.includes('amulet-desecrated')) expect(item.rare.mods.map((x) => findOnRare(kinds, x.modId)!.kind.source)).not.toContain('genesis');
      expect(got.length, source).toBe(want.length - unread);
      for (const g of got) {
        expect(want, source).toContain(g);
        want.splice(want.indexOf(g), 1);
      }
      expect(fitRare(item.rare.mods, kinds, profileOfBase(item.plan.base!))).toEqual({ kept: item.rare.mods, lost: [] });
      const plan: Plan = { ...item.plan, picks: [], rare: { ...item.rare, unread: item.rare.unread.map(() => '') } };
      expect(planFromHash(dataset, planToHash(plan, kinds))).toEqual({ plan, note: null });
    }
  });

  const head = (extra = '') => `Item Class: Helmets\nRarity: Rare\nDoom Crown\nDruidic Crown\n--------\nItem Level: 82\n--------\n${extra}`;
  const rareOf = (text: string) => {
    const item = importItem(dataset, text);
    if (!item || 'rejected' in item) throw new Error('not imported');
    return item;
  };

  it('asks about a modifier rather than guess against its header', () => {
    const both = rareOf(head('{ Suffix Modifier "of Windfall" (Tier: 1) }\n22(22-25)% increased Rarity of Items found\n{ Prefix Modifier "Aqua" (Tier: 5) — Mana }\n+74(65-79) to maximum Mana'));
    expect(both.rare!.unread).toEqual(['22(22-25)% increased Rarity of Items found']);
    expect(both.rare!.mods).toHaveLength(1);
    const unknown = rareOf(head('+74 to maximum Mana\n+5 to Something New'));
    expect(unknown.rare!.unread).toEqual(['+5 to Something New']);
  });

  it('reads every Otherworldly modifier, in either language and format', () => {
    const roll = (text: string, ranges: boolean) => text.replace(/\(([\d.]+)[-–]([\d.]+)\)/g, (_, a, b) => (ranges ? `${a}(${a}-${b})` : a)).replaceAll(' / ', '\n');
    for (const itemClass of ['Ring', 'Amulet', 'Belt']) {
      const base = dataset.bases.find((b) => b.itemClass === itemClass)!;
      const cls = dataset.weaponClassMeta[itemClass];
      for (const mod of otherworldlyMods(poolOf(base.id))) {
        const en = `Item Class: ${cls.name}\nRarity: Rare\nDoom Loop\n${base.name}\n--------\nItem Level: 82\n--------\n`;
        const zh = `物品種類: ${cls.nameZh}\n稀有度: 稀有\n末日之環\n${base.nameZh}\n--------\n物品等級: 82\n--------\n`;
        for (const text of [
          `${en}{ Desecrated ${mod.side === 'P' ? 'Prefix' : 'Suffix'} Modifier "${mod.name}" (Tier: 1) }\n${roll(mod.text, true)}`,
          `${en}${roll(mod.text, false)} (desecrated)`,
          `${zh}{ 褻瀆${mod.side === 'P' ? '前綴' : '後綴'} "${mod.nameZh}"(階層：1) }\n${roll(mod.textZh!, true)}`,
          `${zh}${roll(mod.textZh!, false)} (desecrated)`,
        ]) {
          const item = rareOf(text);
          expect(item.rare, text).toEqual({ mods: [{ modId: mod.id, source: 'desecrated' }], unread: [] });
          // A white base has no way to get it.
          expect(item.plan.picks).toEqual([]);
        }
      }
    }
  });

  it('does not start from an item no currency can change', () => {
    for (const [footer, locked] of [['Corrupted', 'corrupted'], ['Mirrored', 'mirrored'], ['Sanctified', 'sanctified'], ['已汙染', 'corrupted'], ['已複製', 'mirrored']]) {
      const item = rareOf(head(`+74 to maximum Mana\n--------\n${footer}`));
      expect(item).toMatchObject({ locked, rare: null });
      expect(item.plan.picks).toHaveLength(1);
    }
    expect(importItem(dataset, head('Unidentified'))).toEqual({ rejected: 'unidentified' });
  });
});

describe('sources and links of a Rare item', () => {
  const kinds = kindsFor(dataset, BREACH_RING.id, 82);
  const first = (source: string, side: string, not: readonly string[] = []) => {
    const kind = kinds.find((k) => k.source === source && k.side === side && !not.includes(k.key))!;
    return { kind, mod: kind.tiers[0] };
  };

  it('keeps at most one modifier per source', () => {
    const a = first('roll', 'P');
    const b = first('roll', 'S');
    const abyss = first('abyss', 'S');
    let mods = addRareMod(addRareMod([], kinds, a), kinds, b);
    mods = withSource(mods, kinds, a.mod.id, 'fractured');
    mods = withSource(mods, kinds, b.mod.id, 'fractured');
    expect(mods.map((x) => x.source)).toEqual(['plain', 'fractured']);
    mods = addRareMod(withSource(mods, kinds, a.mod.id, 'desecrated'), kinds, abyss);
    expect(mods.map((x) => x.source)).toEqual(['plain', 'fractured', 'desecrated']);
    expect(sourceTaken(mods, kinds, a.mod.id, 'desecrated')).toBe(true);
    expect(toRareStart(mods)).toEqual({ modIds: mods.map((x) => x.modId), fractured: b.mod.id, desecrated: abyss.mod.id });
  });

  it('keeps an Otherworldly modifier as the one desecrated modifier, and only while the item has it', () => {
    const { kind, mod } = first('otherworldly', 'S');
    expect(clashWith(first('abyss', 'P').kind, [kind], profileOfBase(BREACH_RING))).toEqual({ code: 'oneAbyss' });
    const plan: Plan = {
      ...DEFAULT_PLAN, base: BREACH_RING, picks: [{ key: kind.key, minReq: mod.requiredLevel }],
      rare: { mods: [{ modId: mod.id, source: 'desecrated' }], unread: [] },
    };
    expect(planFromHash(dataset, planToHash(plan, kinds))).toEqual({ plan, note: null });
    expect(planFromHash(dataset, planToHash({ ...plan, rare: null }, kinds))).toMatchObject({ plan: { picks: [] }, note: { code: 'affixesLost', count: 1 } });
  });

  it('round-trips sources, unread modifiers and a kept Genesis Tree modifier', () => {
    const a = first('roll', 'P');
    const genesis = first('genesis', 'S');
    const plan: Plan = {
      ...DEFAULT_PLAN,
      base: BREACH_RING,
      picks: [{ key: genesis.kind.key, minReq: genesis.mod.requiredLevel }],
      rare: { mods: [{ modId: a.mod.id, source: 'crafted' }, { modId: genesis.mod.id, source: 'fractured' }], unread: ['', ''] },
    };
    const hash = planToHash(plan, kinds);
    expect(hash).toContain(':c');
    expect(planFromHash(dataset, hash)).toEqual({ plan, note: null });
    // Taken off the item, it is no longer something a route can reach.
    expect(planFromHash(dataset, planToHash({ ...plan, rare: null }, kinds))).toMatchObject({ plan: { picks: [] }, note: { code: 'affixesLost', count: 1 } });
    expect(planFromHash(dataset, `${hash.split('&rare=')[0]}&rare=NoSuchMod`)).toMatchObject({ plan: { rare: { mods: [] } }, note: { count: 2 } });
  });
});

describe('routes from a Rare item', () => {
  for (const { name, goal } of RARE_GOALS) {
    it(`${name}: 50,000 concrete items agree`, async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const { ctx, graph, sol } = solveGoal(goal);
      expect(sol.converged).toBe(true);
      const E = sol.stepV[0];
      const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, E, { trials: 50_000, seed: 20261225 });
      expect(mc.missingPolicyHits).toBe(0);
      expect(mc.timeoutCount).toBe(0);
      expect(Math.abs(mc.gapPct)).toBeLessThan(5);

      const refined = refineSteps(graph, sol)!;
      expect(refined.settled).toBe(true);
      expect(refined.error).toBeLessThanOrEqual(REFINE_ERROR);
      // Five standard errors of the plain run: tight enough to catch a biased estimate, and it never flakes.
      const noise = 5 * Math.sqrt(mc.sample.variance / mc.trials) + 2 * refined.error * refined.steps;
      expect(Math.abs(mc.sample.mean - refined.steps)).toBeLessThan(noise);

      const map = extractRouteMap(graph, sol);
      for (const s of map.steps.flatMap((x) => x.situations)) {
        const [targetName, modName] = [(i: number) => goal.targets[i].label, (id: string) => id];
        for (const slot of [...s.board.prefixes, ...s.board.suffixes]) expect(WORDS.zh.m.slot(slot, targetName, modName)).toBeTruthy();
        const after = s.outcomes.reduce((sum, o) => sum + o.prob * o.remaining, 0);
        expect((after + 1) / s.remaining).toBeCloseTo(1, 2);
      }
      expect(map.ownRarity).toBe(2);
      expect(ctx.canRestart).toBe(!isRareOnlyBase(goal.baseId) && !goal.targets.some((x) => x.isHeldOnly));
      if (!ctx.canRestart) expect(map.bases).toBe(0);
      expect(graph.states.every((st) => st.rarity === 2)).toBe(true);
    });
  }

  // Both resistances are too low for the target, and only one of them holds the crafted slot.
  it('frees the crafted slot with the modifier that blocked a flexible target: 50,000 concrete items agree', () => {
    const ring = 'Metadata/Items/Rings/FourRing5';
    const essence = poolOf(ring).essenceMods.find((m) => m.side === 'P')!;
    const { ctx, graph, sol } = solveGoal({
      id: '', title: '', description: '', baseId: ring, ilvl: 82,
      targets: [
        { id: essence.id, label: essence.id, side: 'P', group: essence.groups[0], modId: essence.id, minReq: essence.requiredLevel, isDesecrated: false, isEssenceOnly: true },
        { id: 'res', label: 'res', side: 'S', group: 'FireResistance', minReq: 60, isDesecrated: false, pool: { id: 'any_res', count: 1, includeChaos: true } },
      ],
      rareStart: { modIds: ['FireResist4', 'ColdResist3', 'IncreasedLife1'], crafted: 'FireResist4' },
    });
    expect(graph.isGoal).toContain(1);
    expect(sol.converged).toBe(true);
    const mc = runConcreteMonteCarlo(ctx, graph, sol.policyNames, sol.stepV[0], { trials: 50_000, seed: 20261225 });
    expect(mc.missingPolicyHits).toBe(0);
    expect(mc.timeoutCount).toBe(0);
    expect(Math.abs(mc.gapPct)).toBeLessThan(5);
  });

  it('finds no route when locked junk takes the place of a target on a base that cannot be replaced', () => {
    const { goal } = RARE_GOALS.find((x) => x.name === 'Rare-only base')!;
    const { modIds } = goal.rareStart!;
    const ctx = resolveGoalContext(poolOf(goal.baseId, goal.ilvl), {
      ...goal, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, rareStart: { modIds, fractured: modIds.at(-1)! },
    });
    const graph = buildMdpGraph(ctx);
    expect(graph.isGoal.some((g) => g === 1)).toBe(false);
  });

  it('shows the junk the item came with by name', () => {
    const { goal } = RARE_GOALS[0];
    const { graph, sol } = solveGoal(goal);
    const map = extractRouteMap(graph, sol);
    const start = map.steps.flatMap((s) => s.situations).find((s) => s.id === map.startSituationId)!;
    const shown = [...start.board.prefixes, ...start.board.suffixes].flatMap((s) => (s.kind === 'ownJunk' ? [s.modId] : []));
    expect(shown.length).toBeGreaterThan(0);
    expect(goal.rareStart!.modIds).toEqual(expect.arrayContaining(shown));
  });

  it('remembers less of the item to fit more goals, with nearly the same answer', () => {
    const { goal } = RARE_GOALS[0];
    const full: CraftingGoal = { ...goal, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0 };
    const runs = [2, 1, 0].map((forgetAfter) => {
      const graph = buildMdpGraph(resolveGoalContext(poolOf(goal.baseId, goal.ilvl), full, forgetAfter));
      const sol = solveMdp(graph, { restartPenalty: 0 });
      return { states: graph.numStates, steps: refineSteps(graph, sol)!.steps };
    });
    expect(runs[1].states).toBeLessThan(runs[0].states);
    expect(runs[2].states).toBeLessThan(runs[1].states);
    for (const r of runs) expect(r.steps / runs[0].steps).toBeCloseTo(1, 1);
  });

  it('rejects a Rare item that cannot exist', () => {
    const { goal } = RARE_GOALS[0];
    const { modIds } = goal.rareStart!;
    const fail = (rareStart: CraftingGoal['rareStart']) => {
      try {
        solveGoal({ ...goal, rareStart });
      } catch (err) {
        return errorDetail(err).code;
      }
      return null;
    };
    expect(fail({ modIds: ['NoSuchMod'] })).toBe('rareModNotOnBase');
    expect(fail({ modIds: [] })).toBe('rareModsOverfull');
    expect(fail({ modIds: [modIds[0], modIds[0]] })).not.toBeNull();
    expect(fail({ modIds, fractured: modIds[0], desecrated: modIds[0] })).toBe('rareSourcesClash');
  });
});
