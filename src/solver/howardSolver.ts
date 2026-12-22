import type { CompiledAction, MdpGraph } from './mdpGraph';

export interface SolverSolution {
  readonly restartPenalty: number;
  readonly objective: number;
  readonly expectedSteps: number;
  readonly expectedRestarts: number;
  readonly outerIters: number;
  readonly totalMatVecs: number;
  readonly solveMs: number;
  readonly nanCount: number;
  readonly V: Float64Array;
  readonly stepV: Float64Array;
  readonly policy: Int32Array;
  readonly policyNames: readonly string[];
}

interface CsrSystem {
  readonly n: number;
  readonly rowPtr: Int32Array;
  readonly colIdx: Int32Array;
  readonly val: Float64Array;
  readonly bSteps: Float64Array;
  readonly bRestart: Float64Array;
  readonly restartCount: number;
}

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

/** Combine the two linear solves into state values for a known restart value. */
function fillValues(
  graph: MdpGraph,
  ev: { readonly v0: Float64Array; readonly pR: Float64Array },
  restartVal: number,
  V: Float64Array
): void {
  for (let s = 0; s < V.length; s++) V[s] = graph.isGoal[s] ? 0 : ev.v0[s] + ev.pR[s] * restartVal;
}

function countInvalid(V: Float64Array): number {
  let count = 0;
  for (const v of V) if (!Number.isFinite(v) || v < -1e-4) count++;
  return count;
}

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
  for (let s = 0; s < n; s++) {
    if (!reached[s]) {
      const rIdx = graph.actionsByState[s].findIndex((a) => a.isRestart);
      if (rIdx >= 0) policy[s] = rIdx;
    }
  }
}

function compilePolicySystem(graph: MdpGraph, policy: Int32Array): CsrSystem {
  const n = graph.numStates;
  const rowPtr = new Int32Array(n + 1);
  let nnz = 0;
  let restartCount = 0;

  for (let s = 0; s < n; s++) {
    rowPtr[s] = nnz;
    if (graph.isGoal[s] || graph.actionsByState[s][policy[s]].isRestart) {
      if (!graph.isGoal[s]) restartCount++;
      nnz += 1;
    } else {
      nnz += graph.actionsByState[s][policy[s]].targets.length + 1;
    }
  }
  rowPtr[n] = nnz;

  const colIdx = new Int32Array(nnz);
  const val = new Float64Array(nnz);
  const bSteps = new Float64Array(n);
  const bRestart = new Float64Array(n);

  for (let s = 0; s < n; s++) {
    let p = rowPtr[s];
    if (graph.isGoal[s]) {
      colIdx[p] = s;
      val[p] = 1;
      continue;
    }
    const act = graph.actionsByState[s][policy[s]];
    if (act.isRestart) {
      colIdx[p] = s;
      val[p] = 1;
      bRestart[s] = 1;
      continue;
    }
    let diag = 1;
    for (let i = 0; i < act.targets.length; i++) {
      if (act.targets[i] === s) diag -= act.probs[i];
    }
    const inv = 1 / Math.max(diag, 1e-14);
    colIdx[p] = s;
    val[p] = 1;
    p++;
    for (let i = 0; i < act.targets.length; i++) {
      const t = act.targets[i];
      if (t !== s) {
        colIdx[p] = t;
        val[p] = -act.probs[i] * inv;
        p++;
      }
    }
    while (p < rowPtr[s + 1]) {
      colIdx[p] = s;
      val[p] = 0;
      p++;
    }
    bSteps[s] = inv;
  }

  return { n, rowPtr, colIdx, val, bSteps, bRestart, restartCount };
}

function matVec(sys: CsrSystem, x: Float64Array, out: Float64Array): void {
  const { n, rowPtr, colIdx, val } = sys;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const end = rowPtr[i + 1];
    for (let k = rowPtr[i]; k < end; k++) sum += val[k] * x[colIdx[k]];
    out[i] = sum;
  }
}

