import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// §9.1: the payload hooks. A level registers its hooks once; the loop asks for them by the payload kind of the run's preset. Without hooks (or with hooks that say
// nothing) a run is exactly what it was.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const entry = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\n---\n\nMira returns to the harbour.\n`;

function book() {
  return new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/001.md": entry });
}

async function run(ai, over = {}) {
  const store = book();
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: ["standard-general"], auditors: [] }, ...over }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return { state, store };
}

test("no hooks: a registry with nothing for the kind changes nothing", async () => {
  assert.deepEqual(editorial.payloadHooks("chapter-design"), {});
  const ai = createFakeAutopilotAi();
  const { state } = await run(ai);
  assert.ok(["approved", "completed_proposed"].includes(state.status));
  assert.ok(ai.calls.some((call) => call.label === "editorial:chapter-design:materialize"));
});

test("readerTool, readReader, directorBlock and materializerRules reach the reader, the Director and the maker", async () => {
  const off = editorial.registerPayloadHooks("chapter-design", {
    readerTool: (base) => ({ ...base, description: `${base.description} WITH-SCENES` }),
    readReader: (value, reader, base) => ({ ...base, scenes: [{ key: "s1", score: 7, weakness: `${reader.name} says flat` }] }),
    directorBlock: (state, round) => `SCENE-VOTES-BLOCK round ${round} of ${state.config.rounds.count}`,
    materializerRules: (config, round) => `ONLY-REWRITE-LISTED-SCENES (${config.preset}, round ${round})`,
  });
  try {
    const ai = createFakeAutopilotAi();
    const { state } = await run(ai);
    const reading = ai.calls.find((call) => call.label.startsWith("editorial:reader:"));
    assert.match(reading.json.description, /WITH-SCENES$/);
    const [scene] = state.rounds[0].judgements[0].scenes;
    assert.deepEqual({ key: scene.key, score: scene.score }, { key: "s1", score: 7 });
    assert.match(scene.weakness, / says flat$/);
    assert.match(ai.calls.find((call) => call.label === "editorial:director:decide").user, /SCENE-VOTES-BLOCK round 1 of 1/);
    assert.match(ai.calls.find((call) => call.label === "editorial:chapter-design:materialize").system, /ONLY-REWRITE-LISTED-SCENES \(chapter-design, round 1\)/);
  } finally {
    off();
  }
  assert.deepEqual(editorial.payloadHooks("chapter-design"), {}, "the returned function removes the hooks");
});

test("hooks of another kind are not asked", async () => {
  const off = editorial.registerPayloadHooks("script", { directorBlock: () => "NEVER-FOR-DESIGN" });
  try {
    const ai = createFakeAutopilotAi();
    await run(ai);
    assert.doesNotMatch(ai.calls.find((call) => call.label === "editorial:director:decide").user, /NEVER-FOR-DESIGN/);
  } finally {
    off();
  }
});

test("materializeSegments makes the version in several calls; the loop writes the candidate and counts the usage; null leaves the single call", async () => {
  const seen = [];
  const off = editorial.registerPayloadHooks("chapter-design", {
    async materializeSegments(context) {
      seen.push({ round: context.step.round, final: context.final, base: context.working.id, hasSystem: context.system.length > 0, stable: context.stable("extended").length > 0 });
      let reply;
      const first = await context.call({ capability: "ghostwriter", label: "segment:1", system: context.system, user: "segment one", json: editorial.materializerTool("chapter-design"), cacheKey: context.cacheKey }, (response) => {
        reply = editorial.readMaterializerReply(response.json, "chapter-design", context.working.payload);
      });
      if (first.error || !reply) return { status: "failed", reason: first.error ?? "no reply", attempts: first.attempts, usage: first.usage };
      return { status: "done", reply, attempts: first.attempts, usage: first.usage };
    },
  });
  try {
    const ai = createFakeAutopilotAi();
    const { state, store } = await run(ai);
    assert.deepEqual(seen, [{ round: 1, final: false, base: "base", hasSystem: true, stable: true }]);
    assert.ok(ai.calls.some((call) => call.label === "segment:1"));
    assert.ok(!ai.calls.some((call) => call.label === "editorial:chapter-design:materialize"), "the single call was not made");
    const candidate = state.candidates.find((entry) => entry.origin === "round");
    assert.ok(candidate, "the candidate of the round is recorded");
    assert.ok(await store.read(candidate.path), "and its file is written");
    assert.ok(state.usage.calls >= 3, "the segment call counts in the run's usage");
  } finally {
    off();
  }

  const calls = [];
  const none = editorial.registerPayloadHooks("chapter-design", { materializeSegments: async () => { calls.push("asked"); return null; } });
  try {
    const ai = createFakeAutopilotAi();
    await run(ai);
    assert.deepEqual(calls, ["asked"]);
    assert.ok(ai.calls.some((call) => call.label === "editorial:chapter-design:materialize"), "null: the loop makes the one call");
  } finally {
    none();
  }
});

test("a failed segmented materialize fails the step with its reason", async () => {
  const off = editorial.registerPayloadHooks("chapter-design", { materializeSegments: async () => ({ status: "failed", reason: "scene 2 could not be written", attempts: 1 }) });
  try {
    const { state } = await run(createFakeAutopilotAi());
    assert.equal(state.status, "failed");
    assert.match(state.stop.message, /scene 2 could not be written/);
  } finally {
    off();
  }
});
