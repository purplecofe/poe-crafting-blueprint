import { MAX_ITEM_LEVEL, profileOfBase, requiredLevelOf, resolveRunes, type AffixSide, type CatalystTag, type CraftingRuneMeta, type ItemCategoryProfile, type ResolvedMod, type WeaponBase, type WeaponDataset } from '../data/types';
import { clashWith, isHeldOnly, kindsFor, SOURCES_OF, type AffixKind, type ModSource, type Pick, type RarePlan } from './affixes';
import { DEFAULT_PLAN, type Plan } from './planLink';

export type ItemRejection = 'poe1' | 'unique' | 'notEquipment' | 'unknownBase' | 'unidentified';
/** What keeps every currency from changing an item. */
export type ItemLock = 'corrupted' | 'mirrored' | 'sanctified';

/** A pasted item, or why it cannot be used. */
export type ItemImport =
  | {
      /** The same modifiers as a goal for a white base. */
      readonly plan: Plan;
      /** Modifier lines no affix explains. */
      readonly skipped: readonly string[];
      /** The item itself, when it is Rare and can still be changed. */
      readonly rare: RarePlan | null;
      readonly locked: ItemLock | null;
    }
  | { readonly rejected: ItemRejection };

type Source = ModSource;
type Range = readonly [number, number];
type Part = { readonly key: string; readonly ranges: readonly Range[] };

/** One modifier line of the item. `block` groups the lines under one Ctrl+Alt+C header. */
interface Line {
  readonly raw: string;
  readonly keys: readonly string[];
  readonly values: readonly number[];
  readonly source: Source;
  readonly block: number | null;
  readonly blockName: string | null;
  readonly blockSide: AffixSide | null;
}

/** One affix tier explaining some lines, one line per part of its text. */
interface Use {
  readonly kind: AffixKind;
  readonly mod: ResolvedMod;
  readonly lines: readonly number[];
  readonly ranges: readonly (readonly Range[])[];
  readonly cost: number;
}

const ITEM_HEADER = /^(?:Item Class|Rarity|物品種類|稀有度)\s*[:：]/m;
const POE1_MARKERS = [
  /^(?:Sockets|插槽)\s*[:：].*\b[RGBWA]\b/m,
  // Not "Fractured Item": PoE2 writes that too.
  /^(?:Shaper|Elder|Crusader|Redeemer|Hunter|Warlord|Searing Exarch|Eater of Worlds|Synthesised) Item$/m,
  /^(?:塑者|尊師|聖戰|救贖|狩獵|督軍)之物$/m,
  // PoE2 writes "Requires: Level 70, ..." on one line; PoE1 lists requirements under their own header.
  /^Requirements:$/m,
];
const RARITY: Readonly<Record<string, 'ok' | ItemRejection>> = {
  Normal: 'ok', Magic: 'ok', Rare: 'ok', 中: 'ok', 普通: 'ok', 魔法: 'ok', 稀有: 'ok', Unique: 'unique', 傳奇: 'unique',
};
/** In-game class names the dataset splits further. */
const CLASS_ALIASES: Readonly<Record<string, readonly string[]>> = {
  Shields: ['TowerShield', 'Targe', 'CrestShield'],
  盾: ['TowerShield', 'Targe', 'CrestShield'],
};
const QUALITY_PREFIX = /^(?:Superior|Exceptional|精良的|卓越)\s*/;
/** "Quality (Mana Modifiers): +20%": what a catalyst wrote on the item, and how much. */
const CATALYST_QUALITY = /^(?:Quality|品質)\s*[(（](.+?)[)）]\s*[:：]\s*\+?(\d+)%/m;
/** The modifier tag behind each quality type. The Chinese words are those of the catalysts' own descriptions. */
const CATALYST_TAGS: Readonly<Record<CatalystTag, RegExp>> = {
  life: /Life|生命/,
  mana: /Mana|魔力/,
  defences: /Defen[cs]e|Armour|防禦|護甲/,
  physical: /Physical|物理/,
  fire: /Fire|火焰/,
  cold: /Cold|冰冷/,
  lightning: /Lightning|閃電/,
  chaos: /Chaos|混沌/,
  attack: /Attack|攻擊/,
  caster: /Caster|法術/,
  speed: /Speed|速度/,
  attribute: /Attribute|能力值/,
  minion: /Minion|召喚物/,
};
const TAGGED = /\s*\((fractured|desecrated|crafted|[a-z]+)\)$/;
const FOOTER = /^(?:Corrupted|Twice Corrupted|Mirrored|Unidentified|Sanctified|Split|Fractured Item|已汙染|雙重汙染|已複製|未鑑定|已聖化)$/;
const LOCKS: Readonly<Record<ItemLock, RegExp>> = {
  corrupted: /^(?:Corrupted|Twice Corrupted|已汙染|雙重汙染)$/m,
  mirrored: /^(?:Mirrored|已複製)$/m,
  sanctified: /^(?:Sanctified|已聖化)$/m,
};
const UNIDENTIFIED = /^(?:Unidentified|未鑑定)$/m;
const UNSCALABLE = /\s*—\s*(?:Unscalable Value|無法變動的值|無法使用的值)$/;
const NUMBER = /\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)|(-?\d+(?:\.\d+)?)/g;
const SKIP_COST = 100;
/** Two affixes adding up to one line also fit one affix each on two lines, which is the likelier reading. */
const SUM_COST = 0.1;
/** Tiers whose ranges overlap both fit; the lower one is a goal the pasted item surely meets. */
const TIER_COST = 1e-6;
const EPS = 1e-6;

