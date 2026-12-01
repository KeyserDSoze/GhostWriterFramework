import type { BookSnapshot } from "../book/snapshot.js";
import { asArray, asRecord } from "../util/json.js";
import { isItalian } from "../util/text.js";
import { chapterReviewSignature, reviewableChapters } from "./design-flow.js";
import { isMergeVersion } from "./synopsis-merge-normalize.js";
import { REVIEW_MAX_ROUNDS, type AutopilotDesign, type AutopilotState, type DesignReviewing, type DesignReviewRewrite } from "./types.js";

/**
 * The rounds of a review on request that rewrites (#131, `DesignReviewRequest.rewrite`): a chapter judged under the target is written again (`design-review-rewrite`) and
 * judged again, until it reaches the target or it has been judged as many times as the review allows. What decides is here, and is pure: the planner asks which chapter is
 * written next, the runner whether a review cut short still has one, and the stop of the run says what came of it.
 */

/** How many times a review that rewrites judges a chapter at most when it is not told: once, then once more after it is written again. */
export const REVIEW_REWRITE_DEFAULT_ROUNDS = 2;

const wholes = (value: unknown, most: number): number[] =>
  [...new Set(asArray(value).filter((number): number is number => typeof number === "number" && Number.isInteger(number) && number >= 1 && number <= most))].sort((left, right) => left - right);

/**
 * What a review that rewrites keeps (`DesignReviewing.rewrite`), read: a target from 1 to 10 (without one it is no review that rewrites: `undefined`), its rounds (from 1 to
 * `REVIEW_MAX_ROUNDS`, else the default), the version it starts from, how many times each chapter was written again, and the author's chapters with a version that waits.
 * What is not of that shape is left out.
 */
export function readReviewRewrite(value: unknown): DesignReviewRewrite | undefined {
  const source = asRecord(value);
  const target = source.targetScore;
  if (typeof target !== "number" || !Number.isFinite(target) || target < 1 || target > 10) return undefined;
  const rounds = wholes([source.maxRounds], REVIEW_MAX_ROUNDS)[0] ?? REVIEW_REWRITE_DEFAULT_ROUNDS;
  const rewrites = Object.fromEntries(Object.entries(asRecord(source.rewrites)).filter((entry): entry is [string, number] => /^[1-9]\d*$/.test(entry[0]) && wholes([entry[1]], REVIEW_MAX_ROUNDS).length > 0));
  const proposed = wholes(source.proposed, 1_000_000);
  return {
    targetScore: target,
    maxRounds: rounds,
    ...(source.forceFinalDecision === true ? { forceFinalDecision: true } : {}),
    ...(isMergeVersion(source.from) ? { from: source.from } : {}),
    ...(Object.keys(rewrites).length ? { rewrites } : {}),
    ...(proposed.length ? { proposed } : {}),
  };
}

/**
 * How many times a chapter is written again at most: once less than the rounds asked; with a forced final decision the last of them is the
 * decisive pass (inside the rounds, never one more), and a review of one round still gets it, as a sub-phase of that round.
 */
export function allowedRewrites(rewrite: Pick<DesignReviewRewrite, "maxRounds" | "forceFinalDecision">): number {
  return rewrite.forceFinalDecision ? Math.max(1, rewrite.maxRounds - 1) : Math.max(0, rewrite.maxRounds - 1);
}

/** How many times the review judges a chapter at most: once for a review that does not rewrite. */
export function reviewRounds(reviewing: Pick<DesignReviewing, "rewrite">): number {
  const rewrite = readReviewRewrite(reviewing.rewrite);
  return rewrite ? allowedRewrites(rewrite) + 1 : 1;
}

/** The chapters the review looks at: the ones it was asked for, else every chapter of the Synopsis that is not written. */
export function reviewChapters(reviewing: Pick<DesignReviewing, "chapters">, snapshot: BookSnapshot): number[] {
  const reviewable = reviewableChapters(snapshot);
  return reviewing.chapters ? reviewable.filter((number) => reviewing.chapters!.includes(number)) : reviewable;
}

