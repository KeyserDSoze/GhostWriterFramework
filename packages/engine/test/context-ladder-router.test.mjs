import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

const { createFetchAi, pickAiRuntimeConfig, createModelMemory, planAttempts, AiOutputTruncatedError } = engine;

const SCHEMA = { name: "result", description: "A result", parameters: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } };
const big = (chars) => "x".repeat(chars);
// The same prompt in three sizes: about 25,000, 5,000 and 1,000 tokens.
const TIERS = {
  kind: "provocateur:ideate",
  advisory: true,
  conciseOutputTokens: 1_500,
  build: (tier, shape) => ({ system: "SYS", user: `${tier}${shape.concise ? " SHORT" : ""} ${big({ extended: 100_000, compact: 20_000, minimal: 4_000 }[tier])}` }),
};
const ASK = { capability: "autopilot", label: "t", system: "SYS", user: "extended", tiers: TIERS, json: SCHEMA, maxOutputTokens: 3000 };

function config(models, extra = {}) {
  return pickAiRuntimeConfig({
    aiIntegrations: [{ id: "a", name: "A", provider: "openai", endpoint: "http://a.test/v1", apiKey: "k", chatModels: models.map((m, index) => ({ id: String(index), capabilities: ["default"], supportsToolCalls: true, ...m })) }],
    aiRetryPolicy: { retries: 0 },
    ...extra,
  });
}
const ok = (extra = {}) => Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "result", arguments: "{\"ok\":true}" } }] }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 }, ...extra });
const cut = () => Response.json({ choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 10, completion_tokens: 3000 } });
const tierOf = (body) => String(body.messages.find((m) => m.role === "user").content).split(" ")[0];

test("a big window starts at the extended tier, a small one at the largest tier that fits half of it", () => {
  const plan = (maxInputTokens) => planAttempts(config([{ name: "m", maxInputTokens, maxOutputTokens: 2000 }]), ASK).attempts[0];
  assert.equal(plan(1_050_000).tier.tier, "extended");
  assert.equal(plan(1_050_000).tier.why, "default");
  assert.equal(plan(128_000).tier.tier, "extended");
  assert.equal(plan(32_000).tier.tier, "compact", "25,000 tokens do not fit half of 32,000, 5,000 do");
  assert.equal(plan(32_000).tier.why, "window");
  assert.equal(plan(8_000).tier.tier, "minimal");
});

test("a fallback with a smaller window is asked a smaller tier, in the same call", async () => {
  const cfg = config([{ name: "big", maxInputTokens: 1_000_000 }, { name: "small", maxInputTokens: 8_000 }], { taskRouting: { autopilot: { primary: { integrationId: "a", model: "big" }, fallbacks: [{ integrationId: "a", model: "small" }] } } });
  const plan = planAttempts(cfg, ASK);
  assert.deepEqual(plan.attempts.map((attempt) => [attempt.candidate.model, attempt.tier.tier]), [["big", "extended"], ["small", "minimal"]]);
  const sent = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push([body.model, tierOf(body)]);
    return body.model === "big" ? new Response("{}", { status: 400 }) : ok();
  };
  const response = await createFetchAi(cfg, { fetch }).complete(ASK);
  assert.deepEqual(sent, [["big", "extended"], ["small", "minimal"]]);
  assert.equal(response.tier, "minimal");
});

test("the attempt says its tier and why", async () => {
  const attempts = [];
  await createFetchAi(config([{ name: "m", maxInputTokens: 32_000 }]), { fetch: async () => ok(), onAttempt: (attempt) => attempts.push(attempt) }).complete(ASK);
  assert.equal(attempts[0].tier.tier, "compact");
  assert.equal(attempts[0].tier.why, "window");
  assert.ok(attempts[0].tier.tokens > 0 && attempts[0].tier.allowed > 0);
});

