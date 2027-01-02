import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isRareOnlyBase, maxRuneSocketsOfClass } from './data/baseRules';
import { isoDateOf, parseWeaponDataset } from './data/loader';
import { costModelFor, DEFAULT_BASE_PRICE, DEFAULT_PLAN_MODE, DIVINE_PER_HOUR, isBasePrice, objectiveOf, PLAN_MODES, type PlanMode, type PricedMode } from './data/effort';
import { formatPrice, fromExalted, toExalted, toExaltedPriceBook } from './data/prices';
import {
  BLOODVIALS,
  canStartFromMagic,
  CURRENCY_TIER_ORDER,
  getItemProfile,
  MAX_ITEM_LEVEL,
  OPTIONAL_MECHANISMS,
  profileOfBase,
  requiredLevelOf,
  resolveRunes,
  type AffixSide,
  type CraftingGoal,
  type CraftingRuneId,
  type CurrencyTier,
  type DefenceArchetype,
  type MacroCategory,
  type MechanismId,
  type PriceSnapshot,
  type PriceUnit,
  type ResolvedMod,
  type WeaponBase,
  type WeaponDataset,
} from './data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from './data/weightOverlay';
import { errorDetail, type ErrorDetail } from './errors';
import { LocaleProvider, useWords, WORDS } from './i18n';
import { faqPathFor, HTML_LANG, initialLocale, pathFor, saveLocale, type Locale } from './i18n/locale';
import {
  abyssBoneToggleId,
  CURRENCY_GROUP_ORDER,
  CURRENCY_ITEMS_BY_GROUP,
  CURRENCY_TOGGLE_BY_ID,
  disabledEssenceTiersFromOffSet,
  essenceTierToggleId,
  markToggleId,
  normalizeOffSet,
  type CurrencyToggleItem,
} from './rules/mechanicsRegistry';
import type { RefinedCount } from './solver/refine';
import type { RouteMap, RouteOutcome } from './solver/routeMap';
import type { WorkerRequest, WorkerResponse } from './solver/solver.worker';
import type { StartValue } from './solver/startValues';
import {
  accepted, activePicks, addRareMod, availablePoolSlots, canKeep, carryMagic, carryPicks, clashEntriesFor, clashWith, defaultMinReq, effectiveGroups, findHeldById, findOnRare, fitRare, heldMagic, isHeldOnly, picksAfterAdding, picksAfterRemoving, plainRare,
  kindsFor, MAX_CANDIDATES, neededOf, pickingProfile, poolMatchesMod, slotsOf, sourceTaken, startKeyOf, toRareStart, toTarget, usedSlots, withoutAbsorbed, withoutLost, withSource, type AffixKind, type Clash, type Held, type Need, type MagicPlan, type Pick, type RarePlan,
} from './ui/affixes';
import { useCanvas, useNarrow } from './ui/canvas';
import { AffixPicker, BaseCard, Branch, HeldAffixPicker, HeldMod, Img, Picked, Rich, SideTag, Situation, Step, times, type MagicAffixRole } from './ui/nodes';
import { pathThrough, type PathPicks } from './ui/path';
import { loadRouteView, saveRouteView, type RouteView } from './ui/routeView';
import { Starts } from './ui/starts';
import { StatusScreen } from './ui/status';
import { importItem } from './ui/itemText';
import { offSetOfPlan, planFromHash, planToHash, rememberPlan, type PlanNote } from './ui/planLink';
import {
  fetchPricesFromApi,
  isSnapshotFresh,
  loadCachedSnapshot,
  loadPriceUnit,
  saveCachedSnapshot,
  savePriceUnit,
} from './ui/priceStore';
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

const FIRST_SHOWN = 3;
const PASTE_KEYS = navigator.userAgent.includes('Mac') ? '⌘V' : 'Ctrl+V';
const HOME = { z: 0.8, fx: 0.7, top: 60 };

/** When to offer a reload. The download goes on, because a slow connection can still finish it. */
const SLOW_LOAD_MS = 20_000;
/** Stop a solve that runs this long so slow devices do not spin forever. */
const SOLVE_TIMEOUT_MS = 30_000;
/** Six targets on a Rare item can take three tries to fit within the state cap, and spare candidates multiply the states. */
const LONG_TIMEOUT_MS = 90_000;
/** Keep an idle worker briefly so price edits and mode toggles reuse the built graph. */
const WORKER_IDLE_MS = 60_000;
const PRICE_UNITS: readonly PriceUnit[] = ['exalted', 'divine', 'chaos'];
/** Improving only replaces a route that is already on screen, so it may take longer, but not forever. */
const IMPROVE_TIMEOUT_MS = 180_000;

type Open = 'class' | 'base' | 'P' | 'S' | 'limits' | 'mode' | null;
/** Set in vite.config.ts. */
declare const __DATA_URL__: string;

/** A route refers to targets by index, so keep the affixes it was solved for while a newer one is computed. */
type Solved = {
  readonly map: RouteMap;
  readonly targets: readonly AffixKind[];
  readonly refined: Extract<WorkerResponse, { type: 'REFINED' }> | null;
  readonly skippedWhittling: boolean;
  /** This is a quick first route and the worker is still looking for a better one. */
  readonly improving: boolean;
  /** A better route that arrived while the player was following this one. */
  readonly better: Solved | null;
  /** Half-made items that beat a fresh base as the start. */
  readonly starts: readonly StartValue[];
};
/** The same change to whichever route the worker is still working on. */
const updateLatest = (s: Solved, change: Partial<Solved>): Solved => (s.better ? { ...s, better: { ...s.better, ...change } } : { ...s, ...change });
const NOT_REFINED: Solved['refined'] = { type: 'REFINED', count: null };
type Solve = { status: 'idle' | 'busy' | 'done' } | { status: 'error'; error: ErrorDetail };

