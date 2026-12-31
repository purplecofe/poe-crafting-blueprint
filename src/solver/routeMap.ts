import { CURRENCY_ICON_PATHS as ICON, getEssenceIconPath } from '../data/assets';
import { hoursOf, isReforgeAction } from '../data/effort';
import { WEAPON_ESSENCES } from '../data/essences';
import { cheapestSymPoolEssence, poolSymEssenceWeights } from '../data/prices';
import { desPoolHitOf, desPoolJunkOf, fracPoolOf, getPoolCounts, type DesPoolJamKind } from '../data/pools';
import type { AffixSide, LevelCState, OptimizeMode } from '../data/types';
import {
  getEssenceNameZh,
  ORB_BASE_EN,
  ORB_BASE_ZH,
  parseAction,
  poolEssenceName,
  STEP_IDS,
  TIER_PREFIX_EN,
  TIER_PREFIX_ZH,
  type StepId,
} from '../rules/mechanicsRegistry';
import { DES_PLAIN_TARGET, desJunkOf, FRAC_DEAD, fracJunkOf, getStateCountsC, type ResolvedGoalContext } from '../rules/transitionEngine';
import type { ActionCostFn } from './actionCost';
import { visitsUnder, type SolverSolution } from './howardSolver';
import type { CompiledAction, MdpGraph } from './mdpGraph';

/*
 * Turns a solved policy into "you have this → do this → if you get X, do Y" branches.
 * Every probability is a real single-use outcome under the optimal policy; nothing is narrated
 * along a lucky path. Nothing here is worded: `src/i18n` turns steps, slots and outcomes into sentences,
 * so the language can change without solving again.
 */

export interface RouteMaterial {
  /** Official English name; also identifies the material. */
  readonly name: string;
  readonly nameZh: string;
  readonly iconPath: string;
}

export type TargetRef = number | { readonly target: number; readonly variant: 'sym' | 'extra' | 'extra2' };

/** Targets are referred to by their index in the solved goal. */
export type RouteSlot =
  | {
      readonly kind: 'hit' | 'locked' | 'blocker' | 'lockedBlocker';
      readonly target: number;
      readonly variant?: 'sym' | 'extra' | 'extra2';
      readonly desecrated?: true;
    }
  | { readonly kind: 'junk' | 'lockedJunk' | 'empty'; readonly side: AffixSide }
  | {
      readonly kind: 'abyssJunk';
      readonly blocks: number | null;
      readonly poolJam?: { readonly target: number; readonly kind: DesPoolJamKind };
    }
  /** Junk the player's Rare item came with, so it can be named. */
  | { readonly kind: 'ownJunk' | 'lockedOwnJunk'; readonly modId: string };

export type OutcomeText =
  | { readonly type: 'lockedBlocker' }
  | { readonly type: 'lockedPoolBlocker'; readonly target: TargetRef }
  | { readonly type: 'lockedTarget'; readonly target: TargetRef }
  | { readonly type: 'lockedJunk'; readonly side: AffixSide }
  | { readonly type: 'gainedAndLost'; readonly gained: readonly TargetRef[]; readonly lost: readonly TargetRef[] }
  | { readonly type: 'gainedAndBlocked'; readonly gained: readonly TargetRef[]; readonly blocked: readonly TargetRef[] }
  | {
      readonly type: 'gained';
      readonly via: 'roll' | 'essence' | 'abyss' | 'forgemark' | 'bloodmark';
      readonly gained: readonly TargetRef[];
      readonly replaced: AffixSide | null;
      /** Targets the replaced junk was blocking. */
      readonly freed?: readonly TargetRef[];
      readonly junk?: AffixSide;
    }
  | { readonly type: 'lostToBlocker'; readonly lost: readonly TargetRef[]; readonly blocked: readonly TargetRef[] }
  | {
      readonly type: 'blocked';
      readonly targets: readonly TargetRef[];
      readonly replaced: AffixSide | null;
      /** Targets the replaced junk was blocking. */
      readonly freed?: readonly TargetRef[];
      readonly junk?: AffixSide;
    }
  | { readonly type: 'unblocked'; readonly targets: readonly TargetRef[]; readonly added: AffixSide | null }
  | { readonly type: 'lost'; readonly lost: readonly TargetRef[]; readonly added: AffixSide | null }
  | {
      readonly type: 'abyssMissed';
      readonly blocks: TargetRef | null;
      readonly poolJam?: { readonly target: number; readonly kind: DesPoolJamKind };
      /** What made room for it on a full side: a target, or junk that was blocking one. */
      readonly lost?: readonly TargetRef[];
      readonly freed?: readonly TargetRef[];
    }
  | { readonly type: 'removedJunk'; readonly side: AffixSide | null }
  | { readonly type: 'swappedJunk'; readonly removed: AffixSide; readonly added: AffixSide }
  | { readonly type: 'addedTwoJunk'; readonly p: number; readonly s: number }
  | { readonly type: 'addedJunk'; readonly side: AffixSide }
  | { readonly type: 'becameMagicEmpty' }
  | { readonly type: 'stillJunk' };

/** How many unlocked junk modifiers are below the level that Omen of Whittling would remove first. */
export interface LowJunk {
  readonly below: number;
  readonly min: number;
  readonly max: number;
  /**
   * Set when the range of totals overlaps a look-alike's: every split between prefixes and
   * suffixes that belongs here. An item matches when one entry lists both of its counts.
   */
  readonly sides: readonly LowJunkSplit[] | null;
}

export interface LowJunkSplit {
  readonly prefixes: readonly number[];
  readonly suffixes: readonly number[];
}

export interface RouteBoard {
  readonly prefixes: readonly RouteSlot[];
  readonly suffixes: readonly RouteSlot[];
}

export interface RouteOutcome {
  readonly id: string;
  /** good: gained something; loss: lost a target; neutral: no progress; brick: start over. */
  readonly tone: 'good' | 'loss' | 'neutral' | 'brick';
  readonly kind: 'goal' | 'next' | 'repeat' | 'restart';
  readonly prob: number;
  readonly text: OutcomeText;
  /** Set when another outcome reads the same; tells which one you have. */
  readonly note: LowJunk | null;
  /**
   * Set when another outcome reads the same and the player's own junk tells them apart: the modifier that went,
   * by id. Several when any of them leads here.
   */
  readonly removed: readonly string[] | null;
  /** Set when another outcome reads the same but differs in whether a desecrated modifier is still on the item. */
  readonly desecrated: 'kept' | 'gone' | null;
  readonly nextStepId: string | null;
  readonly nextSituationId: string | null;
  /** Expected uses from here, restarts included. */
  readonly remaining: number;
}

export interface RouteSituation {
  readonly id: string;
  readonly stepId: StepId;
  readonly rarity: 0 | 1 | 2;
  readonly board: RouteBoard;
  /** Extra check needed to tell this apart from a look-alike item with another best action. */
  readonly hint: LowJunk | null;
  readonly materials: readonly RouteMaterial[];
  /** Expected number of times this is reached per finished item. */
  readonly visits: number;
  readonly remaining: number;
  readonly outcomes: readonly RouteOutcome[];
}

export interface RouteStep {
  /** Unique identifier within this RouteMap (`stepId`, or `${stepId}-start` when split from later uses). */
  readonly id: string;
  /** The action category this step performs (indexes `m.steps`). */
  readonly stepId: StepId;
  /** Set when this step holds only the starting item's initial move, split from later uses of the same `stepId`. */
  readonly isStartOnly?: true;
  /** Set on the later half of a split `stepId` when all of its visits occur after restarting onto a fresh base. */
  readonly afterRestartOnly?: true;
  readonly icons: readonly string[];
  readonly uses: number;
  readonly situations: readonly RouteSituation[];
}

