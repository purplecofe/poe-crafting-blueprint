---
name: verify-mdp-invariants
description: "Check core mathematical invariants of the PoE2 crafting MDP graph builder and Howard policy-iteration solver across generated weapon/ilvl/mechanism/orb-tier goals: probability conservation, graph closure, unique state keys, absorbing goal states, finite non-negative values, Bellman optimality, and absence of closed non-goal/non-restart policy cycles. Use when changing src/rules/transitionEngine.ts, src/solver/mdpGraph.ts, or src/solver/howardSolver.ts."
---

# Verify MDP Graph and Solver Invariants

This skill checks the real production TypeScript code (`buildMdpGraph` and `solveMdp`) across generated crafting goals. It runs on the production implementation via Vitest, so there is no separate model to keep in step: what goes stale is the list of goals.

## Property and Harm

- **Property:** Every generated MDP graph is closed, duplicate-free, probability-conserving (every non-restart action's transition probabilities are finite, non-negative, and sum to `1`), never holds more modifiers on a side than the item's rarity and class allow, never names a crafted, locked, blocking or abyss modifier that is not on the item, never changes a locked modifier except by a restart, and has absorbing goal states; every solved policy is proven near the best (`converged`), has finite non-negative values, satisfies the Bellman optimality inequality within solver tolerance, contains no closed non-goal/non-restart cycles, and has a `stepV` that counts uses under that policy without the restart penalty. State `0` is the white base that every restart returns to and `startId` is the Magic item when there is one. If no white base can replace that item, it is state `0` itself and nothing restarts.
- **Harm if broken:** Players receive mathematically wrong optimal crafting routes, infinite crafting loops, `NaN` step counts, or silent crashes in the Web Worker.

## Covered Code and Sync Commit

- `src/solver/mdpGraph.ts` — `buildMdpGraph`, `withoutDeadEnds`
- `src/solver/howardSolver.ts` — `solveMdp`, `actionQValue`, `breakClosedPolicyCycles`, `stepV`
- `src/solver/solver.worker.ts` — only the `unreachable` guard before `solveMdp`, which the check repeats
- `src/rules/transitionEngine.ts` — `resolveGoalContext` (including `magicStart` and `getDesUnveilDist`), `classifyMagicMod`, `enumerateActionsC` (including Forgemarks, Bloodmarks and `disabledCurrencies`), `stateKeyC`, `isGoalStateC`
- **Last confirmed sync commit:** `1cb892c7c9e1941e63090bc0b03fa59a9d3dffe9`. Use a commit on `master`: PRs are squash-merged, so branch commits are missing from other clones.

Move the sync commit forward **only** after confirming the invariants above still match the changed code and running the check command cleanly.

## How to Run

From the repository root (PowerShell 5.1):

```powershell
npx.cmd vitest run --config .agents/skills/verify-mdp-invariants/vitest.verify.config.ts
```

It runs in about fifteen seconds and does not modify any files or run the 50k-trial Monte Carlo suite.

## Findings History

At `2a7cb160e6c849c48cc823e7af165c899ffb8d88` the check found a crash present since `cb50cd8` (#49): starting from a Magic item with the Orb of Transmutation turned off left state `0` (the white base) without actions, and `warmInitPolicy` threw `Cannot read properties of undefined (reading 'isRestart')`, which the player saw instead of a route.

**Fixed:** when no white base can be worked on (`ctx.canRestart` is false), a Magic item becomes state `0`, `RESTART` is not offered, and `buildMdpGraph` drops every action that could leave the item with no way to the goal (`withoutDeadEnds`). The property changed with it on purpose: state `0` used to be a white base always.

## Scope and Assumptions

- **Verified:** All 18 generated goal configurations spanning two weapon classes (`Bows`, `TwoHandSwords`), a jewel (two modifiers a side) and a ring with shifted limits, item levels `60`/`65`/`75`/`82`, orb tiers `normal`/`greater`/`perfect`, and mechanism subsets (all enabled, no fracture, no desecration, essences or Forgemarks as the only optional method), a perfect essence, a Bloodmark, Magic starts holding two targets, a target and junk, or a blocker and a target, and abyss targets on either side from a white base and from a Magic item. Together they offer every step in `STEP_IDS`, which a test checks. Each is solved with restart penalty `0` and `25`, because `V` and `stepV` are identical without one. Four of the goals are also solved with each currency they use turned off, one at a time.
- **Not verified:** Exhaustive exploration of every possible 4–6 affix goal, two or more currencies turned off together, Forgemarks, bones and Bloodvials of item classes without a goal here, whether odds are right rather than only summing to `1` (for example the abyss unveil hit chance or which modifiers a Fracturing Orb can lock), that `gap` itself is computed correctly (use `tests/solver-accuracy.test.ts`), essence-only target combinations beyond one perfect essence (use `tests/route-map.test.ts` and `tests/solver-and-mc.test.ts` for those), and UI rendering (use `verify-poe-crafting-rea`).
- **Tolerances:** Probability sum tolerance is `1e-6`. Bellman optimality tolerance is `max(1e-2, 1e-3 * |objective + restartPenalty|)` because the solver stops once its policy is proven within 0.1% of the best. `stepV` uses the same formula on `expectedSteps`.

## Telling a Real Bug from a Modeling Error

- `probErrorCount > 0` or `probs sum to ...` → real transition bug in `src/rules/transitionEngine.ts` (check `normalizeTransitions` callers and branching math).
- `duplicate state keys` or `dangling target` → bug in `stateKeyC` or `buildMdpGraph`.
- `closed non-goal/non-restart policy cycle` → bug in `breakClosedPolicyCycles` or an abstraction collision where distinct items share a state key.
- `Bellman violation` → solver stopped early or tolerance mismatch in `howardSolver.ts`. Inspect the reported state `s`, chosen action, and alternative action before loosening any tolerance.
- `locked modifier is not on the item`, `changes the locked modifier`, `crafted target is not held`, `a held target is also blocked` or `abyss junk is not on the item` → an action updates the counts or `mask` without the matching code (`fracId`, `craftedId`, `blk`, `desSlot`).
- `policy not proven near the best` → `solveMdp` gave up; `sol.gap` says how far off it may be.
- `covers every step the engine can offer` → a new step has no goal, or a data sync made a goal stop using one. Add or change a goal.
- `impossible modifier counts` → an action adds to a full side or removes junk that is not there.
- `stepV does not follow the policy` → `stepV` in `howardSolver.ts` was filled with the wrong restart value.
- `startId must be the starting item` or `restart ... must lead to a white base` → bug in `buildMdpGraph` or the `RESTART` action.
- If a dataset update changes base IDs so fewer than 18 goals generate, or a Magic start is classified differently, update the goals in `scripts/mdp-invariants.test.ts` instead of weakening the assertion.

## Updating After Intended Changes

1. Run the check command after modifying `transitionEngine.ts`, `mdpGraph.ts`, or `howardSolver.ts`.
2. When adding a new mechanism, orb tier, or `LevelCState` field, add a generated goal in `scripts/mdp-invariants.test.ts` that exercises it.
3. Update the sync commit above once the check passes.
