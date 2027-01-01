import type { OptimizeMode } from '../data/types';
import type { ActionCostFn } from './actionCost';
import type { CompiledAction, MdpGraph } from './mdpGraph';

export interface SolverSolution {
  readonly mode: OptimizeMode;
  /** What a restart adds, the price of the next item included. */
  readonly restartPenalty: number;
  readonly objective: number;
  /** Actions of the policy, whatever it minimizes. */
  readonly expectedSteps: number;
  /** Money the policy spends; 0 in steps mode. */
  readonly expectedCost: number;
  readonly expectedRestarts: number;
  /** Proven limit on how much more this policy costs than the best one, as a share of the cost. */
  readonly gap: number;
  /** Whether `gap` is small enough to call the policy optimal. */
  readonly converged: boolean;
  readonly outerIters: number;
  readonly totalMatVecs: number;
  readonly solveMs: number;
  readonly nanCount: number;
  /** What the policy minimizes, from each state on. In cost mode this includes the player's time. */
  readonly V: Float64Array;
  /** Actions from each state on. */
  readonly stepV: Float64Array;
  /** Money from each state on; the same as `V` when no `moneyOf` was given. */
  readonly costV: Float64Array;
  readonly policy: Int32Array;
  readonly policyNames: readonly string[];
}

/**
 * One policy as (I - P) x = b, rows divided by their diagonal so it is all ones. Rows are in depth-first
 * post-order: most moves then lead to an earlier row, which is what makes the incomplete LU factors good.
 */
interface PolicySystem {
  readonly n: number;
  /** Row of each state. */
  readonly rowOf: Int32Array;
  readonly rowPtr: Int32Array;
  /** Sorted within each row. */
  readonly colIdx: Int32Array;
  readonly val: Float64Array;
  readonly diagAt: Int32Array;
  /** Incomplete LU factors on the same pattern; L has an implicit unit diagonal. */
  readonly lu: Float64Array;
  /** Actions before the state changes, 0 for goals and restarts. */
  readonly steps: Float64Array;
  /** Normalized action cost before the state changes, 0 for goals and restarts. */
  readonly costRhs: Float64Array;
  readonly wins: Float64Array;
}

const MAX_POLICY_ITERS = 60;
/** Stop once the policy is proven to need at most this much more than the best one. Far below what the estimated weights are worth. */
const MAX_GAP = 1e-3;
/** Change an action only when that saves more than this many actions; smaller gains are within the error of the values. */
const MIN_GAIN = 3e-4;
const EVAL_TOL = 1e-4;
/** Stands in for the cost of a policy whose chance to win is lost in rounding, so that any other looks better. */
const HOPELESS = 1e12;

/** Index of the restart action, or 0 when there is none. */
const restartIndex = (list: readonly CompiledAction[]) => Math.max(0, list.findIndex((a) => a.isRestart));

/** Walk `rev` backwards from the first `count` queued states, marking everything that leads to them. */
function floodBack(rev: readonly (readonly number[])[], queue: Int32Array, count: number, seen: Uint8Array): void {
  let tail = count;
  for (let head = 0; head < tail; head++) {
    for (const v of rev[queue[head]]) {
      if (seen[v]) continue;
      seen[v] = 1;
      queue[tail++] = v;
    }
  }
}

const policyNamesOf = (graph: MdpGraph, policy: Int32Array): string[] =>
  Array.from(policy, (a, s) => (a >= 0 ? graph.actionsByState[s][a].name : 'GOAL'));

function computeForcedRestart(graph: MdpGraph): Uint8Array {
  const n = graph.numStates;
  const rev: number[][] = Array.from({ length: n }, () => []);
  for (let s = 0; s < n; s++) {
    if (graph.isGoal[s]) continue;
    const list = graph.actionsByState[s];
    for (let a = 0; a < list.length; a++) {
      const act = list[a];
      if (act.isRestart) continue;
      for (let i = 0; i < act.targets.length; i++) {
        rev[act.targets[i]].push(s);
      }
    }
  }
  const canReach = new Uint8Array(n);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let s = 0; s < n; s++) {
    if (graph.isGoal[s]) {
      canReach[s] = 1;
      queue[tail++] = s;
    }
  }
  floodBack(rev, queue, tail, canReach);
  const forced = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (!graph.isGoal[s] && !canReach[s]) forced[s] = 1;
  }
  return forced;
}

