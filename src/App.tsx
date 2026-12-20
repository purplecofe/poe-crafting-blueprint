import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { CURRENCY_ICON_PATHS } from './data/assets';
import { parseWeaponDataset, resolveWeaponPool } from './data/loader';
import {
  getItemProfile,
  type AffixSide,
  type CraftingGoal,
  type CurrencyTier,
  type DefenceArchetype,
  type MacroCategory,
  type MechanismId,
  type WeaponDataset,
} from './data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from './data/weightOverlay';
import type { RouteMap } from './solver/routeMap';
import type { WorkerRequest, WorkerResponse } from './solver/solver.worker';
import { buildKinds, carryPicks, clashWith, defaultMinReq, SIDE, toTarget, type AffixKind, type Pick } from './ui/affixes';
import { useCanvas, useNarrow } from './ui/canvas';
import { AffixPicker, BaseCard, Branch, Img, Picked, Step, times } from './ui/nodes';
import { planFromHash, planToHash } from './ui/planLink';
import { TopBar } from './ui/topbar';

const MACRO_TABS: readonly (readonly [MacroCategory, string])[] = [
  ['weapon', '武器'],
  ['armour', '防具'],
  ['offhand', '副手'],
  ['accessory', '飾品'],
  ['jewel', '珠寶'],
];
const MACRO_LABEL: Readonly<Record<MacroCategory, string>> = Object.fromEntries(MACRO_TABS) as Record<MacroCategory, string>;

const DEFENCE_ORDER: readonly DefenceArchetype[] = [
  'str',
  'dex',
  'int',
  'str_dex',
  'str_int',
  'dex_int',
  'str_dex_int',
];
const DEFENCE_LABELS: Readonly<Record<DefenceArchetype, string>> = {
  str: '純護甲',
  dex: '純閃避',
  int: '純護盾',
  str_dex: '護甲/閃避',
  str_int: '護甲/護盾',
  dex_int: '閃避/護盾',
  str_dex_int: '全能力',
};

const MECHS: readonly (readonly [MechanismId, string, string])[] = [
  ['essences', '精髓', CURRENCY_ICON_PATHS.essence_haste],
  ['omens', '預兆', CURRENCY_ICON_PATHS.omen_sinistral_exalt],
  ['fracture', '破裂石', CURRENCY_ICON_PATHS.fracture],
  ['desecration', '深淵揭示', CURRENCY_ICON_PATHS.jawbone_ancient],
];
const ORB_TIERS: readonly (readonly [CurrencyTier, string])[] = [['normal', '一般'], ['greater', '高階'], ['perfect', '完美']];
const FIRST_SHOWN = 3;
const HOME = { z: 0.8, fx: 0.7, top: 60 };

type Open = 'class' | 'base' | 'P' | 'S' | 'limits' | null;
type Solve = { status: 'idle' | 'busy' | 'done' } | { status: 'error'; message: string };

