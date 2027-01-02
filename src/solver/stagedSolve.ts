import { AppError, errorDetail } from '../errors';
import { desPoolJunkCode, desPoolJunkOf } from '../data/pools';
import { checkLevelCFields, type CraftingGoal, type LevelCState, type ResolvedWeaponPool } from '../data/types';
import { desJunkCode, desJunkOf, FORGET_AFTER, fracJunkCode, fracJunkOf, resolveGoalContext, stateKeyC } from '../rules/transitionEngine';
import type { SolverSolution } from './howardSolver';
import { buildMdpGraph, MAX_STATES, type MdpGraph } from './mdpGraph';
import { solvePolicy } from './solveRoute';

/** How long the page may be without a route before a simpler one is worked out first. */
const DRAFT_AFTER_MS = 3_000;

const WHITTLING = 'omen_whittling';

export interface SolvedGoal {
  readonly graph: MdpGraph;
  readonly sol: SolverSolution;
  /** The route never uses Omen of Whittling, although the player allows it. */
  readonly skippedWhittling: boolean;
}

interface SolveOptions {
  readonly maxStates?: number;
  readonly draftAfterMs?: number;
  /** Called with a simpler solution when the exact one takes long. It is the result when no better one fits. */
  readonly onDraft?: (draft: SolvedGoal) => void;
}

/**
 * Solve a goal as exactly as fits. Two things can go when it is too big:
 * - What is remembered of the player's own junk. The refined count still says what the route really costs.
 * - Omen of Whittling. Planning around it means telling low-level junk from the rest, which multiplies the states.
 *   Most routes hardly miss it, but some take far more uses without it, so it comes back whenever there is room.
 *
 * Dropping both also gives a quick first answer, and a good place to start the exact search from.
 */
export function solveStaged(pool: ResolvedWeaponPool, goal: CraftingGoal, opts: SolveOptions = {}): SolvedGoal {
  const { maxStates = MAX_STATES, draftAfterMs = DRAFT_AFTER_MS, onDraft } = opts;
  const { trackLow } = resolveGoalContext(pool, goal, 0);

  let draft = null as SolvedGoal | null;
  let triedDraft = !trackLow && !goal.rareStart;
  const makeDraft = () => {
    if (triedDraft) return;
    triedDraft = true;
    const simple = trackLow ? { ...goal, disabledCurrencies: [...(goal.disabledCurrencies ?? []), WHITTLING] } : goal;
    const graph = buildMdpGraph(resolveGoalContext(pool, simple, 0), maxStates);
    // An item that cannot be replaced may need the omen to be safe, which says nothing about the real goal.
    if (!graph.isGoal.includes(1)) return;
    draft = { graph, sol: solvePolicy(graph), skippedWhittling: trackLow };
    onDraft?.(draft);
  };

  let graph: MdpGraph | null = null;
  let tooBig: unknown;
  for (let forgetAfter = goal.rareStart ? FORGET_AFTER : 0; !graph && forgetAfter >= 0; forgetAfter--) {
    if (forgetAfter === 0 && draft && !draft.skippedWhittling) return draft;
    try {
      graph = buildMdpGraph(resolveGoalContext(pool, goal, forgetAfter), maxStates, { afterMs: draftAfterMs, run: makeDraft });
    } catch (err) {
      if (errorDetail(err).code !== 'tooManyStates') throw err;
      tooBig = err;
      makeDraft();
    }
  }
  if (!graph) {
    if (draft) return draft;
    throw tooBig;
  }
  if (!graph.isGoal.includes(1)) {
    const { ownStart, canRestart } = graph.ctx;
    throw new AppError({ code: !ownStart ? 'unreachable' : canRestart ? 'startUnreachable' : 'noSafeRoute' });
  }
  const guess = draft ? costsFrom(draft, graph) : undefined;
  return { graph, sol: solvePolicy(graph, { guess }), skippedWhittling: false };
}

/** What each state of `graph` costs in a draft that does not tell low-level junk from the rest. */
function costsFrom(draft: SolvedGoal, graph: MdpGraph): Float64Array {
  const { V, restartPenalty } = draft.sol;
  const costOf = (st: LevelCState) => {
    const id = draft.graph.keyToId.get(stateKeyC(st));
    return id === undefined ? null : V[id];
  };
  return Float64Array.from(graph.states, (st, s) => {
    if (graph.isGoal[s]) return 0;
    const plain = draft.skippedWhittling ? withoutLowJunk(st) : st;
    // The draft forgets the player's own junk as soon as any of it goes.
    return costOf(plain) ?? costOf({ ...plain, known: 0, kfrac: 0 }) ?? V[0] + restartPenalty;
  });
}

checkLevelCFields({
  rarity: 'keep',
  mask: 'keep',
  lowP: 'clear',
  highP: 'merge',
  lowS: 'clear',
  highS: 'merge',
  blk: 'keep',
  blk2: 'keep',
  fracId: 'clearLow',
  desSlot: 'clearLow',
  craftedId: 'keep',
  known: 'keep',
  kfrac: 'keep',
  poolBits: 'keep',
});

/** The same item when every piece of junk counts as high-level. */
function withoutLowJunk(st: LevelCState): LevelCState {
  const locked = fracJunkOf(st.fracId);
  const abyss = desJunkOf(st.desSlot);
  const poolJunk = desPoolJunkOf(st.desSlot);
  return {
    ...st,
    lowP: 0,
    highP: st.lowP + st.highP,
    lowS: 0,
    highS: st.lowS + st.highS,
    fracId: locked ? fracJunkCode(locked.side, false) : st.fracId,
    desSlot: abyss ? desJunkCode(abyss.side, abyss.jams, false) : poolJunk ? desPoolJunkCode(poolJunk.poolIdx, poolJunk.kind, false) : st.desSlot,
  };
}
