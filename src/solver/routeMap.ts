import { CURRENCY_ICON_PATHS as ICON, getEssenceIconPath } from '../data/assets';
import type { LevelCState, OrbFamily } from '../data/types';
import { getEssenceNameZh, parseTieredAction } from '../rules/mechanicsRegistry';
import { desJunkOf, getStateCountsC, type ResolvedGoalContext } from '../rules/transitionEngine';
import type { SolverSolution } from './howardSolver';
import type { MdpGraph } from './mdpGraph';

/*
 * Turns a solved policy into "you have this → do this → if you get X, do Y" branches.
 * Every probability is a real single-use outcome under the optimal policy; nothing is narrated
 * along a lucky path. Text uses [currency] {modifier} !warning! markup.
 */

export interface RouteMaterial {
  readonly name: string;
  readonly iconPath: string;
}

export type SlotKind = 'hit' | 'blocker' | 'locked' | 'junk' | 'lockedJunk' | 'abyssJunk' | 'empty';

export interface RouteSlot {
  readonly kind: SlotKind;
  readonly label: string;
}

export interface RouteBoard {
  readonly prefixes: readonly RouteSlot[];
  readonly suffixes: readonly RouteSlot[];
}

export interface RouteOutcome {
  readonly id: string;
  /** good: gained something; loss: lost a target; neutral: no progress; brick: start over. */
  readonly tone: 'good' | 'loss' | 'neutral' | 'brick';
  readonly kind: 'goal' | 'next' | 'repeat' | 'restart';
  readonly prob: number;
  readonly label: string;
  /** Set when another outcome reads the same; tells which one you have. */
  readonly note: string | null;
  readonly nextStepId: string | null;
  readonly nextSituationId: string | null;
  /** Expected uses from here, restarts included. */
  readonly remaining: number;
}

export interface RouteSituation {
  readonly id: string;
  readonly stepId: string;
  readonly rarity: 0 | 1 | 2;
  readonly board: RouteBoard;
  /** Extra check needed to tell this apart from a look-alike item with another best action. */
  readonly hint: string | null;
  readonly materials: readonly RouteMaterial[];
  /** Expected number of times this is reached per finished item. */
  readonly visits: number;
  readonly remaining: number;
  readonly outcomes: readonly RouteOutcome[];
}

export interface RouteStep {
  readonly id: string;
  readonly name: string;
  readonly icons: readonly string[];
  readonly why: string;
  readonly uses: number;
  readonly situations: readonly RouteSituation[];
}

export interface RouteMap {
  readonly steps: readonly RouteStep[];
  readonly shopping: readonly (RouteMaterial & { readonly count: number })[];
  readonly bases: number;
  readonly expectedSteps: number;
  readonly targetLabels: readonly string[];
}

const TIER_ZH = { normal: '', greater: '高階', perfect: '完美' } as const;
const ORB: Readonly<Record<OrbFamily, readonly [string, string]>> = {
  transmute: ['蛻變石', ICON.transmute],
  augment: ['增幅石', ICON.augment],
  regal: ['富豪石', ICON.regal],
  exalt: ['崇高石', ICON.exalt],
  chaos: ['混沌石', ICON.chaos],
};
const ANNUL: RouteMaterial = { name: '無效石', iconPath: ICON.annul };
const omen = (name: string, iconPath: string): RouteMaterial => ({ name: `${name}之兆`, iconPath });
const OMEN: Readonly<Record<string, RouteMaterial>> = {
  OMEN_SINISTRAL_EXALT: omen('左旋提升', ICON.omen_sinistral_exalt),
  OMEN_DEXTRAL_EXALT: omen('右旋提升', ICON.omen_dextral_exalt),
  OMEN_SINISTRAL_ERASURE_CHAOS: omen('左旋抹除', ICON.omen_sinistral_erasure),
  OMEN_DEXTRAL_ERASURE_CHAOS: omen('右旋抹除', ICON.omen_dextral_erasure),
  OMEN_WHITTLING_CHAOS: omen('削切', ICON.omen_whittling),
  OMEN_SINISTRAL_ANNUL: omen('左旋廢止', ICON.omen_sinistral_annul),
  OMEN_DEXTRAL_ANNUL: omen('右旋廢止', ICON.omen_dextral_annul),
  OMEN_LIGHT_ANNUL: omen('光明', ICON.omen_light),
  ESSENCE_SINISTRAL_CRYST: omen('左旋結晶', ICON.omen_sinistral_cryst),
  ESSENCE_DEXTRAL_CRYST: omen('右旋結晶', ICON.omen_dextral_cryst),
};
const NECROMANCY = {
  P: omen('左旋死靈術', 'Art/2DItems/Currency/Omens/OmenOnAbyssAddPrefixes.webp'),
  S: omen('右旋死靈術', 'Art/2DItems/Currency/Omens/OmenOnAbyssAddSuffixes.webp'),
} as const;