function dot(a: Float64Array, b: Float64Array, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

function relResidual(sys: CsrSystem, b: Float64Array, x: Float64Array): number {
  const ax = new Float64Array(sys.n);
  matVec(sys, x, ax);
  let rSq = 0;
  let bSq = 0;
  for (let i = 0; i < sys.n; i++) {
    const d = b[i] - ax[i];
    rSq += d * d;
    bSq += b[i] * b[i];
  }
  return bSq === 0 ? Math.sqrt(rSq) : Math.sqrt(rSq / bSq);
}

function bicgstab(
  sys: CsrSystem,
  b: Float64Array,
  x: Float64Array,
  tol = 1e-7,
  maxIter = 400
): { iters: number; converged: boolean } {
  const n = sys.n;
  x.fill(0);
  const r = new Float64Array(n);
  const rHat = new Float64Array(n);
  const p = new Float64Array(n);
  const v = new Float64Array(n);
  const s = new Float64Array(n);
  const t = new Float64Array(n);

  let bNormSq = 0;
  for (let i = 0; i < n; i++) {
    r[i] = b[i];
    rHat[i] = b[i];
    bNormSq += b[i] * b[i];
  }
  const bNorm = Math.sqrt(bNormSq);
  if (bNorm === 0) return { iters: 0, converged: true };

  let rhoOld = 1;
  let alpha = 1;
  let omega = 1;
  const target = tol * bNorm;
  let iters = 0;
  let converged = false;

  for (let iter = 1; iter <= maxIter; iter++) {
    iters = iter;
    const rho = dot(rHat, r, n);
    if (!Number.isFinite(rho) || Math.abs(rho) < 1e-30) break;
    if (iter === 1) {
      for (let i = 0; i < n; i++) p[i] = r[i];
    } else {
      const beta = (rho / rhoOld) * (alpha / omega);
      if (!Number.isFinite(beta)) break;
      for (let i = 0; i < n; i++) p[i] = r[i] + beta * (p[i] - omega * v[i]);
    }
    matVec(sys, p, v);
    const rdv = dot(rHat, v, n);
    if (!Number.isFinite(rdv) || Math.abs(rdv) < 1e-30) break;
    alpha = rho / rdv;

    let sNormSq = 0;
    for (let i = 0; i < n; i++) {
      const si = r[i] - alpha * v[i];
      s[i] = si;
      sNormSq += si * si;
    }
    if (Math.sqrt(sNormSq) <= target) {
      for (let i = 0; i < n; i++) x[i] += alpha * p[i];
      converged = true;
      break;
    }
    matVec(sys, s, t);
    const tt = dot(t, t, n);
    if (!Number.isFinite(tt) || tt < 1e-30) break;
    omega = dot(t, s, n) / tt;
    if (!Number.isFinite(omega) || Math.abs(omega) < 1e-30) break;

    let rNormSq = 0;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i] + omega * s[i];
      const ri = s[i] - omega * t[i];
      r[i] = ri;
      rNormSq += ri * ri;
    }
    if (Math.sqrt(rNormSq) <= target) {
      converged = true;
      break;
    }
    rhoOld = rho;
  }

  if (converged) {
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(x[i])) {
        converged = false;
        break;
      }
    }
    if (converged && relResidual(sys, b, x) > Math.max(1e-5, tol * 50)) {
      converged = false;
    }
  }
  return { iters, converged };
}

