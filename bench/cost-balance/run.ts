/*
 * Compares ways to balance currency spend against the player's time. Nothing in the app uses this.
 * Usage: see README.md in this folder.
 */
import fs from 'node:fs';
import { resolveWeaponPool } from '../../src/data/loader';
import { fetchNinjaSnapshot, toExaltedPriceBook } from '../../src/data/prices';
import { ALL_MECHANISMS_ENABLED, type CraftingTargetSpec, type PriceBook } from '../../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../src/data/weightOverlay';
import { parseAction } from '../../src/rules/mechanicsRegistry';
import { resolveGoalContext } from '../../src/rules/transitionEngine';
import { buildActionCostFn, type ActionCostFn } from '../../src/solver/actionCost';
import { solveMdp, type SolverSolution } from '../../src/solver/howardSolver';
import { buildMdpGraph, type MdpGraph } from '../../src/solver/mdpGraph';
import { runConcreteMonteCarlo } from '../../src/solver/monteCarlo';
import { extractRouteMap } from '../../src/solver/routeMap';
import { dataset, JUNK_HEAVY_GOALS, SHIFTED_LIMIT_GOALS, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS, type GoalFixture } from '../../tests/fixtures';

/** Assumed, not measured: seconds per currency use, and to buy, fetch and place one white base. */
const SEC_ACTION = 5;
const SEC_BASE = 20;

const t = (group: string, side: 'P' | 'S', minReq: number, modId?: string): CraftingTargetSpec => ({
  id: group, label: group, side, group, minReq, isDesecrated: false, ...(modId ? { modId } : {}),
});
const g = (id: string, baseId: string, targets: readonly CraftingTargetSpec[]): GoalFixture => ({ id, title: '', description: '', baseId, ilvl: 82, targets });
const GOALS: readonly GoalFixture[] = [
  ...TEST_GOALS,
  g('bow_easy_2', TEST_GOALS[0].baseId, TEST_GOALS[0].targets.slice(0, 2)),
  SHIFTED_LIMIT_GOALS[1],
  JUNK_HEAVY_GOALS[0],
  g('jewel_3', TIMELOST_RUBY, TIMELOST_RUBY_TARGETS),
  // Held out from choosing anything: the two published examples whose steps the report compares with.
  g('holdout_boots', 'Metadata/Items/Armours/Boots/FourBootsStr6Endgame', [t('MovementVelocity', 'P', 82), t('FireResistance', 'S', 60), t('ChaosResistance', 'S', 30)]),
  g('holdout_amulet', 'Metadata/Items/Amulets/FourAmulet9', [t('IncreaseSocketedGemLevel', 'S', 75, 'GlobalSpellGemsLevel3'), t('IncreasedMana', 'P', 60), t('IncreasedCastSpeed', 'S', 60)]),
];

const [goalId, pricesFile, outFile] = process.argv.slice(2);
if (goalId === 'list') { console.log(GOALS.map((x) => x.id).join(' ')); process.exit(0); }
if (goalId === 'prices') { fs.writeFileSync(pricesFile, JSON.stringify(await fetchNinjaSnapshot(), null, 1)); process.exit(0); }

const snap = JSON.parse(fs.readFileSync(pricesFile, 'utf8'));
const prices: PriceBook = toExaltedPriceBook(snap);
const DIV = snap.rates.exalted as number;
const goal = { ...GOALS.find((x) => x.id === goalId)!, enabledMechanisms: ALL_MECHANISMS_ENABLED, restartPenalty: 0, costModel: { mode: 'cost' as const, prices } };
const full = buildMdpGraph(resolveGoalContext(resolveWeaponPool(dataset, goal.baseId, goal.ilvl, DEFAULT_COMMUNITY_OVERLAY), goal));

const rows: Record<string, unknown>[] = [];
const sink = (row: Record<string, unknown>) => {
  rows.push(row);
  fs.writeFileSync(outFile, JSON.stringify({ goal: goalId, states: full.numStates, div: DIV, rows }, null, 1));
};

const perAction = (graph: MdpGraph, money: ActionCostFn, action: number, base: number): ActionCostFn => (s, a) => {
  const act = graph.actionsByState[s][a];
  return act.isRestart ? 0 : money(s, a) + action + (s === 0 && /^NEW_(MAGIC_)?BASE/.test(act.name) ? base : 0);
};

/** The same graph with only the actions `keep` accepts; restarts always stay. */
const filtered = (graph: MdpGraph, keep: (name: string, s: number, a: number) => boolean): MdpGraph => ({
  ...graph,
  actionsByState: graph.actionsByState.map((list, s) => list.filter((act, a) => act.isRestart || keep(act.name, s, a))),
});

