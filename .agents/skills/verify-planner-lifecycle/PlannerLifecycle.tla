---- MODULE PlannerLifecycle ----
EXTENDS Naturals

\* Models the async UI/worker lifecycle in:
\*   - src/App.tsx (Planner solve useEffect, follow-along trail, locale hold, App session remount)
\*   - src/solver/solver.worker.ts (SOLVE -> SOLVED [draft, then SOLVED or DRAFT_KEPT] / ERROR)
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
  solvedKind,   \* "draft" (solved.improving when it arrived) | "final" | "none" without a route
  betterPlan,   \* plan of the better route waiting in solved.better, or "none"
  workerState,  \* "none" | "debouncing" (250ms timer) | "running" (Worker) | "improving" (Worker, draft on screen)
  workerPlan,   \* plan captured in the active useEffect closure
  deadline,     \* plan whose timer is pending, or "none"
  deadlineKind, \* what that timer calls: "fail" (SOLVE_TIMEOUT_MS) or "settle" (IMPROVE_TIMEOUT_MS); "none" without one
  followPlan,   \* plan whose situation id is in active = trail[trail.length - 1]
  followKind,   \* and which of its routes: a draft and its better version have different situations
  draftShown,   \* ghost: the current solve has put a draft on screen
  crashed       \* TRUE if onLocale looks up a missing #s-<active> node

vars == <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan,
          workerState, workerPlan, deadline, deadlineKind, followPlan, followKind, draftShown, crashed>>

TypeOK ==
  /\ plan \in OptPlans
  /\ effectSynced \in BOOLEAN
  /\ solveStatus \in {"idle", "busy", "done", "error"}
  /\ solvedPlan \in OptPlans
  /\ errorPlan \in OptPlans
  /\ solvedKind \in {"none", "draft", "final"}
  /\ betterPlan \in OptPlans
  /\ workerState \in {"none", "debouncing", "running", "improving"}
  /\ deadlineKind \in {"none", "fail", "settle"}
  /\ followKind \in {"none", "draft", "final"}
  /\ draftShown \in BOOLEAN
  /\ workerPlan \in OptPlans
  /\ deadline \in OptPlans
  /\ followPlan \in OptPlans
  /\ crashed \in BOOLEAN

\* A freshly mounted Planner. planFromHash reads its plan from the address bar, so a shared link
\* starts on a non-empty plan whose solve effect has not run yet.
Init ==
  /\ plan \in OptPlans
  /\ effectSynced = (plan = "none")
  /\ solveStatus = "idle"
  /\ solvedPlan = "none"
  /\ solvedKind = "none"
  /\ betterPlan = "none"
  /\ errorPlan = "none"
  /\ workerState = "none"
  /\ workerPlan = "none"
  /\ deadline = "none"
  /\ deadlineKind = "none"
  /\ followPlan = "none"
  /\ followKind = "none"
  /\ draftShown = FALSE
  /\ crashed = FALSE

SelectPlanA ==
  /\ ~crashed
  /\ plan # "A"
  /\ plan' = "A"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, followPlan, followKind, crashed, draftShown>>

SelectPlanB ==
  /\ ~crashed
  /\ plan # "B"
  /\ plan' = "B"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, followPlan, followKind, crashed, draftShown>>

\* Removing the last affix, or any other change that leaves nothing to solve: clearing one of a Magic
\* item's two modifiers (magicIncomplete), or wanting only what is already on it (nothingToMake).
ClearPlan ==
  /\ ~crashed
  /\ plan # "none"
  /\ plan' = "none"
  /\ effectSynced' = FALSE
  /\ UNCHANGED <<solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, followPlan, followKind, crashed, draftShown>>

