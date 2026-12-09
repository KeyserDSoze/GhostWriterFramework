import test from "node:test";
import assert from "node:assert/strict";
import { PILOT_STAGES, splitStage } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { finished } from "./fake-provider.mjs";
import { withServer } from "./helpers.mjs";
import { rawApi } from "./api-helpers.mjs";
import { mcpFixture } from "./mcp-helpers.mjs";
import { done, refused } from "./mcp-outline-helpers.mjs";

// WP7 (docs-internal/autopilot-squads-spec.md §9.2): the pilot on the personal server — the squads and the pilot on the book's MCP, `PATCH …/autopilot/pilot` and `resolve` with `level`.

const pilotRoute = (bookId = "glass") => `/api/v1/books/${bookId}/autopilot/pilot`;

function approving() {
  return createFakeAutopilotAi({ editorialDecision: () => ({ verdict: "approve", score: 9.5, summary: "It holds.", decisions: [], instructions: [], preserve: [] }) });
}

test("list_squads lists the built-in squads and the defaults of the six stages' families; describe_squad says a round in words and refuses a squad of another family", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const listed = done(await rpc.call("list_squads"));
    assert.deepEqual(Object.keys(listed.defaults).sort(), ["design", "scripting", "writing"]);
    assert.ok(listed.squads.length >= 9, "Complete, Light and Minimal of each family");
    assert.ok(listed.squads.every((squad) => squad.builtin), "the book has none of its own");
    assert.equal(listed.squads.filter((squad) => squad.default).length, 3);
    assert.deepEqual(done(await rpc.call("list_squads", { family: "writing" })).squads.map((squad) => squad.family), ["writing", "writing", "writing"]);
    const one = done(await rpc.call("list_squads", { squad: listed.defaults.scripting }));
    assert.equal(one.squad.id, listed.defaults.scripting);
    assert.ok(one.squad.create && one.squad.validate);
    refused(await rpc.call("list_squads", { squad: "squad-nobody" }), "not_found");

    const described = done(await rpc.call("describe_squad", { stage: "scripting-create", units: 3 }));
    assert.equal(described.squad.id, listed.defaults.scripting);
    assert.ok(described.round.lines.length > 0);
    assert.equal(described.round.estimate.units, 3);
    assert.ok(described.round.text.length > 20);
    refused(await rpc.call("describe_squad", { stage: "writing-create", squad: listed.defaults.design }), "invalid_arguments");
  });
});

test("pilot_status says there is no plan; pilot_plan previews a preset without writing, and starts it only with `start`; the consent is never given", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    assert.equal(done(await rpc.call("pilot_status")).plan, null);
    const preview = done(await rpc.call("pilot_plan", { preset: "auto-design", chapters: [1] }));
    assert.equal(preview.started, false);
    assert.equal(preview.plan.directorMayApprove, false, "a preset never ticks the consent");
    assert.deepEqual(preview.stages, ["design-create", "design-validate"]);
    assert.equal(done(await rpc.call("pilot_plan", { preset: "auto-book", chapters: [1] })).needsConsent, true, "a plan that goes on by itself and has the Director decide waits for the author's consent");
    assert.deepEqual((await client.autopilot(bookId)).state, null, "a preview writes nothing");
    assert.match((await rpc.call("pilot_plan", { preset: "nope" })).error.message, /preset/);
  }, { ai: approving() });
});

test("PATCH …/autopilot/pilot edits the plan of a pilot that exists: no plan is 409 no_pilot, an unknown key 400, a squad of another family 400 with its problems, a done stage's change 409 stage_locked, and the consent is the author's", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const api = await rawApi(server);
    const none = await api("PATCH", pilotRoute(bookId), { stopAfter: "design-create" });
    assert.deepEqual([none.status, none.json?.code], [409, "no_pilot"]);
    done(await rpc.call("pilot_plan", { preset: "step-by-step", chapters: [1], start: true }));
    await finished(client, bookId);
    const unknown = await api("PATCH", pilotRoute(bookId), { squads: {} });
    assert.deepEqual([unknown.status, unknown.json?.code], [400, "invalid_request"]);
    const locked = await api("PATCH", pilotRoute(bookId), { stages: { "writing-create": { squad: "builtin-writing-light" } } });
    assert.deepEqual([locked.status, locked.json?.code, locked.json?.problems?.[0]?.code], [409, "stage_locked", "stage-done"], "the seeded book is written already: its writing stage is done");
    const wrong = await api("PATCH", pilotRoute(bookId), { stages: { "scripting-create": { squad: "builtin-writing-light" } } });
    assert.deepEqual([wrong.status, wrong.json?.code], [400, "invalid_request"]);
    assert.deepEqual(wrong.json.problems.map((problem) => problem.code), ["wrong-family"]);
    const edited = await api("PATCH", pilotRoute(bookId), { stages: { "scripting-create": { squad: "builtin-scripting-light" } }, stopAfter: "scripting-validate", validate: "each" });
    assert.equal(edited.status, 200, JSON.stringify(edited.json));
    assert.equal(edited.json.plan.stages["scripting-create"].squad, "builtin-scripting-light");
    assert.equal(edited.json.plan.stopAfter, "scripting-validate");
    assert.equal(edited.json.plan.validate, "each");
    assert.equal(edited.json.snapshot.summary.pilot.plan.stopAfter, "scripting-validate", "the summary carries the pilot the engine computes");
    const consent = await api("PATCH", pilotRoute(bookId), { directorMayApprove: true });
    assert.equal(consent.status, 200, "the app sends the consent through the same route");
    assert.equal(consent.json.plan.directorMayApprove, true);
    const stored = (await client.autopilot(bookId)).state.options.pilot;
    assert.equal(stored.stages["scripting-create"].squad, "builtin-scripting-light", "saved at once, in the book");
  }, { ai: approving() });
});

