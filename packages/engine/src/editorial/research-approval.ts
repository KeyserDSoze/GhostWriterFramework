import type { BookStore } from "../book/store.js";
import { readEditorialRun, runStatePath, serializeEditorialRun } from "./run-store.js";
import type { EditorialRunState } from "./types.js";

/** The request is not one that waits for the author's answer (gone, already answered, or never asked of her). */
export class ResearchApprovalError extends Error {
  readonly code = "research_approval_missing";

  constructor(readonly runId: string, readonly requestId: string) {
    super(`There is no research request ${requestId} waiting for the author's answer in the editorial run ${runId}.`);
    this.name = "ResearchApprovalError";
  }
}

/**
 * The author's answer to a research the Director asked of a researcher that runs only with her authorisation (§11, §12): `approve` makes the request
 * `requested` again with her authorisation (it runs with it), `refuse` ends it `refused` (it takes no slot of the run, and the Director decides without
 * it). When no request of the run waits any more, a run that waited for her (`awaiting_human`, `research_approval`) is queued again: the next drive goes on
 * from the research. One commit that expects the run as it was read.
 */
export async function answerResearchApproval(store: BookStore, runId: string, requestId: string, answer: "approve" | "refuse", now: Date): Promise<EditorialRunState> {
  const path = runStatePath(runId);
  const file = await store.read(path);
  if (!file) throw new ResearchApprovalError(runId, requestId);
  const state = readEditorialRun(file.content, path);
  const request = state.research.find((entry) => entry.id === requestId && entry.status === "needs_approval");
  if (!request) throw new ResearchApprovalError(runId, requestId);
  const at = now.toISOString();
  const research = state.research.map((entry) => {
    if (entry.id !== requestId) return entry;
    if (answer === "approve") {
      const { problem: _problem, ...rest } = entry;
      return { ...rest, status: "requested" as const, approved: true };
    }
    return { ...entry, status: "refused" as const, problem: "The author refused to authorise its researcher.", endedAt: at };
  });
  const stillAsking = research.some((entry) => entry.status === "needs_approval");
  const next: EditorialRunState = { ...state, research, updatedAt: at, version: state.version + 1 };
  if (!stillAsking && state.status === "awaiting_human" && state.stop?.code === "research_approval") {
    next.status = "queued";
    delete next.stop;
  }
  await store.commit([{ path, content: serializeEditorialRun(next), expectedHash: file.hash }], `Editorial: research ${answer === "approve" ? "authorised" : "refused"} by the author`);
  return next;
}
