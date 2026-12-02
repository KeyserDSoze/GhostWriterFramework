import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import * as engine from "../dist/index.js";

// Mandate 2 §20, A41: what an editorial run will cost before it starts — the calls of each voice priced with the model its task is routed to, as an
// interval (the fewest calls with short answers and the shared start of the prompts from the cache, at the least; every round, retry and research
// with full answers, at the most) — and whether the run's own budget covers it. The same calls the call estimate counts; nothing is made up: a task
// whose model has no price leaves the cost unknown and says which.

const ISO = "2026-12-02T10:00:00.000Z";

function config(request = {}) {
  const { config, problems } = editorial.resolveEditorialConfig({
    request: {
      preset: "chapter-writing",
      scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" },
      rounds: { count: 2, mode: "up-to" },
      ...request,
      participants: { provocateurs: ["devils-advocate"], guardians: ["authors-advocate"], readers: ["avid", "casual"], auditors: ["plot-keeper"], ...(request.participants ?? {}) },
    },
    runId: "run-test0000001",
    now: ISO,
    createdBy: "author",
  });
  assert.deepEqual(problems, []);
  return config;
}

const priced = (input, output, cached) => ({ model: `m-${input}-${output}`, pricing: { inputPerMTok: input, outputPerMTok: output, ...(cached !== undefined ? { cachedPerMTok: cached } : {}) } });
const MODELS = {
  [engine.GHOSTWRITER_CAPABILITY]: priced(3, 15, 0.3),
  [engine.BRAINSTORMER_CAPABILITY]: priced(3, 15, 0.3),
  [engine.PROVOCATEURS_CAPABILITY]: priced(1, 5),
  [engine.GUARDIANS_CAPABILITY]: priced(1, 5),
  [engine.AI_CAPABILITIES.reader]: priced(0.5, 2),
  [engine.AUDITORS_CAPABILITY]: priced(1, 4),
  [engine.AI_CAPABILITIES.director]: priced(5, 25, 0.5),
};

test("the money of a run: an interval priced with each voice's model, over the same calls the call estimate counts", () => {
  const cfg = config();
  const calls = editorial.estimateEditorialCalls(cfg);
  const estimate = editorial.estimateEditorialCost(cfg, { models: MODELS, contextChars: 20_000, versionChars: 24_000, currency: "USD" });
  assert.deepEqual(estimate.calls, { min: calls.min, max: calls.max }, "the same calls");
  assert.ok(estimate.cost, "every task is priced");
  assert.equal(estimate.cost.currency, "USD");
  assert.ok(estimate.cost.min > 0 && estimate.cost.max > estimate.cost.min * 2, `${estimate.cost.min} – ${estimate.cost.max}`);
  assert.ok(estimate.inputTokens.max > estimate.inputTokens.min && estimate.outputTokens.max > estimate.outputTokens.min);
  assert.deepEqual(estimate.unpriced, []);
  // Each voice is priced with its own model: a dearer Director costs more, the rest unchanged.
  const dearer = editorial.estimateEditorialCost(cfg, { models: { ...MODELS, [engine.AI_CAPABILITIES.director]: priced(50, 250) }, contextChars: 20_000, versionChars: 24_000 });
  assert.ok(dearer.cost.max > estimate.cost.max && dearer.cost.min > estimate.cost.min);
  // More of the book read by every call costs more.
  const longer = editorial.estimateEditorialCost(cfg, { models: MODELS, contextChars: 80_000, versionChars: 24_000 });
  assert.ok(longer.cost.min > estimate.cost.min);
});

test("a task whose model has no price, or no model, leaves the cost unknown and says which — never a made-up zero", () => {
  const cfg = config();
  const { [engine.AI_CAPABILITIES.reader]: _reader, ...rest } = MODELS;
  const unknown = editorial.estimateEditorialCost(cfg, { models: { ...rest, [engine.AUDITORS_CAPABILITY]: { model: "free-text" } } });
  assert.equal(unknown.cost, null);
  assert.deepEqual(unknown.unpriced.sort(), [engine.AUDITORS_CAPABILITY, engine.AI_CAPABILITIES.reader].sort());
  // A run without readers or auditors does not need their models.
  const without = editorial.estimateEditorialCost(config({ participants: { readers: [], auditors: [] } }), { models: rest });
  assert.ok(without.cost);
});

test("against the run's budget: fits, may stop, or will stop before its last round — said before it starts", () => {
  const cfg = config();
  const estimate = editorial.estimateEditorialCost(cfg, { models: MODELS, contextChars: 20_000, versionChars: 24_000, currency: "USD" });
  assert.equal(editorial.editorialBudgetOutlook(estimate, { ...cfg.limits }), null, "no money budget: nothing to say");
  assert.equal(editorial.editorialBudgetOutlook(estimate, { ...cfg.limits, maxCost: estimate.cost.max * 2, currency: "USD" }).kind, "fits");
  assert.equal(editorial.editorialBudgetOutlook(estimate, { ...cfg.limits, maxCost: (estimate.cost.min + estimate.cost.max) / 2, currency: "USD" }).kind, "may-stop");
  assert.equal(editorial.editorialBudgetOutlook(estimate, { ...cfg.limits, maxCost: estimate.cost.min / 2, currency: "USD" }).kind, "stops");
  const unknown = editorial.estimateEditorialCost(cfg, { models: {} });
  assert.equal(editorial.editorialBudgetOutlook(unknown, { ...cfg.limits, maxCost: 5, currency: "USD" }).kind, "unknown");
});

test("the auditors of a long Synopsis are counted window by window", () => {
  const { config: synopsis } = editorial.resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: ["plot-keeper", "continuity-keeper"] } }, runId: "run-test0000001", now: ISO, createdBy: "author" });
  const one = editorial.estimateEditorialCalls(synopsis);
  const windows = editorial.synopsisAuditWindowCount(120);
  assert.ok(windows >= 5);
  const long = editorial.estimateEditorialCalls(synopsis, { auditWindows: windows });
  assert.equal(long.min - one.min, 2 * (windows - 1), "each auditor once a window");
  assert.equal(editorial.synopsisAuditWindowCount(12), 1);
  // Each window reads a part of the Synopsis: the auditors' windows add calls, not the whole Synopsis read again in every one of them.
  const whole = editorial.estimateEditorialCost(synopsis, { models: MODELS, versionChars: 84_000 });
  const windowed = editorial.estimateEditorialCost(synopsis, { models: MODELS, versionChars: 84_000, auditWindows: windows });
  assert.equal(windowed.calls.min - whole.calls.min, 2 * (windows - 1));
  assert.ok(windowed.inputTokens.min - whole.inputTokens.min < 2 * (windows - 1) * (84_000 / 4), `${windowed.inputTokens.min - whole.inputTokens.min}`);
});
