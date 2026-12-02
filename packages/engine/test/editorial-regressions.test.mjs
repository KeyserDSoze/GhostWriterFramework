import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// A rewrite can make the text worse (§18): when the version of round 3 is worse than the one of round 2, the Director keeps round 2's, the run
// proposes it, and the regression is recorded with the scores that were given (never invented) and the Director's reason.

const NOW = new Date("2026-12-01T10:00:00.000Z");

test("the Director may keep an earlier version over a worse new one, and the regression is tracked (A62)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 3 }));
  const ai = createFakeAutopilotAi({ editorialDecision: (request) => {
    const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
    const ids = [...request.user.matchAll(/- \[([^\]]+#\d+)\]/g)].map((match) => match[1]);
    const decisions = ids.map((id) => ({ id, verdict: "defer", reason: "Later." }));
    if (round < 3) return { verdict: "revise", score: round === 2 ? 8.5 : 6, summary: `Round ${round}.`, decisions, instructions: ["Sharpen the middle."], preserve: [] };
    return { verdict: "approve", score: 7, summary: "Round 3 lost the voice of round 2: round 2's version is kept.", decisions, instructions: [], preserve: [], best_candidate: "cand-r2" };
  } });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 3, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false } }, { createdBy: "author" });
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.equal(state.proposed, "cand-r2", JSON.stringify(state.candidates.map((candidate) => candidate.id)));
  const regression = state.regressions?.find((entry) => entry.round === 3);
  assert.ok(regression, JSON.stringify(state.regressions));
  assert.equal(regression.preferred, "cand-r2");
  assert.equal(regression.preferredScore, 8.5);
  assert.match(regression.reason, /lost the voice/);
  const reread = engine.readEditorialRun(store.files.get(`editorial/runs/${state.config.runId}/run.json`));
  assert.deepEqual(reread.regressions, state.regressions, "the regression is persisted with the run");
});
