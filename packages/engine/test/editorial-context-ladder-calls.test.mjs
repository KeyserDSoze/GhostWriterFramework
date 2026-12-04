import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// A reply cut by the output limit climbs down the ladder: one tier down, the thinking lowered and a shorter answer asked for an advisory voice, the output limit of the role, the next model when the
// ladder is exhausted; what answered is learned for the next call of the same kind, which does not pay the failed attempt again. Through the real client and a fake provider.

const { askTeamVoice, builtinTeamProfiles, createFetchAi, createModelMemory, pickAiRuntimeConfig } = engine;
const profile = builtinTeamProfiles("en").find((entry) => entry.slug === "devils-advocate");
const block = (tier) => ({ extended: "E".repeat(200_000), compact: "C".repeat(60_000), minimal: "M".repeat(6_000) })[tier];
const input = (extra = {}) => ({ profile, stable: (tier) => [`THE BOOK ${block(tier)}`], changing: ["THE VERSION"], language: "en", stepKey: "r1-provoke", label: "editorial:provocateur:devils-advocate", kind: "provocateur:ideate", ...extra });

const IDEAS = { ideas: [{ title: "T", idea: "I", why: "W", impact: "X" }] };
const answer = () => Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "editorial_ideas", arguments: JSON.stringify(IDEAS) } }] }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
const cut = () => Response.json({ choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 100, completion_tokens: 4_000 } });
const tierOf = (body) => ["E", "C", "M"].indexOf(String(body.messages.find((m) => m.role === "user").content).match(/THE BOOK (.)/)[1]);

function config(models, route) {
  return pickAiRuntimeConfig({
    aiIntegrations: [{ id: "a", name: "A", provider: "openai", endpoint: "http://a.test/v1", apiKey: "k", thinking: "high", chatModels: models.map((model, index) => ({ id: String(index), capabilities: ["default"], supportsToolCalls: true, supportsReasoning: true, maxInputTokens: 1_050_000, ...model })) }],
    aiRetryPolicy: { retries: 0 },
    ...(route ? { taskRouting: { provocateurs: { primary: { integrationId: "a", model: route[0] }, fallbacks: route.slice(1).map((model) => ({ integrationId: "a", model })) } } } : {}),
  });
}

function provider(script) {
  const sent = [];
  const fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push({ model: body.model, tier: tierOf(body), effort: body.reasoning_effort, limit: body.max_completion_tokens ?? body.max_tokens, short: /too long/.test(JSON.stringify(body.messages)) });
    return script(sent.length, body);
  };
  return { sent, fetch };
}

const ports = (cfg, fetch, extra = {}) => ({ ai: (request) => createFetchAi(cfg, { fetch, ...extra }).complete(request) });

test("a big window starts at the extended tier; a reply that is cut is asked again one tier down, with the thinking lowered and a shorter answer", async () => {
  const fake = provider((n) => (n === 1 ? cut() : answer()));
  const result = await askTeamVoice(ports(config([{ name: "big" }]), fake.fetch), input(), 1);
  assert.equal(result.error, undefined);
  assert.equal(result.ideas.length, 1);
  assert.deepEqual(fake.sent.map((entry) => entry.tier), [0, 1], "extended, then compact");
  assert.equal(fake.sent[0].effort, "high");
  assert.equal(fake.sent[1].effort, "low", "an advisory role is asked to think less");
  assert.equal(fake.sent[0].short, false);
  assert.equal(fake.sent[1].short, true, "and to answer shorter");
  assert.ok(fake.sent[1].limit <= fake.sent[0].limit);
  assert.equal(result.context.tier, "compact");
  assert.equal(result.context.why, "escalated");
  assert.equal(result.context.cut, 1);
  assert.equal(result.context.reduced, true);
});

test("the ladder goes down to the smallest tier, and then asks the next model of the route", async () => {
  const cfg = config([{ name: "first" }, { name: "second" }], ["first", "second"]);
  const fake = provider((n, body) => (body.model === "first" ? cut() : answer()));
  const result = await askTeamVoice(ports(cfg, fake.fetch), input(), 1);
  assert.equal(result.error, undefined);
  assert.deepEqual(fake.sent.map((entry) => [entry.model, entry.tier]), [["first", 0], ["first", 1], ["first", 2], ["second", 2]], "three tiers of the first model, then the next");
  assert.equal(result.context.model, "second");
  assert.equal(result.context.cut, 3);
});

