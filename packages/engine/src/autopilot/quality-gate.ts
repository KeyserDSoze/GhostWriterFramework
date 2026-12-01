import type { BookSnapshot } from "../book/snapshot.js";
import { authorReviewDigest, openQualityReview, authorReviewRequest } from "./author-review.js";
import { reviewQualityPolicy, readerGate, reviewReaderTargets, reviewWildcards, wildcardQualityParticipants, wildcardQualityTargets, type ReaderTargets } from "./review-policy.js";
import { readerStanding, type ReaderVote } from "./review-readers.js";
import type {
  AuthorReviewQualityBlocker,
  AuthorReviewRequest,
  AuthorReviewVote,
  AutopilotState,
  ChapterReview,
  PlannedChapter,
} from "./types.js";
import { recordMissingParticipation } from "./participation.js";

const tenth = (value: number): number => Math.round(value * 10) / 10;

export interface QualityParticipants {
  readers: readonly string[];
  wildcards: readonly string[];
}

export interface ChapterQualityAssessment {
  contentDigest: string;
  votes: AuthorReviewVote[];
  blockers: AuthorReviewQualityBlocker[];
  readerStanding?: ReturnType<typeof readerStanding>;
  wildcardStanding?: ReturnType<typeof readerStanding>;
}

function participantVotes(
  values: readonly { slug: string; score: number }[],
  participants: readonly string[],
  role: "reader" | "wildcard",
): AuthorReviewVote[] {
  const names = new Set(participants);
  return values.filter((vote) => !participants.length || names.has(vote.slug)).map((vote) => ({ role, participant: vote.slug, rating: tenth(vote.score) }));
}

function blockersFor(standing: ReturnType<typeof readerStanding>, participantSet: "readers" | "wildcards"): AuthorReviewQualityBlocker[] {
  return standing.blockers.map((blocker): AuthorReviewQualityBlocker => {
    if (blocker.subject === "average") return { subject: "average", participantSet, rating: blocker.vote, minimum: blocker.target };
    if (blocker.subject === "coverage") return { subject: "coverage", participantSet, received: blocker.received, required: blocker.target, missing: blocker.missing };
    return { subject: "participant", participantSet, participant: blocker.slug, rating: blocker.vote, minimum: blocker.target };
  });
}

export function chapterQualityDigest(chapter: PlannedChapter, state: Pick<AutopilotState, "review">, snapshot: Pick<BookSnapshot, "files" | "chapters">): string {
  const folder = snapshot.chapters.find((entry) => entry.slug === chapter.slug);
  const fileDigests = [
    folder?.bodyDigest ?? "",
    ...(folder?.paragraphs ?? []).map((scene) => `${scene.path}:${scene.bodyDigest ?? snapshot.files.get(scene.path) ?? ""}`),
  ];
  return authorReviewDigest({
    chapter: chapter.number,
    files: fileDigests,
    round: state.review?.round ?? 0,
    repairs: state.review?.repairs ?? 0,
  }, "autopilot-chapter-quality-v1");
}

/**
 * Pure quality assessment for the chapter under review. Existing reader scoring remains the source of votes; wildcards are a
 * separately configured voter set, never the advisory room by default.
 */