export interface MagicRouteInfo {
  /** Infinity when there is no fresh base to start over with. */
  readonly freshSteps: number;
  /** Money from a fresh base: 0 in steps mode, Infinity when there is none. */
  readonly freshCost: number;
  /** What the route minimizes, from a fresh base: uses, or money and time together. */
  readonly freshTotal: number;
  /** Whether a fresh base is the better start, so the item is not worth working on. */
  readonly discardFirst: boolean;
}

export interface RareRouteInfo extends MagicRouteInfo {
  /** Uses when the item is worked on for at least one more step, whatever `discardFirst` says. */
  readonly keepSteps: number;
  readonly keepCost: number;
  readonly keepTotal: number;
}

export interface RouteMap {
  readonly mode: OptimizeMode;
  readonly steps: readonly RouteStep[];
  readonly shopping: readonly (RouteMaterial & { readonly count: number })[];
  readonly bases: number;
  /** Expected Warping Rune copies consumed when restarting bases (count equals `bases`). */
  readonly runes?: readonly (RouteMaterial & { readonly count: number })[];
  /** Minimum non-unique rarity of the base item (0 = white base, 1 = Magic base). */
  readonly baseRarity: 0 | 1;
  readonly expectedSteps: number;
  /** Money, fresh bases included; 0 in steps mode. */
  readonly expectedCost: number;
  readonly startSituationId: string | null;
  readonly restartSituationId: string | null;
  readonly magic: MagicRouteInfo | null;
  readonly rare: RareRouteInfo | null;
  /** Pool member grouping as resolved by the solver, keyed by target index. */
  readonly poolGroups?: Readonly<Record<number, { readonly sym: readonly string[]; readonly extra: string | null; readonly extra2: string | null }>>;
}

/** Expected Reforging Bench uses (Forgemark + Bloodmark) across the route. */
export const reforgeUsesOf = (route: RouteMap): number =>
  route.steps.reduce((sum, s) => sum + (isReforgeAction(s.stepId) ? s.uses : 0), 0);

/** Estimated crafting hours matching the solver's time model (`effort.ts`). */
export const hoursOfRoute = (route: RouteMap): number =>
  hoursOf(route.expectedSteps, route.bases, reforgeUsesOf(route));

const ANNUL: RouteMaterial = { name: 'Orb of Annulment', nameZh: '無效石', iconPath: ICON.annul };
const omen = (name: string, nameZh: string, iconPath: string): RouteMaterial => ({
  name: `Omen of ${name}`,
  nameZh: `${nameZh}之兆`,
  iconPath,
});
const SINISTRAL_EXALT = omen('Sinistral Exaltation', '左旋提升', ICON.omen_sinistral_exalt);
const DEXTRAL_EXALT = omen('Dextral Exaltation', '右旋提升', ICON.omen_dextral_exalt);
const GREATER_EXALT = omen('Greater Exaltation', '大幅提升', ICON.omen_greater_exalt);
const OMEN: Readonly<Partial<Record<StepId, readonly RouteMaterial[]>>> = {
  OMEN_SINISTRAL_EXALT: [SINISTRAL_EXALT],
  OMEN_DEXTRAL_EXALT: [DEXTRAL_EXALT],
  OMEN_GREATER_EXALT: [GREATER_EXALT],
  OMEN_SINISTRAL_GREATER_EXALT: [SINISTRAL_EXALT, GREATER_EXALT],
  OMEN_DEXTRAL_GREATER_EXALT: [DEXTRAL_EXALT, GREATER_EXALT],
  OMEN_SINISTRAL_ERASURE_CHAOS: [omen('Sinistral Erasure', '左旋抹除', ICON.omen_sinistral_erasure)],
  OMEN_DEXTRAL_ERASURE_CHAOS: [omen('Dextral Erasure', '右旋抹除', ICON.omen_dextral_erasure)],
  OMEN_WHITTLING_CHAOS: [omen('Whittling', '削切', ICON.omen_whittling)],
  OMEN_SINISTRAL_ANNUL: [omen('Sinistral Annulment', '左旋廢止', ICON.omen_sinistral_annul)],
  OMEN_DEXTRAL_ANNUL: [omen('Dextral Annulment', '右旋廢止', ICON.omen_dextral_annul)],
  OMEN_LIGHT_ANNUL: [omen('Light', '光明', ICON.omen_light)],
  ESSENCE_SINISTRAL_CRYST: [omen('Sinistral Crystallisation', '左旋結晶', ICON.omen_sinistral_cryst)],
  ESSENCE_DEXTRAL_CRYST: [omen('Dextral Crystallisation', '右旋結晶', ICON.omen_dextral_cryst)],
};
const LICH_OMEN = {
  ulaman: omen('the Sovereign', '領主', ICON.omen_sovereign),
  amanamu: omen('the Liege', '諸侯', ICON.omen_liege),
  kurgal: omen('the Blackblooded', '黑血者', ICON.omen_blackblooded),
} as const;
const NECROMANCY = {
  P: omen('Sinistral Necromancy', '左旋死靈術', ICON.omen_sinistral_necromancy),
  S: omen('Dextral Necromancy', '右旋死靈術', ICON.omen_dextral_necromancy),
} as const;

export { STEP_IDS, type StepId };

function stepOf(action: string): StepId {
  const { baseKey } = parseAction(action);
  const id = STEP_IDS.find((s) => s === baseKey);
  if (!id) throw new Error(`No route step for action ${action}`);
  return id;
}

/** What one use of `action` consumes on an item in state `st`. */
export function actionMaterials(
  action: string,
  st: LevelCState,
  ctx: ResolvedGoalContext
): readonly RouteMaterial[] {
  const base = stepOf(action);
  const { targetIdx, extraSlot, family, tier } = parseAction(action);
  const lead = OMEN[base] ?? [];
  if (family === 'forgemark') {
    const spec = ctx.profile.forgemark[tier];
    return spec ? [{ name: spec.name, nameZh: spec.nameZh, iconPath: spec.iconPath }] : [];
  }
  if (family) {
    const name = TIER_PREFIX_EN[tier] + ORB_BASE_EN[family];
    return [...lead, { name, nameZh: TIER_PREFIX_ZH[tier] + ORB_BASE_ZH[family], iconPath: ICON[family] }];
  }
  if (base === 'BLOODMARK') {
    const vial = ctx.targets[targetIdx].bloodvial;
    if (vial) return [{ name: vial.name, nameZh: vial.nameZh, iconPath: vial.iconPath }];
  }
  if (base === 'FRACTURE') return [{ name: 'Fracturing Orb', nameZh: '破裂石', iconPath: ICON.fracture }];
  if (base.endsWith('ANNUL')) return [...lead, ANNUL];
  if (base.startsWith('ESSENCE')) {
    const pool = ctx.targets[targetIdx]?.pool;
    if (pool) {
      if (extraSlot === 2 && pool.extra2Essence) {
        const name = pool.extra2Essence.name;
        const ess = WEAPON_ESSENCES.find((e) => e.name === name);
        return [...lead, { name, nameZh: ess?.nameZh ?? name, iconPath: getEssenceIconPath(name) }];
      }
      if (extraSlot === 1 && pool.extraEssence) {
        const name = pool.extraEssence.name;
        const ess = WEAPON_ESSENCES.find((e) => e.name === name);
        return [...lead, { name, nameZh: ess?.nameZh ?? name, iconPath: getEssenceIconPath(name) }];
      }
      if (pool.symEssenceTier && pool.symEssences.length > 0) {
        if (ctx.goal.costModel?.mode === 'cost') {
          const pc = getPoolCounts(st.poolBits, pool.poolIdx);
          if (pc.symHave + pc.symBlk === 0) {
            const cheapest = cheapestSymPoolEssence(pool, ctx.goal.costModel.prices);
            if (cheapest) {
              return [...lead, { name: cheapest.name, nameZh: getEssenceNameZh(cheapest.name), iconPath: getEssenceIconPath(cheapest.name) }];
            }
          }
        }
        const symGroups = pool.symMembers.map((m) => m.group);
        return [
          ...lead,
          {
            name: poolEssenceName(pool.symEssenceTier, 'en', symGroups),
            nameZh: poolEssenceName(pool.symEssenceTier, 'zh', symGroups),
            iconPath: getEssenceIconPath(pool.symEssences[0].name),
          },
        ];
      }
    }
    const name = ctx.targets[targetIdx].essence?.name;
    return [...lead, { name: name ?? 'Essence', nameZh: getEssenceNameZh(name), iconPath: getEssenceIconPath(name) }];
  }
  if (base.startsWith('DESECRATE')) {
    const c = getStateCountsC(st, ctx.targets);
    const side = ctx.targets[targetIdx].side;
    const out: RouteMaterial[] = [];
    // Necromancy is needed unless the other side is the only full side forcing the bone onto `side`.
    const sideFull = side === 'P' ? c.p >= ctx.maxP : c.s >= ctx.maxS;
    const otherFull = side === 'P' ? c.s >= ctx.maxS : c.p >= ctx.maxP;
    if (!otherFull || sideFull) out.push(NECROMANCY[side]);
    const lich = base.includes('_LICH') ? ctx.targets[targetIdx].lich : null;
    if (lich) out.push(LICH_OMEN[lich]);
    if (base.endsWith('ECHOES')) out.push(omen('Abyssal Echoes', '深淵迴響', ICON.omen_abyssal_echoes));
    const { name, nameZh, iconPath } = ctx.profile.abyssBone;
    out.push({ name, nameZh, iconPath });
    return out;
  }
  return [];
}

