export const title = "Planner solve and follow-along lifecycle";

const staleFollow = (v) => v.followPlan !== "none" && (v.followPlan !== v.solvedPlan || v.followKind !== v.solvedKind);

export function state(v) {
  if (v.crashed) return "Language switch lost its step";
  if (staleFollow(v)) {
    return v.solvedPlan === "none"
      ? "Follow-along stuck after error"
      : "Follow-along on old route";
  }
  if (v.workerState === "debouncing" || v.workerState === "running") {
    return v.followPlan !== "none" ? "Following old route while solving" : "Solving";
  }
  if (v.solveStatus === "done") {
    if (v.betterPlan !== "none") return "Better route waiting";
    if (v.workerState === "improving") return v.followPlan !== "none" ? "Following first route" : "First route ready";
    return v.followPlan !== "none" ? "Following solved route" : "Route ready";
  }
  if (v.solveStatus === "error") return "Solve failed";
  return "No route";
}

export function group(v) {
  if (v.crashed) return "lostAnchor";
  if (staleFollow(v)) return "staleFollow";
  if (v.workerState === "debouncing" || v.workerState === "running") return "busy";
  if (v.solveStatus === "error") return "error";
  if (v.solveStatus === "done") return "ready";
  return "idle";
}

export const colors = {
  idle: "purple",
  busy: "yellow",
  ready: "teal",
  error: "orange",
  staleFollow: "pink",
  lostAnchor: "pink",
};

export function step(action, from, to) {
  if (action === "CrashedIdle") return null;
  if (action === "RemountPlanner") return null;
  if (action === "ClearPlan") return "you clear the item";
  if (action === "SelectPlanA" || action === "SelectPlanB") return "you change the plan";
  if (action === "RunSolveEffect") {
    return to.plan === "none" ? "planner clears the route" : "planner starts solving";
  }
  if (action === "FireDebounceTimer") return "solver worker starts";
  if (action === "WorkerSolved") return "worker returns a route";
  if (action === "WorkerDraft") return "worker returns a quick first route";
  if (action === "WorkerBetter") return "worker returns a better route";
  if (action === "WorkerKeepsDraft") return "worker finds nothing better";
  if (action === "ImproveTimesOut") return "improving takes too long";
  if (action === "ShowBetter") return "the better route takes over";
  if (action === "WorkerError") return "worker reports an error";
  if (action === "SolveTimesOut") return "solving takes over 30 seconds";
  if (action === "StartFollow") return "you enter follow-along mode";
  if (action === "StopFollow") return "you exit follow-along mode";
  if (action === "SwitchLocale") {
    return to.crashed ? "you switch language [step is missing]" : null;
  }
  return action;
}
