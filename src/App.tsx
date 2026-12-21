import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { CURRENCY_ICON_PATHS } from './data/assets';
import { parseWeaponDataset, resolveWeaponPool } from './data/loader';
import {
  CURRENCY_TIER_ORDER,
  getItemProfile,
  MAX_ITEM_LEVEL,
  OPTIONAL_MECHANISMS,
  type AffixSide,
  type CraftingGoal,
  type CurrencyTier,
  type DefenceArchetype,
  type MacroCategory,
  type ResolvedMod,
  type WeaponBase,
  type WeaponDataset,
} from './data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from './data/weightOverlay';
import { errorDetail, type ErrorDetail } from './errors';
import { LocaleProvider, useWords, WORDS } from './i18n';
import { HTML_LANG, initialLocale, pathFor, saveLocale, type Locale } from './i18n/locale';
import type { RouteMap } from './solver/routeMap';
import type { WorkerRequest, WorkerResponse } from './solver/solver.worker';
import { accepted, buildKinds, carryMagic, carryPicks, clashWith, defaultMinReq, toTarget, type AffixKind, type Pick } from './ui/affixes';
import { useCanvas, useNarrow } from './ui/canvas';
import { AffixPicker, BaseCard, Branch, Img, MagicAffixPicker, MagicPicked, pct, Picked, Rich, Step, times, type MagicAffixRole } from './ui/nodes';
import { planFromHash, planToHash, type MagicPlan, type PlanNote } from './ui/planLink';
import { TopBar } from './ui/topbar';

const MACRO_TABS: readonly MacroCategory[] = ['weapon', 'armour', 'offhand', 'accessory', 'jewel'];

const DEFENCE_ORDER: readonly DefenceArchetype[] = [
  'str',
  'dex',
  'int',
  'str_dex',
  'str_int',
  'dex_int',
  'str_dex_int',
];

const METHOD_ICONS: Readonly<Record<(typeof OPTIONAL_MECHANISMS)[number], string>> = {
  essences: CURRENCY_ICON_PATHS.essence_haste,
  omens: CURRENCY_ICON_PATHS.omen_sinistral_exalt,
  fracture: CURRENCY_ICON_PATHS.fracture,
  desecration: CURRENCY_ICON_PATHS.jawbone_ancient,
};
const FIRST_SHOWN = 3;
const HOME = { z: 0.8, fx: 0.7, top: 60 };

type Open = 'class' | 'base' | 'P' | 'S' | 'limits' | 'magic' | null;
/** Set in vite.config.ts. */
declare const __DATA_VERSION__: string;

/** A route refers to targets by index, so keep the affixes it was solved for while a newer one is computed. */
type Solved = { readonly map: RouteMap; readonly targets: readonly AffixKind[] };
type Solve = { status: 'idle' | 'busy' | 'done' } | { status: 'error'; error: ErrorDetail };

