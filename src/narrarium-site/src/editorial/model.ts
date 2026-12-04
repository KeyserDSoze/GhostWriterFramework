import { EDITORIAL_PRESETS, editorialPreset, type EditorialCandidate, type EditorialDirectorDecision, type EditorialPayloadKind, type EditorialRunState, type EditorialRunStatus, type EditorialStepRecord } from "narrarium-engine";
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

/** A run not ended and not waiting for the author to resume it: the autopilot may go on with it. */
export function canContinue(state: Pick<EditorialRunState, "status">): boolean {
  return !isEditorialRunEnded(state) && !canResume(state);
}

/** A run paused, or waiting for an agent that could not be reached (D12): «Resume» goes on from the participant that was missing, with what the others did. */
export function canResume(state: Pick<EditorialRunState, "status">): boolean {
  return state.status === "paused" || state.status === "awaiting_agent";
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

/**
 * The steps of a round whose call read less than the whole material (the compact or the minimal tier of the context ladder) or was asked for less (the thinking lowered, a shorter answer), in the order they
 * were recorded: what the run view says apart, so that the author knows which contributions were made from a smaller prompt and why.
 */
export function reducedContextSteps(state: EditorialRunState, round: number): EditorialStepRecord[] {
  return (Array.isArray(state.steps) ? state.steps : []).filter((step) => step.round === round && step.status === "done" && step.context !== undefined && (step.context.tier !== "extended" || step.context.reduced));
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

/**
 * The versions the end of a run writes as drafts where the app compares them (the finalization of the engine): the prose of a written chapter, and the
 * description, the Synopsis and the designs as candidates of the Synopsis. A review, a proposal or a comparison leaves its result in the run.
 */
const DRAFTED: ReadonlySet<EditorialPayloadKind> = new Set(["prose", "resolution", "overview", "synopsis", "chapter-design", "scene-plan"]);

/** A run that ended with drafts waiting for the author: approved by the Director or proposed, with a policy that leaves the choice to the author. */
export function endedWithDrafts(state: EditorialRunState): boolean {
  if (state.status !== "completed_proposed" && state.status !== "approved") return false;
  if (state.config?.apply !== "never" && state.config?.apply !== "ask") return false;
  if (!state.proposed || !(EDITORIAL_PRESETS as readonly string[]).includes(state.config.preset)) return false;
  return DRAFTED.has(editorialPreset(state.config.preset).payload);
}

/**
 * The chapter whose page in Scripting compares the proposal a run of the Scripting left (its Scripts are always a proposal in the Scripting's own folder,
 * `editorial/candidates/script/`): a run of a Scripting preset that made a version and ended without applying it; `null` otherwise (a run that only
 * judged the Scripts made none).
 */
export function scriptingProposalChapter(state: EditorialRunState): number | null {
  if (!(EDITORIAL_PRESETS as readonly string[]).includes(state.config.preset) || editorialPreset(state.config.preset).payload !== "script") return null;
  if ((state.status !== "completed_proposed" && state.status !== "approved") || !state.proposed) return null;
  return typeof state.config.scope.chapter === "number" ? state.config.scope.chapter : null;
}

/** What reached the book, in words to come: approved by the Director (a proposal), proposed, applied, applied and verified, or nothing. */
export type EditorialBookOutcome = "approved" | "proposed" | "applied" | "verified" | "nothing";

export function bookOutcome(status: EditorialRunStatus): EditorialBookOutcome | null {
  switch (status) {
    case "approved":
      return "approved";
    case "completed_proposed":
      return "proposed";
    case "applied":
      return "applied";
    case "verified":
      return "verified";
    case "cancelled":
    case "failed":
    case "budget_exhausted":
    case "incomplete":
    case "needs_human":
      return "nothing";
    default:
      return null;
  }
}

/** The last version the run made (the final one of a round after the round's own). */
export function lastCandidate(state: EditorialRunState): EditorialCandidate | undefined {
  const made = (Array.isArray(state.candidates) ? state.candidates : []).filter((candidate) => candidate.origin !== "base");
  return [...made].sort((left, right) => left.round - right.round || Number(left.origin === "final") - Number(right.origin === "final")).pop();
}

/** The Director's score round by round: the version of the round, and the decision that closed it (the final check when there was one). */
export function scoreTrend(state: EditorialRunState): Array<{ round: number; candidate?: string; decision?: EditorialDirectorDecision }> {
  const rounds = Array.isArray(state.rounds) ? state.rounds : [];
  return roundNumbers(state).map((round) => {
    const record = rounds.find((entry) => entry.round === round);
    const decision = record?.final ?? record?.decision;
    return { round, ...(record?.candidate ? { candidate: record.candidate } : {}), ...(decision ? { decision } : {}) };
  });
}
