import type { DesignReviewEstimate } from "./design-review-estimate.js";
import { DESIGN_REVIEW_BATCH_CHAPTERS } from "./design-review-types.js";
import { DESIGN_RUBRIC_TOKENS } from "./design-rubric.js";
import type { EstimateModel } from "./estimate.js";
import { DESIGN_BATCH_CHAPTERS, DESIGN_DEFAULT_ROUNDS } from "./types.js";

/**
 * What resolving findings of the design together will cost before it runs (#134, `StartOptions.resolve`), as an interval. The design run has the director review the
 * whole design, the Brainstormer write again, a batch at a time, the batches of the chapters the findings revise (every batch for a finding of the whole book), those
 * chapters judged again and the structure analysed again (as the design's workflow says), and the director review it again. The least is a run where one rewrite solves
 * every problem; the most, one that writes again after every review its rounds allow, with the analysis at its start and a solution for every new finding of each
 * analysis. The simulated readers read the design only after a rewrite, in the reviews the policy gives them past the first. The room of the wildcards is not counted:
 * its switch says what it adds. Pure.
 */

/** Characters of a call that are not the entries (the instructions, the profile, the canon, the brief), and of each entry a call reads at most. */
const REVIEW_FIXED_CHARS = 16_000;
const REVIEW_ENTRY_CHARS = 3_000;
const REWRITE_FIXED_CHARS = 10_000;
const REWRITE_ENTRY_CHARS = 6_000;
const JUDGE_FIXED_CHARS = 14_000;
const JUDGED_CHARS = 4_000;
const COHERENCE_FIXED_CHARS = 12_000;
const STRUCTURE_CHARS = 1_600;
const READER_FIXED_CHARS = 8_000;
const READER_ENTRY_CHARS = 1_000;
const SOLUTIONS_CHARS = 12_000;
/** Tokens of the replies: a review of the design, a chapter written again, the analysis, a reader's reaction, the solutions of a call. */
const REVIEW_REPLY_TOKENS = 2_000;
const CHAPTER_REPLY_TOKENS = 1_200;
const COHERENCE_REPLY_TOKENS = 2_400;
const READER_REPLY_TOKENS = 600;
const SOLUTIONS_REPLY_TOKENS = 1_500;

export interface FindingsResolveEstimateInput {
  /** The chapters of the design, in order, with the characters of each entry. */
  chapters: ReadonlyArray<{ number: number; chars: number }>;
  /** The chapters the findings revise that the autopilot writes again (not the author's entries); `0`, or none at all, is the whole book. */
  revise: readonly number[];
  /** The reviews of the design at most (its policy's `maxRounds`; `DESIGN_DEFAULT_ROUNDS` when it says nothing). */
  maxRounds?: number;
  /** What the design does besides the director's review (`designFlow`): the rubric, every chapter judged again, the structure analysed again. */
  rubric: boolean;
  chapterReview: boolean;
  coherence: boolean;
  /** The simulated readers that read the design (none when they do not), and in how many of its first reviews (`readerRounds`, 1 when it says nothing). */
  readers?: number;
  readerRounds?: number;
  /** The models of the director (its reviews, the chapters judged), the writer (the Brainstormer), the specialists (the analysis) and the readers: without a price there is no cost. */
  judge?: EstimateModel | null;
  writer?: EstimateModel | null;
  specialist?: EstimateModel | null;
  reader?: EstimateModel | null;
  currency?: string;
}

type Part = { calls: number; input: number; output: number; model: EstimateModel | null | undefined };

const tokens = (chars: number) => Math.ceil(chars / 4);
const whole = (value: number | undefined, fallback: number, min: number, max: number) => (value === undefined || !Number.isFinite(value) ? fallback : Math.min(max, Math.max(min, Math.floor(value))));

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

/** The chapters the Brainstormer writes again: the whole batches (of `DESIGN_BATCH_CHAPTERS`, from the first chapter) of the chapters revised, or every chapter. */
export function resolveRewrittenChapters(chapters: readonly number[], revise: readonly number[]): { batches: number; chapters: number[] } {
  const sorted = [...new Set(chapters)].sort((left, right) => left - right);
  if (!sorted.length) return { batches: 0, chapters: [] };
  const first = sorted[0];
  const batchOf = (number: number) => Math.floor((number - first) / DESIGN_BATCH_CHAPTERS);
  const everything = !revise.length || revise.some((number) => !sorted.includes(number));
  const batches = new Set(everything ? sorted.map(batchOf) : revise.map(batchOf));
  return { batches: batches.size, chapters: sorted.filter((number) => batches.has(batchOf(number))) };
}

