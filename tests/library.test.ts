import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as openLink } from '../functions/s/[code]';
import { onRequestPost as shorten } from '../functions/s/index';
import { onRequestDelete, onRequestGet, onRequestPut } from '../functions/api/sets';
import { cleanName, MAX_ITEMS, MAX_NAME, openPlan, staleness } from '../src/ui/gear';
import { readLibrary, removeItem, removeSet, renameSet, saveItem, setVisibility, syncSet, type SavedSet } from '../src/ui/library';
import { openD1 } from './d1';
import { dataset } from './fixtures';

const BOW = 'base=Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame&ilvl=82&mods=LocalIncreasedPhysicalDamagePercent7';
const BOW_2 = `${BOW}&orb=greater`;
const RARE_BOW = `${BOW}&rare=LocalIncreasedPhysicalDamagePercent7:f,-`;
const amulet = dataset.bases.filter((b) => b.itemClass === 'Amulet').sort((a, b) => b.dropLevel - a.dropLevel)[0];
const minion = dataset.mods.find((m) => /to Level of all Minion Skills/.test(m.text) && /^[^:]+$/.test(m.id) && openPlan(dataset, `base=${amulet.id.replace('Metadata/', '')}&ilvl=82&mods=${m.id}`).wants.length)!;
const AMULET = `base=${amulet.id.replace('Metadata/', '')}&ilvl=82&mods=${minion.id}`;
const KEY = 'a'.repeat(32);
const OTHER_KEY = 'b'.repeat(32);

const item = (name: string, plan = BOW) => ({ name, plan, stamp: openPlan(dataset, plan).stamp });

function open(d1 = openD1()) {
  const { db, LINKS } = d1;
  const env = { LINKS };
  const request = (path: string, init?: RequestInit, origin = 'https://x.test') => ({ request: new Request(origin + path, init), env });
  const auth = (key: string | null): Record<string, string> => (key === null ? {} : { Authorization: `Bearer ${key}` });
  const put = (body: unknown, key: string | null = KEY, origin?: string) =>
    onRequestPut(request('/api/sets', { method: 'PUT', headers: auth(key), body: typeof body === 'string' ? body : JSON.stringify(body) }, origin));
  const drop = (key: string | null = KEY) => onRequestDelete(request('/api/sets', { method: 'DELETE', headers: auth(key) }));
  const get = (query: string) => onRequestGet(request(`/api/sets?${query}`));
  const search = async (q: string, more = '') => {
    const r = (await (await get(`q=${encodeURIComponent(q)}${more}`)).json()) as {
      sets: { found: { name: string; items: { name: string; plan: string }[] }[]; next: string | null } | null;
      items: { found: { name: string; plan: string; stamp: string; set: { code: string; name: string } }[]; next: string | null } | null;
    };
    return { ...r, setNames: r.sets?.found.map((s) => s.name) ?? [], itemNames: r.items?.found.map((i) => i.name) ?? [] };
  };
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
  return { db, env, put, drop, get, search, count };
}
const share = (over: object = {}) => ({ name: '閃電箭 銳眼', visibility: 'all', items: [item('三T1物理弓'), item('+3 minion amu', AMULET)], ...over });
const codeIn = async (r: Response) => ((await r.json()) as { code: string }).code;

describe('names', () => {
  it('keeps ordinary names and drops what could mislead a reader', () => {
    expect(cleanName('  畢業  三T1\n物理弓 ')).toBe('畢業 三T1 物理弓');
    expect(cleanName('a\u{202E}b\u{200B}c\u{2066}d\0e\u{3164}f')).toBe('abcd ef');
    expect(cleanName(`e${'\u{301}\u{323}\u{327}'.repeat(20)}`).length).toBeLessThanOrEqual(3);
    expect([...cleanName('弓'.repeat(500))]).toHaveLength(MAX_NAME);
    expect(cleanName('\u{200B}\u{202E} \t')).toBe('');
    expect(cleanName('<b>"x\'; DROP TABLE items; --</b>')).toBe('<b>"x\'; DROP TABLE items; --</b>');
  });
});

