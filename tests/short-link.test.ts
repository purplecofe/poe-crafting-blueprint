import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/s/[code]';
import { onRequestPost, type Env } from '../functions/s/index';
import { ALL_MECHANISMS_ENABLED } from '../src/data/types';
import { kindsFor } from '../src/ui/affixes';
import { DEFAULT_PLAN, planToHash, type Plan } from '../src/ui/planLink';
import { shortLink } from '../src/ui/shortLink';
import { dataset } from './fixtures';

const PLAN = 'base=Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame&ilvl=82&mods=LocalIncreasedPhysicalDamagePercent7&off=omens&orb=greater&blue=,';

/** D1 is SQLite, so the real schema and statements run here. */
function open() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('functions/schema.sql', 'utf8'));
  const LINKS: Env['LINKS'] = {
    prepare: (sql) => ({
      bind: (...values) => ({
        run: async () => db.prepare(sql).run(...values),
        first: async <T,>(column: string) => (db.prepare(sql).get(...values)?.[column] ?? null) as T | null,
      }),
    }),
  };
  const create = (body: string, origin = 'https://x.test') => onRequestPost({ request: new Request(`${origin}/s`, { method: 'POST', body }), env: { LINKS } });
  const visit = (code: string, search = '') =>
    onRequestGet({ request: new Request(`https://x.test/s/${code}${search}`), env: { LINKS }, params: { code }, next: async () => new Response(null, { status: 404 }) });
  return { db, create, visit };
}