export function assessChapterQuality(state: AutopilotState, chapter: PlannedChapter, review: ChapterReview, snapshot: BookSnapshot, participants: QualityParticipants): ChapterQualityAssessment {
  const policy = reviewQualityPolicy(state, "chapter");
  const contentDigest = chapterQualityDigest(chapter, state, snapshot);
  const blockers: AuthorReviewQualityBlocker[] = [];
  const votes: AuthorReviewVote[] = [];
  if (policy?.directorMinimum !== undefined && review.score !== undefined) {
    votes.push({ role: "director", participant: "director", rating: review.score, minimum: policy.directorMinimum, sourceDigest: contentDigest });
    if (review.score < policy.directorMinimum) blockers.push({ subject: "director", participant: "director", rating: review.score, minimum: policy.directorMinimum });
  } else if (policy?.directorMinimum !== undefined) {
    blockers.push({ subject: "director", participant: "director", rating: 0, minimum: policy.directorMinimum });
  }

  const readerTargets = readerGate(state, [...participants.readers]);
  let readerVotes: ReturnType<typeof participantVotes> = [];
  let readerAssessment: ReturnType<typeof readerStanding> | undefined;
  if (readerTargets) {
    const current = review.readerScores.map((score) => ({ slug: score.slug, score: score.score }));
    const saved = [...(chapter.rounds ?? [])].reverse().find((round) => round.readerVotes && round.contentDigest === contentDigest)?.readerVotes;
    const values = current.length ? current : Object.entries(saved ?? {}).map(([slug, score]) => ({ slug, score }));
    readerVotes = participantVotes(values, participants.readers, "reader");
    votes.push(...readerVotes.map((vote) => ({ ...vote, sourceDigest: contentDigest })));
    readerAssessment = readerStanding(values, withSelectedParticipants(readerTargets, participants.readers));
    blockers.push(...blockersFor(readerAssessment, "readers"));
  } else if (policy?.readers && !participants.readers.length) {
    blockers.push({ subject: "coverage", participantSet: "readers", received: 0, required: "all", missing: ["readers-disabled-or-unavailable"] });
  }

  const wildcardIds = wildcardQualityParticipants(state, "chapter") ?? [];
  const selectedWildcards = [...participants.wildcards].filter((slug) => !wildcardIds.length || wildcardIds.some((id) => id === slug || id.endsWith(`:${slug}`)));
  const wildcardTargets = wildcardQualityTargets(state, "chapter", selectedWildcards);
  let wildcardAssessment: ReturnType<typeof readerStanding> | undefined;
  if (wildcardTargets) {
    const selected = new Set(selectedWildcards);
    const saved = [...(chapter.rounds ?? [])].reverse().find((round) => round.wildcardVotes && round.contentDigest === contentDigest)?.wildcardVotes;
    const current = (review.wildcardScores ?? []).filter((score) => selected.has(score.slug)).map((score) => ({ slug: score.slug, score: score.rating }));
    const values = current.length ? current : Object.entries(saved ?? {}).map(([slug, score]) => ({ slug, score }));
    votes.push(...participantVotes(values, selectedWildcards, "wildcard").map((vote) => ({ ...vote, sourceDigest: contentDigest })));
    wildcardAssessment = readerStanding(values, withSelectedParticipants(wildcardTargets, selectedWildcards));
    blockers.push(...blockersFor(wildcardAssessment, "wildcards"));
  } else if (policy?.wildcards && !(policy.wildcards.participants?.length || policy.wildcards.requiredParticipants?.length)) {
    blockers.push({ subject: "coverage", participantSet: "wildcards", received: 0, required: "all", missing: ["wildcards-not-selected"] });
  }
  return {
    contentDigest,
    votes,
    blockers,
    ...(readerAssessment ? { readerStanding: readerAssessment } : {}),
    ...(wildcardAssessment ? { wildcardStanding: wildcardAssessment } : {}),
  };
}

function withSelectedParticipants(targets: ReaderTargets, selected: readonly string[]): ReaderTargets {
  return { ...targets, participants: new Set(selected.length ? selected : targets.participants ?? []) };
}

/**
 * Open exactly one human request at an automatic chapter limit. A retry receives one extra automatic director round; an override
 * lets this exact assessed digest close without pretending that the unmet target was reached.
 */
export function waitForChapterQuality(state: AutopilotState, chapter: PlannedChapter, review: ChapterReview, snapshot: BookSnapshot, participants: QualityParticipants, at: string): AuthorReviewRequest | null {
  if (state.campaign?.reason === "review-target") return null;
  if (review.qualityOverride) return null;
  if (!reviewQualityPolicy(state, "chapter")) return null;
  const assessment = assessChapterQuality(state, chapter, review, snapshot, participants);
  if (!assessment.blockers.length) return null;
  const current = authorReviewRequest(state, review.qualityReviewId);
  if (current?.status === "waiting-author" && current.contentDigest === assessment.contentDigest) return current;
  const request = openQualityReview(state, {
    kind: "chapter-quality",
    contentDigest: assessment.contentDigest,
    baselineDigest: chapter.rounds?.at(-1)?.round ? `${chapter.rounds.at(-1)?.round}` : chapter.outlineDigest,
    chapterNumber: chapter.number,
    votes: assessment.votes,
    blockers: assessment.blockers,
  }, at);
  for (const blocker of assessment.blockers) {
    if (blocker.subject !== "coverage") continue;
    for (const missing of blocker.missing) recordMissingParticipation(state, "chapter", {
      contentDigest: assessment.contentDigest,
      revision: request.revision,
      chapterNumber: chapter.number,
      round: review.round,
      role: blocker.participantSet === "readers" ? "reader" : "wildcard",
      id: missing,
      name: missing,
      task: blocker.participantSet === "readers" ? "reader" : "wildcard-rating",
      reason: `Required quality participation is missing: ${blocker.received}/${blocker.required}.`,
      at,
    });
  }
  return request;
}

export function requiredWildcardParticipants(state: AutopilotState, scope: "chapter" | "book", available: readonly string[]): string[] {
  const policy = reviewQualityPolicy(state, scope)?.wildcards;
  if (!policy) return [];
  const selected = [...new Set([...(policy.participants ?? []), ...(policy.requiredParticipants ?? [])])];
  return selected.length
    ? available.filter((slug) => selected.includes(slug) || selected.some((id) => id.endsWith(`:${slug}`)))
    : available.slice(0, reviewWildcards(state).voices);
}