function breakClosedPolicyCycles(graph: MdpGraph, policy: Int32Array): void {
  const n = graph.numStates;
  const rev: number[][] = Array.from({ length: n }, () => []);
  const reached = new Uint8Array(n);
  const queue = new Int32Array(n);
  let tail = 0;

  for (let s = 0; s < n; s++) {
    if (graph.isGoal[s] || graph.actionsByState[s][policy[s]].isRestart) {
      reached[s] = 1;
      queue[tail++] = s;
      continue;
    }
    const tg = graph.actionsByState[s][policy[s]].targets;
    for (let i = 0; i < tg.length; i++) {
      if (tg[i] !== s) rev[tg[i]].push(s);
    }
  }
  floodBack(rev, queue, tail, reached);
  let stuck: number[] = [];
  for (let s = 0; s < n; s++) {
    if (reached[s]) continue;
    const rIdx = graph.actionsByState[s].findIndex((a) => a.isRestart);
    if (rIdx >= 0) policy[s] = rIdx;
    else stuck.push(s);
  }
  // An item that cannot be replaced has no restart: lead it out through any action that can reach a state with a way out.
  for (let before = -1; stuck.length !== before; ) {
    before = stuck.length;
    stuck = stuck.filter((s) => {
      const out = graph.actionsByState[s].findIndex((a) => a.targets.some((t) => reached[t]));
      if (out < 0) return true;
      policy[s] = out;
      reached[s] = 1;
      return false;
    });
  }
}

function postOrder(graph: MdpGraph, policy: Int32Array): Int32Array {
  const n = graph.numStates;
  const rowOf = new Int32Array(n).fill(-1);
  const nextChild = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let row = 0;
  for (let root = 0; root < n; root++) {
    if (nextChild[root] >= 0) continue;
    let depth = 0;
    stack[0] = root;
    nextChild[root] = 0;
    while (depth >= 0) {
      const s = stack[depth];
      const act = graph.isGoal[s] ? null : graph.actionsByState[s][policy[s]];
      if (act && !act.isRestart && nextChild[s] < act.targets.length) {
        const t = act.targets[nextChild[s]++];
        if (nextChild[t] < 0) {
          nextChild[t] = 0;
          stack[++depth] = t;
        }
      } else {
        rowOf[s] = row++;
        depth--;
      }
    }
  }
  return rowOf;
}

function compilePolicySystem(
  graph: MdpGraph,
  policy: Int32Array,
  costs: readonly Float64Array[]
): PolicySystem {
  const n = graph.numStates;
  const rowOf = postOrder(graph, policy);
  const stateOf = new Int32Array(n);
  for (let s = 0; s < n; s++) stateOf[rowOf[s]] = s;
  const moves = (s: number) => {
    const act = graph.isGoal[s] ? null : graph.actionsByState[s][policy[s]];
    return act && !act.isRestart ? act : null;
  };

  const rowPtr = new Int32Array(n + 1);
  for (let r = 0; r < n; r++) {
    const act = moves(stateOf[r]);
    rowPtr[r + 1] = rowPtr[r] + 1 + (act ? act.targets.reduce((k, t) => k + (t === stateOf[r] ? 0 : 1), 0) : 0);
  }
  const colIdx = new Int32Array(rowPtr[n]);
  const val = new Float64Array(rowPtr[n]);
  const diagAt = new Int32Array(n);
  const steps = new Float64Array(n);
  const costRhs = new Float64Array(n);
  const wins = new Float64Array(n);
  const entry = new Float64Array(n);

  for (let r = 0; r < n; r++) {
    const s = stateOf[r];
    let end = rowPtr[r];
    colIdx[end++] = r;
    entry[r] = 1;
    if (graph.isGoal[s]) wins[r] = 1;
    const act = moves(s);
    if (act) {
      let stay = 0;
      for (let i = 0; i < act.targets.length; i++) if (act.targets[i] === s) stay += act.probs[i];
      const inv = 1 / Math.max(1 - stay, 1e-14);
      steps[r] = inv;
      costRhs[r] = costs[s][policy[s]] * inv;
      for (let i = 0; i < act.targets.length; i++) {
        if (act.targets[i] === s) continue;
        const c = rowOf[act.targets[i]];
        colIdx[end++] = c;
        entry[c] = -act.probs[i] * inv;
      }
    }
    colIdx.subarray(rowPtr[r], end).sort();
    for (let k = rowPtr[r]; k < end; k++) {
      val[k] = entry[colIdx[k]];
      if (colIdx[k] === r) diagAt[r] = k;
    }
  }
  return { n, rowOf, rowPtr, colIdx, val, diagAt, lu: incompleteLu(n, rowPtr, colIdx, val, diagAt), steps, costRhs, wins };
}

