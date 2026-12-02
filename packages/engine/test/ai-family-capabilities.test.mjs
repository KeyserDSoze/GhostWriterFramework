import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { recording } from "./transport-fakes.mjs";

// One task of the router per family of the editorial team (mandate §15, D12, B51): the Provocateurs, the Guardians, the Brainstormer, the Ghostwriter, the
// Researchers and the auditors, and the Ghostwriter in Scripting and the merge of two versions. Each follows the task it used before while it has no route of
// its own, so a setup made before they existed routes exactly as it did; a route of its own separates a family from the others.

const {
  AI_CAPABILITY_FOLLOWS,
  AUDITORS_CAPABILITY,
  BRAINSTORMER_CAPABILITY,
  GHOSTWRITER_CAPABILITY,
  GUARDIANS_CAPABILITY,
  MERGE_CAPABILITY,
  PROVOCATEURS_CAPABILITY,
  RESEARCHERS_CAPABILITY,
  SCRIPT_CAPABILITY,
  aiCapabilityChain,
  auditorCapabilityOf,
  createFetchAi,
  pickAiRuntimeConfig,
  resolveAiCandidates,
} = engine;

const model = (name, capabilities = ["default"]) => ({ id: name, name, capabilities });
const integration = (id, models) => ({ id, name: id.toUpperCase(), provider: "openai", endpoint: `http://${id}.test/v1`, apiKey: `sk-${id}-0123456789`, chatModels: models, retryPolicy: { retries: 0 } });
const target = (integrationId, name) => ({ integrationId, model: name });
// The writer is not the first model: a task that went to the first `default` model would not reach it by chance.
const INTEGRATIONS = [integration("a", [model("plain"), model("judge"), model("wild"), model("director"), model("researcher"), model("writer")])];
const names = (config, capability) => resolveAiCandidates(config, capability).map((candidate) => candidate.model);

test("the families have stable names, and each follows the task it used before", () => {
  assert.deepEqual(
    [PROVOCATEURS_CAPABILITY, GUARDIANS_CAPABILITY, BRAINSTORMER_CAPABILITY, GHOSTWRITER_CAPABILITY, RESEARCHERS_CAPABILITY, AUDITORS_CAPABILITY, SCRIPT_CAPABILITY, MERGE_CAPABILITY],
    ["provocateurs", "guardians", "brainstormer", "ghostwriter", "researchers", "auditors", "script", "merge"],
  );
  assert.deepEqual(aiCapabilityChain("provocateurs"), ["provocateurs", "wildcards", "review"]);
  assert.deepEqual(aiCapabilityChain("guardians"), ["guardians", "wildcards", "review"]);
  assert.deepEqual(aiCapabilityChain("brainstormer"), ["brainstormer", "autopilot"]);
  assert.deepEqual(aiCapabilityChain("ghostwriter"), ["ghostwriter", "autopilot"]);
  assert.deepEqual(aiCapabilityChain("researchers"), ["researchers", "deep-research"]);
  assert.deepEqual(aiCapabilityChain("auditors"), ["auditors", "review"]);
  assert.deepEqual(aiCapabilityChain("script"), ["script", "default"]);
  assert.deepEqual(aiCapabilityChain("merge"), ["merge", "default"]);
  assert.deepEqual(aiCapabilityChain("director"), ["director"]);
  assert.ok(Object.isFrozen(AI_CAPABILITY_FOLLOWS));
});

test("without a route of their own the families go where they went before: the review, the autopilot's writer, Deep Research, the Default route", () => {
  const config = pickAiRuntimeConfig({
    aiIntegrations: INTEGRATIONS,
    taskRouting: {
      review: { primary: target("a", "judge"), fallbacks: [] },
      autopilot: { primary: target("a", "writer"), fallbacks: [] },
      "deep-research": { primary: target("a", "researcher"), fallbacks: [] },
      default: { primary: target("a", "plain"), fallbacks: [] },
    },
  });
  for (const family of ["provocateurs", "guardians", "auditors"]) assert.deepEqual(names(config, family), names(config, "wildcards"), family);
  assert.deepEqual(names(config, "provocateurs"), ["judge"]);
  assert.deepEqual(names(config, "brainstormer"), ["writer"]);
  assert.deepEqual(names(config, "ghostwriter"), ["writer"]);
  assert.deepEqual(names(config, "researchers"), ["researcher"]);
  assert.deepEqual(names(config, "script"), ["plain"]);
  assert.deepEqual(names(config, "merge"), ["plain"]);
});

test("a route of its own separates a family: the Provocateurs and the Guardians no longer share one model, and the wildcards' route is followed by the family that has none", () => {
  const config = pickAiRuntimeConfig({
    aiIntegrations: INTEGRATIONS,
    taskRouting: {
      wildcards: { primary: target("a", "wild"), fallbacks: [] },
      provocateurs: { primary: target("a", "writer"), fallbacks: [] },
    },
  });
  assert.deepEqual(names(config, "provocateurs"), ["writer"]);
  assert.deepEqual(names(config, "guardians"), ["wild"]);
});

test("a model the author allows the followed task is allowed the family, not the other way round", () => {
  const tagged = [integration("t", [model("review-only", ["review"]), model("guardian-only", ["guardians"])])];
  const config = pickAiRuntimeConfig({ aiIntegrations: tagged });
  assert.deepEqual(names(config, "guardians"), ["guardian-only", "review-only"], "its own tag first, then the tags of the tasks it follows");
  assert.deepEqual(names(config, "review"), ["review-only"], "a model tagged for the Guardians is not the review's");
});

test("an auditor of the editorial loop is asked through its own task when it names another than the review, else through the auditors'", () => {
  assert.equal(auditorCapabilityOf(undefined), "auditors");
  assert.equal(auditorCapabilityOf("review"), "auditors");
  assert.equal(auditorCapabilityOf("  "), "auditors");
  assert.equal(auditorCapabilityOf("audit"), "audit");
});

test("B51: through the client, each family's request goes to the model its route names", async () => {
  const config = pickAiRuntimeConfig({
    aiIntegrations: INTEGRATIONS,
    taskRouting: {
      autopilot: { primary: target("a", "writer"), fallbacks: [] },
      provocateurs: { primary: target("a", "wild"), fallbacks: [] },
      guardians: { primary: target("a", "judge"), fallbacks: [] },
      merge: { primary: target("a", "director"), fallbacks: [] },
    },
  });
  const { fetch, calls } = recording(() => Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
  const ai = createFetchAi(config, { fetch });
  for (const capability of ["provocateurs", "guardians", "ghostwriter", "merge"]) await ai.complete({ capability, label: capability, system: "s", user: "u" });
  assert.deepEqual(calls.map((call) => call.body.model), ["wild", "judge", "writer", "director"]);
});
