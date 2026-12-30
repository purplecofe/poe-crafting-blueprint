import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { WeaponDataset } from '../data/types';
import { LocaleProvider, usePageLocale, useWords } from '../i18n';
import { HTML_LANG, itemsPathFor, pathFor, REPO_URL, sharedSetUrl } from '../i18n/locale';
import { WithDataset } from './dataset';
import type { Found, GearItem, Page, SharedItem, SharedSet } from './gear';
import { rememberSet, useLibrary, type Library, type OpenSet, type SavedItem, type SavedSet } from './library';
import { Img } from './nodes';
import { staleText, useOpened } from './opened';
import { ChangeProblem, SaveDialog, SetDialog, ShareDialog, useLibraryChange } from './save';
import { TopBar } from './topbar';

const SEARCH_DELAY_MS = 400;
const TIMEOUT_MS = 10_000;

export function ItemsPage() {
  const [locale, setLocale] = usePageLocale((m) => m.library.title, itemsPathFor);
  return (
    <LocaleProvider value={locale}>
      <WithDataset>
        {(data) => (
          <>
            <TopBar onLocale={setLocale} />
            <main id="items">
              <Items data={data} />
            </main>
          </>
        )}
      </WithDataset>
    </LocaleProvider>
  );
}

/** The address says what to show: `?s=<code>` a shared set, `?mine` or `?mine=<id>` the player's own, `?q=` the search. */
function Items({ data }: { data: WeaponDataset }) {
  const [query] = useState(() => new URLSearchParams(location.search));
  const library = useLibrary();
  const code = query.get('s');
  const mine = query.get('mine');
  if (code !== null) return <Shared data={data} code={code} />;
  if (mine) return <OwnSet data={data} id={mine} library={library} />;
  if (mine !== null || (!query.has('q') && (library.sets.length > 0 || library.problem))) return <Mine data={data} library={library} />;
  return <Search data={data} first={query.get('q') ?? ''} />;
}

/** Items with their modifiers, each leading to its route. */
function Rows<T extends GearItem>({ data, items, from, more }: {
  data: WeaponDataset;
  items: readonly T[];
  /** The set the planner keeps at hand after an item is opened. */
  from: (item: T) => OpenSet;
  /** Controls next to an item. */
  more?: (item: T) => ReactNode;
}) {
  const { locale, m, nameOf, textOf } = useWords();
  const opened = useOpened(data, items);
  return (
    <ul className="rows">
      {opened.map(({ item, base, wants, stale }, i) => (
        <li key={i}>
          <a href={`${pathFor(locale)}#${item.plan}`} onClick={() => rememberSet(from(item))}>
            {base ? <Img path={base.iconPath} /> : <i />}
            <span>
              {base && <small>{nameOf(data.weaponClassMeta[base.itemClass])} · {nameOf(base)}</small>}
              <bdi>{item.name}</bdi>
              {wants.map(({ key, side, mods, flexible }) => (
                <span key={key} className={side === 'P' ? 'mod' : 'suf'}>
                  {flexible
                    ? [`${flexible.label[locale]} ×${flexible.count}`, ...(flexible.chaos ? [m.poolIncludeChaos] : []), m.atLeast(textOf(mods[0]))].join(' · ')
                    : textOf(mods[0])}
                </span>
              ))}
              {stale && <span className="bad">{staleText(m, stale)}</span>}
            </span>
          </a>
          {more?.(item)}
        </li>
      ))}
    </ul>
  );
}

/** The icons of a set, and whether a patch broke any of it. */
function Strip({ data, items }: { data: WeaponDataset; items: readonly GearItem[] }) {
  const { library } = useWords().m;
  const opened = useOpened(data, items);
  const stale = opened.filter((o) => o.stale).length;
  return (
    <>
      <span className="strip">
        {opened.map(({ item, base, stale: bad }, i) => (
          <span key={i} className={bad ? 'warn' : ''} title={item.name}>{base && <Img path={base.iconPath} alt={item.name} />}</span>
        ))}
      </span>
      <small>
        {library.count(items.length)}
        {stale > 0 && <> · <span className="bad">{library.staleCount(stale)}</span></>}
      </small>
    </>
  );
}

