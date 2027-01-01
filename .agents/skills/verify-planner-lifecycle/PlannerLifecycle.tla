---- MODULE PlannerLifecycle ----
EXTENDS Naturals, Sequences

\* Models the async UI/worker lifecycle in:
\*   - src/App.tsx (Planner solve useEffect, worker reuse, prices, follow-along trail and path picks, locale hold,
\*     App session remount)
\*   - src/solver/solver.worker.ts (the order of SOLVED, DRAFT_KEPT, STARTS, REFINED and ERROR after SOLVE or RESOLVE)
\*   - src/ui/nodes.tsx (Outcome clicks while the route is .stale)
\*
\* The sync commit is in SKILL.md. Comments name code by symbol, because line numbers go stale.

Plans == {"A", "B"}
OptPlans == {"none"} \cup Plans

\* What a solve is for: <<plan, prices it uses>>. The plan stands for topologyKey, the prices for the rest of the goal.
\* A route also has a kind: "draft" (SOLVED with `improving`) or "final".
NoGoal == <<"none", "none">>
Goals == Plans \X {"steps", "old", "new"}
NoRoute == <<"none", "none", "none">>
Routes == Goals \X {"draft", "final"}
Route(goal, kind) == <<goal[1], goal[2], kind>>
GoalOf(route) == <<route[1], route[2]>>
AllRoutes == {Route(r[1], r[2]) : r \in Routes}

VARIABLES
  \* What the player chose, and the prices
  plan,         \* "none": nothing to solve (!base, no chosen, nothingToMake, rareGap, or cost mode without prices)
  mode,         \* "steps" or "cost" (thrifty, balanced and fast are alike here)
  prices,       \* cached snapshot: "stale" | "loading" (the automatic fetch is under way) |
                \*   "held" (in heldPrices; priceSnapshot is still the old one) | "fresh"
  effectSynced, \* whether React's effects have run for the values above
  \* What is on screen
  solveStatus,  \* solve.status: "idle" | "busy" | "done" | "error"
  solved,       \* route in `solved`
  improving,    \* solved.improving
  better,       \* route in solved.better
  starts,       \* route that solved.starts was computed from
  betterStarts, \* the same for solved.better.starts
  errorFor,     \* ghost: goal that produced solve.error
  follow,       \* route the player is in the middle of (inRoute)
  followBy,     \* "trail" (trail) | "picks" (pathPicks) | "none"
  view,         \* routeView: "steps" | "path"
  \* The solve effect's refs and timers
  debounce,     \* goal of the pending 250 ms timer (debounceRef)
  live,         \* TRUE while solveGenRef equals the `gen` in the worker's handlers and in the deadline
  deadline,     \* deadlineRef: "none" | "fail" (SOLVE_TIMEOUT_MS or LONG_TIMEOUT_MS) | "settle" (IMPROVE_TIMEOUT_MS)
  idleRef,      \* workerIdleRef
  idleTimer,    \* TRUE while idleTimerRef (WORKER_IDLE_MS) is pending
  \* The worker. topologyKeyRef is not a variable: while idleRef is TRUE it is the plan of workerFor.
  phase,        \* "none" without a worker, "idle", or what it is working on, see below
  workerFor,    \* goal of the request it is working on
  lastKind,     \* kind of the last route it posted
  queued,       \* goal of a RESOLVE that waits until the worker is done with STARTS
  \* Ghosts
  draftShown,   \* the current solve has put a draft on screen
  interrupted,  \* prices that landed by themselves took the player out of a route
  crashed       \* onLocale looked up a missing #s-<active> node

\* A worker's phase is the message it will post next. One variable is enough for its output: messages arrive in the
\* order they were posted, and terminate() drops those that have not arrived.
\*   solve        SOLVED or ERROR
\*   draftStarts  STARTS of the draft (cost mode: show calls listStarts)
\*   improve      the second SOLVED, or DRAFT_KEPT
\*   starts       STARTS of the last route (cost mode)
\*   refine       REFINED
\*   lateStarts   STARTS after REFINED (steps mode: finish calls listStarts)
Phases == {"none", "solve", "draftStarts", "improve", "starts", "refine", "lateStarts", "idle"}