/** ILU(0). Safe without pivoting because I - P is an M-matrix. */
function incompleteLu(n: number, rowPtr: Int32Array, colIdx: Int32Array, val: Float64Array, diagAt: Int32Array): Float64Array {
  const lu = Float64Array.from(val);
  const at = new Int32Array(n).fill(-1);
  for (let r = 0; r < n; r++) {
    for (let k = rowPtr[r]; k < rowPtr[r + 1]; k++) at[colIdx[k]] = k;
    for (let k = rowPtr[r]; k < diagAt[r]; k++) {
      const c = colIdx[k];
      const f = (lu[k] /= lu[diagAt[c]]);
      for (let j = diagAt[c] + 1; j < rowPtr[c + 1]; j++) {
        const hit = at[colIdx[j]];
        if (hit >= 0) lu[hit] -= f * lu[j];
      }
    }
    for (let k = rowPtr[r]; k < rowPtr[r + 1]; k++) at[colIdx[k]] = -1;
  }
  return lu;
}

/** out = (LU)^-1 b */
function precondition({ n, rowPtr, colIdx, diagAt, lu }: PolicySystem, b: Float64Array, out: Float64Array): void {
  for (let r = 0; r < n; r++) {
    let sum = b[r];
    for (let k = rowPtr[r]; k < diagAt[r]; k++) sum -= lu[k] * out[colIdx[k]];
    out[r] = sum;
  }
  for (let r = n - 1; r >= 0; r--) {
    let sum = out[r];
    for (let k = diagAt[r] + 1; k < rowPtr[r + 1]; k++) sum -= lu[k] * out[colIdx[k]];
    out[r] = sum / lu[diagAt[r]];
  }
}

function matVec({ n, rowPtr, colIdx, val }: PolicySystem, x: Float64Array, out: Float64Array): void {
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const end = rowPtr[i + 1];
    for (let k = rowPtr[i]; k < end; k++) sum += val[k] * x[colIdx[k]];
    out[i] = sum;
  }
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

const KRYLOV_SIZE = 60;
const KRYLOV_ROUNDS = 10;

/**
 * Improve `x` until no row of `b - A x` is off by more than `tol` times `rowScale[i]`, with ILU-preconditioned GMRES.
 * Each round starts from the true residual, so the next one corrects its rounding.
 */
function solveLinear(
  sys: PolicySystem,
  b: Float64Array,
  x: Float64Array,
  rowScale: Float64Array,
  tol: number,
  rounds: number
): { iters: number; converged: boolean } {
  const { n } = sys;
  const r = new Float64Array(n);
  const update = new Float64Array(n);
  const basis: Float64Array[] = [];
  let iters = 0;
  for (let round = 0; ; round++) {
    matVec(sys, x, r);
    let worst = 0;
    for (let i = 0; i < n; i++) {
      r[i] = b[i] - r[i];
      worst = Math.max(worst, Math.abs(r[i]) / (rowScale[i] || 1));
    }
    if (worst <= tol) return { iters, converged: true };
    if (round === rounds) return { iters, converged: false };

    const norm = Math.sqrt(dot(r, r));
    const first = (basis[0] ??= new Float64Array(n));
    for (let i = 0; i < n; i++) first[i] = r[i] / norm;
    // Column j of the upper triangle left by the rotations, and the residual in the rotated basis.
    const columns: Float64Array[] = [];
    const cos: number[] = [];
    const sin: number[] = [];
    const g = [norm];
    for (let j = 0; j < KRYLOV_SIZE && Math.abs(g[j]) > tol / 2; j++) {
      iters++;
      precondition(sys, basis[j], update);
      const w = (basis[j + 1] ??= new Float64Array(n));
      matVec(sys, update, w);
      const h = new Float64Array(j + 1);
      for (let i = 0; i <= j; i++) {
        const v = basis[i];
        const f = (h[i] = dot(w, v));
        for (let t = 0; t < n; t++) w[t] -= f * v[t];
      }
      const rest = Math.sqrt(dot(w, w));
      if (rest > 0) for (let t = 0; t < n; t++) w[t] /= rest;
      for (let i = 0; i < j; i++) {
        const above = h[i];
        h[i] = cos[i] * above + sin[i] * h[i + 1];
        h[i + 1] = cos[i] * h[i + 1] - sin[i] * above;
      }
      const length = Math.hypot(h[j], rest);
      if (length === 0) break;
      cos.push(h[j] / length);
      sin.push(rest / length);
      h[j] = length;
      columns.push(h);
      g.push(-sin[j] * g[j]);
      g[j] *= cos[j];
    }
    const y = g.slice(0, columns.length);
    r.fill(0);
    for (let j = y.length - 1; j >= 0; j--) {
      for (let k = j + 1; k < y.length; k++) y[j] -= columns[k][j] * y[k];
      y[j] /= columns[j][j];
      for (let i = 0; i < n; i++) r[i] += y[j] * basis[j][i];
    }
    precondition(sys, r, update);
    for (let i = 0; i < n; i++) x[i] += update[i];
  }
}