const STEP_TEXT: Readonly<Record<string, readonly [string, string]>> = {
  NEW_BASE_TRANSMUTE: ['點蛻變', '白底隨機出一條詞，出什麼決定下一手。'],
  AUGMENT: ['補增幅', '藍裝只有一條詞時，一定補在空著的那一側。'],
  REGAL: ['點富豪', '藍裝變黃裝，原本的詞留著，再隨機多一條。'],
  EXALT: ['丟崇高', '隨機補一條詞，前後綴都可能。'],
  OMEN_SINISTRAL_EXALT: ['補前綴', '預兆保證這手只補前綴。'],
  OMEN_DEXTRAL_EXALT: ['補後綴', '預兆保證這手只補後綴。'],
  CHAOS: ['洗詞', '隨機拿掉一條，再隨機補一條。'],
  OMEN_SINISTRAL_ERASURE_CHAOS: ['洗前綴', '只會拿掉前綴。後綴滿了的話，補回來的也一定是前綴。'],
  OMEN_DEXTRAL_ERASURE_CHAOS: ['洗後綴', '只會拿掉後綴。前綴滿了的話，補回來的也一定是後綴。'],
  OMEN_WHITTLING_CHAOS: ['削掉低階詞', '一定拿掉需求等級最低的那條，再隨機補一條。'],
  ANNUL: ['丟無效', '隨機拿掉一條，騰出空位。'],
  OMEN_SINISTRAL_ANNUL: ['拔前綴', '只拿掉一條前綴，後綴不動。'],
  OMEN_DEXTRAL_ANNUL: ['拔後綴', '只拿掉一條後綴，前綴不動。'],
  OMEN_LIGHT_ANNUL: ['清掉深淵詞', '只拿掉深淵詞，其他詞都不動。'],
  FRACTURE: ['上破裂', '隨機鎖死一條詞。鎖對了，後面怎麼洗都不會丟。'],
  ESSENCE_REGAL: ['上精髓', '藍裝變黃裝，而且必定拿到指定的詞。!黃裝點不下去。!'],
  ESSENCE_PERFECT: ['上完美精髓', '隨機拿掉一條詞，換成指定的詞。只能點黃裝。'],
  ESSENCE_SINISTRAL_CRYST: ['精髓換前綴', '預兆讓完美精髓只拿掉前綴。'],
  ESSENCE_DEXTRAL_CRYST: ['精髓換後綴', '預兆讓完美精髓只拿掉後綴。'],
  DESECRATE_SINISTRAL: ['揭深淵前綴', '三選一，看有沒有要的詞。'],
  DESECRATE_DEXTRAL: ['揭深淵後綴', '三選一，看有沒有要的詞。'],
  DESECRATE_SINISTRAL_ECHOES: ['揭深淵前綴', '三選一沒中，可以再重抽一次。'],
  DESECRATE_DEXTRAL_ECHOES: ['揭深淵後綴', '三選一沒中，可以再重抽一次。'],
};

function splitAction(action: string): { base: string; targetIdx: number } {
  const [head, idx] = action.split(':');
  return { base: idx === undefined ? parseTieredAction(action).baseKey : head, targetIdx: Number(idx ?? -1) };
}

