import { asArray, asInteger, asRecord, asString } from "../util/json.js";
import { randomId } from "../util/hash.js";
import type {
  AcknowledgePlanningGateInput,
  AuthorReviewActor,
  AuthorReviewDecision,
  AuthorReviewKind,
  AuthorReviewQualityBlocker,
  AuthorReviewReference,
  AuthorReviewRequest,
  AuthorReviewStatus,
  AuthorReviewVote,
  AutopilotPlan,
  AutopilotPlanning,
  AutopilotState,
  ContinueQualityReviewInput,
  PlanningGate,
  PlanningGateKind,
  ReviewPolicy,
} from "./types.js";

export const MAX_AUTHOR_REVIEW_REQUESTS = 50;
export const AUTHOR_REVIEW_PROMPT_CHARACTERS = 4000;
export const AUTHOR_REVIEW_NOTE_CHARACTERS = 2000;

const reviewText = (value: unknown, max: number): string => asString(value).slice(0, max);

export class AuthorReviewTransitionError extends Error {
  constructor(readonly code: "review_not_found" | "review_changed" | "review_not_waiting" | "planning_gate_not_found" | "participant_retry_unsupported" | "invalid_transition", message: string) {
    super(message);
    this.name = "AuthorReviewTransitionError";
  }
}

const REVIEW_STATUSES: readonly AuthorReviewStatus[] = ["waiting-author", "acknowledged", "overridden", "retrying", "superseded"];
const REVIEW_KINDS: readonly AuthorReviewKind[] = ["synopsis-consolidated", "plan-approved", "chapter-quality", "book-quality"];

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return allowed.includes(text as T) ? text as T : undefined;
}

/** A short deterministic token for versioned review contracts. It is a content token, not a cryptographic signature. */
export function authorReviewDigest(value: unknown, namespace: string): string {
  const text = JSON.stringify([namespace, value]) ?? namespace;
  let left = 0x811c9dc5;
  let right = 0x9747b28c;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193) >>> 0;
    right = Math.imul(right ^ code, 0x5bd1e995) >>> 0;
  }
  return `${left.toString(16).padStart(8, "0")}${right.toString(16).padStart(8, "0")}`;
}

/** Only content that the author approves as the plan participates; writing progress and scene files do not invalidate the gate. */
export function planReviewDigest(plan: AutopilotPlan | null): string {
  return authorReviewDigest((plan?.chapters ?? []).map((chapter) => ({
    number: chapter.number,
    title: chapter.title,
    slug: chapter.slug,
    goal: chapter.goal,
    pov: chapter.pov,
    keyEvents: chapter.keyEvents,
    reveals: chapter.reveals,
    ghostwriter: chapter.ghostwriter ?? null,
    outlineDigest: chapter.outlineDigest ?? null,
  })), "autopilot-plan-v1");
}

/** The consolidated Synopsis is the chapter content of the approved plan, under a digest of its own (its gate is not the plan's). */
export function synopsisReviewDigest(state: Pick<AutopilotState, "plan">): string {
  return authorReviewDigest({ plan: planReviewDigest(state.plan) }, "autopilot-synopsis-v1");
}

function normalizeReference(value: unknown): AuthorReviewReference {
  const source = asRecord(value);
  return {
    kind: oneOf(source.kind, ["state", "plan", "synopsis", "chapter", "book", "custom"] as const) ?? "custom",
    ...(asString(source.ref) ? { ref: asString(source.ref) } : {}),
    digest: asString(source.digest),
    ...(Number.isSafeInteger(source.stateVersion) && Number(source.stateVersion) >= 0 ? { stateVersion: Number(source.stateVersion) } : {}),
    ...(Number.isSafeInteger(source.revision) && Number(source.revision) >= 0 ? { revision: Number(source.revision) } : {}),
  };
}

function normalizeActor(value: unknown): AuthorReviewActor | undefined {
  const source = asRecord(value);
  const id = reviewText(source.id, 160);
  const name = reviewText(source.name, 160);
  return id || name ? { ...(id ? { id } : {}), ...(name ? { name } : {}) } : undefined;
}