interface PolicyValue {
  /** Expected actions before the base is finished or thrown away. */
  readonly steps: Float64Array;
  /** Chance to finish the base. Solved for directly: as 1 - P(restart) a rare win would be mostly rounding error. */
  readonly win: Float64Array;
  /** Cost from state 0, restart penalties included. */
  readonly objective: number;
  readonly iters: number;
  readonly converged: boolean;
}

/**
 * Follow `policy` and work out what it costs. `tol` is how far, in actions, any state's value may be from what its
 * action leads to; that bounds the relative error of `objective`. `start` is a nearby solution to begin from.
 * `rounds` limits the work, and with it how close the answer gets.
 */
function evalPolicy(
  graph: MdpGraph,
  policy: Int32Array,
  costs: readonly Float64Array[],
  restartPenaltyNorm: number,
  tol: number,
  start?: PolicyValue,
  rounds = KRYLOV_ROUNDS
): PolicyValue {
  breakClosedPolicyCycles(graph, policy);
  const sys = compilePolicySystem(graph, policy, costs);
  const { n, rowOf } = sys;
  const x = new Float64Array(n);
  const solve = (b: Float64Array, from: Float64Array | undefined, rowScale: Float64Array, eachRow: number) => {
    const out = new Float64Array(n);
    // Goals and restarts keep their exact value, which no longer changes.
    for (let s = 0; s < n; s++) x[rowOf[s]] = from && sys.steps[rowOf[s]] > 0 ? from[s] : b[rowOf[s]];
    const { iters: used, converged: ok } = solveLinear(sys, b, x, rowScale, eachRow, rounds);
    iters += used;
    converged &&= ok;
    for (let s = 0; s < n; s++) out[s] = x[rowOf[s]];
    return out;
  };
  let iters = 0;
  let converged = true;
  const steps = solve(sys.costRhs, start?.steps, sys.costRhs, tol / 2);
  let win = start?.win;
  let objective = start?.objective ?? 1;
  // An error in the chance to win counts once per unit cost of the whole route, so a rarer win has to be more exact.
  for (let guess = 0; guess < objective + restartPenaltyNorm; ) {
    guess = 2 * (objective + restartPenaltyNorm);
    win = solve(sys.wins, win, sys.steps, tol / 2 / guess).map((p) => Math.min(p, 1));
    objective = (steps[0] + (1 - win[0]) * restartPenaltyNorm) / win[0];
    if (!(win[0] > 0)) return { steps, win, objective: HOPELESS, iters, converged: false };
    if (objective === 0) break;
  }
  return { steps, win: win!, objective, iters, converged };
}