/** Keeps what is being typed, such as an empty field, and passes on only prices that make sense. */
function PriceInput({ id, value, onChange }: { id?: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <input
      id={id}
      type="number"
      min={0}
      step="any"
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && isBasePrice(n)) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function Planner({ data, canUndo, importNote, onGo, onLocale }: {
  data: WeaponDataset;
  canUndo: boolean;
  importNote: PlanNote | null;
  /** Leave this plan for the one in `hash`, keeping it in history. */
  onGo: (hash: string, note: PlanNote | null) => void;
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
  const [runes, setRunes] = useState<readonly CraftingRuneId[]>(initial.runes ?? []);
  const [picks, setPicks] = useState<readonly Pick[]>(initial.picks);
  /** What the player chose; `needed` is what it comes to. */
  const [need, setNeed] = useState<Need>(initial.need ?? {});
  const [offCurrencies, setOffCurrencies] = useState<ReadonlySet<string>>(() => offSetOfPlan(initial));
  const { mechs, disabled } = useMemo(() => normalizeOffSet(offCurrencies), [offCurrencies]);
  const disabledEssenceTiers = useMemo(() => disabledEssenceTiersFromOffSet(offCurrencies), [offCurrencies]);
  const [orbTier, setOrbTier] = useState<CurrencyTier>(initial.orbTier);
  const [planMode, setPlanMode] = useState<PlanMode>(initial.mode ?? DEFAULT_PLAN_MODE);
  const mode = objectiveOf(planMode);
  const [priceUnit, setPriceUnit] = useState<PriceUnit>(loadPriceUnit);
  const [priceSnapshot, setPriceSnapshot] = useState<PriceSnapshot | null>(loadCachedSnapshot);
  const [priceStatus, setPriceStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(() =>
    priceSnapshot ? 'ready' : 'idle'
  );
  /** Prices that arrived by themselves while the player was following a route; they wait until the player leaves it. */
  const [heldPrices, setHeldPrices] = useState<PriceSnapshot | null>(null);
  const [priceFallbackFrom, setPriceFallbackFrom] = useState<PricedMode | null>(null);
  const priceSnapshotRef = useRef(priceSnapshot);
  priceSnapshotRef.current = priceSnapshot;
  const planModeRef = useRef(planMode);
  planModeRef.current = planMode;
  const priceFallbackFromRef = useRef(priceFallbackFrom);
  priceFallbackFromRef.current = priceFallbackFrom;
  const priceReqIdRef = useRef(0);
  const autoFetchedRef = useRef(false);
  const workerRef = useRef<Worker | null>(null);
  const workerIdleRef = useRef(false);
  const solveGenRef = useRef(0);
  const topologyKeyRef = useRef<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const deadlineRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const targetsRef = useRef<readonly AffixKind[]>([]);
  /** Modifiers already on the player's item; null while there are none, which makes it a white base. */
  const rareOnlyStart = isRareOnlyBase(initial.base?.id ?? '');
  const [magic, setMagic] = useState<MagicPlan | null>(() => (rareOnlyStart ? null : heldMagic(initial.magic)));
  /** The player's Rare item; null when starting from anything else. */
  const [rare, setRare] = useState<RarePlan | null>(() => {
    // Links do not carry the text of lines that could not be read; a paste still has it.
    if (initial.rare) return importNote?.code === 'itemImported' && importNote.unread ? { ...initial.rare, unread: importNote.unread } : initial.rare;
    // Links from before Rare starts could put a Magic item on a base that is always Rare.
    return rareOnlyStart ? plainRare(initial.magic?.modIds ?? []) : null;
  });
  /** Prices the player entered, by what they start from: a white base and a good Magic item cost nothing alike. */
  const [basePrices, setBasePrices] = useState<Readonly<Record<string, { readonly price: number; readonly unit: PriceUnit }>>>(() =>
    initial.basePrice === undefined ? {} : { [startKeyOf(magic, rare)]: { price: initial.basePrice, unit: initial.basePriceUnit ?? 'exalted' } }
  );
  const startKey = startKeyOf(magic, rare);
  const enteredPrice = basePrices[startKey];
  const { price: basePrice, unit: basePriceUnit } = enteredPrice ?? { price: DEFAULT_BASE_PRICE, unit: 'exalted' };
  const setBasePrice = (change: { price?: number; unit?: PriceUnit }) =>
    setBasePrices({ ...basePrices, [startKey]: { price: basePrice, unit: basePriceUnit, ...change } });
  /** Index of the unread line that the next picked modifier explains. */
  const [resolving, setResolving] = useState<number | null>(null);
  /** Side of the item whose modifier is being picked. */
  const [magicSide, setMagicSide] = useState<AffixSide | null>(null);
  const hero = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Open>(!initial.base ? 'class' : initial.picks.length || rare?.mods.length || rare?.unread.length ? null : 'P');
  const [note, setNote] = useState<PlanNote | null>(importNote ?? initialNote);
  const [solved, setSolved] = useState<Solved | null>(null);
  const route = solved?.map ?? null;
  const [solve, setSolve] = useState<Solve>({ status: 'idle' });
  const [shown, setShown] = useState<Readonly<Record<string, number>>>({});
  /** Situations visited while following along; the last one is where the player is now. */
  const [trail, setTrail] = useState<readonly string[]>([]);
  const [routeView, setRouteView] = useState<RouteView>(loadRouteView);
  /** Outcomes the player picked in the step-by-step view. */
  const [pathPicks, setPathPicks] = useState<PathPicks>({});
  const path = useMemo(() => (route && routeView === 'path' ? pathThrough(route, pathPicks) : []), [route, routeView, pathPicks]);
  /** The player is in the middle of this route, so nothing may swap it for another. */
  const inRoute = trail.length > 0 || Object.keys(pathPicks).length > 0;
  const leaveRoute = useCallback(() => {
    setTrail([]);
    setPathPicks({});
  }, []);
  const following = useRef(false);
  following.current = inRoute;
  const narrow = useNarrow();
  const { view, world, wire, draw, focus, reveal, hold, zoom } = useCanvas(narrow);

  const base = data.bases.find((b) => b.id === baseId) ?? null;
  const classProfile = itemClass ? getItemProfile(itemClass) : null;
  const applicableRunes = useMemo(
    () => (base ? data.runes.filter((r) => r.itemClasses.includes(base.itemClass)) : []),
    [data.runes, base]
  );
  const maxRuneSockets = base ? maxRuneSocketsOfClass(base.itemClass) : 0;
  const resolvedRunes = useMemo(() => (base ? resolveRunes(data, base, runes) : []), [data, base, runes]);
  const runeIds = useMemo(() => resolvedRunes.map((r) => r.id), [resolvedRunes]);
  const profile = useMemo(
    () => (base ? profileOfBase(base, resolvedRunes) : getItemProfile(itemClass ?? 'Bow')),
    [base, resolvedRunes, itemClass]
  );
  const kinds = useMemo(() => (baseId ? kindsFor(data, baseId, ilvl, runeIds) : []), [data, baseId, ilvl, runeIds]);

  const heldMods = useMemo<readonly Held[]>(
    () =>
      (rare ? rare.mods.map((x) => findOnRare(kinds, x.modId)) : (magic?.modIds ?? []).map((id) => findHeldById(kinds, id))).filter(
        (h) => h !== null
      ),
    [magic, rare, kinds]
  );
  /** The picks as the player sees them now; the rest wait for a modifier to leave the Magic item. */
  const ownPicks = useMemo(() => (rare ? picks : activePicks(picks, heldMods)), [picks, heldMods, rare]);
  const picked = useMemo(
    () =>
      ownPicks.flatMap((pick) => {
        const kind = kinds.find((k) => k.key === pick.key);
        return kind ? [{ kind, pick }] : [];
      }),
    [ownPicks, kinds]
  );
  const heldBySide = (side: AffixSide) => heldMods.filter((h) => h.kind.side === side);
  /**
   * Every target. A modifier already on the item is one at its own tier, unless the player picked another tier for it.
   * Derived, so it always follows the item. Those on the item come first and stay put when their tier is picked.
   * On a Rare item nothing is kept unless the player ticks it, which is an ordinary pick.
   */
  const chosen = useMemo(() => {
    if (rare) {
      const all = picked.map((c) => ({ ...c, held: c.kind.pool ? null : heldMods.find((h) => h.kind === c.kind)?.mod ?? null }));
      return [...all.filter((c) => c.held), ...all.filter((c) => !c.held)];
    }
    const onItem = heldMods.flatMap((held) => {
      const own = picked.find((c) => c.kind === held.kind);
      if (own) return [{ ...own, held: held.mod }];
      return canKeep(held, picked, profile)
        ? [{ kind: held.kind, pick: { key: held.kind.key, minReq: held.mod.requiredLevel }, held: held.mod }]
        : [];
    });
    const rest = picked.filter((c) => !onItem.some((o) => o.kind === c.kind));
    return [...onItem, ...rest.map((c) => ({ ...c, held: null }))];
  }, [picked, heldMods, profile, rare]);
  const picking = useMemo(() => pickingProfile(profile), [profile]);
  const offeredP = usedSlots(chosen.filter((c) => c.kind.side === 'P'));
  const offeredS = usedSlots(chosen.filter((c) => c.kind.side === 'S'));
  const neededP = neededOf(need, 'P', offeredP, profile);
  const neededS = neededOf(need, 'S', offeredS, profile);
  /** How many targets each side has, and how many of them the item should end up with. */
  const offered = { P: offeredP, S: offeredS };
  const needed = { P: neededP, S: neededS };
  /** The choice the link keeps: only where it says something the picks do not. */
  const ownNeed = useMemo<Need>(
    () => ({
      ...(neededP < Math.min(offeredP, profile.rareLimits.P) ? { P: neededP } : {}),
      ...(neededS < Math.min(offeredS, profile.rareLimits.S) ? { S: neededS } : {}),
    }),
    [neededP, neededS, offeredP, offeredS, profile]
  );
  /** A count is about the picks it was chosen for, so it goes once there are no more picks than that. */
  const removePick = (key: string) => {
    const gone = chosen.find((c) => c.kind.key === key);
    if (gone && offered[gone.kind.side] - slotsOf(gone.pick) <= (need[gone.kind.side] ?? 0)) setNeed({ ...need, [gone.kind.side]: undefined });
    setPicks(picks.filter((p) => p.key !== key));
  };
  const poolHeldCount = (kind: AffixKind, pick: Pick) =>
    kind.pool ? heldMods.filter((h) => poolMatchesMod(kind, pick, h.mod)).length : 0;
  const missing = chosen.filter((c) =>
    c.kind.pool ? poolHeldCount(c.kind, c.pick) < slotsOf(c.pick) : !c.held || c.held.requiredLevel < c.pick.minReq
  );
  /** Targets still to get on each side. */
  const toGet = (side: AffixSide) => {
    const have = chosen.reduce((sum, c) => {
      if (c.kind.side !== side) return sum;
      return sum + (c.kind.pool ? Math.min(slotsOf(c.pick), poolHeldCount(c.kind, c.pick)) : missing.includes(c) ? 0 : 1);
    }, 0);
    return Math.max(0, needed[side] - have);
  };
  const magicSpec = useMemo(
    () => (!rare && heldMods.length > 0 ? { modIds: heldMods.map((h) => h.mod.id) } : null),
    [heldMods, rare]
  );
  /** What still has to be filled in before a route from the Rare item means anything. */
  const rareGap = !rare ? null : rare.unread.length > 0 ? 'unread' : heldMods.length === 0 ? 'empty' : null;
  const rareSpec = useMemo(() => (rare && !rareGap ? toRareStart(rare.mods) : null), [rare, rareGap]);
  /** Everything wanted is already on the item, so there is no route to look for yet. */
  const nothingToMake = (magicSpec ?? rareSpec) !== null && chosen.length > 0 && toGet('P') + toGet('S') === 0;

  const closePicker = () => {
    setMagicSide(null);
    setResolving(null);
  };

  const moveTo = (id: string, lvl: number, nextRunes: readonly CraftingRuneId[] = runeIds) => {
    const nextBase = data.bases.find((b) => b.id === id)!;
    const nextResolved = resolveRunes(data, nextBase, nextRunes);
    const nextRuneIds = nextResolved.map((r) => r.id);
    const nextKinds = kindsFor(data, id, lvl, nextRuneIds);
    const nextProfile = profileOfBase(nextBase, nextResolved);
    const { kept, dropped } = carryPicks(picks, kinds, nextKinds, nextProfile);
    // On a Rare-only base, whatever the player filled in can only be on a Rare item.
    const toRare = rare ?? (isRareOnlyBase(id) ? plainRare(heldMods.map((h) => h.mod.id)) : null);
    const fit = toRare && fitRare(toRare.mods, nextKinds, nextProfile);
    const nextRare = fit && { mods: fit.kept, unread: toRare.unread };
    const { magic: nextMagic, dropped: magicDropped } = toRare
      ? { magic: null, dropped: fit!.lost.flatMap((x) => findOnRare(kinds, x.modId)?.kind ?? []) }
      : carryMagic(magic, kinds, nextKinds, nextProfile);
    const allDropped = [...dropped];
    for (const k of magicDropped) {
      if (!allDropped.some((d) => d.key === k.key)) allDropped.push(k);
    }
    setBaseId(id);
    // The prices were for the base being left.
    if (id !== baseId) setBasePrices({});
    setIlvl(lvl);
    setRunes(nextRuneIds);
    setPicks(withoutLost(kept, nextKinds, nextRare));
    if (id !== baseId) setNeed(ownNeed);
    setMagic(heldMagic(nextMagic));
    // An empty Rare item left over from a Rare-only base was never the player's choice.
    const untouched = nextRare?.mods.length === 0 && nextRare.unread.length === 0 && base !== null && isRareOnlyBase(base.id);
    setRare(untouched && !isRareOnlyBase(id) ? null : nextRare);
    closePicker();
    setNote(allDropped.length ? { code: 'affixesDropped', kinds: allDropped } : null);
  };
  const toggleRune = (id: CraftingRuneId) => {
    if (!base) return;
    const next = runeIds.includes(id)
      ? runeIds.filter((r) => r !== id)
      : runeIds.length < maxRuneSockets
      ? [...runeIds, id]
      : runeIds;
    if (next !== runeIds) moveTo(base.id, ilvl, next);
  };

  const magicRoleOf = (mod: ResolvedMod): MagicAffixRole | null => {
    const own = chosen.find((c) => c.held === mod);
    if (own) return missing.includes(own) ? { replaceWith: accepted(own.kind, own.pick.minReq).length } : null;
    if (chosen.some((c) => c.kind.pool && poolMatchesMod(c.kind, c.pick, mod))) return null;
    if (chosen.some((c) => mod.groups.some((g) => effectiveGroups(c.kind, c.pick).has(g)))) return 'blocker';
    return rare ? null : 'junk';
  };

  const clashText = (clash: Clash | null): string | null => {
    switch (clash?.code) {
      case 'sideFull': return m.sideFull(clash.side);
      case 'sameGroup': return m.sameGroup(clash.other.label[locale]);
      case 'tooMany': return m.tooMany(MAX_CANDIDATES);
      case 'oneAbyss': return m.oneAbyss;
      case 'oneEssence': return m.oneEssence;
      case 'oneBloodmark': return m.oneBloodmark;
      case undefined: return null;
    }
  };
  const blocked = (k: AffixKind): string | null => {
    const clash = clashText(clashWith(k, clashEntriesFor(k, chosen, picked), picking, 1));
    if (clash) return clash;
    if (k.source === 'abyss') {
      if (!mechs.desecration) return m.methodOff('desecration');
      if (offCurrencies.has(abyssBoneToggleId(profile.abyssBone.id))) return m.currencyOff(nameOf(profile.abyssBone));
    }
    if (k.source === 'essence') {
      if (!mechs.essences) return m.methodOff('essences');
      if (offCurrencies.has(essenceTierToggleId('perfect'))) return m.currencyOff(m.essenceTiers.perfect);
    }
    if (k.source === 'bloodmark') {
      if (!mechs.bloodmark) return m.methodOff('bloodmark');
      const vials = [...new Set(k.tiers.flatMap((t) => t.bloodvials ?? []))].map((v) => BLOODVIALS[v]);
      if (vials.every((v) => offCurrencies.has(markToggleId(v)))) return m.currencyOff(vials.map(nameOf).join(' / '));
    }
    return null;
  };
  const noteText = (n: PlanNote): string => {
    if (n.code === 'baseGone') return m.baseGone;
    if (n.code === 'affixesLost') return m.affixesLost(n.count);
    if (n.code === 'itemImported') return m.itemSkipped(n.skipped);
    if (n.code === 'itemRejected') return m.itemRejected[n.reason];
    if (n.code === 'itemLocked') return m.itemLocked[n.reason];
    return m.affixesDropped(n.kinds.map((k) => k.label[locale]));
  };
  const modName = (modId: string) => {
    const held = findOnRare(kinds, modId);
    return held ? held.kind.label[locale] : modId;
  };
  const nameIn =
    (targets: readonly AffixKind[], poolGroups?: RouteMap['poolGroups']) =>
    (i: number, variant?: 'sym' | 'extra' | 'extra2') => {
      const t = targets[i];
      if (t.pool && variant) {
        const g = poolGroups?.[i];
        const names = t.pool.id === 'any_attr' ? m.poolAttrShort : m.poolGroupName;
        if (g) {
          if (variant === 'sym') {
            if (t.pool.id === 'any_res' && g.sym.length === 3) return m.poolEleName;
            return g.sym.map((x) => names[x] ?? x).join('/');
          }
          const one = variant === 'extra' ? g.extra : g.extra2;
          if (one) return one === 'ChaosResistance' ? m.poolChaosName : (names[one] ?? one);
        }
        if (t.pool.id === 'any_res') {
          if (variant === 'sym') return m.poolEleName;
          if (variant === 'extra' || variant === 'extra2') return m.poolChaosName;
        }
      }
      return t.label[locale];
    };

  const effectivePrices = useMemo(
    () => (priceSnapshot ? toExaltedPriceBook(priceSnapshot) : null),
    [priceSnapshot]
  );
  const rates = priceSnapshot?.rates ?? { exalted: 1, chaos: 1 };
  const basePriceEx = priceSnapshot ? toExalted(basePrice, basePriceUnit, priceSnapshot.rates) : basePrice;
  const formatEx = useCallback(
    (ex: number) => `${formatPrice(fromExalted(ex, priceUnit, rates), m.numberFormat)} ${m.unitShort[priceUnit]}`,
    [priceUnit, rates, m]
  );
  const spend = (cost: number, uses: number) => m.costAndUses(formatEx(cost), times(uses, m));
  const betterLabel = ({ map, refined }: Solved) =>
    map.mode === 'cost'
      ? m.showBetterCost(formatEx(refined?.count?.steps ?? map.expectedCost))
      : m.showBetter(times(refined?.count?.steps ?? map.expectedSteps, m));
  const refreshPrices = useCallback((auto = false) => {
    const reqId = ++priceReqIdRef.current;
    setPriceStatus('loading');
    fetchPricesFromApi()
      .then((snap) => {
        if (priceReqIdRef.current !== reqId) return;
        saveCachedSnapshot(snap);
        const hold = auto && following.current;
        setHeldPrices(hold ? snap : null);
        if (!hold) setPriceSnapshot(snap);
        setPriceStatus('ready');
        const nextMode = priceFallbackFromRef.current;
        if (nextMode) {
          setPriceFallbackFrom(null);
          setPlanMode(nextMode);
        }
      })
      .catch(() => {
        if (priceReqIdRef.current !== reqId) return;
        setPriceStatus('error');
        if (!priceSnapshotRef.current) {
          const wanted = planModeRef.current !== 'steps' ? planModeRef.current : priceFallbackFromRef.current;
          if (wanted) {
            setPriceFallbackFrom(wanted);
            setPlanMode('steps');
          }
        }
      });
  }, []);
  useEffect(() => () => {
    priceReqIdRef.current++;
  }, []);
  useEffect(() => {
    if (mode !== 'cost') return;
    if (isSnapshotFresh(priceSnapshot) || autoFetchedRef.current) return;
    autoFetchedRef.current = true;
    refreshPrices(true);
  }, [mode, priceSnapshot, refreshPrices]);
  useEffect(() => {
    if (!heldPrices || inRoute) return;
    setPriceSnapshot(heldPrices);
    setHeldPrices(null);
  }, [heldPrices, inRoute]);
  const selectPlanMode = (next: PlanMode) => {
    if (next === 'steps') {
      setPriceFallbackFrom(null);
      setPlanMode('steps');
      return;
    }
    setPriceFallbackFrom(null);
    setPlanMode(next);
    if (!priceSnapshot && !heldPrices && priceStatus !== 'loading') {
      refreshPrices();
    }
  };
  const updateUnit = (next: PriceUnit) => {
    setPriceUnit(next);
    savePriceUnit(next);
  };

  const hash = useMemo(
    () =>
      planToHash(
        {
          base,
          ilvl,
          picks: ownPicks,
          need: ownNeed,
          mechs,
          disabled,
          orbTier,
          magic,
          rare,
          ...(runeIds.length ? { runes: runeIds } : {}),
          mode: priceFallbackFrom ?? planMode,
          ...(enteredPrice ? { basePrice: enteredPrice.price, basePriceUnit: enteredPrice.unit } : {}),
        },
        kinds
      ),
    [base, ilvl, ownPicks, mechs, disabled, orbTier, magic, rare, runeIds, planMode, priceFallbackFrom, enteredPrice, kinds, ownNeed]
  );
  const linkAt = (path: string) => `${location.origin}${path}${location.search}${hash}`;
  const link = linkAt(pathFor(locale));
  // Keep the address bar in step with the plan. Delayed because Safari limits how often history can change.
  const linkTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    linkTimer.current = setTimeout(() => history.replaceState(null, '', link), 300);
    return () => clearTimeout(linkTimer.current);
  }, [link]);
  const undo = () => {
    // A write still waiting could cancel the move back, or land on the entry it brings back.
    clearTimeout(linkTimer.current);
    history.replaceState(null, '', link);
    history.back();
  };

  // A game item pasted anywhere outside a text field becomes the new plan. Phones have no in-game clipboard to paste from.
  useEffect(() => {
    if (narrow) return;
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input:not([type=range]), textarea, [contenteditable]')) return;
      const result = importItem(data, e.clipboardData?.getData('text/plain') ?? '');
      if (!result) return;
      e.preventDefault();
      if ('rejected' in result) return setNote({ code: 'itemRejected', reason: result.rejected });
      history.replaceState(null, '', link);
      const { plan: goal, skipped, rare: item, locked } = result;
      const plan = item ? { ...goal, picks: [], rare: item } : goal;
      const next = planToHash({ ...plan, mode: priceFallbackFrom ?? planMode }, kindsFor(data, plan.base!.id, plan.ilvl, plan.runes));
      if (locked) return onGo(next, { code: 'itemLocked', reason: locked });
      onGo(next, item ? { code: 'itemImported', count: item.mods.length, skipped: [], unread: item.unread } : { code: 'itemImported', count: plan.picks.length, skipped });
    };
    addEventListener('paste', onPaste);
    return () => removeEventListener('paste', onPaste);
  }, [narrow, data, link, planMode, priceFallbackFrom, onGo]);

  const stopWorker = useCallback(() => {
    clearTimeout(deadlineRef.current);
    clearTimeout(idleTimerRef.current);
    workerRef.current?.terminate();
    workerRef.current = null;
    workerIdleRef.current = false;
  }, []);
  useEffect(() => () => {
    clearTimeout(debounceRef.current);
    stopWorker();
  }, [stopWorker]);

  const topologyKey = useMemo(
    () =>
      JSON.stringify([
        base?.id ?? '',
        ilvl,
        runeIds,
        chosen.map((c) => [c.kind.key, c.pick]),
        neededP,
        neededS,
        mechs,
        disabled,
        orbTier,
        magicSpec,
        rareSpec,
      ]),
    [base, ilvl, runeIds, chosen, neededP, neededS, mechs, disabled, orbTier, magicSpec, rareSpec]
  );

  // Re-solve on every change. Price edits and mode switches reuse an idle worker via RESOLVE.
  useEffect(() => {
    clearTimeout(debounceRef.current);
    clearTimeout(idleTimerRef.current);
    const gen = ++solveGenRef.current;
    leaveRoute();
    if (!base || chosen.length === 0 || nothingToMake || rareGap) {
      stopWorker();
      topologyKeyRef.current = null;
      setSolved(null);
      setSolve({ status: 'idle' });
      return;
    }
    if (mode === 'cost' && !priceSnapshot) {
      stopWorker();
      topologyKeyRef.current = null;
      setSolved(null);
      setSolve({ status: 'idle' });
      return;
    }
    if (!workerIdleRef.current || topologyKeyRef.current !== topologyKey) {
      stopWorker();
      topologyKeyRef.current = null;
    }
    setSolve({ status: 'busy' });
    debounceRef.current = setTimeout(() => {
      if (solveGenRef.current !== gen) return;
      const canReuse =
        workerRef.current !== null &&
        workerIdleRef.current &&
        topologyKeyRef.current === topologyKey;
      const fail = (error: ErrorDetail) => {
        if (solveGenRef.current !== gen) return;
        stopWorker();
        topologyKeyRef.current = null;
        leaveRoute();
        setSolved(null);
        setSolve({ status: 'error', error });
      };
      if (!canReuse) {
        stopWorker();
        workerRef.current = new Worker(new URL('./solver/solver.worker.ts', import.meta.url), { type: 'module' });
      }
      const worker = workerRef.current!;
      let hasDraft = false;
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        if (solveGenRef.current !== gen) return;
        // Not for STARTS: it can come from the last solve, or while the first route is being improved.
        if (e.data.type === 'SOLVED' || e.data.type === 'DRAFT_KEPT') clearTimeout(deadlineRef.current);
        if (e.data.type === 'ERROR') fail(e.data.error);
        if (e.data.type === 'SOLVED') {
          const { route: map, skippedWhittling, improving } = e.data;
          const next: Solved = { map, targets: targetsRef.current, refined: null, skippedWhittling, improving, better: null, starts: [] };
          if (hasDraft && following.current) {
            // Do not take away the steps the player is in the middle of.
            setSolved((s) => s && { ...s, improving: false, better: next });
          } else {
            leaveRoute();
            setSolved(next);
            setShown({});
          }
          setSolve({ status: 'done' });
          // The route is there; if improving it or sharpening its count goes wrong, it simply stays as it is.
          const settle = () => {
            if (solveGenRef.current !== gen) return;
            stopWorker();
            setSolved((s) => s && updateLatest(s, { improving: false, refined: NOT_REFINED }));
          };
          worker.onerror = settle;
          hasDraft = improving;
          if (improving) deadlineRef.current = setTimeout(settle, IMPROVE_TIMEOUT_MS);
        }
        if (e.data.type === 'DRAFT_KEPT') setSolved((s) => s && updateLatest(s, { improving: false }));
        if (e.data.type === 'STARTS') {
          const { starts } = e.data;
          setSolved((s) => s && updateLatest(s, { starts }));
        }
        if (e.data.type === 'REFINED') {
          const refined = e.data;
          setSolved((s) => s && updateLatest(s, { refined }));
          workerIdleRef.current = true;
          clearTimeout(idleTimerRef.current);
          idleTimerRef.current = setTimeout(() => stopWorker(), WORKER_IDLE_MS);
        }
      };
      worker.onerror = () => fail({ code: 'workerCrashed' });
      workerIdleRef.current = false;
      topologyKeyRef.current = topologyKey;
      targetsRef.current = chosen.map((c) => c.kind);
      const hasSpare = neededP < offeredP || neededS < offeredS;
      const timeout = rareSpec || hasSpare ? LONG_TIMEOUT_MS : SOLVE_TIMEOUT_MS;
      clearTimeout(deadlineRef.current);
      deadlineRef.current = setTimeout(() => fail({ code: 'solveTimedOut', seconds: timeout / 1000 }), timeout);
      const goal: CraftingGoal = {
        id: 'custom',
        title: base.name,
        description: '',
        baseId: base.id,
        ilvl,
        targets: chosen.map((c) => toTarget(c.kind, c.pick)),
        ...(hasSpare ? { need: { P: neededP, S: neededS } } : {}),
        enabledMechanisms: mechs,
        ...(disabled ? { disabledCurrencies: disabled } : {}),
        restartPenalty: 0,
        maxOrbTier: orbTier,
        ...(magicSpec ? { magicStart: magicSpec } : {}),
        ...(rareSpec ? { rareStart: rareSpec } : {}),
        ...(runeIds.length ? { runes: runeIds } : {}),
        ...(planMode !== 'steps' && priceSnapshot ? { costModel: costModelFor(planMode, priceSnapshot, basePriceEx) } : {}),
      };
      const request: WorkerRequest = canReuse
        ? { type: 'RESOLVE', goal }
        : { type: 'SOLVE', dataset: data, goal, overlay: DEFAULT_COMMUNITY_OVERLAY };
      worker.postMessage(request);
    }, 250);
  }, [data, base, ilvl, runeIds, chosen, neededP, neededS, offeredP, offeredS, mechs, disabled, orbTier, magicSpec, rareSpec, rareGap, nothingToMake, topologyKey, planMode, mode, priceSnapshot, basePriceEx, stopWorker, leaveRoute]);

  useLayoutEffect(draw);
  useEffect(() => {
    if (!world.current) return;
    const ro = new ResizeObserver(draw);
    ro.observe(world.current);
    for (const child of world.current.children) ro.observe(child);
    return () => ro.disconnect();
  }, [draw, world]);
  // Before the first paint, so neither a page load nor a reset, a paste or Back shows the canvas in its corner.
  useLayoutEffect(() => {
    if (narrow) return;
    focus(document.getElementById('hero'), { ...HOME, instant: true });
    // The panel that starts open can need a nudge too. Done here, the effect below finds nothing left to move.
    reveal(document.querySelector('.choices .panel'), true);
  }, [focus, reveal, narrow]);

  const better = solved?.better ?? null;
  const showBetter = useCallback(() => {
    leaveRoute();
    setShown({});
    setSolved((s) => s?.better ?? s);
  }, [leaveRoute]);
  // Once the player stops following the first route, nothing holds the better one back.
  useEffect(() => {
    if (better && !inRoute) showBetter();
  }, [better, inRoute, showBetter]);

  const whittling = nameOf(CURRENCY_TOGGLE_BY_ID.get('omen_whittling')!);
  const active = trail[trail.length - 1] ?? null;
  const goTo = (id: string, from?: string) => setTrail((t) => (t.length === 0 && from ? [from, id] : [...t, id]));
  useEffect(() => {
    if (active) focus(document.getElementById(`s-${active}`));
  }, [active, trail.length, focus]);

  const focusPathStep = (index: number) =>
    focus(document.getElementById(`path-${index}`), { z: 0.75, fx: 0.5, top: 60 });
  /** The step to bring into view once it is on the page. */
  const pathStepDue = useRef<number | null>(null);
  useEffect(() => {
    if (pathStepDue.current !== null) focusPathStep(pathStepDue.current);
    pathStepDue.current = null;
  }, [path]);
  /** The step on the path that `o` goes back to, or null when it goes on. `index` is where it happened. */
  const pathStepOf = (o: RouteOutcome, index: number): number | null => {
    if (o.kind === 'repeat') return index;
    if (o.kind === 'restart') return 0;
    const at = path.findIndex((p) => p.situation.id === o.nextSituationId);
    return o.kind === 'next' && at >= 0 && at <= index ? at : null;
  };
  const pickOnPath = (o: RouteOutcome, index: number) => {
    const back = pathStepOf(o, index);
    if (back !== null) return focusPathStep(back);
    const { situation, chosen } = path[index];
    if (chosen?.id === o.id) return focusPathStep(index + 1);
    pathStepDue.current = index + 1;
    setPathPicks({ ...pathPicks, [situation.id]: o.id });
  };
  const switchView = (next: RouteView) => {
    saveRouteView(next);
    leaveRoute();
    setRouteView(next);
  };

  useEffect(() => {
    if (open) reveal(document.querySelector('.choices .panel'));
  }, [open, baseId, reveal]);
  useEffect(() => {
    if (magicSide) reveal(document.querySelector('#hero .magic-picker'));
  }, [magicSide, reveal]);

  const toggle = (o: Open) => setOpen((x) => (x === o ? null : o));
  const classBases = data.bases
    .filter((b) => b.itemClass === itemClass)
    .sort((a, b) => requiredLevelOf(b) - requiredLevelOf(a) || b.dropLevel - a.dropLevel || a.name.localeCompare(b.name));
  const presentArchetypes = classProfile?.hasDefenceFilter
    ? DEFENCE_ORDER.filter((a) => classBases.some((b) => b.defenceArchetype === a))
    : [];

  // The full list and the short one shown first; which bases are short-listed depends on the class.
  let fullBases = classBases;
  let briefBases: readonly WeaponBase[];
  if (classProfile?.hasDefenceFilter && defFilter !== 'all') {
    fullBases = classBases.filter((b) => b.defenceArchetype === defFilter);
    briefBases = fullBases;
  } else if (classProfile?.hasDefenceFilter) {
    briefBases = presentArchetypes.flatMap((arch) => classBases.filter((b) => b.defenceArchetype === arch).slice(0, 2));
  } else {
    const limit = itemClass === 'Amulet' || itemClass === 'Ring' ? 12 : 9;
    briefBases = classBases.length <= 15 ? classBases : classBases.slice(0, limit);
  }
  const shownBases = allBases ? fullBases : briefBases;
  const unit = classProfile?.unitZh ?? '';
  const toggleBaseLabel = classProfile && fullBases.length > briefBases.length ? (allBases ? m.showTopBases : m.showAllBases(fullBases.length, unit)) : null;

  const macroClasses = data.weaponClasses.filter(
    (c) => getItemProfile(c).macro === macro && data.bases.some((b) => b.itemClass === c)
  );
  /** Why the item class cannot use a method. */
  const unusable: Partial<Record<MechanismId, string>> = {
    ...(!profile.allowEssences && { essences: m.noEssenceOnJewels }),
    ...(!profile.allowBloodmark && {
      bloodmark: profile.macro === 'jewel' ? m.noBloodmarkOnJewels : m.noBloodmarkOnItem,
    }),
  };
  const lockFor = (item: CurrencyToggleItem): string | undefined =>
    item.id === 'transmute' && profile.minRarity === 1
      ? m.noTransmuteOnJewels
      : item.group === 'orbs'
        ? undefined
        : unusable[item.group];
  const off = OPTIONAL_MECHANISMS.filter((k) => !mechs[k] && !unusable[k]);
  const toggleOneCurrency = (id: string) => {
    const next = new Set(offCurrencies);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOffCurrencies(next);
  };
  const toggleManyCurrencies = (items: readonly CurrencyToggleItem[]) => {
    const usableItems = items.filter((i) => !lockFor(i));
    if (usableItems.length === 0) return;
    const allOn = usableItems.every((i) => !offCurrencies.has(i.id));
    const next = new Set(offCurrencies);
    for (const i of usableItems) {
      if (allOn) next.add(i.id);
      else next.delete(i.id);
    }
    setOffCurrencies(next);
  };
  const countOn = (items: readonly CurrencyToggleItem[]) => items.filter((i) => !lockFor(i) && !offCurrencies.has(i.id)).length;
  const toggleLabel = (item: CurrencyToggleItem) => (item.essenceTier ? m.essenceTiers[item.essenceTier] : nameOf(item));
  const limitsSummary = (() => {
    if (offCurrencies.size === 0) return m.everythingAllowed;
    if (!disabled) return off.length ? m.without(off) : m.everythingAllowed;
    const names = [...offCurrencies]
      .map((id) => CURRENCY_TOGGLE_BY_ID.get(id))
      .filter((item): item is CurrencyToggleItem => !!item && !lockFor(item));
    if (names.length === 0) return m.everythingAllowed;
    if (names.length <= 2) return m.withoutItems(names.map(toggleLabel));
    return m.disabledCount(names.length);
  })();
  const renderChip = (item: CurrencyToggleItem, whyLocked?: string) => (
    <button
      key={item.id}
      type="button"
      className="cur-chip"
      disabled={!!whyLocked}
      title={whyLocked ?? toggleLabel(item)}
      aria-pressed={whyLocked ? false : !offCurrencies.has(item.id)}
      onClick={() => toggleOneCurrency(item.id)}
    >
      <Img path={item.iconPath} />
      <span>{toggleLabel(item)}</span>
    </button>
  );
  const renderGroupHead = (title: string, items: readonly CurrencyToggleItem[], whyLocked?: string) => {
    const usableItems = items.filter((i) => !lockFor(i));
    const on = whyLocked ? 0 : countOn(items);
    const partial = on > 0 && on < usableItems.length;
    return (
      <div className="lim-head">
        <span className="lim-title">
          {title}
          <span className={`lim-count ${partial ? 'partial' : ''}`}>{on}/{items.length}</span>
          {whyLocked && <small>{whyLocked}</small>}
        </span>
        <button
          type="button"
          className="lim-all"
          disabled={!!whyLocked || usableItems.length === 0}
          onClick={() => toggleManyCurrencies(items)}
        >
          {usableItems.length > 0 && on === usableItems.length ? m.turnAllOff : m.turnAllOn}
        </button>
      </div>
    );
  };

  const sideBranch = (side: AffixSide) => {
    const maxSide = profile.rareLimits[side];
    const mine = chosen.filter((c) => c.kind.side === side);
    const used = usedSlots(mine);
    const hasAutoKept = !rare && mine.some((c) => !picked.some((p) => p.kind === c.kind));
    const maxPicks = Math.min(picking.rareLimits[side], MAX_CANDIDATES - offered[side === 'P' ? 'S' : 'P']);
    const isPicking = open === side && base && (used < maxPicks || hasAutoKept);
    const most = Math.min(used, maxSide);
    return (
      <Branch
        node={
          <button className="n tile small" aria-expanded={open === side} disabled={!base} onClick={() => toggle(side)}>
            <span className={side === 'P' ? 'pre' : 'suf'}>{m.side[side]}</span>
            <small>{!base ? m.pickBaseFirst : needed[side] < used ? m.anyOf(needed[side], used) : `${used} / ${maxSide}`}</small>
          </button>
        }
      >
        {(mine.length > 0 || isPicking) && (
          <>
            {used > 1 && most > 1 && (
              <Branch
                node={
                  <div className="n need">
                    <div className="tiers" role="group" aria-label={m.needCount(side)}>
                      <span>{m.needCount(side)}</span>
                      {Array.from({ length: most }, (_, i) => i + 1).map((n) => (
                        <button key={n} type="button" aria-pressed={needed[side] === n} onClick={() => setNeed({ ...need, [side]: n === most ? undefined : n })}>
                          {n}
                        </button>
                      ))}
                    </div>
                    <p>{needed[side] < used ? m.needAny(needed[side], used) : used === maxSide ? m.needAllFull(maxSide) : m.needAll}</p>
                  </div>
                }
              />
            )}
            {mine.map(({ kind, pick, held }) => {
              const explicitChaos = kind.pool?.extraGroup
                ? picked.find((c) => c.kind !== kind && c.kind.groups.has(kind.pool!.extraGroup!))
                : undefined;
              const poolInfo = kind.pool
                ? {
                    maxCount: Math.min(
                      maxSide,
                      kind.pool.symGroups.length + (pick.includeChaos && kind.pool.extraTiers.length > 0 ? 1 : 0),
                      availablePoolSlots(kind, pick, chosen, picked, maxPicks)
                    ),
                    heldCount: poolHeldCount(kind, pick),
                    chaosBlockedReason: explicitChaos ? m.sameGroup(explicitChaos.kind.label[locale]) : null,
                  }
                : undefined;
              return (
                <Branch
                  key={kind.key}
                  node={
                    <Picked
                      kind={kind}
                      pick={pick}
                      itemClass={base!.itemClass}
                      held={held}
                      follows={held !== null && !rare}
                      pool={poolInfo}
                      disabledEssenceTiers={disabledEssenceTiers}
                      onTier={(minReq) => {
                        const others = picks.filter((p) => p.key !== kind.key);
                        // Back at the tier on the item, the target follows the item again.
                        if (held && !rare) setPicks([...others, { key: kind.key, minReq, ...(minReq === held.requiredLevel ? { via: 'follows' as const } : {}) }]);
                        else setPicks(picks.map((p) => (p.key === kind.key ? { ...p, minReq } : p)));
                      }}
                      onPick={(next) => {
                        const maxC = kind.pool
                          ? Math.min(
                              maxSide,
                              kind.pool.symGroups.length + (next.includeChaos && kind.pool.extraTiers.length > 0 ? 1 : 0),
                              availablePoolSlots(kind, next, chosen, picked, maxPicks)
                            )
                          : 1;
                        const changed = { ...next, count: Math.min(next.count ?? 1, maxC) };
                        setPicks(withoutAbsorbed(picks, kinds, kind, changed).map((p) => (p.key === kind.key ? changed : p)));
                      }}
                      onRemove={() => removePick(kind.key)}
                    />
                  }
                />
              );
            })}
            {isPicking && (
              <Branch
                node={
                  <AffixPicker
                    kinds={kinds}
                    side={side}
                    chosen={chosen.map((c) => c.kind)}
                    blocked={blocked}
                    itemClass={base.itemClass}
                    runes={resolvedRunes}
                    disabledEssenceTiers={disabledEssenceTiers}
                    onAdd={(k) => {
                      const next: Pick = k.pool ? { key: k.key, minReq: defaultMinReq(k), count: 1 } : { key: k.key, minReq: defaultMinReq(k) };
                      setPicks([...(k.pool ? withoutAbsorbed(picks, kinds, k, next) : picks), next]);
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

  const refinedOwn: RefinedCount | null = solved?.refined?.count ?? null;
  const ownSteps = (r: RouteMap) => refinedOwn?.steps ?? (r.mode === 'cost' ? r.expectedCost : r.expectedSteps);

  const status =
    solve.status === 'busy'
      ? m.solving
      : solve.status === 'error'
        ? m.unsolvable
        : route
          ? route.mode === 'cost'
            ? m.averageCost(formatEx(ownSteps(route)))
            : m.averageUses(times(ownSteps(route), m))
          : '';

  // A Magic start needs at least one usable Magic slot whose side can roll modifiers.
  const canStartMagic =
    canStartFromMagic(profile) &&
    (['P', 'S'] as const).some((side) => profile.magicLimits[side] > 0 && kinds.some((k) => k.source === 'roll' && k.side === side));
  const heldLimits = rare ? profile.rareLimits : profile.magicLimits;
  const heldKinds = rare ? kinds.filter((k) => !k.pool) : kinds.filter((k) => !k.pool && k.source === 'roll');
  const heldBlocked = (k: AffixKind) => {
    const clash = clashWith(k, heldMods.map((h) => h.kind), profile);
    return rare || clash?.code === 'sameGroup' ? clashText(clash) : null;
  };
  /** Rarity of the player's own item, or null for a fresh base. */
  const ownRarity = rare ? 2 : magic ? 1 : null;
  /** No route can bring such a modifier back, so the item must not go wrong. */
  const keepsHeldOnly = chosen.some((c) => isHeldOnly(c.kind));
  const startRare = () => {
    setRare(plainRare(heldMods.map((h) => h.mod.id)));
    setMagic(null);
    closePicker();
  };
  const startFresh = () => {
    setPicks(withoutLost(picks, kinds, null));
    setRare(null);
    closePicker();
  };
  /** Same modifiers as the Rare item, made from a fresh base. */
  const remake = () => {
    const wanted = heldMods.filter((h) => !isHeldOnly(h.kind));
    setPicks(wanted.map((h) => picks.find((p) => p.key === h.kind.key) ?? { key: h.kind.key, minReq: h.mod.requiredLevel }));
    setNeed({});
    setRare(null);
    setNote(null);
    closePicker();
  };
  const skipUnread = (index: number) => {
    if (!rare) return;
    setRare({ ...rare, unread: rare.unread.filter((_, i) => i !== index) });
    // The lines after it move up, so an open picker would answer for the wrong one.
    closePicker();
  };
  const rareControls = ({ kind, mod }: Held) => {
    const x = rare?.mods.find((y) => y.modId === mod.id);
    if (!rare || !x) return undefined;
    return {
      kept: chosen.some((c) => c.kind === kind),
      why: clashText(clashWith(kind, chosen, picking)),
      source: x.source,
      taken: (s: typeof x.source) => sourceTaken(rare.mods, kinds, mod.id, s),
      onKeep: (keep: boolean) => {
        const others = picks.filter((p) => p.key !== kind.key);
        setPicks(keep ? [...others, { key: kind.key, minReq: mod.requiredLevel, via: 'ticked' }] : others);
      },
      onSource: (s: typeof x.source) => setRare({ ...rare, mods: withSource(rare.mods, kinds, mod.id, s) }),
    };
  };
  const closeMagicPicker = () => {
    closePicker();
    hero.current?.focus({ preventScroll: true });
  };
  const addMagicMod = (modId: string) => {
    const held = rare && findOnRare(kinds, modId);
    if (held) {
      setPicks(picksAfterAdding(picks, held.kind, 'rare'));
      return setRare({ mods: addRareMod(rare.mods, kinds, held), unread: rare.unread.filter((_, i) => i !== resolving) });
    }
    const added = findHeldById(kinds, modId);
    if (added) setPicks(picksAfterAdding(picks, added.kind, 'magic'));
    const ids = magic?.modIds ?? [];
    setMagic(heldMagic({ modIds: [...ids, modId] }));
  };
  const replaceMagicMod = (oldModId: string, newModId: string) => {
    if (rare) {
      const [from, to] = [findOnRare(kinds, oldModId), findOnRare(kinds, newModId)];
      // Ticked at the tier it has, so it follows a correction of that tier.
      setPicks(picks.map((p) => (from && to && p.via === 'ticked' && p.key === from.kind.key && p.minReq === from.mod.requiredLevel ? { ...p, minReq: to.mod.requiredLevel } : p)));
      return setRare({ ...rare, mods: rare.mods.map((x) => (x.modId === oldModId ? { ...x, modId: newModId } : x)) });
    }
    const ids = magic?.modIds ?? [];
    setMagic(heldMagic({ modIds: ids.map((id) => (id === oldModId ? newModId : id)) }));
  };
  const removeMagicMod = (modId: string) => {
    if (rare) {
      const next = { ...rare, mods: rare.mods.filter((x) => x.modId !== modId) };
      const removed = findOnRare(kinds, modId);
      if (removed) setPicks(picksAfterRemoving(picks, kinds, removed.kind, next));
      return setRare(next);
    }
    const ids = magic?.modIds ?? [];
    setMagic(heldMagic({ modIds: ids.filter((id) => id !== modId) }));
  };
  /** Carry on with one of the listed half-made items as the player's own. */
  const startWith = ({ rarity, modIds }: StartValue) => {
    setRare(rarity === 2 ? plainRare(modIds) : null);
    setMagic(rarity === 1 ? { modIds } : null);
    setPicks(modIds.reduce((list, id) => {
      const held = findHeldById(kinds, id);
      return held ? picksAfterAdding(list, held.kind, rarity === 1 ? 'magic' : 'rare') : list;
    }, picks));
    setNote(null);
    closePicker();
    hero.current?.focus({ preventScroll: !narrow });
  };
  const askPrice = () => {
    setOpen('mode');
    requestAnimationFrame(() => document.getElementById('base-price-input')?.focus({ preventScroll: !narrow }));
  };
  const startSit = route?.startSituationId ?? route?.steps[0]?.situations[0]?.id ?? null;

  const solvedSummary = (r: RouteMap): string => {
    const runeNote =
      r.runes?.length && r.bases > 1e-6
        ? r.mode === 'cost'
          ? m.costNoteRune
          : m.runeSummary(r.runes.map(nameOf), times(r.bases, m))
        : '';
    const spares = r.bases > 1e-6 ? times(r.bases, m) : null;
    if (r.mode === 'cost') {
      const cost = spend(ownSteps(r), r.expectedSteps);
      return (r.ownRarity ? m.solvedCostOwn(r.ownRarity, cost, spares, profile.unitZh) : m.solvedCost(cost, times(r.bases, m), profile.unitZh, r.baseRarity)) + runeNote;
    }
    const uses = times(ownSteps(r), m);
    return (r.ownRarity ? m.solvedOwn(r.ownRarity, uses, spares, profile.unitZh) : m.solved(uses, times(r.bases, m), profile.unitZh, r.baseRarity)) + runeNote;
  };

  /** What both views of the route need to word it. */
  const routeWords = {
    name: nameIn(solved?.targets ?? [], solved?.map.poolGroups),
    modName,
    restartTo: route?.startSituationId ?? null,
    restartText: route?.ownRarity ? m.nextOwn[route.ownRarity] : route?.baseRarity === 1 ? m.nextMagicBase : m.nextBase,
    formatRemaining: route?.mode === 'cost' ? formatEx : undefined,
  };

  const syncDate = isoDateOf(data.generatedAt);
  const versionText = data.gameVersion
    ? m.dataVersion(data.gameVersion)
    : syncDate
      ? m.dataSyncedOn(syncDate)
      : null;
  const versionLink = versionText ? (
    <a
      className="data-ver"
      href={`${faqPathFor(locale)}#data`}
      title={m.dataVersionTitle}
      onClick={() => rememberPlan(hash)}
    >
      {versionText}
    </a>
  ) : null;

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
          onGo('', null);
        }}
        onUndo={undo}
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
                      {presentArchetypes.length > 0 && (
                        <div className="tools" role="tablist" aria-label={m.defenceTypes}>
                          {(['all', ...presentArchetypes] as const).map((arch) => (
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
                              {arch === 'all' ? m.all : m.defences[arch]}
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
                  {m.limits}<small>{limitsSummary}</small>
                </button>
              }
            >
              {open === 'limits' && (
                <Branch
                  node={
                    <div className="n panel limits">
                      {CURRENCY_GROUP_ORDER.map((group) => {
                        const items = CURRENCY_ITEMS_BY_GROUP[group];
                        const whyLocked = group === 'orbs' ? undefined : unusable[group];
                        return (
                          <div key={group} className="lim-sec">
                            {renderGroupHead(m.currencyGroups[group], items, whyLocked)}
                            <div className="cur-grid">
                              {items.map((item) => renderChip(item, lockFor(item)))}
                            </div>
                          </div>
                        );
                      })}
                      <div className="limits-foot">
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
                      </div>
                    </div>
                  }
                />
              )}
            </Branch>
            <Branch
              node={
                <button className="n tile small" aria-expanded={open === 'mode'} onClick={() => toggle('mode')}>
                  {m.modes[planMode]}
                  <small>
                    {mode === 'cost'
                      ? priceSnapshot
                        ? `${m.unitShort[priceUnit]} · ${priceSnapshot.league}`
                        : priceStatus === 'loading'
                          ? m.priceLoading
                          : m.unitShort[priceUnit]
                      : m.modePriceBlindShort}
                  </small>
                </button>
              }
            >
              {open === 'mode' && (
                <Branch
                  node={
                    <div className="n panel mode-panel">
                      <div className="tools" role="group" aria-label={m.modeAndPrices}>
                        {PLAN_MODES.map((next) => (
                          <button key={next} type="button" className="chip" aria-pressed={planMode === next} onClick={() => selectPlanMode(next)}>
                            {m.modes[next]}
                          </button>
                        ))}
                      </div>
                      <small>{planMode === 'steps' ? m.modeNoteSteps : m.modeNote(planMode, DIVINE_PER_HOUR[planMode])}</small>
                      {priceFallbackFrom !== null && (
                        <p className="bad price-err">
                          {m.priceFallbackNotice}{' '}
                          <button type="button" className="lim-all" disabled={priceStatus === 'loading'} onClick={() => refreshPrices()}>
                            {priceStatus === 'loading' ? m.priceLoading : m.retryPrices}
                          </button>
                        </p>
                      )}
                      {mode === 'cost' && (
                        <>
                          <div className="tools" role="group" aria-label={m.displayUnit}>
                            <span>{m.displayUnit}</span>
                            {PRICE_UNITS.map((u) => (
                              <button key={u} type="button" className="chip" aria-pressed={priceUnit === u} onClick={() => updateUnit(u)}>
                                {m.unitLabels[u]} ({m.unitShort[u]})
                              </button>
                            ))}
                          </div>
                          {base && !isRareOnlyBase(base.id) && !keepsHeldOnly && (
                            <div className="base-price">
                              <label htmlFor="base-price-input">
                                {m.basePrice(ownRarity ? m.sameItem[ownRarity] : profile.minRarity === 1 ? m.blueBase : m.whiteBase)}
                              </label>
                              <PriceInput key={`${base.id} ${startKey}`} id="base-price-input" value={basePrice} onChange={(price) => setBasePrice({ price })} />
                              <select
                                aria-label={m.basePriceUnit}
                                value={basePriceUnit}
                                onChange={(e) => setBasePrice({ unit: e.target.value as PriceUnit })}
                              >
                                {PRICE_UNITS.map((u) => (
                                  <option key={u} value={u}>
                                    {m.unitLabels[u]} ({m.unitShort[u]})
                                  </option>
                                ))}
                              </select>
                              <small>{ownRarity ? m.ownPriceNote : m.basePriceNote}</small>
                            </div>
                          )}
                          <div className="price-bar">
                            <small>
                              {priceSnapshot
                                ? m.priceRateNote(
                                    priceSnapshot.league,
                                    formatPrice(priceSnapshot.rates.exalted, m.numberFormat),
                                    formatPrice(priceSnapshot.rates.chaos, m.numberFormat)
                                  )
                                : m.priceSource}
                            </small>
                            <div className="tools">
                              <button type="button" className="lim-all" disabled={priceStatus === 'loading'} onClick={() => refreshPrices()}>
                                {priceStatus === 'loading' ? m.priceLoading : m.refreshPrices}
                              </button>
                            </div>
                          </div>
                          {priceStatus === 'error' && <p className="bad price-err">{m.priceError}</p>}
                        </>
                      )}
                    </div>
                  }
                />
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
            <div className={`n hero ${base ? 'item' : ''} ${rare ? 'rare-item' : magic ? 'magic' : ''}`} id="hero" ref={hero} tabIndex={-1}>
              {base ? (
                <>
                  <header>
                    <h1>{nameOf(base)}</h1>
                    <span>{m.itemState(rare ? m.rarity[2] : magic ? m.rarity[1] : profile.minRarity === 1 ? m.startMagicBase : m.startWhite, ilvl)}</span>
                  </header>
                  <div className="now">
                    <Img path={base.iconPath} className="weapon" />
                    <div>
                      {isRareOnlyBase(base.id) ? (
                        <small>{m.rareOnlyBase}</small>
                      ) : (
                        <div className="tools" role="group" aria-label={m.startFrom}>
                          <button className="chip" aria-pressed={!rare} onClick={() => rare && startFresh()}>{m.startFresh(profile.minRarity)}</button>
                          <button className="chip" aria-pressed={!!rare} onClick={() => rare || startRare()}>{m.rarity[2]}</button>
                          {!rare && <small>{m.haveRare}</small>}
                        </div>
                      )}
                      {applicableRunes.length > 0 && maxRuneSockets > 0 && (
                        <div className="rune-sec">
                          <h2>
                            {m.runes}
                            <small>{m.runeSockets(runeIds.length, maxRuneSockets)}</small>
                          </h2>
                          <div className="tools" role="group" aria-label={m.runes}>
                            {applicableRunes.map((r) => {
                              const activeRune = runeIds.includes(r.id);
                              const full = !activeRune && runeIds.length >= maxRuneSockets;
                              const effect = locale === 'zh' ? r.effectZh : r.effectEn;
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  className="cur-chip rune-chip"
                                  aria-pressed={activeRune}
                                  disabled={full}
                                  title={full ? m.runeSocketsFull(maxRuneSockets) : `${nameOf(r)} (${effect})`}
                                  onClick={() => toggleRune(r.id)}
                                >
                                  <Img path={r.iconPath} />
                                  <span>{nameOf(r)}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    {(rare || canStartMagic) && (
                      <>
                        <h2>{m.heldMods}</h2>
                        {rare?.unread.map((line, i) => (
                          <div key={i} className="unread">
                            <button className="x" onClick={() => skipUnread(i)} aria-label={m.notAModifier} title={m.notAModifier}>✕</button>
                            <span>{m.unread(line)}</span>
                            <div className="tools">
                              {(['P', 'S'] as const).map((side) => (
                                <button
                                  key={side}
                                  className="chip"
                                  disabled={heldBySide(side).length >= heldLimits[side]}
                                  aria-expanded={resolving === i && magicSide === side}
                                  onClick={() => {
                                    setResolving(i);
                                    setMagicSide(side);
                                  }}
                                >
                                  {m.pickAs(side)}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        {(['P', 'S'] as const).map((side) => {
                          const sideHeld = heldBySide(side);
                          const openSlots = Math.max(0, heldLimits[side] - sideHeld.length);
                          return (
                            <div key={side}>
                              {sideHeld.map((held) => (
                                <HeldMod
                                  key={held.mod.id}
                                  side={side}
                                  kind={held.kind}
                                  mod={held.mod}
                                  role={magicRoleOf(held.mod)}
                                  rare={rareControls(held)}
                                  onTier={(modId) => replaceMagicMod(held.mod.id, modId)}
                                  onRemove={() => {
                                    removeMagicMod(held.mod.id);
                                    closeMagicPicker();
                                  }}
                                />
                              ))}
                              {Array.from({ length: openSlots }, (_, idx) => (
                                <button
                                  key={`${side}-slot-${idx}`}
                                  className="slot"
                                  aria-expanded={magicSide === side && resolving === null}
                                  onClick={() => {
                                    setResolving(null);
                                    setMagicSide(magicSide === side && resolving === null ? null : side);
                                  }}
                                >
                                  <SideTag side={side} />
                                  {m.heldNone}
                                </button>
                              ))}
                            </div>
                          );
                        })}
                        {rare && <small>{m.heldHintRare}</small>}
                        {!magic && !rare && <small>{profile.minRarity === 1 ? m.heldHintMagicBase : m.heldHint}</small>}
                        {ownRarity && !keepsHeldOnly && !isRareOnlyBase(base.id) && <small>{m.restartsFromHeld(mode === 'cost' ? formatEx(basePriceEx) : null)}</small>}
                        {rare && !isRareOnlyBase(base.id) && heldMods.length > 0 && (
                          <button className="chip" onClick={remake}>{m.makeFromFresh(profile.minRarity)}</button>
                        )}
                      </>
                    )}
                    </div>
                  </div>
                  {magicSide && (
                    <HeldAffixPicker
                      key={magicSide}
                      kinds={heldKinds}
                      side={magicSide}
                      title={rare ? m.askHeldRare(magicSide) : m.askHeldMod(magicSide)}
                      targets={chosen.map((c) => c.kind)}
                      blocked={heldBlocked}
                      onPick={(k) => {
                        const modId = k.tiers[0].id;
                        addMagicMod(modId);
                        setNote(null);
                        if (resolving !== null) return closeMagicPicker();
                        const sideCountAfter = heldBySide(magicSide).length + 1;
                        const otherSide: AffixSide = magicSide === 'P' ? 'S' : 'P';
                        const otherOpen = heldBySide(otherSide).length < heldLimits[otherSide];
                        if (sideCountAfter < heldLimits[magicSide]) return;
                        if (otherOpen) setMagicSide(otherSide);
                        else closeMagicPicker();
                      }}
                      onClose={closeMagicPicker}
                    />
                  )}
                </>
              ) : (
                <>
                  <div className="weapon none">
                    {!narrow && <><kbd>{PASTE_KEYS}</kbd><b>{m.pasteItem}</b><small>{m.copyFirst}</small></>}
                  </div>
                  <h1>{m.askItem}</h1>
                  <p>{m.intro}</p>
                </>
              )}
              <div className="want">
                {base && rareGap === 'unread' && <p className="bad">{m.askUnread(rare!.unread.length)}</p>}
                {base && rareGap === 'empty' && <p>{m.askRareMods}</p>}
                {base && !rareGap && chosen.length === 0 && <p>{rare ? m.askKeep : m.askAffixes}</p>}
                {missing.length > 0 && (
                  <>
                    <h2>{chosen.length > missing.length ? m.addMods : m.wantMods}</h2>
                    <ul>
                      {(['P', 'S'] as const).map((side) => toGet(side) > 0 && (
                        <Fragment key={side}>
                          {needed[side] < offered[side] && <li className="any">{m.anyOfThese(side, toGet(side))}</li>}
                          {missing.filter((c) => c.kind.side === side).map(({ kind, pick }) => (
                            <li key={kind.key}>
                              <SideTag side={kind.side} />
                              {kind.label[locale]}{kind.pool ? ` ×${slotsOf(pick)}` : ''}
                            </li>
                          ))}
                        </Fragment>
                      ))}
                    </ul>
                  </>
                )}
                <p role="status" className={solve.status === 'error' || (mode === 'cost' && !effectivePrices && priceStatus === 'error') ? 'bad' : ''}>
                  {nothingToMake && m.askMoreMods}
                  {!nothingToMake && !rareGap && base && chosen.length > 0 && mode === 'cost' && !effectivePrices && (
                    <>
                      {priceStatus === 'error' ? m.priceError : priceStatus === 'loading' ? m.priceLoading : m.priceNeedData}
                      {priceStatus === 'error' && (
                        <> <button type="button" className="chip" onClick={() => refreshPrices()}>{m.refreshPrices}</button></>
                      )}
                    </>
                  )}
                  {solve.status === 'busy' && m.solving}
                  {solve.status === 'error' && m.error(solve.error, nameIn(chosen.map((c) => c.kind)))}
                  {solve.status === 'done' && route && <Rich text={solvedSummary(route)} />}
                </p>
                {solve.status === 'done' && route?.mode === 'cost' && route.ownRarity && route.bases >= 0.05 && !enteredPrice && (
                  <p className="mode-hint">
                    <span>{m.ownPriceMissing(m.rarity[route.ownRarity], formatEx(basePriceEx))}</span>
                    <button type="button" className="chip" onClick={askPrice}>{m.enterPrice}</button>
                  </p>
                )}
                {planMode === 'steps' && (
                  <p className={`mode-hint ${priceFallbackFrom ? 'fallback' : ''}`}>
                    <span>{priceFallbackFrom ? m.priceFallbackNotice : m.stepsPriceBlindHint}</span>
                    {priceFallbackFrom ? (
                      <button
                        type="button"
                        className="chip"
                        disabled={priceStatus === 'loading'}
                        onClick={() => refreshPrices()}
                      >
                        {priceStatus === 'loading' ? m.priceLoading : m.retryPrices}
                      </button>
                    ) : (
                      <button type="button" className="chip" onClick={() => selectPlanMode('balanced')}>
                        {m.switchToBalanced}
                      </button>
                    )}
                  </p>
                )}
                {solve.status === 'done' && route && (
                  <>
                    {solved?.improving
                      ? <p>{m.improving(solved.skippedWhittling ? whittling : null)}</p>
                      : solved?.skippedWhittling && !better && <p>{(route.mode === 'cost' ? m.skippedOmenCost : m.skippedOmen)(whittling)}</p>}
                    <p className="refined" role="status">
                      {!solved?.refined && !solved?.improving && !better && (route.mode === 'cost' ? m.refiningCost : m.refining)}
                      {refinedOwn &&
                        (route.mode === 'cost' ? m.refinedCost : m.refined)(
                          m.numberFormat.format(refinedOwn.trials),
                          (100 * Math.max(0.0005, refinedOwn.error)).toFixed(refinedOwn.error > 0.001 ? 1 : 2)
                        )}
                    </p>
                  </>
                )}
                {note?.code === 'itemImported' && (
                  <p role="status" className="ok">
                    {m.itemImported(note.count)}
                    {canUndo && <button onClick={undo}>{m.undo}</button>}
                  </p>
                )}
                {note && (note.code !== 'itemImported' || note.skipped.length > 0) && <p className="bad">{noteText(note)}</p>}
              </div>
            </div>
            {route && base && (
              <div className={`shop ${solve.status === 'busy' ? 'stale' : ''}`}>
                <h2>{m.shopping}</h2>
                <div>
                  {route.ownRarity && <p><Img path={base.iconPath} />{route.ownRarity === 2 ? m.rareBase : m.magicBase}<b>1</b></p>}
                  {(!route.ownRarity || route.bases >= 0.05) && (
                    <p><Img path={base.iconPath} />{route.ownRarity ? m.sameItem[route.ownRarity] : route.baseRarity === 1 ? m.blueBase : m.whiteBase}
                      <span className="shop-row-right">
                        {route.mode === 'cost' && <small>{formatEx(route.bases * basePriceEx)}</small>}
                        <b>{times(route.bases, m)}</b>
                      </span>
                    </p>
                  )}
                  {route.shopping.filter((x) => x.count >= 0.05).map((x) => {
                    const price = route.mode === 'cost' && effectivePrices ? effectivePrices[x.name] : undefined;
                    return (
                      <p key={x.name}>
                        <Img path={x.iconPath} />
                        {nameOf(x)}
                        <span className="shop-row-right">
                          {price !== undefined && <small>{formatEx(x.count * price)}</small>}
                          <b>{times(x.count, m)}</b>
                        </span>
                      </p>
                    );
                  })}
                </div>
                {route.mode === 'cost' && (
                  <p className="shop-total">
                    <span>{m.shoppingTotal}</span>
                    <b>{formatEx(ownSteps(route))}</b>
                  </p>
                )}
                <small>{route.mode === 'cost' ? m.costDisclaimer(priceSnapshot?.league ?? '') : m.disclaimer}</small>
              </div>
            )}
            {solved && solved.starts.length > 0 && (
              <Starts
                starts={solved.starts}
                freshUses={solved.map.expectedSteps}
                baseRarity={solved.map.baseRarity}
                name={nameIn(solved.targets, solved.map.poolGroups)}
                formatMoney={formatEx}
                busy={solve.status === 'busy'}
                onStart={startWith}
              />
            )}
          </div>

          <div className={`kids route ${solve.status === 'busy' ? 'stale' : ''}`}>
            {route && (
              <div className="tools route-view" role="group" aria-label={m.routeView}>
                {(['steps', 'path'] as const).map((v) => (
                  <button key={v} type="button" className="chip" aria-pressed={routeView === v} onClick={() => switchView(v)}>{m.routeViews[v]}</button>
                ))}
              </div>
            )}
            {solved && routeView === 'path' && (
              <div className="path">
                {path.map(({ situation, chosen }, i) => (
                  <Situation
                    key={situation.id}
                    s={situation}
                    on={{ number: i + 1, chosen: chosen?.id ?? null, stepOf: (o) => { const at = pathStepOf(o, i); return at === null || at === i ? null : at + 1; }, onPick: (o) => pickOnPath(o, i) }}
                    {...routeWords}
                    steps={solved.map.steps}
                    active={false}
                    onGo={goTo}
                  />
                ))}
              </div>
            )}
            {routeView === 'steps' && solved?.map.steps.map((s, i) => (
              <Step
                key={s.id}
                step={s}
                {...routeWords}
                first={i === 0}
                steps={solved.map.steps}
                shown={shown[s.id] ?? FIRST_SHOWN}
                active={active}
                onMore={() => setShown({ ...shown, [s.id]: (shown[s.id] ?? FIRST_SHOWN) + 6 })}
                onGo={goTo}
              />
            ))}
          </div>
        </div>
      </div>

      {versionLink}

      <nav id="bar" aria-label={m.moveView}>
        {active ? (
          <>
            <span role="status">{m.usesDone(trail.length - 1)}</span>
            <button onClick={() => setTrail(trail.slice(0, -1))}>{m.stepBack}</button>
            <button onClick={() => setTrail([])}>{m.stopFollowing}</button>
            {better && <button className="go" onClick={showBetter}>{betterLabel(better)}</button>}
          </>
        ) : (
          <>
            <button onClick={() => focus(document.querySelector(narrow ? '.choices' : '#hero'), HOME)}>{m.toChoices}</button>
            {!narrow && <button onClick={() => focus(world.current)}>{m.fitAll}</button>}
            {!narrow && <button aria-label={m.zoomOut} onClick={() => zoom(0.8)}>−</button>}
            {!narrow && <button aria-label={m.zoomIn} onClick={() => zoom(1.25)}>＋</button>}
            {route && startSit && routeView === 'steps' && <button className="go" onClick={() => goTo(startSit)}>{m.follow}</button>}
            {Object.keys(pathPicks).length > 0 && <button onClick={() => setPathPicks({})}>{m.usualPath}</button>}
            {better && <button className="go" onClick={showBetter}>{betterLabel(better)}</button>}
          </>
        )}
        {route && path.map(({ situation }, i) => {
          const step = route.steps.find((s) => s.id === situation.stepId)!;
          const label = `${i + 1}. ${m.steps[step.id][0]}`;
          return (
            <button key={situation.id} className="s" title={label} aria-label={label} onClick={() => focusPathStep(i)}>
              <Img path={step.icons[step.icons.length - 1]} /><span>{label}</span>
            </button>
          );
        })}
        {routeView === 'steps' && route?.steps.map((s) => {
          const label = m.steps[s.id][0];
          return (
            <button
              key={s.id}
              className="s"
              title={label}
              aria-label={label}
              onClick={() => {
                setTrail([]);
                focus(document.getElementById(`step-${s.id}`), { z: 0.75, fx: 0.12, top: 60 });
              }}
            >
              <Img path={s.icons[s.icons.length - 1]} /><span>{label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}

export function App() {
  const [data, setData] = useState<WeaponDataset | null>(null);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [slow, setSlow] = useState(false);
  const [locale, setLocale] = useState(initialLocale);
  const { m } = WORDS[locale];
  /** A new `id` remounts the planner, which then reads its plan from the address bar. */
  const [session, setSession] = useState<{ id: number; canUndo: boolean; note: PlanNote | null }>({ id: 0, canUndo: false, note: null });

  // Back/forward, or a shared link opened in this tab. `replaceState` does not fire this. Not `hashchange`: it comes
  // later than the new address, and not at all between two entries with the same plan, which left Undo on screen.
  useEffect(() => {
    const on = () => setSession((s) => ({ id: s.id + 1, canUndo: false, note: null }));
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  // The old plan stays in history, so going back undoes a reset or a pasted item.
  const go = useCallback((hash: string, note: PlanNote | null) => {
    // The same plan twice would leave an entry that Undo cannot step out of.
    const changed = hash !== location.hash;
    if (changed) history.pushState(null, '', location.pathname + location.search + hash);
    setSession((s) => ({ id: s.id + 1, canUndo: changed || s.canUndo, note }));
  }, []);

  useEffect(() => {
    document.documentElement.lang = HTML_LANG[locale];
    document.title = m.title;
  }, [locale, m]);

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    fetch(__DATA_URL__, { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => setData(parseWeaponDataset(raw)))
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setError(errorDetail(e));
      });
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, []);

  if (error) {
    return (
      <StatusScreen state="failed" title={m.loadFailed} note={m.reloadBecause(m.error(error, String))}>
        <button onClick={() => location.reload()}>{m.reload}</button>
        <a href={pathFor(locale)}>{m.startOver}</a>
      </StatusScreen>
    );
  }
  if (!data) {
    return (
      <StatusScreen state={slow ? 'slow' : 'loading'} title={slow ? m.loadingSlow : m.loading} note={slow ? m.loadingSlowNote : ''}>
        <button onClick={() => location.reload()}>{m.reload}</button>
      </StatusScreen>
    );
  }
  return (
    <LocaleProvider value={locale}>
      <Planner
        key={session.id}
        data={data}
        canUndo={session.canUndo}
        importNote={session.note}
        onGo={go}
        onLocale={(next) => {
          saveLocale(next);
          setLocale(next);
        }}
      />
    </LocaleProvider>
  );
}