const field = (text: string, names: string) => new RegExp(`^(?:${names})\\s*[:：]\\s*(.+)$`, 'm').exec(text)?.[1].trim();
const canonical = (s: string) => s.toLowerCase().replace(/\s+|點/g, '');

/** "+(42-64) to Evasion Rating / +(16-21) to maximum Energy Shield" → one part per stat line. */
function compile(text: string): Part[] {
  return text.split(' / ').map((part) => {
    const ranges: Range[] = [];
    const key = part.replace(NUMBER, (_, a?: string, b?: string, n?: string) => {
      ranges.push(n !== undefined ? [+n, +n] : [Math.min(+a!, +b!), Math.max(+a!, +b!)]);
      return '#';
    });
    return { key: canonical(key), ranges };
  });
}

/** Quality that raises the numbers a plain copy shows for modifiers with `tag`. */
interface Catalyst {
  readonly tag: string;
  readonly percent: number;
}

/** Null without catalyst quality, and for Ctrl+Alt+C, which prints the rolls from before it. */
function readCatalyst(text: string): Catalyst | null {
  const [, type, percent] = CATALYST_QUALITY.exec(text) ?? [];
  if (!type || /^\s*\{.*\}\s*$/m.test(text)) return null;
  const tag = Object.entries(CATALYST_TAGS).find(([, re]) => re.test(type))?.[0];
  return tag ? { tag, percent: +percent } : null;
}

/** What the game shows for a roll in `range` once quality enhances it. It drops the fraction. */
function enhance(range: Range, percent: number): Range {
  const unit = range.every(Number.isInteger) ? 1 : 100;
  const shown = (v: number) => Math.trunc(Math.round(v * unit) * (100 + percent) / 100) / unit;
  return [shown(range[0]), shown(range[1])];
}

