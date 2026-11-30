import { loadGhostwriter } from "../book/context.js";
import type { BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import type { BrainstormerProfile } from "../profiles/brainstormer.js";
import type { DirectorProfile } from "../profiles/director.js";
import type { EvaluationStyle } from "../profiles/evaluation-style.js";
import type { ReaderPersonaProfile } from "../profiles/readers.js";
import type { WildcardProfile } from "../profiles/wildcards.js";
import { authorReviewDigest, planReviewDigest } from "./author-review.js";
import { designActive } from "./state.js";
import type { ReviewParticipation, ReviewParticipant } from "./types.js";
import type { TaskDescriptor } from "./planner.js";
import type { AutopilotState } from "./types.js";

export const MAX_REVIEW_PARTICIPATION = 5000;

const DIRECTOR_TASKS = new Set(["plan-review", "design-pitch-review", "design-chapter-review", "design-coherence", "director-review", "design-complete-review", "book-corrections", "final"]);
const EVALUATION_TASKS = new Set(["plan-review", "design-pitch-review", "design-chapter-review", "design-coherence", "specialists", "director-review", "design-complete-review", "final"]);
const GHOSTWRITER_TASKS = new Set(["write", "repair", "revise"]);
const BRAINSTORMER_TASKS = new Set(["concept", "plan", "replan", "design-pitches", "design-complete", "design-finding-solutions", "synopsis-merge"]);

export interface ParticipationContext {
  store: BookStore;
  snapshot: BookSnapshot;
  director: DirectorProfile;
  brainstormer?: BrainstormerProfile | null;
  evaluationStyle?: EvaluationStyle | null;
  readers: ReaderPersonaProfile[];
  wildcards?: WildcardProfile[];
  at: string;
}

function targetOf(task: TaskDescriptor): "planning" | "chapter" | "book" {
  if (task.kind === "final" || task.kind === "book-corrections") return "book";
  if (task.chapterNumber && ["write", "repair", "revise", "reader", "wildcard-rating", "specialists", "director-review", "readers-summary"].includes(task.kind)) return "chapter";
  return "planning";
}

function chapterOf(state: AutopilotState, number: number | undefined) {
  return number ? state.plan?.chapters.find((chapter) => chapter.number === number) : undefined;
}

/** Add one actually used participant. Repeated retries merge by role/id/task into the same revision. */
export function addParticipation(state: AutopilotState, input: Omit<ReviewParticipation, "version" | "startedAt" | "updatedAt" | "participants"> & { participant: ReviewParticipant }, at: string = input.participant.at ?? "1970-01-01T00:00:00.000Z"): void {
  const savedParticipant = { ...input.participant };
  delete savedParticipant.at;
  const key = state.participation ?? [];
  let record = key.find((entry) =>
    entry.target === input.target
    && entry.chapterNumber === input.chapterNumber
    && entry.round === input.round
    && entry.contentDigest === input.contentDigest
    && entry.revision === input.revision);
  if (!record) {
    record = {
      version: 1,
      target: input.target,
      contentDigest: input.contentDigest,
      revision: input.revision,
      ...(input.round !== undefined ? { round: input.round } : {}),
      ...(input.chapterNumber !== undefined ? { chapterNumber: input.chapterNumber } : {}),
      startedAt: at,
      updatedAt: at,
      participants: [],
    };
    key.push(record);
  }
  const prior = record.participants.findIndex((participant) => participant.role === input.participant.role && participant.id === input.participant.id);
  if (prior < 0) record.participants.push(savedParticipant);
  else record.participants[prior] = { ...record.participants[prior], ...savedParticipant };
  record.updatedAt = at;
  state.participation = key.slice(-MAX_REVIEW_PARTICIPATION);
}

function participationCoordinates(state: AutopilotState, task: TaskDescriptor): Pick<ReviewParticipation, "target" | "contentDigest" | "revision" | "round" | "chapterNumber"> {
  const target = targetOf(task);
  const chapter = chapterOf(state, task.chapterNumber);
  // A chapter has one participation ledger for its current content revision. Multiple director rounds merge into it; a new outline
  // digest/review starts a new ledger without repeating the same participant for every scene or automatic retry.
  const round = undefined;
  const contentDigest = target === "planning"
    ? planReviewDigest(state.plan)
    : target === "chapter"
      ? authorReviewDigest({ number: chapter?.number, title: chapter?.title, outline: chapter?.outlineDigest ?? null }, "autopilot-participation-chapter-v1")
      : authorReviewDigest({ final: state.finalReview?.score ?? null, at: state.finalReview?.at ?? null, chapters: state.plan?.chapters.length ?? 0 }, "autopilot-participation-book-v1");
  return {
    target,
    contentDigest,
    revision: target === "planning" ? state.plan?.rounds ?? 0 : 0,
    ...(round !== undefined ? { round } : {}),
    ...(task.chapterNumber !== undefined ? { chapterNumber: task.chapterNumber } : {}),
  };
}

/** Persist the roles this successful task actually used. It does not infer that every persona participated in every task. */
export async function recordTaskParticipation(state: AutopilotState, task: TaskDescriptor, context: ParticipationContext, actual: Array<{ role: "reader" | "wildcard"; id: string; name: string; status: "participated" | "advisory" | "not-required" | "required-missing"; path?: string; rating?: number; reason?: string }> = []): Promise<void> {
  const coordinates = participationCoordinates(state, task);
  const add = (participant: ReviewParticipant) => addParticipation(state, { ...coordinates, participant }, context.at);
  const revisionOf = (path: string | undefined) => path && /^(directors|brainstormers|evaluation-styles|personas|wildcards)\//.test(path) ? context.snapshot.files.get(path) : undefined;

  if (DIRECTOR_TASKS.has(task.kind)) add({
    role: "director", id: context.director.id ?? "director:main", name: context.director.name, path: context.director.path, status: "participated", task: task.kind, at: context.at, ...(revisionOf(context.director.path) ? { revision: revisionOf(context.director.path) } : {}),
  });
  if (EVALUATION_TASKS.has(task.kind) && context.evaluationStyle) add({
    role: "evaluation-style", id: context.evaluationStyle.id ?? "evaluation-style:main", name: context.evaluationStyle.title || "Evaluation Style", path: context.evaluationStyle.path, status: "participated", task: task.kind, at: context.at, ...(revisionOf(context.evaluationStyle.path) ? { revision: revisionOf(context.evaluationStyle.path) } : {}),
  });
  if (BRAINSTORMER_TASKS.has(task.kind) && designActive(state) && context.brainstormer) add({
    role: "brainstormer", id: context.brainstormer.id ?? "brainstormer:main", name: context.brainstormer.name, path: context.brainstormer.path, status: "participated", task: task.kind, at: context.at, ...(revisionOf(context.brainstormer.path) ? { revision: revisionOf(context.brainstormer.path) } : {}),
  });
  if (GHOSTWRITER_TASKS.has(task.kind)) {
    const planned = chapterOf(state, task.chapterNumber);
    const folder = planned ? context.snapshot.chapters.find((entry) => entry.slug === planned.slug) : undefined;
    const ghostwriter = await loadGhostwriter(context.store, context.snapshot, folder);
    add({
      role: "ghostwriter",
      id: `ghostwriter:${ghostwriter?.slug ?? "engine-fallback"}`,
      name: ghostwriter?.name || "Engine fallback Ghostwriter",
      ...(ghostwriter ? { path: `ghostwriters/${ghostwriter.slug}.md`, revision: revisionOf(`ghostwriters/${ghostwriter.slug}.md`) } : {}),
      status: "participated",
      task: task.kind,
      at: context.at,
    });
  }
  if (["plan-reader", "reader", "design-complete-reader"].includes(task.kind) && task.reader) {
    const reader = context.readers.find((profile) => profile.slug === task.reader || profile.id === task.reader);
    if (reader) {
      const rating = state.review?.readerScores.find((score) => score.slug === reader.slug)?.score
        ?? state.plan?.readerReactions.find((reaction) => reaction.slug === reader.slug)?.interest;
      add({ role: "reader", id: reader.id, name: reader.name, path: reader.path, status: "participated", task: task.kind, at: context.at, ...(rating !== undefined ? { rating } : {}), ...(revisionOf(reader.path) ? { revision: revisionOf(reader.path) } : {}) });
    }
  }
  if (task.kind === "wildcard-rating" && task.reader) {
    const wildcard = context.wildcards?.find((profile) => profile.slug === task.reader || profile.id === task.reader);
    if (wildcard) {
      const rating = state.review?.wildcardScores?.find((score) => score.slug === wildcard.slug)?.rating;
      add({ role: "wildcard", id: wildcard.id, name: wildcard.name, path: wildcard.path, status: "participated", task: task.kind, at: context.at, ...(rating !== undefined ? { rating } : {}), ...(revisionOf(wildcard.path) ? { revision: revisionOf(wildcard.path) } : {}) });
    }
  }
  for (const participant of actual) {
    const profilePath = participant.path
      ?? context.wildcards?.find((entry) => entry.id === participant.id)?.path
      ?? context.readers.find((entry) => entry.id === participant.id)?.path;
    add({ ...participant, ...(profilePath ? { path: profilePath, revision: revisionOf(profilePath) } : {}), task: task.kind, at: context.at });
  }
}

export function recordMissingParticipation(state: AutopilotState, target: ReviewParticipation["target"], input: {
  contentDigest: string;
  revision: number;
  chapterNumber?: number;
  round?: number;
  role: ReviewParticipant["role"];
  id: string;
  name: string;
  task: TaskDescriptor["kind"];
  reason: string;
  at: string;
}): void {
  addParticipation(state, {
    target,
    contentDigest: input.contentDigest,
    revision: input.revision,
    chapterNumber: input.chapterNumber,
    round: input.round,
    participant: {
      role: input.role,
      id: input.id,
      name: input.name,
      status: "required-missing",
      task: input.task,
      at: input.at,
      reason: input.reason,
    },
  }, input.at);
}

/** Profile failures that stop a review are persisted as required missing, not merely logged. */
export function recordTaskParticipationProblems(state: AutopilotState, task: TaskDescriptor, problems: readonly string[], context: ParticipationContext): void {
  const coordinates = participationCoordinates(state, task);
  for (const problem of problems) {
    const role: ReviewParticipant["role"] = problem.includes("Brainstormer") ? "brainstormer"
      : problem.toLowerCase().includes("evaluation style") || problem.includes("evaluation-guidelines") || problem.includes("evaluation-styles") ? "evaluation-style"
        : problem.toLowerCase().includes("wildcard") || problem.includes("Fuori dal coro") ? "wildcard"
          : problem.toLowerCase().includes("ghostwriter") ? "ghostwriter"
            : problem.toLowerCase().includes("reader") || problem.includes("personas/") ? "reader"
              : "director";
    const id = role === "director" ? context.director.id ?? "director:main"
      : role === "brainstormer" ? context.brainstormer?.id ?? "brainstormer:main"
        : role === "evaluation-style" ? context.evaluationStyle?.id ?? "evaluation-style:main"
          : problem;
    const name = role === "director" ? context.director.name
      : role === "brainstormer" ? context.brainstormer?.name ?? "Brainstormer"
        : role === "evaluation-style" ? context.evaluationStyle?.title || "Evaluation Style"
          : problem;
    addParticipation(state, {
      ...coordinates,
      participant: { role, id, name, status: "required-missing", task: task.kind, at: context.at, reason: problem },
    }, context.at);
  }
}
