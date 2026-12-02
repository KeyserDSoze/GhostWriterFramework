import { answerResearchApproval, type EditorialRunState } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The author's answer, from the Studio, to a research the Director asked of a researcher that runs only with her authorisation (§11, §12): written in the
 * run's own file of the working copy (the engine's `answerResearchApproval`, expecting the run as it was read). Authorised, the request runs with her
 * authorisation; refused, it ends refused and frees its slot. Either way the run is queued again, and the Studio asks the autopilot to go on with it.
 */
export function answerResearchRequest(input: { book: BookEntry; branch: string; runId: string; requestId: string; answer: "approve" | "refuse" }): Promise<EditorialRunState> {
  return answerResearchApproval(createBrowserBookStore(input.book, input.branch), input.runId, input.requestId, input.answer, new Date());
}