describe('shared sets', () => {
  it('opens a set by its code with every plan exactly as saved', async () => {
    const { put, get } = open();
    const plans = [BOW, BOW_2, RARE_BOW, AMULET, `${BOW}&mode=cost&baseprice=1.5div`];
    const code = await codeIn(await put(share({ visibility: 'link', items: plans.map((p, i) => item(`n${i}`, p)) })));
    expect(code).toMatch(/^\w{16}$/);
    const set = (await (await get(`s=${code}`)).json()) as { name: string; items: { plan: string; stamp: string }[] };
    expect(set).toMatchObject({ name: '閃電箭 銳眼' });
    expect(set.items.map((i) => i.plan)).toEqual(plans);
    for (const i of set.items) expect(staleness(openPlan(dataset, i.plan), i)).toBeNull();
    expect((await get('s=0000000000000000')).status).toBe(404);
  });

  it('never lists short links or link-only sets', async () => {
    const { env, put, search, count } = open();
    await shorten({ request: new Request('https://x.test/s', { method: 'POST', body: BOW }), env });
    await put(share({ visibility: 'link' }));
    expect(count('items')).toBe(2);
    for (const q of ['', '弓', '物理', '閃電箭', '三T1', 'minion amu', 'bow']) expect(await search(q), q).toMatchObject({ setNames: [], itemNames: [] });
    await put(share());
    expect(await search('')).toMatchObject({ setNames: ['閃電箭 銳眼'], itemNames: ['+3 minion amu', '三T1物理弓'] });
    await put(share({ visibility: 'link' }));
    expect(await search('')).toMatchObject({ setNames: [], itemNames: [] });
  });

  it('finds items by the words players use, in both languages', async () => {
    const { put, search } = open();
    await put(share());
    await put({ name: '', visibility: 'all', items: [item('便宜弓', BOW_2)] }, OTHER_KEY);
    for (const [q, found] of [
      ['弓', ['便宜弓', '三T1物理弓']], ['bow phys', ['便宜弓', '三T1物理弓']], ['十字弓', []], ['召喚項鏈', ['+3 minion amu']],
      ['Minion amu +4', ['+3 minion amu']], ['銳眼 閃電箭', ['+3 minion amu', '三T1物理弓']], ['閃電箭銳眼 弓', ['三T1物理弓']], ['便宜', ['便宜弓']],
    ] as const) expect((await search(q)).itemNames, q).toEqual(found);
    expect((await search('銳眼 閃電箭')).setNames).toEqual(['閃電箭 銳眼']);
    expect((await search('便宜')).setNames).toEqual([]);
  });

  it('reads a flexible target as any of its modifiers, not as the one its link names', async () => {
    const plan = 'base=Items/Armours/BodyArmours/FourBodyDex10Endgame&ilvl=82&mods=EvasionGrantsDeflection5,pool:resc:2:FireResist7';
    const opened = openPlan(dataset, plan);
    const any = opened.wants.find((w) => w.flexible)!;
    expect(any).toMatchObject({ side: 'S', flexible: { label: { en: 'Any Resistance' }, count: 2, chaos: true } });
    expect(any.mods[0].text).toContain('Elemental Resistance');
    expect(any.mods.slice(1).map((m) => m.primaryGroup).sort()).toEqual(['ChaosResistance', 'ColdResistance', 'FireResistance', 'LightningResistance']);
    // The modifier a Magic start already has counts towards the target, so it is not wanted on top of it.
    const magic = openPlan(dataset, `${plan}&blue=ColdResist8`);
    expect(magic.plan.magic?.modIds).toEqual(['ColdResist8']);
    expect(magic.wants).toEqual(opened.wants);

    const { put, search } = open();
    await put(share({ items: [item('抗性甲', plan)] }));
    for (const q of ['任意抗性', 'any resistance', 'fire resistance', 'cold resistance', 'chaos resistance']) expect((await search(q)).itemNames, q).toEqual(['抗性甲']);
  });

  it('reads the modifiers that need a Warping Rune, with and without the rune', async () => {
    const gloves = 'base=Items/Armours/Gloves/FourGlovesDex6Endgame&ilvl=82&mods=DecayInfluenceFasterLeech1';
    expect(openPlan(dataset, gloves)).toMatchObject({ note: { code: 'affixesLost' }, wants: [] });
    const saved = item('吸血手套', `${gloves}&runes=katla`);
    expect(openPlan(dataset, saved.plan)).toMatchObject({ note: null, wants: [{ mods: [{ id: 'DecayInfluenceFasterLeech1' }] }] });
    const { put, search } = open();
    await put(share({ items: [saved] }));
    const { items } = await search('leech gloves');
    expect(items?.found.map((i) => [i.plan, staleness(openPlan(dataset, i.plan), i)])).toEqual([[saved.plan, null]]);
  });

  it('replaces the whole set when it is sent again, and keeps the code', async () => {
    const { put, get, count } = open();
    const code = await codeIn(await put(share()));
    expect(await codeIn(await put(share()))).toBe(code);
    expect([count('sets'), count('items')]).toEqual([1, 2]);
    await put(share({ name: 'new', items: [item('only')] }));
    expect(await (await get(`s=${code}`)).json()).toMatchObject({ name: 'new', items: [{ name: 'only' }] });
    // The same plans under another key are another set.
    expect(await codeIn(await put(share(), OTHER_KEY))).not.toBe(code);
  });

  it('lets only the key change or delete a set', async () => {
    const { db, put, drop, get } = open();
    const code = await codeIn(await put(share()));
    for (const key of [null, '', 'x', code, KEY.toUpperCase(), `${KEY}0`]) {
      expect((await put(share({ name: 'stolen' }), key)).status, String(key)).toBe(401);
      expect((await drop(key)).status, String(key)).toBe(401);
    }
    await put(share({ name: 'mine' }), OTHER_KEY);
    await drop(OTHER_KEY);
    expect(await (await get(`s=${code}`)).json()).toMatchObject({ name: '閃電箭 銳眼', items: [{}, {}] });
    expect(JSON.stringify(db.prepare('SELECT * FROM sets').all())).not.toContain(KEY);
    expect((await drop()).status).toBe(200);
    expect((await get(`s=${code}`)).status).toBe(404);
  });

  it('keeps a set down once the site owner has removed it', async () => {
    const { db, put, drop, search } = open();
    const code = await codeIn(await put(share()));
    db.exec(`DELETE FROM items WHERE set_id = (SELECT id FROM sets WHERE code = '${code}'); UPDATE sets SET visibility = 'removed', name = '', search = '' WHERE code = '${code}'`);
    expect((await put(share())).status).toBe(410);
    await drop();
    expect((await put(share())).status).toBe(410);
    expect(await search('')).toMatchObject({ setNames: [], itemNames: [] });
  });

  it('stores markup and SQL as plain text', async () => {
    const { put, search, count } = open();
    const evil = ['<img src=x onerror=alert(1)>', "'); DROP TABLE items; --", '%_\\"*'];
    await put(share({ name: evil[0], items: evil.map((n) => item(n)) }));
    expect((await search('')).itemNames).toEqual([...evil].reverse());
    for (const q of [...evil, "' OR 1=1 --", '%', '_', '"', '\\', '\0', '(', '\u{202E}']) expect((await search(q)).items, q).toBeTruthy();
    expect((await search('zzz')).itemNames).toEqual([]);
    expect(count('items')).toBe(3);
  });

  it('takes nothing but sets of plans', async () => {
    const { put, get, count } = open();
    const bad = [
      '', '{', 'null', '[]', '"x"', {}, share({ items: [] }), share({ items: 'x' }), share({ items: [null] }), share({ visibility: 'me' }), share({ visibility: 'removed' }),
      share({ name: 3 }), share({ name: '\u{200B}' }), share({ items: Array.from({ length: MAX_ITEMS + 1 }, (_, i) => item(`${i}`)) }),
      ...['', 'https://evil.test', `${BOW}\n`, `#${BOW}`, `${BOW}&next=//evil.test`, `${BOW}&mods=${'A'.repeat(1100)}`].map((plan) => share({ items: [{ name: 'x', plan, stamp: '' }] })),
      share({ items: [{ ...item('x'), name: ' ' }] }), share({ items: [{ ...item('x'), stamp: undefined }] }), share({ items: [{ ...item('x'), stamp: 'x'.repeat(8) }] }),
    ];
    for (const b of bad) expect((await put(b)).status, JSON.stringify(b).slice(0, 80)).toBe(400);
    expect((await put(share({ junk: 'x'.repeat(50_000) }))).status).toBe(413);
    for (const cursor of ['items=x', 'items=1.2', 'sets=-1', "sets=1'"]) expect((await get(`q=&${cursor}`)).status, cursor).toBe(400);
    expect(count('sets')).toBe(0);
  });

  it('derives the class from the plan, not from what the client says', async () => {
    const { db, put } = open();
    await put(share({ items: [{ ...item('ring'), class: 'Ring', search: 'ring' }] }));
    expect(db.prepare('SELECT class FROM items').get()!.class).toBe('Bow');
  });

  it('shares a plan that is out of date, but marked for everyone', async () => {
    const { put, search } = open();
    const gone = item('gone', BOW.replace('FourBow6Endgame', 'NoSuchBow'));
    const lost = item('lost', `${BOW},NoSuchMod`);
    const changed = { ...item('changed'), stamp: 'old' };
    await put(share({ items: [gone, lost, changed, item('fine')] }));
    const found = (await search('')).items!.found;
    expect(Object.fromEntries(found.map((i) => [i.name, staleness(openPlan(dataset, i.plan), i)?.code ?? null]))).toEqual({
      gone: 'baseGone', lost: 'affixesLost', changed: 'changed', fine: null,
    });
  });

  it('pages without repeating or skipping while others share and stop sharing', async () => {
    const { put, drop, search } = open();
    const key = (n: number) => n.toString(16).padStart(32, '0');
    for (let n = 0; n < 45; n++) await put(share({ name: `old ${n}`, items: [item(`old ${n}`)] }), key(n));
    for (const [kind, other] of [['sets', 'items'], ['items', 'sets']] as const) {
      const seen: string[] = [];
      let next: string | null | undefined;
      let extra = 100;
      do {
        const r = await search('', next ? `&${kind}=${next}` : '');
        if (next) expect(r[other]).toBeNull();
        seen.push(...r[kind]!.found.map((x) => x.name));
        next = r[kind]!.next;
        await put(share({ name: 'new', items: [item('new')] }), key(extra++));
        await drop(key(44));
      } while (next);
      const old = seen.filter((n) => n !== 'new');
      expect(new Set(old).size).toBe(old.length);
      expect(old).toEqual(expect.arrayContaining(Array.from({ length: 44 }, (_, n) => `old ${n}`)));
    }
  });

  it('says so when the database fails, is missing, or the address has no rate limit', async () => {
    const { db, put, drop, get, count } = open();
    expect((await put(share(), KEY, 'https://site.pages.dev')).status).toBe(403);
    expect((await onRequestGet({ request: new Request('https://x.test/api/sets'), env: {} })).status).toBe(503);
    await put(share());
    // A failure halfway through leaves the old set whole.
    db.exec("CREATE TRIGGER fail BEFORE INSERT ON items BEGIN SELECT RAISE(ABORT, 'disk'); END");
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await put(share({ name: 'half' }))).status).toBe(503);
    expect(count('items')).toBe(2);
    expect(db.prepare('SELECT name FROM sets').get()!.name).toBe('閃電箭 銳眼');
    db.close();
    for (const r of [put(share()), drop(), get('q='), get('s=x')]) expect((await r).status).toBe(503);
    quiet.mockRestore();
  });

  it('adds its tables next to existing short links, which all still open', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE links (code TEXT PRIMARY KEY, plan TEXT NOT NULL) WITHOUT ROWID');
    const old = Array.from({ length: 111 }, (_, n) => [`code${n}`, `${BOW}&n=${n}`]);
    for (const [code, plan] of old) db.prepare('INSERT INTO links VALUES (?, ?)').run(code, plan);
    openD1(db);
    const { env, put, search } = open(openD1(db));
    await put(share());
    for (const [code, plan] of old) {
      const r = await openLink({ request: new Request(`https://x.test/s/${code}`), env, params: { code }, next: async () => new Response(null, { status: 404 }) });
      expect(r.headers.get('location')).toBe(`/#${plan}`);
    }
    expect((await search('')).itemNames).toHaveLength(2);
  });
});

