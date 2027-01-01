import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED, profileOfBase, type ResolvedMod, type WeaponBase } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { resolveGoalContext } from '../src/rules/transitionEngine';
import { buildMdpGraph } from '../src/solver/mdpGraph';
import { clashWith, kindsFor, toTarget, type AffixKind } from '../src/ui/affixes';
import { importItem } from '../src/ui/itemText';
import { planFromHash, planToHash, type Plan } from '../src/ui/planLink';
import { dataset as data } from './fixtures';

/** Clipboard text from poe-trade-extension and real game copies; see `source` in the file. */
const FIXTURES: {
  poe2: { text: string; mods: { name: string; side: 'P' | 'S'; level: number | null }[] }[];
  poe1: string[];
  samples: Record<string, string>;
} = JSON.parse(fs.readFileSync('tests/item-text-fixtures.json', 'utf8'));

const kindsOf = (base: WeaponBase, ilvl: number, runeIds?: readonly string[]) => kindsFor(data, base.id, ilvl, runeIds);

function imported(text: string) {
  const result = importItem(data, text);
  if (!result || 'rejected' in result) throw new Error(`not imported: ${JSON.stringify(result)}`);
  const kinds = kindsOf(result.plan.base!, result.plan.ilvl, result.plan.runes);
  const picked = result.plan.picks.map((p) => {
    const kind = kinds.find((k) => k.key === p.key)!;
    return { kind, mod: kind.tiers.find((m) => m.requiredLevel === p.minReq)! };
  });
  return { ...result, kinds, picked };
}

/** What a player reads off the planner: affix name in the game's language, and where it comes from. */
const described = (picked: ReturnType<typeof imported>['picked']) => picked.map(({ kind, mod }) => `${mod.nameZh ?? mod.name} ${kind.source}`);

function expectSolvable(plan: Plan, kinds: readonly AffixKind[]) {
  expect(planFromHash(data, planToHash(plan, kinds))).toEqual({ plan, note: null });
  const pool = resolveWeaponPool(data, plan.base!.id, plan.ilvl, DEFAULT_COMMUNITY_OVERLAY, plan.runes);
  if (!plan.picks.length) return;
  const targets = plan.picks.slice(0, 2).map((p) => toTarget(kinds.find((k) => k.key === p.key)!, p.minReq));
  const goal = { id: 'x', title: '', description: '', baseId: plan.base!.id, ilvl: plan.ilvl, targets, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, maxOrbTier: plan.orbTier };
  expect(buildMdpGraph(resolveGoalContext(pool, goal)).states.length).toBeGreaterThan(1);
}