function normalizeDecision(value: unknown): AuthorReviewDecision | undefined {
  const source = asRecord(value);
  const action = oneOf(source.action, ["acknowledge", "retry", "override"] as const);
  const at = asString(source.at);
  if (!action || !at) return undefined;
  const actor = normalizeActor(source.actor);
  const note = reviewText(source.note, AUTHOR_REVIEW_NOTE_CHARACTERS);
  const customPrompt = reviewText(source.customPrompt, AUTHOR_REVIEW_PROMPT_CHARACTERS);
  return { action, at, by: "author", ...(actor ? { actor } : {}), ...(note ? { note } : {}), ...(customPrompt ? { customPrompt } : {}) };
}

function normalizeVote(value: unknown): AuthorReviewVote | null {
  const source = asRecord(value);
  const role = oneOf(source.role, ["director", "reader", "wildcard"] as const);
  const participant = asString(source.participant);
  const rating = typeof source.rating === "number" && Number.isFinite(source.rating) ? Math.round(Math.max(0, Math.min(10, source.rating)) * 10) / 10 : undefined;
  if (!role || !participant || rating === undefined) return null;
  const minimum = typeof source.minimum === "number" && Number.isFinite(source.minimum) ? Math.round(Math.max(0, Math.min(10, source.minimum)) * 10) / 10 : undefined;
  const name = asString(source.name);
  const sourceDigest = asString(source.sourceDigest);
  return { role, participant, rating, ...(minimum !== undefined ? { minimum } : {}), ...(name ? { name } : {}), ...(sourceDigest ? { sourceDigest } : {}) };
}

function normalizeBlocker(value: unknown): AuthorReviewQualityBlocker | null {
  const source = asRecord(value);
  const subject = source.subject;
  const participantSet = oneOf(source.participantSet, ["readers", "wildcards"] as const);
  const rating = typeof source.rating === "number" && Number.isFinite(source.rating) ? Number(source.rating) : undefined;
  const minimum = typeof source.minimum === "number" && Number.isFinite(source.minimum) ? Number(source.minimum) : undefined;
  if (subject === "director" && rating !== undefined && minimum !== undefined) return { subject, participant: "director", rating, minimum };
  if (subject === "average" && participantSet && rating !== undefined && minimum !== undefined) return { subject, participantSet, rating, minimum };
  if (subject === "participant" && participantSet && asString(source.participant) && rating !== undefined && minimum !== undefined) return { subject, participantSet, participant: asString(source.participant), rating, minimum };
  if (subject === "coverage" && participantSet) {
    const required = source.required === "all" ? "all" : asInteger(source.required, 0, 0, 100);
    return { subject, participantSet, received: asInteger(source.received, 0, 0, 100), required, missing: asArray(source.missing).map((entry) => asString(entry)).filter(Boolean).slice(0, 100) };
  }
  return null;
}

export function normalizeAuthorReviewRequests(value: unknown): AuthorReviewRequest[] {
  return asArray(value).map((entry) => {
    const source = asRecord(entry);
    const id = asString(source.id);
    const kind = oneOf(source.kind, REVIEW_KINDS);
    const status = oneOf(source.status, REVIEW_STATUSES);
    if (!id || !kind || !status) return null;
    const contentDigest = asString(source.contentDigest);
    if (!contentDigest) return null;
    const requestedAt = asString(source.requestedAt);
    const updatedAt = asString(source.updatedAt) || requestedAt;
    const votes = asArray(source.votes).map(normalizeVote).filter((vote): vote is AuthorReviewVote => Boolean(vote));
    const blockers = asArray(source.blockers).map(normalizeBlocker).filter((blocker): blocker is AuthorReviewQualityBlocker => Boolean(blocker));
    const decision = normalizeDecision(source.decision);
    const customPrompt = reviewText(source.customPrompt, AUTHOR_REVIEW_PROMPT_CHARACTERS);
    const chapterNumber = asInteger(source.chapterNumber, 0, 0, 100_000);
    return {
      version: 1 as const,
      id,
      kind,
      status,
      revision: asInteger(source.revision, 1, 1, 1_000_000),
      contentDigest,
      requestedAt,
      updatedAt,
      baseline: normalizeReference(source.baseline),
      proposal: normalizeReference(source.proposal),
      ...(customPrompt ? { customPrompt } : {}),
      ...(chapterNumber ? { chapterNumber } : {}),
      ...(votes.length ? { votes } : {}),
      ...(blockers.length ? { blockers } : {}),
      ...(decision ? { decision } : {}),
    };
  }).filter((request): request is AuthorReviewRequest => Boolean(request)).slice(-MAX_AUTHOR_REVIEW_REQUESTS);
}

