import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { WEAPON_ESSENCES } from '../src/data/essences';
import { ABYSS_BONES, BLOODVIALS, FORGEMARK_FAMILIES, getItemProfile, type LevelCState, type MacroCategory } from '../src/data/types';
import { errorDetail, type ErrorDetail } from '../src/errors';
import { WORDS } from '../src/i18n';
import { faqPathFor, itemsPathFor, pathFor, pickLocale, type Locale } from '../src/i18n/locale';
import { CURRENCY_ITEMS_BY_GROUP, CURRENCY_TOGGLES } from '../src/rules/mechanicsRegistry';
import type { ResolvedGoalContext } from '../src/rules/transitionEngine';
import { STEP_IDS, actionMaterials, extractRouteMap, type OutcomeText, type RouteMaterial, type RouteSlot } from '../src/solver/routeMap';
import { clashWith, defaultMinReq, kindsFor, lineCount, matchesSearch, toTarget, type AffixKind } from '../src/ui/affixes';
import { pageHtml } from '../src/pages';
import { dataset, solveGoal } from './fixtures';

const CJK = /[\p{Script=Han}\u3000-\u303f]/u;
const LOCALES: readonly Locale[] = ['zh', 'en'];
const numbers = (s: string) => (s.replace(/[–—]/g, '-').match(/\d+(?:\.\d+)?/g) ?? []).sort();

const basesByClass = dataset.weaponClasses.map((c) =>
  dataset.bases.filter((b) => b.itemClass === c).reduce((a, b) => (b.dropLevel > a.dropLevel ? b : a))
);
const kindsOf = (baseId: string) => kindsFor(dataset, baseId, 82);

/** One goal per item category, mixing every source of modifiers the category has. */
const goals = (['weapon', 'armour', 'offhand', 'accessory', 'jewel'] satisfies MacroCategory[]).map((macro) => {
  const base = basesByClass.find((b) => getItemProfile(b.itemClass).macro === macro)!;
  const chosen: AffixKind[] = [];
  for (const source of ['roll', 'abyss', 'essence', 'bloodmark'] as const) {
    const next = kindsOf(base.id).find((k) => k.source === source && !clashWith(k, chosen, getItemProfile(base.itemClass)));
    if (next) chosen.push(next);
  }
  return { macro, base, chosen };
});