function warmInitPolicy(
  graph: MdpGraph,
  costs: readonly Float64Array[],
  forcedRestart: Uint8Array,
  restartPenaltyNorm: number,
  maxNormCost: number,
  isUnit: boolean,
  policy: Int32Array
): number {
  const n = graph.numStates;
  const V = new Float64Array(n);
  let rInit = 80000 * (isUnit ? 1 : Math.max(1, Math.sqrt(maxNormCost)));
  let totalSweeps = 0;
  const restartIdx = graph.actionsByState.map(restartIndex);

  for (let attempt = 0; attempt < 6; attempt++) {
    const restartVal = rInit + restartPenaltyNorm;
    V.fill(restartVal);
    for (let s = 0; s < n; s++) if (graph.isGoal[s]) V[s] = 0;

    for (let sw = 0; sw < 25; sw++) {
      totalSweeps++;
      for (let s = n - 1; s >= 0; s--) {
        if (graph.isGoal[s]) {
          V[s] = 0;
          policy[s] = -1;
          continue;
        }
        const list = graph.actionsByState[s];
        let bestIdx = restartIdx[s];
        if (forcedRestart[s]) {
          policy[s] = bestIdx;
          V[s] = restartVal;
          continue;
        }
        let bestQ = list[bestIdx].isRestart ? restartVal : Infinity;
        for (let a = 0; a < list.length; a++) {
          if (list[a].isRestart) continue;
          const q = actionQValue(graph, s, a, V, restartVal, costs[s][a]);
          const gain = isUnit ? MIN_GAIN : MIN_GAIN * Math.max(costs[s][a], 1e-12);
          // A smaller gain could be rounding error, and following those can lead around in circles.
          if (q < bestQ - gain) {
            bestQ = q;
            bestIdx = a;
          }
        }
        V[s] = bestQ;
        policy[s] = bestIdx;
      }
    }
    if (policy[0] >= 0 && !graph.actionsByState[0][policy[0]].isRestart && V[0] < restartVal - 1e-6) {
      break;
    }
    rInit *= 4;
  }

  breakClosedPolicyCycles(graph, policy);
  return totalSweeps;
}

/**
 * The graph's transitions in contiguous arrays, with self-loops summed up front. Value sweeps read every
 * transition dozens of times, and following one object per action costs more than the arithmetic.
 */
interface FlatTransitions {
  /** Index of each state's first action. */
  readonly firstAction: Int32Array;
  readonly isRestart: Uint8Array;
  readonly selfProb: Float64Array;
  /** Action `a` owns `targets` and `probs` from `start[a]` up to `start[a + 1]`. */
  readonly start: Int32Array;
  readonly targets: Int32Array;
  readonly probs: Float64Array;
}

const flatByGraph = new WeakMap<MdpGraph, FlatTransitions>();

function flatten(graph: MdpGraph): FlatTransitions {
  const numActions = graph.actionsByState.reduce((sum, list) => sum + list.length, 0);
  const flat: FlatTransitions = {
    firstAction: new Int32Array(graph.numStates),
    isRestart: new Uint8Array(numActions),
    selfProb: new Float64Array(numActions),
    start: new Int32Array(numActions + 1),
    targets: new Int32Array(graph.numTransitions),
    probs: new Float64Array(graph.numTransitions),
  };
  let a = 0;
  let end = 0;
  graph.actionsByState.forEach((list, s) => {
    flat.firstAction[s] = a;
    for (const act of list) {
      if (act.isRestart) flat.isRestart[a] = 1;
      for (let i = 0; i < act.targets.length; i++) {
        if (act.targets[i] === s) {
          flat.selfProb[a] += act.probs[i];
        } else {
          flat.targets[end] = act.targets[i];
          flat.probs[end++] = act.probs[i];
        }
      }
      flat.start[++a] = end;
    }
  });
  return flat;
}

function flatOf(graph: MdpGraph): FlatTransitions {
  let flat = flatByGraph.get(graph);
  if (!flat) flatByGraph.set(graph, (flat = flatten(graph)));
  return flat;
}

export function actionQValue(
  graph: MdpGraph,
  stateId: number,
  actionIdx: number,
  V: Float64Array,
  restartVal: number,
  cost = 1
): number {
  const flat = flatOf(graph);
  const a = flat.firstAction[stateId] + actionIdx;
  if (flat.isRestart[a]) return restartVal;
  const { targets, probs } = flat;
  const end = flat.start[a + 1];
  let sum = cost;
  for (let i = flat.start[a]; i < end; i++) sum += probs[i] * V[targets[i]];
  const selfP = flat.selfProb[a];
  return selfP < 1 - 1e-12 ? sum / (1 - selfP) : Infinity;
}

/**
 * Policy iteration that proves how good its answer is for general non-negative action costs.
 *
 * Internally scales all costs by `cScale = min_{c > 0} c(s, a)` so every positive cost and RHS row is >= 1
 * (keeping GMRES's stopping check aligned with relative residuals). Let `r = max_s max(0, V[s] - restartVal)`
 * charged onto every exit from state 0. Then `eps = max((move * V[s] - nextV + charge) / c - 1)` gives a
 * dimensionless lower bound `V(start) / (1 + eps)` that degenerates identically to Steps Mode when all costs = 1.
 *
 * `warmPolicy` and `guess` (a rough cost from every state, say from a simpler version of the goal, in the units of
 * `costOf`) only decide where the search starts, so the proof does not depend on them.
 */
