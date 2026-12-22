---
name: verify-mdp-invariants
description: "Check core mathematical invariants of the PoE2 crafting MDP graph builder and Howard policy-iteration solver across generated weapon/ilvl/mechanism/orb-tier goals: probability conservation, graph closure, unique state keys, absorbing goal states, finite non-negative values, Bellman optimality, and absence of closed non-goal/non-restart policy cycles. Use when changing src/rules/transitionEngine.ts, src/solver/mdpGraph.ts, or src/solver/howardSolver.ts."
---

# Verify MDP Graph and Solver Invariants

This skill checks the real production TypeScript code (`buildMdpGraph` and `solveMdp`) across generated crafting goals. No external model checker (Java/TLC, Z3, or Lean) is installed in this environment, so verification runs directly on the production implementation via Vitest.

## Property and Harm

- **Property:** Every generated MDP graph is closed, duplicate-free, probability-conserving (every non-restart action's transition probabilities are finite, non-negative, and sum to `1`), never holds more modifiers on a side than the item's rarity and class allow, and has absorbing goal states; every solved policy has finite non-negative values, satisfies the Bellman optimality inequality within solver tolerance, contains no closed non-goal/non-restart cycles, and has a `stepV` that counts uses under that policy without the restart penalty. State `0` is always the white base that every restart returns to; `startId` is the Magic item when there is one.
- **Harm if broken:** Players receive mathematically wrong optimal crafting routes, infinite crafting loops, `NaN` step counts, or silent crashes in the Web Worker.

## Covered Code and Sync Commit

- `src/solver/mdpGraph.ts` — `buildMdpGraph`
- `src/solver/howardSolver.ts` — `solveMdp`, `actionQValue`, `breakClosedPolicyCycles`, `stepV`
- `src/rules/transitionEngine.ts` — `resolveGoalContext` (including `magicStart` and `getDesUnveilDist`), `classifyMagicMod`, `enumerateActionsC`, `stateKeyC`, `isGoalStateC`
- **Last confirmed sync commit:** `49fcf6cd818a341bfeab382bc108ca4d96b27c79`. Use a commit on `master`: PRs are squash-merged, so branch commits are missing from other clones.

Move the sync commit forward **only** after confirming the invariants above still match the changed code and running the check command cleanly.

## How to Run

From the repository root (PowerShell 5.1):

```powershell
npx.cmd vitest run --config .agents/skills/verify-mdp-invariants/vitest.verify.config.ts
```

It runs in about ten seconds and does not modify any files or run the 50k-trial Monte Carlo suite.

## Scope and Assumptions

- **Verified:** All 11 generated goal configurations spanning two weapon classes (`Bows`, `TwoHandSwords`) and a jewel (two modifiers a side), item levels `65`/`75`/`82`, orb tiers `normal`/`greater`/`perfect`, and mechanism subsets (all enabled, no fracture, no desecration, essences as the only optional method), Magic starts holding two targets, a target and junk, or a blocker and a target, and an abyss target from a white base and from a Magic item. Each is solved with restart penalty `0` and `25`, because `V` and `stepV` are identical without one.
- **Not verified:** Exhaustive exploration of every possible 4–6 affix goal, whether odds are right rather than only summing to `1` (for example the abyss unveil hit chance or which modifiers a Fracturing Orb can lock), essence-only target combinations (use `tests/route-map.test.ts` and `tests/solver-and-mc.test.ts` for those), and UI rendering (use `verify-poe-crafting-rea`).
- **Tolerances:** Probability sum tolerance is `1e-6`. Bellman optimality tolerance is `max(1e-2, 1e-3 * |objective + restartPenalty|)` because the solver stops once its policy is proven within 0.1% of the best. `stepV` uses the same formula on `expectedSteps`.

## Telling a Real Bug from a Modeling Error

- `probErrorCount > 0` or `probs sum to ...` → real transition bug in `src/rules/transitionEngine.ts` (check `normalizeTransitions` callers and branching math).
- `duplicate state keys` or `dangling target` → bug in `stateKeyC` or `buildMdpGraph`.
- `closed non-goal/non-restart policy cycle` → bug in `breakClosedPolicyCycles` or an abstraction collision where distinct items share a state key.
- `Bellman violation` → solver stopped early or tolerance mismatch in `howardSolver.ts`. Inspect the reported state `s`, chosen action, and alternative action before loosening any tolerance.
- `impossible modifier counts` → an action adds to a full side or removes junk that is not there.
- `stepV does not follow the policy` → `stepV` in `howardSolver.ts` was filled with the wrong restart value.
- `startId must be the starting item` or `restart ... must lead to a white base` → bug in `buildMdpGraph` or the `RESTART` action.
- If a dataset update changes base IDs so fewer than 11 goals generate, or a Magic start is classified differently, update the goals in `scripts/mdp-invariants.test.ts` instead of weakening the assertion.

## Updating After Intended Changes

1. Run the check command after modifying `transitionEngine.ts`, `mdpGraph.ts`, or `howardSolver.ts`.
2. When adding a new mechanism, orb tier, or `LevelCState` field, add a generated goal in `scripts/mdp-invariants.test.ts` that exercises it.
3. Update the sync commit above once the check passes.