/** What one use of `action` consumes on an item in state `st`. */
export function actionMaterials(
  action: string,
  st: LevelCState,
  ctx: ResolvedGoalContext
): readonly RouteMaterial[] {
  const { base, targetIdx } = splitAction(action);
  const lead = OMEN[base] ? [OMEN[base]] : [];
  const { family, tier } = parseTieredAction(action);
  if (family) {
    const [name, iconPath] = ORB[family];
    return [...lead, { name: TIER_ZH[tier] + name, iconPath }];
  }
  if (base === 'FRACTURE') return [{ name: '破裂石', iconPath: ICON.fracture }];
  if (base.endsWith('ANNUL')) return [...lead, ANNUL];
  if (base.startsWith('ESSENCE')) {
    const name = ctx.targets[targetIdx].essence?.name;
    return [...lead, { name: getEssenceNameZh(name), iconPath: getEssenceIconPath(name) }];
  }
  if (base.startsWith('DESECRATE')) {
    const c = getStateCountsC(st, ctx.targets);
    const out: RouteMaterial[] = [];
    // With both sides open the bone picks a side at random unless an omen fixes it.
    if (c.p < ctx.maxP && c.s < ctx.maxS) out.push(NECROMANCY[ctx.targets[targetIdx].side]);
    if (base.endsWith('ECHOES')) out.push(omen('深淵迴響', ICON.omen_abyssal_echoes));
    out.push({ name: ctx.profile.abyssBone.nameZh, iconPath: ctx.profile.abyssBone.iconPath });
    return out;
  }
  return [];
}

const lockedJunkSide = (st: LevelCState) =>
  st.fracId === 100 || st.fracId === 103 ? 'P' : st.fracId === 101 || st.fracId === 104 ? 'S' : null;

function boardOf(st: LevelCState, ctx: ResolvedGoalContext): RouteBoard {
  const side = (s: 'P' | 'S'): RouteSlot[] => {
    const word = s === 'P' ? '前綴' : '後綴';
    const out: RouteSlot[] = [];
    for (const t of ctx.targets) {
      if (t.side !== s || (st.mask & (1 << t.idx)) === 0) continue;
      out.push({ kind: st.fracId === t.idx ? 'locked' : 'hit', label: t.label });
    }
    let junk = s === 'P' ? st.lowP + st.highP : st.lowS + st.highS;
    for (const t of ctx.targets) {
      if (ctx.blockerSide[t.idx] !== s || (st.blk & (1 << t.idx)) === 0) continue;
      out.push({ kind: 'blocker', label: `卡住${t.label}的同類詞` });
      junk--;
    }
    if (lockedJunkSide(st) === s) {
      out.push({ kind: 'lockedJunk', label: `雜詞${word}` });
      junk--;
    }
    const abyss = desJunkOf(st.desSlot);
    if (abyss?.side === s && junk > 0) {
      out.push({
        kind: 'abyssJunk',
        label: abyss.jams >= 0 ? `深淵雜詞，卡住${ctx.targets[abyss.jams].label}` : '深淵雜詞',
      });
      junk--;
    }
    for (; junk > 0; junk--) out.push({ kind: 'junk', label: `雜詞${word}` });
    const room = st.rarity === 2 ? (s === 'P' ? ctx.maxP : ctx.maxS) : 1;
    while (out.length < room) out.push({ kind: 'empty', label: `空${word}` });
    return out;
  };
  return { prefixes: side('P'), suffixes: side('S') };
}

const lowJunk = (st: LevelCState) => st.lowP + st.lowS - (st.fracId === 103 || st.fracId === 104 ? 1 : 0);

/** Junk below this level is what Omen of Whittling would remove first, so it can change the plan. */
function lowJunkHint(counts: readonly number[], ctx: ResolvedGoalContext): string {
  const lo = Math.min(...counts);
  const hi = Math.max(...counts);
  return `沒鎖的雜詞裡，需求等級低於 ${ctx.whittleRefReq} 的有 ${lo === hi ? lo : `${lo}–${hi}`} 條`;
}