describe('pasted item import', () => {
  it('matches every catalogued affix of real trade items and skips the rest', () => {
    const skipped: Record<number, string[]> = {
      3: ['60% increased effect of Socketed Augment Items (crafted)'],
    };
    FIXTURES.poe2.forEach(({ text, mods }, i) => {
      const result = imported(text);
      expect(result.skipped, `#${i}`).toEqual(skipped[i] ?? []);
      for (const truth of mods) {
        const inPool = result.kinds.some((k) => k.tiers.some((m) => m.name === truth.name && m.side === truth.side));
        if (!inPool) continue;
        const hit = result.picked.some(({ mod }) => mod.name === truth.name && mod.side === truth.side && (truth.level === null || mod.requiredLevel === truth.level));
        expect(hit, `#${i} ${truth.name}`).toBe(true);
      }
      const catalogued = mods.filter((t) => result.kinds.some((k) => k.tiers.some((m) => m.name === t.name && m.side === t.side)));
      expect(result.picked.length, `#${i}`).toBe(new Set(catalogued.map((t) => t.name + t.side)).size);
      expectSolvable(result.plan, result.kinds);
    });
  });

  it('splits hybrid affixes apart and unsums lines that add up', () => {
    const warbow = imported(FIXTURES.poe2.find((f) => f.text.includes('\nWarbow\n'))!.text);
    expect(described(warbow.picked)).toContain("掠奪者的 roll");
    const focus = imported(FIXTURES.poe2.find((f) => f.text.includes('\nSacred Focus\n'))!.text);
    expect(described(focus.picked)).toEqual(expect.arrayContaining(['寧靜的 roll', '純藍的 roll']));
  });

  it('reads real English and Chinese copies, plain and advanced', () => {
    const cases: Record<string, { base: string; picks: string[] }> = {
      'en-alt-robe': { base: 'Sacramental Robe', picks: ['教宗的 roll', '執政官的 roll', '奪目的 roll', '海星之 roll', '高超之 roll', '完美探尋精髓 essence'] },
      'zh-alt-amulet': { base: 'Portent Amulet', picks: ['伯爵夫人的 roll', '圍城的 roll', '教授的 roll', '幻影之 roll', '大猩猩之 roll'] },
      'zh-alt-tiara': { base: 'Kamasan Tiara', picks: ['無法征服的 roll', '主教的 roll', '熾烈的 roll', '流亡之 roll', '艾菲吉之 roll', '雪人之 roll'] },
      'zh-alt-wand': { base: 'Bone Wand', picks: ['學徒的 roll', '慘痛 roll', '施放者的 roll', '瞳孔之 roll'] },
      'zh-magic-boots': { base: 'Sekhema Sandals', picks: ['攻不可破的 roll', '哈斯特之 roll'] },
      'zh-normal-spear': { base: 'Stalking Spear', picks: [] },
    };
    for (const [name, want] of Object.entries(cases)) {
      const result = imported(FIXTURES.samples[name]);
      expect(result.plan.base!.name, name).toBe(want.base);
      expect(described(result.picked), name).toEqual(want.picks);
      expect(result.skipped, name).toEqual([]);
    }
  });

  it('reads a Magic name whose affix runs into another class of base', () => {
    const mace = imported('Item Class: One Hand Maces\nRarity: Magic\nHeavy Crown Mace of the Brute\n--------\nItem Level: 80\n--------\n+20 to Strength');
    expect(mace.plan.base!.name).toBe('Crown Mace');
    expect(mace.skipped).toEqual([]);
  });

  it('allows for catalyst quality, which a plain copy adds to the numbers', () => {
    const ring = (mods: string[], zh = false) => [
      ...(zh ? ['稀有度: 稀有', 'Rapture Turn', '黃玉戒指'] : ['Rarity: Rare', 'Rapture Turn', 'Topaz Ring']), '--------',
      zh ? '品質 (魔力詞綴): +20% (augmented)' : 'Quality (Mana Modifiers): +20% (augmented)', '--------',
      zh ? '物品等級: 82' : 'Item Level: 82', '--------', ...mods,
    ].join('\n');
    const ids = (text: string) => {
      const result = imported(text);
      expect(result.skipped).toEqual([]);
      expect(result.rare!.unread).toEqual([]);
      return result.rare!.mods.map((m) => m.modId);
    };
    // A player's report: 15% light radius and 21% regeneration, both raised by a fifth. Fire Damage is not a Mana modifier.
    expect(ids(ring(['39% increased Fire Damage', '+45% to Cold Resistance', '25% increased Mana Regeneration Rate', '18% increased Light Radius'])))
      .toEqual(['FireDamagePercent6', 'ColdResist8', 'LightRadiusAndManaRegeneration3']);
    expect(ids(ring(['增加25%魔力回復率', '增加18%照亮範圍'], true))).toEqual(['LightRadiusAndManaRegeneration3']);
    // 45% shows as 54%, which without the quality reads as the tier above; the top roll, 69%, fits no tier at all.
    expect(ids(ring(['54% increased Mana Regeneration Rate']))).toEqual(['ManaRegeneration4']);
    expect(ids(ring(['82% increased Mana Regeneration Rate']))).toEqual(['ManaRegeneration6']);
    // Only a Perfect essence adds this one: 6% shows as 7%.
    expect(ids(ring(['7% increased maximum Mana (crafted)']))).toEqual(['essence:Perfect Essence of the Mind']);
    // Ctrl+Alt+C prints the rolls from before quality.
    expect(ids(ring(['{ Suffix Modifier "of Euphoria" (Tier: 2) — Mana — 20% Increased }', '54(50-59)% increased Mana Regeneration Rate']))).toEqual(['ManaRegeneration5']);
  });

  it('reads an item the character cannot use', () => {
    const text = 'Item Class: Quivers\nRarity: Magic\nYou cannot use this item. Its stats will be ignored\n--------\nBroadhead Quiver of the Lynx\n--------\nItem Level: 80\n--------\n+32 to Dexterity\n--------\nCan only be equipped if you are wielding a Bow.';
    const result = imported(text);
    expect(result.plan.base?.name).toBe('Broadhead Quiver');
    expect(result.skipped).toEqual([]);
    expect(result.picked.map(({ kind }) => kind.label.en)).toEqual(['+# to Dexterity']);
  });

  it('turns away what it cannot craft and ignores text that is not an item', () => {
    for (const text of FIXTURES.poe1) expect(importItem(data, text), text).toHaveProperty('rejected');
    expect(importItem(data, 'Item Class: Stackable Currency\nRarity: Currency\nDivine Orb')).toEqual({ rejected: 'notEquipment' });
    expect(importItem(data, '物品種類: 頭部\n稀有度: 傳奇\n星辰之冠\n--------\n物品等級: 80')).toEqual({ rejected: 'unique' });
    expect(importItem(data, 'Item Class: Helmets\nRarity: Rare\nDoom Visor\nGreat Helmet\n--------\nItem Level: 70')).toEqual({ rejected: 'unknownBase' });
    const poe1Ring = 'Item Class: Rings\nRarity: Rare\nGale Loop\nRuby Ring\n--------\nRequirements:\nLevel: 55\n--------\nItem Level: 80\n--------\n+30% to Fire Resistance (implicit)\n--------\n+40 to maximum Life';
    expect(importItem(data, poe1Ring)).toEqual({ rejected: 'poe1' });
    expect(importItem(data, 'Item Class: Charms\nRarity: Magic\nRuby Charm of the Owl\n--------\nItem Level: 80')).toEqual({ rejected: 'notEquipment' });
    for (const text of ['https://example.com/#base=x', 'hello\nworld', '']) expect(importItem(data, text)).toBeNull();
  });

  it('restores base, affixes and tiers of generated items of every class, in either language and format', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const shuffle = <T,>(xs: readonly T[]) => xs.map((x) => [random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
    const roll = (text: string, ranges = false) =>
      text.split(' / ').map((part) =>
        part.replace(/\((-?[\d.]+)[-–](-?[\d.]+)\)/g, (_, a: string, b: string) => {
          const [lo, hi] = [Math.min(+a, +b), Math.max(+a, +b)];
          const whole = Number.isInteger(+a) && Number.isInteger(+b);
          const v = whole ? lo + Math.floor(random() * (hi - lo + 1)) : Math.min(hi, Math.max(lo, Math.round((lo + random() * (hi - lo)) * 100) / 100));
          return ranges ? `${v}(${a}-${b})` : String(v);
        })
      );
    const shapes = (k: AffixKind) => k.tiers.flatMap((m) => [m.text, m.textZh ?? '']).flatMap((t) => t.split(' / ')).map((t) => t.replace(/\([^)]*\)|-?\d+(?:\.\d+)?|\s/g, ''));

    const shared = data.bases.filter((b) => data.bases.some((o) => o !== b && o.name === b.name));
    const firstOfClass = data.weaponClasses.flatMap((c) => data.bases.filter((b) => b.itemClass === c).slice(0, 1));
    expect(new Set(firstOfClass.map((b) => b.itemClass)).size).toBe(28);
    expect(new Set(shared.map((b) => b.name)).size).toBe(8);

    [...firstOfClass, ...shared].forEach((base, i) => {
      const zh = i % 2 === 1;
      const ilvl = 82;
      const kinds = kindsOf(base, ilvl).filter((k) => k.source === 'roll' && !k.pool);
      const profile = profileOfBase(base);
      const shield = ['TowerShield', 'Targe', 'CrestShield'].includes(base.itemClass);
      const meta = data.weaponClassMeta[base.itemClass];
      const implicit = zh ? base.implicitZh : base.implicitEn;
      const p = base.properties ?? {};
      const level = base.requirements?.level ?? base.dropLevel;
      const head = [
        [zh ? `物品種類: ${shield ? '盾' : meta.nameZh}` : `Item Class: ${shield ? 'Shields' : meta.name}`, zh ? '稀有度: 稀有' : 'Rarity: Rare', 'Synthetic Name', zh ? base.nameZh : base.name],
        [
          p.physMin !== undefined && (zh ? `物理傷害: ${p.physMin} 到 ${p.physMax}` : `Physical Damage: ${p.physMin}-${p.physMax}`),
          p.armour !== undefined && (zh ? `護甲值: ${p.armour}` : `Armour: ${p.armour}`),
          p.evasion !== undefined && (zh ? `閃避值: ${p.evasion}` : `Evasion Rating: ${p.evasion}`),
          p.energyShield !== undefined && (zh ? `能量護盾: ${p.energyShield}` : `Energy Shield: ${p.energyShield}`),
        ].filter((l) => l !== false),
        [zh ? `需求: 等級 ${level}` : `Requires: Level ${level}`],
        [zh ? `物品等級: ${ilvl}` : `Item Level: ${ilvl}`],
      ];
      // The dataset gives some same-named bases one Chinese implicit (and Shrine Sceptres one English one), so no text tells those apart.
      const twins = data.bases.filter(
        (b) => b.name === base.name && (zh ? b.implicitZh : b.implicitEn) === implicit && b.requirements?.level === base.requirements?.level && JSON.stringify(b.properties) === JSON.stringify(base.properties)
      );

      for (const advanced of [false, true]) {
        // Ctrl+C merges lines and splits hybrids, so it only pins down affixes whose wording no other affix shares.
        const candidates = advanced ? kinds : kinds.filter((k) => !kinds.some((o) => o !== k && shapes(o).some((s) => shapes(k).includes(s))));
        const chosen: { kind: AffixKind; mod: ResolvedMod; lines: string[] }[] = [];
        for (const kind of shuffle(candidates)) {
          if (chosen.length >= 4 || chosen.filter((c) => c.kind.side === kind.side).length >= 2) continue;
          if (clashWith(kind, chosen.map((c) => c.kind), profile)) continue;
          const mod = kind.tiers[Math.floor(random() * kind.tiers.length)];
          const header = zh ? `{ ${kind.side === 'P' ? '前綴' : '後綴'} "${mod.nameZh}"(階層：1) }` : `{ ${kind.side === 'P' ? 'Prefix' : 'Suffix'} Modifier "${mod.name}" (Tier: 1) }`;
          const lines = roll(zh ? mod.textZh! : mod.text, advanced);
          chosen.push({ kind, mod, lines: advanced ? [header, ...lines] : lines });
        }
        const sections = advanced
          ? [...head, implicit ? [zh ? '{ 固定詞綴 }' : '{ Implicit Modifier }', ...roll(implicit, true)] : [], shuffle(chosen).flatMap((c) => c.lines)]
          : [...head, implicit ? roll(implicit).map((l) => `${l} (implicit)`) : [], shuffle(chosen.flatMap((c) => c.lines))];
        const text = sections.filter((s) => s.length).map((s) => s.join('\n')).join('\n--------\n');

        const result = imported(text);
        const label = `${base.id}\n${text}`;
        expect(twins.map((b) => b.id), label).toContain(result.plan.base!.id);
        expect(result.skipped, label).toEqual([]);
        expect(new Set(result.picked.map((p) => p.kind.key)), label).toEqual(new Set(chosen.map((c) => c.kind.key)));
        for (const { kind, mod } of chosen) {
          // Tiers can overlap; the import keeps the lowest tier the rolled values fit, which the item meets.
          const got = result.picked.find((p) => p.kind.key === kind.key)!.mod.requiredLevel;
          if (advanced) expect(got, label).toBe(mod.requiredLevel);
          else expect(got, label).toBeLessThanOrEqual(mod.requiredLevel);
        }
        expectSolvable(result.plan, result.kinds);
      }
    });
  });

  it('recognises Warping Runes and their modifiers in EN and TW (Ctrl+C and Ctrl+Alt+C)', () => {
    const enKolrSerleCtrlC = [
      'Item Class: Gloves',
      'Rarity: Rare',
      'Test Grip',
      'Polished Bracers',
      '--------',
      'Evasion Rating: 150',
      '--------',
      'Sockets: S S',
      '--------',
      'Item Level: 82',
      '--------',
      'Can roll Marksman modifiers (rune)',
      'Bonded: 20% increased Projectile Damage (rune)',
      '+1 Suffix Modifier allowed (rune)',
      '--------',
      '+65 to maximum Life',
      '+2 to Level of all Projectile Skills',
      '+40% to Fire Resistance',
      '+40% to Cold Resistance',
      '+40% to Lightning Resistance',
    ].join('\n');
    const enRes = imported(enKolrSerleCtrlC);
    expect(enRes.plan.runes).toEqual(['kolr', 'serle']);
    expect(enRes.skipped).toEqual([]);
    expect(enRes.picked.some((p) => p.mod.id === 'MarksmanInfluenceProjectileSkills2')).toBe(true);
    expect(enRes.rare?.mods).toHaveLength(5);
    expectSolvable(enRes.plan, enRes.kinds);

    const zhDualAlt = [
      '物品種類: 手套',
      '稀有度: 稀有',
      'Test Grip',
      '亮澤護腕',
      '--------',
      '閃避值: 150',
      '--------',
      '插槽: S S',
      '--------',
      '物品等級: 82',
      '--------',
      '可以骰出射手詞綴 (rune)',
      '命定: 增加20%投射物傷害 (rune)',
      '所有裝備: 允許+1條後綴 (rune)',
      '--------',
      '{ 後綴 "狩獵之"(階層：1) }',
      '增加 30(28-34)% 暴擊率',
      '{ 後綴 "艾菲吉之"(階層：1) }',
      '閃電抗性 +42(41-45)%',
      '{ 後綴 "火焰抗性"(階層：1) }',
      '火焰抗性 +42(41-45)%',
      '{ 後綴 "冰冷抗性"(階層：1) }',
      '冰冷抗性 +42(41-45)%',
    ].join('\n');
    const zhRes = imported(zhDualAlt);
    expect(zhRes.plan.runes).toEqual(['kolr', 'serle']);
    expect(zhRes.skipped).toEqual([]);
    expect(zhRes.picked.some((p) => p.mod.id === 'MarksmanInfluenceCriticalHitChance3')).toBe(true);
    expectSolvable(zhRes.plan, zhRes.kinds);

    // A regular rune that happens to share a Bonded stat must not activate a Warping Rune.
    const bondedOnly = [
      'Item Class: Boots',
      'Rarity: Rare',
      'Spirit Span',
      'Charmed Shoes',
      '--------',
      'Sockets: S',
      '--------',
      'Item Level: 82',
      '--------',
      '5% increased Movement Speed (rune)',
      'Bonded: 10% increased Cooldown Recovery Rate (rune)',
      '--------',
      '35% increased Movement Speed',
    ].join('\n');
    expect(imported(bondedOnly).plan.runes).toBeUndefined();
  });
});