test("pilot_edit changes the plan like the route and cannot give the consent; a refused change writes nothing and says why", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    refused(await rpc.call("pilot_edit", { stopAfter: "design-create" }), "no_pilot");
    done(await rpc.call("pilot_plan", { preset: "step-by-step", chapters: [1], start: true }));
    await finished(client, bookId);
    const consent = await rpc.call("pilot_edit", { directorMayApprove: true });
    assert.match(consent.error?.message ?? consent.text, /directorMayApprove/, "the consent is not an argument of the tool");
    const bad = done(await rpc.call("pilot_edit", { stages: { "scripting-create": { squad: "builtin-writing-light" } }, stopAfter: "scripting-validate" }));
    assert.equal(bad.saved, false);
    assert.deepEqual(bad.problems.map((problem) => problem.code), ["wrong-family"]);
    assert.equal((await client.autopilot(bookId)).state.options.pilot.stopAfter, null, "nothing of a refused edit is written");
    const good = done(await rpc.call("pilot_edit", { stages: { "scripting-create": { squad: "builtin-scripting-minimal" } }, stopAfter: "scripting-validate" }));
    assert.equal(good.saved, true);
    const status = done(await rpc.call("pilot_status"));
    assert.equal(status.plan.stopAfter, "scripting-validate");
    assert.equal(status.plan.stages["scripting-create"].squad, "builtin-scripting-minimal");
    assert.ok(PILOT_STAGES.every((stage) => status.progress[stage] && splitStage(stage)));
  }, { ai: approving() });
});

test("editorial_start takes `squad` and `stage` as a shorthand for the lineup of that stage, what is sent besides overrides it, and a squad of another family or a preset the stage does not run is refused", async () => {
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    refused(await rpc.call("editorial_start", { preset: "chapter-scripting", chapter: 1, squad: "builtin-scripting-minimal" }), "invalid_input", /go together/);
    refused(await rpc.call("editorial_start", { preset: "chapter-writing", chapter: 1, squad: "builtin-scripting-minimal", stage: "scripting-create" }), "invalid_input", /not a scripting create run/);
    refused(await rpc.call("editorial_start", { preset: "chapter-scripting", chapter: 1, squad: "builtin-writing-minimal", stage: "scripting-create" }), "invalid_input", /is for writing/);
    const started = done(await rpc.call("editorial_start", { preset: "chapter-scripting", chapter: 1, squad: "builtin-scripting-minimal", stage: "scripting-create", rounds: 1, maxCalls: 40 }));
    const run = JSON.parse((await client.readFiles(bookId, [`editorial/runs/${started.started}/run.json`]))[0].content);
    assert.equal(run.config.rounds.count, 1, "what is sent overrides the squad");
    assert.equal(run.config.limits.maxCalls, 40);
    assert.equal(run.config.apply, "ask", "a create stage ends with a proposal");
  }, { ai: approving() });
});

test("resolve takes `level` (design, scripting, writing), refuses another, and the status says which level was decided", async () => {
  await withServer(async (server, client) => {
    const { bookId } = await mcpFixture(server, client);
    const api = await rawApi(server);
    const bad = await api("POST", `/api/v1/books/${bookId}/autopilot/resolve`, { by: "director", level: "poetry" });
    assert.deepEqual([bad.status, bad.json?.code], [400, "invalid_request"]);
    for (const level of ["scripting", "writing"]) {
      const started = await client.resolveProposals(bookId, { by: "director", level });
      assert.equal(started.level, level);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    assert.equal((await client.resolveProposalsStatus(bookId)).level, "writing");
  }, { ai: approving() });
});
