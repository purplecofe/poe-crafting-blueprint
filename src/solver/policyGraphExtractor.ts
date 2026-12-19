import type { LevelCState } from '../data/types';
import { describeAction, type ActionMeta } from '../rules/mechanicsRegistry';
import { getStateCountsC } from '../rules/transitionEngine';
import { actionQValue, type SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';

export type NodeKind = 'start' | 'mainline' | 'goal' | 'recovery' | 'restart';
export type EdgeKind = 'mainline' | 'recovery' | 'retry' | 'restart';

export interface OutcomeBranch {
  readonly id: string;
  readonly kind: EdgeKind;
  readonly label: string;
  readonly prob: number;
  readonly nextAction: ActionMeta;
  readonly nextStateKey: string;
  readonly remainingSteps: number;
}

export interface AlternativeAction {
  readonly meta: ActionMeta;
  readonly qValue: number;
  readonly deltaQ: number;
}

export interface PolicyGraphNode {
  readonly id: string;
  readonly stateId: number;
  readonly stateKey: string;
  readonly stepIndex: number | null;
  readonly kind: NodeKind;
  readonly rarityLabel: string;
  readonly heldLabels: readonly string[];
  readonly fracturedLabel: string | null;
  readonly desecratedLabel: string | null;
  readonly modSummary: string;
  readonly action: ActionMeta;
  readonly forwardProb: number;
  readonly expectedRemainingSteps: number;
  readonly branches: readonly OutcomeBranch[];
  readonly alternatives: readonly AlternativeAction[];
}

export interface PolicyGraphEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: EdgeKind;
  readonly label: string;
  readonly prob: number;
}

export interface PolicyGraphModel {
  readonly title: string;
  readonly baseName: string;
  readonly ilvl: number;
  readonly overlayLabel: string;
  readonly numStates: number;
  readonly numTransitions: number;
  readonly buildMs: number;
  readonly solveMs: number;
  readonly restartPenalty: number;
  readonly expectedSteps: number;
  readonly expectedRestarts: number;
  readonly heuristicExpectedSteps: number | null;
  readonly nanCount: number;
  readonly probErrorCount: number;
  readonly targetProbSummary: readonly {
    readonly label: string;
    readonly side: 'P' | 'S';
    readonly isDesecrated: boolean;
    readonly essenceName: string | null;
    readonly minReq: number;
    readonly baseSideRollProb: number;
    readonly matchingCount: number;
  }[];
  readonly nodes: readonly PolicyGraphNode[];
  readonly edges: readonly PolicyGraphEdge[];
  readonly mainlineNodeIds: readonly string[];
}

function popCount(m: number): number {
  let c = 0;
  let v = m;
  while (v) {
    c += v & 1;
    v >>= 1;
  }
  return c;
}

function describeState(
  st: LevelCState,
  graph: MdpGraph,
  targetLabels: readonly string[]
) {
  const { targets } = graph.ctx;
  const heldLabels: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    if ((st.mask & (1 << i)) !== 0) heldLabels.push(targetLabels[i]);
  }
  const c = getStateCountsC(st, targets);
  const rarityLabel = st.rarity === 0 ? '普通白底' : st.rarity === 1 ? '魔法藍裝' : '稀有黃裝';
  let fracturedLabel: string | null = null;
  if (st.fracId >= 0 && st.fracId < targets.length) fracturedLabel = targetLabels[st.fracId];
  else if (st.fracId === 100) fracturedLabel = '雜詞前綴';
  else if (st.fracId === 101) fracturedLabel = '雜詞後綴';

  let desecratedLabel: string | null = null;
  if (st.desSlot === 1) desecratedLabel = '目標深淵前綴';
  else if (st.desSlot === 2) desecratedLabel = '目標深淵後綴';
  else if (st.desSlot === 3) desecratedLabel = '雜詞深淵前綴';
  else if (st.desSlot === 4) desecratedLabel = '雜詞深淵後綴';

  const modSummary = st.rarity === 0 ? '0P / 0S' : `${c.p}P / ${c.s}S`;
  return { rarityLabel, heldLabels, fracturedLabel, desecratedLabel, modSummary };
}

