import { likelyTextTokens } from "../ai/budget.js";
import { DESIGN_REVIEW_BATCH_CHAPTERS } from "./design-review-types.js";
import { DESIGN_RUBRIC_TOKENS } from "./design-rubric.js";
import type { EstimateModel } from "./estimate.js";
import { DESIGN_REVIEW_REWRITE_TOOL } from "./synopsis-merge-tool.js";

/**
 * What a review of the design on request will cost before it runs (#131), as an interval: the chapters judged a few at a time (by the director's role), the structure
 * analysed once for the whole design (by the specialists' role) and, for a review that rewrites, every chapter under the target written again (by the writer's role) and
 * judged again, as many times as its rounds allow. The least is a review where every chapter reaches the target at once; the most, one where every chapter is written
 * again in every round and judged alone. Pure.
 */

/** Characters of a call that are not the entries: the instructions, the rubric, the panel, the structure of the book (a judgement); the request and the header (a rewrite). */
const JUDGE_FIXED_CHARS = 14_000;
const COHERENCE_FIXED_CHARS = 12_000;
const REWRITE_FIXED_CHARS = 6_400;
/** Characters of an entry a judgement reads at most (with its neighbours), the analysis of the structure, and a rewrite (of each of the two versions). */
const JUDGED_CHARS = 2_600 + 1_400;
const STRUCTURE_CHARS = 1_600;
const REWRITE_CHARS = 12_000;
/** Tokens of the reply of the analysis of the structure, and of a rewrite at the most. */
const COHERENCE_REPLY_TOKENS = 2_400;
const REPLY_TOKENS = 2_600;

export interface DesignReviewEstimateInput {
  /** The chapters the review judges, with the characters of each entry. */
  chapters: ReadonlyArray<{ chars: number }>;
  /** The whole design: its structure is analysed too. */
  whole: boolean;
  rewrite: boolean;
  /** How many times a chapter is judged at most (`DesignReviewRequest.review.maxRounds`; 1 without `rewrite`). */
  maxRounds: number;
  /** The models of the director's role (the judgements and the analysis) and of the writer's (the rewrites): without a price there is no cost. */
  judge?: EstimateModel | null;
  writer?: EstimateModel | null;
  currency?: string;
}

export interface DesignReviewEstimate {
  calls: { min: number; max: number };
  inputTokens: { min: number; max: number };
  outputTokens: { min: number; max: number };
  /** `null` when a model it needs has no price. */
  cost: { min: number; max: number; currency?: string } | null;
}

type Part = { calls: number; input: number; output: number; model: EstimateModel | null | undefined };

function priced(parts: readonly Part[]): number | null {
  let total = 0;
  for (const part of parts) {
    if (!part.calls) continue;
    const pricing = part.model?.pricing;
    if (!pricing || typeof pricing.inputPerMTok !== "number" || typeof pricing.outputPerMTok !== "number") return null;
    total += (part.input * pricing.inputPerMTok + part.output * pricing.outputPerMTok) / 1_000_000;
  }
  return total;
}

export function estimateDesignReview(input: DesignReviewEstimateInput): DesignReviewEstimate {
  const count = input.chapters.length;
  const rounds = input.rewrite ? Math.max(1, Math.floor(input.maxRounds)) : 1;
  const tokens = (chars: number) => Math.ceil(chars / 4);
  const judgedChars = input.chapters.reduce((sum, chapter) => sum + Math.min(JUDGED_CHARS, Math.max(0, chapter.chars)), 0);
  const batches = Math.ceil(count / DESIGN_REVIEW_BATCH_CHAPTERS);
  const judge: Part = { calls: batches, input: batches * tokens(JUDGE_FIXED_CHARS) + tokens(judgedChars), output: count * Math.ceil(DESIGN_RUBRIC_TOKENS / 2), model: input.judge };
  const coherence: Part = { calls: input.whole && count ? 1 : 0, input: input.whole && count ? tokens(COHERENCE_FIXED_CHARS + count * STRUCTURE_CHARS) : 0, output: input.whole && count ? COHERENCE_REPLY_TOKENS : 0, model: input.judge };
  // The most: every chapter written again in every round but the last, each judged again alone, with the chapters beside it.
  const again = count * (rounds - 1);
  const tool = likelyTextTokens(JSON.stringify(DESIGN_REVIEW_REWRITE_TOOL)) + 8;
  const rewriteInput = input.chapters.reduce((sum, chapter) => sum + tokens(REWRITE_FIXED_CHARS + 2 * Math.min(REWRITE_CHARS, Math.max(0, chapter.chars))) + tool, 0) * (rounds - 1);
  const rewrites: Part = { calls: again, input: rewriteInput, output: again * REPLY_TOKENS, model: input.writer };
  const rejudged: Part = { calls: again, input: again * tokens(JUDGE_FIXED_CHARS + 3 * JUDGED_CHARS), output: again * DESIGN_RUBRIC_TOKENS, model: input.judge };
  const least = [judge, coherence];
  const most = [judge, coherence, rewrites, rejudged];
  const sum = (parts: readonly Part[], key: "calls" | "input" | "output") => parts.reduce((total, part) => total + part[key], 0);
  const min = priced(least);
  const max = priced(most);
  const cost = count === 0 ? { min: 0, max: 0 } : min !== null && max !== null ? { min, max } : null;
  return {
    calls: { min: sum(least, "calls"), max: sum(most, "calls") },
    inputTokens: { min: sum(least, "input"), max: sum(most, "input") },
    outputTokens: { min: sum(least, "output"), max: sum(most, "output") },
    cost: cost ? { ...cost, ...(input.currency ? { currency: input.currency } : {}) } : null,
  };
}
