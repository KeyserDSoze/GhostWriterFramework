import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { attemptInfoOf, normalizeAttempt } from "../dist/autopilot/attempt.js";

// Which tier a call used and why is said wherever an attempt is told: the live attempt of the run (`call-attempt`), and the record of the call.

const REPORT = { label: "editorial:provocateur:poet", capability: "provocateurs", provider: "openai", model: "m", integrationId: "a", integrationName: "A", index: 0, candidates: 1, attempt: 1, attempts: 1, attemptId: "x", messages: [], stream: true, tools: true, endpoint: null, timeoutMs: 1, timeouts: { startMs: 1, idleMs: 1, capMs: 1 }, streamMode: "auto", toolsOnly: true, thinkingMode: "high", requestId: "r", cause: "first", candidateAttempt: 1, round: 1 };

test("the live attempt says the tier it is asked at, why, and whether the thinking was lowered", () => {
  const info = attemptInfoOf({ ...REPORT, tier: { tier: "compact", why: "escalated", reduced: true, tokens: 1200, allowed: 9000 } });
  assert.deepEqual(info.tier, { tier: "compact", why: "escalated", reduced: true });
  assert.equal(attemptInfoOf(REPORT).tier, undefined, "a call without tiers says nothing");
  assert.deepEqual(normalizeAttempt(info).tier, { tier: "compact", why: "escalated", reduced: true });
  assert.equal(normalizeAttempt({ ...info, tier: { tier: "huge", why: "window", reduced: false } }).tier, undefined, "a tier this engine does not know is dropped");
});

test("a step records the context it was answered with, and the run state keeps it", () => {
  const state = engine.recordStep(
    { config: { runId: "run-x" }, steps: [], candidates: [], rounds: [], research: [], usage: engine.emptyUsage(), open: [], version: 1, round: 0 },
    { key: "r1-provoke-poet", round: 1, phase: "provoke", role: "provocateur", participant: "poet" },
    { status: "done", attempts: 1, context: { tier: "compact", why: "escalated", reduced: true, cut: 1, model: "m" } },
    "2026-12-04T10:00:00.000Z",
  );
  assert.deepEqual(state.steps[0].context, { tier: "compact", why: "escalated", reduced: true, cut: 1, model: "m" });
});

test("the in-session memory of a host lists what it learned of the tier and forgets it", () => {
  const memory = engine.createModelMemory();
  const learning = { kind: "context-tier", integrationId: "a", integrationName: "A", model: "m", step: "director:decide", tier: "minimal", reduced: false };
  memory.learn(learning);
  memory.learn({ ...learning, tier: "compact" });
  assert.equal(memory.learned.length, 1, "one entry for the model and the kind of call, the last learning");
  assert.equal(memory.contextTier("a", "m", "director:decide").tier, "compact");
  memory.forgetContextTier("a", "m", "director:decide");
  assert.equal(memory.contextTier("a", "m", "director:decide"), undefined);
  assert.equal(memory.learned.length, 0);
});

test("the settings of a model keep its learned tiers through the configuration the engine reads", () => {
  const config = engine.pickAiRuntimeConfig({ aiIntegrations: [{ id: "a", name: "A", provider: "openai", endpoint: "http://a.test/v1", apiKey: "k", chatModels: [{ id: "1", name: "m", capabilities: ["default"], learnedContextTiers: { "a:b": { tier: "compact", reduced: true }, bad: { tier: "huge" } } }] }] });
  assert.deepEqual(config.aiIntegrations[0].chatModels[0].learnedContextTiers, { "a:b": { tier: "compact", reduced: true } });
  assert.deepEqual(engine.redactAiRuntimeConfig(config).integrations[0].models[0].learnedContextTiers, { "a:b": { tier: "compact", reduced: true } });
});
