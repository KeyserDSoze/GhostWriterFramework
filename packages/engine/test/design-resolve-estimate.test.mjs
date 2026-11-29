import test from "node:test";
import assert from "node:assert/strict";
import { DESIGN_BATCH_CHAPTERS, estimateFindingsResolve, resolveRewrittenChapters } from "../dist/index.js";

// #134, Phase 2: what resolving findings of the design together costs before it runs. The Brainstormer writes again whole batches of the design, the director reviews
// the whole design before and after, the chapters written again are judged again and the structure analysed again as the workflow says; the most is a run that writes
// again in every review its rounds allow.

const priced = (input, output) => ({ model: "m", pricing: { inputPerMTok: input, outputPerMTok: output } });
const chapters = (count, chars = 2_000) => Array.from({ length: count }, (_, index) => ({ number: index + 1, chars }));
const base = { chapters: chapters(12), revise: [2, 5], rubric: true, chapterReview: true, coherence: true, judge: priced(3, 15), writer: priced(1, 5), specialist: priced(1, 5), reader: priced(0.5, 2), currency: "EUR" };

test("the Brainstormer writes again whole batches: the batches of the chapters revised, or every batch for the whole book", () => {
  assert.equal(DESIGN_BATCH_CHAPTERS, 6);
  const numbers = chapters(14).map((chapter) => chapter.number);
  assert.deepEqual(resolveRewrittenChapters(numbers, [2, 5]), { batches: 1, chapters: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(resolveRewrittenChapters(numbers, [2, 13]), { batches: 2, chapters: [1, 2, 3, 4, 5, 6, 13, 14] });
  assert.equal(resolveRewrittenChapters(numbers, []).batches, 3, "none: the whole book");
  assert.equal(resolveRewrittenChapters(numbers, [0]).chapters.length, 14, "0: the whole book");
  assert.deepEqual(resolveRewrittenChapters([], [1]), { batches: 0, chapters: [] });
});

test("the least is one rewrite that solves everything, the most a rewrite after every review the rounds allow; both priced, in the currency asked", () => {
  const estimate = estimateFindingsResolve({ ...base, maxRounds: 3 });
  // Least: two reviews, one batch written again, two batches of chapters judged again, one analysis.
  assert.equal(estimate.calls.min, 2 + 1 + 2 + 1);
  // Most: three reviews, two rewrites (with their judgements), an analysis at the start and after each rewrite, a call of solutions after each analysis.
  assert.equal(estimate.calls.max, 3 + 2 * (1 + 2) + 3 + 3);
  assert.ok(estimate.inputTokens.min < estimate.inputTokens.max && estimate.outputTokens.min < estimate.outputTokens.max);
  assert.ok(estimate.cost.min > 0 && estimate.cost.min < estimate.cost.max);
  assert.equal(estimate.cost.currency, "EUR");
  const more = estimateFindingsResolve({ ...base, maxRounds: 5 });
  assert.equal(more.calls.min, estimate.calls.min, "more rounds cost nothing more when one rewrite is enough");
  assert.ok(more.calls.max > estimate.calls.max && more.cost.max > estimate.cost.max);
  const whole = estimateFindingsResolve({ ...base, revise: [0], maxRounds: 3 });
  assert.ok(whole.calls.min > estimate.calls.min, "the whole book is every batch");
});

test("the workflow, the readers and the prices change it as they change the run", () => {
  const plain = estimateFindingsResolve({ ...base, chapterReview: false, coherence: false, rubric: false, maxRounds: 3 });
  assert.deepEqual(plain.calls, { min: 2 + 1, max: 3 + 2 });
  const readers = estimateFindingsResolve({ ...base, chapterReview: false, coherence: false, rubric: false, maxRounds: 3, readers: 4, readerRounds: 2 });
  assert.deepEqual(readers.calls, { min: 3, max: 5 + 4 }, "the readers read again only after a rewrite, in the reviews their rounds give them");
  assert.deepEqual(estimateFindingsResolve({ ...base, chapterReview: false, coherence: false, maxRounds: 3, readers: 4 }).calls.max, 5, "one review of the readers is the first, which they do not read");
  assert.equal(estimateFindingsResolve({ ...base, writer: { model: "free" } }).cost, null, "a model without a price: no cost");
  assert.equal(estimateFindingsResolve({ ...base, maxRounds: 1 }).calls.min, 1, "one review cannot write again");
  assert.deepEqual(estimateFindingsResolve({ ...base, chapters: [] }), { calls: { min: 0, max: 0 }, inputTokens: { min: 0, max: 0 }, outputTokens: { min: 0, max: 0 }, cost: { min: 0, max: 0, currency: "EUR" } });
});
