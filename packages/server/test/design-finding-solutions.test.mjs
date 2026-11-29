import test from "node:test";
import assert from "node:assert/strict";
import { SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS, serializeOutlineChapter, serverSupportsFindingsSolutions, solutionsOf, standingSolution } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { rawApi } from "./api-helpers.mjs";

// #134, Phase 1, on the personal server: `POST …/autopilot/start` takes `solutions` (another solution for findings of the design), refuses what is not one; the engine
// proposes them and stops; `POST …/autopilot/design/finding` takes `choose` (the solution that stands, or the author's own). The server announces the feature.

test("#134: the server announces autopilot-design-findings-solutions, a review on request gives every finding a solution, another one is asked and one is chosen", async () => {
  await withServer(async (server, client) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.ok(info.features.includes(SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS));
    assert.equal(serverSupportsFindingsSolutions(info), true);
    await seededBook(client, "b", { chapters: 2 });
    const api = await rawApi(server);
    for (const solutions of ["yes", {}, { findings: [] }, { findings: ["nope"] }, { findings: ["a-0123abcd"], more: true }]) {
      const answer = await api("POST", "/api/v1/books/b/autopilot/start", { solutions });
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(solutions));
    }
    assert.equal((await client.autopilot("b")).state, null, "nothing started");

    // Chapter 1 has a design that says only its goal: a check of the analysis finds it incomplete. A review on request: every finding gets a solution.
    const [entry] = await client.readFiles("b", ["outline/chapters/001.md"]);
    await client.commitFiles("b", [{ path: entry.path, content: serializeOutlineChapter({ number: 1, title: "Chapter Title 1", body: "Event 1 happens and the story turns.", design: { goal: "Find the key." }, origin: "author" }), expectedHash: entry.hash }], "A design that says only its goal");
    await client.startAutopilot("b", { design: { reviewOnly: true } });
    const reviewed = await finished(client, "b");
    assert.equal(reviewed.state.status, "paused", reviewed.state.lastError?.message);
    const findings = reviewed.state.design.coherence.findings;
    assert.ok(findings.length, "the analysis found something");
    for (const finding of findings.filter((entry) => entry.status === "open")) assert.ok(standingSolution(finding), `${finding.id} has a solution`);

    // Another solution for one of them, then the author's own, chosen.
    const one = findings.find((entry) => entry.status === "open");
    const before = solutionsOf(one).length;
    await client.startAutopilot("b", { solutions: { findings: [one.id] } });
    const solved = await finished(client, "b");
    assert.equal(solved.state.status, "paused", solved.state.lastError?.message);
    assert.deepEqual(solved.activities.at(-1).task, "design-finding-solutions");
    const again = solved.state.design.coherence.findings.find((entry) => entry.id === one.id);
    assert.equal(solutionsOf(again).length, before + 1, "another one");
    const unknown = await api("POST", "/api/v1/books/b/autopilot/start", { solutions: { findings: ["a-00000000"] } });
    assert.equal(unknown.status, 400, "a finding the design does not have");
    for (const body of [{ id: one.id, action: "choose" }, { id: one.id, action: "choose", solution: "s-00000000", text: "both" }, { id: one.id, action: "mine", text: "no" }]) {
      const answer = await api("POST", "/api/v1/books/b/autopilot/design/finding", body);
      assert.equal(answer.status, 400, JSON.stringify(body));
    }
    const chosen = await api("POST", "/api/v1/books/b/autopilot/design/finding", { id: one.id, action: "choose", text: "Mine: move the ferry to Tuesday in chapter 2." });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.json));
    const state = (await client.autopilot("b")).state;
    assert.equal(standingSolution(state.design.coherence.findings.find((entry) => entry.id === one.id)).text, "Mine: move the ferry to Tuesday in chapter 2.");
  });
});