/** What one policy spends, by solving the graph that only has that policy's actions. */
function measure(graph: MdpGraph, sol: SolverSolution) {
  const only: MdpGraph = {
    ...graph,
    actionsByState: graph.actionsByState.map((list, s) => (graph.isGoal[s] ? list : [list[sol.policy[s]]])),
  };
  const moneyOf = buildActionCostFn(only, goal.costModel);
  const money = solveMdp(only, { costOf: moneyOf, mode: 'cost' });
  const steps = solveMdp(only, {});
  const route = extractRouteMap(only, money, only.startId, moneyOf);
  return { only, moneyOf, money, steps, route };
}

/** Money and time of single crafts, sampled on the solver's own graph: for the spread, not to check the mean. */
function spread(only: MdpGraph, moneyOf: ActionCostFn, meanSteps: number) {
  const trials = Math.max(200, Math.min(10000, Math.floor(3e7 / meanSteps)));
  let seed = 12345;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  for (let i = 0; i < trials; i++) {
    let s = 0;
    let spent = 0;
    while (!only.isGoal[s]) {
      const act = only.actionsByState[s][0];
      if (act.isRestart) { s = 0; continue; }
      spent += moneyOf(s, 0);
      let u = rng();
      let k = 0;
      while (k < act.targets.length - 1 && (u -= act.probs[k]) >= 0) k++;
      s = act.targets[k];
    }
    out.push(spent / DIV);
  }
  out.sort((a, b) => a - b);
  const tail = out.slice(Math.floor(0.9 * trials));
  return { trials, medianDiv: out[trials >> 1], p90Div: out[Math.floor(0.9 * trials)], worst10Div: tail.reduce((a, b) => a + b, 0) / tail.length };
}

function report(label: string, graph: MdpGraph, sol: SolverSolution, extra: Record<string, unknown> = {}, deep = false) {
  const { only, moneyOf, money, steps, route } = measure(graph, sol);
  const count = (re: RegExp) => route.shopping.filter((m) => re.test(m.name)).reduce((a, m) => a + m.count, 0);
  const hours = (steps.expectedSteps * SEC_ACTION + route.bases * SEC_BASE) / 3600;
  const row: Record<string, unknown> = {
    label, ...extra,
    div: money.expectedCost / DIV, actions: steps.expectedSteps, bases: route.bases, hours,
    omens: count(/^Omen/), perfect: count(/^Perfect (Orb|Regal|Exalted|Chaos)/),
    perfectTransmute: count(/^Perfect Orb of Trans/), perfectExalt: count(/^Perfect Exalted/), perfectChaos: count(/^Perfect Chaos/), perfectAug: count(/^Perfect Orb of Aug/), perfectRegal: count(/^Perfect Regal/),
    perfShare: Object.fromEntries(['Orb of Transmutation', 'Orb of Augmentation', 'Regal Orb', 'Exalted Orb', 'Chaos Orb'].map((n) => {
      const all = route.shopping.filter((m) => m.name.endsWith(n)).reduce((a, m) => a + m.count, 0);
      return [n, all ? ['', 'Greater ', 'Perfect '].map((p) => +((route.shopping.find((m) => m.name === p + n)?.count ?? 0) / all).toFixed(3)) : null];
    })),
    shopping: Object.fromEntries(route.shopping.map((m) => [m.name, +m.count.toPrecision(5)])),
    ms: Math.round(sol.solveMs), converged: sol.converged && money.converged && steps.converged,
  };
  if (deep) {
    Object.assign(row, spread(only, moneyOf, steps.expectedSteps));
    const mc = (values: Float64Array, mean: number, cost: boolean) => {
      const t0 = performance.now();
      let n = 0, sum = 0, sq = 0, bad = 0;
      while (n < 200 || (performance.now() - t0 < 12000 && n < 20000)) {
        const r = runConcreteMonteCarlo(graph.ctx, only, money.policyNames, mean, { trials: 100, seed: 777 + n, values, maxStepsPerTrial: 1e7, ...(cost ? { costModel: goal.costModel } : {}) });
        bad += r.missingPolicyHits + r.timeoutCount;
        n += 100; sum += r.sample.mean * 100; sq += (r.sample.variance + r.sample.mean ** 2) * 100;
      }
      const m = sum / n;
      return { trials: n, bad, gapPct: 100 * (m / mean - 1), ci99Pct: (257.6 * Math.sqrt(Math.max(0, sq / n - m * m) / n)) / m };
    };
    row.mcMoney = mc(money.V, money.expectedCost, true);
    row.mcSteps = mc(steps.stepV, steps.expectedSteps, false);
  }
  sink(row);
  return { row, sol, shopping: route.shopping, bases: route.bases, steps: steps.expectedSteps };
}