const lookOf = (st: LevelCState) =>
  [st.rarity, st.mask, st.lowP + st.highP, st.lowS + st.highS, st.blk, lockedJunkSide(st) ?? st.fracId, st.desSlot].join('.');

function outcomeLabel(
  base: string,
  from: LevelCState,
  to: LevelCState,
  ctx: ResolvedGoalContext
): { label: string; tone: RouteOutcome['tone'] } {
  const names = (bits: number) =>
    ctx.targets.filter((t) => bits & (1 << t.idx)).map((t) => `{${t.label}}`).join('、');
  if (to.fracId === 102) return { label: '鎖到擋住目標的詞', tone: 'loss' };
  if (from.fracId === -1 && to.fracId !== -1) {
    return to.fracId < 100
      ? { label: `鎖到 ${names(1 << to.fracId)}`, tone: 'good' }
      : { label: `鎖到沒用的${lockedJunkSide(to) === 'P' ? '前綴' : '後綴'}`, tone: 'loss' };
  }
  const gained = to.mask & ~from.mask;
  const lost = from.mask & ~to.mask;
  const jammed = to.blk & ~from.blk;
  const freed = from.blk & ~to.blk & ~gained;
  const dP = to.lowP + to.highP - from.lowP - from.highP;
  const dS = to.lowS + to.highS - from.lowS - from.highS;
  const added = dP > 0 ? '前綴' : dS > 0 ? '後綴' : null;
  const removed = dP < 0 ? '前綴' : dS < 0 ? '後綴' : null;

  if (gained && lost) return { label: `出 ${names(gained)}，但洗掉 ${names(lost)}`, tone: 'loss' };
  if (gained) {
    const verb = base.startsWith('ESSENCE') ? '必定拿到' : base.startsWith('DESECRATE') ? '揭到' : '出';
    return { label: `${verb} ${names(gained)}${removed ? `，換掉一條${removed}雜詞` : ''}`, tone: 'good' };
  }
  if (lost && jammed) return { label: `洗掉 ${names(lost)}，補回一條同類但不合格的詞`, tone: 'loss' };
  if (jammed) return { label: `出 ${names(jammed)} 的同類詞，但不合格，位子被卡住`, tone: 'loss' };
  if (freed && !lost) return { label: `拿掉卡住 ${names(freed)} 的同類詞`, tone: 'good' };
  if (lost) return { label: `洗掉 ${names(lost)}${added ? `，補回沒用的${added}` : ''}`, tone: 'loss' };
  const jams = desJunkOf(to.desSlot)?.jams ?? -1;
  if (base.startsWith('DESECRATE') && jams >= 0) {
    return { label: `沒揭到，拿到會卡住 ${names(1 << jams)} 的深淵雜詞`, tone: 'loss' };
  }
  if (base.startsWith('DESECRATE')) return { label: '沒揭到，只能先拿一條深淵雜詞', tone: 'neutral' };
  if (base.endsWith('ANNUL')) return { label: `拿掉一條${removed ?? ''}雜詞`, tone: 'good' };
  if (added && removed) return { label: `${removed}雜詞換成${added}雜詞`, tone: 'neutral' };
  if (added) return { label: `出沒用的${added}`, tone: 'neutral' };
  return { label: '還是雜詞', tone: 'neutral' };
}

/**
 * Expected visits (and visit-weighted total time) of each state within one base, under the policy:
 * v = e0 + Pᵀv and w = Pᵀ(v + w), with the goal and discarded bases absorbing.
 *
 * Solved by exact state elimination (GTH): long washes mix so slowly that iterative solvers stall,
 * and GTH never subtracts, so near-certain loops stay accurate.
 */