export function solveMdp(
  graph: MdpGraph,
  {
    restartPenalty = 0,
    costOf,
    moneyOf,
    mode = 'steps',
    warmPolicy,
    guess,
  }: {
    restartPenalty?: number;
    /** What to minimize, restarts included; one per action and nothing per restart when omitted. */
    costOf?: ActionCostFn;
    /** The part of `costOf` that is money, when it also counts time. */
    moneyOf?: ActionCostFn;
    mode?: OptimizeMode;
    warmPolicy?: Int32Array;
    guess?: Float64Array;
  } = {}
): SolverSolution {
  const t0 = performance.now();
  const n = graph.numStates;
  const isUnit = !costOf;
  const rawCosts: Float64Array[] = graph.actionsByState.map((acts, s) =>
    Float64Array.from(acts, (act, a) => (act.isRestart ? 0 : costOf ? costOf(s, a) : 1))
  );
  const restartCost = restartPenalty + restartCostOf(graph, costOf);

  let minAll = Infinity;
  let minZero = Infinity;
  let maxCost = 0;
  if (!isUnit) {
    for (let s = 0; s < n; s++) {
      const acts = graph.actionsByState[s];
      const row = rawCosts[s];
      for (let a = 0; a < acts.length; a++) {
        if (acts[a].isRestart) continue;
        const c = row[a];
        if (c > maxCost) maxCost = c;
        if (c > 0 && c < minAll) minAll = c;
        if (s === 0 && c > 0 && c < minZero) minZero = c;
      }
    }
  }
  const cScale = isUnit ? 1 : Number.isFinite(minAll) ? minAll : 1;
  const minZeroNorm = isUnit ? 1 : Number.isFinite(minZero) ? minZero / cScale : 1;
  const costs = cScale === 1 ? rawCosts : rawCosts.map((row) => Float64Array.from(row, (v) => v / cScale));
  const restartPenaltyNorm = restartCost / cScale;
  const maxNormCost = isUnit ? 1 : Math.max(maxCost, restartCost) / cScale;

  const policy = new Int32Array(n);
  let totalMatVecs = 0;
  const warm = warmPolicy?.length === n;
  if (warm) {
    policy.set(warmPolicy);
    breakClosedPolicyCycles(graph, policy);
  } else if (guess) {
    graph.actionsByState.forEach((list, s) => { policy[s] = graph.isGoal[s] ? -1 : restartIndex(list); });
    improvePolicy(graph, costs, guess.map((v) => v / cScale), restartPenaltyNorm, minZeroNorm, isUnit, policy);
  } else {
    totalMatVecs = warmInitPolicy(graph, costs, computeForcedRestart(graph), restartPenaltyNorm, maxNormCost, isUnit, policy);
  }

  const V = new Float64Array(n);
  let value: PolicyValue | undefined;
  let best: { policy: Int32Array; value: PolicyValue; V: Float64Array } | null = null;
  let lower = 0;
  let gap = Infinity;
  let outerIters = 0;

  while (outerIters < MAX_POLICY_ITERS) {
    outerIters++;
    // The very first policy can be so poor that its exact cost takes longer than all later rounds together.
    const rounds = outerIters === 1 && !warm && !guess ? 1 : KRYLOV_ROUNDS;
    value = evalPolicy(graph, policy, costs, restartPenaltyNorm, EVAL_TOL, value, rounds);
    totalMatVecs += value.iters;
    for (let s = 0; s < n; s++) {
      V[s] = graph.isGoal[s] ? 0 : value.steps[s] + (1 - value.win[s]) * (value.objective + restartPenaltyNorm);
    }
    // On a tie the later one wins, because its values are the ones the proof below is about.
    const better = !best?.value.converged || value.objective <= best.value.objective * (1 + EVAL_TOL);
    if (!best || (value.converged && better)) {
      best = { policy: Int32Array.from(policy), value, V: Float64Array.from(V) };
    }

    const { eps, changed } = improvePolicy(graph, costs, V, restartPenaltyNorm, minZeroNorm, isUnit, policy);
    if (Number.isFinite(eps)) lower = Math.max(lower, V[0] / (1 + eps));
    gap = best.V[0] === 0 && lower === 0 ? 0 : lower > 0 ? Math.max(0, best.V[0] / lower - 1) : Infinity;
    if ((gap <= MAX_GAP || changed === 0) && (value.converged || outerIters > 1)) break;
  }

  const chosen = best!;
  const { steps, win } = chosen.value;
  const expectedNorm = steps[0] / win[0];
  const expectedTotal = expectedNorm * cScale;
  const scaledV = cScale === 1 ? chosen.V : Float64Array.from(chosen.V, (v) => v * cScale);
  const stepV =
    mode === 'steps'
      ? Float64Array.from(chosen.V, (_, s) => (graph.isGoal[s] ? 0 : (steps[s] + (1 - win[s]) * expectedNorm) * cScale))
      : valuesUnder(graph, chosen.policy, (s, a) => (graph.actionsByState[s][a].isRestart ? 0 : 1));
  const costV = moneyOf ? valuesUnder(graph, chosen.policy, moneyOf) : scaledV;
  let nanCount = 0;
  for (const v of scaledV) if (!Number.isFinite(v) || v < -1e-4) nanCount++;
  return {
    mode,
    restartPenalty: restartCost,
    objective: chosen.value.objective * cScale,
    expectedSteps: mode === 'steps' ? expectedTotal : stepV[0],
    expectedCost: mode === 'cost' ? (moneyOf ? costV[0] : expectedTotal) : 0,
    expectedRestarts: (1 - win[0]) / win[0],
    gap,
    converged: gap <= MAX_GAP && chosen.value.converged,
    outerIters,
    totalMatVecs,
    solveMs: performance.now() - t0,
    nanCount,
    V: scaledV,
    stepV,
    costV,
    policy: chosen.policy,
    policyNames: policyNamesOf(graph, chosen.policy),
  };
}

