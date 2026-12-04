import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import * as engine from "../dist/index.js";

// The estimate counts what each kind of participant really reads: the tier its calls start at with the model its task is routed to (the window decides), the input of one call at that tier, and the
// participants and rounds it is multiplied by, so that the author reads «each Provocateur ~10k tokens × 16 participants × 3 rounds» before starting.

function config(participants = {}, rounds = { count: 3, mode: "exact" }) {
  const { config, problems } = editorial.resolveEditorialConfig({
    request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds, participants: { provocateurs: ["devils-advocate", "poet", "naive", "subversive"], guardians: ["authors-advocate"], readers: [], auditors: [], ...participants } },
    runId: "run-test0000002",
    now: "2026-12-04T10:00:00.000Z",
    createdBy: "author",
  });
  assert.deepEqual(problems, []);
  return config;
}
const model = (maxInputTokens) => ({ model: `m-${maxInputTokens}`, ...(maxInputTokens ? { maxInputTokens } : {}), pricing: { inputPerMTok: 1, outputPerMTok: 5 } });
const all = (maxInputTokens) => Object.fromEntries([engine.GHOSTWRITER_CAPABILITY, engine.PROVOCATEURS_CAPABILITY, engine.GUARDIANS_CAPABILITY, engine.AI_CAPABILITIES.director].map((task) => [task, model(maxInputTokens)]));
const role = (estimate, name) => estimate.roles.find((entry) => entry.role === name);

test("every kind of participant says its tier, its input per call, how many participants and how many rounds", () => {
  const estimate = editorial.estimateEditorialCost(config(), { models: all(1_050_000), contextChars: 40_000, versionChars: 20_000 });
  const provocateurs = role(estimate, "provocateurs");
  assert.equal(provocateurs.participants, 4);
  assert.equal(provocateurs.rounds, 3);
  assert.equal(provocateurs.tier, "extended");
  assert.equal(provocateurs.tierWhy, "default");
  assert.ok(provocateurs.inputTokensPerCall > 14_000, `${provocateurs.inputTokensPerCall}`);
  assert.equal(role(estimate, "director").participants, 1);
  assert.equal(role(estimate, "guardians").participants, 1);
});

test("a small window starts a role at a smaller tier, and the total follows: fewer tokens in all", () => {
  const big = editorial.estimateEditorialCost(config(), { models: all(1_050_000), contextChars: 120_000, versionChars: 20_000 });
  const small = editorial.estimateEditorialCost(config(), { models: all(24_000), contextChars: 120_000, versionChars: 20_000 });
  assert.equal(role(big, "provocateurs").tier, "extended");
  assert.notEqual(role(small, "provocateurs").tier, "extended");
  assert.equal(role(small, "provocateurs").tierWhy, "window");
  assert.ok(role(small, "provocateurs").inputTokensPerCall < role(big, "provocateurs").inputTokensPerCall);
  assert.ok(small.inputTokens.max < big.inputTokens.max);
  // The total is the calls times the input of a call, per role.
  const total = small.roles.reduce((sum, entry) => sum + entry.calls.max * entry.inputTokensPerCall, 0);
  assert.equal(total, small.inputTokens.max);
});

test("a model without a window is judged by the default one, and the estimate says so; a book with a memory reads it at the extended tier", () => {
  const unknown = editorial.estimateEditorialCost(config(), { models: all(undefined), contextChars: 40_000, versionChars: 20_000 });
  assert.equal(role(unknown, "provocateurs").windowTokens, engine.DEFAULT_MAX_INPUT_TOKENS);
  assert.equal(role(unknown, "provocateurs").windowDefault, true);
  const withMemory = editorial.estimateEditorialCost(config(), { models: all(1_050_000), contextChars: 40_000, versionChars: 20_000, memoryChars: 16_000 });
  const without = editorial.estimateEditorialCost(config(), { models: all(1_050_000), contextChars: 40_000, versionChars: 20_000 });
  assert.equal(role(withMemory, "provocateurs").inputTokensPerCall - role(without, "provocateurs").inputTokensPerCall, 4_000);
  assert.deepEqual(editorial.tierContextChars(40_000, { memoryChars: 8_000 }), { extended: 48_000, compact: 14_000, minimal: 6_000 });
  assert.deepEqual(editorial.tierContextChars(4_000), { extended: 4_000, compact: 4_000, minimal: 4_000 }, "a small context is the same at every tier");
});
