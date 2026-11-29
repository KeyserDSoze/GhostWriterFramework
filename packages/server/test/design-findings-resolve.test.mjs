import test from "node:test";
import assert from "node:assert/strict";
import { SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE, readFindingSolving, serverSupportsFindingsResolve } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { rawApi } from "./api-helpers.mjs";

// #134, Phase 2, on the personal server: `POST …/autopilot/start` takes `resolve` (findings of the design resolved together, in a design run), refuses what is not one,
// and the engine resolves them as it does in the browser. The server announces the feature.

const OPTIONS = { readers: false, readersOnPlan: false, specialists: false, pauseAfterPlan: false };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const FINDING = { severity: "major", kind: "timeline", chapters: [2, 3], requires: [3], text: "The ferry runs on a closed day.", proposal: "Move it a day." };

test("#134: the server announces autopilot-design-findings-resolve, refuses what is not a resolve, and resolves findings together in a design run", async () => {
  // The analysis finds the ferry while the design is made; once the author asks to resolve it, the first analysis of that run still finds it, the ones after the rewrite do not.
  const analysis = { calls: 0, until: Number.POSITIVE_INFINITY };
  const ai = createFakeAutopilotAi({ coherence: () => (++analysis.calls <= analysis.until ? { findings: [FINDING], summary: "One thing." } : { findings: [], summary: "The structure holds together." }) });
  await withServer(async (server, client) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.equal(SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE, "autopilot-design-findings-resolve");
    assert.ok(info.features.includes(SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE));
    assert.equal(serverSupportsFindingsResolve(info), true);
    await seededBook(client, "b", { chapters: 0 });
    const api = await rawApi(server);
    await client.startAutopilot("b", { brief: { idea: IDEA }, design: { chapters: 4, workflow: { rubric: true, chapterReview: true, coherence: true } }, options: OPTIONS });
    const designed = await finished(client, "b");
    assert.equal(designed.state.status, "paused", designed.state.lastError?.message);
    const [finding] = designed.state.design.coherence.findings;
    assert.deepEqual([finding.status, finding.owner], ["open", "autopilot"]);

    for (const resolve of ["yes", {}, { findings: [] }, { findings: ["nope"] }, { findings: [finding.id], more: true }, { findings: [finding.id], review: { readerRounds: 2 } }, { findings: [finding.id], review: 3 }]) {
      const answer = await api("POST", "/api/v1/books/b/autopilot/start", { resolve });
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(resolve));
    }
    const alone = await api("POST", "/api/v1/books/b/autopilot/start", { resolve: { findings: [finding.id] }, design: {} });
    assert.deepEqual([alone.status, alone.json?.code], [400, "invalid_request"]);
    const unknown = await api("POST", "/api/v1/books/b/autopilot/start", { resolve: { findings: ["a-00000000"] } });
    assert.deepEqual([unknown.status, unknown.json?.code], [400, "unknown_finding"]);
    assert.equal((await client.autopilot("b")).state.design.startedAt, designed.state.design.startedAt, "nothing started");

    analysis.calls = 0;
    analysis.until = 1;
    const before = designed.activities.length;
    await client.startAutopilot("b", { resolve: { findings: [finding.id], review: { maxRounds: 3 } }, options: { budgetLimit: 5 } });
    const resolved = await finished(client, "b");
    assert.equal(resolved.state.status, "paused", resolved.state.lastError?.message);
    const tasks = resolved.activities.slice(before).map((activity) => activity.task);
    assert.ok(tasks.indexOf("plan-review") >= 0 && tasks.indexOf("plan-review") < tasks.lastIndexOf("plan"), `the director, then the Brainstormer: ${tasks.join(", ")}`);
    assert.equal(tasks.includes("plan-reader"), false, "no reader");
    const after = resolved.state.design.coherence.findings.find((entry) => entry.id === finding.id);
    assert.equal(after.status, "fixed");
    assert.deepEqual(readFindingSolving(after.solving).applied, { run: resolved.state.design.startedAt, at: resolved.state.design.startedAt, solution: "proposal" });
    assert.equal(resolved.state.design.review.maxRounds, 3);
    assert.equal(resolved.state.options.budgetLimit, 5);
  }, { ai });
});