test("a reply that is cut at every tier of every model ends as a truncation, never as a made-up answer", async () => {
  const fake = provider(() => cut());
  await assert.rejects(askTeamVoice(ports(config([{ name: "only" }]), fake.fetch), input(), 1), (error) => error.name === "AiOutputTruncatedError");
  assert.equal(fake.sent.length, 3, "one request a tier, and no request repeated");
});

test("the Director is asked one tier down only: its thinking and its answer keep their size", async () => {
  const fake = provider((n) => (n === 1 ? cut() : answer()));
  const ai = ports(config([{ name: "big" }]), fake.fetch);
  const make = (advisory) => ({ capability: "default", label: "t", system: "S", user: "U", json: { name: "editorial_ideas", description: "d", parameters: { type: "object", properties: {} } }, maxOutputTokens: 6_000, tiers: { kind: "director:decide", advisory, build: (tier) => ({ user: `THE BOOK ${block(tier)}` }) } });
  const { callWithRepair } = await import("../dist/editorial/repair.js");
  const result = await callWithRepair(ai, make(false), 1, () => undefined);
  assert.deepEqual(fake.sent.map((entry) => entry.tier), [0, 1]);
  assert.deepEqual(fake.sent.map((entry) => entry.effort), ["high", "high"]);
  assert.equal(result.ladder.rungs.length, 2);
});

test("what worked is learned for the model and the kind of call, and the next call starts there", async () => {
  const memory = createModelMemory();
  const learned = [];
  const cfg = config([{ name: "big" }]);
  const first = provider((n) => (n === 1 ? cut() : answer()));
  await askTeamVoice(ports(cfg, first.fetch, { memory, onLearned: (learning) => learned.push(learning) }), input(), 1);
  assert.equal(learned.length, 1);
  assert.deepEqual({ kind: learned[0].kind, model: learned[0].model, step: learned[0].step, tier: learned[0].tier, reduced: learned[0].reduced }, { kind: "context-tier", model: "big", step: "provocateur:ideate", tier: "compact", reduced: true });
  assert.deepEqual(memory.contextTier("a", "big", "provocateur:ideate"), { tier: "compact", reduced: true });
  const next = provider(() => answer());
  const result = await askTeamVoice(ports(cfg, next.fetch, { memory }), input(), 1);
  assert.equal(next.sent.length, 1, "no failed first attempt again");
  assert.deepEqual([next.sent[0].tier, next.sent[0].effort, next.sent[0].short], [1, "low", true]);
  assert.equal(result.context.why, "learned");
  // Another kind of call of the same model is not affected, and a model that forgot goes back to the extended tier.
  const other = provider(() => answer());
  await askTeamVoice(ports(cfg, other.fetch, { memory }), input({ kind: "provocateur:counter" }), 1);
  assert.equal(other.sent[0].tier, 0);
  memory.forgetContextTier("a", "big");
  const forgotten = provider(() => answer());
  await askTeamVoice(ports(cfg, forgotten.fetch, { memory }), input(), 1);
  assert.equal(forgotten.sent[0].tier, 0);
});

test("the learned tier kept with the settings of the model is applied too, and a model that did not cut its reply is not learned from the one that answered", async () => {
  const cfg = config([{ name: "big", learnedContextTiers: { "provocateur:ideate": { tier: "minimal", reduced: true } } }]);
  const fake = provider(() => answer());
  await askTeamVoice(ports(cfg, fake.fetch), input(), 1);
  assert.deepEqual([fake.sent[0].tier, fake.sent[0].effort], [2, "low"]);
  const two = config([{ name: "first" }, { name: "second" }], ["first", "second"]);
  const learned = [];
  const script = provider((n, body) => (body.model === "first" ? cut() : answer()));
  await askTeamVoice(ports(two, script.fetch, { onLearned: (learning) => learned.push(learning) }), input(), 1);
  assert.deepEqual(learned.map((entry) => entry.model), [], "the second model never cut a reply: nothing is learned of it");
});

test("a fallback with a smaller window is asked a smaller tier in the same call", async () => {
  const cfg = config([{ name: "big" }, { name: "small", maxInputTokens: 40_000 }], ["big", "small"]);
  const fake = provider((n, body) => (body.model === "big" ? new Response("{}", { status: 400 }) : answer()));
  await askTeamVoice(ports(cfg, fake.fetch), input(), 1);
  assert.deepEqual(fake.sent.map((entry) => [entry.model, entry.tier]), [["big", 0], ["small", 2]]);
});