function gmres(
  sys: CsrSystem,
  b: Float64Array,
  x: Float64Array,
  m = 50,
  maxRestarts = 20,
  tol = 1e-7
): { iters: number; converged: boolean } {
  const n = sys.n;
  let totalMatVecs = 0;
  let bNormSq = 0;
  for (let i = 0; i < n; i++) bNormSq += b[i] * b[i];
  const bNorm = Math.sqrt(bNormSq);
  if (bNorm === 0) {
    x.fill(0);
    return { iters: 0, converged: true };
  }

  const target = tol * bNorm;
  const r = new Float64Array(n);
  const w = new Float64Array(n);
  // Grown on demand: most solves converge long before `m` vectors.
  const V: Float64Array[] = [new Float64Array(n)];
  const H = new Float64Array((m + 1) * m);
  const cs = new Float64Array(m);
  const sn = new Float64Array(m);
  const g = new Float64Array(m + 1);

  for (let rst = 0; rst < maxRestarts; rst++) {
    matVec(sys, x, w);
    totalMatVecs++;
    let betaSq = 0;
    for (let i = 0; i < n; i++) {
      const ri = b[i] - w[i];
      r[i] = ri;
      betaSq += ri * ri;
    }
    const beta = Math.sqrt(betaSq);
    if (beta <= target) return { iters: totalMatVecs, converged: true };
    if (!Number.isFinite(beta)) return { iters: totalMatVecs, converged: false };

    const invBeta = 1 / beta;
    for (let i = 0; i < n; i++) V[0][i] = r[i] * invBeta;
    g.fill(0);
    g[0] = beta;
    H.fill(0);

    let kUsed = 0;
    for (let j = 0; j < m; j++) {
      kUsed = j + 1;
      matVec(sys, V[j], w);
      totalMatVecs++;
      for (let i = 0; i <= j; i++) {
        const hij = dot(w, V[i], n);
        H[i * m + j] = hij;
        for (let t = 0; t < n; t++) w[t] -= hij * V[i][t];
      }
      const hNext = Math.sqrt(dot(w, w, n));
      V[j + 1] ??= new Float64Array(n);
      H[(j + 1) * m + j] = hNext;
      if (hNext > 1e-15) {
        const invH = 1 / hNext;
        for (let t = 0; t < n; t++) V[j + 1][t] = w[t] * invH;
      }
      for (let i = 0; i < j; i++) {
        const h1 = H[i * m + j];
        const h2 = H[(i + 1) * m + j];
        H[i * m + j] = cs[i] * h1 + sn[i] * h2;
        H[(i + 1) * m + j] = -sn[i] * h1 + cs[i] * h2;
      }
      const a = H[j * m + j];
      const bVal = H[(j + 1) * m + j];
      const denom = Math.hypot(a, bVal);
      if (denom < 1e-15) {
        cs[j] = 1;
        sn[j] = 0;
      } else {
        cs[j] = a / denom;
        sn[j] = bVal / denom;
      }
      H[j * m + j] = cs[j] * a + sn[j] * bVal;
      H[(j + 1) * m + j] = 0;

      const g1 = g[j];
      g[j] = cs[j] * g1;
      g[j + 1] = -sn[j] * g1;
      if (Math.abs(g[j + 1]) <= target || hNext < 1e-14) break;
    }

    const y = new Float64Array(kUsed);
    for (let i = kUsed - 1; i >= 0; i--) {
      let sum = g[i];
      for (let j = i + 1; j < kUsed; j++) sum -= H[i * m + j] * y[j];
      y[i] = Math.abs(H[i * m + i]) > 1e-15 ? sum / H[i * m + i] : 0;
    }
    for (let j = 0; j < kUsed; j++) {
      const yj = y[j];
      for (let i = 0; i < n; i++) x[i] += yj * V[j][i];
    }
    if (Math.abs(g[kUsed]) <= target) return { iters: totalMatVecs, converged: true };
  }
  return { iters: totalMatVecs, converged: relResidual(sys, b, x) < 1e-5 };
}

function solveLinear(sys: CsrSystem, b: Float64Array, x: Float64Array, tol = 1e-6) {
  const r1 = bicgstab(sys, b, x, tol, 600);
  if (r1.converged && relResidual(sys, b, x) < 1e-3) {
    return { iters: r1.iters, converged: true };
  }
  x.fill(0);
  const r2 = gmres(sys, b, x, 100, 30, tol);
  return { iters: r1.iters + r2.iters, converged: r2.converged && relResidual(sys, b, x) < 2e-3 };
}

