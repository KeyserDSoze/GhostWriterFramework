import { environmentSelectionPending, loadEnvironmentView, pendingPlanningGate, pilotNext, pilotProgress, type AutopilotState, type BookStore, type PilotInput, type PilotSummary } from "narrarium-engine";

/**
 * The pilot's summary for a book the engine has no summary of yet: a book with no plan and no selection (never started, or an autopilot of the older kind), where the engine's own `summary.pilot`
 * is absent. It is the engine's `pilotProgress` and `pilotNext` over the book as it is, with no plan (every stage on, the book's defaults), so the page says the same words the engine would. Loaded
 * lazily (it carries the planner): the live panel and the hub never read it. Only a browser reads it: a book kept on a personal server has the server's own summary.
 */
export async function localPilotSummary(store: BookStore, input: { state: AutopilotState | null; running: boolean; where: "browser" | "server" }): Promise<PilotSummary> {
  const { state } = input;
  const view = await loadEnvironmentView(store, {});
  const progress = pilotProgress(view, null);
  // The editorial runs of the Studio are over and nothing is left to plan: the autopilot stopped on purpose (the engine's `editorialReady`), which is the end of a stage and not a pause of the author.
  const editorialReady = Boolean(state?.editorial && !state.editorial.runs.length && !environmentSelectionPending(state.editorial.selection));
  const autopilot: PilotInput["autopilot"] = {
    status: state?.status ?? "idle",
    editorialReady,
    question: Boolean(state?.question),
    error: state?.status === "error",
    planGate: state ? pendingPlanningGate(state)?.kind ?? null : null,
    running: input.running && state?.status === "running",
    pausedBy: state?.status !== "paused" ? null : editorialReady ? "stage-end" : state.stoppedBy === "server-shutdown" ? "server" : state.limitReached ? (state.limitReached.kind === "review-rounds" ? "limit" : "budget") : "author",
  };
  return { next: pilotNext({ plan: null, progress, autopilot, where: input.where }), progress, plan: null };
}
