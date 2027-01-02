---
name: verify-mdp-invariants
description: "Check core mathematical invariants of the PoE2 crafting MDP graph builder and Howard policy-iteration solver across generated goals (bases, item levels, methods, orb tiers, own Magic and Rare starts, flexible targets, spare candidates, steps and cost mode): probability conservation, graph closure, restarts to the start, state codes that match the item, absorbing goal states, values that follow the policy, Bellman optimality, and no closed policy cycles. Use when changing src/rules/transitionEngine.ts, src/solver/mdpGraph.ts, src/solver/howardSolver.ts, src/solver/actionCost.ts or src/solver/solveRoute.ts."
---

# Verify MDP Graph and Solver Invariants

This skill checks the real production TypeScript code (`buildMdpGraph`, `solveMdp` and `solvePolicy`) across generated crafting goals. It runs on the production implementation via Vitest, so there is no separate model to keep in step: what goes stale is the list of goals and the codes the check knows.

## Property and Harm

Every generated graph:

- is closed and duplicate-free, and every non-restart action's transition probabilities are finite, non-negative and sum to `1`;
- has the start as state `0`: the player's own Magic or Rare item, with exactly its modifiers, or else a fresh base. State `0` has no restart. Every other unfinished state has exactly one, and it leads to state `0`. When nothing can replace the item (`ctx.canRestart` is false), nothing restarts;
- never holds more modifiers on a side than the item's rarity and class allow, and never has a code for a crafted, locked, blocking, abyss, known or pool modifier that is not on the item, or two codes for one piece of junk;
- never changes the locked modifier except by a restart;
- has every field of `LevelCState` that it uses in the state key;
- marks as goals exactly the Rare items with enough of the targets on each side (`goal.need`, or all of them), and gives goals no actions.

Every solved policy:

- is proven near the best (`converged`), has finite non-negative values and satisfies the Bellman optimality inequality;
- has no closed cycle without a goal or a restart;
- has values that follow it. `V` is what it minimizes, with the restart penalty and the price of the next item. `stepV` counts uses only. In cost mode `costV` is money only;
- in cost mode, pays the base price and the runes once per base: with a fresh start on the first action and not on the restart, with an own item on each restart and not on the first action. Time counts once per use, per reforge and per paid base.

**Harm if broken:** Players receive mathematically wrong optimal crafting routes, wrong prices, infinite crafting loops, `NaN` step counts, or no route at all.

## Covered Code and Sync Commit

- `src/solver/mdpGraph.ts`: `buildMdpGraph`, `withoutDeadEnds`
- `src/solver/howardSolver.ts`: `solveMdp`, `actionQValue`, `breakClosedPolicyCycles`, `stepV`, `costV`, `valuesUnder`
- `src/solver/actionCost.ts`: `buildActionCostFn`, `withTime`
- `src/solver/solveRoute.ts`: `solvePolicy`
- `src/solver/stagedSolve.ts`: only the guard for graphs without a goal, which the check repeats
- `src/rules/transitionEngine.ts`: `resolveGoalContext` (including `ownStart`, `canRestart`, `need`, `lockEnds` and `getDesUnveilDist`), `classifyMagicMod`, `enumerateActionsC`, `mergeDeadItem`, `rememberKnown`, `stateKeyC`, `isGoalStateC`
- `src/data/pools.ts`: the state codes of flexible targets
- **Last confirmed sync commit:** `910fe8932dc85316d0999e37c783905dcb2558b8`. Use a commit on `master`: PRs are squash-merged, so branch commits are missing from other clones.

Move the sync commit forward **only** after confirming the invariants above still match the changed code and running the check command cleanly.

## How to Run

From the repository root:

```bash
npx vitest run --config .agents/skills/verify-mdp-invariants/vitest.verify.config.ts
```

In PowerShell 5.1, use `npx.cmd` instead of `npx`.

It takes about a minute, passes 53 tests, does not modify any files and does not run the 50k-trial Monte Carlo suite. It reads `tests/fixtures.ts` and `bench/cost-balance/prices.json`.

## Findings History