/**
 * The next chapter a review that rewrites writes again: one it judged as it is now (its signature holds) under the target, that is not the author's with a version that
 * waits for her, and that it has not written again as many times as its rounds allow. `undefined` when none: the review judges what is left, then stops.
 */
export function nextReviewRewrite(state: Pick<AutopilotState, "design">, snapshot: BookSnapshot): number | undefined {
  const design = state.design;
  const reviewing = design?.reviewing;
  const rewrite = readReviewRewrite(reviewing?.rewrite);
  if (!design || !reviewing || !rewrite) return undefined;
  return reviewChapters(reviewing, snapshot).find((number) => {
    const review = design.reviewed?.[String(number)];
    return review !== undefined && review.overall !== null && review.overall < rewrite.targetScore && review.sig === chapterReviewSignature(snapshot, number)
      && !rewrite.proposed?.includes(number) && (rewrite.rewrites?.[String(number)] ?? 0) < allowedRewrites(rewrite);
  });
}

/** Whether the chapter is about to be judged after the decisive rewrite the author forced (the last judgement of the rounds asked). */
export function finalDecisionReview(rewrite: DesignReviewRewrite | undefined, chapter: number): boolean {
  return Boolean(rewrite?.forceFinalDecision && (rewrite.rewrites?.[String(chapter)] ?? 0) >= allowedRewrites(rewrite));
}

/** What a review that rewrites did, for the words of its stop: the chapters judged, the ones at the target, the ones written again, and the versions that wait for the author. */
export function reviewOutcome(design: Pick<AutopilotDesign, "reviewed" | "reviewing">): { judged: number; reached: number; rewritten: number; proposed: number } {
  const rewrite = readReviewRewrite(design.reviewing?.rewrite);
  const target = rewrite?.targetScore ?? 10;
  const chosen = design.reviewing?.chapters;
  const reviews = Object.entries(design.reviewed ?? {}).filter(([key, review]) => review.overall !== null && (!chosen || chosen.includes(Number(key))));
  return {
    judged: reviews.length,
    reached: reviews.filter(([, review]) => review.overall! >= target).length,
    rewritten: Object.keys(rewrite?.rewrites ?? {}).length,
    proposed: rewrite?.proposed?.length ?? 0,
  };
}

/** What the run says when a review that rewrites is done. */
export function reviewRewrittenMessage(design: Pick<AutopilotDesign, "reviewed" | "reviewing" | "coherence">, language: string): string {
  const italian = isItalian(language);
  const { judged, reached, rewritten, proposed } = reviewOutcome(design);
  const target = readReviewRewrite(design.reviewing?.rewrite)?.targetScore;
  const open = design.reviewing?.chapters ? 0 : design.coherence?.findings.filter((finding) => finding.status === "open" || finding.status === "fixing").length ?? 0;
  const parts = italian
    ? [
      `${reached} ${judged === 1 ? "capitolo su 1" : `capitoli su ${judged}`} al voto ${target}`,
      rewritten ? `${rewritten === 1 ? "1 riscritto" : `${rewritten} riscritti`}` : "nessuno riscritto",
      proposed ? `${proposed === 1 ? "una versione ti aspetta" : `${proposed} versioni ti aspettano`} in Prima e dopo` : "",
      open ? `${open === 1 ? "un problema aperto" : `${open} problemi aperti`}` : "",
    ]
    : [
      `${reached} of ${judged} ${judged === 1 ? "chapter" : "chapters"} at the target ${target}`,
      rewritten ? `${rewritten} written again` : "none written again",
      proposed ? `${proposed === 1 ? "one version waits" : `${proposed} versions wait`} for you in Before and after` : "",
      open ? `${open === 1 ? "one open finding" : `${open} open findings`}` : "",
    ];
  return `${italian ? "Revisione del progetto completata" : "Review of the design done"}: ${parts.filter(Boolean).join(", ")}.`;
}
