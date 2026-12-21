---
name: verify-planner-lifecycle
description: "Model-check the asynchronous UI and Web Worker lifecycle of the PoE2 Crafting Route Planner (debounce timer, worker termination, stale-route follow-along mode, language-switch DOM hold, and reset) using TLA+ / TLC. Use when changing src/App.tsx, src/solver/solver.worker.ts, or src/ui/nodes.tsx."
---

# Verify Planner Lifecycle

This skill checks the asynchronous interaction between the React planner UI and its Web Worker using TLA+ / TLC (`tla2tools.jar` v1.7.4). It exists because `tests/` covers MDP math and Monte Carlo accuracy, while `src/App.tsx` has no automated tests and contains the app's only concurrent interleaving logic (debounce timer, worker lifecycle, follow-along mode, and DOM anchor hold on language switch).

## Properties and Harm

- **`DoneMatchesCurrentPlan`:** Whenever the solve effect has synced and status is `done`, the displayed route belongs to the player's current plan. *Harm if broken:* players follow crafting odds for an outdated weapon or affix set.
- **`ErrorMatchesCurrentPlan`:** Whenever the solve effect has synced and status is `error`, the error belongs to the player's current plan. *Harm if broken:* a valid plan is blocked by a stale error message.
- **`IdleHasNoRoute`:** Whenever the solve effect has synced on an empty plan, status is `idle`, no route is stored, and follow-along mode is off. *Harm if broken:* stale routes or step counters remain after clearing the item.
- **`FollowAlongMatchesRoute`:** Whenever follow-along mode is active, the tracked step belongs to the currently stored route. *Harm if broken:* the screen stays dimmed in follow-along mode (`#world.dim`, `#bar` showing `已做 N 手`) after the route has been replaced or cleared by an error.
- **`LocaleSwitchSafe`:** Switching language never dereferences a missing `#s-<active>` node. *Harm if broken:* before the fix, clicking `English` or `中文` threw `TypeError: Cannot read properties of null (reading 'querySelector')` and dropped the switch; with the optional chain the switch goes through but the followed step is not kept in view (`hold(null)`).

## Covered Code and Sync Commit

- `src/App.tsx` — `Planner` solve `useEffect`, `trail`/`active`, `onLocale`, `onReset`, and the `paste` import, which remounts the planner like a reset and is modelled as `ResetPlanner` followed by `SelectPlanA`/`SelectPlanB`
- `src/solver/solver.worker.ts` — `self.onmessage` (`SOLVE` → `SOLVED` / `ERROR`)
- `src/ui/nodes.tsx` — `Outcome` `onGo` click handler while `.kids.route.stale` is rendered
- **Last confirmed sync commit:** `40416f0285f0cf24acd2b9e7a5e5474e20d05ca6`

Before trusting a run, check whether covered files moved after the sync commit:

```sh
git diff 40416f0285f0cf24acd2b9e7a5e5474e20d05ca6 -- src/App.tsx src/solver/solver.worker.ts src/ui/nodes.tsx
```

Move the sync commit forward **only** after confirming `PlannerLifecycle.tla` still matches the changed code and re-running the check.

## How to Run

From the repository root:

```sh
.agents/skills/verify-planner-lifecycle/scripts/check.sh
```

The script requires Java 11+ (already installed on macOS as OpenJDK 21), caches pinned `tla2tools.jar` v1.7.4 under `${XDG_CACHE_HOME:-$HOME/.cache}/tla2tools/1.7.4/tla2tools.jar` (or uses `$TLA2TOOLS`), verifies its SHA-256 (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`), and runs TLC with `-metadir` in a temporary directory so nothing is written into the repo.

Read every TLA+ result with the pstack `/statechart` skill, passing `PlannerLifecycle.view.mjs` as the view module. `/statechart` prints each broken invariant's shortest path in plain words and, when all rules hold, draws the state graph.

## Findings History

At `f4ce0f496085252a46f9c17a8b25e32db333ff05`, TLC found two real bugs, both reproduced in a built `vite preview`:

1. **`FollowAlongMatchesRoute` failed:** While plan B was debouncing or solving, plan A's `.stale` route stayed clickable (`#bar .go`, `Outcome` buttons), so `trail` could take a plan A situation ID. Neither `worker.onmessage` (`SOLVED`) nor `fail` (`ERROR` / `onerror`) cleared `trail`, leaving `#world.dim` and the follow-along bar stuck.
2. **`LocaleSwitchSafe` failed:** In that state, `onLocale` ran `document.getElementById('s-' + active)!.querySelector('.n')` on a missing node and threw a `TypeError`.

**Fixed:** `fail` and the `SOLVED` branch now call `setTrail([])` (`src/App.tsx:150-164`), modelled as `followPlan' = "none"` in `WorkerSolved` and `WorkerError`. `onLocale` also uses `?.querySelector('.n') ?? null` (`src/App.tsx:311`) as defense in depth; the model still counts a missing-node lookup as a `LocaleSwitchSafe` failure, so the invariant is not weakened. Following a `.stale` route while busy stays allowed (`StartFollow` unchanged). All invariants and `NoDeadlock` hold (108 distinct states).

## Scope, Bounds, and Assumptions

- **Bounds:** Two distinct non-empty plans (`"A"`, `"B"`) plus empty (`"none"`), single mounted `Planner` instance.
- **Assumptions:** `DedicatedWorker.terminate()` synchronously prevents a terminated worker's queued messages from being dispatched (per the HTML Living Standard). React batches `useEffect` cleanup + body atomically before the next user event or timer callback.
- **Not verified:** Real browser paint timing, multi-tab history navigation (`hashchange`), `RUN_MC` / `MC_PROGRESS` worker messages (unused by the UI), and MDP solver math (covered by `verify-mdp-invariants`).

## Telling a Real Bug from a Modeling Error

1. Replay the shortest counterexample from TLC / `/statechart` step-by-step against the real built app in a browser.
2. If the bug reproduces (as both historical findings did), treat it as a real product bug — never weaken an invariant or add a fake guard to the model.
3. If the real code blocks a step the model allowed (for example, disabling `#bar .go` and `Outcome` buttons while `solve.status === 'busy'`), update the corresponding action in `PlannerLifecycle.tla` to match the real code.

## Updating After Intended Changes

1. If you stop clearing `trail` in `worker.onmessage` (`SOLVED`) or `fail` (`ERROR`), drop `followPlan' = "none"` from `WorkerSolved` / `WorkerError`; TLC should then fail `FollowAlongMatchesRoute`.
2. If you refactor from one-worker-per-change to a persistent worker, model a message queue and generation ID in `PlannerLifecycle.tla` — without them `DoneMatchesCurrentPlan`, `ErrorMatchesCurrentPlan`, and `IdleHasNoRoute` should fail.
3. If you change `onLocale`, `onReset`, or `Outcome` clickability while `.stale`, update `SwitchLocale`, `ResetPlanner`, or `StartFollow` accordingly.
4. Re-run `scripts/check.sh` and inspect with `/statechart`, then bump the sync commit hash above.
