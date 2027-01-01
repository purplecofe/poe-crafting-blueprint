---
name: verify-planner-lifecycle
description: "Model-check the asynchronous UI and Web Worker lifecycle of the PoE2 Crafting Route Planner (debounce timer, solve deadline, quick first route and its better version, worker reuse for price and mode changes, REFINED and STARTS messages, prices that arrive by themselves, follow-along in both route views, language-switch DOM hold, planner remounts from reset, pasted items, Undo and links, and what the address bar and browser history hold) using TLA+ / TLC. Use when changing src/App.tsx, src/solver/solver.worker.ts, or src/ui/nodes.tsx, or anything that touches `history` or `location`."
---

# Verify Planner Lifecycle

This skill checks the asynchronous interaction between the React planner UI and its Web Worker using TLA+ / TLC (`tla2tools.jar` v1.7.4). It exists because `tests/` covers MDP math and Monte Carlo accuracy, while `src/App.tsx` has no automated tests and contains the app's only concurrent interleaving logic (debounce timer, solve deadline, worker lifecycle and reuse, follow-along mode, and DOM anchor hold on language switch).

## Properties and Harm

- **`DoneMatchesCurrentPlan`:** Whenever the solve effect has synced and status is `done`, the displayed route belongs to the player's current plan, mode and prices. *Harm if broken:* players follow crafting odds for an outdated weapon, affix set or price.
- **`ErrorMatchesCurrentPlan`:** Whenever the solve effect has synced and status is `error`, the error belongs to the player's current plan, mode and prices. *Harm if broken:* a valid plan is blocked by a stale error message.
- **`IdleHasNoRoute`:** Whenever the solve effect has synced on an empty plan, status is `idle`, no route is stored, and follow-along mode is off. *Harm if broken:* stale routes or step counters remain after clearing the item.
- **`FollowAlongMatchesRoute`:** Whenever the player is in a route (`inRoute`: a `trail`, or `pathPicks` in the step-by-step view), it is the currently stored route. *Harm if broken:* the screen stays dimmed in follow-along mode (`#world.dim`, `#bar` showing `已做 N 手`) after the route has been replaced or cleared by an error.
- **`LocaleSwitchSafe`:** Switching language never looks up a missing `#s-<active>` node, which only the "steps" view has. *Harm if broken:* the switch goes through but the followed step is not kept in view (`hold(null)`). Before the optional chain it threw and dropped the switch.
- **`DeadlineBelongsToSolve`:** The solve timer is pending only while its own solve has no route yet, and the improve timer only while a first route is being improved. *Harm if broken:* a finished route, or the next plan, is replaced by "timed out" later.
- **`SolvingIsBounded`** (**broken, open finding 1**)**:** While the page says it is solving, the debounce timer or the deadline of this solve is pending. *Harm if broken:* "Finding the best route" can stay forever.
- **`ImprovingIsBounded`** (**broken, open finding 1**)**:** While the page says it is improving the first route, the 180 s timer is pending. *Harm if broken:* the worker can use the player's CPU without end.
- **`DraftIsNeverLost`:** Once a first route is on screen, nothing about improving it turns it into an error. *Harm if broken:* a usable route disappears.
- **`BetterMatchesRoute`:** The better route that waits while the player follows along is for the same plan, mode and prices as the one on screen. *Harm if broken:* the button in `#bar` switches to a route for another item.
- **`StartsMatchRoute`:** The list of half-made items worth starting from belongs to the route it is shown with. *Harm if broken:* it names the wrong modifiers or prices, and a click starts from the wrong item.
- **`FollowingIsNotInterrupted`** (**broken, open finding 2**)**:** Only the player's own change takes them out of a route of their current plan. *Harm if broken:* the player loses their place in the middle of a craft.

`UndoHistory.tla` is a second model, of the address bar and browser history:

- **`UndoRestoresPlan`:** Undo brings back the plan that "Start over" or the paste replaced. *Harm if broken:* the player's old plan is overwritten in history and cannot be recovered.
- **`UndoIsNotIgnored`:** A press of Undo has an effect. *Harm if broken:* the button looks dead.
- **`UndoStaysOnSite`:** Undo never goes past the first entry of this site. *Harm if broken:* the player is thrown out of the app.
- **`AddressMatchesPlan`:** With nothing pending, the URL holds the plan on screen. *Harm if broken:* reload or a copied address opens another plan.

## Covered Code and Sync Commit