function boardOf(st: LevelCState, ctx: ResolvedGoalContext): RouteBoard {
  const fp = fracPoolOf(st.fracId);
  const dph = desPoolHitOf(st.desSlot);
  const side = (s: 'P' | 'S'): RouteSlot[] => {
    const out: RouteSlot[] = [];
    for (const t of ctx.targets) {
      if (t.pool) continue;
      if (t.side !== s || (st.mask & (1 << t.idx)) === 0) continue;
      if (st.fracId === t.idx) {
        out.push({ kind: 'locked', target: t.idx });
      } else if (st.desSlot === DES_PLAIN_TARGET && ctx.desPlainTarget === t.idx) {
        out.push({ kind: 'hit', target: t.idx, desecrated: true });
      } else {
        out.push({ kind: 'hit', target: t.idx });
      }
    }
    if (s === 'S') {
      for (const p of ctx.pools) {
        const pc = getPoolCounts(st.poolBits, p.poolIdx);
        const symLocked = fp?.poolIdx === p.poolIdx && fp.kind === 0 ? 1 : 0;
        const symDes = dph?.poolIdx === p.poolIdx && dph.slot === 0 ? 1 : 0;
        for (let i = 0; i < pc.symHave; i++) {
          if (i < symLocked) {
            out.push({ kind: 'locked', target: p.targetIdx, variant: 'sym' });
          } else if (symDes > 0 && i === pc.symHave - 1) {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'sym', desecrated: true });
          } else {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'sym' });
          }
        }
        if (pc.extraHave > 0) {
          if (fp?.poolIdx === p.poolIdx && fp.kind === 2) {
            out.push({ kind: 'locked', target: p.targetIdx, variant: 'extra' });
          } else if (dph?.poolIdx === p.poolIdx && dph.slot === 1) {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'extra', desecrated: true });
          } else {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'extra' });
          }
        }
        if (pc.extra2Have > 0) {
          if (fp?.poolIdx === p.poolIdx && fp.kind === 4) {
            out.push({ kind: 'locked', target: p.targetIdx, variant: 'extra2' });
          } else if (dph?.poolIdx === p.poolIdx && dph.slot === 2) {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'extra2', desecrated: true });
          } else {
            out.push({ kind: 'hit', target: p.targetIdx, variant: 'extra2' });
          }
        }
      }
    }
    let junk = s === 'P' ? st.lowP + st.highP : st.lowS + st.highS;
    for (const t of ctx.targets) {
      if (t.pool || ctx.blockerSide[t.idx] !== s || (st.blk & (1 << t.idx)) === 0) continue;
      out.push({ kind: 'blocker', target: t.idx });
      junk--;
      if (((st.blk2 ?? 0) & (1 << t.idx)) !== 0) {
        out.push({ kind: 'blocker', target: t.idx });
        junk--;
      }
    }
    if (s === 'S') {
      for (const p of ctx.pools) {
        const pc = getPoolCounts(st.poolBits, p.poolIdx);
        const symBlkLocked = fp?.poolIdx === p.poolIdx && fp.kind === 1 ? 1 : 0;
        for (let i = 0; i < pc.symBlk; i++) {
          out.push({ kind: i < symBlkLocked ? 'lockedBlocker' : 'blocker', target: p.targetIdx, variant: 'sym' });
          junk--;
        }
        if (pc.extraBlk > 0) {
          out.push({
            kind: fp?.poolIdx === p.poolIdx && fp.kind === 3 ? 'lockedBlocker' : 'blocker',
            target: p.targetIdx,
            variant: 'extra',
          });
          junk--;
        }
        if (pc.extra2Blk > 0) {
          out.push({
            kind: fp?.poolIdx === p.poolIdx && fp.kind === 5 ? 'lockedBlocker' : 'blocker',
            target: p.targetIdx,
            variant: 'extra2',
          });
          junk--;
        }
      }
    }
    ctx.known.forEach(({ mod }, i) => {
      if (mod.side !== s || !(((st.known ?? 0) >> i) & 1)) return;
      out.push({ kind: st.kfrac === i + 1 ? 'lockedOwnJunk' : 'ownJunk', modId: mod.id });
      junk--;
    });
    if (!st.kfrac && fracJunkOf(st.fracId)?.side === s) {
      out.push({ kind: 'lockedJunk', side: s });
      junk--;
    }
    const abyss = desJunkOf(st.desSlot);
    if (abyss?.side === s && junk > 0) {
      out.push({ kind: 'abyssJunk', blocks: abyss.jams >= 0 ? abyss.jams : null });
      junk--;
    }
    const dpj = s === 'S' ? desPoolJunkOf(st.desSlot) : null;
    if (dpj && junk > 0) {
      const p = ctx.pools[dpj.poolIdx];
      out.push({
        kind: 'abyssJunk',
        blocks: null,
        poolJam: { target: p.targetIdx, kind: dpj.kind },
      });
      junk--;
    }
    for (; junk > 0; junk--) out.push({ kind: 'junk', side: s });
    const room = (st.rarity === 2 ? ctx.profile.rareLimits : ctx.profile.magicLimits)[s];
    while (out.length < room) out.push({ kind: 'empty', side: s });
    return out;
  };
  return { prefixes: side('P'), suffixes: side('S') };
}

/** Unlocked low junk per side. */
interface LowCount { readonly p: number; readonly s: number }

const lowJunk = (st: LevelCState, ctx: ResolvedGoalContext): LowCount => {
  const fp = fracPoolOf(st.fracId);
  const pool = fp ? ctx.pools[fp.poolIdx] : undefined;
  const lockedPoolLow =
    fp?.kind === 1 ? pool?.symBlockerIsLow
    : fp?.kind === 3 ? pool?.extraBlockerIsLow
    : fp?.kind === 5 ? pool?.extra2BlockerIsLow
    : false;
  const locked = fracJunkOf(st.fracId);
  return {
    p: st.lowP - (locked?.isLow && locked.side === 'P' ? 1 : 0),
    // Pools only hold suffixes.
    s: st.lowS - ((locked?.isLow && locked.side === 'S') || lockedPoolLow ? 1 : 0),
  };
};