\* React cleanup clears the debounce timer and the deadline, and terminates any live Worker (HTML DedicatedWorker.terminate),
\* then runs the solve effect body: setTrail([]), keeping solved (.stale) when busy.
RunSolveEffect ==
  /\ ~crashed
  /\ ~effectSynced
  /\ effectSynced' = TRUE
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ draftShown' = FALSE
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ IF plan = "none"
       THEN /\ solveStatus' = "idle"
            /\ solvedPlan' = "none"
            /\ solvedKind' = "none"
            /\ betterPlan' = "none"
            /\ errorPlan' = "none"
            /\ workerState' = "none"
            /\ workerPlan' = "none"
       ELSE /\ solveStatus' = "busy"
            /\ errorPlan' = "none"
            /\ workerState' = "debouncing"
            /\ workerPlan' = plan
            /\ UNCHANGED <<solvedPlan, solvedKind, betterPlan>>
  /\ UNCHANGED <<plan, crashed>>

\* 250ms debounce timer fires, spawns a Worker that receives SOLVE and starts the 30 s deadline.
FireDebounceTimer ==
  /\ ~crashed
  /\ workerState = "debouncing"
  /\ workerState' = "running"
  /\ deadline' = workerPlan
  /\ deadlineKind' = "fail"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerPlan, followPlan, followKind, crashed, draftShown>>

\* Worker posts its only SOLVED; onmessage clears the deadline and trail, then updates solved and solve.
WorkerSolved ==
  /\ ~crashed
  /\ workerState = "running"
  /\ solvedPlan' = workerPlan
  /\ solvedKind' = "final"
  /\ betterPlan' = "none"
  /\ solveStatus' = "done"
  /\ errorPlan' = "none"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, crashed, draftShown>>

\* Worker posts SOLVED with `improving`: the same, but the Worker goes on and the timer now calls settle.
WorkerDraft ==
  /\ ~crashed
  /\ workerState = "running"
  /\ solvedPlan' = workerPlan
  /\ solvedKind' = "draft"
  /\ betterPlan' = "none"
  /\ solveStatus' = "done"
  /\ errorPlan' = "none"
  /\ workerState' = "improving"
  /\ deadline' = workerPlan
  /\ deadlineKind' = "settle"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ draftShown' = TRUE
  /\ UNCHANGED <<plan, effectSynced, workerPlan, crashed>>

\* The second SOLVED. While the player follows a route (following.current) it only goes to solved.better.
WorkerBetter ==
  /\ ~crashed
  /\ workerState = "improving"
  /\ IF followPlan = "none"
       THEN /\ solvedPlan' = workerPlan
            /\ solvedKind' = "final"
            /\ betterPlan' = "none"
       ELSE /\ betterPlan' = workerPlan
            /\ UNCHANGED <<solvedPlan, solvedKind>>
  /\ solveStatus' = "done"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, errorPlan, followPlan, followKind, draftShown, crashed>>

\* DRAFT_KEPT, or the Worker crashes after the draft (settle): the draft stays.
WorkerKeepsDraft ==
  /\ ~crashed
  /\ workerState = "improving"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, followPlan, followKind, draftShown, crashed>>

\* showBetter: the button in #bar while following, or the effect on `better` once the trail is empty.
ShowBetter ==
  /\ ~crashed
  /\ betterPlan # "none"
  /\ solvedPlan' = betterPlan
  /\ solvedKind' = "final"
  /\ betterPlan' = "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, errorPlan, workerState, workerPlan, deadline, deadlineKind, draftShown, crashed>>

\* Worker posts ERROR or crashes; fail clears the deadline, trail and solved, and sets error.
WorkerError ==
  /\ ~crashed
  /\ workerState = "running"
  /\ solvedPlan' = "none"
  /\ solvedKind' = "none"
  /\ betterPlan' = "none"
  /\ solveStatus' = "error"
  /\ errorPlan' = workerPlan
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ draftShown' = FALSE
  /\ UNCHANGED <<plan, effectSynced, crashed>>

