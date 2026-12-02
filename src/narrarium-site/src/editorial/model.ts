import type { EditorialCandidate, EditorialRunState, EditorialRunStatus, EditorialStepRecord } from "narrarium-engine";
import { isEditorialRunEnded, type EditorialRunEntry } from "@/editorial/runs";
import type { EditorialVersionChoice } from "@/editorial/form";

/**
 * What the list and the detail of the editorial runs read of a run's state: how far it went, what can be done with it, and where its research is.
 * The state is the engine's, read defensively: a file written by another version may miss a part, and the interface still shows the rest.
 */

/** The rounds that were decided (the Director's decision, or the final check). */
export function roundsDone(state: EditorialRunState): number {
  return (Array.isArray(state.rounds) ? state.rounds : []).filter((round) => round.decision || round.final).length;
}

/** A run not ended and not paused: the autopilot may go on with it. */
export function canContinue(state: Pick<EditorialRunState, "status">): boolean {
  return !isEditorialRunEnded(state) && state.status !== "paused";
}

export function canResume(state: Pick<EditorialRunState, "status">): boolean {
  return state.status === "paused";
}

export function canCancel(state: Pick<EditorialRunState, "status">): boolean {
  return !isEditorialRunEnded(state);
}

/** How a status looks next to its words: a tone, never the only sign. */
export type EditorialStatusTone = "neutral" | "active" | "waiting" | "good" | "warning" | "bad";

export const STATUS_TONES: Record<EditorialRunStatus, EditorialStatusTone> = {
  queued: "waiting",
  running: "active",
  awaiting_agent: "waiting",
  awaiting_research: "waiting",
  awaiting_human: "warning",
  paused: "waiting",
  cancelled: "neutral",
  failed: "bad",
  budget_exhausted: "warning",
  incomplete: "warning",
  needs_human: "warning",
  completed_proposed: "good",
  approved: "good",
  applied: "good",
  verified: "good",
  superseded: "neutral",
};

/** The page of Deep Research for a report of the archive: its own page when it is `research/<slug>.md`, the archive otherwise. */
export function researchHref(bookId: string, report: string | undefined): { href: string; own: boolean } {
  const match = report ? /^research\/([^/]+)\.md$/.exec(report) : null;
  return match ? { href: `/app/books/${bookId}/research/${match[1]}`, own: true } : { href: `/app/books/${bookId}/research`, own: false };
}

/** The rounds the detail shows: every round something happened in (a decision, a version, a step, a research). */
export function roundNumbers(state: EditorialRunState): number[] {
  const numbers = new Set<number>();
  for (const round of Array.isArray(state.rounds) ? state.rounds : []) numbers.add(round.round);
  for (const step of Array.isArray(state.steps) ? state.steps : []) numbers.add(step.round);
  for (const request of Array.isArray(state.research) ? state.research : []) numbers.add(request.round);
  for (const candidate of Array.isArray(state.candidates) ? state.candidates : []) if (candidate.round > 0) numbers.add(candidate.round);
  return [...numbers].filter((round) => Number.isSafeInteger(round) && round > 0).sort((left, right) => left - right);
}

/** The steps of a round that were skipped or failed, in the order they were recorded. */
export function unfinishedSteps(state: EditorialRunState, round: number): EditorialStepRecord[] {
  return (Array.isArray(state.steps) ? state.steps : []).filter((step) => step.round === round && step.status !== "done");
}

/** The versions a round made (the version of the round, and the final one when the round has it). */
export function roundCandidates(state: EditorialRunState, round: number): EditorialCandidate[] {
  return (Array.isArray(state.candidates) ? state.candidates : []).filter((candidate) => candidate.round === round && candidate.origin !== "base");
}

/** The versions made by the runs of the book that a comparison may take, named by the run, on the part each was made for. */
export function comparisonVersions(entries: readonly EditorialRunEntry[], label: (state: EditorialRunState, candidate: EditorialCandidate) => string): EditorialVersionChoice[] {
  return entries.flatMap((entry) => {
    const state = entry.state;
    if (!state || !Array.isArray(state.candidates) || !state.config?.scope?.ref) return [];
    return state.candidates
      .filter((candidate) => candidate.origin !== "base")
      .map((candidate) => ({ id: `run:${state.config.runId}/candidate:${candidate.id}`, label: label(state, candidate), scopeRef: state.config.scope.ref }));
  });
}
