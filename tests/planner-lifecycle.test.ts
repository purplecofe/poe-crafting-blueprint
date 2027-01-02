import { describe, expect, it } from 'vitest';
import type { PriceSnapshot } from '../src/data/types';
import type { PolicyGraphModel } from '../src/solver/policyGraphExtractor';
import type { RouteMap } from '../src/solver/routeMap';
import {
  reducePriceArrival,
  reducePriceFailure,
  reduceSelectPlanMode,
  reduceWorkerMessage,
} from '../src/ui/plannerLifecycle';

const DUMMY_ROUTE = {} as RouteMap;
const DUMMY_MODEL = {} as PolicyGraphModel;
const SNAP_OLD: PriceSnapshot = {
  league: 'Test',
  updatedAt: '2027-01-01T00:00:00.000Z',
  rates: { exalted: 100, chaos: 10 },
  pricesDiv: {},
};
const SNAP_NEW: PriceSnapshot = {
  ...SNAP_OLD,
  updatedAt: '2027-01-02T00:00:00.000Z',
};

describe('plannerLifecycle reducers', () => {
  it('never lets STARTS clear a solve or improve deadline (#87 regression)', () => {
    const afterDraft = reduceWorkerMessage(
      { type: 'STARTS', starts: [] },
      { hasDraft: true, inRoute: false, targets: [] }
    );
    expect(afterDraft).toMatchObject({ kind: 'update', deadline: 'keep', hasDraft: true, markIdle: false, clearRoute: false });

    const afterRefined = reduceWorkerMessage(
      { type: 'STARTS', starts: [] },
      { hasDraft: false, inRoute: true, targets: [] }
    );
    expect(afterRefined).toMatchObject({ kind: 'update', deadline: 'keep', hasDraft: false, markIdle: false, clearRoute: false });
  });

  it('holds automatic price updates while following a route, and applies manual refreshes immediately (#71 regression)', () => {
    const held = reducePriceArrival(
      { priceSnapshot: SNAP_OLD, planMode: 'balanced', priceFallbackFrom: null },
      SNAP_NEW,
      { auto: true, inRoute: true }
    );
    expect(held).toEqual({
      priceSnapshot: SNAP_OLD,
      heldPrices: SNAP_NEW,
      priceStatus: 'ready',
      planMode: 'balanced',
      priceFallbackFrom: null,
    });

    const manual = reducePriceArrival(
      { priceSnapshot: SNAP_OLD, planMode: 'balanced', priceFallbackFrom: null },
      SNAP_NEW,
      { auto: false, inRoute: true }
    );
    expect(manual).toEqual({
      priceSnapshot: SNAP_NEW,
      heldPrices: null,
      priceStatus: 'ready',
      planMode: 'balanced',
      priceFallbackFrom: null,
    });
  });

  it('does not undo an explicit mode choice when a retried price fetch arrives (4d670a3 regression)', () => {
    const failed = reducePriceFailure({
      priceSnapshot: null,
      planMode: 'balanced',
      priceFallbackFrom: null,
    });
    expect(failed).toEqual({
      priceStatus: 'error',
      planMode: 'steps',
      priceFallbackFrom: 'balanced',
    });

    const picked = reduceSelectPlanMode(
      { priceSnapshot: null, heldPrices: null, priceStatus: failed.priceStatus },
      'steps'
    );
    expect(picked).toEqual({
      planMode: 'steps',
      priceFallbackFrom: null,
      shouldFetchPrices: false,
    });

    const arrived = reducePriceArrival(
      { priceSnapshot: null, planMode: picked.planMode, priceFallbackFrom: picked.priceFallbackFrom },
      SNAP_NEW,
      { auto: false, inRoute: false }
    );
    expect(arrived.planMode).toBe('steps');
    expect(arrived.priceFallbackFrom).toBeNull();
  });

  it('clears follow-along on non-draft SOLVED and preserves followed draft when a better route arrives (f0515f2 regression)', () => {
    const first = reduceWorkerMessage(
      { type: 'SOLVED', model: DUMMY_MODEL, route: DUMMY_ROUTE, skippedWhittling: true, improving: true },
      { hasDraft: false, inRoute: true, targets: [] }
    );
    expect(first).toMatchObject({
      kind: 'solved',
      storeAsBetter: false,
      clearRoute: true,
      resetShown: true,
      hasDraft: true,
      deadline: 'startImprove',
      setDone: true,
      attachSettleOnError: true,
      markIdle: false,
    });

    const betterWhileFollowing = reduceWorkerMessage(
      { type: 'SOLVED', model: DUMMY_MODEL, route: DUMMY_ROUTE, skippedWhittling: false, improving: false },
      { hasDraft: true, inRoute: true, targets: [] }
    );
    expect(betterWhileFollowing).toMatchObject({
      kind: 'solved',
      storeAsBetter: true,
      clearRoute: false,
      resetShown: false,
      hasDraft: false,
      deadline: 'clear',
    });

    const err = reduceWorkerMessage(
      { type: 'ERROR', error: { code: 'workerCrashed' } },
      { hasDraft: false, inRoute: true, targets: [] }
    );
    expect(err).toEqual({ kind: 'fail', error: { code: 'workerCrashed' }, deadline: 'clear' });
  });

  it('clears the improve deadline on DRAFT_KEPT and marks worker idle on REFINED without touching deadline', () => {
    const kept = reduceWorkerMessage(
      { type: 'DRAFT_KEPT' },
      { hasDraft: true, inRoute: true, targets: [] }
    );
    expect(kept).toEqual({
      kind: 'update',
      patch: { improving: false },
      hasDraft: false,
      deadline: 'clear',
      markIdle: false,
      clearRoute: false,
    });

    const refined = reduceWorkerMessage(
      { type: 'REFINED', count: null },
      { hasDraft: false, inRoute: false, targets: [] }
    );
    expect(refined).toEqual({
      kind: 'update',
      patch: { refined: { type: 'REFINED', count: null } },
      hasDraft: false,
      deadline: 'keep',
      markIdle: true,
      clearRoute: false,
    });
  });
});
