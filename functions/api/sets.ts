import rawData from '../../public/data/poe2-weapons.json';
import { parseWeaponDataset } from '../../src/data/loader';
import type { WeaponDataset } from '../../src/data/types';
import { cleanName, MAX_ITEMS, openPlan, type GearItem } from '../../src/ui/gear';
import { digest, MAX_PLAN, PLAN, type Env } from '../s/index';
import { fold, nameWords, readings, type Query } from './search';

const data: WeaponDataset = parseWeaponDataset(rawData);

/** Long enough that nobody finds a set by trying codes, or a key that fits a code. */
const CODE_LENGTH = 16;
const MAX_BODY = 40_000;
const PAGE = 20;
const SET_PAGE = 10;

interface Context {
  readonly request: Request;
  readonly env: Env;
}
type Db = NonNullable<Env['LINKS']>;
interface SetRow {
  readonly id: number;
  readonly code: string;
  readonly name: string;
  readonly visibility: string;
  readonly updated: string;
}
interface ItemRow extends GearItem {
  readonly set_id: number;
  readonly pos: number;
}

const refuse = (status: number, why: string) => new Response(why, { status });
const json = (body: unknown) => Response.json(body, { headers: { 'Cache-Control': 'no-store' } });

async function withDb({ request, env }: Context, run: (db: Db) => Promise<Response>): Promise<Response> {
  if (!env.LINKS) return refuse(503, 'The item library is not set up');
  // The rate limiting rule belongs to the site's own domain, and pages.dev addresses would get around it.
  if (new URL(request.url).hostname.endsWith('.pages.dev')) return refuse(403, 'Use the main site');
  try {
    return await run(env.LINKS);
  } catch (e) {
    console.error(e);
    return refuse(503, 'Database unavailable');
  }
}

/** The code of a set comes from its key, so whoever has the key owns the set and the server never stores the key. */
async function codeOf(request: Request): Promise<string | null> {
  const key = /^Bearer ([0-9a-f]{32})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  return key ? (await digest(key)).slice(0, CODE_LENGTH) : null;
}

const visibilityOf = (db: Db, code: string) => db.prepare('SELECT visibility FROM sets WHERE code = ?').bind(code).first<string>('visibility');

/** What is stored for one item. Everything but the name comes from the plan itself. Null if it is not an item. */
function readItem(x: unknown) {
  const { name, plan, stamp } = (x ?? {}) as Partial<Record<keyof GearItem, unknown>>;
  if (typeof name !== 'string' || typeof plan !== 'string' || typeof stamp !== 'string') return null;
  const clean = cleanName(name);
  // Readers compare the stamp with their own, so a wrong one only marks the item as changed.
  if (!clean || plan.length > MAX_PLAN || !PLAN.test(plan) || !/^[0-9a-z]{0,7}$/.test(stamp)) return null;
  const { plan: { base }, wants } = openPlan(data, plan);
  const meta = base && data.weaponClassMeta[base.itemClass];
  return {
    name: clean,
    plan,
    stamp,
    class: base?.itemClass ?? '',
    facts: base ? [base.name, base.nameZh, meta!.name, meta!.nameZh, ...wants.flatMap((m) => [m.text, m.textZh ?? ''])] : [],
  };
}

/** PUT /api/sets: creates or replaces the set that belongs to the key. Sending it twice changes nothing. */
export const onRequestPut = (context: Context) =>
  withDb(context, async (db) => {
    const { request } = context;
    const code = await codeOf(request);
    if (!code) return refuse(401, 'No key');
    if (Number(request.headers.get('content-length')) > MAX_BODY) return refuse(413, 'Too long');
    const text = await request.text();
    if (text.length > MAX_BODY) return refuse(413, 'Too long');
    let body: { name?: unknown; visibility?: unknown; items?: unknown } | null;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400, 'Not JSON');
    }
    if (!body || typeof body.name !== 'string' || !Array.isArray(body.items)) return refuse(400, 'Not a set');
    if (body.visibility !== 'link' && body.visibility !== 'all') return refuse(400, 'Unknown visibility');
    if (body.items.length === 0 || body.items.length > MAX_ITEMS) return refuse(400, 'Wrong number of items');
    const name = cleanName(body.name);
    // Only a single item goes without a set name.
    if (!name && body.items.length > 1) return refuse(400, 'No name');
    const items = body.items.map(readItem);
    if (items.includes(null)) return refuse(400, 'Not an item');

    if ((await visibilityOf(db, code)) === 'removed') return refuse(410, 'Taken down');
    const rows = items.map((x) => ({ ...x!, search: [name, x!.name, ...x!.facts].map(fold).join('\n') }));
    await db.batch([
      db
        .prepare(
          "INSERT INTO sets (code, name, search, visibility, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT (code) DO UPDATE SET name = excluded.name, search = excluded.search, visibility = excluded.visibility, updated = excluded.updated WHERE visibility <> 'removed'"
        )
        .bind(code, name, fold(name), body.visibility, new Date().toISOString()),
      db.prepare('DELETE FROM items WHERE set_id = (SELECT id FROM sets WHERE code = ?)').bind(code),
      db
        .prepare(
          "INSERT INTO items (set_id, pos, name, plan, stamp, class, search) SELECT s.id, j.key, j.value ->> 'name', j.value ->> 'plan', j.value ->> 'stamp', j.value ->> 'class', j.value ->> 'search' FROM sets s, json_each(?) j WHERE s.code = ? AND s.visibility <> 'removed'"
        )
        .bind(JSON.stringify(rows), code),
    ]);
    return json({ code });
  });

