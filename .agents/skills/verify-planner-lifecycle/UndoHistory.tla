---- MODULE UndoHistory ----
EXTENDS Naturals, Sequences

\* Models which plan the address bar and the browser history hold, in src/App.tsx:
\*   - Planner: the 300 ms effect that writes link with history.replaceState
\*   - App go(): "Start over" and a pasted item, which push a history entry and remount Planner
\*   - Planner undo() (history.back()) and the popstate listener, which remounts Planner on location.hash
\*   - links to another plan in the page: the items of the opened set (OpenedSet in src/ui/opened.tsx)

Plans == {"none", "A", "B"}
MaxEntries == 3

VARIABLES
  hist,      \* the plan in the URL of each history entry of this site, oldest first
  at,        \* current entry; 0 after Undo has left the site
  plan,      \* the plan Planner shows
  urlTimer,  \* TRUE while the 300 ms replaceState timer is pending
  travel,    \* "none" | "asked" (history.back() called, the browser has not moved yet)
  canUndo,   \* session.canUndo
  left,      \* ghost: the plan each entry had when go() left it
  restored,  \* ghost: FALSE once Undo has brought back another plan than the one it should
  ignored    \* ghost: TRUE once a press of Undo has done nothing

vars == <<hist, at, plan, urlTimer, travel, canUndo, left, restored, ignored>>

TypeOK ==
  /\ hist \in Seq(Plans) /\ left \in Seq(Plans) /\ Len(left) = Len(hist)
  /\ at \in 0..Len(hist)
  /\ plan \in Plans
  /\ urlTimer \in BOOLEAN /\ canUndo \in BOOLEAN /\ restored \in BOOLEAN /\ ignored \in BOOLEAN
  /\ travel \in {"none", "asked"}

Init ==
  /\ plan \in Plans
  /\ hist = <<plan>>
  /\ left = <<plan>>
  /\ at = 1
  /\ urlTimer = TRUE
  /\ travel = "none"
  /\ canUndo = FALSE
  /\ restored = TRUE
  /\ ignored = FALSE

\* Any change of the plan. link changes, so its effect starts the timer again. Not modelled while Undo is
\* on its way: the browser moves within milliseconds, long before the 300 ms timer of such an edit.
EditPlan ==
  /\ travel = "none"
  /\ at > 0
  /\ plan' \in Plans \ {plan}
  /\ urlTimer' = TRUE
  /\ UNCHANGED <<hist, at, travel, canUndo, left, restored, ignored>>

\* A replaceState while the browser is still working on history.back() can cancel the move (seen in Chromium).
FireUrlTimer ==
  /\ at > 0
  /\ urlTimer
  /\ urlTimer' = FALSE
  /\ hist' = [hist EXCEPT ![at] = plan]
  /\ \/ UNCHANGED <<travel, ignored>>
     \/ travel = "asked" /\ travel' = "none" /\ ignored' = TRUE
  /\ UNCHANGED <<at, plan, canUndo, left, restored>>

\* onReset and onPaste: replaceState(link), then go(), which pushes only when the hash changes.
\* Not modelled while Undo is on its way: that takes a second click within a few milliseconds.
GoToPlan ==
  /\ travel = "none"
  /\ at > 0
  /\ at < MaxEntries
  /\ \E p \in Plans :
       /\ plan' = p
       /\ IF p # plan
            THEN /\ hist' = Append(SubSeq([hist EXCEPT ![at] = plan], 1, at), p)
                 /\ left' = Append(SubSeq([left EXCEPT ![at] = plan], 1, at), p)
                 /\ at' = at + 1
                 /\ canUndo' = TRUE
            ELSE /\ hist' = [hist EXCEPT ![at] = plan]
                 /\ UNCHANGED <<at, canUndo, left>>
  /\ urlTimer' = TRUE
  /\ UNCHANGED <<travel, restored, ignored>>

\* undo() writes link at once, drops the timer, and calls history.back(), which only asks for the move.
\* A second press before it lands is left out.
PressUndo ==
  /\ at > 0
  /\ canUndo
  /\ travel = "none"
  /\ travel' = "asked"
  /\ urlTimer' = FALSE
  /\ hist' = [hist EXCEPT ![at] = plan]
  /\ UNCHANGED <<at, plan, canUndo, left, restored, ignored>>

\* The browser moves to the previous entry and fires popstate in the same task, even when both entries hold
\* the same plan. The listener changes session.id, so Planner remounts and reads its plan from location.hash.
BrowserGoesBack ==
  /\ at > 0
  /\ travel = "asked"
  /\ at' = at - 1
  /\ travel' = "none"
  /\ canUndo' = FALSE
  /\ urlTimer' = TRUE
  /\ IF at > 1
       THEN /\ plan' = hist[at - 1]
            /\ restored' = (restored /\ hist[at - 1] = left[at - 1])
       ELSE UNCHANGED <<plan, restored>>
  /\ UNCHANGED <<hist, left, ignored>>

\* The browser adds an entry for the link and fires popstate in the same task, so no timer runs in between, and
\* the remount drops an edit that was not written yet. A link to the hash already in the address changes nothing here.
OpenLink ==
  /\ travel = "none"
  /\ at > 0
  /\ at < MaxEntries
  /\ \E p \in Plans \ {"none", hist[at]} :
       /\ plan' = p
       /\ hist' = Append(SubSeq(hist, 1, at), p)
       /\ left' = Append(SubSeq(left, 1, at), p)
  /\ at' = at + 1
  /\ canUndo' = FALSE
  /\ urlTimer' = TRUE
  /\ UNCHANGED <<travel, restored, ignored>>

LeftSite ==
  /\ at = 0
  /\ UNCHANGED vars

Next ==
  \/ EditPlan
  \/ FireUrlTimer
  \/ GoToPlan
  \/ PressUndo
  \/ BrowserGoesBack
  \/ OpenLink
  \/ LeftSite

Spec == Init /\ [][Next]_vars

\* --- Safety Invariants ---

UndoRestoresPlan == restored

UndoIsNotIgnored == ~ignored

UndoStaysOnSite == at > 0

\* Once nothing is pending, reloading or sharing the address gives the plan on screen.
AddressMatchesPlan == (at > 0 /\ ~urlTimer /\ travel = "none") => hist[at] = plan

====
