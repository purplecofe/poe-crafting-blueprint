import { getStateCountsC } from '../rules/transitionEngine';
import { evaluatePolicy } from './howardSolver';
import type { MdpGraph } from './mdpGraph';

export interface HeuristicResult {
  readonly expectedSteps: number;
  readonly expectedRestarts: number;
  readonly policy: Int32Array;
  readonly policyNames: readonly string[];
}

/**
 * Low-Weight-First greedy crafting heuristic used solely as a diagnostic baseline
 * to quantify how many attempts the exact MDP saves.
 */
export function evaluateLowWeightFirstHeuristic(graph: MdpGraph): HeuristicResult {
  const n = graph.numStates;
  const { targets } = graph.ctx;
  const naturalTargets = targets
    .filter((t) => !t.essence && !t.isDesecrated)
    .sort((a, b) => a.baseSideRollProb - b.baseSideRollProb);

  const fallbackTargets = [...targets].sort((a, b) => a.baseSideRollProb - b.baseSideRollProb);
  const rarestIdx = (naturalTargets[0] ?? fallbackTargets[0]).idx;
  const rarestSide = targets[rarestIdx].side;

  const policy = new Int32Array(n);
  const policyNames = new Array<string>(n);
  const pickByName = (list: readonly { name: string }[], name: string) =>
    list.findIndex((a) => a.name === name);

  for (let s = 0; s < n; s++) {
    if (graph.isGoal[s]) {
      policy[s] = -1;
      policyNames[s] = 'GOAL';
      continue;
    }
    const st = graph.states[s];
    const list = graph.actionsByState[s];
    const c = getStateCountsC(st, targets);
    const choose = (idx: number) => {
      const chosen = idx >= 0 ? idx : Math.max(0, pickByName(list, 'RESTART'));
      policy[s] = chosen;
      policyNames[s] = list[chosen].name;
    };

    if (st.rarity === 0) {
      choose(pickByName(list, 'NEW_BASE_TRANSMUTE'));
      continue;
    }
    const hasRarest = (st.mask & (1 << rarestIdx)) !== 0;

    if (st.rarity === 1) {
      if (hasRarest) {
        const essRegal = list.findIndex((a) => a.name.startsWith('ESSENCE_REGAL:'));
        choose(essRegal >= 0 ? essRegal : pickByName(list, 'REGAL'));
      } else if (c.total === 1) {
        const oppOnly = (rarestSide === 'P' && c.s === 1) || (rarestSide === 'S' && c.p === 1);
        choose(pickByName(list, oppOnly ? 'AUGMENT' : 'RESTART'));
      } else {
        choose(pickByName(list, 'RESTART'));
      }
      continue;
    }

    const hasFrac = st.fracId !== -1;
    if (hasFrac && (st.fracId === 100 || st.fracId === 101)) {
      choose(pickByName(list, 'RESTART'));
      continue;
    }
    if (hasRarest && !hasFrac) {
      if (c.total >= 4) {
        const fIdx = pickByName(list, 'FRACTURE');
        if (fIdx >= 0) {
          choose(fIdx);
          continue;
        }
      }
      const exPref = rarestSide === 'P' ? 'OMEN_DEXTRAL_EXALT' : 'OMEN_SINISTRAL_EXALT';
      const idx = pickByName(list, exPref) >= 0 ? pickByName(list, exPref) : pickByName(list, 'EXALT');
      if (idx >= 0) {
        choose(idx);
        continue;
      }
    }
    if (!hasRarest) {
      choose(pickByName(list, 'RESTART'));
      continue;
    }

    const missingNatural = naturalTargets.filter((t) => (st.mask & (1 << t.idx)) === 0);
    const missingDes = targets.filter((t) => t.isDesecrated && (st.mask & (1 << t.idx)) === 0);
    const missingEss = targets.filter((t) => t.essence && !t.isDesecrated && (st.mask & (1 << t.idx)) === 0);

    const lightIdx = pickByName(list, 'OMEN_LIGHT_ANNUL');
    if (lightIdx >= 0 && (st.desSlot === 3 || st.desSlot === 4)) {
      choose(lightIdx);
      continue;
    }

    if (missingNatural.length > 0) {
      const nextT = missingNatural[0];
      const needP = nextT.side === 'P';
      if ((needP && c.p < 3) || (!needP && c.s < 3)) {
        const idx = pickByName(list, needP ? 'OMEN_SINISTRAL_EXALT' : 'OMEN_DEXTRAL_EXALT');
        const exFallback = pickByName(list, 'EXALT');
        if (idx >= 0) { choose(idx); continue; }
        if (exFallback >= 0) { choose(exFallback); continue; }
      }
      if (st.lowP + st.lowS > 0) {
        const wIdx = pickByName(list, 'OMEN_WHITTLING_CHAOS');
        if (wIdx >= 0) { choose(wIdx); continue; }
      }
      const annulIdx = pickByName(list, needP ? 'OMEN_SINISTRAL_ANNUL' : 'OMEN_DEXTRAL_ANNUL');
      const erIdx = pickByName(list, needP ? 'OMEN_SINISTRAL_ERASURE_CHAOS' : 'OMEN_DEXTRAL_ERASURE_CHAOS');
      if (annulIdx >= 0 && ((needP && c.p === 3) || (!needP && c.s === 3))) { choose(annulIdx); continue; }
      if (erIdx >= 0) { choose(erIdx); continue; }
      choose(pickByName(list, 'CHAOS'));
      continue;
    }

    if (missingDes.length > 0) {
      const dt = missingDes[0];
      const desIdx = pickByName(
        list,
        `${dt.side === 'P' ? 'DESECRATE_SINISTRAL_ECHOES' : 'DESECRATE_DEXTRAL_ECHOES'}:${dt.idx}`
      );
      if (desIdx >= 0) { choose(desIdx); continue; }
      const annIdx = pickByName(list, dt.side === 'P' ? 'OMEN_SINISTRAL_ANNUL' : 'OMEN_DEXTRAL_ANNUL');
      if (annIdx >= 0) { choose(annIdx); continue; }
    }

    if (missingEss.length > 0) {
      const et = missingEss[0];
      const cP = pickByName(list, `ESSENCE_SINISTRAL_CRYST:${et.idx}`);
      const cS = pickByName(list, `ESSENCE_DEXTRAL_CRYST:${et.idx}`);
      const tP = targets.filter((t) => t.side === 'P' && (st.mask & (1 << t.idx)) !== 0 && t.idx !== st.fracId).length;
      const tS = targets.filter((t) => t.side === 'S' && (st.mask & (1 << t.idx)) !== 0 && t.idx !== st.fracId).length;
      const jP = c.otherP - (st.fracId === 100 ? 1 : 0);
      const jS = c.otherS - (st.fracId === 101 ? 1 : 0);
      if (cP >= 0 && jP > 0 && tP === 0) { choose(cP); continue; }
      if (cS >= 0 && jS > 0 && tS === 0) { choose(cS); continue; }
      if (cP >= 0 && jP >= jS && tP <= tS) { choose(cP); continue; }
      if (cS >= 0) { choose(cS); continue; }
      if (cP >= 0) { choose(cP); continue; }
      const exIdx = pickByName(list, 'EXALT');
      if (exIdx >= 0) { choose(exIdx); continue; }
    }

    choose(pickByName(list, 'RESTART'));
  }

  const ev = evaluatePolicy(graph, policy);
  return {
    expectedSteps: ev.expectedSteps,
    expectedRestarts: ev.expectedRestarts,
    policy,
    policyNames,
  };
}
