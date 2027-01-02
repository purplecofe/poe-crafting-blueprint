import type { PlanMode, PricedMode } from '../data/effort';
import type { PriceSnapshot } from '../data/types';
import type { ErrorDetail } from '../errors';
import type { RouteMap } from '../solver/routeMap';
import type { WorkerResponse } from '../solver/solver.worker';
import type { StartValue } from '../solver/startValues';
import type { AffixKind } from './affixes';

/** A route refers to targets by index, so keep the affixes it was solved for while a newer one is computed. */
export type Solved = {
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

/** Apply a change to whichever route the worker is still working on. */
export const updateLatest = (s: Solved, change: Partial<Solved>): Solved =>
  s.better ? { ...s, better: { ...s.better, ...change } } : { ...s, ...change };

export const NOT_REFINED: Solved['refined'] = { type: 'REFINED', count: null };

export type PriceStatus = 'idle' | 'loading' | 'ready' | 'error';

export type DeadlineAction = 'keep' | 'clear' | 'startImprove';

export type WorkerEffect =
  | { readonly kind: 'fail'; readonly error: ErrorDetail; readonly deadline: 'clear' }
  | {
      readonly kind: 'solved';
      readonly solved: Solved;
      readonly storeAsBetter: boolean;
      readonly clearRoute: boolean;
      readonly resetShown: boolean;
      readonly hasDraft: boolean;
      readonly deadline: 'clear' | 'startImprove';
      readonly setDone: true;
      readonly attachSettleOnError: true;
      readonly markIdle: false;
    }
  | {
      readonly kind: 'update';
      readonly patch: Partial<Solved>;
      readonly hasDraft: boolean;
      readonly deadline: 'keep' | 'clear';
      readonly markIdle: boolean;
      readonly clearRoute: false;
    }
  | { readonly kind: 'ignore'; readonly deadline: 'keep' };

/**
 * Pure reducer for messages coming back from `solver.worker.ts`.
 * Only `SOLVED`, `DRAFT_KEPT`, and `ERROR` own the solve/improve deadline; `STARTS` and `REFINED` must leave it alone.
 */
export function reduceWorkerMessage(
  msg: WorkerResponse,
  ctx: {
    readonly hasDraft: boolean;
    readonly inRoute: boolean;
    readonly targets: readonly AffixKind[];
  }
): WorkerEffect {
  switch (msg.type) {
    case 'ERROR':
      return { kind: 'fail', error: msg.error, deadline: 'clear' };
    case 'SOLVED': {
      const next: Solved = {
        map: msg.route,
        targets: ctx.targets,
        refined: null,
        skippedWhittling: msg.skippedWhittling,
        improving: msg.improving,
        better: null,
        starts: [],
      };
      const storeAsBetter = ctx.hasDraft && ctx.inRoute;
      return {
        kind: 'solved',
        solved: next,
        storeAsBetter,
        clearRoute: !storeAsBetter,
        resetShown: !storeAsBetter,
        hasDraft: msg.improving,
        deadline: msg.improving ? 'startImprove' : 'clear',
        setDone: true,
        attachSettleOnError: true,
        markIdle: false,
      };
    }
    case 'DRAFT_KEPT':
      return {
        kind: 'update',
        patch: { improving: false },
        hasDraft: false,
        deadline: 'clear',
        markIdle: false,
        clearRoute: false,
      };
    case 'STARTS':
      return {
        kind: 'update',
        patch: { starts: msg.starts },
        hasDraft: ctx.hasDraft,
        deadline: 'keep',
        markIdle: false,
        clearRoute: false,
      };
    case 'REFINED':
      return {
        kind: 'update',
        patch: { refined: msg },
        hasDraft: ctx.hasDraft,
        deadline: 'keep',
        markIdle: true,
        clearRoute: false,
      };
    case 'MC_PROGRESS':
    case 'MC_RESULT':
      return { kind: 'ignore', deadline: 'keep' };
    default: {
      const _exhaustive: never = msg;
      return _exhaustive;
    }
  }
}

export interface PriceState {
  readonly priceSnapshot: PriceSnapshot | null;
  readonly heldPrices: PriceSnapshot | null;
  readonly planMode: PlanMode;
  readonly priceFallbackFrom: PricedMode | null;
}

/**
 * Automatic price updates wait in `heldPrices` while the player is following a route.
 * Manual refreshes apply at once. A fallback mode is restored only if it has not been overridden.
 */
export function reducePriceArrival(
  state: Pick<PriceState, 'priceSnapshot' | 'planMode' | 'priceFallbackFrom'>,
  snapshot: PriceSnapshot,
  opts: { readonly auto: boolean; readonly inRoute: boolean }
): PriceState & { readonly priceStatus: 'ready' } {
  const hold = opts.auto && opts.inRoute;
  const restored = state.priceFallbackFrom;
  return {
    priceSnapshot: hold ? state.priceSnapshot : snapshot,
    heldPrices: hold ? snapshot : null,
    priceStatus: 'ready',
    planMode: restored ?? state.planMode,
    priceFallbackFrom: null,
  };
}

export function reducePriceFailure(
  state: Pick<PriceState, 'priceSnapshot' | 'planMode' | 'priceFallbackFrom'>
): Pick<PriceState, 'planMode' | 'priceFallbackFrom'> & { readonly priceStatus: 'error' } {
  if (state.priceSnapshot) {
    return {
      priceStatus: 'error',
      planMode: state.planMode,
      priceFallbackFrom: state.priceFallbackFrom,
    };
  }
  const wanted = state.planMode !== 'steps' ? state.planMode : state.priceFallbackFrom;
  return {
    priceStatus: 'error',
    planMode: wanted ? 'steps' : state.planMode,
    priceFallbackFrom: wanted ?? null,
  };
}

export function reduceSelectPlanMode(
  state: {
    readonly priceSnapshot: PriceSnapshot | null;
    readonly heldPrices: PriceSnapshot | null;
    readonly priceStatus: PriceStatus;
  },
  next: PlanMode
): {
  readonly planMode: PlanMode;
  readonly priceFallbackFrom: null;
  readonly shouldFetchPrices: boolean;
} {
  return {
    planMode: next,
    priceFallbackFrom: null,
    shouldFetchPrices: next !== 'steps' && !state.priceSnapshot && !state.heldPrices && state.priceStatus !== 'loading',
  };
}