/** "21(20-23)%更多法術傷害" → key and the rolled values; older Chinese wording puts the number last. */
function readLine(raw: string): { keys: string[]; values: number[] } {
  const values: number[] = [];
  const key = canonical(
    raw.replace(UNSCALABLE, '').replace(/(-?\d+(?:\.\d+)?)(?:\(-?[\d.]+[-–]-?[\d.]+\))?/g, (_, n: string) => {
      values.push(+n);
      return '#';
    })
  );
  const keys = [key];
  const moved = /^(.+?)(增加|減少|\+)(#%?)$/.exec(key);
  if (moved) keys.push(moved[2] + moved[3] + moved[1]);
  return { keys, values };
}

function findBase(data: WeaponDataset, text: string, head: readonly string[], implicits: ReadonlySet<string>, ilvl: number): WeaponBase | null {
  // A Magic name runs affixes into the base name, so "Heavy Crown Mace" must not read as a helmet. Without a
  // known class only a whole line counts, so a "Ruby Charm" is not the jewel "Ruby".
  const cls = field(text, 'Item Class|物品種類') ?? '';
  const classes = CLASS_ALIASES[cls] ?? data.weaponClasses.filter((c) => [data.weaponClassMeta[c].name, data.weaponClassMeta[c].nameZh].includes(cls));
  const bases = classes.length ? data.bases.filter((b) => classes.includes(b.itemClass)) : data.bases;
  const names = head.filter((l) => !/[:：]/.test(l)).map((l) => l.replace(QUALITY_PREFIX, ''));
  let found: WeaponBase[] = [];
  for (const line of names.reverse()) {
    let best = 0;
    for (const b of bases) {
      const fits = (name: string) => (classes.length ? line.includes(name) : line === name);
      const len = Math.max(fits(b.name) ? b.name.length : 0, fits(b.nameZh) ? b.nameZh.length : 0);
      if (len > best) [best, found] = [len, []];
      if (len === best && len > 0) found.push(b);
    }
    if (found.length) break;
  }
  if (found.length < 2) return found[0] ?? null;

  // Bases sharing a name: item level, level requirement (mods do not raise it), implicit and unchanged base values.
  const req = Number(/(?:Requires|需求)[^\n]*?(?:Level|等級)\s*[:：]?\s*(\d+)/.exec(text)?.[1] ?? /^等級\s*[:：]\s*(\d+)/m.exec(text)?.[1] ?? NaN);
  const plainNumbers = new Set(
    text.split('\n').filter((l) => /^[^:：]+[:：]\s*\d/.test(l) && !/\(augmented\)/.test(l)).flatMap((l) => l.match(/\d+(?:\.\d+)?/g)!.map(Number))
  );
  const score = (b: WeaponBase) => {
    const level = requiredLevelOf(b);
    if (level > req || b.dropLevel > ilvl) return -1;
    const p = b.properties ?? {};
    const stats = [p.physMin, p.physMax, p.armour, p.evasion, p.energyShield].filter((v) => v !== undefined);
    const implicit = [b.implicitEn, b.implicitZh].some((t) => t && compile(t).some((part) => implicits.has(part.key)));
    return +(level === req) * 4 + +implicit * 2 + +(stats.length > 0 && stats.every((v) => plainNumbers.has(v)));
  };
  return found.reduce((a, b) => (score(b) > score(a) || (score(b) === score(a) && b.dropLevel > a.dropLevel) ? b : a));
}

/** Modifier lines after the item level, with their source; implicit, enchant and rune lines are separated. */
function readMods(sections: readonly string[][], implicits: Set<string>, runeLines: string[]): Line[] {
  const start = sections.findIndex((s) => s.some((l) => /^(?:Item Level|物品等級)\s*[:：]/.test(l)));
  const advanced = sections.some((s) => s.some((l) => /^\{.*\}$/.test(l)));
  const lines: Line[] = [];
  let block: { id: number; side: AffixSide | null; source: Source; name: string | null } | null = null;
  let blocks = 0;
  for (const section of sections.slice(start < 0 ? 1 : start + 1)) {
    block = null;
    for (const raw of section) {
      const header = /^\{\s*(.*?)\s*\}$/.exec(raw)?.[1];
      if (header !== undefined) {
        const source: Source = /Desecrated|褻瀆/.test(header) ? 'desecrated' : /Crafted|工藝/.test(header) ? 'crafted' : /Fractured|破裂/.test(header) ? 'fractured' : 'plain';
        block = { id: blocks++, side: /Prefix|前綴/.test(header) ? 'P' : /Suffix|後綴/.test(header) ? 'S' : null, source, name: /["“]([^"”]+)["”]/.exec(header)?.[1] ?? null };
        continue;
      }
      const tag = TAGGED.exec(raw)?.[1];
      // Reminder text, footers, and help text such as a jewel's "Place into an allocated Jewel Socket…".
      if (/^[(（].*[)）]$/.test(raw) || FOOTER.test(raw) || (!tag && /[.。]$/.test(raw))) continue;
      const text = raw.replace(TAGGED, '');
      if (tag === 'rune') {
        if (!/^(?:Bonded|命定)\s*[:：]/i.test(text)) runeLines.push(text.replace(/^[^:：]+[:：]\s*/, '').replace(/[,，\s]+$/, '').trim());
        continue;
      }
      if (tag === 'implicit' || (advanced && block && !block.side)) {
        for (const k of readLine(text).keys) implicits.add(k);
        continue;
      }
      if (advanced ? !block?.side : tag ? !['fractured', 'desecrated', 'crafted'].includes(tag) : /^[^:：]{1,30}[:：]\s/.test(raw)) continue;
      const source = (['fractured', 'desecrated', 'crafted'] as const).find((s) => s === tag) ?? block?.source ?? 'plain';
      lines.push({ raw, ...readLine(text), source, block: block?.id ?? null, blockName: block?.name ?? null, blockSide: block?.side ?? null });
    }
  }
  return lines;
}

/** Match non-bonded `(rune)` lines against known Warping Runes eligible for `base`. */
function matchRunes(data: WeaponDataset, base: WeaponBase, runeLines: readonly string[]): readonly CraftingRuneMeta[] {
  if (runeLines.length === 0) return [];
  const norm = (s: string) => canonical(s.replace(/[,，。.]+$/g, ''));
  const seen = new Set(runeLines.map(norm));
  const matched = data.runes
    .filter((r) => seen.has(norm(r.effectEn)) || seen.has(norm(r.effectZh)))
    .map((r) => r.id);
  return resolveRunes(data, base, matched);
}

const ALLOWED: Readonly<Record<AffixKind['source'], readonly Source[]>> = {
  ...SOURCES_OF,
  bloodmark: ['fractured', 'plain'],
};

/** Whether Ctrl+Alt+C lines show just these ranges, as in "29(26-29)% increased Spell Damage". */
function printsRanges(raws: readonly string[], parts: readonly Part[]): boolean {
  const shown = raws.flatMap((raw) => [...raw.matchAll(/\((-?[\d.]+)[-–](-?[\d.]+)\)/g)].map((x) => `${+x[1]},${+x[2]}`));
  const real = parts.flatMap((p) => p.ranges.filter(([a, b]) => a !== b).map(String));
  return shown.length > 0 && shown.join() === real.join();
}

/** Every way one affix tier can explain lines of the item: each part of its text on a different line. */
function usesFor(kinds: readonly AffixKind[], lines: readonly Line[], catalyst: Catalyst | null): Use[][] {
  const byLine: Use[][] = lines.map(() => []);
  for (const kind of kinds) {
    if (kind.pool) continue;
    for (const mod of kind.tiers) {
      const percent = catalyst && mod.tags?.includes(catalyst.tag) ? catalyst.percent : 0;
      for (const text of [mod.text, mod.textZh]) {
        if (!text) continue;
        const parts = compile(text).map((p) => ({ ...p, ranges: p.ranges.map((r) => enhance(r, percent)) }));
        const options = parts.map((p) =>
          lines.flatMap((l, i) => (l.keys.includes(p.key) && l.values.length === p.ranges.length && ALLOWED[kind.source].includes(l.source) ? [i] : []))
        );
        const combos = options.reduce<number[][]>((acc, opts) => acc.flatMap((c) => opts.filter((i) => !c.includes(i)).map((i) => [...c, i])), [[]]);
        for (const combo of combos) {
          const first = lines[combo[0]];
          if (combo.some((i) => lines[i].source !== first.source || lines[i].block !== first.block)) continue;
          // Ctrl+Alt+C puts each affix under its own header, so a use must cover its block exactly.
          if (first.block !== null && lines.filter((l) => l.block === first.block).length !== combo.length) continue;
          const named = first.blockName === null || first.blockName === mod.name || first.blockName === mod.nameZh;
          const fallback = kind.source === 'roll' && (first.source === 'desecrated' || first.source === 'crafted');
          // Names repeat between Genesis Tree and ordinary tiers and old items carry old names, so only the exact
          // range the game prints outweighs an ordinary modifier that also fits.
          const genesis = kind.source !== 'genesis' ? 0 : printsRanges(combo.map((i) => lines[i].raw), parts) ? 0.002 : 0.02;
          const use = { kind, mod, lines: combo, ranges: parts.map((p) => p.ranges), cost: 1 + (named ? 0 : 0.01) + (fallback ? 0.001 : 0) + genesis + mod.requiredLevel * TIER_COST };
          for (const i of combo) if (!byLine[i].some((u) => u.mod === mod && u.lines.join() === combo.join())) byLine[i].push(use);
        }
      }
    }
  }
  return byLine;
}

/**
 * The cheapest set of affixes whose rolls add up to every line. Ctrl+C sums lines of the same stat and splits
 * hybrid affixes apart, so this searches rather than matching line by line. A line nothing explains costs more
 * than any affix and is reported as skipped.
 */
function explain(lines: readonly Line[], byLine: readonly Use[][], profile: ItemCategoryProfile) {
  const lo = lines.map((l) => l.values.map(() => 0));
  const hi = lines.map((l) => l.values.map(() => 0));
  const touched = lines.map(() => 0);
  const chosen: Use[] = [];
  const skipped = new Set<number>();
  let best = { cost: Infinity, chosen: [] as Use[], skipped: [] as number[] };
  const apply = (u: Use, sign: number) =>
    u.lines.forEach((i, p) => {
      touched[i] += sign;
      u.ranges[p].forEach(([a, b], j) => {
        lo[i][j] += sign * a;
        hi[i][j] += sign * b;
      });
    });
  const over = (i: number) => lines[i].values.some((v, j) => lo[i][j] > v + EPS);
  const short = (i: number) => touched[i] === 0 || lines[i].values.some((v, j) => hi[i][j] < v - EPS);

  const search = (cost: number) => {
    if (cost >= best.cost) return;
    const i = lines.findIndex((_, k) => !skipped.has(k) && short(k));
    if (i < 0) {
      best = { cost, chosen: [...chosen], skipped: [...skipped] };
      return;
    }
    for (const u of byLine[i]) {
      if (chosen.includes(u) || u.lines.some((k) => skipped.has(k))) continue;
      if (clashWith(u.kind, chosen.map((c) => c.kind), profile)) continue;
      const summed = u.lines.filter((k) => touched[k] > 0).length;
      apply(u, 1);
      if (!u.lines.some(over)) {
        chosen.push(u);
        search(cost + u.cost + summed * SUM_COST);
        chosen.pop();
      }
      apply(u, -1);
    }
    if (touched[i] === 0) {
      skipped.add(i);
      search(cost + SKIP_COST);
      skipped.delete(i);
    }
  };
  search(0);
  return best;
}

/** Null when the text is not an item at all, so ordinary pastes pass through untouched. */
export function importItem(data: WeaponDataset, text: string): ItemImport | null {
  const clean = text.replace(/\r/g, '').trim();
  if (!ITEM_HEADER.test(clean)) return null;
  if (POE1_MARKERS.some((re) => re.test(clean))) return { rejected: 'poe1' };
  const named = field(clean, 'Rarity|稀有度') ?? 'Rare';
  const rarity = Object.hasOwn(RARITY, named) ? RARITY[named] : 'notEquipment';
  if (rarity !== 'ok') return { rejected: rarity };
  const isRare = named === 'Rare' || named === '稀有';
  if (isRare && UNIDENTIFIED.test(clean)) return { rejected: 'unidentified' };

  const sections = clean.split(/\n-{8}\n/).map((s) => s.split('\n').map((l) => l.trim()).filter(Boolean));
  const head = sections[0].some((l) => /cannot use this item|無法使用這項裝備/.test(l)) ? [...sections[0], ...(sections[1] ?? [])] : sections[0];
  const implicits = new Set<string>();
  const runeLines: string[] = [];
  const lines = readMods(sections, implicits, runeLines);
  const level = Number(field(clean, 'Item Level|物品等級'));
  const ilvl = Number.isInteger(level) && level >= 1 ? Math.min(level, MAX_ITEM_LEVEL) : DEFAULT_PLAN.ilvl;
  const base = findBase(data, clean, head, implicits, ilvl);
  if (!base) {
    const cls = field(clean, 'Item Class|物品種類');
    const known = !cls || cls in CLASS_ALIASES || Object.values(data.weaponClassMeta).some((c) => c.name === cls || c.nameZh === cls);
    return { rejected: known ? 'unknownBase' : 'notEquipment' };
  }

  const runes = matchRunes(data, base, runeLines);
  const runeIds = runes.map((r) => r.id);
  const kinds = kindsFor(data, base.id, ilvl, runeIds);
  const { chosen, skipped } = explain(lines, usesFor(kinds, lines, readCatalyst(clean)), profileOfBase(base, runes));
  chosen.sort((a, b) => Math.min(...a.lines) - Math.min(...b.lines));
  skipped.sort((a, b) => a - b);
  // A white base cannot be given a modifier nothing adds.
  const picks: Pick[] = chosen.filter((u) => !isHeldOnly(u.kind)).map((u) => ({ key: u.kind.key, minReq: u.mod.requiredLevel }));
  const locked = (Object.keys(LOCKS) as ItemLock[]).find((k) => LOCKS[k].test(clean)) ?? null;
  // A header says it is one modifier and on which side. A reading that disagrees is good enough for a goal, but not
  // for saying what is on the item, so the player is asked instead.
  const doubted = chosen.filter((u) => u.lines.some((i) =>
    lines[i].blockSide !== null && (lines[i].blockSide !== u.mod.side || chosen.some((o) => o !== u && o.lines.includes(i)))
  ));
  const unread = [...new Set([...skipped, ...doubted.flatMap((u) => u.lines)])].sort((a, b) => a - b);
  // Lines under one header are one modifier.
  const unreadMods = new Map<string, string[]>();
  for (const i of unread) {
    const { block, raw } = lines[i];
    const key = block === null ? `line ${i}` : `block ${block}`;
    unreadMods.set(key, [...(unreadMods.get(key) ?? []), raw]);
  }
  const rare = isRare && !locked
    ? {
        mods: chosen.filter((u) => !doubted.includes(u)).map((u) => {
          const { source } = lines[u.lines[0]];
          return { modId: u.mod.id, source: SOURCES_OF[u.kind.source].includes(source) ? source : SOURCES_OF[u.kind.source][0] };
        }),
        unread: [...unreadMods.values()].map((raws) => raws.join(' / ')),
      }
    : null;
  return {
    plan: { ...DEFAULT_PLAN, base, ilvl, picks, ...(runeIds.length ? { runes: runeIds } : {}) },
    skipped: skipped.map((i) => lines[i].raw),
    rare,
    locked,
  };
}
