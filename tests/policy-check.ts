import type { MdpGraph } from '../src/solver/mdpGraph';

/**
 * Checks a solution without sharing any code with the solver.
 *
 * `evaluate` works out what following the policy costs. It only ever adds and divides non-negative numbers, so
 * a chance to win of one in a million keeps all its digits, where 1 - P(restart) would lose most of them.
 */
export interface PolicyEvaluation {
  /** Expected actions from a white base until the item is made; Infinity when the policy can get stuck. */
  readonly steps: number;
  /** The same from the item the player starts with. */
  readonly stepsFromStart: number;
  readonly winBeforeRestart: number;
  readonly settled: boolean;
}

/** Blocks up to this size are eliminated exactly; larger ones are swept until nothing changes. */
const MAX_DENSE = 1600;
const MAX_SWEEPS = 60_000;

export function evaluate(graph: MdpGraph, policy: Int32Array): PolicyEvaluation {
  const order = [...new Set([0, graph.startId])];
  const index = new Map(order.map((s, i) => [s, i]));
  const actionAt = (s: number) => graph.actionsByState[s][policy[s]];
  const nextOf = (s: number): ArrayLike<number> => (graph.isGoal[s] || actionAt(s).isRestart ? [] : actionAt(s).targets);
  for (let head = 0; head < order.length; head++) {
    const next = nextOf(order[head]);
    for (let i = 0; i < next.length; i++) if (!index.has(next[i])) index.set(next[i], order.push(next[i]) - 1);
  }
  const win = new Float64Array(order.length);
  const cost = new Float64Array(order.length);
  let settled = true;

  for (const block of blocksInOrder(order.length, (v) => Array.from(nextOf(order[v]), (t) => index.get(t)!))) {
    const s0 = order[block[0]];
    if (block.length === 1 && graph.isGoal[s0]) { win[block[0]] = 1; continue; }
    if (block.length === 1 && actionAt(s0).isRestart) continue;
    const at = new Map(block.map((v, i) => [v, i]));
    const rows = block.map((v) => {
      const act = actionAt(order[v]);
      const inside: [number, number][] = [];
      const row = { inside, leave: 0, win: 0, cost: 1 };
      act.targets.forEach((t, i) => {
        const u = index.get(t)!;
        const j = at.get(u);
        if (j !== undefined) { if (u !== v) inside.push([j, act.probs[i]]); return; }
        row.leave += act.probs[i];
        row.win += act.probs[i] * win[u];
        row.cost += act.probs[i] * cost[u];
      });
      return row;
    });
    if (rows.every((r) => r.leave === 0)) return { steps: Infinity, stepsFromStart: Infinity, winBeforeRestart: 0, settled: true };
    const solved = block.length <= MAX_DENSE ? eliminate(rows) : sweep(rows);
    settled &&= solved.settled;
    block.forEach((v, i) => { win[v] = solved.win[i]; cost[v] = solved.cost[i]; });
  }
  const steps = win[0] > 0 ? cost[0] / win[0] : Infinity;
  const from = index.get(graph.startId)!;
  return { steps, stepsFromStart: cost[from] + (win[from] < 1 ? (1 - win[from]) * steps : 0), winBeforeRestart: win[0], settled };
}

interface Row {
  readonly inside: readonly [number, number][];
  /** Probability of leaving the block. */
  leave: number;
  win: number;
  cost: number;
}

