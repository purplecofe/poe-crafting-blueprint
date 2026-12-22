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

export function buildMdpGraph(ctx: ResolvedGoalContext, maxStates = 120000): MdpGraph {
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
      isGoalArr.push(isGoalStateC(state, ctx.fullMask));
    }
    return id;
  };

  // State 0 is the white base that every restart returns to.
  const root = startStateC();
  intern(root, stateKeyC(root));
  const startId = ctx.magicStart ? intern(ctx.magicStart.state, stateKeyC(ctx.magicStart.state)) : 0;

  const actionsByState: CompiledAction[][] = [];
  let numTransitions = 0;
  let probErrorCount = 0;

  let head = 0;
  while (head < states.length) {
    if (states.length > maxStates) {
      throw new AppError({ code: 'tooManyStates', max: maxStates });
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