function normalizeGate(value: unknown, kind: PlanningGateKind, requests: readonly AuthorReviewRequest[]): PlanningGate | null {
  const source = asRecord(value);
  const reviewRequestId = asString(source.reviewRequestId);
  const request = requests.find((entry) => entry.id === reviewRequestId && entry.kind === kind);
  const contentDigest = asString(source.contentDigest);
  if (!request || !contentDigest) return null;
  const status = oneOf(source.status, ["waiting-author", "acknowledged"] as const);
  if (!status) return null;
  const acknowledgement = normalizeDecision(source.acknowledgement);
  return {
    version: 1,
    kind,
    status,
    revision: asInteger(source.revision, request.revision, 1, 1_000_000),
    contentDigest,
    reviewRequestId,
    requestedAt: asString(source.requestedAt) || request.requestedAt,
    ...(status === "acknowledged" && acknowledgement?.action === "acknowledge" ? { acknowledgement: { ...acknowledgement, action: "acknowledge" as const } } : {}),
  };
}

export function normalizePlanningState(value: unknown, requests: AuthorReviewRequest[]): AutopilotPlanning | undefined {
  const source = asRecord(value);
  if (Number(source.version) !== 1 && Object.keys(source).length === 0) return undefined;
  const gates: AutopilotPlanning["gates"] = {};
  for (const kind of ["synopsis-consolidated", "plan-approved"] as const) {
    const gate = normalizeGate(source.gates && (source.gates as Record<string, unknown>)[kind], kind, requests);
    if (gate) gates[kind] = gate;
  }
  return Object.keys(gates).length ? { version: 1, gates } : undefined;
}

/** The request attached to a planning/quality gate, or `undefined` when the gate was removed by normalization. */
export function authorReviewRequest(state: Pick<AutopilotState, "reviewRequests">, id: string | null | undefined): AuthorReviewRequest | undefined {
  return id ? state.reviewRequests?.find((request) => request.id === id) : undefined;
}

/** Planning is ordered: a gate only waits once its current proposal is ready (both are, once the plan is approved), never while the plan is being remade. */
export function pendingPlanningGate(state: Pick<AutopilotState, "planning" | "plan">): PlanningGate | undefined {
  if (state.plan?.approved !== true) return undefined;
  for (const kind of ["synopsis-consolidated", "plan-approved"] as const) {
    const gate = state.planning?.gates[kind];
    if (gate?.status === "waiting-author") return gate;
  }
  return undefined;
}

/** The note an acknowledgement made by the consolidation of the Synopsis carries. */
export const CONSOLIDATED_SYNOPSIS_NOTE = "Acknowledged by the author's consolidation of every entry of the Synopsis in Design (editorial/consolidation/design.yml).";

/**
 * The `synopsis-consolidated` gate is satisfied by the author's consolidation of the Synopsis in Design (D15): when every chapter of the approved
 * plan follows an entry (`outlineDigest`) and `consolidated` (chapter number → the fingerprint the author consolidated, current) holds that very
 * fingerprint, the gate that waits is acknowledged in the author's name, as an explicit acknowledgement would be, without touching the status of the
 * run. Mutates the state; returns the gate it acknowledged (`undefined`: the consolidation does not cover the plan, or no gate waits).
 */
export function acknowledgeConsolidatedSynopsis(state: AutopilotState, consolidated: ReadonlyMap<number, string>, at: string): PlanningGate | undefined {
  const gate = state.planning?.gates["synopsis-consolidated"];
  const chapters = state.plan?.approved === true ? state.plan.chapters : [];
  if (gate?.status !== "waiting-author" || !chapters.length) return undefined;
  if (!chapters.every((chapter) => chapter.outlineDigest && consolidated.get(chapter.number) === chapter.outlineDigest)) return undefined;
  const request = authorReviewRequest(state, gate.reviewRequestId);
  if (!request || request.status !== "waiting-author") return undefined;
  const decision: AuthorReviewDecision & { action: "acknowledge" } = { action: "acknowledge", at, by: "author", note: CONSOLIDATED_SYNOPSIS_NOTE };
  request.status = "acknowledged";
  request.updatedAt = at;
  request.decision = decision;
  gate.status = "acknowledged";
  gate.acknowledgement = decision;
  return gate;
}

function reference(kind: AuthorReviewReference["kind"], digest: string, ref?: string, stateVersion?: number): AuthorReviewReference {
  return { kind, ...(ref ? { ref } : {}), digest, ...(stateVersion !== undefined ? { stateVersion } : {}) };
}