function Tabs({ at }: { at: 'public' | 'mine' }) {
  const { locale, m } = useWords();
  return (
    <nav className="tabs">
      <a href={`${itemsPathFor(locale)}?q=`} aria-current={at === 'public' ? 'page' : undefined}>{m.library.public}</a>
      <a href={`${itemsPathFor(locale)}?mine`} aria-current={at === 'mine' ? 'page' : undefined}>{m.library.mine}</a>
    </nav>
  );
}

async function send(query: string, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const r = await fetch(`/api/sets?${query}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
/** What the address asks for, sent while the game data still loads. The first `ask` uses it or drops it. */
const opening = /[?&]([sq]=[^&]*)/.exec(location.search)?.[1];
let early = opening ? { query: `${new URLSearchParams(opening)}`, reply: send(opening) } : null;
early?.reply.catch(() => {});
async function ask<T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const query = `${new URLSearchParams(params)}`;
  const reply = early?.query === query ? early.reply : send(query, signal);
  early = null;
  return (await reply) as T;
}

const NOTHING = { found: [], next: null };

function Search({ data, first }: { data: WeaponDataset; first: string }) {
  const { locale, m } = useWords();
  const { library } = m;
  const [q, setQ] = useState(first);
  const [status, setStatus] = useState<'busy' | 'done' | 'failed'>('busy');
  const [{ sets, items }, setFound] = useState<{ sets: Page<SharedSet>; items: Page<SharedItem> }>({ sets: NOTHING, items: NOTHING });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    setStatus('busy');
    const timer = setTimeout(async () => {
      history.replaceState(null, '', `${location.pathname}?${new URLSearchParams({ q })}`);
      try {
        const { sets, items } = await ask<Found>({ q }, abort.signal);
        if (abort.signal.aborted) return;
        setFound({ sets: sets!, items: items! });
        setStatus('done');
      } catch {
        if (!abort.signal.aborted) setStatus('failed');
      }
    }, q === first && tries === 0 ? 0 : SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [q, first, tries]);

  const loadMore = async (kind: 'sets' | 'items', next: string) => {
    try {
      const more = (await ask<Found>({ q, [kind]: next }))[kind]!;
      // Another search may have started since.
      setFound((all) => (all[kind].next === next ? { ...all, [kind]: { found: [...all[kind].found, ...more.found], next: more.next } } : all));
    } catch {
      setStatus('failed');
    }
  };

  const empty = sets.found.length + items.found.length === 0;
  return (
    <>
      <h1 className="sr">{library.tab}</h1>
      <div className="find">
        <input type="search" aria-label={library.searchLabel} placeholder={library.searchHint} maxLength={60} value={q} onChange={(e) => setQ(e.target.value)} />
        <Tabs at="public" />
      </div>
      <p role="status" className={status === 'done' && !empty ? 'sr' : ''}>
        {status === 'busy' && library.searching}
        {status === 'done' && empty && (q ? library.nothingFound : library.nothingPublic)}
        {status === 'done' && !empty && library.count(items.found.length)}
      </p>
      {status === 'failed' && (
        <p role="alert" className="bad">
          {library.searchFailed} <button className="b" onClick={() => setTries(tries + 1)}>{library.retry}</button>
        </p>
      )}
      <div className={status === 'busy' ? 'stale' : ''}>
        {sets.found.length > 0 && (
          <section>
            <h2>{library.sets}</h2>
            {sets.found.map((s) => (
              <a key={s.code} className="set" href={`${itemsPathFor(locale)}?s=${s.code}`}>
                <h3><bdi>{s.name}</bdi></h3>
                <Strip data={data} items={s.items} />
              </a>
            ))}
            {sets.next && <button className="b" onClick={() => loadMore('sets', sets.next!)}>{library.more}</button>}
          </section>
        )}
        {items.found.length > 0 && (
          <section>
            <h2>{library.items}</h2>
            <Rows
              data={data}
              items={items.found}
              from={(item) => ({ name: item.set.name, href: `?s=${item.set.code}`, items: [item] })}
              more={({ set }) => set.name && <a className="of" href={`${itemsPathFor(locale)}?s=${set.code}`}>{library.from} <bdi>{set.name}</bdi></a>}
            />
            {items.next && <button className="b" onClick={() => loadMore('items', items.next!)}>{library.more}</button>}
          </section>
        )}
      </div>
    </>
  );
}

function Shared({ data, code }: { data: WeaponDataset; code: string }) {
  const { locale, m } = useWords();
  const { library } = m;
  const [set, setSet] = useState<SharedSet | 'busy' | 'gone' | 'failed'>('busy');
  const load = useCallback(() => {
    setSet('busy');
    ask<SharedSet>({ s: code }).then(setSet, (e: Error) => setSet(e.message === 'HTTP 404' ? 'gone' : 'failed'));
  }, [code]);
  useEffect(load, [load]);

  if (set === 'busy') return <p role="status">{m.loading}</p>;
  if (set === 'gone' || set === 'failed') {
    return (
      <>
        <p role="alert">{set === 'gone' ? library.setGone : library.setFailed}</p>
        {set === 'failed' ? <button className="b" onClick={load}>{library.retry}</button> : <a className="b" href={`${itemsPathFor(locale)}?q=`}>{library.searchLabel}</a>}
      </>
    );
  }
  const report = new URLSearchParams({ title: `${library.reportTitle} ${code}`, body: `${sharedSetUrl(code)}\n\n` });
  return (
    <>
      <header>
        <div>
          <h1><bdi>{set.name || set.items[0].name}</bdi></h1>
          <small>
            {library.count(set.items.length)} · {library.updated(new Intl.DateTimeFormat(HTML_LANG[locale], { dateStyle: 'medium' }).format(new Date(set.updated)))}
          </small>
        </div>
        <CopyLink link={sharedSetUrl(code)} />
        <a className="b quiet" href={`${REPO_URL}/issues/new?${report}`} target="_blank" rel="noreferrer">{library.report}</a>
      </header>
      <Rows data={data} items={set.items} from={() => ({ name: set.name, href: `?s=${code}`, items: set.items })} />
    </>
  );
}

function CopyLink({ link }: { link: string }) {
  const { m } = useWords();
  const [result, setResult] = useState<'copied' | 'blocked' | null>(null);
  return (
    <>
      <button className="b" onClick={() => navigator.clipboard.writeText(link).then(() => setResult('copied'), () => setResult('blocked'))}>
        {result === 'copied' ? m.copied : m.copyLink}
      </button>
      {result === 'blocked' && <p role="alert" className="bad">{m.copyBlocked}</p>}
    </>
  );
}

type Editing = { readonly kind: 'share' | 'set'; readonly set: string } | { readonly kind: 'item'; readonly set: string; readonly item: SavedItem } | null;

function Mine({ data, library: { sets, problem } }: { data: WeaponDataset; library: Library }) {
  const { locale, m } = useWords();
  const { library } = m;
  const [editing, setEditing] = useState<Editing>(null);
  const named = sets.filter((s) => s.name && !s.deleted);
  const loose = sets.filter((s) => !s.name && !s.deleted);
  const looseItems = useMemo(() => loose.map((s) => ({ ...s.items[0], home: s })), [sets]);
  return (
    <>
      <h1 className="sr">{library.mine}</h1>
      <div className="find"><Tabs at="mine" /></div>
      {problem && <p role="alert" className="bad">{library.problem[problem]}</p>}
      {!problem && sets.length === 0 && (
        <>
          <p>{library.nothingSaved}</p>
          <a className="b good" href={pathFor(locale)}>{library.makeOne}</a>
        </>
      )}
      {sets.filter((s) => s.pending).map((s) => <Pending key={s.id} set={s} />)}
      {named.map((s) => (
        <div key={s.id} className="set">
          <h3><bdi>{s.name}</bdi></h3>
          <small className={s.visibility === 'me' ? '' : 'ok'}>{library.visibility[s.visibility][0]}</small>
          <span className="acts">
            <a className="b" href={`${itemsPathFor(locale)}?mine=${s.id}`}>{library.open}</a>
            <button className="b" disabled={s.items.length === 0} onClick={() => setEditing({ kind: 'share', set: s.id })}>{library.share}</button>
          </span>
          <Strip data={data} items={s.items} />
        </div>
      ))}
      {loose.length > 0 && (
        <section>
          <h2>{library.looseItems}</h2>
          <Rows
            data={data}
            items={looseItems}
            from={(item) => ({ name: '', href: '?mine', own: item.home.id, items: item.home.items })}
            more={(item) => (
              <span className="acts">
                <button className="b" onClick={() => setEditing({ kind: 'item', set: item.home.id, item })}>{library.edit}</button>
                <button className="b" onClick={() => setEditing({ kind: 'share', set: item.home.id })}>{library.share}</button>
              </span>
            )}
          />
        </section>
      )}
      <Editor editing={editing} sets={sets} onClose={() => setEditing(null)} />
    </>
  );
}

function OwnSet({ data, id, library: { sets, problem } }: { data: WeaponDataset; id: string; library: Library }) {
  const { locale, m } = useWords();
  const { library } = m;
  const [editing, setEditing] = useState<Editing>(null);
  const set = sets.find((s) => s.id === id && !s.deleted);
  if (!set) {
    return (
      <>
        <p role="alert">{problem ? library.problem[problem] : library.setGone}</p>
        <a className="b" href={`${itemsPathFor(locale)}?mine`}>{library.seeMine}</a>
      </>
    );
  }
  return (
    <>
      <header>
        <a className="b" href={`${itemsPathFor(locale)}?mine`} aria-label={library.seeMine}>‹</a>
        <div>
          <h1><bdi>{set.name}</bdi></h1>
          <small>{library.count(set.items.length)} · {library.visibility[set.visibility][0]}</small>
        </div>
        <button className="b" onClick={() => setEditing({ kind: 'set', set: id })}>{library.edit}</button>
        <button className="b good" disabled={set.items.length === 0} onClick={() => setEditing({ kind: 'share', set: id })}>{library.share}</button>
      </header>
      {set.pending && <Pending set={set} />}
      <Rows
        data={data}
        items={set.items}
        from={() => ({ name: set.name, href: `?mine=${id}`, own: id, items: set.items })}
        more={(item) => <span className="acts"><button className="b" onClick={() => setEditing({ kind: 'item', set: id, item })}>{library.edit}</button></span>}
      />
      <Editor editing={editing} sets={sets} onClose={() => setEditing(null)} />
    </>
  );
}

function Editor({ editing, sets, onClose }: { editing: Editing; sets: readonly SavedSet[]; onClose: () => void }) {
  const set = sets.find((s) => s.id === editing?.set);
  if (editing?.kind === 'item') return <SaveDialog item={editing.item} set={editing.set} from={{ set: editing.set, item: editing.item.id }} onClose={onClose} />;
  if (!editing || !set) return null;
  const Edit = editing.kind === 'share' ? ShareDialog : SetDialog;
  return <Edit set={set} onClose={onClose} />;
}

/** A change that has not reached the shared copy, for example because the connection failed. */
function Pending({ set }: { set: SavedSet }) {
  const { library } = useWords().m;
  const change = useLibraryChange();
  const stopping = set.deleted || set.visibility === 'me';
  if (change.busy) return <p role="status">{library.working}</p>;
  if (change.sync || change.problem) return <ChangeProblem change={change} stopping={stopping} />;
  return (
    <p className="bad">
      <bdi>{set.name || set.items[0]?.name}</bdi> {stopping ? library.notStopped : library.notShared}{' '}
      <button className="b" onClick={() => change.run(() => [set.id])}>{library.retry}</button>
    </p>
  );
}
