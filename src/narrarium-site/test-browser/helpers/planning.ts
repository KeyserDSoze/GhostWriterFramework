import { acknowledgePlanningGate, pendingPlanningGate, reconcilePlanningGates, type AutopilotState } from "narrarium-engine";
import type { BrowserAutopilotRuntime } from "@/autopilot/runtime";

export const TEST_REVIEW_QUALITY = {
  version: 1 as const,
  chapter: { directorMinimum: 1 },
  book: { directorMinimum: 1 },
};

export function withAcknowledgedPlanning(input: AutopilotState, at: string): AutopilotState {
  let state = structuredClone(input);
  reconcilePlanningGates(state, at);
  let gate = pendingPlanningGate(state);
  while (gate) {
    state = acknowledgePlanningGate(state, { gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest }, at);
    gate = pendingPlanningGate(state);
  }
  return state;
}

export async function acknowledgeRuntimePlanning(runtime: BrowserAutopilotRuntime, bookId: string, state: AutopilotState): Promise<void> {
  for (const kind of ["synopsis-consolidated", "plan-approved"] as const) {
    const gate = state.planning?.gates[kind];
    if (gate?.status !== "waiting-author" || (kind === "plan-approved" && state.plan?.approved !== true)) continue;
    await runtime.acknowledgePlanningGate(bookId, {
      gate: kind,
      revision: gate.revision,
      contentDigest: gate.contentDigest,
    });
  }
}