describe('short links', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leads back to the plan on this site and reuses the code', async () => {
    const { create, visit } = open();
    const code = await (await create(PLAN)).text();
    expect(code).toMatch(/^\w{7}$/);
    expect(await (await create(PLAN)).text()).toBe(code);
    const r = await visit(code, '?a=1');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`/?a=1#${PLAN}`);
    expect((await visit('nothing')).status).toBe(404);

    const rarePlan = `${PLAN.split('&blue=')[0]}&rare=LocalIncreasedPhysicalDamagePercent7:f,Strength3:c,-`;
    expect((await create(rarePlan)).status).toBe(200);

    const finePlan = `${PLAN.replace('off=omens', 'off=essences,+essence_perfect,omen_greater_exalt,chaos')}`;
    expect((await create(finePlan)).status).toBe(200);

    const poolPlan = 'base=Items/Armours/BodyArmours/FourBodyDex10Endgame&ilvl=82&mods=EvasionGrantsDeflection5,pool:resc:2:FireResist7';
    expect((await create(poolPlan)).status).toBe(200);

    const spare = 'base=Items/Rings/FourRing5&ilvl=82&mods=IncreasedLife9,FireResist6,ColdResist6&need=p1,s1';
    expect((await create(spare)).status).toBe(200);

    const runePlan = 'base=Items/Armours/Gloves/FourGlovesDex6Endgame&ilvl=82&mods=pool:resc:4:FireResist6&runes=kolr,serle';
    expect((await create(runePlan)).status).toBe(200);

    const costPlan = `${runePlan}&mode=cost&baseprice=2.5`;
    expect((await create(costPlan)).status).toBe(200);
    expect((await create(`${runePlan}&baseprice=2.5`)).status).toBe(200);
    expect((await create(`${runePlan}&mode=steps`)).status).toBe(200);
    expect((await create(`${runePlan}&mode=thrifty&baseprice=1.5div`)).status).toBe(200);
    expect((await create(`${runePlan}&mode=fast&baseprice=15c`)).status).toBe(200);
  });

  it('accepts every fragment planToHash produces', async () => {
    const { create } = open();
    const gloves = dataset.bases.find((b) => b.id === 'Metadata/Items/Armours/Gloves/FourGlovesDex6Endgame')!;
    const glovesKinds = kindsFor(dataset, gloves.id, 82, ['kolr', 'serle']);
    const anyRes = glovesKinds.find((k) => k.pool?.id === 'any_res')!;
    const plain = glovesKinds.filter((k) => !k.pool && k.source === 'roll');
    const prefix = plain.find((k) => k.side === 'P')!;
    const suffix = plain.find((k) => k.side === 'S')!;
    const essDisabled = ['essence_lesser', 'essence_normal', 'essence_greater'];
    const plans: readonly { readonly label: string; readonly plan: Plan; readonly kinds: typeof glovesKinds }[] = [
      {
        label: 'runes+pool+need+off+orb+blue+mode+div',
        kinds: glovesKinds,
        plan: {
          ...DEFAULT_PLAN,
          base: gloves,
          runes: ['kolr', 'serle'],
          picks: [
            { key: anyRes.key, minReq: 60, count: 4, includeChaos: true },
            { key: prefix.key, minReq: prefix.tiers[0].requiredLevel },
          ],
          need: { P: 1, S: 3 },
          disabled: essDisabled,
          orbTier: 'greater',
          magic: { modIds: [prefix.tiers[0].id, suffix.tiers[0].id] },
          mode: 'thrifty',
          basePrice: 1.5,
          basePriceUnit: 'divine',
        },
      },
      {
        label: 'rare+mode+chaos',
        kinds: glovesKinds,
        plan: {
          ...DEFAULT_PLAN,
          base: gloves,
          mechs: { ...ALL_MECHANISMS_ENABLED, omens: false },
          rare: {
            mods: [
              { modId: prefix.tiers[0].id, source: 'fractured' },
              { modId: suffix.tiers[0].id, source: 'crafted' },
            ],
            unread: [''],
          },
          mode: 'fast',
          basePrice: 15,
          basePriceUnit: 'chaos',
        },
      },
      {
        label: 'rare+desecrated+steps',
        kinds: glovesKinds,
        plan: {
          ...DEFAULT_PLAN,
          base: gloves,
          rare: {
            mods: [{ modId: suffix.tiers[0].id, source: 'desecrated' }],
            unread: [],
          },
          mode: 'steps',
        },
      },
    ];
    for (const { label, plan, kinds } of plans) {
      const fragment = planToHash(plan, kinds).slice(1);
      expect((await create(fragment)).status, `${label}: ${fragment}`).toBe(200);
    }
  });

  it('never overwrites a code taken by another plan', async () => {
    const { db, create, visit } = open();
    const code = await (await create(PLAN)).text();
    db.prepare('UPDATE links SET plan = ? WHERE code = ?').run('base=Other&ilvl=1', code);
    const longer = await (await create(PLAN)).text();
    expect(longer).toHaveLength(8);
    expect((await visit(code)).headers.get('location')).toBe('/#base=Other&ilvl=1');
    expect((await visit(longer)).headers.get('location')).toBe(`/#${PLAN}`);
  });

  it('stores nothing but plans', async () => {
    const { db, create } = open();
    for (const bad of ['', 'https://evil.test', '//evil.test', `${PLAN}\r\nSet-Cookie: a=b`, `${PLAN}\n`, `${PLAN}&next=//evil.test`, `${PLAN}<script>`]) {
      expect((await create(bad)).status, bad).toBe(400);
    }
    expect((await create(`${PLAN}&mods=${'A'.repeat(2000)}`)).status).toBe(413);
    expect(db.prepare('SELECT count(*) AS n FROM links').get()!.n).toBe(0);
  });

  it('creates nothing from pages.dev, which the rate limit does not cover', async () => {
    const { db, create } = open();
    for (const origin of ['https://site.pages.dev', 'https://branch.site.pages.dev']) expect((await create(PLAN, origin)).status).toBe(403);
    expect(db.prepare('SELECT count(*) AS n FROM links').get()!.n).toBe(0);
  });

  it('gives the page null when the service fails, so that it copies the full link', async () => {
    const link = `https://x.test/?a=1#${PLAN}`;
    const answer = (r: () => Promise<Response>) => vi.stubGlobal('fetch', r);
    answer(async () => new Response('abcdefg'));
    expect(await shortLink(link)).toBe('https://x.test/s/abcdefg?a=1');
    answer(async () => new Response('down', { status: 503 }));
    expect(await shortLink(link)).toBeNull();
    answer(async () => new Response('<!doctype html>'));
    expect(await shortLink(link)).toBeNull();
    answer(async () => Promise.reject(new TypeError('offline')));
    expect(await shortLink(link)).toBeNull();
  });
});