export function estimateFindingsResolve(input: FindingsResolveEstimateInput): DesignReviewEstimate {
  const rounds = whole(input.maxRounds, DESIGN_DEFAULT_ROUNDS, 1, 10);
  const count = input.chapters.length;
  const rewritten = resolveRewrittenChapters(input.chapters.map((chapter) => chapter.number), input.revise);
  const charsOf = new Map(input.chapters.map((chapter) => [chapter.number, Math.max(0, chapter.chars)]));
  const designChars = input.chapters.reduce((sum, chapter) => sum + Math.min(REVIEW_ENTRY_CHARS, Math.max(0, chapter.chars)), 0);
  const rewrittenChars = rewritten.chapters.reduce((sum, number) => sum + Math.min(REWRITE_ENTRY_CHARS, charsOf.get(number) ?? 0), 0);
  // One pass of each: the director's review, the rewrite of the batches, the chapters judged again, the analysis, the readers, the solutions of one analysis.
  const review = { input: tokens(REVIEW_FIXED_CHARS + designChars), output: REVIEW_REPLY_TOKENS + (input.rubric ? DESIGN_RUBRIC_TOKENS : 0) };
  const rewrite = { calls: rewritten.batches, input: rewritten.batches * tokens(REWRITE_FIXED_CHARS + designChars) + tokens(rewrittenChars), output: rewritten.batches * 600 + rewritten.chapters.length * CHAPTER_REPLY_TOKENS };
  const judgedBatches = input.chapterReview ? Math.ceil(rewritten.chapters.length / DESIGN_REVIEW_BATCH_CHAPTERS) : 0;
  const judged = { calls: judgedBatches, input: judgedBatches * tokens(JUDGE_FIXED_CHARS) + (input.chapterReview ? tokens(rewritten.chapters.length * JUDGED_CHARS) : 0), output: input.chapterReview ? rewritten.chapters.length * Math.ceil(DESIGN_RUBRIC_TOKENS / 2) : 0 };
  const analysis = { input: tokens(COHERENCE_FIXED_CHARS + count * STRUCTURE_CHARS), output: COHERENCE_REPLY_TOKENS };
  const readers = whole(input.readers, 0, 0, 40);
  const readerPasses = readers ? Math.max(0, Math.min(whole(input.readerRounds, 1, 1, 10), rounds) - 1) : 0;
  const reading = { input: tokens(READER_FIXED_CHARS + count * READER_ENTRY_CHARS), output: READER_REPLY_TOKENS };
  const parts = (reviews: number, rewrites: number, analyses: number, solutions: number, readings: number): Part[] => [
    { calls: reviews, input: reviews * review.input, output: reviews * review.output, model: input.judge },
    { calls: rewrites * rewrite.calls, input: rewrites * rewrite.input, output: rewrites * rewrite.output, model: input.writer },
    { calls: rewrites * judged.calls, input: rewrites * judged.input, output: rewrites * judged.output, model: input.judge },
    { calls: analyses, input: analyses * analysis.input, output: analyses * analysis.output, model: input.specialist ?? input.judge },
    { calls: solutions, input: solutions * tokens(SOLUTIONS_CHARS), output: solutions * SOLUTIONS_REPLY_TOKENS, model: input.writer },
    { calls: readings * readers, input: readings * readers * reading.input, output: readings * readers * reading.output, model: input.reader },
  ];
  const coherence = input.coherence ? 1 : 0;
  const least = count && rewritten.batches ? parts(rounds > 1 ? 2 : 1, rounds > 1 ? 1 : 0, rounds > 1 ? coherence : 0, 0, 0) : [];
  const most = count && rewritten.batches ? parts(rounds, rounds - 1, coherence * rounds, coherence * rounds, readerPasses) : [];
  const sum = (list: readonly Part[], key: "calls" | "input" | "output") => list.reduce((total, part) => total + part[key], 0);
  const min = priced(least);
  const max = priced(most);
  const cost = !least.length ? { min: 0, max: 0 } : min !== null && max !== null ? { min, max } : null;
  return {
    calls: { min: sum(least, "calls"), max: sum(most, "calls") },
    inputTokens: { min: sum(least, "input"), max: sum(most, "input") },
    outputTokens: { min: sum(least, "output"), max: sum(most, "output") },
    cost: cost ? { ...cost, ...(input.currency ? { currency: input.currency } : {}) } : null,
  };
}