function occupancy(graph: MdpGraph, sol: SolverSolution) {
  const index = new Map<number, number>([[graph.startId, 0]]);
  const order = [graph.startId];
  const succ: Map<number, number>[] = [];
  const pred: Map<number, number>[] = [new Map()];
  for (let i = 0; i < order.length; i++) {
    const row = new Map<number, number>();
    succ.push(row);
    const s = order[i];
    if (graph.isGoal[s]) continue;
    const act = graph.actionsByState[s][sol.policy[s]];
    if (act.isRestart) continue;
    for (let k = 0; k < act.targets.length; k++) {
      let j = index.get(act.targets[k]);
      if (j === undefined) {
        j = order.length;
        index.set(act.targets[k], j);
        order.push(act.targets[k]);
        pred.push(new Map());
      }
      row.set(j, (row.get(j) ?? 0) + act.probs[k]);
      pred[j].set(i, row.get(j)!);
    }
  }

  const n = order.length;
  const original = succ.map((row) => [...row]);
  const exit = succ.map((row) => (row.size === 0 ? 1 : 0));
  const alive = new Set(order.keys());
  const plan: { k: number; out: number; from: [number, number][]; to: [number, number][] }[] = [];
  while (alive.size > 0) {
    let k = -1;
    let best = Infinity;
    for (const j of alive) {
      const cost = pred[j].size * succ[j].size;
      if (cost < best) {
        best = cost;
        k = j;
      }
    }
    alive.delete(k);
    succ[k].delete(k);
    pred[k].delete(k);
    const from = [...pred[k]];
    const to = [...succ[k]];
    const out = exit[k] + to.reduce((a, [, p]) => a + p, 0);
    plan.push({ k, out, from, to });
    for (const [m] of to) pred[m].delete(k);
    for (const [i, pik] of from) {
      succ[i].delete(k);
      exit[i] += (pik * exit[k]) / out;
      for (const [m, pkm] of to) {
        const p = (succ[i].get(m) ?? 0) + (pik * pkm) / out;
        succ[i].set(m, p);
        pred[m].set(i, p);
      }
    }
  }

  const solve = (b: Float64Array) => {
    const rhs = b.slice();
    for (const { k, out, to } of plan) for (const [m, p] of to) rhs[m] += (rhs[k] * p) / out;
    const x = new Float64Array(n);
    for (let q = plan.length - 1; q >= 0; q--) {
      const { k, out, from } = plan[q];
      x[k] = from.reduce((a, [i, p]) => a + x[i] * p, rhs[k]) / out;
    }
    return x;
  };

  const start = new Float64Array(n);
  start[0] = 1;
  const v = solve(start);
  const lateness = new Float64Array(n);
  original.forEach((row, i) => row.forEach(([j, p]) => (lateness[j] += p * v[i])));
  const w = solve(lateness);
  const visits = new Float64Array(graph.numStates);
  const time = new Float64Array(graph.numStates);
  let finished = 0;
  order.forEach((s, j) => {
    visits[s] = v[j];
    time[s] = w[j];
    if (graph.isGoal[s]) finished += v[j];
  });
  return { visits, time, finished };
}