test("startTier is a ceiling, and a reduced call lowers the thinking, shortens the answer and caps the output", async () => {
  const bodies = [];
  const fetch = async (_url, init) => (bodies.push(JSON.parse(init.body)), ok());
  const cfg = config([{ name: "m", supportsReasoning: true }], {});
  const ai = createFetchAi({ ...cfg, aiIntegrations: cfg.aiIntegrations.map((integration) => ({ ...integration, thinking: "high" })) }, { fetch });
  await ai.complete(ASK);
  await ai.complete({ ...ASK, startTier: "minimal", concise: true, reasoning: "low" });
  assert.equal(bodies[0].reasoning_effort, "high");
  assert.equal(tierOf(bodies[0]), "extended");
  assert.equal(bodies[1].reasoning_effort, "low");
  assert.equal(tierOf(bodies[1]), "minimal");
  assert.match(bodies[1].messages.find((m) => m.role === "user").content, /SHORT/);
  const limit = (body) => body.max_tokens ?? body.max_completion_tokens;
  assert.ok(limit(bodies[1]) <= limit(bodies[0]), "a call that asks for a shorter answer never raises the limit");
});

test("the thinking is lowered only where the model takes a level", async () => {
  const bodies = [];
  const fetch = async (_url, init) => (bodies.push(JSON.parse(init.body)), ok());
  await createFetchAi(config([{ name: "plain" }]), { fetch }).complete({ ...ASK, reasoning: "low" });
  await createFetchAi(config([{ name: "no", supportsReasoning: false }]), { fetch }).complete({ ...ASK, reasoning: "low" });
  await createFetchAi(config([{ name: "yes", supportsReasoning: true }]), { fetch }).complete({ ...ASK, reasoning: "low" });
  assert.equal(bodies[0].reasoning_effort, undefined, "a model that does not say it reasons gets no level");
  assert.equal(bodies[1].reasoning_effort, undefined);
  assert.equal(bodies[2].reasoning_effort, "low");
});

test("what the host learned of a model is the tier a call starts from, and the settings of the model say it too", async () => {
  const memory = createModelMemory();
  memory.learn({ kind: "context-tier", integrationId: "a", integrationName: "A", model: "m", step: "provocateur:ideate", tier: "compact", reduced: true });
  const bodies = [];
  const fetch = async (_url, init) => (bodies.push(JSON.parse(init.body)), ok());
  const attempts = [];
  await createFetchAi(config([{ name: "m" }]), { fetch, memory, onAttempt: (attempt) => attempts.push(attempt) }).complete(ASK);
  assert.equal(tierOf(bodies[0]), "compact");
  assert.equal(attempts[0].tier.why, "learned");
  assert.equal(attempts[0].tier.reduced, true);
  assert.match(bodies[0].messages.find((m) => m.role === "user").content, /SHORT/);
  const stored = planAttempts(config([{ name: "m", learnedContextTiers: { "provocateur:ideate": { tier: "minimal" } } }]), ASK).attempts[0];
  assert.equal(stored.tier.tier, "minimal");
  assert.equal(stored.tier.why, "learned");
  memory.forgetContextTier("a", "m");
  assert.equal(memory.contextTier("a", "m", "provocateur:ideate"), undefined);
  assert.equal(memory.learned.length, 0);
});

test("a model learns the tier it answered at only after its own reply was cut", async () => {
  const learned = [];
  const fetch = async () => ok();
  const ai = createFetchAi(config([{ name: "m" }]), { fetch });
  await ai.complete({ ...ASK, onLearned: (learning) => learned.push(learning) });
  assert.equal(learned.length, 0);
  await ai.complete({ ...ASK, startTier: "compact", concise: true, cutOn: [{ integrationId: "a", model: "m" }], onLearned: (learning) => learned.push(learning) });
  assert.equal(learned.length, 1);
  assert.deepEqual({ ...learned[0], integrationName: undefined }, { kind: "context-tier", integrationId: "a", integrationName: undefined, model: "m", step: "provocateur:ideate", tier: "compact", reduced: true });
});

test("a reply cut by the output limit is still an AiOutputTruncatedError for a call with tiers", async () => {
  await assert.rejects(createFetchAi(config([{ name: "m" }]), { fetch: async () => cut() }).complete(ASK), AiOutputTruncatedError);
});