function lastVotes(chapters: readonly PlannedChapter[], key: "readerVotes" | "wildcardVotes"): ReaderVote[] {
  const perParticipant = new Map<string, number[]>();
  for (const chapter of chapters) {
    const votes = [...(chapter.rounds ?? [])].reverse().find((round) => round.contentDigest && round[key])?.[key];
    for (const [slug, rating] of Object.entries(votes ?? {})) perParticipant.set(slug, [...(perParticipant.get(slug) ?? []), rating]);
  }
  return [...perParticipant].map(([slug, ratings]) => ({ slug, score: tenth(ratings.reduce((sum, value) => sum + value, 0) / ratings.length) }));
}

/** The latest complete chapter ratings are reused for the whole-book quality gate. No second advisory room is invented. */
export function assessBookQuality(state: AutopilotState, participants: QualityParticipants): { contentDigest: string; votes: AuthorReviewVote[]; blockers: AuthorReviewQualityBlocker[] } {
  const policy = reviewQualityPolicy(state, "book");
  const chapters = state.plan?.chapters ?? [];
  const votes: AuthorReviewVote[] = [];
  const blockers: AuthorReviewQualityBlocker[] = [];
  if (!policy) return {
    contentDigest: authorReviewDigest({ chapters: chapters.length, final: state.finalReview?.score ?? null }, "autopilot-book-quality-v1"),
    votes,
    blockers,
  };
  if (policy?.directorMinimum !== undefined) {
    const rating = state.finalReview?.score ?? 0;
    votes.push({ role: "director", participant: "director", rating, minimum: policy.directorMinimum, sourceDigest: state.finalReview?.at ?? "unrated" });
    if (rating < policy.directorMinimum) blockers.push({ subject: "director", participant: "director", rating, minimum: policy.directorMinimum });
  }
  const effectiveReaderTargets = reviewReaderTargets(state, [...participants.readers], "book");
  if (effectiveReaderTargets) {
    const values = lastVotes(chapters, "readerVotes");
    votes.push(...participantVotes(values, participants.readers, "reader").map((vote) => ({ ...vote, sourceDigest: state.finalReview?.at ?? "unrated" })));
    blockers.push(...blockersFor(readerStanding(values, withSelectedParticipants(effectiveReaderTargets, participants.readers)), "readers"));
  } else if (policy?.readers && !participants.readers.length) {
    blockers.push({ subject: "coverage", participantSet: "readers", received: 0, required: "all", missing: ["readers-disabled-or-unavailable"] });
  }
  const wildcardIds = wildcardQualityParticipants(state, "book") ?? [];
  const selectedWildcards = [...participants.wildcards].filter((slug) => !wildcardIds.length || wildcardIds.some((id) => id === slug || id.endsWith(`:${slug}`)));
  const wildcardTargets = wildcardQualityTargets(state, "book", selectedWildcards);
  if (wildcardTargets) {
    const selected = new Set(selectedWildcards);
    const values = lastVotes(chapters, "wildcardVotes").filter((vote) => selected.has(vote.slug));
    votes.push(...participantVotes(values, selectedWildcards, "wildcard").map((vote) => ({ ...vote, sourceDigest: state.finalReview?.at ?? "unrated" })));
    blockers.push(...blockersFor(readerStanding(values, withSelectedParticipants(wildcardTargets, selectedWildcards)), "wildcards"));
  } else if (policy?.wildcards && !(policy.wildcards.participants?.length || policy.wildcards.requiredParticipants?.length)) {
    blockers.push({ subject: "coverage", participantSet: "wildcards", received: 0, required: "all", missing: ["wildcards-not-selected"] });
  }
  return {
    contentDigest: authorReviewDigest({
      chapters: chapters.map((chapter) => ({ number: chapter.number, score: chapter.score ?? null, rounds: chapter.rounds?.length ?? 0, outline: chapter.outlineDigest ?? null })),
      final: state.finalReview?.score ?? null,
      at: state.finalReview?.at ?? null,
    }, "autopilot-book-quality-v1"),
    votes,
    blockers,
  };
}

/** Convert a blocker into a short stable sentence for the persisted stop message. */
export function qualityBlockerSummary(blockers: readonly AuthorReviewQualityBlocker[]): string {
  return blockers.map((blocker) => blocker.subject === "coverage"
    ? `${blocker.participantSet}: ${blocker.received}/${blocker.required} required votes`
    : blocker.subject === "average"
      ? `${blocker.participantSet} average ${blocker.rating}/${blocker.minimum}`
      : blocker.subject === "participant"
        ? `${blocker.participantSet} participant ${blocker.participant} ${blocker.rating}/${blocker.minimum}`
        : `director ${blocker.rating}/${blocker.minimum}`).join("; ");
}
