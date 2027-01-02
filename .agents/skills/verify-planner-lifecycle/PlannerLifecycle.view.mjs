export const title = "Planner solve and follow-along lifecycle";

// TLC tuples arrive as objects keyed from 1, so compare them as text.
const key = (route) => JSON.stringify(route);
const none = (tuple) => tuple[1] === "none";
const following = (v) => !none(v.follow);
const staleFollow = (v) => following(v) && key(v.follow) !== key(v.solved);
// The same conditions as SolvingIsBounded and ImprovingIsBounded.
const solvingForever = (v) => v.effectSynced && v.solveStatus === "busy" && none(v.debounce) && !(v.live && v.deadline === "fail");
const improvingForever = (v) => v.effectSynced && v.solveStatus === "done" && v.improving && !(v.live && v.deadline === "settle");

export function state(v) {
  if (v.crashed) return "Language switch lost its step";
  if (v.interrupted) return "Thrown out of the route by new prices";
  if (staleFollow(v)) return none(v.solved) ? "Follow-along stuck after error" : "Follow-along on old route";
  if (solvingForever(v)) return "Solving without a time limit";
  if (improvingForever(v)) return "Improving without a time limit";
  if (v.solveStatus === "busy") return following(v) ? "Following old route while solving" : "Solving";
  if (v.solveStatus === "done") {
    if (!none(v.better)) return "Better route waiting";
    if (v.improving) return following(v) ? "Following first route" : "First route ready";
    return following(v) ? "Following solved route" : "Route ready";
  }
  if (v.solveStatus === "error") return "Solve failed";
  return "No route";
}

export function group(v) {
  if (v.crashed) return "lostAnchor";
  if (v.interrupted) return "interrupted";
  if (staleFollow(v)) return "staleFollow";
  if (solvingForever(v) || improvingForever(v)) return "unbounded";
  if (v.solveStatus === "busy") return "busy";
  if (v.solveStatus === "error") return "error";
  if (v.solveStatus === "done") return "ready";
  return "idle";
}

export const colors = {
  idle: "purple",
  busy: "yellow",
  ready: "teal",
  error: "orange",
  unbounded: "pink",
  interrupted: "pink",
  staleFollow: "pink",
  lostAnchor: "pink",
};

const LABELS = {
  ClearPlan: "you clear the item",
  SelectPlan: "you change the plan",
  SwitchMode: "you change what to aim for, or a price",
  PricesLand: "new prices arrive by themselves",
  ApplyHeldPrices: "the prices that waited are used",
  WorkerSolved: "worker returns a route",
  WorkerDraft: "worker returns a quick first route",
  WorkerBetter: "worker returns a better route",
  WorkerKeepsDraft: "worker finds nothing better",
  WorkerDraftStarts: "worker lists half-made items for the first route",
  WorkerStarts: "worker lists half-made items",
  WorkerLateStarts: "worker lists half-made items for the last solve",
  WorkerRefined: "worker sharpens the count",
  WorkerError: "worker reports an error",
  WorkerCrashesLater: "worker crashes with a route on screen",
  SolveTimesOut: "solving takes too long",
  ImproveTimesOut: "improving takes too long",
  IdleTimesOut: "the idle worker is let go",
  ShowBetter: "the better route takes over",
  StartFollow: "you start following the route",
  StopFollow: "you stop following",
  SwitchView: "you switch the view of the route",
};

export function step(action, from, to) {
  if (action === "CrashedIdle" || action === "RemountPlanner") return null;
  if (action === "RunSolveEffect") return to.plan === "none" ? "planner clears the route" : "planner starts solving";
  if (action === "FireDebounceTimer") {
    if (!none(to.queued)) return "solver worker gets the request while still busy";
    return from.phase === "idle" && to.workerFor[1] === from.workerFor[1] && from.idleRef ? "idle solver worker solves again" : "solver worker starts";
  }
  if (action === "SwitchLocale") return to.crashed ? "you switch language [step is missing]" : null;
  return LABELS[action] ?? action;
}