describe('both languages describe the same route', () => {
  const materials = new Map<string, RouteMaterial>();
  for (const { macro, base, chosen } of goals) {
    it(`${macro}: ${base.name}`, () => {
      const { graph, sol } = solveGoal({
        id: '', title: '', description: '', baseId: base.id, ilvl: 82, targets: chosen.map((k) => toTarget(k, defaultMinReq(k))),
      });
      const map = extractRouteMap(graph, sol);
      // Solving never sees a language, so one route is worded twice.
      expect(JSON.stringify(map).replaceAll(/"nameZh":"[^"]*"/g, '')).not.toMatch(CJK);
      const say = (locale: Locale) => {
        const { m, nameOf } = WORDS[locale];
        const name = (i: number) => chosen[i].label[locale];
        return [
          ...map.shopping.map(nameOf),
          ...map.steps.flatMap((s) => [
            ...m.steps[s.id],
            ...s.situations.flatMap((x) => [
              m.use(x.materials.map(nameOf)),
              ...[...x.board.prefixes, ...x.board.suffixes].map((q) => m.slot(q, name, String)),
              ...(x.hint ? [m.lowJunk(x.hint)] : []),
              ...x.outcomes.flatMap((o) => [m.outcome(o.text, name), ...(o.note ? [m.lowJunk(o.note)] : [])]),
            ]),
          ]),
        ];
      };
      const [zh, en] = LOCALES.map(say);
      expect(en).toHaveLength(zh.length);
      zh.forEach((text, i) => {
        expect(text).toMatch(CJK);
        expect(en[i], text).toMatch(/[a-z]/i);
        expect(en[i], text).not.toMatch(CJK);
        expect(en[i] + text).not.toMatch(/undefined|null|NaN|\[object/);
      });
      for (const x of map.shopping) materials.set(x.name, x);
    }, 60000);
  }

  it('names materials as the game data does', () => {
    const official = new Map(Object.values(dataset.currencies).flat().map((c) => [c.name, c.nameZh]));
    expect(materials.size).toBeGreaterThan(5);
    expect(CURRENCY_TOGGLES).toHaveLength(46);
    expect(new Set(CURRENCY_TOGGLES.map((t) => t.id)).size).toBe(46);
    expect(CURRENCY_ITEMS_BY_GROUP.omens).toHaveLength(17);
    const { ctx } = solveGoal({
      id: '', title: '', description: '', baseId: goals[0].base.id, ilvl: 82,
      targets: goals[0].chosen.map((k) => toTarget(k, defaultMinReq(k))),
    });
    const st = { rarity: 2 as const, mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0, blk: 0, fracId: -1, desSlot: 0, craftedId: -1 };
    const greaterMats = [
      ...actionMaterials('OMEN_GREATER_EXALT', st, ctx),
      ...actionMaterials('OMEN_SINISTRAL_GREATER_EXALT', st, ctx),
      ...actionMaterials('OMEN_DEXTRAL_GREATER_EXALT', st, ctx),
    ];
    for (const x of [
      ...materials.values(),
      ...greaterMats,
      ...Object.values(ABYSS_BONES),
      ...WEAPON_ESSENCES,
      ...Object.values(FORGEMARK_FAMILIES).flatMap((f) => Object.values(f).filter((s) => s !== undefined)),
      ...Object.values(BLOODVIALS),
      ...CURRENCY_TOGGLES.filter((t) => !t.essenceTier),
    ]) {
      expect(official.get(x.name), x.name).toBe(x.nameZh);
    }
    for (const t of CURRENCY_TOGGLES.filter((t) => t.essenceTier)) {
      expect(t.name).toBe(WORDS.en.m.essenceTiers[t.essenceTier!]);
      expect(t.nameZh).toBe(WORDS.zh.m.essenceTiers[t.essenceTier!]);
    }
  });

  it('words every kind of result, slot and error', () => {
    const sides = ['P', 'S'] as const;
    const outcomes: OutcomeText[] = [
      { type: 'lockedBlocker' },
      { type: 'lockedTarget', target: 0 },
      { type: 'gainedAndLost', gained: [0, 1], lost: [2] },
      { type: 'gainedAndBlocked', gained: [0], blocked: [1] },
      { type: 'gained', via: 'roll', gained: [0, 1], replaced: null },
      ...sides.map((junk) => ({ type: 'gained' as const, via: 'roll' as const, gained: [0], replaced: null, junk })),
      ...(['roll', 'essence', 'abyss', 'forgemark', 'bloodmark'] as const).flatMap((via) =>
        [null, ...sides].map((replaced) => ({ type: 'gained' as const, via, gained: [0], replaced }))
      ),
      { type: 'lostToBlocker', lost: [0] },
      { type: 'blocked', targets: [0] },
      { type: 'blocked', targets: [0, 1] },
      ...sides.map((junk) => ({ type: 'blocked' as const, targets: [0], junk })),
      { type: 'unblocked', targets: [0] },
      ...[null, ...sides].map((added) => ({ type: 'lost' as const, lost: [0], added })),
      { type: 'abyssMissed', blocks: null },
      { type: 'abyssMissed', blocks: 0 },
      ...[null, ...sides].map((side) => ({ type: 'removedJunk' as const, side })),
      { type: 'swappedJunk', removed: 'P', added: 'S' },
      { type: 'addedTwoJunk', p: 2, s: 0 },
      { type: 'addedTwoJunk', p: 0, s: 2 },
      { type: 'addedTwoJunk', p: 1, s: 1 },
      ...sides.flatMap((side) => [{ type: 'addedJunk' as const, side }, { type: 'lockedJunk' as const, side }]),
      { type: 'stillJunk' },
      { type: 'becameMagicEmpty' },
    ];
    const slots: RouteSlot[] = [
      { kind: 'hit', target: 0 },
      { kind: 'blocker', target: 0 },
      ...sides.flatMap((side) => [{ kind: 'junk' as const, side }, { kind: 'empty' as const, side }]),
      { kind: 'abyssJunk', blocks: null },
      { kind: 'abyssJunk', blocks: 0 },
    ];
    const errors: ErrorDetail[] = [
      { code: 'badDataset', field: 'x' }, { code: 'datasetIncomplete' }, { code: 'unknownBase', baseId: 'x' }, { code: 'noTargets' },
      { code: 'tooManyTargets', max: 4, maxP: 2, maxS: 2 },
      { code: 'sidesOverfull', used: { P: 3, S: 0 }, maxP: 2, maxS: 2 },
      { code: 'targetNotInPool', target: 0, baseName: 'x', ilvl: 1 },
      { code: 'magicModNotInPool', side: 'P', baseName: 'x', ilvl: 1 },
      { code: 'magicModNotInPool', side: 'S', baseName: 'x', ilvl: 1 },
      { code: 'magicModsClash' },
      { code: 'rareModNotOnBase', mod: 0, baseName: 'Bow', ilvl: 1 }, { code: 'rareModsOverfull', used: { P: 4, S: 1 }, maxP: 3, maxS: 3 },
      { code: 'rareSourcesClash' }, { code: 'noSafeRoute' },
      { code: 'tooManyStates', max: 1 }, { code: 'unreachable' }, { code: 'badProbabilities', sum: 2 }, { code: 'notSolvedYet' }, { code: 'solveTimedOut', seconds: 30 }, { code: 'workerCrashed' },
    ];
    for (const locale of LOCALES) {
      const { m } = WORDS[locale];
      const name = (i: number) => `T${i}`;
      const said = [
        ...outcomes.map((o) => m.outcome(o, name)),
        ...slots.map((s) => m.slot(s, name, (id) => `[${id}]`)),
        ...errors.map((e) => m.error(e, name)),
      ];
      expect(new Set(said).size, 'two situations read the same').toBe(said.length);
      for (const text of said) expect(CJK.test(text), text).toBe(locale === 'zh' && text !== 'T0');
    }
    expect(WORDS.zh.m.error(errors[5], String)).toContain('前綴 3/2');
    expect(WORDS.en.m.outcome(outcomes[2], (i) => `T${i}`)).toBe('Hit {T0} and {T1}, but lost {T2}');
    expect(Object.keys(WORDS.en.m.steps).sort()).toEqual([...STEP_IDS].sort());
    expect(WORDS.zh.m.faq.missing.rows.otherCurrency.why).not.toContain('大幅提升之兆');
    expect(WORDS.en.m.faq.missing.rows.otherCurrency.why).not.toContain('Omen of Greater Exaltation');
    expect(errorDetail(new Error('x'))).toEqual({ code: 'unexpected', message: 'x' });
  });

  it('counts in English', () => {
    const { m } = WORDS.en;
    expect(m.usesDone(1)).toBe('1 use done');
    expect(m.usesDone(2)).toBe('2 uses done');
    expect(m.numberFormat.format(12345)).toBe('12,345');
  });
});

describe('game data in both languages', () => {
  it('has English without Chinese for every name, modifier and implicit', () => {
    for (const b of dataset.bases) {
      expect(`${b.name} ${b.implicitEn ?? ''}`, b.id).not.toMatch(CJK);
      expect(!!b.implicitEn, b.id).toBe(!!b.implicitZh);
    }
    for (const x of dataset.mods) {
      expect(x.text, x.id).toMatch(/[a-z]/i);
      expect(x.text, x.id).not.toMatch(CJK);
      expect(x.stats.length, x.id).toBeGreaterThan(0);
      // A modifier with two effects says so in both languages.
      expect(x.text.split(' / ').length, `${x.text} ~ ${x.textZh}`).toBe(x.textZh!.split(' / ').length);
    }
    for (const c of Object.values(dataset.weaponClassMeta)) expect(c.name).toMatch(/^[A-Z][A-Za-z ]+$/);
    for (const g of WEAPON_ESSENCES.flatMap((e) => e.grants)) {
      expect(!!g.text).toBe(!!g.textZh);
      expect(numbers(g.text ?? '')).toEqual(numbers(g.textZh ?? ''));
    }
  });

  it('gives each affix of an item its own label, and a key without words from either', () => {
    for (const base of basesByClass) {
      for (const locale of LOCALES) {
        const seen = kindsOf(base.id).map((k) => `${k.source} ${k.side} ${k.label[locale]}`);
        expect(new Set(seen).size, `${base.itemClass} ${locale}`).toBe(seen.length);
      }
      for (const k of kindsOf(base.id)) expect(k.key).not.toMatch(CJK);
    }
  });

  it('searches in the language on screen', () => {
    const ring = kindsOf(basesByClass.find((b) => b.itemClass === 'Ring')!.id);
    const found = (q: string, locale: Locale) => ring.filter((k) => matchesSearch(k, q, locale)).map((k) => k.label.en);
    expect(found('fire RES', 'en')).toContain('+#% to Fire Resistance');
    expect(found('火焰抗性', 'zh')).toContain('+#% to Fire Resistance');
    expect(found('火焰抗性', 'en')).toEqual([]);
    expect(found('', 'en')).toHaveLength(ring.length);
  });
});

describe('choosing a language', () => {
  const visit = { saved: null, path: '/', languages: ['en-US'], userAgent: 'Mozilla/5.0' };
  it.each([
    ['browser in English', {}, 'en'],
    ['browser in Traditional Chinese', { languages: ['zh-TW', 'en'] }, 'zh'],
    ['browser in another language', { languages: ['ja'] }, 'en'],
    ['English page opened with a Chinese browser', { path: '/en/', languages: ['zh-TW'] }, 'en'],
    ['English page without its last slash', { path: '/en', languages: ['zh-TW'] }, 'en'],
    ['saved choice beats page and browser', { saved: 'zh', path: '/en/' }, 'zh'],
    ['unknown saved value', { saved: 'fr', languages: ['zh-TW'] }, 'zh'],
    ['crawler on the Chinese page', { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }, 'zh'],
    ['English FAQ opened with a Chinese browser', { path: '/en/faq/', languages: ['zh-TW'] }, 'en'],
    ['crawler on the English page', { path: '/en/', userAgent: 'Googlebot' }, 'en'],
  ] as const)('%s', (_, change, expected) => {
    expect(pickLocale({ ...visit, ...change })).toBe(expected);
  });

  it('keeps the static pages in step with the app', () => {
    const sitemap = fs.readFileSync('public/sitemap.xml', 'utf8');
    for (const locale of LOCALES) {
      const { m } = WORDS[locale];
      for (const [path, title, page] of [[pathFor(locale), m.title, ''], [faqPathFor(locale), m.faq.title, 'faq/'], [itemsPathFor(locale), m.library.title, 'items/']]) {
        const html = pageHtml(`${path}index.html`) ?? fs.readFileSync(`.${path}index.html`, 'utf8');
        expect(html).toContain(`<title>${title}</title>`);
        for (const url of [
          `rel="canonical" href="https://poeblueprint.com${path}"`,
          `hreflang="zh-Hant" href="https://poeblueprint.com/${page}"`,
          `hreflang="en" href="https://poeblueprint.com/en/${page}"`,
        ]) {
          expect(html).toContain(url);
        }
        expect(sitemap).toContain(`<loc>https://poeblueprint.com${path}</loc>`);
        if (locale === 'en') expect(html).not.toMatch(CJK);
      }
      expect(pageHtml(`${faqPathFor(locale)}index.html`)).toContain(`name="description" content="${m.faq.description}"`);
      expect(pageHtml(`${itemsPathFor(locale)}index.html`)).toContain(`name="description" content="${m.library.description}"`);
    }
  });

  it('gives every FAQ entry its own anchor and words it in both languages', () => {
    const { start, read, accuracy, missing, share } = WORDS.zh.m.faq;
    const ids = Object.entries({ start, read, accuracy, share }).flatMap(([id, g]) => [id, ...Object.keys(g.items)]);
    expect(new Set([...ids, 'missing', 'root', 'top', 'faq']).size).toBe(ids.length + 4);
    expect(Object.keys(missing.rows)).toEqual(Object.keys(WORDS.en.m.faq.missing.rows));
    expect(JSON.stringify(WORDS.en.m.faq)).not.toMatch(CJK);
  });

  it('lists every currency a route can use in the FAQ', () => {
    // Two open sides and a target on each, so desecration needs both Necromancy omens.
    const ctx = {
      targets: [
        { side: 'P', lich: 'ulaman' },
        { side: 'S', lich: 'amanamu' },
        { side: 'P', lich: 'kurgal' },
      ],
      maxP: 3,
      maxS: 3,
      profile: getItemProfile('Bow'),
    } as unknown as ResolvedGoalContext;
    const st = { mask: 0, lowP: 0, highP: 0, lowS: 0, highS: 0 } as LevelCState;
    const used = STEP_IDS
      .flatMap((id) => [0, 1, 2].flatMap((t) => actionMaterials(`${id}:${t}`, st, ctx)))
      .filter((x) => x.name !== 'Essence');
    const essences = WEAPON_ESSENCES.map((e) => ({
      name: e.name.replace(/^.*Essence of /, ''),
      nameZh: e.nameZh.replace(/^(低階|高階|完美)|精髓$/g, ''),
    }));
    const forgemarks = Object.values(FORGEMARK_FAMILIES).flatMap((f) =>
      Object.values(f).filter((s) => s !== undefined)
    );
    const [zh, en] = LOCALES.map((l) => JSON.stringify(WORDS[l].m.faq.start.items.currencies.a));
    for (const x of [...used, ...essences, ...Object.values(ABYSS_BONES), ...forgemarks, ...Object.values(BLOODVIALS)]) {
      expect(zh).toContain(x.nameZh);
      expect(en).toContain(x.name);
    }
  });

  it('formats data version labels cleanly in both locales', () => {
    expect(WORDS.zh.m.dataVersion('1.0.0.5.3')).toBe('PoE2 1.0.0.5.3');
    expect(WORDS.en.m.dataVersion('1.0.0.5.3')).toBe('PoE2 1.0.0.5.3');
    expect(WORDS.zh.m.dataSyncedOn('2026-12-22')).toMatch(CJK);
    expect(WORDS.zh.m.dataSyncedOn('2026-12-22')).toContain('2026-12-22');
    expect(WORDS.en.m.dataSyncedOn('2026-12-22')).not.toMatch(CJK);
    expect(WORDS.en.m.dataSyncedOn('2026-12-22')).toContain('2026-12-22');
  });

  it('names both blocked attributes for sym1_extra abyss junk on asymmetric Str/Dex gloves', () => {
    const baseId = 'Metadata/Items/Armours/Gloves/FourGlovesStrDex4Endgame';
    const kinds = kindsFor(dataset, baseId, 82);
    const life = kinds.find((k) => !k.pool && k.groups.has('IncreasedLife'))!;
    const attr = kinds.find((k) => k.pool?.id === 'any_attr')!;
    const { graph, sol } = solveGoal({
      id: 'gloves-sym1-extra',
      title: '',
      description: '',
      baseId,
      ilvl: 82,
      targets: [
        toTarget(life, 54),
        toTarget(attr, { key: attr.key, minReq: 66, count: 1 }),
        {
          id: 'ailment',
          label: 'Ailment',
          side: 'S',
          isDesecrated: true,
          group: 'AilmentEffect',
          modId: 'AbyssModGlovesUlamanSuffixAilmentMagnitude',
          minReq: 65,
        },
      ],
    });
    const map = extractRouteMap(graph, sol);
    expect(map.poolGroups?.[1]).toEqual({ sym: ['Strength'], extra: 'Dexterity', extra2: null });
    const jamSlots = map.steps
      .flatMap((s) => s.situations)
      .flatMap((x) => x.board.suffixes)
      .filter((s) => s.kind === 'abyssJunk' && s.poolJam);
    expect(jamSlots.length).toBeGreaterThan(0);
    const name = (locale: Locale) => (i: number, variant?: 'sym' | 'extra' | 'extra2') => {
      if (i !== 1 || !variant) return i === 1 ? attr.label[locale] : life.label[locale];
      const names = WORDS[locale].m.poolAttrShort;
      if (variant === 'extra') return names.Dexterity;
      if (variant === 'extra2') return '';
      return names.Strength;
    };
    const zhTexts = jamSlots.map((s) => WORDS.zh.m.slot(s, name('zh'), String));
    const enTexts = jamSlots.map((s) => WORDS.en.m.slot(s, name('en'), String));
    expect(zhTexts.some((t) => t.includes('力量') && t.includes('敏捷'))).toBe(true);
    expect(zhTexts.some((t) => t.includes('2 條力量'))).toBe(false);
    expect(enTexts.some((t) => t.includes('Str') && t.includes('Dex'))).toBe(true);
    expect(enTexts.some((t) => t.includes('2 Str'))).toBe(false);
    const sym1ExtraOutcome = {
      type: 'abyssMissed' as const,
      blocks: null,
      poolJam: { target: 1, kind: 'sym1_extra' as const },
    };
    const zhOut = WORDS.zh.m.outcome(sym1ExtraOutcome, name('zh'));
    const enOut = WORDS.en.m.outcome(sym1ExtraOutcome, name('en'));
    expect(zhOut).toContain('力量');
    expect(zhOut).toContain('敏捷');
    expect(enOut).toContain('Str');
    expect(enOut).toContain('Dex');
  });
});

it('leaves no Chinese wording outside the catalog and the game data', () => {
  // Names from the game and the patterns that read them, the language switch, and what the UI never shows
  // (policy graph, Monte Carlo, weight files).
  const allowed = new Set([
    'data/essences.ts', 'data/types.ts', 'i18n/zh.ts', 'rules/mechanicsRegistry.ts', 'solver/policyGraphExtractor.ts',
    'solver/routeMap.ts', 'ui/affixes.ts', 'ui/itemText.ts', 'ui/topbar.tsx', 'solver/monteCarlo.ts', 'data/weightOverlay.ts',
  ]);
  const found: string[] = [];
  for (const file of fs.readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
    const rel = file.split(path.sep).join('/');
    if (allowed.has(rel)) continue;
    const source = ts.createSourceFile(rel, fs.readFileSync(path.join('src', file), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      const isText = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
      if (isText && CJK.test(node.text)) found.push(`${rel}: ${node.text.trim()}`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(found).toEqual([]);
});

it('counts the lines the game prints for one modifier', () => {
  const base = dataset.bases.find((b) => b.name === 'Vagabond Armour')!;
  const lines = Object.fromEntries(kindsOf(base.id).filter((k) => k.source === 'roll' && k.side === 'P').map((k) => [k.label.en, lineCount(k)]));
  expect(lines).toMatchObject({
    '+# to Armour, +# to Evasion Rating': 2,
    '#% increased Armour and Evasion': 1,
    '#% increased Armour and Evasion, +# to Armour, +# to Evasion Rating': 3,
  });
  expect(lines).not.toHaveProperty('+# to Armour');
});