export function extractRouteMap(graph: MdpGraph, sol: SolverSolution): RouteMap {
  const { ctx } = graph;
  const { visits, time, finished } = occupancy(graph, sol);
  const bases = 1 / finished;
  const actionOf = (s: number) => graph.actionsByState[s][sol.policy[s]];

  // One situation = items that look alike to the player and share the best action.
  interface Draft { id: string; stepId: string; action: string; states: number[] }
  const drafts = new Map<string, Draft>();
  const situationOf = new Map<number, string>();
  const actionsByLook = new Map<string, Set<string>>();
  for (let s = 0; s < graph.numStates; s++) {
    if (visits[s] <= 0 || graph.isGoal[s]) continue;
    const look = lookOf(graph.states[s]);
    const action = actionOf(s).name;
    (actionsByLook.get(look) ?? actionsByLook.set(look, new Set()).get(look)!).add(action);
    if (actionOf(s).isRestart) continue;
    const id = `${look}|${action}`;
    const draft = drafts.get(id) ?? { id, stepId: splitAction(action).base, action, states: [] };
    draft.states.push(s);
    drafts.set(id, draft);
    situationOf.set(s, id);
  }

  const shopping = new Map<string, RouteMaterial & { count: number }>();
  const steps = new Map<string, { situations: RouteSituation[]; uses: number; time: number }>();

  for (const d of drafts.values()) {
    const weight = d.states.reduce((a, s) => a + visits[s], 0);
    const st = graph.states[d.states[0]];
    const merged = new Map<string, RouteOutcome>();
    const lows = new Map<string, number[]>();
    for (const s of d.states) {
      const act = actionOf(s);
      for (let i = 0; i < act.targets.length; i++) {
        const t = act.targets[i];
        const prob = (act.probs[i] * visits[s]) / weight;
        const text = outcomeLabel(d.stepId, graph.states[s], graph.states[t], ctx);
        const nextSituationId = situationOf.get(t) ?? null;
        const kind = graph.isGoal[t]
          ? 'goal'
          : nextSituationId === d.id
          ? 'repeat'
          : nextSituationId === null
          ? 'restart'
          : 'next';
        const key = `${text.label}|${kind}|${nextSituationId}`;
        const prev = merged.get(key);
        const total = (prev?.prob ?? 0) + prob;
        lows.set(key, [...(lows.get(key) ?? []), lowJunk(graph.states[t])]);
        merged.set(key, {
          id: `${d.id}>${key}`,
          tone: kind === 'goal' ? 'good' : kind === 'restart' ? 'brick' : text.tone,
          kind,
          prob: total,
          label: text.label,
          note: null,
          nextStepId: nextSituationId ? drafts.get(nextSituationId)!.stepId : null,
          nextSituationId,
          remaining: ((prev?.remaining ?? 0) * (prev?.prob ?? 0) + sol.V[t] * prob) / total,
        });
      }
    }

    const outcomes = [...merged].map(([key, o]) =>
      [...merged.values()].some((x) => x !== o && x.label === o.label)
        ? { ...o, note: lowJunkHint(lows.get(key)!, ctx) }
        : o
    );

    const materials = actionMaterials(d.action, st, ctx);
    for (const m of materials) {
      const prev = shopping.get(m.name);
      shopping.set(m.name, { ...m, count: (prev?.count ?? 0) + weight * bases });
    }

    let hint: string | null = null;
    if ((actionsByLook.get(lookOf(st))?.size ?? 0) > 1) {
      hint = lowJunkHint(d.states.map((s) => lowJunk(graph.states[s])), ctx);
    }

    const step = steps.get(d.stepId) ?? { situations: [], uses: 0, time: 0 };
    step.uses += weight * bases;
    step.time += d.states.reduce((a, s) => a + time[s], 0) * bases;
    step.situations.push({
      id: d.id,
      stepId: d.stepId,
      rarity: st.rarity,
      board: boardOf(st, ctx),
      hint,
      materials,
      visits: weight * bases,
      remaining: d.states.reduce((a, s) => a + sol.V[s] * visits[s], 0) / weight,
      outcomes: outcomes.sort((a, b) => toneRank(a) - toneRank(b) || b.prob - a.prob),
    });
    steps.set(d.stepId, step);
  }

  return {
    steps: [...steps.entries()]
      .sort(([, a], [, b]) => a.time / a.uses - b.time / b.uses)
      .map(([id, s]) => {
        const situations = s.situations.sort((a, b) => b.visits - a.visits);
        return {
          id,
          name: STEP_TEXT[id]?.[0] ?? id,
          why: STEP_TEXT[id]?.[1] ?? '',
          icons: situations[0].materials.map((m) => m.iconPath),
          uses: s.uses,
          situations,
        };
      }),
    shopping: [...shopping.values()].sort((a, b) => b.count - a.count),
    bases,
    expectedSteps: sol.expectedSteps,
    targetLabels: ctx.targets.map((t) => t.label),
  };
}

function toneRank(o: RouteOutcome): number {
  return { good: 0, neutral: 1, loss: 2, brick: 3 }[o.tone];
}
