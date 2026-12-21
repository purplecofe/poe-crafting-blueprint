---- MODULE PlannerLifecycle ----
EXTENDS Naturals

\* Models the async UI/worker lifecycle in:
\*   - src/App.tsx (Planner solve useEffect, follow-along trail, locale hold, App session remount)
\*   - src/solver/solver.worker.ts (SOLVE -> SOLVED / ERROR)
\*   - src/ui/nodes.tsx (Outcome clicks while route is .stale)
\*
\* The sync commit is in SKILL.md. Comments name code by symbol, because line numbers go stale.

Plans == {"A", "B"}
OptPlans == {"none", "A", "B"}

VARIABLES
  plan,         \* "none": nothing to solve (!base, no chosen, magicIncomplete or nothingToMake); "A"/"B": a plan to solve
  effectSynced, \* whether React's solve useEffect has run for the current plan
  solveStatus,  \* solve.status: "idle" | "busy" | "done" | "error"
  solvedPlan,   \* plan whose RouteMap is stored in solved, or "none" if null
  errorPlan,    \* ghost: plan that produced solve.error, or "none"
  workerState,  \* "none" | "debouncing" (250ms timer) | "running" (Worker)
  workerPlan,   \* plan captured in the active useEffect closure
  followPlan,   \* plan whose situation id is in active = trail[trail.length - 1]
  crashed       \* TRUE if onLocale looks up a missing #s-<active> node

vars == <<plan, effectSynced, solveStatus, solvedPlan, errorPlan,
          workerState, workerPlan, followPlan, crashed>>

TypeOK ==
  /\ plan \in OptPlans
  /\ effectSynced \in BOOLEAN
  /\ solveStatus \in {"idle", "busy", "done", "error"}
  /\ solvedPlan \in OptPlans
  /\ errorPlan \in OptPlans
  /\ workerState \in {"none", "debouncing", "running"}
  /\ workerPlan \in OptPlans
  /\ followPlan \in OptPlans
  /\ crashed \in BOOLEAN

\* A freshly mounted Planner. planFromHash reads its plan from the address bar, so a shared link
\* starts on a non-empty plan whose solve effect has not run yet.
Init ==
  /\ plan \in OptPlans
  /\ effectSynced = (plan = "none")
  /\ solveStatus = "idle"
  /\ solvedPlan = "none"
  /\ errorPlan = "none"
  /\ workerState = "none"
  /\ workerPlan = "none"
  /\ followPlan = "none"
  /\ crashed = FALSE

SelectPlanA ==
  /\ ~crashed
  /\ plan # "A"
  /\ plan' = "A"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan, crashed>>

SelectPlanB ==
  /\ ~crashed
  /\ plan # "B"
  /\ plan' = "B"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan, crashed>>

\* Removing the last affix, or any other change that leaves nothing to solve: clearing one of a Magic
\* item's two modifiers (magicIncomplete), or wanting only what is already on it (nothingToMake).
ClearPlan ==
  /\ ~crashed
  /\ plan # "none"
  /\ plan' = "none"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan, crashed>>

\* React cleanup clears the timer and terminates any live Worker (HTML DedicatedWorker.terminate),
\* then runs the solve effect body: setTrail([]), keeping solved (.stale) when busy.
RunSolveEffect ==
  /\ ~crashed
  /\ ~effectSynced
  /\ effectSynced' = TRUE
  /\ followPlan' = "none"
  /\ IF plan = "none"
       THEN /\ solveStatus' = "idle"
            /\ solvedPlan' = "none"
            /\ errorPlan' = "none"
            /\ workerState' = "none"
            /\ workerPlan' = "none"
       ELSE /\ solveStatus' = "busy"
            /\ errorPlan' = "none"
            /\ workerState' = "debouncing"
            /\ workerPlan' = plan
            /\ UNCHANGED solvedPlan
  /\ UNCHANGED <<plan, crashed>>