export function openPlanningGate(
  state: AutopilotState,
  kind: PlanningGateKind,
  at: string,
  input: { contentDigest?: string; baselineDigest?: string; customPrompt?: string; baselineRef?: string; proposalRef?: string; requestId?: string } = {},
): PlanningGate {
  const contentDigest = input.contentDigest ?? (kind === "plan-approved" ? planReviewDigest(state.plan) : synopsisReviewDigest(state));
  const previous = state.planning?.gates[kind];
  if (previous?.contentDigest === contentDigest) return previous;
  if (previous) {
    const request = authorReviewRequest(state, previous.reviewRequestId);
    if (request?.status === "waiting-author") {
      request.status = "superseded";
      request.updatedAt = at;
    }
  }
  const revision = (previous?.revision ?? 0) + 1;
  const baselineDigest = input.baselineDigest ?? previous?.contentDigest ?? authorReviewDigest(null, `${kind}-baseline-v1`);
  const id = input.requestId ?? randomId("review");
  const request: AuthorReviewRequest = {
    version: 1,
    id,
    kind,
    status: "waiting-author",
    revision,
    contentDigest,
    requestedAt: at,
    updatedAt: at,
    baseline: kind === "plan-approved"
      ? reference("plan", baselineDigest, input.baselineRef ?? (previous ? "autopilot/plan.md" : "outline/book.md"), state.version)
      : reference("synopsis", baselineDigest, input.baselineRef, state.version),
    proposal: kind === "plan-approved"
      ? reference("plan", contentDigest, input.proposalRef ?? "autopilot/plan.md", state.version)
      : reference("synopsis", contentDigest, input.proposalRef ?? "outline/", state.version),
    ...(input.customPrompt ? { customPrompt: input.customPrompt.slice(0, AUTHOR_REVIEW_PROMPT_CHARACTERS) } : {}),
  };
  state.reviewRequests = [...(state.reviewRequests ?? []), request].slice(-MAX_AUTHOR_REVIEW_REQUESTS);
  const gate: PlanningGate = { version: 1, kind, status: "waiting-author", revision, contentDigest, reviewRequestId: id, requestedAt: at };
  state.planning = { version: 1, gates: { ...(state.planning?.gates ?? {}), [kind]: gate } };
  return gate;
}

function changedReview(expectedRevision: number, expectedDigest: string, actual: { revision: number; contentDigest: string }): void {
  if (actual.revision !== expectedRevision || actual.contentDigest !== expectedDigest) {
    throw new AuthorReviewTransitionError("review_changed", `The review changed: expected revision ${expectedRevision} / ${expectedDigest}, now ${actual.revision} / ${actual.contentDigest}. Review the new version first.`);
  }
}

export function acknowledgePlanningGate(state: AutopilotState, input: AcknowledgePlanningGateInput, at: string): AutopilotState {
  const next = structuredClone(state);
  const gate = next.planning?.gates[input.gate];
  if (!gate) throw new AuthorReviewTransitionError("planning_gate_not_found", `There is no ${input.gate} planning gate to acknowledge.`);
  changedReview(input.revision, input.contentDigest, gate);
  if (gate.status !== "waiting-author") throw new AuthorReviewTransitionError("review_not_waiting", `The ${input.gate} planning gate is already acknowledged.`);
  const request = authorReviewRequest(next, gate.reviewRequestId);
  if (!request || request.status !== "waiting-author") throw new AuthorReviewTransitionError("review_changed", "The review request for this planning gate is no longer waiting.");
  const decision: AuthorReviewDecision & { action: "acknowledge" } = {
    action: "acknowledge",
    at,
    by: "author",
    ...(normalizeActor(input.actor) ? { actor: normalizeActor(input.actor) } : {}),
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, AUTHOR_REVIEW_NOTE_CHARACTERS) } : {}),
    ...(input.customPrompt?.trim() ? { customPrompt: input.customPrompt.trim().slice(0, AUTHOR_REVIEW_PROMPT_CHARACTERS) } : {}),
  };
  if (decision.customPrompt) request.customPrompt = decision.customPrompt;
  request.status = "acknowledged";
  request.updatedAt = at;
  request.decision = decision;
  gate.status = "acknowledged";
  gate.acknowledgement = decision;
  next.status = "paused";
  next.message = null;
  next.lastError = null;
  return next;
}

