/** Runs the app's own worker the way App.tsx does: a new worker per solve, terminated on the answer. */
import { parseWeaponDataset } from '../../../src/data/loader';
import { DEFAULT_COMMUNITY_OVERLAY } from '../../../src/data/weightOverlay';
import type { CraftingGoal } from '../../../src/data/types';
const data = parseWeaponDataset(await (await fetch('/data/poe2-weapons.json')).json());
const ask = (worker: Worker, goal: CraftingGoal, extra: Record<string, unknown> = {}) => new Promise<any>((resolve) => {
  const t0 = performance.now();
  worker.onerror = (e) => resolve({ error: e.message || 'crashed' });
  worker.onmessage = (e) => { const ms = performance.now() - t0; worker.terminate(); resolve({ ms, ...e.data }); };
  worker.postMessage({ type: 'SOLVE', dataset: data, goal, overlay: DEFAULT_COMMUNITY_OVERLAY, ...extra });
});
Object.assign(window, {
  ready: true,
  async solve(goal: CraftingGoal) {
    const t0 = performance.now();
    const r = await ask(new Worker(new URL('../../../src/solver/solver.worker.ts', import.meta.url), { type: 'module' }), goal);
    const total = performance.now() - t0;
    if (r.type !== 'SOLVED') return { total, error: r.error };
    return { total, expectedSteps: r.route.expectedSteps };
  },
  async stages(goal: CraftingGoal, extra = {}) {
    const t0 = performance.now();
    // Model and route still cross the worker boundary, but need not go on to Node.
    const { model: _model, route: _route, type: _type, ...r } = await ask(new Worker(new URL('./stages.worker.ts', import.meta.url), { type: 'module' }), goal, extra);
    return { total: performance.now() - t0, ...r };
  },
});