describe('the library in the browser', () => {
  let store: Map<string, string>;
  let server: ReturnType<typeof open>;
  let reply: ((r: Response) => Response | Promise<Response>) | null;
  beforeEach(() => {
    store = new Map();
    server = open();
    reply = null;
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    let last: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', { locks: { request: (_: string, run: () => Promise<unknown>) => (last = last.then(run, run)) } });
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      const context = { request: new Request(`https://x.test${path}`, init), env: server.env };
      const r = await (init.method === 'PUT' ? onRequestPut : onRequestDelete)(context);
      return reply ? reply(r) : r;
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const only = (): SavedSet => readLibrary()[0];
  const save = (name: string, set = 'LA') => saveItem(item(name), { newSet: set })[0];

  it('keeps items in this browser until the player shares the set', async () => {
    const id = save('bow');
    saveItem(item('amu', AMULET), { set: id });
    expect(await syncSet(id)).toBe('done');
    expect(server.count('sets')).toBe(0);
    expect(only()).toMatchObject({ name: 'LA', visibility: 'me', items: [{ name: 'bow' }, { name: 'amu' }] });
    setVisibility(id, 'link');
    expect(await syncSet(id)).toBe('done');
    expect((await server.search('')).setNames).toEqual([]);
    expect(await (await server.get(`s=${only().code}`)).json()).toMatchObject({ items: [{ name: 'bow' }, { name: 'amu' }] });
  });

  it('sends later changes to the same link, and stops when asked', async () => {
    const id = save('bow');
    setVisibility(id, 'all');
    await syncSet(id);
    const { code } = only();
    save('bow 2');
    renameSet(id, 'LA 2');
    expect(only().pending).toBe(true);
    await syncSet(id);
    expect(await server.search('')).toMatchObject({ setNames: ['LA 2'], itemNames: ['bow 2', 'bow'] });
    setVisibility(id, 'me');
    await syncSet(id);
    expect(server.count('items')).toBe(0);
    setVisibility(id, 'link');
    await syncSet(id);
    expect(only().code).toBe(code);
    removeSet(id);
    await syncSet(id);
    expect([server.count('sets'), readLibrary().length]).toEqual([0, 0]);
  });

  it('replaces the item with the same name and moves items between sets', () => {
    const id = save('bow');
    save('amu');
    saveItem(item('bow', BOW_2), { set: id });
    expect(only().items.map((i) => [i.name, i.plan])).toEqual([['bow', BOW_2], ['amu', BOW]]);
    const [bow] = only().items;
    saveItem({ ...bow, name: 'bow!' }, { set: id }, { set: id, item: bow.id });
    expect(only().items.map((i) => i.name)).toEqual(['bow!', 'amu']);
    const [loose] = saveItem(bow, 'loose', { set: id, item: bow.id });
    expect(readLibrary().map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([['LA', ['amu']], ['', ['bow']]]);
    saveItem(bow, 'loose');
    expect(readLibrary()).toHaveLength(3);
    saveItem(bow, { newSet: 'LA' }, { set: loose, item: bow.id });
    expect(readLibrary().map((s) => s.items.length)).toEqual([2, 1]);
    removeItem(readLibrary()[1].id, readLibrary()[1].items[0].id);
    expect(readLibrary()).toHaveLength(1);
  });

  it('keeps the item and stays pending when sharing fails, and a retry makes no second copy', async () => {
    const id = save('bow');
    setVisibility(id, 'all');
    reply = () => new Response('<!doctype html>');
    expect(await syncSet(id)).toBe('failed');
    reply = () => Promise.reject(new TypeError('offline'));
    expect(await syncSet(id)).toBe('failed');
    expect(only()).toMatchObject({ pending: true, items: [{ name: 'bow' }] });
    reply = null;
    expect(await syncSet(id)).toBe('done');
    expect(only().pending).toBeUndefined();
    expect(server.count('sets')).toBe(1);
    reply = () => new Response('down', { status: 503 });
    removeSet(id);
    expect(await syncSet(id)).toBe('failed');
    expect(only()).toMatchObject({ deleted: true, pending: true });
  });

  it('stays pending when the set changes while it is being sent', async () => {
    const id = save('bow');
    setVisibility(id, 'link');
    reply = (r) => {
      reply = null;
      save('amu');
      return r;
    };
    await syncSet(id);
    expect(only()).toMatchObject({ pending: true, code: expect.any(String) });
    await syncSet(id);
    expect(only().pending).toBeUndefined();
    expect(server.count('items')).toBe(2);
  });

  it('turns private when the site owner has taken the set down', async () => {
    const id = save('bow');
    setVisibility(id, 'all');
    reply = () => new Response('', { status: 410 });
    expect(await syncSet(id)).toBe('removed');
    expect(only()).toMatchObject({ visibility: 'me', items: [{ name: 'bow' }] });
    expect(only().pending).toBeUndefined();
  });

  it('never writes over a library it cannot read', () => {
    for (const broken of ['{', '{}', 'null', '[{"id":1}]']) {
      store.set('library', broken);
      expect(() => save('bow'), broken).toThrow('unreadable');
      expect(store.get('library')).toBe(broken);
    }
    store.clear();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new DOMException('full'); } });
    expect(() => save('bow')).toThrow('blocked');
  });
});