function Planner({ data, canUndo, onReset }: { data: WeaponDataset; canUndo: boolean; onReset: () => void }) {
  const [{ plan: initial, note: initialNote }] = useState(() => planFromHash(data, location.hash));
  const [macro, setMacro] = useState<MacroCategory>(initial.base ? getItemProfile(initial.base.itemClass).macro : 'weapon');
  const [defFilter, setDefFilter] = useState<DefenceArchetype | 'all'>('all');
  const [itemClass, setItemClass] = useState<string | null>(initial.base?.itemClass ?? null);
  const [baseId, setBaseId] = useState<string | null>(initial.base?.id ?? null);
  const [allBases, setAllBases] = useState(false);
  const [ilvl, setIlvl] = useState(initial.ilvl);
  const [picks, setPicks] = useState<readonly Pick[]>(initial.picks);
  const [mechs, setMechs] = useState(initial.mechs);
  const [orbTier, setOrbTier] = useState<CurrencyTier>(initial.orbTier);
  const [open, setOpen] = useState<Open>(!initial.base ? 'class' : initial.picks.length ? null : 'P');
  const [note, setNote] = useState<string | null>(initialNote);
  const [route, setRoute] = useState<RouteMap | null>(null);
  const [solve, setSolve] = useState<Solve>({ status: 'idle' });
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  /** Situations visited while following along; the last one is where the player is now. */
  const [trail, setTrail] = useState<readonly string[]>([]);
  const narrow = useNarrow();
  const { view, world, wire, draw, focus, reveal, zoom } = useCanvas(narrow);

  const base = data.bases.find((b) => b.id === baseId) ?? null;
  const classProfile = itemClass ? getItemProfile(itemClass) : null;
  const profile = getItemProfile(base?.itemClass ?? itemClass ?? 'Bow');
  const kindsFor = useCallback(
    (id: string | null, lvl: number) => (id ? buildKinds(resolveWeaponPool(data, id, lvl, DEFAULT_COMMUNITY_OVERLAY)) : []),
    [data]
  );
  const kinds = useMemo(() => kindsFor(baseId, ilvl), [kindsFor, baseId, ilvl]);
  const chosen = useMemo(
    () =>
      picks.flatMap((pick) => {
        const kind = kinds.find((k) => k.key === pick.key);
        return kind ? [{ kind, pick }] : [];
      }),
    [picks, kinds]
  );

  const moveTo = (id: string, lvl: number) => {
    const nextKinds = kindsFor(id, lvl);
    const targetBase = data.bases.find((b) => b.id === id);
    const targetProfile = getItemProfile(targetBase?.itemClass ?? 'Bow');
    const carried = carryPicks(picks, kinds, nextKinds);
    const dropped = [...carried.dropped];
    const kept: Pick[] = [];
    let pCnt = 0;
    let sCnt = 0;
    for (const p of carried.kept) {
      const k = nextKinds.find((x) => x.key === p.key);
      if (!k) continue;
      if (k.source === 'essence' && !targetProfile.allowEssences) {
        dropped.push(k.label);
        continue;
      }
      if (k.side === 'P') {
        if (pCnt >= targetProfile.maxPrefixes) {
          dropped.push(k.label);
          continue;
        }
        pCnt++;
      } else {
        if (sCnt >= targetProfile.maxSuffixes) {
          dropped.push(k.label);
          continue;
        }
        sCnt++;
      }
      kept.push(p);
    }
    setBaseId(id);
    setIlvl(lvl);
    setPicks(kept);
    setNote(dropped.length ? `這個底子出不了或放不下「${dropped.join('、')}」，已經拿掉` : null);
  };

  const blocked = (k: AffixKind): string | null => {
    const clash = clashWith(k, chosen.map((c) => c.kind), profile);
    if (clash) return clash;
    if (k.source === 'abyss' && !mechs.desecration) return '深淵揭示已關閉';
    if (k.source === 'essence') {
      if (!profile.allowEssences) return '珠寶不適用精髓';
      if (!mechs.essences) return '精髓已關閉';
    }
    return null;
  };

  const hash = useMemo(() => planToHash({ base, ilvl, picks, mechs, orbTier }, kinds), [base, ilvl, picks, mechs, orbTier, kinds]);
  const link = `${location.origin}${location.pathname}${location.search}${hash}`;
  // Keep the address bar in step with the plan. Delayed because Safari limits how often history can change.
  useEffect(() => {
    const timer = setTimeout(() => history.replaceState(null, '', link), 300);
    return () => clearTimeout(timer);
  }, [link]);

  // Re-solve on every change; a newer request replaces the one still running.
  useEffect(() => {
    setTrail([]);
    if (!base || chosen.length === 0) {
      setRoute(null);
      setSolve({ status: 'idle' });
      return;
    }
    setSolve({ status: 'busy' });
    let worker: Worker | null = null;
    const timer = setTimeout(() => {
      worker = new Worker(new URL('./solver/solver.worker.ts', import.meta.url), { type: 'module' });
      const fail = (message: string) => {
        setRoute(null);
        setSolve({ status: 'error', message });
      };
      worker.onerror = () => fail('計算程式沒有回應，請重新整理頁面再試。');
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if (e.data.type === 'ERROR') fail(e.data.message);
        if (e.data.type === 'SOLVED') {
          setRoute(e.data.route);
          setShown({});
          setSolve({ status: 'done' });
        }
      };
      const goal: CraftingGoal = {
        id: 'custom',
        title: base.nameZh,
        description: '',
        baseId: base.id,
        ilvl,
        targets: chosen.map((c) => toTarget(c.kind, c.pick.minReq)),
        enabledMechanisms: { ...mechs, essences: profile.allowEssences && mechs.essences },
        restartPenalty: 0,
        maxOrbTier: orbTier,
      };
      const request: WorkerRequest = { type: 'SOLVE', requestId: 1, dataset: data, goal, overlay: DEFAULT_COMMUNITY_OVERLAY };
      worker.postMessage(request);
    }, 250);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [data, base, ilvl, chosen, mechs, orbTier, profile.allowEssences]);

  useLayoutEffect(draw);
  useEffect(() => {
    if (!world.current) return;
    const ro = new ResizeObserver(draw);
    ro.observe(world.current);
    return () => ro.disconnect();
  }, [draw, world]);
  useEffect(() => {
    if (!narrow) focus(document.getElementById('hero'), HOME);
  }, [focus, narrow]);

  const active = trail[trail.length - 1] ?? null;
  const goTo = (id: string, from?: string) => setTrail((t) => (t.length === 0 && from ? [from, id] : [...t, id]));
  useEffect(() => {
    if (active) focus(document.getElementById(`s-${active}`));
  }, [active, trail.length, focus]);

  useEffect(() => {
    if (open) reveal(document.querySelector('.choices .panel'));
  }, [open, baseId, reveal]);

  const toggle = (o: Open) => setOpen((x) => (x === o ? null : o));
  const classBases = data.bases
    .filter((b) => b.itemClass === itemClass && (classProfile?.macro !== 'weapon' || b.properties?.physMax !== 0))
    .sort((a, b) => (b.requirements?.level ?? b.dropLevel) - (a.requirements?.level ?? a.dropLevel) || b.dropLevel - a.dropLevel || a.name.localeCompare(b.name));
  const nonRuneBases = classBases.filter((b) => !b.isRuneforged && !/^符[煉鍛]/.test(b.nameZh));
  const presentArchetypes = classProfile?.hasDefenceFilter
    ? DEFENCE_ORDER.filter((a) => nonRuneBases.some((b) => b.defenceArchetype === a))
    : [];

  let shownBases = classBases;
  let toggleBaseLabel: string | null = null;
  if (classProfile?.hasDefenceFilter) {
    if (defFilter === 'all') {
      const top2PerArch = presentArchetypes.flatMap((arch) =>
        nonRuneBases.filter((b) => b.defenceArchetype === arch).slice(0, 2)
      );
      shownBases = allBases ? classBases : top2PerArch;
      if (classBases.length > top2PerArch.length) {
        toggleBaseLabel = allBases ? '只看高等底子' : `看全部 ${classBases.length} ${classProfile.unitZh}`;
      }
    } else {
      const archAll = classBases.filter((b) => b.defenceArchetype === defFilter);
      const archNonRune = nonRuneBases.filter((b) => b.defenceArchetype === defFilter);
      shownBases = allBases ? archAll : archNonRune;
      if (archAll.length > archNonRune.length) {
        toggleBaseLabel = allBases ? '隱藏符鍛基底' : `含符鍛共 ${archAll.length} ${classProfile.unitZh}`;
      }
    }
  } else {
    const limit = itemClass === 'Amulet' || itemClass === 'Ring' ? 12 : 9;
    const mainBases = nonRuneBases.length <= 15 ? nonRuneBases : nonRuneBases.slice(0, limit);
    shownBases = allBases ? classBases : mainBases;
    if (classBases.length > mainBases.length && classProfile) {
      toggleBaseLabel = allBases ? '只看高等底子' : `看全部 ${classBases.length} ${classProfile.unitZh}`;
    }
  }

  const macroClasses = data.weaponClasses.filter(
    (c) => getItemProfile(c).macro === macro && data.bases.some((b) => b.itemClass === c)
  );
  const off = MECHS.filter(([m]) => (m === 'essences' ? profile.allowEssences && !mechs[m] : !mechs[m])).map(([, name]) => name);

  const sideBranch = (side: AffixSide) => {
    const maxSide = side === 'P' ? profile.maxPrefixes : profile.maxSuffixes;
    const mine = chosen.filter((c) => c.kind.side === side);
    const picking = open === side && base && mine.length < maxSide;
    return (
      <Branch
        node={
          <button className="n tile small" aria-expanded={open === side} disabled={!base} onClick={() => toggle(side)}>
            <span className={side === 'P' ? 'pre' : 'suf'}>{SIDE[side]}</span>
            <small>{base ? `${mine.length} / ${maxSide}` : '先選底子'}</small>
          </button>
        }
      >
        {(mine.length > 0 || picking) && (
          <>
            {mine.map(({ kind, pick }) => (
              <Branch
                key={kind.key}
                node={
                  <Picked
                    kind={kind}
                    pick={pick}
                    itemClass={base!.itemClass}
                    onTier={(minReq) => setPicks(picks.map((p) => (p.key === kind.key ? { ...p, minReq } : p)))}
                    onRemove={() => setPicks(picks.filter((p) => p.key !== kind.key))}
                  />
                }
              />
            ))}
            {picking && (
              <Branch
                node={
                  <AffixPicker
                    kinds={kinds}
                    side={side}
                    chosen={chosen.map((c) => c.kind)}
                    blocked={blocked}
                    itemClass={base.itemClass}
                    onAdd={(k) => {
                      setPicks([...picks, { key: k.key, minReq: defaultMinReq(k) }]);
                      setNote(null);
                    }}
                  />
                }
              />
            )}
          </>
        )}
      </Branch>
    );
  };

  const status =
    solve.status === 'busy' ? '正在算做法' : solve.status === 'error' ? '算不出做法' : route ? `平均 ${times(route.expectedSteps)} 手` : '';

  return (
    <>
      <TopBar
        item={base && { name: base.nameZh, iconPath: base.iconPath, status }}
        link={link}
        narrow={narrow}
        canUndo={canUndo}
        onItem={() => focus(document.getElementById('hero'), HOME)}
        onReset={() => {
          history.replaceState(null, '', link);
          onReset();
        }}
        onUndo={() => history.back()}
      />
      <div id="view" ref={view}>
        <div id="world" ref={world} className={active ? 'dim' : ''}>
          <svg id="wire" ref={wire} aria-hidden="true" />

          <div className="kids choices">
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'class'} onClick={() => toggle('class')}>
                  {MACRO_LABEL[macro]}
                  {itemClass && <Img path={data.weaponClassMeta[itemClass].iconPath} />}
                  <small>{itemClass ? data.weaponClassMeta[itemClass].nameZh : '選一種'}</small>
                </button>
              }
            >
              {open === 'class' && (
                <Branch
                  node={
                    <div className="n panel classes">
                      <div className="tools" role="tablist" aria-label="裝備大類">
                        {MACRO_TABS.map(([m, label]) => (
                          <button
                            key={m}
                            role="tab"
                            className="chip"
                            aria-selected={macro === m}
                            aria-pressed={macro === m}
                            onClick={() => setMacro(m)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {macroClasses.map((c) => (
                        <button
                          key={c}
                          aria-pressed={c === itemClass}
                          onClick={() => {
                            setItemClass(c);
                            setDefFilter('all');
                            setAllBases(false);
                            setOpen('base');
                          }}
                        >
                          <Img path={data.weaponClassMeta[c].iconPath} />
                          {data.weaponClassMeta[c].nameZh}
                        </button>
                      ))}
                    </div>
                  }
                />
              )}
            </Branch>
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'base'} disabled={!itemClass} onClick={() => toggle('base')}>
                  底子<small>{base && base.itemClass === itemClass ? base.nameZh : classProfile ? `選一${classProfile.unitZh}` : `先選${MACRO_LABEL[macro]}`}</small>
                </button>
              }
            >
              {open === 'base' && itemClass && (
                <Branch
                  node={
                    <div className="n panel bases">
                      {classProfile?.hasDefenceFilter && presentArchetypes.length > 0 && (
                        <div className="tools" role="tablist" aria-label="防禦類型">
                          <button
                            role="tab"
                            className="chip"
                            aria-selected={defFilter === 'all'}
                            aria-pressed={defFilter === 'all'}
                            onClick={() => {
                              setDefFilter('all');
                              setAllBases(false);
                            }}
                          >
                            全部
                          </button>
                          {presentArchetypes.map((arch) => (
                            <button
                              key={arch}
                              role="tab"
                              className="chip"
                              aria-selected={defFilter === arch}
                              aria-pressed={defFilter === arch}
                              onClick={() => {
                                setDefFilter(arch);
                                setAllBases(false);
                              }}
                            >
                              {DEFENCE_LABELS[arch]}
                            </button>
                          ))}
                        </div>
                      )}
                      {shownBases.map((b) => (
                        <BaseCard
                          key={b.id}
                          b={b}
                          on={b.id === baseId}
                          onPick={() => {
                            moveTo(b.id, ilvl);
                            setOpen('P');
                          }}
                        />
                      ))}
                      {toggleBaseLabel && (
                        <button className="chip all" onClick={() => setAllBases(!allBases)}>
                          {toggleBaseLabel}
                        </button>
                      )}
                    </div>
                  }
                />
              )}
            </Branch>
            {sideBranch('P')}
            {sideBranch('S')}
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'limits'} onClick={() => toggle('limits')}>
                  做法<small>{off.length ? `不用${off.join('、')}` : '全部可用'}</small>
                </button>
              }
            >
              {open === 'limits' && (
                <Branch
                  node={
                    <div className="n panel limits">
                      <div>
                        {MECHS.map(([m, name, icon]) => {
                          const disabled = m === 'essences' && !profile.allowEssences;
                          const shownIcon = m === 'desecration' ? profile.abyssBone.iconPath : icon;
                          return (
                            <button
                              key={m}
                              disabled={disabled}
                              title={disabled ? '珠寶不適用精髓' : undefined}
                              aria-pressed={disabled ? false : mechs[m]}
                              onClick={() => setMechs({ ...mechs, [m]: !mechs[m] })}
                            >
                              <Img path={shownIcon} />
                              {name}
                              {disabled && <small>珠寶不適用精髓</small>}
                            </button>
                          );
                        })}
                      </div>
                      <div className="tools">
                        通貨最高用到
                        {ORB_TIERS.map(([t, name]) => (
                          <button key={t} className="chip" aria-pressed={orbTier === t} onClick={() => setOrbTier(t)}>{name}</button>
                        ))}
                      </div>
                      <label className="tools">
                        物品等級 <b>{ilvl}</b>
                        <input
                          type="range"
                          min={1}
                          max={86}
                          value={ilvl}
                          onChange={(e) => (baseId ? moveTo(baseId, +e.target.value) : setIlvl(+e.target.value))}
                        />
                      </label>
                    </div>
                  }
                />
              )}
            </Branch>
          </div>

          <div className="center">
            <div className="lg">
              <span>黑色 操作</span>
              <span className="good">綠色 好結果</span>
              <span className="plain">白色 沒進展</span>
              <span className="alt">橙色 變差</span>
              <span className="brick">紅色 換底</span>
            </div>
            <div className="n hero" id="hero">
              {base ? <Img path={base.iconPath} className="weapon" alt={base.nameZh} /> : <div className="weapon none" />}
              <h1>{base ? base.nameZh : '想做哪件裝備？'}</h1>
              {!base && <p>先選裝備種類和想要的詞綴，這裡就會長出做法。</p>}
              {base && chosen.length === 0 && <p>接著選想要的前綴和後綴。</p>}
              {chosen.length > 0 && (
                <ul>
                  {chosen.map(({ kind }) => (
                    <li key={kind.key}><i className={kind.side === 'P' ? 'pre' : 'suf'}>{SIDE[kind.side]}</i>{kind.label}</li>
                  ))}
                </ul>
              )}
              <p role="status" className={solve.status === 'error' ? 'bad' : ''}>
                {solve.status === 'busy' && '正在算做法'}
                {solve.status === 'error' && solve.message}
                {solve.status === 'done' && route && (
                  <>平均 <b className="num">{times(route.expectedSteps)}</b> 手做成，用掉 <b className="num">{times(route.bases)}</b> {profile.unitZh}白底</>
                )}
              </p>
              {note && <p className="bad">{note}</p>}
            </div>
            {route && base && (
              <div className={`shop ${solve.status === 'busy' ? 'stale' : ''}`}>
                <h2>平均備料</h2>
                <div>
                  <p><Img path={base.iconPath} />白底<b>{times(route.bases)}</b></p>
                  {route.shopping.filter((m) => m.count >= 0.05).map((m) => (
                    <p key={m.name}><Img path={m.iconPath} />{m.name}<b>{times(m.count)}</b></p>
                  ))}
                </div>
                <small>機率用社群估算的權重計算，不是官方數字。做法只求手數最少，沒有算通貨價格。</small>
              </div>
            )}
          </div>

          <div className={`kids route ${solve.status === 'busy' ? 'stale' : ''}`}>
            {route?.steps.map((s, i) => (
              <Step
                key={s.id}
                step={s}
                first={i === 0}
                steps={route.steps}
                shown={shown[s.id] ?? FIRST_SHOWN}
                active={active}
                onMore={() => setShown({ ...shown, [s.id]: (shown[s.id] ?? FIRST_SHOWN) + 6 })}
                onGo={goTo}
              />
            ))}
          </div>
        </div>
      </div>

      <nav id="bar" aria-label="移動畫面">
        {active ? (
          <>
            <span role="status">已做 {trail.length - 1} 手</span>
            <button onClick={() => setTrail(trail.slice(0, -1))}>上一步</button>
            <button onClick={() => setTrail([])}>結束跟做</button>
          </>
        ) : (
          <>
            <button onClick={() => focus(document.querySelector(narrow ? '.choices' : '#hero'), HOME)}>選裝備</button>
            {!narrow && <button onClick={() => focus(world.current)}>看全圖</button>}
            {!narrow && <button aria-label="縮小" onClick={() => zoom(0.8)}>−</button>}
            {!narrow && <button aria-label="放大" onClick={() => zoom(1.25)}>＋</button>}
            {route && <button className="go" onClick={() => goTo(route.steps[0].situations[0].id)}>跟著做</button>}
          </>
        )}
        {route?.steps.map((s) => (
          <button
            key={s.id}
            className="s"
            title={s.name}
            aria-label={s.name}
            onClick={() => {
              setTrail([]);
              focus(document.getElementById(`step-${s.id}`), { z: 0.75, fx: 0.12, top: 60 });
            }}
          >
            <Img path={s.icons[s.icons.length - 1]} /><span>{s.name}</span>
          </button>
        ))}
      </nav>
    </>
  );
}

export function App() {
  const [data, setData] = useState<WeaponDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A new `id` remounts the planner, which then reads its plan from the address bar. */
  const [session, setSession] = useState({ id: 0, canUndo: false });

  // Back/forward, or a shared link opened in this tab. `replaceState` does not fire this.
  useEffect(() => {
    const on = () => setSession((s) => ({ id: s.id + 1, canUndo: false }));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  // The old plan stays in history, so going back undoes a reset.
  const reset = () => {
    history.pushState(null, '', location.pathname + location.search);
    setSession((s) => ({ id: s.id + 1, canUndo: true }));
  };

  useEffect(() => {
    const abort = new AbortController();
    fetch('/data/poe2-weapons.json', { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => setData(parseWeaponDataset(raw)))
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setError(String(e));
      });
    return () => abort.abort();
  }, []);

  if (error) return <p className="fatal" role="alert">裝備資料載入失敗（{error}）。請重新整理。</p>;
  return data && <Planner key={session.id} data={data} canUndo={session.canUndo} onReset={reset} />;
}
