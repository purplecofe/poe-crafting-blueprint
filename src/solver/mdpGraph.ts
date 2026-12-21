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
  const root = ctx.magicStart?.salvage ? ctx.magicStart.state : startStateC();
  const rootKey = stateKeyC(root);

  const keyToId = new Map<string, number>();
  const states: LevelCState[] = [root];
  const stateKeys: string[] = [rootKey];
  const isGoalArr: boolean[] = [isGoalStateC(root, ctx.fullMask)];
  keyToId.set(rootKey, 0);

  if (ctx.magicStart && !ctx.magicStart.salvage) {
    const magicKey = stateKeyC(ctx.magicStart.state);
    if (!keyToId.has(magicKey)) {
      keyToId.set(magicKey, states.length);
      states.push(ctx.magicStart.state);
      stateKeys.push(magicKey);
      isGoalArr.push(isGoalStateC(ctx.magicStart.state, ctx.fullMask));
    }
  }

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
    if (isGoalStateC(st, ctx.fullMask)) {
      isGoalArr[id] = true;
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
        let tid = keyToId.get(tr.key);
        if (tid === undefined) {
          tid = states.length;
          keyToId.set(tr.key, tid);
          states.push(tr.state);
          stateKeys.push(tr.key);
          isGoalArr.push(isGoalStateC(tr.state, ctx.fullMask));
        }
        targets[i] = tid;
        probs[i] = tr.prob;
      }
      if (Math.abs(pSum - 1.0) > 1e-6) probErrorCount++;
      numTransitions += targets.length;
      compiled.push({ name: act.action, isRestart: act.isRestart, targets, probs });
    }
    actionsByState.push(compiled);
  }

  const startId = ctx.magicStart ? keyToId.get(stateKeyC(ctx.magicStart.state))! : 0;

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