function Planner({ data, canUndo, onReset, onLocale }: {
  data: WeaponDataset;
  canUndo: boolean;
  onReset: () => void;
  onLocale: (locale: Locale) => void;
}) {
  const { locale, m, nameOf } = useWords();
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
  const [magic, setMagic] = useState<MagicPlan | null>(initial.magic);
  const [magicSide, setMagicSide] = useState<AffixSide | null>(() =>
    initial.magic ? (!initial.magic.prefixId ? 'P' : !initial.magic.suffixId ? 'S' : null) : 'P'
  );
  const [open, setOpen] = useState<Open>(!initial.base ? 'class' : initial.picks.length ? null : 'P');
  const [note, setNote] = useState<PlanNote | null>(initialNote);
  const [solved, setSolved] = useState<Solved | null>(null);
  const route = solved?.map ?? null;
  const [solve, setSolve] = useState<Solve>({ status: 'idle' });
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  /** Situations visited while following along; the last one is where the player is now. */
  const [trail, setTrail] = useState<readonly string[]>([]);
  const narrow = useNarrow();
  const { view, world, wire, draw, focus, reveal, hold, zoom } = useCanvas(narrow);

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

  const magicP = useMemo(() => {
    if (!magic?.prefixId) return null;
    const kind = kinds.find((k) => k.source === 'roll' && k.side === 'P' && k.tiers.some((t) => t.id === magic.prefixId));
    const mod = kind?.tiers.find((t) => t.id === magic.prefixId);
    return kind && mod ? { kind, mod } : null;
  }, [magic?.prefixId, kinds]);
  const magicS = useMemo(() => {
    if (!magic?.suffixId) return null;
    const kind = kinds.find((k) => k.source === 'roll' && k.side === 'S' && k.tiers.some((t) => t.id === magic.suffixId));
    const mod = kind?.tiers.find((t) => t.id === magic.suffixId);
    return kind && mod ? { kind, mod } : null;
  }, [magic?.suffixId, kinds]);
  const magicSpec = useMemo(
    () =>
      magic && magicP && magicS
        ? { prefixModId: magicP.mod.id, suffixModId: magicS.mod.id, salvage: magic.salvage }
        : null,
    [magic, magicP, magicS]
  );
  const magicIncomplete = magic !== null && !magicSpec;

  const moveTo = (id: string, lvl: number) => {
    const nextKinds = kindsFor(id, lvl);
    const nextClass = data.bases.find((b) => b.id === id)?.itemClass ?? 'Bow';
    const { kept, dropped } = carryPicks(picks, kinds, nextKinds, getItemProfile(nextClass));
    const { magic: nextMagic, dropped: magicDropped } = carryMagic(magic, kinds, nextKinds);
    const allDropped = [...dropped];
    for (const k of magicDropped) {
      if (!allDropped.some((d) => d.key === k.key)) allDropped.push(k);
    }
    setBaseId(id);
    setIlvl(lvl);
    setPicks(kept);
    setMagic(nextMagic);
    setNote(allDropped.length ? { code: 'affixesDropped', kinds: allDropped } : null);
  };

  const magicRoleOf = (mod: ResolvedMod): MagicAffixRole => {
    if (chosen.some((c) => accepted(c.kind, c.pick.minReq).some((t) => t.id === mod.id))) return 'hit';
    if (chosen.some((c) => mod.groups.some((g) => c.kind.groups.has(g)))) return 'blocker';
    return 'junk';
  };

  const blocked = (k: AffixKind): string | null => {
    const clash = clashWith(k, chosen.map((c) => c.kind), profile);
    if (clash?.code === 'sideFull') return m.sideFull(clash.side);
    if (clash?.code === 'sameGroup') return m.sameGroup(clash.other.label[locale]);
    if (clash?.code === 'oneAbyss') return m.oneAbyss;
    if (k.source === 'abyss' && !mechs.desecration) return m.methodOff('desecration');
    if (k.source === 'essence' && !mechs.essences) return m.methodOff('essences');
    return null;
  };
  const noteText = (n: PlanNote): string => {
    if (n.code === 'baseGone') return m.baseGone;
    if (n.code === 'affixesLost') return m.affixesLost(n.count);
    return m.affixesDropped(n.kinds.map((k) => k.label[locale]));
  };
  const nameIn = (targets: readonly AffixKind[]) => (i: number) => targets[i].label[locale];

  const hash = useMemo(
    () => planToHash({ base, ilvl, picks, mechs, orbTier, magic }, kinds),
    [base, ilvl, picks, mechs, orbTier, magic, kinds]
  );
  const linkAt = (path: string) => `${location.origin}${path}${location.search}${hash}`;
  const link = linkAt(pathFor(locale));
  // Keep the address bar in step with the plan. Delayed because Safari limits how often history can change.
  useEffect(() => {
    const timer = setTimeout(() => history.replaceState(null, '', link), 300);
    return () => clearTimeout(timer);
  }, [link]);

  // Re-solve on every change; a newer request replaces the one still running.
  useEffect(() => {
    setTrail([]);
    if (!base || chosen.length === 0 || magicIncomplete) {
      setSolved(null);
      setSolve({ status: 'idle' });
      return;
    }
    setSolve({ status: 'busy' });
    let worker: Worker | null = null;
    const timer = setTimeout(() => {
      worker = new Worker(new URL('./solver/solver.worker.ts', import.meta.url), { type: 'module' });
      // A follow-along trail names situations of the old route, so drop it whenever the route changes.
      const fail = (error: ErrorDetail) => {
        setTrail([]);
        setSolved(null);
        setSolve({ status: 'error', error });
      };
      worker.onerror = () => fail({ code: 'workerCrashed' });
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if (e.data.type === 'ERROR') fail(e.data.error);
        if (e.data.type === 'SOLVED') {
          setTrail([]);
          setSolved({ map: e.data.route, targets: chosen.map((c) => c.kind) });
          setShown({});
          setSolve({ status: 'done' });
        }
      };
      const goal: CraftingGoal = {
        id: 'custom',
        title: base.name,
        description: '',
        baseId: base.id,
        ilvl,
        targets: chosen.map((c) => toTarget(c.kind, c.pick.minReq)),
        enabledMechanisms: mechs,
        restartPenalty: 0,
        maxOrbTier: orbTier,
        ...(magicSpec ? { magicStart: magicSpec } : {}),
      };
      const request: WorkerRequest = { type: 'SOLVE', dataset: data, goal, overlay: DEFAULT_COMMUNITY_OVERLAY };
      worker.postMessage(request);
    }, 250);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [data, base, ilvl, chosen, mechs, orbTier, magicSpec, magicIncomplete]);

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
    .filter((b) => b.itemClass === itemClass)
    .sort((a, b) => (b.requirements?.level ?? b.dropLevel) - (a.requirements?.level ?? a.dropLevel) || b.dropLevel - a.dropLevel || a.name.localeCompare(b.name));
  const nonRuneBases = classBases.filter((b) => !b.isRuneforged && !/^Rune(forged|mastered) /.test(b.name));
  const presentArchetypes = classProfile?.hasDefenceFilter
    ? DEFENCE_ORDER.filter((a) => nonRuneBases.some((b) => b.defenceArchetype === a))
    : [];

  // The full list and the short one shown first; which bases are short-listed depends on the class.
  let fullBases = classBases;
  let briefBases: readonly WeaponBase[];
  if (classProfile?.hasDefenceFilter && defFilter !== 'all') {
    fullBases = classBases.filter((b) => b.defenceArchetype === defFilter);
    briefBases = nonRuneBases.filter((b) => b.defenceArchetype === defFilter);
  } else if (classProfile?.hasDefenceFilter) {
    briefBases = presentArchetypes.flatMap((arch) => nonRuneBases.filter((b) => b.defenceArchetype === arch).slice(0, 2));
  } else {
    const limit = itemClass === 'Amulet' || itemClass === 'Ring' ? 12 : 9;
    briefBases = nonRuneBases.length <= 15 ? nonRuneBases : nonRuneBases.slice(0, limit);
  }
  const shownBases = allBases ? fullBases : briefBases;
  const unit = classProfile?.unitZh ?? '';
  const [moreLabel, lessLabel] =
    fullBases === classBases
      ? [m.showAllBases(fullBases.length, unit), m.showTopBases]
      : [m.showRuneforged(fullBases.length, unit), m.hideRuneforged];
  const toggleBaseLabel = classProfile && fullBases.length > briefBases.length ? (allBases ? lessLabel : moreLabel) : null;

  const macroClasses = data.weaponClasses.filter(
    (c) => getItemProfile(c).macro === macro && data.bases.some((b) => b.itemClass === c)
  );
  const off = OPTIONAL_MECHANISMS.filter((k) => !mechs[k] && (k !== 'essences' || profile.allowEssences));

  const sideBranch = (side: AffixSide) => {
    const maxSide = side === 'P' ? profile.maxPrefixes : profile.maxSuffixes;
    const mine = chosen.filter((c) => c.kind.side === side);
    const picking = open === side && base && mine.length < maxSide;
    return (
      <Branch
        node={
          <button className="n tile small" aria-expanded={open === side} disabled={!base} onClick={() => toggle(side)}>
            <span className={side === 'P' ? 'pre' : 'suf'}>{m.side[side]}</span>
            <small>{base ? `${mine.length} / ${maxSide}` : m.pickBaseFirst}</small>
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
    solve.status === 'busy' ? m.solving : solve.status === 'error' ? m.unsolvable : route ? m.averageUses(times(route.expectedSteps, m)) : '';

  const activeMagicSide: AffixSide | null = !magic
    ? null
    : magicSide ?? (!magic.prefixId ? 'P' : !magic.suffixId ? 'S' : null);
  const showMagicKids = Boolean(base && (open === 'magic' || magicP || magicS));
  const startSit = route?.startSituationId ?? route?.steps[0]?.situations[0]?.id ?? null;

  const solvedSummary = (r: RouteMap): string => {
    const uses = times(r.expectedSteps, m);
    if (!r.magic) return m.solved(uses, times(r.bases, m), profile.unitZh);
    if (r.magic.salvage) {
      const brickPct = r.magic.salvageBrickProb > 1e-4 ? pct(r.magic.salvageBrickProb) : null;
      return m.solvedMagicSalvage(uses, brickPct);
    }
    if (r.magic.discardFirst) return m.solvedMagicDiscard(uses, times(r.bases, m), profile.unitZh);
    const saved = times(Math.max(0, (r.magic.whiteSteps ?? r.expectedSteps) - r.expectedSteps), m);
    return r.bases > 1e-6
      ? m.solvedMagicWithWhite(uses, saved, times(r.bases, m), profile.unitZh)
      : m.solvedMagicNoWhite(uses, saved);
  };

  return (
    <>
      <TopBar
        item={base && { name: nameOf(base), iconPath: base.iconPath, status }}
        // Without the language path, the link opens in the language of whoever receives it.
        link={linkAt('/')}
        narrow={narrow}
        canUndo={canUndo}
        onItem={() => focus(document.getElementById('hero'), HOME)}
        onReset={() => {
          history.replaceState(null, '', link);
          onReset();
        }}
        onUndo={() => history.back()}
        onLocale={(next) => {
          hold(active ? (document.getElementById(`s-${active}`)?.querySelector('.n') ?? null) : null);
          onLocale(next);
        }}
      />
      <div id="view" ref={view}>
        <div id="world" ref={world} className={active ? 'dim' : ''}>
          <svg id="wire" ref={wire} aria-hidden="true" />

          <div className="kids choices">
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'class'} onClick={() => toggle('class')}>
                  {m.macros[macro]}
                  {itemClass && <Img path={data.weaponClassMeta[itemClass].iconPath} />}
                  <small>{itemClass ? nameOf(data.weaponClassMeta[itemClass]) : m.pickClass}</small>
                </button>
              }
            >
              {open === 'class' && (
                <Branch
                  node={
                    <div className="n panel classes">
                      <div className="tools" role="tablist" aria-label={m.classGroups}>
                        {MACRO_TABS.map((tab) => (
                          <button
                            key={tab}
                            role="tab"
                            className="chip"
                            aria-selected={macro === tab}
                            aria-pressed={macro === tab}
                            onClick={() => setMacro(tab)}
                          >
                            {m.macros[tab]}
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
                          {nameOf(data.weaponClassMeta[c])}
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
                  {m.base}
                  <small>{base && base.itemClass === itemClass ? nameOf(base) : classProfile ? m.pickBase(unit) : m.pickClassFirst(m.macros[macro])}</small>
                </button>
              }
            >
              {open === 'base' && itemClass && (
                <Branch
                  node={
                    <div className="n panel bases">
                      {classProfile?.hasDefenceFilter && presentArchetypes.length > 0 && (
                        <div className="tools" role="tablist" aria-label={m.defenceTypes}>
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
                            {m.all}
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
                              {m.defences[arch]}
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
                  {m.limits}<small>{off.length ? m.without(off) : m.everythingAllowed}</small>
                </button>
              }
            >
              {open === 'limits' && (
                <Branch
                  node={
                    <div className="n panel limits">
                      <div>
                        {OPTIONAL_MECHANISMS.map((method) => {
                          const disabled = method === 'essences' && !profile.allowEssences;
                          const shownIcon = method === 'desecration' ? profile.abyssBone.iconPath : METHOD_ICONS[method];
                          return (
                            <button
                              key={method}
                              disabled={disabled}
                              title={disabled ? m.noEssenceOnJewels : undefined}
                              aria-pressed={disabled ? false : mechs[method]}
                              onClick={() => setMechs({ ...mechs, [method]: !mechs[method] })}
                            >
                              <Img path={shownIcon} />
                              {m.methods[method]}
                              {disabled && <small>{m.noEssenceOnJewels}</small>}
                            </button>
                          );
                        })}
                      </div>
                      <div className="tools">
                        {m.highestOrb}
                        {CURRENCY_TIER_ORDER.map((t) => (
                          <button key={t} className="chip" aria-pressed={orbTier === t} onClick={() => setOrbTier(t)}>{m.orbTiers[t]}</button>
                        ))}
                      </div>
                      <label className="tools">
                        {m.itemLevel} <b>{ilvl}</b>
                        <input
                          type="range"
                          min={1}
                          max={MAX_ITEM_LEVEL}
                          value={ilvl}
                          onChange={(e) => (baseId ? moveTo(baseId, +e.target.value) : setIlvl(+e.target.value))}
                        />
                      </label>
                      <div className="tools">
                        {m.start}
                        <button className="chip" aria-pressed={magic === null} onClick={() => setMagic(null)}>
                          {m.startWhite}
                        </button>
                        <button
                          className="chip"
                          disabled={!base}
                          aria-pressed={magic !== null}
                          onClick={() => {
                            setMagic(magic ?? { prefixId: null, suffixId: null, salvage: false });
                            setMagicSide('P');
                            setOpen('magic');
                          }}
                        >
                          {m.startMagic}
                        </button>
                      </div>
                    </div>
                  }
                />
              )}
            </Branch>
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'magic'} disabled={!base} onClick={() => toggle('magic')}>
                  {m.start}
                  <small>
                    {!base
                      ? m.pickBaseFirst
                      : !magic
                        ? m.startWhite
                        : !magicSpec
                          ? m.pickMagicMods
                          : magic.salvage
                            ? m.startMagicSalvage
                            : m.startMagic}
                  </small>
                </button>
              }
            >
              {showMagicKids && (
                <>
                  {magicP && (
                    <Branch
                      key="magic-P"
                      node={
                        <MagicPicked
                          side="P"
                          kind={magicP.kind}
                          mod={magicP.mod}
                          role={magicRoleOf(magicP.mod)}
                          onTier={(modId) => setMagic((cur) => cur && { ...cur, prefixId: modId })}
                          onRemove={() => {
                            setMagic((cur) => cur && { ...cur, prefixId: null });
                            setMagicSide('P');
                          }}
                        />
                      }
                    />
                  )}
                  {magicS && (
                    <Branch
                      key="magic-S"
                      node={
                        <MagicPicked
                          side="S"
                          kind={magicS.kind}
                          mod={magicS.mod}
                          role={magicRoleOf(magicS.mod)}
                          onTier={(modId) => setMagic((cur) => cur && { ...cur, suffixId: modId })}
                          onRemove={() => {
                            setMagic((cur) => cur && { ...cur, suffixId: null });
                            setMagicSide('S');
                          }}
                        />
                      }
                    />
                  )}
                  {open === 'magic' && (
                    <Branch
                      node={
                        <div className={`n panel magic-panel ${magic && activeMagicSide ? 'affixes' : ''}`}>
                          <div className="tools">
                            <button
                              className="chip"
                              aria-pressed={magic === null}
                              onClick={() => {
                                setMagic(null);
                                setOpen(null);
                              }}
                            >
                              {m.startWhite}
                            </button>
                            <button
                              className="chip"
                              aria-pressed={magic !== null}
                              onClick={() => {
                                setMagic(magic ?? { prefixId: null, suffixId: null, salvage: false });
                                setMagicSide('P');
                              }}
                            >
                              {m.startMagic}
                            </button>
                          </div>
                          {magic && (
                            <>
                              <div className="magic-salvage">
                                <button
                                  className="chip"
                                  aria-pressed={magic.salvage}
                                  onClick={() => setMagic({ ...magic, salvage: !magic.salvage })}
                                >
                                  {m.salvageOnly}
                                </button>
                                <small>{m.salvageHint}</small>
                              </div>
                              <div className="tools">
                                {(['P', 'S'] as const).map((side) => (
                                  <button
                                    key={side}
                                    className="chip"
                                    aria-pressed={activeMagicSide === side}
                                    onClick={() => setMagicSide((cur) => (cur === side ? null : side))}
                                  >
                                    {m.pickMagicSide(side)}
                                  </button>
                                ))}
                              </div>
                              {activeMagicSide && (
                                <MagicAffixPicker
                                  key={activeMagicSide}
                                  kinds={kinds}
                                  side={activeMagicSide}
                                  otherMagicKind={activeMagicSide === 'P' ? (magicS?.kind ?? null) : (magicP?.kind ?? null)}
                                  onPick={(k) => {
                                    const modId = k.tiers[0].id;
                                    if (activeMagicSide === 'P') {
                                      const next = { ...magic, prefixId: modId };
                                      setMagic(next);
                                      setMagicSide(next.suffixId ? null : 'S');
                                    } else {
                                      const next = { ...magic, suffixId: modId };
                                      setMagic(next);
                                      setMagicSide(next.prefixId ? null : 'P');
                                    }
                                    setNote(null);
                                  }}
                                />
                              )}
                            </>
                          )}
                        </div>
                      }
                    />
                  )}
                </>
              )}
            </Branch>
          </div>

          <div className="center">
            <div className="lg">
              <span>{m.legend.act}</span>
              <span className="good">{m.legend.good}</span>
              <span className="plain">{m.legend.plain}</span>
              <span className="alt">{m.legend.alt}</span>
              <span className="brick">{m.legend.brick}</span>
            </div>
            <div className="n hero" id="hero">
              {base ? <Img path={base.iconPath} className="weapon" alt={nameOf(base)} /> : <div className="weapon none" />}
              <h1>{base ? nameOf(base) : m.askItem}</h1>
              {!base && <p>{m.intro}</p>}
              {base && chosen.length === 0 && <p>{m.askAffixes}</p>}
              {base && chosen.length > 0 && magicIncomplete && <p>{m.askMagicMods}</p>}
              {chosen.length > 0 && (
                <ul>
                  {chosen.map(({ kind }) => (
                    <li key={kind.key}><i className={kind.side === 'P' ? 'pre' : 'suf'}>{m.side[kind.side]}</i>{kind.label[locale]}</li>
                  ))}
                </ul>
              )}
              <p role="status" className={solve.status === 'error' ? 'bad' : ''}>
                {solve.status === 'busy' && m.solving}
                {solve.status === 'error' && m.error(solve.error, nameIn(chosen.map((c) => c.kind)))}
                {solve.status === 'done' && route && <Rich text={solvedSummary(route)} />}
              </p>
              {note && <p className="bad">{noteText(note)}</p>}
            </div>
            {route && base && (
              <div className={`shop ${solve.status === 'busy' ? 'stale' : ''}`}>
                <h2>{m.shopping}</h2>
                <div>
                  {!route.magic ? (
                    <p><Img path={base.iconPath} />{m.whiteBase}<b>{times(route.bases, m)}</b></p>
                  ) : (
                    <>
                      {!route.magic.discardFirst && (
                        <p><Img path={base.iconPath} />{m.magicBase}<b>1</b></p>
                      )}
                      {(route.magic.discardFirst || route.bases >= 0.05) && (
                        <p><Img path={base.iconPath} />{m.whiteBase}<b>{times(route.bases, m)}</b></p>
                      )}
                    </>
                  )}
                  {route.shopping.filter((x) => x.count >= 0.05).map((x) => (
                    <p key={x.name}><Img path={x.iconPath} />{nameOf(x)}<b>{times(x.count, m)}</b></p>
                  ))}
                </div>
                <small>{m.disclaimer}</small>
              </div>
            )}
          </div>

          <div className={`kids route ${solve.status === 'busy' ? 'stale' : ''}`}>
            {solved?.map.steps.map((s, i) => (
              <Step
                key={s.id}
                step={s}
                name={nameIn(solved.targets)}
                first={i === 0}
                steps={solved.map.steps}
                restartTo={solved.map.restartSituationId}
                salvage={Boolean(solved.map.magic?.salvage)}
                shown={shown[s.id] ?? FIRST_SHOWN}
                active={active}
                onMore={() => setShown({ ...shown, [s.id]: (shown[s.id] ?? FIRST_SHOWN) + 6 })}
                onGo={goTo}
              />
            ))}
          </div>
        </div>
      </div>

      <nav id="bar" aria-label={m.moveView}>
        {active ? (
          <>
            <span role="status">{m.usesDone(trail.length - 1)}</span>
            <button onClick={() => setTrail(trail.slice(0, -1))}>{m.stepBack}</button>
            <button onClick={() => setTrail([])}>{m.stopFollowing}</button>
          </>
        ) : (
          <>
            <button onClick={() => focus(document.querySelector(narrow ? '.choices' : '#hero'), HOME)}>{m.toChoices}</button>
            {!narrow && <button onClick={() => focus(world.current)}>{m.fitAll}</button>}
            {!narrow && <button aria-label={m.zoomOut} onClick={() => zoom(0.8)}>−</button>}
            {!narrow && <button aria-label={m.zoomIn} onClick={() => zoom(1.25)}>＋</button>}
            {route && startSit && <button className="go" onClick={() => goTo(startSit)}>{m.follow}</button>}
          </>
        )}
        {route?.steps.map((s) => (
          <button
            key={s.id}
            className="s"
            title={m.steps[s.id][0]}
            aria-label={m.steps[s.id][0]}
            onClick={() => {
              setTrail([]);
              focus(document.getElementById(`step-${s.id}`), { z: 0.75, fx: 0.12, top: 60 });
            }}
          >
            <Img path={s.icons[s.icons.length - 1]} /><span>{m.steps[s.id][0]}</span>
          </button>
        ))}
      </nav>
    </>
  );
}

export function App() {
  const [data, setData] = useState<WeaponDataset | null>(null);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [locale, setLocale] = useState(initialLocale);
  const { m } = WORDS[locale];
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
    document.documentElement.lang = HTML_LANG[locale];
    document.title = m.title;
  }, [locale, m]);

  useEffect(() => {
    const abort = new AbortController();
    fetch(`/data/poe2-weapons.json?v=${__DATA_VERSION__}`, { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => setData(parseWeaponDataset(raw)))
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setError(errorDetail(e));
      });
    return () => abort.abort();
  }, []);

  if (error) return <p className="fatal" role="alert">{m.loadFailed(m.error(error, String))}</p>;
  return (
    data && (
      <LocaleProvider value={locale}>
        <Planner
          key={session.id}
          data={data}
          canUndo={session.canUndo}
          onReset={reset}
          onLocale={(next) => {
            saveLocale(next);
            setLocale(next);
          }}
        />
      </LocaleProvider>
    )
  );
}