const totalRange = (counts: readonly LowCount[]) => {
  const totals = counts.map((c) => c.p + c.s);
  return { min: Math.min(...totals), max: Math.max(...totals) };
};

function splitBySide(counts: readonly LowCount[]): LowJunkSplit[] {
  const sorted = (xs: Iterable<number>) => [...new Set(xs)].sort((a, b) => a - b);
  const bySuffixes = new Map<string, { prefixes: number[]; suffixes: number[] }>();
  for (const p of sorted(counts.map((c) => c.p))) {
    const suffixes = sorted(counts.filter((c) => c.p === p).map((c) => c.s));
    const same = bySuffixes.get(suffixes.join());
    if (same) same.prefixes.push(p);
    else bySuffixes.set(suffixes.join(), { prefixes: [p], suffixes });
  }
  return [...bySuffixes.values()];
}

/**
 * Junk below this level is what Omen of Whittling would remove first, so it can change the plan.
 * `group` holds the counts of every look-alike, this one's included. The total is enough while no two of
 * their ranges overlap; otherwise all of them name the sides.
 */
function lowJunkHint(counts: readonly LowCount[], group: readonly (readonly LowCount[])[], ctx: ResolvedGoalContext): LowJunk {
  const ranges = group.map(totalRange).sort((a, b) => a.min - b.min);
  const overlap = ranges.some((r, i) => i > 0 && r.min <= ranges[i - 1].max);
  return { below: ctx.whittleRefReq, ...totalRange(counts), sides: overlap ? splitBySide(counts) : null };
}

/** What the player can see of an item. Whether junk is low is left out; the hint covers it. */
const lookOf = (st: LevelCState) => {
  const abyss = desJunkOf(st.desSlot);
  const dpj = desPoolJunkOf(st.desSlot);
  const abyssTag = abyss ? `${abyss.side}${abyss.jams}` : dpj ? `P${dpj.poolIdx}${dpj.kind}` : st.desSlot;
  return [
    st.rarity,
    st.mask,
    st.lowP + st.highP,
    st.lowS + st.highS,
    st.blk,
    ...(st.blk2 ? [`b2${st.blk2}`] : []),
    fracJunkOf(st.fracId)?.side ?? st.fracId,
    abyssTag,
    st.craftedId,
    ...(st.poolBits ? [`pb${st.poolBits}`] : []),
    ...(st.known ? [`k${st.known}`, st.kfrac ?? 0] : []),
  ].join('.');
};

const hasDesecrated = (st: LevelCState) => st.desSlot !== 0;

/** The player's own junk that this step removed, when the two items alone tell which it was. */
function removedOwn(from: LevelCState, to: LevelCState, ctx: ResolvedGoalContext): string | null {
  const gone = (from.known ?? 0) & ~(to.known ?? 0);
  return gone !== 0 && (gone & (gone - 1)) === 0 ? ctx.known[31 - Math.clz32(gone)].mod.id : null;
}

function outcomeOf(
  base: StepId,
  from: LevelCState,
  to: LevelCState,
  ctx: ResolvedGoalContext
): { text: OutcomeText; tone: RouteOutcome['tone'] } {
  const targetsIn = (bits: number): TargetRef[] =>
    ctx.targets.filter((t) => !t.pool && bits & (1 << t.idx)).map((t) => t.idx);
  if (to.fracId === FRAC_DEAD) return { text: { type: 'lockedBlocker' }, tone: 'loss' };
  if (from.fracId === -1 && to.fracId !== -1) {
    const fp = fracPoolOf(to.fracId);
    if (fp) {
      const p = ctx.pools[fp.poolIdx];
      const variant = fp.kind === 0 || fp.kind === 1 ? 'sym' : fp.kind === 2 || fp.kind === 3 ? 'extra' : 'extra2';
      const ref: TargetRef = { target: p.targetIdx, variant };
      if (fp.kind === 1 || fp.kind === 3 || fp.kind === 5) {
        return { text: { type: 'lockedPoolBlocker', target: ref }, tone: 'loss' };
      }
      if (base === 'FORGEMARK_S') {
        return { text: { type: 'gained', via: 'forgemark', gained: [ref], replaced: 'S' }, tone: 'good' };
      }
      return { text: { type: 'lockedTarget', target: ref }, tone: 'good' };
    }
    if (to.fracId < 100 && (base === 'FORGEMARK_P' || base === 'FORGEMARK_S' || base === 'BLOODMARK')) {
      const via = base === 'BLOODMARK' ? 'bloodmark' : 'forgemark';
      const replaced: AffixSide = base === 'FORGEMARK_P' ? 'P' : 'S';
      return { text: { type: 'gained', via, gained: [to.fracId], replaced }, tone: 'good' };
    }
    return to.fracId < 100
      ? { text: { type: 'lockedTarget', target: to.fracId }, tone: 'good' }
      : { text: { type: 'lockedJunk', side: fracJunkOf(to.fracId)?.side ?? 'S' }, tone: 'loss' };
  }
  const gainedBits = to.mask & ~from.mask;
  const lostBits = from.mask & ~to.mask;
  const jammedBits1 = to.blk & ~from.blk;
  const jammedBits2 = (to.blk2 ?? 0) & ~(from.blk2 ?? 0);
  const jammedBits = jammedBits1 | jammedBits2;
  const freedBits = (from.blk & ~to.blk & ~gainedBits) | ((from.blk2 ?? 0) & ~(to.blk2 ?? 0) & ~gainedBits);
  const gainedRefs: TargetRef[] = targetsIn(gainedBits);
  const lostRefs: TargetRef[] = targetsIn(lostBits);
  const blockedTargets: TargetRef[] = jammedBits ? targetsIn(jammedBits) : [];
  const freedRefs: TargetRef[] = freedBits ? targetsIn(freedBits) : [];
  let poolJammedS = 0;
  for (const p of ctx.pools) {
    const a = getPoolCounts(from.poolBits, p.poolIdx);
    const b = getPoolCounts(to.poolBits, p.poolIdx);
    for (let i = a.symHave; i < b.symHave; i++) gainedRefs.push({ target: p.targetIdx, variant: 'sym' });
    for (let i = b.symHave; i < a.symHave; i++) lostRefs.push({ target: p.targetIdx, variant: 'sym' });
    if (b.extraHave > a.extraHave) gainedRefs.push({ target: p.targetIdx, variant: 'extra' });
    if (a.extraHave > b.extraHave) lostRefs.push({ target: p.targetIdx, variant: 'extra' });
    if (b.extra2Have > a.extra2Have) gainedRefs.push({ target: p.targetIdx, variant: 'extra2' });
    if (a.extra2Have > b.extra2Have) lostRefs.push({ target: p.targetIdx, variant: 'extra2' });
    for (let i = a.symBlk; i < b.symBlk; i++) {
      blockedTargets.push({ target: p.targetIdx, variant: 'sym' });
      poolJammedS++;
    }
    if (b.extraBlk > a.extraBlk) {
      blockedTargets.push({ target: p.targetIdx, variant: 'extra' });
      poolJammedS++;
    }
    if (b.extra2Blk > a.extra2Blk) {
      blockedTargets.push({ target: p.targetIdx, variant: 'extra2' });
      poolJammedS++;
    }
    if (a.symBlk > b.symBlk) freedRefs.push({ target: p.targetIdx, variant: 'sym' });
    if (a.extraBlk > b.extraBlk && b.extraHave <= a.extraHave) freedRefs.push({ target: p.targetIdx, variant: 'extra' });
    if (a.extra2Blk > b.extra2Blk && b.extra2Have <= a.extra2Have) freedRefs.push({ target: p.targetIdx, variant: 'extra2' });
  }
  const gained = gainedRefs.length > 0;
  const lost = lostRefs.length > 0;
  const jammed = blockedTargets.length > 0;
  const freed = freedRefs.length > 0;
  const dP = to.lowP + to.highP - from.lowP - from.highP;
  const dS = to.lowS + to.highS - from.lowS - from.highS;
  const added = dP > 0 ? 'P' : dS > 0 ? 'S' : null;
  const removed = dP < 0 ? 'P' : dS < 0 ? 'S' : null;
  const fixedJammedP =
    targetsIn(jammedBits1).filter((i) => typeof i === 'number' && ctx.blockerSide[i] === 'P').length +
    targetsIn(jammedBits2).filter((i) => typeof i === 'number' && ctx.blockerSide[i] === 'P').length;
  const fixedJammedS =
    targetsIn(jammedBits1).filter((i) => typeof i === 'number' && ctx.blockerSide[i] === 'S').length +
    targetsIn(jammedBits2).filter((i) => typeof i === 'number' && ctx.blockerSide[i] === 'S').length;
  const plainP = Math.max(0, dP - fixedJammedP);
  const plainS = Math.max(0, dS - fixedJammedS - poolJammedS);
  const extraJunk: AffixSide | null = plainP + plainS === 1 ? (plainP === 1 ? 'P' : 'S') : null;
  const isAbyss = base.startsWith('DESECRATE');
  // One junk modifier went and another came. When both are on the same side, neither count moves.
  const swapped = dP + dS === 0;
  const sideOf = (ref: TargetRef): AffixSide => (typeof ref === 'number' ? ctx.blockerSide[ref] : 'S');
  const freedToo = freed ? { freed: freedRefs } : {};

  if (gained && lost) {
    return { text: { type: 'gainedAndLost', gained: gainedRefs, lost: lostRefs }, tone: 'loss' };
  }
  if (gained && jammed) {
    return { text: { type: 'gainedAndBlocked', gained: gainedRefs, blocked: blockedTargets }, tone: 'neutral' };
  }
  if (gained) {
    const via = base.startsWith('ESSENCE') ? 'essence' : isAbyss ? 'abyss' : 'roll';
    return {
      text: { type: 'gained', via, gained: gainedRefs, replaced: removed, ...freedToo, ...(extraJunk ? { junk: extraJunk } : {}) },
      tone: 'good',
    };
  }
  if (lost && jammed) return { text: { type: 'lostToBlocker', lost: lostRefs, blocked: blockedTargets }, tone: 'loss' };
  if (jammed) {
    return {
      text: {
        type: 'blocked',
        targets: blockedTargets,
        replaced: swapped ? removed ?? sideOf(blockedTargets[0]) : null,
        ...freedToo,
        ...(extraJunk ? { junk: extraJunk } : {}),
      },
      tone: 'loss',
    };
  }
  if (isAbyss) {
    // A full side loses a modifier to make room, so say what went as well as what came.
    const went = { ...(lost ? { lost: lostRefs } : {}), ...freedToo };
    const dpj = desPoolJunkOf(to.desSlot);
    if (dpj) {
      const poolJam = { target: ctx.pools[dpj.poolIdx].targetIdx, kind: dpj.kind };
      return { text: { type: 'abyssMissed', blocks: null, poolJam, ...went }, tone: 'loss' };
    }
    const blocks = desJunkOf(to.desSlot)?.jams ?? -1;
    return {
      text: { type: 'abyssMissed', blocks: blocks >= 0 ? blocks : null, ...went },
      tone: blocks >= 0 || lost ? 'loss' : 'neutral',
    };
  }
  if (freed && !lost) {
    const rolled = swapped ? added ?? sideOf(freedRefs[0]) : null;
    return { text: { type: 'unblocked', targets: freedRefs, added: rolled }, tone: 'good' };
  }
  if (lost) return { text: { type: 'lost', lost: lostRefs, added }, tone: 'loss' };
  if (base.endsWith('ANNUL')) return { text: { type: 'removedJunk', side: removed }, tone: 'good' };
  if (added && removed) return { text: { type: 'swappedJunk', removed, added }, tone: 'neutral' };
  if (plainP + plainS === 2) return { text: { type: 'addedTwoJunk', p: plainP, s: plainS }, tone: 'neutral' };
  if (added) return { text: { type: 'addedJunk', side: added }, tone: 'neutral' };
  if (from.rarity === 0 && to.rarity === 1) return { text: { type: 'becameMagicEmpty' }, tone: 'neutral' };
  return { text: { type: 'stillJunk' }, tone: 'neutral' };
}