/** What `costOf` charges for a restart, which is the same from every state. */
function restartCostOf(graph: MdpGraph, costOf?: ActionCostFn): number {
  if (!costOf) return 0;
  for (let s = 0; s < graph.numStates; s++) {
    const a = graph.actionsByState[s].findIndex((act) => act.isRestart);
    if (a >= 0) return costOf(s, a);
  }
  return 0;
}

/** What `policy` costs from each state on when its actions cost `costOf`, whatever it was chosen for. */
function valuesUnder(graph: MdpGraph, policy: Int32Array, costOf: ActionCostFn): Float64Array {
  const costs = graph.actionsByState.map((acts, s) => Float64Array.from(acts, (act, a) => (act.isRestart ? 0 : costOf(s, a))));
  // Scaled like the main solve, so that the linear solver's stopping check stays relative.
  const restartCost = restartCostOf(graph, costOf);
  let scale = restartCost > 0 ? restartCost : Infinity;
  for (const row of costs) for (const c of row) if (c > 0 && c < scale) scale = c;
  if (!Number.isFinite(scale)) return new Float64Array(graph.numStates);
  for (const row of costs) for (let a = 0; a < row.length; a++) row[a] /= scale;
  const { steps, win, objective } = evalPolicy(graph, policy, costs, restartCost / scale, EVAL_TOL);
  return Float64Array.from(steps, (v, s) => (graph.isGoal[s] ? 0 : (v + (1 - win[s]) * (objective + restartCost / scale)) * scale));
}

/** Switch every state to its best action under V and return the dimensionless relative gap bound `eps`. */
function improvePolicy(
  graph: MdpGraph,
  costs: readonly Float64Array[],
  V: Float64Array,
  restartPenaltyNorm: number,
  minZeroNorm: number,
  isUnit: boolean,
  policy: Int32Array
) {
  const restartVal = V[0] + restartPenaltyNorm;
  const { firstAction, isRestart, selfProb, start, targets, probs } = flatOf(graph);
  let rMax = 0;
  for (let s = 0; s < V.length; s++) {
    if (graph.isGoal[s]) continue;
    const first = firstAction[s];
    const count = graph.actionsByState[s].length;
    for (let i = 0; i < count; i++) {
      if (isRestart[first + i]) rMax = Math.max(rMax, V[s] - restartVal);
    }
  }

  let eps = 0;
  let changed = 0;
  for (let s = 0; s < V.length; s++) {
    if (graph.isGoal[s]) continue;
    const first = firstAction[s];
    const count = graph.actionsByState[s].length;
    const rowCosts = costs[s];
    let bestIdx = policy[s];
    let bestSaved = -Infinity;
    // Without a restart to start from, a guess leaves the state with no action yet, so any is a gain.
    let ownSaved = policy[s] < 0 ? -Infinity : 0;
    for (let i = 0; i < count; i++) {
      const a = first + i;
      let perAction: number;
      if (isRestart[a]) {
        perAction = V[s] - restartVal;
      } else {
        const c = rowCosts[i];
        let nextV = 0;
        for (let k = start[a]; k < start[a + 1]; k++) nextV += probs[k] * V[targets[k]];
        const move = 1 - selfProb[a];
        if (move <= 1e-12) continue;
        const charge = s === 0 ? move * rMax : 0;
        const deficit = move * V[s] - nextV + charge;
        if (c > 0) eps = Math.max(eps, deficit / c - 1);
        else if (deficit > 1e-9) eps = Infinity;
        perAction = V[s] - (c + nextV) / move;
      }
      if (i === policy[s]) ownSaved = perAction;
      if (perAction > bestSaved) {
        bestSaved = perAction;
        bestIdx = i;
      }
    }
    const thresh = isUnit || policy[s] < 0
      ? MIN_GAIN
      : isRestart[first + bestIdx]
      ? MIN_GAIN * minZeroNorm
      : MIN_GAIN *
        Math.max(
          Math.min(rowCosts[bestIdx], isRestart[first + policy[s]] ? rowCosts[bestIdx] : rowCosts[policy[s]]),
          1e-12
        );
    if (bestIdx !== policy[s] && bestSaved - ownSaved > thresh) {
      policy[s] = bestIdx;
      changed++;
    }
  }
  return { eps, changed };
}