\* The 30 s deadline fires and calls fail, which terminates the Worker. Its guard is only the pending timer,
\* not a running Worker, so a path that forgets clearTimeout(deadline) fails the plan on screen.
SolveTimesOut ==
  /\ ~crashed
  /\ deadlineKind = "fail"
  /\ solvedPlan' = "none"
  /\ solvedKind' = "none"
  /\ betterPlan' = "none"
  /\ solveStatus' = "error"
  /\ errorPlan' = deadline
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ draftShown' = FALSE
  /\ UNCHANGED <<plan, effectSynced, crashed>>

\* The improve timer fires and calls settle, which terminates the Worker and keeps the draft.
ImproveTimesOut ==
  /\ ~crashed
  /\ deadlineKind = "settle"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, followPlan, followKind, draftShown, crashed>>

\* Clicking "Follow along" (#bar .go, goTo(startSit)) or an Outcome (src/ui/nodes.tsx),
\* both remain clickable while the displayed route is .stale (solveStatus = "busy").
StartFollow ==
  /\ ~crashed
  /\ solvedPlan # "none"
  /\ followPlan = "none"
  /\ followPlan' = solvedPlan
  /\ followKind' = solvedKind
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, crashed, draftShown>>

\* Clicking "Step back" (to empty trail) or "Stop following", or picking a step in #bar.
StopFollow ==
  /\ ~crashed
  /\ followPlan # "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, crashed, draftShown>>

\* Clicking the language toggle calls hold(active ? (document.getElementById('s-' + active)?.querySelector('.n') ?? null) : null)
\* (onLocale). The optional chain no longer throws, but a missing #s-<active> would still lose the
\* scroll anchor, so the invariant keeps treating that lookup as a failure.
SwitchLocale ==
  /\ ~crashed
  /\ crashed' = (followPlan # "none" /\ <<followPlan, followKind>> # <<solvedPlan, solvedKind>>)
  /\ UNCHANGED <<plan, effectSynced, solveStatus, solvedPlan, solvedKind, betterPlan, errorPlan, workerState, workerPlan, deadline, deadlineKind, followPlan, followKind, draftShown>>

\* App changes session.id, the key of Planner, so React unmounts it (its cleanup clears both timers
\* and terminates the Worker) and mounts a new one in the same step. Causes: "Start over" and a pasted item
\* (onGo), and popstate, which covers Undo, back/forward and a link opened in this tab.
RemountPlanner ==
  /\ ~crashed
  /\ plan' \in OptPlans
  /\ effectSynced' = (plan' = "none")
  /\ solveStatus' = "idle"
  /\ solvedPlan' = "none"
  /\ solvedKind' = "none"
  /\ betterPlan' = "none"
  /\ errorPlan' = "none"
  /\ workerState' = "none"
  /\ workerPlan' = "none"
  /\ deadline' = "none"
  /\ deadlineKind' = "none"
  /\ followPlan' = "none"
  /\ followKind' = "none"
  /\ draftShown' = FALSE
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
  \/ WorkerDraft
  \/ WorkerBetter
  \/ WorkerKeepsDraft
  \/ ShowBetter
  \/ WorkerError
  \/ SolveTimesOut
  \/ ImproveTimesOut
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
  (followPlan # "none") => (solvedPlan = followPlan /\ solvedKind = followKind)

LocaleSwitchSafe == ~crashed

\* A finished or cancelled solve leaves no timer behind that could later replace its route with an error.
DeadlineBelongsToSolve ==
  
  /\ (deadlineKind = "fail") => (workerState = "running" /\ deadline = workerPlan)
  /\ (deadlineKind = "settle") => (workerState = "improving" /\ deadline = workerPlan)
  /\ (deadline = "none") <=> (deadlineKind = "none")

\* Failing to improve a route never takes it away.
DraftIsNeverLost ==
  draftShown => (solveStatus = "done" /\ solvedPlan # "none")

\* A waiting route is a better version of the one on screen, never one for another plan.
BetterMatchesRoute ==
  (betterPlan # "none") => (solvedPlan = betterPlan)

====