**Fixed** (found at `1c7e760`, present since `60bc2c2`, #64): a crafted modifier on the player's Rare item that was too low for a flexible target (`any_res`, `any_attr`) left the crafted slot taken forever, so `ESSENCE_PERFECT` was never offered again and the goal was reported unreachable. Removing a pool blocker now frees the slot (`ctx.craftedPoolBlocker`).

**Fixed** (found at `2a7cb16`, present since `cb50cd8`, #49): starting from a Magic item with the Orb of Transmutation turned off crashed `warmInitPolicy`, because state `0`, then a white base, had no actions.

**Property changes on purpose:**

- `1c7e760` sync: state `0` was "the white base that every restart returns to", with the Magic item as `startId` unless no white base could replace it. #83 (`326824c`) made state `0` "always the start" and every restart return to it, so an own Magic item can always be replaced and `startId` is gone. Only Rare-only bases and kept modifiers that nothing adds have no restart.
- `1c7e760` sync: a goal needed every target. #87 (`595c94e`) lets a goal list spare ones (`need`).
- `1c7e760` sync: a policy always minimized uses. #71 (`76f4f2c`) added money and time.

## Scope and Assumptions

- **Verified:** 39 goals. They span bows, two-handed swords, gloves with Warping Runes, a jewel (two modifiers a side), rings and amulets with shifted limits; item levels `60`/`65`/`75`/`82`; orb tiers `normal`/`greater`/`perfect`; subsets of the methods; a perfect essence, a Bloodmark and abyss targets on either side; Magic starts; Rare starts from `tests/fixtures.ts` with plain, locked, desecrated, crafted and blocking junk (also of flexible targets), Rare-only bases and a kept Otherworldly modifier; both flexible targets; and spare candidates. A test checks that together they offer every step in `STEP_IDS` and reach every kind of state code.
- Each goal is solved for uses with restart penalty `0` and `25`, because `V` and `stepV` are identical without one. Six are also solved for money and time (`balanced`, base price 7), one for each way a base is paid for. Five are also solved with each currency they use turned off, one at a time.
- **Not verified:**
  - Every possible 4–6 affix goal, or two or more currencies turned off together.
  - Whether odds are right rather than only summing to `1`. The Monte Carlo tests check that (`tests/solver-and-mc.test.ts`, `tests/rare-start.test.ts`, `tests/candidates.test.ts`).
  - That `gap` itself is computed correctly (`tests/solver-accuracy.test.ts`, `tests/cost-mode.test.ts`).
  - Drafts, the state cap and `forgetAfter` below its default (`tests/graph-size.test.ts`), and the re-rooted graphs in `startValues.ts` (`tests/start-values.test.ts`).
  - Warm starts for a new price (`RESOLVE`), prices of flexible essences, and the worker's messages.
- **Tolerances:**
  - Probability sums: `1e-6`.
  - Bellman: `max(1e-2, 1e-3 * |objective + restartPenalty|)`, because the solver stops once its policy is proven within 0.1% of the best.
  - Values that follow the policy: `1e-3` of the cost of the state's own action (at least of the cheapest action). The solver stops at `1e-4`.

## Telling a Real Bug from a Modeling Error

- `probErrorCount > 0` or `probs sum to ...`: real transition bug in `transitionEngine.ts` (check `normalizeTransitions` callers and branching math).
- `state 0 must be the start`, `restarts at state ...` or `restart ... must lead to the start`: bug in `buildMdpGraph`, `ctx.canRestart` or the `RESTART` action.
- `modifiers on state 0`: `resolveGoalContext` lost or doubled a modifier of the player's item.
- `duplicate state keys`, `dangling target` or `... is not part of the state key`: bug in `stateKeyC` or `buildMdpGraph`.
- `closed non-goal/non-restart policy cycle`: bug in `breakClosedPolicyCycles` or an abstraction collision where distinct items share a state key. Without a restart it can also be a dead end that `withoutDeadEnds` kept.
- `Bellman violation`: solver stopped early or tolerance mismatch in `howardSolver.ts`. Inspect the reported state `s`, chosen action, and alternative action before loosening any tolerance.
- `codes name more junk than is on the item`, `... is not on the item`, `... is gone from the item`, `... is not held`, `kfrac is not the locked modifier` or `changes the locked modifier`: an action updates the counts, `mask` or `poolBits` without the matching code (`fracId`, `craftedId`, `blk`, `desSlot`, `known`, `kfrac`).
- `wrong goal flag`: `isGoalStateC` or `ctx.need` counts other targets than the goal asks for.
- `policy not proven near the best`: `solveMdp` gave up; `sol.gap` says how far off it may be.
- `V`, `stepV` or `costV does not follow the policy`: filled with the wrong cost or restart value, or the linear solver did not converge.
- `... costs ..., not ...` or `time of ...`: `actionCost.ts` charges a base, a rune or time in the wrong place.
- `covers every step ... and every kind of state code`: a new step or code has no goal, or a data sync made a goal stop using one. Add or change a goal.
- `impossible modifier counts`: an action adds to a full side or removes junk that is not there.
- If a dataset update changes base IDs so fewer than 39 goals generate, or a start is classified differently, update the goals in `scripts/mdp-invariants.test.ts` instead of weakening the assertion.

## Updating After Intended Changes

1. Run the check command after modifying any covered file.
2. When adding a new mechanism, orb tier, or `LevelCState` field or code, add a generated goal in `scripts/mdp-invariants.test.ts` that exercises it, and a case in `checkCodes` for the code.
3. Update the sync commit above once the check passes.
