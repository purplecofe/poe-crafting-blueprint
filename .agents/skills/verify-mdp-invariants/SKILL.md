---
name: verify-mdp-invariants
description: "Check core mathematical invariants of the PoE2 crafting MDP graph builder and Howard policy-iteration solver across generated weapon/ilvl/mechanism/orb-tier goals: probability conservation, graph closure, unique state keys, absorbing goal states, finite non-negative values, Bellman optimality, and absence of closed non-goal/non-restart policy cycles. Use when changing src/rules/transitionEngine.ts, src/solver/mdpGraph.ts, or src/solver/howardSolver.ts."
---

# Verify MDP Graph and Solver Invariants

This skill checks the real production TypeScript code (`buildMdpGraph` and `solveMdp`) across generated crafting goals. No external model checker (Java/TLC, Z3, or Lean) is installed in this environment, so verification runs directly on the production implementation via Vitest.

## Property and Harm

- **Property:** Every generated MDP graph is closed, duplicate-free, probability-conserving (every non-restart action's transition probabilities are finite, non-negative, and sum to `1`), and has absorbing goal states; every solved policy has finite non-negative values, satisfies the Bellman optimality inequality within solver tolerance, and contains no closed non-goal/non-restart cycles.
- **Harm if broken:** Players receive mathematically wrong optimal crafting routes, infinite crafting loops, `NaN` step counts, or silent crashes in the Web Worker.

## Covered Code and Sync Commit

- `src/solver/mdpGraph.ts` — `buildMdpGraph`
- `src/solver/howardSolver.ts` — `solveMdp`, `actionQValue`, `breakClosedPolicyCycles`
- `src/rules/transitionEngine.ts` — `resolveGoalContext`, `enumerateActionsC`, `stateKeyC`, `isGoalStateC`
- **Last confirmed sync commit:** `755493495e1d7f96fdb538e2edfb3c60d7c40268`

Move the sync commit forward **only** after confirming the invariants above still match the changed code and running the check command cleanly.

## How to Run

From the repository root (PowerShell 5.1):

```powershell
npx.cmd vitest run --config .agents/skills/verify-mdp-invariants/vitest.verify.config.ts
```

It runs in a few seconds and does not modify any files or run the 50k-trial Monte Carlo suite.

## Scope and Assumptions

- **Verified:** All 5 generated goal configurations spanning two weapon classes (`Bows`, `TwoHandSwords`), item levels `65`/`75`/`82`, orb tiers `normal`/`greater`/`perfect`, and mechanism subsets (all enabled, no fracture, no desecration, essences-only).
- **Not verified:** Exhaustive exploration of every possible 4–6 affix goal, essence-only/abyss-specific target combinations (use `tests/route-map.test.ts` and `tests/solver-and-mc.test.ts` for those), and UI rendering (use `verify-poe-crafting-rea`).
- **Tolerances:** Probability sum tolerance is `1e-6`. Bellman optimality tolerance is `max(1e-2, 1e-3 * |objective + restartPenalty|)` to accommodate BiCGSTAB/GMRES floating-point residuals.

## Telling a Real Bug from a Modeling Error

- `probErrorCount > 0` or `probs sum to ...` → real transition bug in `src/rules/transitionEngine.ts` (check `normalizeTransitions` callers and branching math).
- `duplicate state keys` or `dangling target` → bug in `stateKeyC` or `buildMdpGraph`.
- `closed non-goal/non-restart policy cycle` → bug in `breakClosedPolicyCycles` or an abstraction collision where distinct items share a state key.
- `Bellman violation` → solver stopped early or tolerance mismatch in `howardSolver.ts`. Inspect the reported state `s`, chosen action, and alternative action before loosening any tolerance.
- If a dataset update changes base IDs so fewer than 3 goals generate, update `configs` in `scripts/mdp-invariants.test.ts` instead of weakening the assertion.

## Updating After Intended Changes

1. Run the check command after modifying `transitionEngine.ts`, `mdpGraph.ts`, or `howardSolver.ts`.
2. When adding a new mechanism, orb tier, or `LevelCState` field, add a generated goal in `scripts/mdp-invariants.test.ts` that exercises it.
3. Update the sync commit above once the check passes.