const moneyFull = buildActionCostFn(full, goal.costModel);
/** Player income in Divine per hour -> Exalted per action and per base. */
const solveW = (w: number, warm?: Int32Array, basePrice = 1, p = prices) =>
  solveMdp(full, {
    costOf: perAction(full, p === prices ? moneyFull : buildActionCostFn(full, { mode: 'cost', prices: p }), (w * DIV * SEC_ACTION) / 3600, basePrice + (w * DIV * SEC_BASE) / 3600),
    mode: 'cost', warmPolicy: warm,
  });

const big = full.numStates > 20000;
report('fewest actions', full, solveMdp(full));
report('money only (today)', full, solveMdp(full, { costOf: moneyFull, mode: 'cost' }));
// Ablation: put back one free thing at a time.
report('+ base price 1 ex', full, solveMdp(full, { costOf: perAction(full, moneyFull, 0, 1), mode: 'cost' }));
report('+ base price 20 ex', full, solveMdp(full, { costOf: perAction(full, moneyFull, 0, 20), mode: 'cost' }));
report('+ action time only (10 div/h)', full, solveMdp(full, { costOf: perAction(full, moneyFull, (10 * DIV * SEC_ACTION) / 3600, 0), mode: 'cost' }));
report('+ base time only (10 div/h)', full, solveMdp(full, { costOf: perAction(full, moneyFull, 0, (10 * DIV * SEC_BASE) / 3600), mode: 'cost' }));

// A: one generalized cost, swept over the player's income.
const cheapest = rows[1].div as number;
let warm: Int32Array | undefined;
const A = new Map<number, ReturnType<typeof report>>();
for (const w of [1, 3, 5, 10, 20, 30, 40, 60, 80, 160, 640]) {
  const sol = solveW(w, warm);
  warm = sol.policy;
  A.set(w, report(`A w=${w}`, full, sol, { w }, w === 10 || w === 40));
}

// B: least time within X% of the cheapest. On this front that is A with some income, so find which one.
if (!big) for (const x of [0.25, 0.5, 1]) {
  let lo = 0, hi = 5000;
  let last: SolverSolution | null = null;
  for (let i = 0; i < 12; i++) {
    const mid = i === 0 ? 10 : Math.sqrt(Math.max(lo, 0.05) * hi);
    const sol = solveW(mid);
    const spent = measure(full, sol).money.expectedCost / DIV;
    if (spent <= cheapest * (1 + x)) { lo = mid; last = sol; } else hi = mid;
  }
  if (last) report(`B +${x * 100}%`, full, last, { impliedW: lo });
}

// C: money only, but the lowest orb tiers are banned.
const rank = { normal: 0, greater: 1, perfect: 2 } as const;
for (const [label, ok] of [
  ['C Greater or better', (f: string, r: number) => r >= 1 || !f],
  ['C Perfect only', (f: string, r: number) => r >= 2 || !f],
  ['C Perfect Transmute/Augment only', (f: string, r: number) => r >= 2 || (f !== 'transmute' && f !== 'augment')],
] as const) {
  const graph = filtered(full, (name) => { const p = parseAction(name); return !p.family || p.family === 'forgemark' || ok(p.family, rank[p.tier]); });
  try { report(label, graph, solveMdp(graph, { costOf: buildActionCostFn(graph, goal.costModel), mode: 'cost' })); } catch (e) { sink({ label, error: String(e) }); }
}

// Sensitivity of A: how much the unchanged route loses when an input was wrong, against re-solving.
if (!big) {
  for (const at of [10, 40]) {
  const base = A.get(at)!;
  let seed = 99;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const regret = (p: PriceBook, w: number, basePrice: number) => {
    const ca = (w * DIV * SEC_ACTION) / 3600, cb = basePrice + (w * DIV * SEC_BASE) / 3600;
    const kept = base.shopping.reduce((a, m) => a + m.count * p[m.name], 0) + ca * base.steps + cb * base.bases;
    const best = solveW(w, base.sol.policy, basePrice, p).expectedCost;
    return 100 * (kept / best - 1);
  };
  const price: number[] = [];
  for (let i = 0; i < 8; i++) price.push(regret(Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, v * (0.7 + 0.6 * rnd())])), at, 1));
  sink({ label: 'sensitivity', w: at, pricePlusMinus30: { mean: price.reduce((a, b) => a + b, 0) / price.length, max: Math.max(...price) }, incomeHalf: regret(prices, at / 2, 1), incomeDouble: regret(prices, at * 2, 1), base20ex: regret(prices, at, 20) });
  }
}