function evalPolicyExact(graph: MdpGraph, policy: Int32Array, restartPenalty: number) {
  breakClosedPolicyCycles(graph, policy);
  const sys = compilePolicySystem(graph, policy);
  const n = sys.n;
  const v0 = new Float64Array(n);
  const pR = new Float64Array(n);

  const r1 = solveLinear(sys, sys.bSteps, v0, 1e-7);
  let iters = r1.iters;
  let ok = r1.converged;

  if (sys.restartCount > 0) {
    const r2 = solveLinear(sys, sys.bRestart, pR, 1e-7);
    iters += r2.iters;
    ok = ok && r2.converged;
  }

  for (let i = 0; i < n; i++) {
    if (pR[i] < 0 && pR[i] > -1e-5) pR[i] = 0;
    if (pR[i] > 1 && pR[i] < 1 + 1e-5) pR[i] = 1;
  }

  const denom = 1 - pR[0];
  if (!ok || denom <= 1e-10 || !Number.isFinite(v0[0]) || v0[0] < -1e-4) {
    return { v0, pR, iters, valid: false, rStar: 1e7, expectedSteps: Infinity, expectedRestarts: Infinity, pWin: 0 };
  }
  return {
    v0,
    pR,
    iters,
    valid: true,
    rStar: (v0[0] + pR[0] * restartPenalty) / denom,
    expectedSteps: v0[0] / denom,
    expectedRestarts: pR[0] / denom,
    pWin: denom,
  };
}

export function evaluatePolicy(graph: MdpGraph, policy: Int32Array) {
  const res = evalPolicyExact(graph, Int32Array.from(policy), 0);
  return {
    expectedSteps: res.expectedSteps,
    expectedRestarts: res.expectedRestarts,
    pWin: res.pWin,
  };
}