/** DELETE /api/sets: stops sharing the set that belongs to the key. */
export const onRequestDelete = (context: Context) =>
  withDb(context, async (db) => {
    const code = await codeOf(context.request);
    if (!code) return refuse(401, 'No key');
    await db.batch([
      db.prepare('DELETE FROM items WHERE set_id = (SELECT id FROM sets WHERE code = ?)').bind(code),
      // The mark of a set that was taken down stays, or its key could bring it back.
      db.prepare("DELETE FROM sets WHERE code = ? AND visibility <> 'removed'").bind(code),
    ]);
    return json({});
  });

const itemsOf = async (db: Db, ids: readonly number[]) =>
  ids.length
    ? (
        await db
          .prepare(`SELECT set_id, pos, name, plan, stamp FROM items WHERE set_id IN (${ids.map(() => '?').join()}) ORDER BY set_id, pos`)
          .bind(...ids)
          .all<ItemRow>()
      ).results
    : [];

const present = (set: SetRow, items: readonly ItemRow[]) => ({
  code: set.code,
  name: set.name,
  listed: set.visibility === 'all',
  updated: set.updated,
  items: items.filter((x) => x.set_id === set.id).map(({ name, plan, stamp }) => ({ name, plan, stamp })),
});

async function findSets(db: Db, q: string, before: number) {
  const words = nameWords(q);
  const { results } = await db
    .prepare(
      `SELECT id, code, name, visibility, updated FROM sets WHERE visibility = 'all' AND name <> '' AND id < ? ${words
        .map(() => 'AND instr(search, ?) > 0')
        .join(' ')} ORDER BY id DESC LIMIT ?`
    )
    .bind(before, ...words, SET_PAGE + 1)
    .all<SetRow>();
  const page = results.slice(0, SET_PAGE);
  const items = await itemsOf(db, page.map((s) => s.id));
  return { found: page.map((s) => present(s, items)), next: results.length > SET_PAGE ? String(page[SET_PAGE - 1].id) : null };
}

async function findItems(db: Db, q: string, cursor: string | null) {
  // A cursor belongs to the reading that produced it.
  const [reading, set, pos] = cursor ? cursor.split('.').map(Number) : [0, Number.MAX_SAFE_INTEGER, 0];
  const all = readings(q);
  const run = async ({ cls, words }: Query) => {
    const { results } = await db
      .prepare(
        // CROSS JOIN keeps this order: only items that match look up their set. This is the one place that lists items,
        // so the visibility check here is what keeps link-only sets out of the search.
        `SELECT i.set_id, i.pos, i.name, i.plan, i.stamp, s.code, s.name AS set_name FROM items i CROSS JOIN sets s
         WHERE ${cls ? 'i.class = ? AND' : ''} (i.set_id, i.pos) < (?, ?) ${words
           .map((w) => `AND (${w.map(() => 'instr(i.search, ?) > 0').join(' OR ')})`)
           .join(' ')} AND s.id = i.set_id AND s.visibility = 'all'
         ORDER BY i.set_id DESC, i.pos DESC LIMIT ?`
      )
      .bind(...(cls ? [cls] : []), set, pos, ...words.flat(), PAGE + 1)
      .all<ItemRow & { code: string; set_name: string }>();
    return results;
  };
  let used = Math.min(reading || 0, all.length - 1);
  let rows = await run(all[used]);
  while (!cursor && rows.length === 0 && used < all.length - 1) rows = await run(all[++used]);
  const page = rows.slice(0, PAGE);
  const last = page[PAGE - 1];
  return {
    found: page.map(({ name, plan, stamp, code, set_name }) => ({ name, plan, stamp, set: { code, name: set_name } })),
    next: rows.length > PAGE ? `${used}.${last.set_id}.${last.pos}` : null,
  };
}

/**
 * GET /api/sets?s=<code>: one shared set.
 * GET /api/sets?q=<words>: public sets and items, newest first. `sets` or `items` takes a `next` for more of that kind.
 */
// shortcut: every search scans one item class, or all items without one; near 10,000 public items add a table of words
export const onRequestGet = (context: Context) =>
  withDb(context, async (db) => {
    const query = new URL(context.request.url).searchParams;
    const code = query.get('s');
    if (code !== null) {
      const { results } = await db
        .prepare("SELECT id, code, name, visibility, updated FROM sets WHERE code = ? AND visibility IN ('link', 'all')")
        .bind(code)
        .all<SetRow>();
      if (!results[0]) return refuse(404, 'No such set');
      return json(present(results[0], await itemsOf(db, [results[0].id])));
    }
    const q = query.get('q') ?? '';
    const [moreSets, moreItems] = [query.get('sets'), query.get('items')];
    if ((moreSets && !/^\d{1,15}$/.test(moreSets)) || (moreItems && !/^\d(\.\d{1,15}){2}$/.test(moreItems))) return refuse(400, 'Bad cursor');
    const [sets, items] = await Promise.all([
      moreItems ? null : findSets(db, q, moreSets ? Number(moreSets) : Number.MAX_SAFE_INTEGER),
      moreSets ? null : findItems(db, q, moreItems),
    ]);
    return json({ sets, items });
  });