/** Binary min-heap of plain numbers. */
class MinHeap {
  private readonly items: number[] = [];

  push(value: number) {
    const { items } = this;
    let i = items.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent] <= value) break;
      items[i] = items[parent];
      i = parent;
    }
    items[i] = value;
  }

  pop(): number | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (last === undefined || items.length === 0) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && items[child + 1] < items[child]) child++;
      if (items[child] >= last) break;
      items[i] = items[child];
      i = child;
    }
    items[i] = last;
    return top;
  }
}

/** Visits to a state that can be reached, but so rarely that rounding hides it. */
const TINY = 1e-200;
/** Elimination moves from maps to plain arrays once at most this many states are left and this share of moves exists. */
const MAX_CORE = 3000;
const CORE_FILL = 0.1;

/**
 * Expected visits (and visit-weighted total time) of each state within one base, under the policy:
 * v = e0 + Pᵀv and w = Pᵀ(v + w), with the goal and discarded bases absorbing.
 */
function occupancyFrom(graph: MdpGraph, sol: SolverSolution, rootId: number) {
  const index = new Map<number, number>([[rootId, 0]]);
  const order = [rootId];
  const hops = [0];
  const succ: Map<number, number>[] = [];
  const pred: Map<number, number>[] = [new Map()];
  for (let i = 0; i < order.length; i++) {
    const row = new Map<number, number>();
    succ.push(row);
    const s = order[i];
    if (graph.isGoal[s]) continue;
    const act = graph.actionsByState[s][sol.policy[s]];
    if (act.isRestart) continue;
    for (let k = 0; k < act.targets.length; k++) {
      let j = index.get(act.targets[k]);
      if (j === undefined) {
        j = order.length;
        index.set(act.targets[k], j);
        order.push(act.targets[k]);
        hops.push(hops[i] + 1);
        pred.push(new Map());
      }
      row.set(j, (row.get(j) ?? 0) + act.probs[k]);
      pred[j].set(i, row.get(j)!);
    }
  }

  const quick = visitsUnder(graph, sol.policy, rootId);
  // Rounding must not make a state look out of reach.
  const [v, w] = quick ? [order.map((s) => Math.max(quick.visits[s], TINY)), order.map((s) => quick.time[s])] : eliminate(succ, pred);
  const visits = new Float64Array(graph.numStates);
  const time = new Float64Array(graph.numStates);
  const dist = new Float64Array(graph.numStates).fill(Infinity);
  let finished = 0;
  let restarted = 0;
  order.forEach((s, j) => {
    visits[s] = v[j];
    time[s] = w[j];
    dist[s] = hops[j];
    if (graph.isGoal[s]) finished += v[j];
    else if (graph.actionsByState[s][sol.policy[s]].isRestart) restarted += v[j];
  });
  return { visits, time, dist, finished, restarted };
}

/**
 * The same visits and times by exact elimination (GTH), for when the iterative solver does not get close enough. It never
 * subtracts, so near-certain loops stay accurate, but it can take minutes on a big graph. `succ` and `pred` hold the chance of each move, by position; state 0 is the start. Both are used up.
 */