function warmInitPolicy(
  graph: MdpGraph,
  forcedRestart: Uint8Array,
  restartPenalty: number,
  policy: Int32Array
): number {
  const n = graph.numStates;
  const V = new Float64Array(n);
  let rInit = 80000;
  let totalSweeps = 0;
  const restartIdx = graph.actionsByState.map(restartIndex);

  for (let attempt = 0; attempt < 6; attempt++) {
    const restartVal = rInit + restartPenalty;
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
          const q = actionQValue(graph, s, a, V, restartVal);
          if (q < bestQ - 1e-9) {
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

export function actionQValue(
  graph: MdpGraph,
  stateId: number,
  actionIdx: number,
  V: Float64Array,
  restartVal: number
): number {
  let flat = flatByGraph.get(graph);
  if (!flat) flatByGraph.set(graph, (flat = flatten(graph)));
  const a = flat.firstAction[stateId] + actionIdx;
  if (flat.isRestart[a]) return restartVal;
  const { targets, probs } = flat;
  const end = flat.start[a + 1];
  let sum = 1;
  for (let i = flat.start[a]; i < end; i++) sum += probs[i] * V[targets[i]];
  const selfP = flat.selfProb[a];
  return selfP < 1 - 1e-12 ? sum / (1 - selfP) : Infinity;
}

/**
 * Guaranteed-convergent Parametric Restart Bisection + Self-Loop-Eliminated Reverse GS-VI.
 * Used automatically whenever Howard Policy Iteration stalls on an extreme weight configuration.
 */
function solveMdpViaParametricVI(
  graph: MdpGraph,
  forcedRestart: Uint8Array,
  restartPenalty: number,
  t0: number
): SolverSolution {
  const n = graph.numStates;
  const V = new Float64Array(n);
  const policy = new Int32Array(n);
  let totalSweeps = 0;
  let outerIters = 0;

  const solveFixedR = (R: number, tol: number, maxSweeps = 4000) => {
    const restartVal = R + restartPenalty;
    for (let sw = 0; sw < maxSweeps; sw++) {
      totalSweeps++;
      let maxDiff = 0;
      for (let s = n - 1; s >= 0; s--) {
        if (graph.isGoal[s]) { V[s] = 0; policy[s] = -1; continue; }
        const list = graph.actionsByState[s];
        if (forcedRestart[s]) {
          policy[s] = restartIndex(list);
          V[s] = restartVal;
          continue;
        }
        let bestIdx = 0;
        let bestQ = Infinity;
        for (let a = 0; a < list.length; a++) {
          const q = actionQValue(graph, s, a, V, restartVal);
          if (q < bestQ) { bestQ = q; bestIdx = a; }
        }
        const d = Math.abs(bestQ - V[s]);
        if (d > maxDiff) maxDiff = d;
        V[s] = bestQ;
        policy[s] = bestIdx;
      }
      if (maxDiff < tol) break;
    }
  };

  let lo = 1;
  let hi = 2048;
  while (hi < 1e9) {
    outerIters++;
    V.fill(hi * 0.5);
    solveFixedR(hi, Math.max(1e-3, hi * 1e-4), 4000);
    if (V[0] <= hi) break;
    lo = hi;
    hi *= 4;
  }
  while (hi - lo > Math.max(0.05, 1e-3 * hi) && outerIters < 28) {
    outerIters++;
    const mid = 0.5 * (lo + hi);
    solveFixedR(mid, Math.max(1e-3, mid * 1e-4), 4000);
    if (V[0] > mid) lo = mid;
    else hi = mid;
  }
  const rStar = 0.5 * (lo + hi);
  solveFixedR(rStar, Math.max(1e-4, rStar * 1e-5), 6000);

  // Use exact linear policy evaluation on the converged policy so V[0] is never under-converged.
  const exactCheck = evalPolicyExact(graph, policy, restartPenalty);
  if (exactCheck.valid && Number.isFinite(exactCheck.expectedSteps)) {
    fillValues(graph, exactCheck, exactCheck.rStar + restartPenalty, V);
    const stepV = new Float64Array(n);
    fillValues(graph, exactCheck, exactCheck.expectedSteps, stepV);
    return {
      restartPenalty,
      objective: exactCheck.rStar,
      expectedSteps: exactCheck.expectedSteps,
      expectedRestarts: exactCheck.expectedRestarts,
      outerIters,
      totalMatVecs: totalSweeps + exactCheck.iters,
      solveMs: performance.now() - t0,
      nanCount: 0,
      V,
      stepV,
      policy,
      policyNames: policyNamesOf(graph, policy),
    };
  }

  // Solve expected restarts (P(win) before restart) cleanly via monotone reverse GS
  const pWin = new Float64Array(n);
  for (let s = 0; s < n; s++) if (graph.isGoal[s]) pWin[s] = 1;
  for (let sw = 0; sw < 3000; sw++) {
    let maxDiff = 0;
    for (let s = n - 1; s >= 0; s--) {
      if (graph.isGoal[s]) continue;
      const act = graph.actionsByState[s][policy[s]];
      let q = 0;
      if (!act.isRestart) {
        let sum = 0;
        let selfP = 0;
        for (let i = 0; i < act.targets.length; i++) {
          const t = act.targets[i];
          if (t === s) selfP += act.probs[i];
          else sum += act.probs[i] * pWin[t];
        }
        q = selfP < 1 - 1e-12 ? sum / (1 - selfP) : 0;
      }
      const d = Math.abs(q - pWin[s]);
      if (d > maxDiff) maxDiff = d;
      pWin[s] = q;
    }
    if (maxDiff < 1e-7) break;
  }
  const expectedRestarts = pWin[0] > 1e-10 ? (1 - pWin[0]) / pWin[0] : 0;
  const expectedSteps = V[0] - restartPenalty * expectedRestarts;
  const stepV = new Float64Array(n);
  for (let s = 0; s < n; s++) {
    stepV[s] = graph.isGoal[s]
      ? 0
      : V[s] - (pWin[0] > 1e-10 ? ((1 - pWin[s]) / pWin[0]) * restartPenalty : 0);
  }

  return {
    restartPenalty,
    objective: V[0],
    expectedSteps,
    expectedRestarts,
    outerIters,
    totalMatVecs: totalSweeps,
    solveMs: performance.now() - t0,
    nanCount: countInvalid(V),
    V,
    stepV,
    policy,
    policyNames: policyNamesOf(graph, policy),
  };
}

const MAX_POLICY_ITERS = 30;

/**
 * Exact Howard Policy Iteration using Reverse BFS bricked-state guard,
 * V.fill(restartVal) GS-VI warm init, closed-loop M-matrix guard, and
 * Dual-RHS Left-Jacobi BiCGSTAB -> GMRES(80) -> guaranteed Parametric VI fallback.
 */
export function solveMdp(
  graph: MdpGraph,
  { restartPenalty = 0 }: { restartPenalty?: number } = {}
): SolverSolution {
  const t0 = performance.now();
  const n = graph.numStates;
  const forcedRestart = computeForcedRestart(graph);
  const policy = new Int32Array(n);
  let totalMatVecs = warmInitPolicy(graph, forcedRestart, restartPenalty, policy);

  const V = new Float64Array(n);
  let lastValidV: Float64Array | null = null;
  let lastValidPolicy: Int32Array | null = null;
  let outerIters = 0;
  let consecutiveInvalid = 0;
  let converged: ReturnType<typeof evalPolicyExact> | null = null;

  for (let iter = 0; iter < MAX_POLICY_ITERS; iter++) {
    outerIters++;
    const ev = evalPolicyExact(graph, policy, restartPenalty);
    totalMatVecs += ev.iters;
    if (!ev.valid) {
      if (++consecutiveInvalid >= 2 || !lastValidV || !lastValidPolicy) {
        return solveMdpViaParametricVI(graph, forcedRestart, restartPenalty, t0);
      }
      const rv = Math.max(20000, lastValidV[0] + restartPenalty);
      for (let s = 0; s < n; s++) {
        V[s] = graph.isGoal[s] ? 0 : Math.min(lastValidV[s], rv);
        policy[s] = lastValidPolicy[s];
      }
      for (let sw = 0; sw < 50; sw++) {
        totalMatVecs++;
        for (let s = n - 1; s >= 0; s--) {
          if (graph.isGoal[s]) { V[s] = 0; policy[s] = -1; continue; }
          const list = graph.actionsByState[s];
          if (forcedRestart[s]) {
            policy[s] = restartIndex(list);
            V[s] = rv;
            continue;
          }
          let bestIdx = policy[s];
          let bestQ = actionQValue(graph, s, bestIdx, V, rv);
          for (let a = 0; a < list.length; a++) {
            const q = actionQValue(graph, s, a, V, rv);
            if (q < bestQ - 1e-8) { bestQ = q; bestIdx = a; }
          }
          V[s] = bestQ;
          policy[s] = bestIdx;
        }
      }
      continue;
    }
    consecutiveInvalid = 0;

    const restartVal = ev.rStar + restartPenalty;
    fillValues(graph, ev, restartVal, V);
    lastValidV = Float64Array.from(V);
    lastValidPolicy = Int32Array.from(policy);

    let changed = 0;
    const eps = Math.max(1e-6, Math.abs(ev.rStar) * 1e-7);
    for (let s = 0; s < n; s++) {
      if (graph.isGoal[s] || forcedRestart[s]) continue;
      const list = graph.actionsByState[s];
      let bestIdx = policy[s];
      let bestQ = actionQValue(graph, s, bestIdx, V, restartVal);
      for (let a = 0; a < list.length; a++) {
        if (a === bestIdx) continue;
        const q = actionQValue(graph, s, a, V, restartVal);
        if (q < bestQ - eps) {
          bestQ = q;
          bestIdx = a;
        }
      }
      if (bestIdx !== policy[s]) {
        policy[s] = bestIdx;
        changed++;
      }
    }
    if (changed === 0) {
      converged = ev;
      break;
    }
  }

  // Only a run that hit the iteration cap still has an unevaluated policy.
  const finalEv = converged ?? evalPolicyExact(graph, policy, restartPenalty);
  if (!converged) totalMatVecs += finalEv.iters;
  fillValues(graph, finalEv, finalEv.rStar + restartPenalty, V);
  const nanCount = countInvalid(V);
  if (!finalEv.valid || nanCount > 0) {
    return solveMdpViaParametricVI(graph, forcedRestart, restartPenalty, t0);
  }
  const stepV = new Float64Array(n);
  fillValues(graph, finalEv, finalEv.expectedSteps, stepV);

  return {
    restartPenalty,
    objective: finalEv.rStar,
    expectedSteps: finalEv.expectedSteps,
    expectedRestarts: finalEv.expectedRestarts,
    outerIters,
    totalMatVecs,
    solveMs: performance.now() - t0,
    nanCount,
    V,
    stepV,
    policy,
    policyNames: policyNamesOf(graph, policy),
  };
}
