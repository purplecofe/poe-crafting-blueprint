import type { LevelCState, WeaponProperties, WeaponRequirements } from '../data/types';
import { parseTieredAction, describeAction, type ActionMeta } from '../rules/mechanicsRegistry';
import { desJunkOf, FRAC_DEAD, fracJunkOf, getStateCountsC } from '../rules/transitionEngine';
import { actionQValue, type SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';

export type NodeKind = 'start' | 'mainline' | 'goal' | 'recovery' | 'restart';
export type EdgeKind = 'mainline' | 'recovery' | 'retry' | 'restart';
export type SemanticKind = 'action' | 'good' | 'alternative' | 'gamble' | 'brick';

export type ItemSlotKind =
  | 'target'
  | 'fractured_target'
  | 'desecrated_target'
  | 'desecrated_junk'
  | 'fractured_junk'
  | 'junk'
  | 'empty';

export interface ItemSlotView {
  readonly kind: ItemSlotKind;
  readonly label: string;
}

export interface ItemSnapshot {
  readonly rarity: 0 | 1 | 2;
  readonly prefixes: readonly ItemSlotView[];
  readonly suffixes: readonly ItemSlotView[];
}

export interface OutcomeBranch {
  readonly id: string;
  readonly kind: EdgeKind;
  readonly label: string;
  readonly prob: number;
  readonly nextAction: ActionMeta;
  readonly nextStateKey: string;
  readonly remainingSteps: number;
  readonly nextSnapshot: ItemSnapshot;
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
  readonly semanticKind: SemanticKind;
  readonly rarityLabel: string;
  readonly heldLabels: readonly string[];
  readonly fracturedLabel: string | null;
  readonly desecratedLabel: string | null;
  readonly modSummary: string;
  readonly action: ActionMeta;
  readonly whyThisStep: string;
  readonly itemSnapshot: ItemSnapshot;
  readonly forwardProb: number;
  readonly retryProb: number;
  readonly restartProb: number;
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
  readonly baseNameZh: string;
  readonly baseIconPath: string;
  readonly baseInventoryWidth: number;
  readonly baseInventoryHeight: number;
  readonly baseImplicitZh?: string;
  readonly baseProperties?: WeaponProperties;
  readonly baseRequirements?: WeaponRequirements;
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

function buildItemSnapshot(
  st: LevelCState,
  graph: MdpGraph,
  targetLabels: readonly string[]
): ItemSnapshot {
  const { targets, maxP, maxS } = graph.ctx;
  const prefixes: ItemSlotView[] = [];
  const suffixes: ItemSlotView[] = [];

  for (let i = 0; i < targets.length; i++) {
    if ((st.mask & (1 << i)) === 0) continue;
    const t = targets[i];
    const isFrac = st.fracId === i;
    const kind: ItemSlotKind = isFrac
      ? 'fractured_target'
      : t.isDesecrated
      ? 'desecrated_target'
      : 'target';
    const label = targetLabels[i];
    if (t.side === 'P') prefixes.push({ kind, label });
    else suffixes.push({ kind, label });
  }

  // Account for junk desecrated slot
  if (desJunkOf(st.desSlot)?.side === 'P') {
    prefixes.push({ kind: 'desecrated_junk', label: '深淵雜詞' });
  } else if (desJunkOf(st.desSlot)?.side === 'S') {
    suffixes.push({ kind: 'desecrated_junk', label: '深淵雜詞' });
  }

  // Account for fractured junk slot + remaining low/high junk slots
  let junkPCount = st.lowP + st.highP;
  let junkSCount = st.lowS + st.highS;

  const lockedJunkSide = fracJunkOf(st.fracId)?.side;
  if (lockedJunkSide === 'P') {
    prefixes.push({ kind: 'fractured_junk', label: '鎖定雜詞' });
    junkPCount = Math.max(0, junkPCount - 1);
  } else if (lockedJunkSide === 'S') {
    suffixes.push({ kind: 'fractured_junk', label: '鎖定雜詞' });
    junkSCount = Math.max(0, junkSCount - 1);
  }

  let lowP = Math.min(st.lowP, junkPCount);
  let highP = Math.max(0, junkPCount - lowP);
  for (let i = 0; i < highP && prefixes.length < maxP; i++) {
    prefixes.push({ kind: 'junk', label: '隨機前綴' });
  }
  for (let i = 0; i < lowP && prefixes.length < maxP; i++) {
    prefixes.push({ kind: 'junk', label: '低階前綴' });
  }

  let lowS = Math.min(st.lowS, junkSCount);
  let highS = Math.max(0, junkSCount - lowS);
  for (let i = 0; i < highS && suffixes.length < maxS; i++) {
    suffixes.push({ kind: 'junk', label: '隨機後綴' });
  }
  for (let i = 0; i < lowS && suffixes.length < maxS; i++) {
    suffixes.push({ kind: 'junk', label: '低階後綴' });
  }

  const maxPerSideP = st.rarity === 0 ? 0 : st.rarity === 1 ? 1 : maxP;
  const maxPerSideS = st.rarity === 0 ? 0 : st.rarity === 1 ? 1 : maxS;
  while (prefixes.length < maxP) {
    prefixes.push({ kind: 'empty', label: prefixes.length < maxPerSideP ? '空前綴' : '—' });
  }
  while (suffixes.length < maxS) {
    suffixes.push({ kind: 'empty', label: suffixes.length < maxPerSideS ? '空後綴' : '—' });
  }

  return {
    rarity: st.rarity,
    prefixes: prefixes.slice(0, maxP),
    suffixes: suffixes.slice(0, maxS),
  };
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
  const rarityLabel = st.rarity === 0 ? '普通白底' : st.rarity === 1 ? '魔法裝備' : '稀有裝備';
  let fracturedLabel: string | null = null;
  if (st.fracId >= 0 && st.fracId < targets.length) fracturedLabel = targetLabels[st.fracId];
  else if (fracJunkOf(st.fracId)?.side === 'P') fracturedLabel = '雜詞前綴';
  else if (fracJunkOf(st.fracId)?.side === 'S') fracturedLabel = '雜詞後綴';
  else if (st.fracId === FRAC_DEAD) fracturedLabel = '卡住目標的雜詞';

  let desecratedLabel: string | null = null;
  if (st.desSlot === 1) desecratedLabel = '目標深淵前綴';
  else if (st.desSlot === 2) desecratedLabel = '目標深淵後綴';
  else if (desJunkOf(st.desSlot)?.side === 'P') desecratedLabel = '深淵雜詞前綴';
  else if (desJunkOf(st.desSlot)?.side === 'S') desecratedLabel = '深淵雜詞後綴';

  const modSummary = st.rarity === 0 ? '0 前 / 0 後' : `${c.p} 前 / ${c.s} 後`;
  const itemSnapshot = buildItemSnapshot(st, graph, targetLabels);
  return { rarityLabel, heldLabels, fracturedLabel, desecratedLabel, modSummary, itemSnapshot };
}

function formatProb(p: number): string {
  const pct = p * 100;
  if (pct > 0 && pct < 0.01) return '< 0.01%';
  if (pct > 99.9 && pct < 100) return `${pct.toFixed(2)}%`;
  if (pct > 0 && pct < 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}

function buildWhyThisStep(
  actMeta: ActionMeta,
  st: LevelCState,
  forwardProb: number,
  restartProb: number,
  totalMods: number
): string {
  const key = actMeta.key;
  const parsed = parseTieredAction(key);
  const tierHint =
    parsed.family && parsed.minModLevel > 1
      ? `（詞綴等級 ≥ ${parsed.minModLevel}，自動剔除低階雜詞）`
      : '';
  const orbName = actMeta.labelZh.split('（')[0];

  if (key === 'GOAL') return '所有目標詞綴均已到位，可以進行打品質與插槽符文收尾。';
  if (key === 'RESTART') return '!目前繼續補救的成本高於重來!，直接換新白底更划算。';
  if (key === 'FRACTURE') {
    return `當前已有 ${totalMods} 條詞綴，使用 [破裂石] 鎖定 1 條關鍵詞（成功 ${formatProb(forwardProb)}），!鎖歪建議換新底子!。`;
  }
  if (parsed.baseKey === 'NEW_BASE_TRANSMUTE') {
    return `從白底開始點 [${orbName}]${tierHint}，隨機獲得 1 條前綴或後綴。`;
  }
  if (parsed.baseKey === 'AUGMENT') {
    return `只有 1 條詞綴時點 [${orbName}]${tierHint} 補齊另一側，準備進入精髓或富豪階段。`;
  }
  if (parsed.baseKey === 'REGAL') {
    return `點 [${orbName}]${tierHint} 升級為稀有裝備，若未出目標詞綴可依後續分支補救。`;
  }
  if (key === 'OMEN_LIGHT_ANNUL') {
    return `深淵詞綴未中目標，啟動 [光明之兆] 精準清除深淵詞，不會傷到其他詞綴。`;
  }
  if (key.startsWith('ESSENCE_REGAL:')) {
    return `${actMeta.ruleSummary}（確定成功 100%）`;
  }
  if (key.startsWith('ESSENCE_SINISTRAL_CRYST:') || key.startsWith('ESSENCE_DEXTRAL_CRYST:')) {
    return forwardProb >= 0.999
      ? `${actMeta.ruleSummary}`
      : `${actMeta.ruleSummary} 賭不蓋掉既有目標詞（保住機率 ${formatProb(forwardProb)}）。`;
  }
  if (restartProb >= 0.15) {
    return `${actMeta.ruleSummary} !有 ${formatProb(restartProb)} 機率需要放棄重開!。`;
  }
  if (st.rarity === 2 && forwardProb < 0.8 && forwardProb > 0) {
    return `${actMeta.ruleSummary}（單步推進 ${formatProb(forwardProb)}）`;
  }
  return actMeta.ruleSummary;
}

function classifySemantic(
  kind: NodeKind,
  actName: string,
  forwardProb: number,
  restartProb: number
): SemanticKind {
  if (kind === 'goal') return 'good';
  if (kind === 'restart' || actName === 'RESTART') return 'brick';
  if (kind === 'recovery') return 'alternative';
  if (actName === 'FRACTURE') return 'gamble';
  if (restartProb >= 0.15) return 'gamble';
  if (actName.startsWith('ESSENCE_REGAL:')) return 'good';
  if (forwardProb >= 0.999) return 'action';
  if (forwardProb < 0.7) return 'gamble';
  return 'action';
}

export function extractPolicyGraph(
  graph: MdpGraph,
  sol: SolverSolution,
  heuristicSteps: number | null
): PolicyGraphModel {
  const { ctx } = graph;
  const targetLabels = ctx.targets.map((t) => t.label);
  const targetEssenceNames = ctx.targets.map((t) => t.essence?.name ?? null);
  const restartVal = sol.objective + sol.restartPenalty;

  const nodes: PolicyGraphNode[] = [];
  const edges: PolicyGraphEdge[] = [];
  const mainlineNodeIds: string[] = [];
  const visitedMainline = new Set<number>();

  let curId = graph.startId;
  const MAX_STEPS = 16;

  let restartNodeAdded = false;
  const emptySnap: ItemSnapshot = {
    rarity: 0,
    prefixes: Array.from({ length: ctx.maxP }, () => ({ kind: 'empty' as const, label: '—' })),
    suffixes: Array.from({ length: ctx.maxS }, () => ({ kind: 'empty' as const, label: '—' })),
  };

  const ensureRestartNode = () => {
    if (restartNodeAdded) return;
    restartNodeAdded = true;
    const act = describeAction('RESTART', targetLabels, targetEssenceNames, ctx.profile.abyssBone);
    nodes.push({
      id: 'node_restart',
      stateId: graph.startId,
      stateKey: 'S',
      stepIndex: null,
      kind: 'restart',
      semanticKind: 'brick',
      rarityLabel: '換新底子',
      heldLabels: [],
      fracturedLabel: null,
      desecratedLabel: null,
      modSummary: '回到步驟 1',
      action: act,
      whyThisStep: '!鎖歪或補救過貴!，建議直接購買新白底重頭開始。',
      itemSnapshot: emptySnap,
      forwardProb: 0,
      retryProb: 0,
      restartProb: 0,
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
    const actMeta = describeAction(actName, targetLabels, targetEssenceNames, ctx.profile.abyssBone);

    if (isGoal) {
      nodes.push({
        id: nodeId,
        stateId: curId,
        stateKey: graph.stateKeys[curId],
        stepIndex: step + 1,
        kind: 'goal',
        semanticKind: 'good',
        ...desc,
        action: actMeta,
        whyThisStep: '所有目標詞綴均已達成，裝備成型。',
        forwardProb: 1,
        retryProb: 0,
        restartProb: 0,
        expectedRemainingSteps: 0,
        branches: [],
        alternatives: [],
      });
      break;
    }

    const act = graph.actionsByState[curId][actIdx];
    const curTargets = popCount(st.mask);
    const curCounts = getStateCountsC(st, ctx.targets);

    // Runner-up actions for Node Detail sheet
    const altList: AlternativeAction[] = [];
    const bestQ = actionQValue(graph, curId, actIdx, sol.V, restartVal);
    const rawAlts = graph.actionsByState[curId];
    for (let a = 0; a < rawAlts.length; a++) {
      if (a === actIdx) continue;
      const q = actionQValue(graph, curId, a, sol.V, restartVal);
      if (!Number.isFinite(q)) continue;
      altList.push({
        meta: describeAction(rawAlts[a].name, targetLabels, targetEssenceNames, ctx.profile.abyssBone),
        qValue: q,
        deltaQ: q - bestQ,
      });
    }
    altList.sort((a, b) => a.qValue - b.qValue);

    let bestFwd: { tid: number; prob: number; tCount: number; nonRestart: boolean } | null = null;
    let totalFwdProb = 0;
    let totalRetryProb = 0;
    let totalRestartProb = 0;
    const rawBranches: OutcomeBranch[] = [];

    for (let i = 0; i < act.targets.length; i++) {
      const tid = act.targets[i];
      const tp = act.probs[i];
      const tst = graph.states[tid];
      const tCount = popCount(tst.mask);
      const tCounts = getStateCountsC(tst, ctx.targets);
      const tActName = sol.policyNames[tid];
      const tMeta = describeAction(tActName, targetLabels, targetEssenceNames, ctx.profile.abyssBone);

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
      const curFracturable = curCounts.total - (st.desSlot !== 0 ? 1 : 0);
      const nextFracturable = tCounts.total - (tst.desSlot !== 0 ? 1 : 0);
      const unlockedFracture =
        tCount === curTargets &&
        st.rarity === 2 &&
        tst.rarity === 2 &&
        st.fracId === -1 &&
        curFracturable < 4 &&
        nextFracturable >= 4;
      const preparedEssenceOrDes =
        tCount === curTargets &&
        st.rarity === 2 &&
        tst.rarity === 2 &&
        tCounts.total > curCounts.total &&
        (tActName.startsWith('ESSENCE_SINISTRAL_CRYST:') ||
          tActName.startsWith('ESSENCE_DEXTRAL_CRYST:') ||
          tActName.startsWith('DESECRATE_'));

      const isForward =
        graph.isGoal[tid] === 1 ||
        gainedTarget ||
        lockedTarget ||
        upgradedRarity ||
        augmentedMagic ||
        cleanedDes ||
        unlockedFracture ||
        preparedEssenceOrDes;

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
        totalRestartProb += tp;
      } else if (tid === curId || tActName === act.name) {
        kind = 'retry';
        totalRetryProb += tp;
      } else {
        kind = 'recovery';
      }

      const branchLabel = isForward
        ? graph.isGoal[tid] === 1
          ? '達成全部目標'
          : lockedTarget
          ? `成功鎖定 ${targetLabels[tst.fracId]}`
          : gainedTarget
          ? '命中目標詞綴'
          : upgradedRarity
          ? '升級為稀有裝備'
          : unlockedFracture
          ? '補滿 4 詞解鎖破裂石'
          : preparedEssenceOrDes
          ? '墊詞準備結晶／深淵'
          : '成功推進'
        : kind === 'restart'
        ? '鎖歪或報廢，換新底子'
        : kind === 'retry'
        ? '維持原進度重試'
        : `改走補救：${tMeta.labelZh}`;

      rawBranches.push({
        id: `br_${step}_${tid}`,
        kind,
        label: branchLabel,
        prob: tp,
        nextAction: tMeta,
        nextStateKey: graph.stateKeys[tid],
        remainingSteps: sol.stepV[tid],
        nextSnapshot: buildItemSnapshot(tst, graph, targetLabels),
      });
    }

    // Aggregate branches with identical (kind, nextAction.key)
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

    const nodeKind: NodeKind = step === 0 ? 'start' : 'mainline';
    const fwdClamped = Math.min(1, totalFwdProb);
    const semanticKind = classifySemantic(nodeKind, actName, fwdClamped, totalRestartProb);
    const whyThisStep = buildWhyThisStep(actMeta, st, fwdClamped, totalRestartProb, curCounts.total);

    nodes.push({
      id: nodeId,
      stateId: curId,
      stateKey: graph.stateKeys[curId],
      stepIndex: step + 1,
      kind: nodeKind,
      semanticKind,
      ...desc,
      action: actMeta,
      whyThisStep,
      forwardProb: fwdClamped,
      retryProb: Math.min(1, totalRetryProb),
      restartProb: Math.min(1, totalRestartProb),
      expectedRemainingSteps: sol.stepV[curId],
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
      label: formatProb(fwdClamped),
      prob: fwdClamped,
    });

    // Attach up to 2 highest-probability non-retry failure/recovery branch nodes per step
    // (Retry probability is cleanly embedded on the node itself to avoid overlapping self-loop arrows)
    const failBranches = branches.filter(
      (b) => (b.kind === 'recovery' || b.kind === 'restart') && b.prob >= 0.005
    );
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
          label: `重開 ${formatProb(fb.prob)}`,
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
          semanticKind: 'alternative',
          rarityLabel: '補救方案',
          heldLabels: desc.heldLabels,
          fracturedLabel: desc.fracturedLabel,
          desecratedLabel: desc.desecratedLabel,
          modSummary: '偏離主線',
          action: fb.nextAction,
          whyThisStep: `偏離主線時改用 ${fb.nextAction.labelZh}。`,
          itemSnapshot: fb.nextSnapshot,
          forwardProb: 0,
          retryProb: 0,
          restartProb: 0,
          expectedRemainingSteps: fb.remainingSteps,
          branches: [],
          alternatives: [],
        });
        edges.push({
          id: `edge_${nodeId}_${recId}`,
          source: nodeId,
          target: recId,
          kind: 'recovery',
          label: `補救 ${formatProb(fb.prob)}`,
          prob: fb.prob,
        });
      }
    }

    if (visitedMainline.has(bestFwd.tid) && !nextIsGoal) {
      break;
    }
    curId = bestFwd.tid;
  }

  const base = ctx.pool.base;
  return {
    title: ctx.goal.title,
    baseName: base.name,
    baseNameZh: base.nameZh || base.name,
    baseIconPath: base.iconPath || '',
    baseInventoryWidth: base.inventoryWidth || 2,
    baseInventoryHeight: base.inventoryHeight || 4,
    baseImplicitZh: base.implicitZh,
    baseProperties: base.properties,
    baseRequirements: base.requirements,
    ilvl: ctx.pool.ilvl,
    overlayLabel: ctx.pool.overlayLabel,
    numStates: graph.numStates,
    numTransitions: graph.numTransitions,
    buildMs: graph.buildMs,
    solveMs: sol.solveMs,
    restartPenalty: sol.restartPenalty,
    expectedSteps: sol.stepV[graph.startId],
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