inputs == <<plan, mode, prices, effectSynced>>
screen == <<solveStatus, solved, improving, better, starts, betterStarts, errorFor, draftShown>>
following == <<follow, followBy>>
timers == <<debounce, live, deadline, idleRef, idleTimer>>
worker == <<phase, workerFor, lastKind, queued>>
vars == <<inputs, screen, following, view, timers, worker, interrupted, crashed>>

TypeOK ==
  /\ plan \in OptPlans
  /\ mode \in {"steps", "cost"}
  /\ prices \in {"stale", "loading", "held", "fresh"}
  /\ {effectSynced, improving, live, idleRef, idleTimer, draftShown, interrupted, crashed} \subseteq BOOLEAN
  /\ solveStatus \in {"idle", "busy", "done", "error"}
  /\ {solved, better, starts, betterStarts, follow} \subseteq AllRoutes \cup {NoRoute}
  /\ followBy \in {"none", "trail", "picks"}
  /\ view \in {"steps", "path"}
  /\ {errorFor, debounce, workerFor, queued} \subseteq Goals \cup {NoGoal}
  /\ deadline \in {"none", "fail", "settle"}
  /\ phase \in Phases
  /\ lastKind \in {"none", "draft", "final"}

\* The goal the solve effect would send now.
Wanted ==
  IF plan = "none" THEN NoGoal
  ELSE <<plan, IF mode = "steps" THEN "steps" ELSE IF prices = "fresh" THEN "new" ELSE "old">>

\* --- Shared helpers, one per function in App.tsx ---

\* leaveRoute: setTrail([]) and setPathPicks({})
LeaveRoute == follow' = NoRoute /\ followBy' = "none"

NoWorker == phase' = "none" /\ workerFor' = NoGoal /\ lastKind' = "none" /\ queued' = NoGoal

\* stopWorker: clears the deadline and the idle timer, and terminates the worker
StopWorker == deadline' = "none" /\ idleTimer' = FALSE /\ idleRef' = FALSE /\ NoWorker

NothingSolved ==
  /\ solved' = NoRoute /\ improving' = FALSE /\ better' = NoRoute
  /\ starts' = NoRoute /\ betterStarts' = NoRoute

\* A freshly mounted Planner. planFromHash reads its plan from the address bar, so a shared link starts on a non-empty
\* plan. loadRouteView and loadCachedSnapshot read the view and the prices from the browser.
Init ==
  /\ plan \in OptPlans
  /\ mode \in {"steps", "cost"}
  /\ prices \in {"stale", "fresh"}
  /\ view \in {"steps", "path"}
  /\ effectSynced = FALSE
  /\ solveStatus = "idle" /\ solved = NoRoute /\ improving = FALSE /\ better = NoRoute
  /\ starts = NoRoute /\ betterStarts = NoRoute /\ errorFor = NoGoal
  /\ follow = NoRoute /\ followBy = "none"
  /\ debounce = NoGoal /\ live = FALSE /\ deadline = "none" /\ idleRef = FALSE /\ idleTimer = FALSE
  /\ phase = "none" /\ workerFor = NoGoal /\ lastKind = "none" /\ queued = NoGoal
  /\ draftShown = FALSE /\ interrupted = FALSE /\ crashed = FALSE

\* --- The player and the prices ---

PlayerChanges ==
  /\ ~crashed
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<prices, screen, following, view, timers, worker, interrupted, crashed>>

