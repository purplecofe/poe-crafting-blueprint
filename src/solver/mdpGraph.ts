import { AppError } from '../errors';
import type { LevelCState } from '../data/types';
import {
  enumerateActionsC,
  isGoalStateC,
  startStateC,
  stateKeyC,
  type ResolvedGoalContext,
} from '../rules/transitionEngine';

export interface CompiledAction {
  readonly name: string;
  readonly isRestart: boolean;
  readonly targets: Int32Array;
  readonly probs: Float64Array;
}

export interface MdpGraph {
  readonly ctx: ResolvedGoalContext;
  /** 0 for a white base, and for a player's own item that cannot be replaced by one. */
  readonly startId: number;
  readonly numStates: number;
  readonly numTransitions: number;
  readonly probErrorCount: number;
  readonly states: readonly LevelCState[];
  readonly stateKeys: readonly string[];
  readonly keyToId: ReadonlyMap<string, number>;
  readonly isGoal: Uint8Array;
  readonly actionsByState: readonly (readonly CompiledAction[])[];
  readonly buildMs: number;
}

/**
 * For an item that cannot be replaced: drop every action that could leave it with no way to the goal, so that
 * whatever is left always gets there. Only the start remains when even that is impossible.
 */
function withoutDeadEnds(actionsByState: readonly (readonly CompiledAction[])[], isGoal: readonly boolean[]) {
  const n = actionsByState.length;
  const from: number[][] = Array.from({ length: n }, () => []);
  actionsByState.forEach((acts, s) => acts.forEach((a) => a.targets.forEach((t) => from[t].push(s))));
  let safe = new Uint8Array(n).fill(1);
  let allowed = actionsByState;
  for (let left = n; ; ) {
    allowed = allowed.map((acts, s) => (safe[s] ? acts.filter((a) => a.targets.every((t) => safe[t])) : []));
    const reaches = new Uint8Array(n);
    const queue: number[] = [];
    isGoal.forEach((goal, s) => { if (goal) { reaches[s] = 1; queue.push(s); } });
    for (let head = 0; head < queue.length; head++) {
      const t = queue[head];
      for (const s of from[t]) {
        if (reaches[s] || !allowed[s].some((a) => a.targets.includes(t))) continue;
        reaches[s] = 1;
        queue.push(s);
      }
    }
    safe = reaches;
    if (queue.length === left) break;
    left = queue.length;
  }

  // Renumber what can still be reached, the start first.
  const idOf = new Map([[0, 0]]);
  const kept = [0];
  for (let head = 0; head < kept.length; head++) {
    for (const a of allowed[kept[head]]) {
      for (const t of a.targets) if (!idOf.has(t)) idOf.set(t, kept.push(t) - 1);
    }
  }
  return { kept, actions: kept.map((s) => allowed[s].map((a) => ({ ...a, targets: a.targets.map((t) => idOf.get(t)!) }))) };
}

/** Bounds memory more than time; see `bench/state-cap/REPORT.md`. */
export const MAX_STATES = 150_000;

/** `slow.run` is called once, in the middle of the work, when that has taken `slow.afterMs`. */
export function buildMdpGraph(
  ctx: ResolvedGoalContext,
  maxStates = MAX_STATES,
  slow?: { readonly afterMs: number; readonly run: () => void }
): MdpGraph {
  let onSlow = slow?.run;
  const t0 = performance.now();
  const keyToId = new Map<string, number>();
  const states: LevelCState[] = [];
  const stateKeys: string[] = [];
  const isGoalArr: boolean[] = [];
  const intern = (state: LevelCState, key: string): number => {
    let id = keyToId.get(key);
    if (id === undefined) {
      id = states.length;
      keyToId.set(key, id);
      states.push(state);
      stateKeys.push(key);
      isGoalArr.push(isGoalStateC(state, ctx.fullMask, ctx.pools));
    }
    return id;
  };

  // State 0 is the white base that every restart returns to, or the player's own item when there are no restarts.
  const own = ctx.rareStart ?? ctx.magicStart;
  const root = own && !ctx.canRestart ? own.state : startStateC();
  intern(root, stateKeyC(root));
  const startId = own ? intern(own.state, stateKeyC(own.state)) : 0;

  const actionsByState: CompiledAction[][] = [];
  let numTransitions = 0;
  let probErrorCount = 0;

  let head = 0;
  while (head < states.length) {
    if (states.length > maxStates) {
      throw new AppError({ code: 'tooManyStates', max: maxStates });
    }
    if (onSlow && head % 64 === 0 && performance.now() - t0 > slow!.afterMs) {
      onSlow();
      onSlow = undefined;
    }
    const id = head++;
    const st = states[id];
    if (isGoalArr[id]) {
      actionsByState.push([]);
      continue;
    }

    const rawActions = enumerateActionsC(st, ctx);
    const compiled: CompiledAction[] = [];
    for (const act of rawActions) {
      let pSum = 0;
      const targets = new Int32Array(act.transitions.length);
      const probs = new Float64Array(act.transitions.length);
      for (let i = 0; i < act.transitions.length; i++) {
        const tr = act.transitions[i];
        pSum += tr.prob;
        targets[i] = intern(tr.state, tr.key);
        probs[i] = tr.prob;
      }
      if (Math.abs(pSum - 1.0) > 1e-6) probErrorCount++;
      numTransitions += targets.length;
      compiled.push({ name: act.action, isRestart: act.isRestart, targets, probs });
    }
    actionsByState.push(compiled);
  }

  if (own && !ctx.canRestart) {
    const { kept, actions } = withoutDeadEnds(actionsByState, isGoalArr);
    const keys = kept.map((s) => stateKeys[s]);
    ctx.rareRolls.clear();
    return {
      ctx,
      startId,
      numStates: kept.length,
      numTransitions: actions.flat().reduce((sum, a) => sum + a.targets.length, 0),
      probErrorCount,
      states: kept.map((s) => states[s]),
      stateKeys: keys,
      keyToId: new Map(keys.map((key, id) => [key, id])),
      isGoal: Uint8Array.from(kept, (s) => (isGoalArr[s] ? 1 : 0)),
      actionsByState: actions,
      buildMs: performance.now() - t0,
    };
  }

  ctx.rareRolls.clear();
  return {
    ctx,
    startId,
    numStates: states.length,
    numTransitions,
    probErrorCount,
    states,
    stateKeys,
    keyToId,
    isGoal: Uint8Array.from(isGoalArr.map((g) => (g ? 1 : 0))),
    actionsByState,
    buildMs: performance.now() - t0,
  };
}