/** Keep a stored gate aligned with plan-content edits; a changed digest is a new human revision and never inherits acknowledgement. */
export function reconcilePlanningDigest(state: AutopilotState, kind: PlanningGateKind, at: string): PlanningGate | undefined {
  const gate = state.planning?.gates[kind];
  if (!gate) return undefined;
  const digest = kind === "plan-approved" ? planReviewDigest(state.plan) : synopsisReviewDigest(state);
  return gate.contentDigest === digest ? gate : openPlanningGate(state, kind, at, { contentDigest: digest });
}

/** Every approved plan crosses the same two author checkpoints, the consolidated Synopsis first, even when it was imported. */
export function reconcilePlanningGates(state: AutopilotState, at: string): void {
  if (!state.plan?.approved) return;
  reconcilePlanningDigest(state, "synopsis-consolidated", at) ?? openPlanningGate(state, "synopsis-consolidated", at);
  reconcilePlanningDigest(state, "plan-approved", at) ?? openPlanningGate(state, "plan-approved", at);
}

export function recordAuthorReviewRequest(state: AutopilotState, request: AuthorReviewRequest): void {
  const others = (state.reviewRequests ?? []).filter((entry) => entry.id !== request.id);
  state.reviewRequests = [...others, request].slice(-MAX_AUTHOR_REVIEW_REQUESTS);
}

export interface OpenQualityReviewInput {
  kind: "chapter-quality" | "book-quality";
  contentDigest: string;
  baselineDigest?: string;
  chapterNumber?: number;
  votes: AuthorReviewVote[];
  blockers: AuthorReviewQualityBlocker[];
  customPrompt?: string;
}

/** Open (or refresh) the one human quality decision for a chapter/book revision. */
export function openQualityReview(state: AutopilotState, input: OpenQualityReviewInput, at: string): AuthorReviewRequest {
  const currentId = input.kind === "book-quality" ? state.bookQualityReviewId : state.review?.qualityReviewId;
  const current = authorReviewRequest(state, currentId);
  if (current?.status === "waiting-author" && current.contentDigest === input.contentDigest && current.chapterNumber === input.chapterNumber) return current;
  if (current?.status === "waiting-author") {
    current.status = "superseded";
    current.updatedAt = at;
  }
  const previous = [...(state.reviewRequests ?? [])].filter((request) => request.kind === input.kind && request.chapterNumber === input.chapterNumber).at(-1);
  const request: AuthorReviewRequest = {
    version: 1,
    id: randomId("review"),
    kind: input.kind,
    status: "waiting-author",
    revision: (previous?.revision ?? 0) + 1,
    contentDigest: input.contentDigest,
    requestedAt: at,
    updatedAt: at,
    baseline: {
      kind: input.kind === "chapter-quality" ? "chapter" : "book",
      ref: input.kind === "chapter-quality" ? `chapter:${input.chapterNumber}` : "evaluations/director/book.md",
      digest: input.baselineDigest ?? input.contentDigest,
      stateVersion: state.version,
    },
    proposal: {
      kind: input.kind === "chapter-quality" ? "chapter" : "book",
      ref: input.kind === "chapter-quality" ? `chapter:${input.chapterNumber}` : "evaluations/director/book.md",
      digest: input.contentDigest,
      stateVersion: state.version,
    },
    ...(input.chapterNumber ? { chapterNumber: input.chapterNumber } : {}),
    ...(input.customPrompt?.trim() ? { customPrompt: input.customPrompt.trim().slice(0, AUTHOR_REVIEW_PROMPT_CHARACTERS) } : {}),
    ...(input.votes.length ? { votes: input.votes } : {}),
    ...(input.blockers.length ? { blockers: input.blockers } : {}),
  };
  recordAuthorReviewRequest(state, request);
  if (input.kind === "book-quality") state.bookQualityReviewId = request.id;
  else if (state.review) state.review.qualityReviewId = request.id;
  return request;
}

/** The custom prompt from the latest explicit retry, scoped to one chapter or the whole book. */
export function qualityRetryPrompt(state: Pick<AutopilotState, "reviewRequests">, kind: "chapter-quality" | "book-quality", chapterNumber?: number): string | undefined {
  const request = [...(state.reviewRequests ?? [])].reverse().find((entry) => entry.kind === kind && entry.chapterNumber === chapterNumber && entry.decision?.action === "retry");
  return request?.decision?.customPrompt ?? request?.customPrompt;
}