/** Remove states one by one (Grassmann-Taksar-Heyman): each pivot is a sum of what leaves the state, never 1 - self. */
function eliminate(rows: readonly Row[]) {
  const n = rows.length;
  const p = Array.from({ length: n }, () => new Float64Array(n));
  rows.forEach((r, i) => { for (const [j, q] of r.inside) p[i][j] += q; });
  const leave = Float64Array.from(rows, (r) => r.leave);
  const win = Float64Array.from(rows, (r) => r.win);
  const cost = Float64Array.from(rows, (r) => r.cost);
  for (let k = n - 1; k >= 0; k--) {
    const pk = p[k];
    let out = leave[k];
    for (let j = 0; j < k; j++) out += pk[j];
    for (let j = 0; j < k; j++) pk[j] /= out;
    leave[k] /= out; win[k] /= out; cost[k] /= out;
    for (let i = 0; i < k; i++) {
      const f = p[i][k];
      if (f === 0) continue;
      const pi = p[i];
      for (let j = 0; j < k; j++) pi[j] += f * pk[j];
      leave[i] += f * leave[k]; win[i] += f * win[k]; cost[i] += f * cost[k];
    }
  }
  for (let k = 0; k < n; k++) for (let j = 0; j < k; j++) { win[k] += p[k][j] * win[j]; cost[k] += p[k][j] * cost[j]; }
  return { win, cost, settled: true };
}

function sweep(rows: readonly Row[]) {
  const n = rows.length;
  const win = new Float64Array(n);
  const cost = new Float64Array(n);
  const out = rows.map((r) => r.inside.reduce((a, [, q]) => a + q, r.leave));
  for (let round = 0; round < MAX_SWEEPS; round++) {
    let change = 0;
    for (let i = n - 1; i >= 0; i--) {
      let w = rows[i].win;
      let c = rows[i].cost;
      for (const [j, q] of rows[i].inside) { w += q * win[j]; c += q * cost[j]; }
      w /= out[i]; c /= out[i];
      if (w > 0) change = Math.max(change, (w - win[i]) / w);
      change = Math.max(change, (c - cost[i]) / c);
      win[i] = w; cost[i] = c;
    }
    if (change < 1e-11) return { win, cost, settled: true };
  }
  return { win, cost, settled: false };
}

/** Strongly connected blocks, each after every block it can move to (Tarjan). */
function blocksInOrder(n: number, next: (v: number) => readonly number[]): number[][] {
  const seen = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const open = new Uint8Array(n);
  const stack: number[] = [];
  const blocks: number[][] = [];
  let clock = 0;
  const enter = (v: number) => { seen[v] = low[v] = clock++; stack.push(v); open[v] = 1; return { v, i: 0, to: next(v) }; };
  for (let root = 0; root < n; root++) {
    if (seen[root] >= 0) continue;
    const calls = [enter(root)];
    while (calls.length) {
      const top = calls[calls.length - 1];
      if (top.i < top.to.length) {
        const t = top.to[top.i++];
        if (seen[t] < 0) calls.push(enter(t));
        else if (open[t]) low[top.v] = Math.min(low[top.v], seen[t]);
        continue;
      }
      calls.pop();
      if (calls.length) low[calls[calls.length - 1].v] = Math.min(low[calls[calls.length - 1].v], low[top.v]);
      if (low[top.v] !== seen[top.v]) continue;
      const block: number[] = [];
      let t: number;
      do { t = stack.pop()!; open[t] = 0; block.push(t); } while (t !== top.v);
      blocks.push(block);
    }
  }
  return blocks;
}

/**
 * A number of actions from `start` that no policy can beat, for restarts that cost nothing. `V` may be any guess
 * with V = 0 at goals.
 *
 * Say every action from every state s has V(s) <= 1 + slack + sum p V(next). Adding that up along a whole route,
 * from V(start) down to 0 at a goal, gives V(start) <= (1 + slack) * E[actions] for every policy. A restart is
 * itself free, so what V loses there is charged to the action that must follow it.
 */
export function lowerBound(graph: MdpGraph, V: Float64Array, start = 0): number {
  let slack = 0;
  let restartSlack = 0;
  for (let s = 0; s < graph.numStates; s++) {
    for (const act of graph.actionsByState[s]) {
      if (act.isRestart) { restartSlack = Math.max(restartSlack, V[s] - V[0]); continue; }
      let gain = -1;
      for (let i = 0; i < act.targets.length; i++) gain += act.probs[i] * (V[s] - V[act.targets[i]]);
      slack = Math.max(slack, gain);
    }
  }
  return V[start] / (1 + slack + restartSlack);
}