- `src/App.tsx` — `Planner` solve `useEffect` with `topologyKey`, `solveGenRef`, `workerIdleRef`, its timers `debounceRef`, `deadlineRef` (`SOLVE_TIMEOUT_MS`, `LONG_TIMEOUT_MS`, `IMPROVE_TIMEOUT_MS`) and `idleTimerRef` (`WORKER_IDLE_MS`), and `stopWorker`, `fail`, `settle` and `updateLatest`; `trail`/`active`, `pathPicks`, `leaveRoute`, `switchView`, `showBetter`, `onLocale`; the automatic price fetch (`refreshPrices`); and the `App` session `key` that remounts `Planner` (`onReset`, `paste` import, and `popstate` for Undo, back/forward and links), modelled as `RemountPlanner`. `"none"` in the model is any plan with nothing to solve: no base, no targets, `rareGap`, `nothingToMake`, or a priced mode without prices. `startWith` (a start picked from `Starts`) only sets the item and the picks, so it is a `SelectPlan`
- `src/App.tsx` for `UndoHistory` — the 300 ms `replaceState` effect on `link`, `onReset`, `onPaste`, `undo`, `App` `go`, `canUndo`, and the `popstate` listener
- `src/solver/solver.worker.ts` — `self.onmessage`, `solveFresh`, `show`, `finish`: `SOLVE` or `RESOLVE` → `SOLVED` (for a draft followed by a second `SOLVED` or `DRAFT_KEPT`) or `ERROR`, then `REFINED`. `STARTS` follows each `SOLVED` with prices, and `REFINED` in steps mode
- `src/ui/nodes.tsx` — `Outcome` `onGo` and `on.onPick` click handlers while `.kids.route.stale` is rendered, and the `id` of `Situation` (`s-` or `path-`)
- `src/ui/path.ts`, `src/ui/routeView.ts`, `src/ui/starts.tsx` and `src/ui/planLink.ts` hold no async state, but feed the state above
- **Last confirmed sync commit:** `1c7e760824904b8f1fd567c4a0bb2e1425507e4c`. Use a commit on `master`: PRs are squash-merged, so branch commits are missing from other clones.

Before trusting a run, check whether covered files moved after the sync commit:

```sh
git diff 1c7e760824904b8f1fd567c4a0bb2e1425507e4c -- src/App.tsx src/solver/solver.worker.ts src/ui/nodes.tsx src/ui/path.ts src/ui/routeView.ts src/ui/starts.tsx src/ui/planLink.ts
```

Move the sync commit forward **only** after confirming `PlannerLifecycle.tla` still matches the changed code and re-running the check.

## How to Run

From the repository root:

```sh
.agents/skills/verify-planner-lifecycle/scripts/check.sh                    # both models
.agents/skills/verify-planner-lifecycle/scripts/check.sh PlannerLifecycle   # one of them
```

`PlannerLifecycle` currently fails on purpose: `SolvingIsBounded`, `ImprovingIsBounded` and `FollowingIsNotInterrupted` are `BROKEN` because of the open findings below, and the script exits 1. Any other `BROKEN` line is new. `UndoHistory` passes. The whole run takes about 40 s.