\* Any change of topologyKey, including a start picked from Starts (startWith), which only sets the item and the picks.
SelectPlan == (\E p \in Plans \ {plan} : plan' = p) /\ UNCHANGED mode /\ PlayerChanges

\* Removing the last affix, or any other change that leaves nothing to solve.
ClearPlan == plan # "none" /\ plan' = "none" /\ UNCHANGED mode /\ PlayerChanges

\* selectPlanMode. Editing the base price or asking for new prices takes the same path: a new goal on the same graph.
SwitchMode == mode' \in {"steps", "cost"} \ {mode} /\ UNCHANGED plan /\ PlayerChanges

\* New prices by themselves. The solve effect then leaves the route the player is in. `interrupted` notes that here, and
\* only for a route that is not .stale: leaving that one is the player's own doing.
UsePrices ==
  /\ prices' = "fresh"
  /\ effectSynced' = FALSE
  /\ interrupted' = (interrupted \/ (follow # NoRoute /\ effectSynced /\ solveStatus = "done"))

\* The automatic fetch of refreshPrices succeeds: setPriceSnapshot, a dependency of the solve effect in every mode.
\* While the player is in a route (following.current), they only go to heldPrices.
PricesLand ==
  /\ ~crashed
  /\ prices = "loading"
  /\ IF follow = NoRoute THEN UsePrices ELSE prices' = "held" /\ UNCHANGED <<effectSynced, interrupted>>
  /\ UNCHANGED <<plan, mode, screen, following, view, timers, worker, crashed>>

\* The effect on heldPrices, once the player is in no route.
ApplyHeldPrices ==
  /\ ~crashed
  /\ prices = "held"
  /\ follow = NoRoute
  /\ UsePrices
  /\ UNCHANGED <<plan, mode, screen, following, view, timers, worker, crashed>>

\* --- The solve effect and its debounce timer ---

CanReuse(goal) == phase # "none" /\ idleRef /\ workerFor[1] = goal[1]

\* The solve effect (and, in the same flush, the effect that fetches stale prices once in cost mode). It clears the
\* debounce and idle timers, raises solveGenRef, leaves the route, and stops the worker unless it is idle and has the
\* graph of this plan. `solved` stays as the .stale route when busy.
RunSolveEffect ==
  /\ ~crashed
  /\ ~effectSynced
  /\ effectSynced' = TRUE
  /\ prices' = IF prices = "stale" /\ mode = "cost" THEN "loading" ELSE prices
  /\ live' = FALSE
  /\ debounce' = Wanted
  /\ LeaveRoute
  /\ errorFor' = NoGoal
  /\ draftShown' = FALSE
  /\ IF plan = "none"
       THEN solveStatus' = "idle" /\ NothingSolved
       ELSE /\ solveStatus' = "busy"
            /\ UNCHANGED <<solved, improving, better, starts, betterStarts>>
  /\ IF CanReuse(Wanted)
       THEN idleTimer' = FALSE /\ UNCHANGED <<deadline, idleRef, worker>>
       ELSE StopWorker
  /\ UNCHANGED <<plan, mode, view, interrupted, crashed>>

\* The 250 ms timer fires. An idle worker with the right graph gets RESOLVE, which waits in its queue while it is still
\* computing STARTS of the last solve. Otherwise a new worker gets SOLVE. Both install new handlers and a deadline.
FireDebounceTimer ==
  /\ ~crashed
  /\ debounce # NoGoal
  /\ debounce' = NoGoal
  /\ live' = TRUE
  /\ deadline' = "fail"
  /\ idleRef' = FALSE
  /\ IF CanReuse(debounce) /\ phase = "lateStarts"
       THEN queued' = debounce /\ UNCHANGED <<phase, workerFor, lastKind, idleTimer>>
       ELSE /\ phase' = "solve" /\ workerFor' = debounce /\ lastKind' = "none" /\ queued' = NoGoal
            /\ idleTimer' = IF CanReuse(debounce) THEN idleTimer ELSE FALSE
  /\ UNCHANGED <<inputs, screen, following, view, interrupted, crashed>>

\* --- Messages from the worker ---
\* onmessage returns at once unless `live`. Only SOLVED, DRAFT_KEPT and ERROR clear the deadline.

\* SOLVED without `improving` as the first answer. It replaces a .stale route even while the player follows that one.
WorkerSolved ==
  /\ ~crashed
  /\ phase = "solve"
  /\ live
  /\ solved' = Route(workerFor, "final") /\ improving' = FALSE /\ better' = NoRoute
  /\ starts' = NoRoute /\ betterStarts' = NoRoute
  /\ solveStatus' = "done"
  /\ LeaveRoute
  /\ deadline' = "none"
  /\ lastKind' = "final"
  /\ phase' = IF workerFor[2] = "steps" THEN "refine" ELSE "starts"
  /\ UNCHANGED <<inputs, errorFor, draftShown, view, debounce, live, idleRef, idleTimer, workerFor, queued, interrupted, crashed>>

\* SOLVED with `improving` (a SOLVE, or a RESOLVE whose essences no longer match): the timer now calls settle.
WorkerDraft ==
  /\ ~crashed
  /\ phase = "solve"
  /\ live
  /\ solved' = Route(workerFor, "draft") /\ improving' = TRUE /\ better' = NoRoute
  /\ starts' = NoRoute /\ betterStarts' = NoRoute
  /\ solveStatus' = "done"
  /\ draftShown' = TRUE
  /\ LeaveRoute
  /\ deadline' = "settle"
  /\ lastKind' = "draft"
  /\ phase' = IF workerFor[2] = "steps" THEN "improve" ELSE "draftStarts"
  /\ UNCHANGED <<inputs, errorFor, view, debounce, live, idleRef, idleTimer, workerFor, queued, interrupted, crashed>>

\* The second SOLVED (hasDraft). While the player is in a route (following.current) it only goes to solved.better.
WorkerBetter ==
  /\ ~crashed
  /\ phase = "improve"
  /\ live
  /\ improving' = FALSE
  /\ betterStarts' = NoRoute
  /\ IF follow = NoRoute
       THEN solved' = Route(workerFor, "final") /\ starts' = NoRoute /\ better' = NoRoute
       ELSE better' = Route(workerFor, "final") /\ UNCHANGED <<solved, starts>>
  /\ solveStatus' = "done"
  /\ deadline' = "none"
  /\ lastKind' = "final"
  /\ phase' = IF workerFor[2] = "steps" THEN "refine" ELSE "starts"
  /\ UNCHANGED <<inputs, errorFor, draftShown, following, view, debounce, live, idleRef, idleTimer, workerFor, queued, interrupted, crashed>>

WorkerKeepsDraft ==
  /\ ~crashed
  /\ phase = "improve"
  /\ live
  /\ improving' = FALSE
  /\ deadline' = "none"
  /\ phase' = "refine"
  /\ UNCHANGED <<inputs, solveStatus, solved, better, starts, betterStarts, errorFor, draftShown, following, view,
                 debounce, live, idleRef, idleTimer, workerFor, lastKind, queued, interrupted, crashed>>

\* The page's half of STARTS: updateLatest puts them on the better route if there is one.
HearStarts ==
  /\ IF live
       THEN IF better # NoRoute
              THEN betterStarts' = Route(workerFor, lastKind) /\ UNCHANGED starts
              ELSE starts' = Route(workerFor, lastKind) /\ UNCHANGED betterStarts
       ELSE UNCHANGED <<starts, betterStarts>>
  /\ UNCHANGED <<inputs, solveStatus, solved, improving, better, errorFor, draftShown, following, view,
                 timers, interrupted, crashed>>

\* Cost mode: show posts STARTS right after each SOLVED, so also while it goes on to improve the draft.
WorkerDraftStarts ==
  /\ ~crashed
  /\ phase = "draftStarts"
  /\ phase' = "improve"
  /\ HearStarts
  /\ UNCHANGED <<workerFor, lastKind, queued>>

WorkerStarts ==
  /\ ~crashed
  /\ phase = "starts"
  /\ phase' = "refine"
  /\ HearStarts
  /\ UNCHANGED <<workerFor, lastKind, queued>>

\* Steps mode: finish posts STARTS after REFINED. The worker then takes the RESOLVE that came in the meantime.
WorkerLateStarts ==
  /\ ~crashed
  /\ phase = "lateStarts"
  /\ HearStarts
  /\ IF queued = NoGoal
       THEN phase' = "idle" /\ UNCHANGED <<workerFor, lastKind, queued>>
       ELSE phase' = "solve" /\ workerFor' = queued /\ lastKind' = "none" /\ queued' = NoGoal

\* REFINED: the page takes the worker for idle and keeps it for WORKER_IDLE_MS.
WorkerRefined ==
  /\ ~crashed
  /\ phase = "refine"
  /\ live
  /\ idleRef' = TRUE
  /\ idleTimer' = TRUE
  /\ phase' = IF workerFor[2] = "steps" THEN "lateStarts" ELSE "idle"
  /\ UNCHANGED <<inputs, screen, following, view, debounce, live, deadline, workerFor, lastKind, queued, interrupted, crashed>>

\* fail: stopWorker, leaveRoute, setSolved(null) and the error. draftShown stays, so that failing after a draft shows.
Fail(goal) ==
  /\ StopWorker
  /\ LeaveRoute
  /\ NothingSolved
  /\ solveStatus' = "error"
  /\ errorFor' = goal
  /\ UNCHANGED draftShown

\* settle: stopWorker, and the route on screen stays
Settle ==
  /\ StopWorker
  /\ improving' = FALSE
  /\ UNCHANGED <<solveStatus, solved, better, starts, betterStarts, errorFor, draftShown, following>>

\* ERROR, or worker.onerror before the first SOLVED of this solve.
WorkerError ==
  /\ ~crashed
  /\ phase = "solve" \/ queued # NoGoal
  /\ live
  /\ Fail(IF queued # NoGoal THEN queued ELSE workerFor)
  /\ UNCHANGED <<inputs, view, debounce, live, interrupted, crashed>>

\* worker.onerror = settle, from the first SOLVED on.
WorkerCrashesLater ==
  /\ ~crashed
  /\ phase \in {"draftStarts", "improve", "starts", "refine", "lateStarts"}
  /\ queued = NoGoal
  /\ live
  /\ Settle
  /\ UNCHANGED <<inputs, view, debounce, live, interrupted, crashed>>

\* --- Timers. Their guard is only the pending timer, so a path that forgets to clear one shows. ---

SolveTimesOut ==
  /\ ~crashed
  /\ deadline = "fail"
  /\ IF live
       THEN Fail(IF queued # NoGoal THEN queued ELSE workerFor)
       ELSE deadline' = "none" /\ UNCHANGED <<screen, following, idleRef, idleTimer, worker>>
  /\ UNCHANGED <<inputs, view, debounce, live, interrupted, crashed>>

ImproveTimesOut ==
  /\ ~crashed
  /\ deadline = "settle"
  /\ IF live
       THEN Settle
       ELSE deadline' = "none" /\ UNCHANGED <<screen, following, idleRef, idleTimer, worker>>
  /\ UNCHANGED <<inputs, view, debounce, live, interrupted, crashed>>

\* The idle timer calls stopWorker without looking at the generation.
IdleTimesOut ==
  /\ ~crashed
  /\ idleTimer
  /\ StopWorker
  /\ UNCHANGED <<inputs, screen, following, view, debounce, live, interrupted, crashed>>

\* --- Following a route ---

\* "Follow along" in #bar or an Outcome (goTo), or an outcome in the step-by-step view (pickOnPath).
\* All stay clickable while the route is .stale.
StartFollow ==
  /\ ~crashed
  /\ solved # NoRoute
  /\ follow = NoRoute
  /\ follow' = solved
  /\ followBy' = IF view = "steps" THEN "trail" ELSE "picks"
  /\ UNCHANGED <<inputs, screen, view, timers, worker, interrupted, crashed>>

\* "Step back" to an empty trail, "Stop following", a step in #bar, or "usual path".
StopFollow ==
  /\ ~crashed
  /\ follow # NoRoute
  /\ LeaveRoute
  /\ UNCHANGED <<inputs, screen, view, timers, worker, interrupted, crashed>>

\* switchView
SwitchView ==
  /\ ~crashed
  /\ solved # NoRoute
  /\ view' \in {"steps", "path"} \ {view}
  /\ LeaveRoute
  /\ UNCHANGED <<inputs, screen, timers, worker, interrupted, crashed>>

\* showBetter: the button in #bar while following, or the effect on `better` once the player is in no route.
ShowBetter ==
  /\ ~crashed
  /\ better # NoRoute
  /\ solved' = better /\ starts' = betterStarts
  /\ better' = NoRoute /\ betterStarts' = NoRoute /\ improving' = FALSE
  /\ LeaveRoute
  /\ UNCHANGED <<inputs, solveStatus, errorFor, draftShown, view, timers, worker, interrupted, crashed>>

\* The language toggle holds on to #s-<active>, which only the "steps" view of the followed route has (onLocale).
\* The optional chain no longer throws, but a missing node would still lose the scroll anchor, so it counts as a failure.
SwitchLocale ==
  /\ ~crashed
  /\ crashed' = (followBy = "trail" /\ (follow # solved \/ view # "steps"))
  /\ UNCHANGED <<inputs, screen, following, view, timers, worker, interrupted>>

\* App changes session.id, the key of Planner, so React unmounts it (its cleanups clear the timers, terminate the worker
\* and drop a price fetch) and mounts a new one in the same step. Causes: "Start over" and a pasted item (onGo), and
\* popstate, which covers Undo, back/forward and a link opened in this tab.
RemountPlanner ==
  /\ ~crashed
  /\ plan' \in OptPlans
  /\ mode' \in {"steps", "cost"}
  /\ prices' = IF prices \in {"held", "fresh"} THEN "fresh" ELSE "stale"
  /\ effectSynced' = FALSE
  /\ solveStatus' = "idle"
  /\ errorFor' = NoGoal
  /\ draftShown' = FALSE
  /\ NothingSolved
  /\ LeaveRoute
  /\ debounce' = NoGoal
  /\ live' = FALSE
  /\ StopWorker
  /\ UNCHANGED <<view, interrupted, crashed>>

\* Stuttering action after crash so NoDeadlock only flags unintended deadlocks.
CrashedIdle ==
  /\ crashed
  /\ UNCHANGED vars

Next ==
  \/ SelectPlan
  \/ ClearPlan
  \/ SwitchMode
  \/ PricesLand
  \/ ApplyHeldPrices
  \/ RunSolveEffect
  \/ FireDebounceTimer
  \/ WorkerSolved
  \/ WorkerDraft
  \/ WorkerBetter
  \/ WorkerKeepsDraft
  \/ WorkerDraftStarts
  \/ WorkerStarts
  \/ WorkerLateStarts
  \/ WorkerRefined
  \/ WorkerError
  \/ WorkerCrashesLater
  \/ SolveTimesOut
  \/ ImproveTimesOut
  \/ IdleTimesOut
  \/ StartFollow
  \/ StopFollow
  \/ SwitchView
  \/ ShowBetter
  \/ SwitchLocale
  \/ RemountPlanner
  \/ CrashedIdle

Spec == Init /\ [][Next]_vars

\* --- Safety Invariants ---

DoneMatchesCurrentPlan ==
  (effectSynced /\ solveStatus = "done") => (plan # "none" /\ GoalOf(solved) = Wanted)

ErrorMatchesCurrentPlan ==
  (effectSynced /\ solveStatus = "error") => (plan # "none" /\ errorFor = Wanted)

IdleHasNoRoute ==
  (effectSynced /\ plan = "none") => (solveStatus = "idle" /\ solved = NoRoute /\ follow = NoRoute)

FollowAlongMatchesRoute == (follow # NoRoute) => (follow = solved)

LocaleSwitchSafe == ~crashed

\* A finished or cancelled solve leaves no timer behind that could later replace its route with an error.
DeadlineBelongsToSolve ==
  /\ (deadline = "fail") => (live /\ (phase = "solve" \/ queued # NoGoal))
  /\ (deadline = "settle") => (live /\ phase \in {"draftStarts", "improve"})

\* Failing to improve a route never takes it away.
DraftIsNeverLost == draftShown => (solveStatus = "done" /\ solved # NoRoute)

\* A waiting route is a better version of the one on screen, never one for another plan.
BetterMatchesRoute == (better # NoRoute) => (GoalOf(solved) = GoalOf(better))

\* The list of half-made items belongs to the route it is shown with.
StartsMatchRoute ==
  /\ (starts # NoRoute) => (starts = solved)
  /\ (betterStarts # NoRoute) => (betterStarts = better)

\* "Solving…" always ends: in a route, or in an error once the deadline passes.
SolvingIsBounded ==
  (effectSynced /\ solveStatus = "busy") => (debounce # NoGoal \/ (live /\ deadline = "fail"))

\* So does "improving".
ImprovingIsBounded ==
  (effectSynced /\ solveStatus = "done" /\ improving) => (live /\ deadline = "settle")

\* Only the player's own change takes them out of a route of their current plan.
FollowingIsNotInterrupted == ~interrupted

====