export function extractPolicyGraph(
  graph: MdpGraph,
  sol: SolverSolution,
  heuristicSteps: number | null
): PolicyGraphModel {
  const { ctx } = graph;
  const targetLabels = ctx.targets.map((t) => t.label);
  const restartVal = sol.objective + sol.restartPenalty;

  const nodes: PolicyGraphNode[] = [];
  const edges: PolicyGraphEdge[] = [];
  const mainlineNodeIds: string[] = [];
  const visitedMainline = new Set<number>();

  let curId = graph.startId;
  const MAX_STEPS = 16;

  // Create a shared restart sink node only if any mainline edge leads to RESTART
  let restartNodeAdded = false;
  const ensureRestartNode = () => {
    if (restartNodeAdded) return;
    restartNodeAdded = true;
    nodes.push({
      id: 'node_restart',
      stateId: graph.startId,
      stateKey: 'S',
      stepIndex: null,
      kind: 'restart',
      rarityLabel: '換新基底',
      heldLabels: [],
      fracturedLabel: null,
      desecratedLabel: null,
      modSummary: '回到步驟 1',
      action: describeAction('RESTART', targetLabels),
      forwardProb: 0,
      expectedRemainingSteps: sol.expectedSteps,
      branches: [],
      alternatives: [],
    });
  };

  for (let step = 0; step < MAX_STEPS; step++) {
    const isGoal = graph.isGoal[curId] === 1;
    const nodeId = isGoal ? 'node_goal' : `main_${step}`;
    mainlineNodeIds.push(nodeId);
    visitedMainline.add(curId);

    const st = graph.states[curId];
    const desc = describeState(st, graph, targetLabels);
    const actIdx = sol.policy[curId];
    const actName = actIdx >= 0 ? graph.actionsByState[curId][actIdx].name : 'GOAL';
    const actMeta = describeAction(actName, targetLabels);

    if (isGoal) {
      nodes.push({
        id: nodeId,
        stateId: curId,
        stateKey: graph.stateKeys[curId],
        stepIndex: step + 1,
        kind: 'goal',
        ...desc,
        action: actMeta,
        forwardProb: 1,
        expectedRemainingSteps: 0,
        branches: [],
        alternatives: [],
      });
      break;
    }

    const act = graph.actionsByState[curId][actIdx];
    const curTargets = popCount(st.mask);
    const curCounts = getStateCountsC(st, ctx.targets);

    // Compute alternatives (runner-up Q values) for Node Inspector explanations
    const altList: AlternativeAction[] = [];
    const bestQ = actionQValue(graph, curId, actIdx, sol.V, restartVal);
    const rawAlts = graph.actionsByState[curId];
    for (let a = 0; a < rawAlts.length; a++) {
      if (a === actIdx) continue;
      const q = actionQValue(graph, curId, a, sol.V, restartVal);
      if (!Number.isFinite(q)) continue;
      altList.push({
        meta: describeAction(rawAlts[a].name, targetLabels),
        qValue: q,
        deltaQ: q - bestQ,
      });
    }
    altList.sort((a, b) => a.qValue - b.qValue);

    // Classify outcomes into forward progression vs retry vs recovery vs restart
    let bestFwd: { tid: number; prob: number; tCount: number; nonRestart: boolean } | null = null;
    let totalFwdProb = 0;
    const rawBranches: OutcomeBranch[] = [];

    for (let i = 0; i < act.targets.length; i++) {
      const tid = act.targets[i];
      const tp = act.probs[i];
      const tst = graph.states[tid];
      const tCount = popCount(tst.mask);
      const tCounts = getStateCountsC(tst, ctx.targets);
      const tActName = sol.policyNames[tid];
      const tMeta = describeAction(tActName, targetLabels);

      const gainedTarget = tCount > curTargets;
      const lockedTarget =
        tCount === curTargets &&
        st.fracId === -1 &&
        tst.fracId >= 0 &&
        tst.fracId < ctx.targets.length;
      const upgradedRarity = tCount === curTargets && st.rarity < tst.rarity;
      const augmentedMagic =
        tCount === curTargets && st.rarity === 1 && tst.rarity === 1 && tCounts.total > curCounts.total;
      const cleanedDes = tCount === curTargets && act.name === 'OMEN_LIGHT_ANNUL';

      const isForward =
        graph.isGoal[tid] === 1 ||
        gainedTarget ||
        lockedTarget ||
        upgradedRarity ||
        augmentedMagic ||
        cleanedDes;

      let kind: EdgeKind = 'recovery';
      if (isForward) {
        totalFwdProb += tp;
        kind = 'mainline';
        const nonRestart = tActName !== 'RESTART';
        const pick =
          !bestFwd ||
          (nonRestart && !bestFwd.nonRestart) ||
          (nonRestart === bestFwd.nonRestart && tCount > bestFwd.tCount) ||
          (nonRestart === bestFwd.nonRestart && tCount === bestFwd.tCount && tp > bestFwd.prob);
        if (pick) bestFwd = { tid, prob: tp, tCount, nonRestart };
      } else if (tActName === 'RESTART') {
        kind = 'restart';
      } else if (tid === curId || tActName === act.name) {
        kind = 'retry';
      } else {
        kind = 'recovery';
      }

      const branchLabel = isForward
        ? graph.isGoal[tid] === 1
          ? '達成全部目標'
          : lockedTarget
          ? `成功鎖定 ${targetLabels[tst.fracId]}`
          : gainedTarget
          ? `命中新目標詞綴`
          : upgradedRarity
          ? '進階至稀有黃裝'
          : '成功推進'
        : kind === 'restart'
        ? '骰歪放棄重來'
        : kind === 'retry'
        ? `維持原進度重抽`
        : `補救：${tMeta.labelZh}`;

      rawBranches.push({
        id: `br_${step}_${tid}`,
        kind,
        label: branchLabel,
        prob: tp,
        nextAction: tMeta,
        nextStateKey: graph.stateKeys[tid],
        remainingSteps: sol.V[tid],
      });
    }

    // Aggregate branches with identical (kind, nextAction.key) so UI cards & graph stay legible
    const aggMap = new Map<string, OutcomeBranch>();
    for (const b of rawBranches) {
      const k = `${b.kind}|${b.nextAction.key}`;
      const prev = aggMap.get(k);
      if (prev) {
        const newP = prev.prob + b.prob;
        aggMap.set(k, {
          ...prev,
          prob: newP,
          remainingSteps: (prev.remainingSteps * prev.prob + b.remainingSteps * b.prob) / newP,
        });
      } else {
        aggMap.set(k, b);
      }
    }
    const branches = [...aggMap.values()].sort((a, b) => {
      if (a.kind === 'mainline' && b.kind !== 'mainline') return -1;
      if (a.kind !== 'mainline' && b.kind === 'mainline') return 1;
      return b.prob - a.prob;
    });

    nodes.push({
      id: nodeId,
      stateId: curId,
      stateKey: graph.stateKeys[curId],
      stepIndex: step + 1,
      kind: step === 0 ? 'start' : 'mainline',
      ...desc,
      action: actMeta,
      forwardProb: Math.min(1, totalFwdProb),
      expectedRemainingSteps: sol.V[curId],
      branches,
      alternatives: altList.slice(0, 4),
    });

    if (!bestFwd) break;

    const nextIsGoal = graph.isGoal[bestFwd.tid] === 1;
    const nextNodeId = nextIsGoal ? 'node_goal' : `main_${step + 1}`;
    edges.push({
      id: `edge_${nodeId}_${nextNodeId}`,
      source: nodeId,
      target: nextNodeId,
      kind: 'mainline',
      label: `${(Math.min(1, totalFwdProb) * 100).toFixed(totalFwdProb < 0.01 ? 2 : 1)}%`,
      prob: Math.min(1, totalFwdProb),
    });

    // Attach up to 2 highest-probability non-mainline failure/recovery branch nodes per mainline step
    const failBranches = branches.filter((b) => b.kind !== 'mainline' && b.prob >= 0.005);
    const shownFail = failBranches.slice(0, 2);
    for (let f = 0; f < shownFail.length; f++) {
      const fb = shownFail[f];
      if (fb.kind === 'restart') {
        ensureRestartNode();
        edges.push({
          id: `edge_${nodeId}_restart`,
          source: nodeId,
          target: 'node_restart',
          kind: 'restart',
          label: `歪了重開 ${(fb.prob * 100).toFixed(1)}%`,
          prob: fb.prob,
        });
      } else if (fb.kind === 'retry') {
        edges.push({
          id: `edge_${nodeId}_retry_${f}`,
          source: nodeId,
          target: nodeId,
          kind: 'retry',
          label: `重試 ${(fb.prob * 100).toFixed(1)}%`,
          prob: fb.prob,
        });
      } else {
        const recId = `rec_${step}_${f}`;
        nodes.push({
          id: recId,
          stateId: -1,
          stateKey: fb.nextStateKey,
          stepIndex: null,
          kind: 'recovery',
          rarityLabel: '補救分支',
          heldLabels: desc.heldLabels,
          fracturedLabel: desc.fracturedLabel,
          desecratedLabel: desc.desecratedLabel,
          modSummary: '偏離主幹',
          action: fb.nextAction,
          forwardProb: 0,
          expectedRemainingSteps: fb.remainingSteps,
          branches: [],
          alternatives: [],
        });
        edges.push({
          id: `edge_${nodeId}_${recId}`,
          source: nodeId,
          target: recId,
          kind: 'recovery',
          label: `${(fb.prob * 100).toFixed(1)}%`,
          prob: fb.prob,
        });
      }
    }

    if (visitedMainline.has(bestFwd.tid) && !nextIsGoal) {
      break;
    }
    curId = bestFwd.tid;
  }

  return {
    title: ctx.goal.title,
    baseName: ctx.pool.base.name,
    ilvl: ctx.pool.ilvl,
    overlayLabel: ctx.pool.overlayLabel,
    numStates: graph.numStates,
    numTransitions: graph.numTransitions,
    buildMs: graph.buildMs,
    solveMs: sol.solveMs,
    restartPenalty: sol.restartPenalty,
    expectedSteps: sol.expectedSteps,
    expectedRestarts: sol.expectedRestarts,
    heuristicExpectedSteps: heuristicSteps,
    nanCount: sol.nanCount,
    probErrorCount: graph.probErrorCount,
    targetProbSummary: ctx.targets.map((t) => ({
      label: t.label,
      side: t.side,
      isDesecrated: t.isDesecrated,
      essenceName: t.essence?.name ?? null,
      minReq: t.minReq,
      baseSideRollProb: t.baseSideRollProb,
      matchingCount: t.matchingMods.length,
    })),
    nodes,
    edges,
    mainlineNodeIds,
  };
}