When a model fails, the script also checks its invariants one by one and lists which are broken. The script requires Java 11+ on `PATH` (on Windows, run it from Git Bash; a portable JRE is enough; on macOS, `/usr/bin/java` may be a stub that only asks you to install Java, so with Homebrew's OpenJDK put it first: `PATH="$(brew --prefix openjdk)/bin:$PATH"`), caches pinned `tla2tools.jar` v1.7.4 under `${XDG_CACHE_HOME:-$HOME/.cache}/tla2tools/1.7.4/tla2tools.jar` (or uses `$TLA2TOOLS`), verifies its SHA-256 (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`), and runs TLC with `-metadir` in a temporary directory so nothing is written into the repo.

Read every TLA+ result with the pstack `/statechart` skill, passing `PlannerLifecycle.view.mjs` as the view module. Without mise, set `TLA2TOOLS` to the cached jar and `JAVA` to a Java binary. The model has far more than the 500 states it draws, so expect bug paths and no full chart. `/statechart` prints each broken invariant's shortest path in plain words and, when all rules hold, draws the state graph.

## Open Findings

Found at `1c7e760824904b8f1fd567c4a0bb2e1425507e4c` and reproduced in a production build in headless Chrome. Leave these invariants failing until the code is fixed; do not weaken them.

1. **`STARTS` clears a deadline that is not its own** (`SolvingIsBounded`, `ImprovingIsBounded`), since `595c94e` (#87). `worker.onmessage` calls `clearTimeout(deadlineRef.current)` for every message type.
   - With prices, `show` posts `STARTS` right after the first `SOLVED`, so the 180 s improve timer is gone as soon as it is set, on every draft.
   - In steps mode, `REFINED` marks the worker idle while it is still computing `STARTS`. Change the mode then, and a `RESOLVE` waits behind that work. The late `STARTS` reaches the new handler, passes the generation check, and clears the deadline of the new solve. With a slow solver the page then showed "Finding the best route" past the deadline; the same switch after `STARTS` timed out as it should.
   - Fix: clear the deadline only for `SOLVED`, `DRAFT_KEPT` and `ERROR`. In the model, `HearStarts` then leaves `deadline` unchanged.
2. **Prices that arrive by themselves throw the player out of the route** (`FollowingIsNotInterrupted`). The fetch since `76f4f2c` (#71), the promise since `595c94e` (#87): "The player is in the middle of this route, so nothing may swap it for another" (`inRoute`). Open a priced plan with cached prices older than 30 minutes, follow the route, and when `/api/prices` answers, `setPriceSnapshot` runs the solve effect, which calls `leaveRoute`. Both views lose the player's place. This also happens in steps mode when the fetch began before the switch. If re-solving at once turns out to be intended, change the comment and drop this invariant with that evidence. If not, hold the new prices while `inRoute`; in the model, `PricesLand` then needs `follow = NoRoute`.

With both fixes in the model, every invariant holds (522412 states generated, 33986 distinct).

Seen while reading, outside both models: `refreshPrices(restoreMode)` sets the mode when it is done, even if the player has picked another one meanwhile. Price fetch fails, press "Retry prices", pick "Fewest uses" while it loads: the mode jumps back to Balanced. Since `4d670a3`; reproduced in the same build.

## Findings History

At `f4ce0f496085252a46f9c17a8b25e32db333ff05`, TLC found two real bugs, both reproduced in a built `vite preview`:

1. **`FollowAlongMatchesRoute` failed:** While plan B was debouncing or solving, plan A's `.stale` route stayed clickable (`#bar .go`, `Outcome` buttons), so `trail` could take a plan A situation ID. Neither `worker.onmessage` (`SOLVED`) nor `fail` (`ERROR` / `onerror`) cleared `trail`, leaving `#world.dim` and the follow-along bar stuck.
2. **`LocaleSwitchSafe` failed:** In that state, `onLocale` ran `document.getElementById('s-' + active)!.querySelector('.n')` on a missing node and threw a `TypeError`.

**Fixed:** `fail` and the `SOLVED` branch now call `setTrail([])`, modelled as `followPlan' = "none"` in `WorkerSolved` and `WorkerError`. `onLocale` also uses `?.querySelector('.n') ?? null` as defense in depth; the model still counts a missing-node lookup as a `LocaleSwitchSafe` failure, so the invariant is not weakened. Following a `.stale` route while busy stays allowed (`StartFollow` unchanged). All invariants and `NoDeadlock` hold.

At `0d1db78d594148167735f72d9728f113bb107732`, no product bug was found, but the model had a hole: `ResetPlanner` required `plan # "none"` and an unprimed `Init` at once, so it never fired and every earlier pass said nothing about reset or paste. `RemountPlanner` replaces it, and `Init` now also starts on a non-empty plan, as a shared link does. All invariants hold (932 states generated, 108 distinct).

`UndoHistory` then found three bugs in Undo, all present since `ad15a00`:

1. **`UndoStaysOnSite` failed:** Replace the plan ("Start over" or a paste), then edit it back to what it was. Undo moved to an entry with the same hash, so no `hashchange` fired and the button stayed. Pressing it again left the site. Reproduced every time in the built app.
2. **`UndoRestoresPlan` failed:** Press Undo about 300 ms after a paste, reset or edit. The browser moved back, the pending `replaceState` wrote the new plan over the old entry, and only then did `hashchange` run. In a bare Chromium page, 4 of 128 writes timed around `history.back()` landed in that gap.
3. **`UndoIsNotIgnored` failed:** The same write, slightly earlier, cancelled `history.back()` (3 of 128).

**Fixed:** `undo` clears the timer and writes `link` before `history.back()`, and `App` listens to `popstate`, which fires together with the move and also between equal hashes. All invariants hold.

At `2a7cb160e6c849c48cc823e7af165c899ffb8d88`, no product bug was found, but the model had missed the 30 s deadline added in `9df024e` (#30). `deadline` and `SolveTimesOut` model it, and `DeadlineBelongsToSolve` holds (972 states generated, 108 distinct). Leaving out `clearTimeout(deadline)` on any path breaks it; after `SOLVED` or `ERROR` no other invariant notices. `UndoHistory` needed no change (6546 generated, 1260 distinct).

With the quick first route (`solveStaged`), a solve can post two routes. `WorkerDraft`, `WorkerBetter`, `WorkerKeepsDraft`, `ImproveTimesOut` and `ShowBetter` model it, and `solvedKind`/`followKind` tell the two routes of one plan apart. All invariants hold (2948 states generated, 300 distinct).

At `1c7e760824904b8f1fd567c4a0bb2e1425507e4c`, the model was behind by #71 and #87 and still passed on the stale description. What changed:

- `workerState` became `phase`, the message the worker will post next, with `queued` for a `RESOLVE` that waits. `live` is the generation check, and `idleRef`/`idleTimer` decide on reuse.
- A route is for a plan, a mode and prices, not only for a plan. `SwitchMode` and `PricesLand` change the last two.
- `REFINED` is modelled, because it makes the worker reusable. So is `STARTS`, because it clears the deadline and belongs to one route.
- `SwitchView` and `followBy` model the step-by-step view.
- `DraftIsNeverLost` could not fail: `WorkerError` and `SolveTimesOut` reset its ghost `draftShown`. Only a new solve resets it now.

`UndoHistory` needed no change: `undo`, `go` and the `popstate` listener are the same, and prices, mode, needed counts and starts reach history only through `link`.

## Scope, Bounds, and Assumptions

- **Bounds:** Two distinct non-empty plans (`"A"`, `"B"`) plus empty (`"none"`), two modes (steps, and one that stands for all priced ones), old and new prices with one automatic fetch for each mount, single mounted `Planner` instance, at most three history entries. 51,170 distinct states; about 5 s for each invariant that holds.
- **Assumptions:** `DedicatedWorker.terminate()` synchronously prevents a terminated worker's queued messages from being dispatched (per the HTML Living Standard). Messages of one worker arrive in the order they were posted, so the model needs no queue of its output. React batches `useEffect` cleanup + body atomically before the next user event or timer callback. `planFromHash` reads back the plan that `planToHash` wrote (`tests/plan-link.test.ts`), so `UndoHistory` can treat a URL as a plan. What a link leaves out on purpose is not part of it: the base price in steps mode, prices entered for other starting items, picks that wait behind a Magic item's modifier, and the text of unread lines.
- **Not verified:** Real browser paint timing, the browser's own Back and Forward buttons, a second press of Undo or an edit in the few milliseconds before the first one lands, `RUN_MC` / `MC_PROGRESS` worker messages (unused by the UI), how long the timeouts are and which one of 30 s and 90 s applies, a worker that runs out of memory between two solves, failed price fetches, `priceFallbackFrom` and `restoreMode`, prices the player asks for (modelled as `SwitchMode`), which step an outcome leads to (`ui/path.ts`, `tests/route-path.test.ts`), and MDP solver math (covered by `verify-mdp-invariants`).

## Telling a Real Bug from a Modeling Error

1. Replay the shortest counterexample from TLC / `/statechart` step-by-step against the real built app in a browser.
2. If the bug reproduces (as both historical findings did), treat it as a real product bug — never weaken an invariant or add a fake guard to the model.
3. If the real code blocks a step the model allowed (for example, disabling `#bar .go` and `Outcome` buttons while `solve.status === 'busy'`), update the corresponding action in `PlannerLifecycle.tla` to match the real code.

## Updating After Intended Changes

1. If you stop calling `leaveRoute` in `worker.onmessage` (`SOLVED`), `showBetter` or `switchView`, drop `LeaveRoute` from `WorkerSolved`, `ShowBetter` or `SwitchView`; TLC should then fail `FollowAlongMatchesRoute` or `LocaleSwitchSafe`.
2. If `Planner` stops being remounted through its `key`, change `RemountPlanner` to keep whatever state survives.
3. If you change when a timer starts or is cleared, change `deadline'` or `idleTimer'` in the matching action. `SolveTimesOut`, `ImproveTimesOut` and `IdleTimesOut` must keep only the pending timer as their guard.
4. If you change what the worker posts or in which order, change `Phases` and the `phase'` of the matching actions. If you change when a worker is reused, change `CanReuse`, `RunSolveEffect` and `FireDebounceTimer`. If you drop both the termination and the generation check, `DoneMatchesCurrentPlan` and `ErrorMatchesCurrentPlan` fail.
5. If you change `onLocale`, `App` `go`/`popstate`, or `Outcome` clickability while `.stale`, update `SwitchLocale`, `RemountPlanner`, or `StartFollow` accordingly.
6. If you change how the URL is written, `go`, `undo`, `canUndo`, or the `popstate` listener, update `UndoHistory.tla`.
7. After changing an action, run TLC with `-coverage 1` and check that it fires. `0:0` means it never does (expected only for `CrashedIdle` and `LeftSite`). TLC stops at the first broken invariant, so leave the open findings out of the config for this run.
8. Re-run `scripts/check.sh` and inspect with `/statechart`, then bump the sync commit hash above.