/** Residual allowed in each state's visits, as a share of the largest right-hand side. Rounding is about 1e-16. */
const VISIT_TOL = 1e-12;

/**
 * Expected visits to every state when `policy` starts from state 0 and ends at a goal or a restart, and the same
 * visits weighted by how many actions came before. Null when the solver does not get close enough.
 */
export function visitsUnder(graph: MdpGraph, policy: Int32Array): { visits: Float64Array; time: Float64Array } | null {
  const sys = transposed(compilePolicySystem(graph, policy, graph.actionsByState.map((acts) => new Float64Array(acts.length))));
  const { n, rowOf, steps } = sys;
  const ones = new Float64Array(n).fill(1);
  const solve = (b: Float64Array): Float64Array | null => {
    const x = Float64Array.from(b);
    const tol = VISIT_TOL * b.reduce((a, v) => Math.max(a, v), 0);
    const { converged } = solveLinear(sys, b, x, ones, tol, KRYLOV_ROUNDS);
    // The system leaves out actions that change nothing, so each visit stands for `steps` of them.
    return converged ? x.map((v, r) => Math.max(v, 0) * (steps[r] || 1)) : null;
  };
  const b = new Float64Array(n);
  b[rowOf[0]] = 1;
  const visits = solve(b);
  if (!visits) return null;
  // Every base ends exactly once. A route long enough to magnify the small residuals shows here.
  const ended = visits.reduce((sum, v, r) => (steps[r] === 0 ? sum + v : sum), 0);
  if (Math.abs(ended - 1) > 1e-8) return null;
  const late = new Float64Array(n);
  for (let s = 0; s < n; s++) {
    const v = visits[rowOf[s]];
    if (v === 0 || graph.isGoal[s]) continue;
    const act = graph.actionsByState[s][policy[s]];
    if (!act.isRestart) act.targets.forEach((t, i) => { late[rowOf[t]] += v * act.probs[i]; });
  }
  const time = solve(late);
  const byState = (x: Float64Array) => Float64Array.from(rowOf, (r) => x[r]);
  return time && { visits: byState(visits), time: byState(time) };
}

/** The same system with rows and columns swapped. Its incomplete LU is the old one's, scaled, so it works as well. */
function transposed(sys: PolicySystem): PolicySystem {
  const { n } = sys;
  const rowPtr = new Int32Array(n + 1);
  for (const c of sys.colIdx) rowPtr[c + 1]++;
  for (let r = 0; r < n; r++) rowPtr[r + 1] += rowPtr[r];
  const next = rowPtr.slice(0, n);
  const colIdx = new Int32Array(sys.colIdx.length);
  const val = new Float64Array(sys.val.length);
  const diagAt = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    for (let k = sys.rowPtr[r]; k < sys.rowPtr[r + 1]; k++) {
      const at = next[sys.colIdx[k]]++;
      colIdx[at] = r;
      val[at] = sys.val[k];
      if (sys.colIdx[k] === r) diagAt[r] = at;
    }
  }
  return { ...sys, rowPtr, colIdx, val, diagAt, lu: incompleteLu(n, rowPtr, colIdx, val, diagAt) };
}