\* 250ms debounce timer fires and spawns a Worker that receives SOLVE.
FireDebounceTimer ==
  /\ ~crashed
  /\ workerState = "debouncing"
  /\ workerState' = "running"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerPlan, followPlan, crashed>>

\* Worker posts SOLVED; onmessage clears trail, then updates solved and solve.
WorkerSolved ==
  /\ ~crashed
  /\ workerState = "running"
  /\ solvedPlan' = workerPlan
  /\ solveStatus' = "done"
  /\ errorPlan' = "none"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ followPlan' = "none"
  /\ UNCHANGED <<plan, effectSynced, crashed>>

\* Worker posts ERROR or crashes; fail clears trail and solved and sets error.
WorkerError ==
  /\ ~crashed
  /\ workerState = "running"
  /\ solvedPlan' = "none"
  /\ solveStatus' = "error"
  /\ errorPlan' = workerPlan
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ followPlan' = "none"
  /\ UNCHANGED <<plan, effectSynced, crashed>>

\* Clicking "Follow along" (#bar .go, goTo(startSit)) or an Outcome (src/ui/nodes.tsx),
\* both remain clickable while the displayed route is .stale (solveStatus = "busy").
StartFollow ==
  /\ ~crashed
  /\ solvedPlan # "none"
  /\ followPlan = "none"
  /\ followPlan' = solvedPlan
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, crashed>>

\* Clicking "Step back" (to empty trail) or "Stop following", or picking a step in #bar.
StopFollow ==
  /\ ~crashed
  /\ followPlan # "none"
  /\ followPlan' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, crashed>>

\* Clicking the language toggle calls hold(active ? (document.getElementById('s-' + active)?.querySelector('.n') ?? null) : null)
\* (onLocale). The optional chain no longer throws, but a missing #s-<active> would still lose the
\* scroll anchor, so the invariant keeps treating that lookup as a failure.
SwitchLocale ==
  /\ ~crashed
  /\ crashed' = (followPlan # "none" /\ followPlan # solvedPlan)
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan>>

\* App changes session.id, the key of Planner, so React unmounts it (its cleanup clears the timer and
\* terminates the Worker) and mounts a new one in the same step. Causes: "Start over" and a pasted item
\* (onGo), and hashchange, which covers Undo, back/forward and a link opened in this tab.
RemountPlanner ==
  /\ ~crashed
  /\ plan' \in OptPlans
  /\ effectSynced' = (plan' = "none")
  /\ solveStatus' = "idle"
  /\ solvedPlan' = "none"
  /\ errorPlan' = "none"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ followPlan' = "none"
  /\ UNCHANGED crashed

\* Stuttering action after crash so NoDeadlock only flags unintended deadlocks.
CrashedIdle ==
  /\ crashed
  /\ UNCHANGED vars

Next ==
  \/ SelectPlanA
  \/ SelectPlanB
  \/ ClearPlan
  \/ RunSolveEffect
  \/ FireDebounceTimer
  \/ WorkerSolved
  \/ WorkerError
  \/ StartFollow
  \/ StopFollow
  \/ SwitchLocale
  \/ RemountPlanner
  \/ CrashedIdle

Spec == Init /\ [][Next]_vars

\* --- Safety Invariants ---

DoneMatchesCurrentPlan ==
  (effectSynced /\ solveStatus = "done") => (plan # "none" /\ solvedPlan = plan)

ErrorMatchesCurrentPlan ==
  (effectSynced /\ solveStatus = "error") => (plan # "none" /\ errorPlan = plan)

IdleHasNoRoute ==
  (effectSynced /\ plan = "none") => (solveStatus = "idle" /\ solvedPlan = "none" /\ followPlan = "none")

FollowAlongMatchesRoute ==
  (followPlan # "none") => (solvedPlan = followPlan)

LocaleSwitchSafe == ~crashed

====