/** The latest acknowledged planning instruction is binding context for the writing and review stages that follow the gate. */
export function planningReviewPrompt(state: Pick<AutopilotState, "reviewRequests">): string | undefined {
  const request = [...(state.reviewRequests ?? [])].reverse()
    .find((entry) => (entry.kind === "synopsis-consolidated" || entry.kind === "plan-approved") && entry.status === "acknowledged" && (entry.decision?.customPrompt || entry.customPrompt))
  return request?.decision?.customPrompt ?? request?.customPrompt;
}

export function continueQualityReview(state: AutopilotState, input: ContinueQualityReviewInput, at: string): AutopilotState {
  const next = structuredClone(state);
  const request = authorReviewRequest(next, input.requestId);
  if (!request || (request.kind !== "chapter-quality" && request.kind !== "book-quality")) {
    throw new AuthorReviewTransitionError("review_not_found", `No quality review ${input.requestId} is waiting.`);
  }
  changedReview(input.revision, input.contentDigest, request);
  if (request.status !== "waiting-author") throw new AuthorReviewTransitionError("review_not_waiting", `Quality review ${input.requestId} is not waiting for the author.`);
  request.status = input.action === "retry" ? "retrying" : "overridden";
  request.updatedAt = at;
  request.decision = {
    action: input.action,
    at,
    by: "author",
    ...(normalizeActor(input.actor) ? { actor: normalizeActor(input.actor) } : {}),
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, AUTHOR_REVIEW_NOTE_CHARACTERS) } : {}),
    ...(input.customPrompt?.trim() ? { customPrompt: input.customPrompt.trim().slice(0, AUTHOR_REVIEW_PROMPT_CHARACTERS) } : {}),
  };
  if (input.customPrompt?.trim()) request.customPrompt = input.customPrompt.trim().slice(0, AUTHOR_REVIEW_PROMPT_CHARACTERS);
  if (request.kind === "chapter-quality") {
    const review = next.review;
    if (!review || review.chapterNumber !== request.chapterNumber || review.qualityReviewId !== request.id) {
      throw new AuthorReviewTransitionError("review_changed", "The chapter under review changed after the request was made.");
    }
    delete review.qualityReviewId;
    if (input.action === "override") {
      review.qualityOverride = { requestId: request.id, at };
      delete review.gateStop;
      delete review.wildcardGateStop;
    } else {
      review.extraRounds = (review.extraRounds ?? 0) + 1;
      delete review.gateStop;
      delete review.wildcardGateStop;
      delete review.qualityOverride;
      review.reads = [];
      review.wildcardReads = [];
      if (request.blockers?.some((blocker) => blocker.subject === "coverage" && blocker.participantSet === "readers" || blocker.subject !== "coverage" && "participantSet" in blocker && blocker.participantSet === "readers")) {
        review.readerScores = [];
        review.readersSummaryDone = false;
        delete review.readText;
        delete review.readRecorded;
      }
      if (request.blockers?.some((blocker) => "participantSet" in blocker && blocker.participantSet === "wildcards")) {
        review.wildcardScores = [];
        delete review.wildcardReadText;
        review.wildcardsPending = [];
      }
    }
  } else {
    if (next.bookQualityReviewId !== request.id) throw new AuthorReviewTransitionError("review_changed", "The book review changed after the request was made.");
    if (input.action === "retry" && request.blockers?.some((blocker) => blocker.subject !== "director")) {
      throw new AuthorReviewTransitionError("participant_retry_unsupported", "A whole-book retry cannot recompute reader or wildcard votes. Re-review the affected chapters, or record an explicit author override.");
    }
    delete next.bookQualityReviewId;
    if (input.action === "override") {
      next.finalDone = true;
      next.status = "completed";
    }
    else {
      next.finalDone = false;
      delete next.finalReview;
    }
  }
  if (next.status !== "completed") next.status = "paused";
  next.message = null;
  next.lastError = null;
  return next;
}

/** Explicit targets use human waiting at the automatic limit; the untouched legacy director defaults do not. */
export function hasStrictQualityPolicy(policy: ReviewPolicy | undefined, scope: "chapter" | "book" = "chapter"): boolean {
  if (policy?.quality?.[scope] && Object.keys(policy.quality[scope] ?? {}).length) return true;
  return scope === "chapter" && Boolean(policy?.targetScore !== undefined || policy?.readersTarget !== undefined || policy?.readerTargets);
}