function eliminate(succ: Map<number, number>[], pred: Map<number, number>[]): [visits: Float64Array, time: Float64Array] {
  const n = succ.length;
  const original = succ.map((row) => [...row]);
  const exit = succ.map((row) => (row.size === 0 ? 1 : 0));
  // Cheapest state first, lowest index on ties: elimination order affects rounding, so it must stay fixed.
  // A state is queued again whenever its cost changes, and entries with an outdated cost are skipped.
  const costOf = (j: number) => pred[j].size * succ[j].size;
  const queue = new MinHeap();
  const enqueue = (j: number) => queue.push(costOf(j) * n + j);
  for (let j = 0; j < n; j++) enqueue(j);
  const done = new Uint8Array(n);
  const plan: { k: number; out: number; from: [number, number][]; to: [number, number][] }[] = [];
  /** What is left once nearly every state leads to every other, in elimination order from the end. */
  let core: number[] = [];
  while (plan.length < n) {
    const left = n - plan.length;
    // Counting the moves takes a while, so look only now and then.
    if (left <= MAX_CORE && left % 64 === 0) {
      const rest = succ.map((_, j) => j).filter((j) => !done[j]);
      if (rest.reduce((sum, j) => sum + succ[j].size, 0) > CORE_FILL * left * left) {
        core = rest;
        break;
      }
    }
    const entry = queue.pop()!;
    const k = entry % n;
    if (done[k] || entry !== costOf(k) * n + k) continue;
    done[k] = 1;
    succ[k].delete(k);
    pred[k].delete(k);
    const from = [...pred[k]];
    const to = [...succ[k]];
    const out = exit[k] + to.reduce((a, [, p]) => a + p, 0);
    plan.push({ k, out, from, to });
    for (const [m] of to) pred[m].delete(k);
    for (const [i, pik] of from) {
      succ[i].delete(k);
      exit[i] += (pik * exit[k]) / out;
      for (const [m, pkm] of to) {
        const p = (succ[i].get(m) ?? 0) + (pik * pkm) / out;
        succ[i].set(m, p);
        pred[m].set(i, p);
      }
    }
    for (const [i] of from) enqueue(i);
    for (const [m] of to) enqueue(m);
  }

  // The same elimination on arrays. `moves[i][k]` with i < k keeps the chance of going from i to k when k was removed.
  const coreAt = new Map(core.map((j, i) => [j, i]));
  const moves = core.map((j) => {
    const row = new Float64Array(core.length);
    for (const [m, p] of succ[j]) if (m !== j) row[coreAt.get(m)!] = p;
    return row;
  });
  const coreExit = Float64Array.from(core, (j) => exit[j]);
  const coreOut = new Float64Array(core.length);
  for (let k = core.length - 1; k >= 0; k--) {
    const last = moves[k];
    let out = coreExit[k];
    for (let j = 0; j < k; j++) out += last[j];
    coreOut[k] = out;
    for (let i = 0; i < k; i++) {
      const row = moves[i];
      const share = row[k] / out;
      if (share === 0) continue;
      coreExit[i] += share * coreExit[k];
      for (let j = 0; j < k; j++) row[j] += share * last[j];
      row[i] = 0;
    }
  }

  const solve = (b: Float64Array) => {
    const rhs = b.slice();
    for (const { k, out, to } of plan) for (const [m, p] of to) rhs[m] += (rhs[k] * p) / out;
    const x = new Float64Array(n);
    for (let k = core.length - 1; k >= 0; k--) {
      const share = rhs[core[k]] / coreOut[k];
      for (let j = 0; j < k; j++) rhs[core[j]] += share * moves[k][j];
    }
    for (let k = 0; k < core.length; k++) {
      let sum = rhs[core[k]];
      for (let i = 0; i < k; i++) sum += x[core[i]] * moves[i][k];
      x[core[k]] = sum / coreOut[k];
    }
    for (let q = plan.length - 1; q >= 0; q--) {
      const { k, out, from } = plan[q];
      x[k] = from.reduce((a, [i, p]) => a + x[i] * p, rhs[k]) / out;
    }
    return x;
  };

  const start = new Float64Array(n);
  start[0] = 1;
  const v = solve(start);
  const lateness = new Float64Array(n);
  original.forEach((row, i) => row.forEach(([j, p]) => (lateness[j] += p * v[i])));
  return [v, solve(lateness)];
}

