---- MODULE PlannerLifecycle ----
EXTENDS Naturals

\* Models the async UI/worker lifecycle in:
\*   - src/App.tsx (Planner solve useEffect, follow-along trail, locale hold, reset)
\*   - src/solver/solver.worker.ts (SOLVE -> SOLVED / ERROR)
\*   - src/ui/nodes.tsx (Outcome clicks while route is .stale)
\*
\* Sync commit: f0515f2679b21f44d8ae7448e0072d47e6458ba0

Plans == {"A", "B"}
OptPlans == {"none", "A", "B"}

VARIABLES
  plan,         \* !base || chosen.length === 0 ("none") vs non-empty plan "A"/"B" (src/App.tsx:86,94,141)
  effectSynced, \* whether React's solve useEffect has run for the current plan (src/App.tsx:139-184)
  solveStatus,  \* solve.status: "idle" | "busy" | "done" | "error" (src/App.tsx:79)
  solvedPlan,   \* plan whose RouteMap is stored in solved, or "none" if null (src/App.tsx:77,161)
  errorPlan,    \* ghost: plan that produced solve.error, or "none" (src/App.tsx:155)
  workerState,  \* "none" | "debouncing" (250ms timer) | "running" (Worker) (src/App.tsx:148-149)
  workerPlan,   \* plan captured in the active useEffect closure (src/App.tsx:166-177)
  followPlan,   \* plan whose situation id is in active = trail[trail.length - 1] (src/App.tsx:82,197)
  crashed       \* TRUE if onLocale looks up a missing #s-<active> node (src/App.tsx:310-311)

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

Init ==
  /\ plan = "none"
  /\ effectSynced = TRUE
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

\* Clearing base or removing the last affix (src/App.tsx:265).
ClearPlan ==
  /\ ~crashed
  /\ plan # "none"
  /\ plan' = "none"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan, crashed>>

\* React cleanup clears the timer and terminates any live Worker (HTML DedicatedWorker.terminate),
\* then runs the solve effect body: setTrail([]) (src/App.tsx:140), keeping solved (.stale) when busy.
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

\* 250ms debounce timer fires and spawns a Worker that receives SOLVE (src/App.tsx:148-178).
FireDebounceTimer ==
  /\ ~crashed
  /\ workerState = "debouncing"
  /\ workerState' = "running"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerPlan, followPlan, crashed>>

\* Worker posts SOLVED; onmessage clears trail, then updates solved and solve (src/App.tsx:159-164).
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

\* Worker posts ERROR or crashes; fail clears trail and solved and sets error (src/App.tsx:150-158).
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

\* Clicking "Follow along" (#bar .go, src/App.tsx:560) or an Outcome (src/ui/nodes.tsx:214),
\* both remain clickable while the displayed route is .stale (solveStatus = "busy").
StartFollow ==
  /\ ~crashed
  /\ solvedPlan # "none"
  /\ followPlan = "none"
  /\ followPlan' = solvedPlan
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, crashed>>

\* Clicking "Step back" (to empty trail) or "Stop following" (src/App.tsx:551-552,570).
StopFollow ==
  /\ ~crashed
  /\ followPlan # "none"
  /\ followPlan' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, crashed>>

\* Clicking the language toggle calls hold(active ? (document.getElementById('s-' + active)?.querySelector('.n') ?? null) : null)
\* (src/App.tsx:310-311). The optional chain no longer throws, but a missing #s-<active> would still lose the
\* scroll anchor, so the invariant keeps treating that lookup as a failure.
SwitchLocale ==
  /\ ~crashed
  /\ crashed' = (followPlan # "none" /\ followPlan # solvedPlan)
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, errorPlan, workerState, workerPlan, followPlan>>

\* Top bar "Start over" remounts Planner with a new key (src/App.tsx:305-308,625-629).
ResetPlanner ==
  /\ ~crashed
  /\ plan # "none"
  /\ Init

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
  \/ ResetPlanner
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