export function extractRouteMap(
  graph: MdpGraph,
  sol: SolverSolution,
  startId = graph.startId,
  costOf?: ActionCostFn,
  /** The part of `costOf` that is money, when it also counts time. */
  moneyOf = costOf
): RouteMap {
  const { ctx } = graph;
  const isCost = sol.mode === 'cost';
  const valV = isCost ? sol.costV : sol.stepV;
  const totalV = isCost ? sol.V : sol.stepV;
  const actionOf = (s: number) => graph.actionsByState[s][sol.policy[s]];

  const totalVisits = new Float64Array(graph.numStates);
  const totalTime = new Float64Array(graph.numStates);
  let bases = 0;
  let start: MagicRouteInfo | null = null;
  let occB: ReturnType<typeof occupancyFrom> | null = null;
  let occW: ReturnType<typeof occupancyFrom> | null = null;
  let occSingle: ReturnType<typeof occupancyFrom> | null = null;
  let whiteBases = 0;
  let timeOffset = 0;
  let discardFirst = false;

  if (startId !== 0) {
    occB = occupancyFrom(graph, sol, startId);
    occW = occupancyFrom(graph, sol, 0);
    discardFirst = actionOf(startId).isRestart;
    whiteBases = occB.restarted / occW.finished;
    let v0B = 0;
    for (let s = 0; s < graph.numStates; s++) {
      if (occB.visits[s] > 0 && !graph.isGoal[s] && !actionOf(s).isRestart) v0B += occB.visits[s];
    }
    timeOffset = discardFirst || occB.restarted === 0 ? 0 : Math.max(1, v0B / occB.restarted);
    for (let s = 0; s < graph.numStates; s++) {
      totalVisits[s] = occB.visits[s] + whiteBases * occW.visits[s];
      totalTime[s] = occB.time[s] + whiteBases * (occW.time[s] + timeOffset * occW.visits[s]);
    }
    bases = whiteBases;
    start = { freshSteps: sol.stepV[0], freshCost: isCost ? sol.costV[0] : 0, freshTotal: totalV[0], discardFirst };
  } else {
    occSingle = occupancyFrom(graph, sol, 0);
    const ownItem = (ctx.rareStart ?? ctx.magicStart) !== null;
    bases = ownItem ? 0 : 1 / occSingle.finished;
    const items = 1 / occSingle.finished;
    for (let s = 0; s < graph.numStates; s++) {
      totalVisits[s] = occSingle.visits[s] * items;
      totalTime[s] = occSingle.time[s] * items;
    }
    start = ownItem ? { freshSteps: Infinity, freshCost: Infinity, freshTotal: Infinity, discardFirst: false } : null;
  }

  // Isolate the starting item's first move as Step 1 whenever its stepId also has other visits
  // (e.g. post-restart fresh-base visits, or later non-start states sharing the same stepId).
  const startBaseStepId =
    startId !== 0 && !discardFirst && !graph.isGoal[startId] && occB !== null && occB.visits[startId] > 0
      ? stepOf(actionOf(startId).name)
      : null;
  let splitStart = false;
  if (startBaseStepId !== null && occW !== null) {
    if (whiteBases * occW.visits[startId] > 0) {
      splitStart = true;
    } else {
      for (let s = 0; s < graph.numStates; s++) {
        if (s === startId || totalVisits[s] <= 0 || graph.isGoal[s] || actionOf(s).isRestart) continue;
        if (stepOf(actionOf(s).name) === startBaseStepId) {
          splitStart = true;
          break;
        }
      }
    }
  }

  // One situation = items that look alike to the player and share the best action.
  interface DraftEntry {
    readonly state: number;
    readonly visits: number;
    readonly time: number;
    readonly ownVisits: number;
    readonly whiteVisits: number;
  }
  interface Draft {
    readonly id: string;
    readonly routeStepId: string;
    readonly stepId: StepId;
    readonly action: string;
    readonly isStartOnly: boolean;
    readonly entries: DraftEntry[];
  }
  const drafts = new Map<string, Draft>();
  const normalSituationOf = new Map<number, string>();
  const lowsByLook = new Map<string, Map<string, LowCount[]>>();
  let splitStartSitId: string | null = null;
  const recordLook = (look: string, action: string, st: LevelCState) => {
    const byAction = lowsByLook.get(look) ?? lowsByLook.set(look, new Map()).get(look)!;
    (byAction.get(action) ?? byAction.set(action, []).get(action)!).push(lowJunk(st, ctx));
  };
  const addToDraft = (id: string, routeStepId: string, stepId: StepId, action: string, isStartOnly: boolean, entry: DraftEntry) => {
    const draft = drafts.get(id) ?? { id, routeStepId, stepId, action, isStartOnly, entries: [] };
    draft.entries.push(entry);
    drafts.set(id, draft);
    if (!isStartOnly) normalSituationOf.set(entry.state, id);
  };

  for (let s = 0; s < graph.numStates; s++) {
    if (totalVisits[s] <= 0 || graph.isGoal[s]) continue;
    const st = graph.states[s];
    const look = lookOf(st);
    const act = actionOf(s);
    const action = act.name;
    if (act.isRestart) {
      recordLook(look, action, st);
      continue;
    }
    const sid = stepOf(action);
    const normalId = `${look}|${action}`;
    if (splitStart && s === startId && occB !== null && occW !== null) {
      splitStartSitId = `${normalId}|start`;
      addToDraft(splitStartSitId, `${sid}-start`, sid, action, true, {
        state: s,
        visits: occB.visits[s],
        time: occB.time[s],
        ownVisits: occB.visits[s],
        whiteVisits: 0,
      });
      const wVisits = whiteBases * occW.visits[s];
      if (wVisits > 0) {
        recordLook(look, action, st);
        const wTime = whiteBases * (occW.time[s] + timeOffset * occW.visits[s]);
        addToDraft(normalId, sid, sid, action, false, {
          state: s,
          visits: wVisits,
          time: wTime,
          ownVisits: 0,
          whiteVisits: wVisits,
        });
      }
      continue;
    }
    recordLook(look, action, st);
    const ownV = occB ? occB.visits[s] : 0;
    const whiteV = occW ? whiteBases * occW.visits[s] : 0;
    addToDraft(normalId, sid, sid, action, false, {
      state: s,
      visits: totalVisits[s],
      time: totalTime[s],
      ownVisits: ownV,
      whiteVisits: whiteV,
    });
  }

  const shopping = new Map<string, RouteMaterial & { count: number }>();
  const steps = new Map<
    string,
    {
      stepId: StepId;
      isStartOnly: boolean;
      ownVisits: number;
      whiteVisits: number;
      minRarity: number;
      minOwnDist: number;
      minOwnVisits: number;
      minWhiteDist: number;
      minWhiteVisits: number;
      situations: RouteSituation[];
      uses: number;
      time: number;
    }
  >();

  for (const d of drafts.values()) {
    const weight = d.entries.reduce((a, e) => a + e.visits, 0);
    const hasWhiteVisits = d.entries.some((e) => e.whiteVisits > 0);
    const st = graph.states[d.entries[0].state];
    const merged = new Map<string, RouteOutcome>();
    const lows = new Map<string, LowCount[]>();
    const removed = new Map<string, Set<string | null>>();
    const desecrated = new Map<string, Set<boolean>>();
    for (const entry of d.entries) {
      const s = entry.state;
      const act = actionOf(s);
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        const prob = (act.probs[i] * entry.visits) / weight;
        const { text, tone } = outcomeOf(d.stepId, graph.states[s], graph.states[t], ctx);
        let nextSituationId: string | null;
        if (graph.isGoal[t] || actionOf(t).isRestart) {
          nextSituationId = null;
        } else if (splitStart && t === startId) {
          const postStartSitId = normalSituationOf.get(startId) ?? null;
          nextSituationId = d.isStartOnly
            ? d.id
            : hasWhiteVisits && postStartSitId !== null
              ? postStartSitId
              : splitStartSitId;
        } else {
          nextSituationId = normalSituationOf.get(t) ?? null;
        }
        const kind = graph.isGoal[t]
          ? 'goal'
          : nextSituationId === d.id
          ? 'repeat'
          : nextSituationId === null
          ? 'restart'
          : 'next';
        const key = `${JSON.stringify(text)}|${kind}|${nextSituationId}`;
        const prev = merged.get(key);
        const total = (prev?.prob ?? 0) + prob;
        lows.set(key, [...(lows.get(key) ?? []), lowJunk(graph.states[t], ctx)]);
        (desecrated.get(key) ?? desecrated.set(key, new Set()).get(key)!).add(hasDesecrated(graph.states[t]));
        (removed.get(key) ?? removed.set(key, new Set()).get(key)!).add(removedOwn(graph.states[s], graph.states[t], ctx));
        merged.set(key, {
          id: prev?.id ?? `${d.id}>${merged.size}`,
          tone: kind === 'goal' ? 'good' : kind === 'restart' ? 'brick' : tone,
          kind,
          prob: total,
          text,
          note: null,
          removed: null,
          desecrated: null,
          nextStepId: nextSituationId ? drafts.get(nextSituationId)!.routeStepId : null,
          nextSituationId,
          remaining: ((prev?.remaining ?? 0) * (prev?.prob ?? 0) + valV[t] * prob) / total,
        });
      }
    }

    const sameText = (a: RouteOutcome, b: RouteOutcome) => JSON.stringify(a.text) === JSON.stringify(b.text);
    const outcomes = [...merged].map(([key, o]) => {
      const sameWords = [...merged].filter(([, x]) => sameText(x, o)).map(([k]) => k);
      const desecratedOf = (k: string) => [...desecrated.get(k)!].sort().join();
      const alike = sameWords.filter((k) => desecratedOf(k) === desecratedOf(key));
      const [kept, mixed] = [...desecrated.get(key)!];
      const told: RouteOutcome =
        alike.length < sameWords.length && mixed === undefined ? { ...o, desecrated: kept ? 'kept' : 'gone' } : o;
      return alike.length > 1
        ? tellApart(told, [...removed.get(key)!], lowJunkHint(lows.get(key)!, alike.map((k) => lows.get(k)!), ctx))
        : told;
    });

    const materials = actionMaterials(d.action, st, ctx);
    const parsedAct = parseAction(d.action);
    const symPool =
      ctx.goal.costModel?.mode === 'cost' && parsedAct.baseKey === 'ESSENCE_REGAL' && parsedAct.extraSlot === 0
        ? ctx.targets[parsedAct.targetIdx]?.pool
        : undefined;
    if (symPool && symPool.symEssences.length > 0) {
      const lead = OMEN[d.stepId] ?? [];
      for (const m of lead) {
        const prev = shopping.get(m.name);
        shopping.set(m.name, { ...m, count: (prev?.count ?? 0) + weight });
      }
      for (const entry of d.entries) {
        const pc = getPoolCounts(graph.states[entry.state].poolBits, symPool.poolIdx);
        for (const { ess, weight: ew } of poolSymEssenceWeights(symPool, pc.symHave + pc.symBlk, ctx.goal.costModel!.prices)) {
          const mat: RouteMaterial = { name: ess.name, nameZh: getEssenceNameZh(ess.name), iconPath: getEssenceIconPath(ess.name) };
          const prev = shopping.get(mat.name);
          shopping.set(mat.name, { ...mat, count: (prev?.count ?? 0) + entry.visits * ew });
        }
      }
    } else {
      for (const m of materials) {
        const prev = shopping.get(m.name);
        shopping.set(m.name, { ...m, count: (prev?.count ?? 0) + weight });
      }
    }

    let hint: LowJunk | null = null;
    if (!d.isStartOnly) {
      const byAction = lowsByLook.get(lookOf(st));
      if (byAction && byAction.size > 1) hint = lowJunkHint(byAction.get(d.action)!, [...byAction.values()], ctx);
    }

    const step = steps.get(d.routeStepId) ?? {
      stepId: d.stepId,
      isStartOnly: d.isStartOnly,
      ownVisits: 0,
      whiteVisits: 0,
      minRarity: 2,
      minOwnDist: Infinity,
      minOwnVisits: 0,
      minWhiteDist: Infinity,
      minWhiteVisits: 0,
      situations: [],
      uses: 0,
      time: 0,
    };
    step.uses += weight;
    step.time += d.entries.reduce((a, e) => a + e.time, 0);
    step.ownVisits += d.entries.reduce((a, e) => a + e.ownVisits, 0);
    step.whiteVisits += d.entries.reduce((a, e) => a + e.whiteVisits, 0);
    if (st.rarity < step.minRarity) step.minRarity = st.rarity;
    for (const e of d.entries) {
      if (occSingle) {
        const hop = occSingle.dist[e.state];
        if (hop < step.minWhiteDist) {
          step.minWhiteDist = hop;
          step.minWhiteVisits = e.visits;
        } else if (hop === step.minWhiteDist) {
          step.minWhiteVisits += e.visits;
        }
      } else {
        if (e.ownVisits > 0 && occB) {
          const hop = occB.dist[e.state];
          if (hop < step.minOwnDist) {
            step.minOwnDist = hop;
            step.minOwnVisits = e.ownVisits;
          } else if (hop === step.minOwnDist) {
            step.minOwnVisits += e.ownVisits;
          }
        }
        if (e.whiteVisits > 0 && occW) {
          const hop = occW.dist[e.state];
          if (hop < step.minWhiteDist) {
            step.minWhiteDist = hop;
            step.minWhiteVisits = e.whiteVisits;
          } else if (hop === step.minWhiteDist) {
            step.minWhiteVisits += e.whiteVisits;
          }
        }
      }
    }
    step.situations.push({
      id: d.id,
      stepId: d.stepId,
      rarity: st.rarity,
      board: boardOf(st, ctx),
      hint,
      materials,
      visits: weight,
      remaining: d.entries.reduce((a, e) => a + valV[e.state] * e.visits, 0) / weight,
      outcomes: outcomes.sort((a, b) => toneRank(a) - toneRank(b) || b.prob - a.prob),
    });
    steps.set(d.routeStepId, step);
  }

  /** The best action that keeps the item, and what following the route after it takes. */
  const keep = () => {
    const after = (a: CompiledAction, values: Float64Array, own: number) =>
      a.targets.reduce((sum, t, i) => sum + a.probs[i] * values[t], own);
    let best = { keepSteps: Infinity, keepCost: Infinity, keepTotal: Infinity };
    graph.actionsByState[startId].forEach((a, idx) => {
      if (a.isRestart) return;
      const keepTotal = after(a, totalV, costOf ? costOf(startId, idx) : 1);
      if (keepTotal >= best.keepTotal) return;
      best = {
        keepSteps: after(a, sol.stepV, 1),
        keepCost: isCost && moneyOf ? after(a, sol.costV, moneyOf(startId, idx)) : 0,
        keepTotal,
      };
    });
    return best;
  };
  const startSituationId = splitStartSitId ?? normalSituationOf.get(startId) ?? normalSituationOf.get(0) ?? null;
  const restartSituationId = normalSituationOf.get(0) ?? null;
  const startRouteStepId = startSituationId ? drafts.get(startSituationId)!.routeStepId : null;
  const RARE_STEP_USES = 0.5;
  type StepAcc = NonNullable<ReturnType<typeof steps.get>>;
  const stepRank = (id: string, s: StepAcc) => {
    if (id === startRouteStepId) {
      return { dist: -Infinity, rare: 0, rarity: -1, earliest: Infinity, meanTime: -Infinity };
    }
    const useOwnPhase = !occSingle && !discardFirst && s.ownVisits > 0 && s.ownVisits >= s.whiteVisits;
    const dist = useOwnPhase ? s.minOwnDist : timeOffset + s.minWhiteDist;
    const earliest = useOwnPhase ? s.minOwnVisits : s.minWhiteVisits;
    return {
      dist,
      rare: s.uses < RARE_STEP_USES ? 1 : 0,
      rarity: s.minRarity,
      earliest,
      meanTime: s.time / s.uses,
    };
  };
  const compareSteps = ([idA, a]: [string, StepAcc], [idB, b]: [string, StepAcc]) => {
    const rA = stepRank(idA, a);
    const rB = stepRank(idB, b);
    return (
      rA.dist - rB.dist ||
      rA.rare - rB.rare ||
      rA.rarity - rB.rarity ||
      rB.earliest - rA.earliest ||
      rA.meanTime - rB.meanTime
    );
  };

  const runes: (RouteMaterial & { count: number })[] = [];
  if (ctx.pool.runes.length > 0 && bases > 1e-6) {
    for (const r of ctx.pool.runes) {
      const entry = { name: r.name, nameZh: r.nameZh, iconPath: r.iconPath, count: bases };
      runes.push(entry);
      const prev = shopping.get(r.name);
      shopping.set(r.name, { ...entry, count: (prev?.count ?? 0) + bases });
    }
  }

  return {
    mode: sol.mode,
    steps: [...steps.entries()]
      .sort(compareSteps)
      .map(([id, s]) => {
        const situations = s.situations.sort((a, b) => {
          if (a.id === startSituationId) return -1;
          if (b.id === startSituationId) return 1;
          return b.visits - a.visits;
        });
        const afterRestartOnly = splitStart && !s.isStartOnly && s.stepId === startBaseStepId && s.ownVisits === 0;
        return {
          id,
          stepId: s.stepId,
          ...(s.isStartOnly ? { isStartOnly: true as const } : {}),
          ...(afterRestartOnly ? { afterRestartOnly: true as const } : {}),
          icons: situations[0].materials.length > 0 ? situations[0].materials.map((m) => m.iconPath) : [ctx.pool.base.iconPath],
          uses: s.uses,
          situations,
        };
      }),
    shopping: [...shopping.values()].sort((a, b) => b.count - a.count),
    bases,
    ...(runes.length > 0 ? { runes } : {}),
    baseRarity: ctx.profile.minRarity,
    expectedSteps: sol.stepV[startId],
    expectedCost: isCost ? sol.costV[startId] : 0,
    startSituationId,
    restartSituationId,
    magic: ctx.rareStart ? null : start,
    rare: ctx.rareStart && start ? { ...start, ...keep() } : null,
    ...(ctx.pools.length > 0
      ? {
          poolGroups: Object.fromEntries(
            ctx.pools.map((p) => [
              p.targetIdx,
              {
                sym: p.symMembers.map((m) => m.group),
                extra: p.extraMember?.group ?? null,
                extra2: p.extra2Member?.group ?? null,
              },
            ])
          ),
        }
      : {}),
  };
}

/** Which of the player's own junk went tells outcomes apart where it is known; the level of the rest does otherwise. */
const tellApart = (o: RouteOutcome, removed: readonly (string | null)[], note: LowJunk): RouteOutcome =>
  removed.every((id) => id !== null) ? { ...o, removed } : { ...o, note };

function toneRank(o: RouteOutcome): number {
  return { good: 0, neutral: 1, loss: 2, brick: 3 }[o.tone];
}
