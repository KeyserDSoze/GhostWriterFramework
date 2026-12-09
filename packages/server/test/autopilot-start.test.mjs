import test from "node:test";
import assert from "node:assert/strict";
import { EDITORIAL_FINAL_STATUSES, PILOT_STAGES, createEditorialRun, pilotPreset, preparePilotRuns, remoteBookStore, splitStage } from "narrarium-engine";
import { pilotFixtureRoster } from "narrarium-engine/testing";
import * as testing from "../dist/testing.mjs";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { rawApi } from "./api-helpers.mjs";

// `POST …/autopilot/start` takes what a start is (`brief`, `options`, `limits`, `force`, `editorial`, `acknowledgePlanningGate`, `continueQualityReview`) and refuses
// anything else whole: a key the route would not read is never dropped in silence, the run would be another one than the one asked. The engine decides what a start
// does and refuses what it cannot begin (`AutopilotStartError`); these tests are about what the route accepts and answers.

const OPTIONS = { readers: false, readersOnPlan: false, specialists: false };
const startRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/start`;

test("the engine's AutopilotStartError is a refusal with its own code and message: 400 invalid_request, 409 no_description", () => {
  for (const [code, status] of [["invalid_request", 400], ["no_description", 409]]) {
    const message = `Message of ${code}.`;
    const mapped = testing.errorStatus(new testing.AutopilotStartError(code, message));
    assert.deepEqual([mapped.status, mapped.code, mapped.message, mapped.requestId], [status, code, message, undefined]);
  }
});

test("a start that carries anything but what a start is, is refused whole with 400 invalid_request, and nothing starts or is written", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b");
    const api = await rawApi(server);
    const bodies = [
      { design: true },
      { design: false },
      { design: { chapters: 3 }, options: OPTIONS },
      { merge: { version: "history/design/2020-01-01T00-00-00-000Z-run.json", chapters: [1] } },
      { solutions: { findings: ["a-00000000"] } },
      { resolve: { findings: ["a-00000000"] } },
      { afterRestart: true },
      { brief: { idea: "A harbor of glass." }, option: OPTIONS },
    ];
    for (const body of bodies) {
      const answer = await api("POST", startRoute(), body);
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(body));
      assert.match(answer.json.message, /cannot be sent here/, JSON.stringify(body));
    }
    const snapshot = await client.autopilot("b");
    assert.deepEqual([snapshot.running, snapshot.state], [false, null], "nothing started");
    const [description] = await client.readFiles("b", ["outline/book.md"]);
    assert.equal(description, undefined, "the brief of a refused start is not written");
  });
});

test("an `editorial` start takes the runs it names and the autopilot works them; one that is not one, or names a run the book does not have, is 400 invalid_request", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b");
    const api = await rawApi(server);
    for (const editorial of ["run-abcdef", { runs: [] }, { runs: ["not a run"] }]) {
      const answer = await api("POST", startRoute(), { editorial });
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(editorial));
    }
    const missing = await api("POST", startRoute(), { editorial: { runs: ["run-0000000000"] } });
    assert.deepEqual([missing.status, missing.json?.code], [400, "invalid_request"], "the engine's refusal of a run the book does not have");
    assert.match(missing.json.message, /run-0000000000/);

    const created = await createEditorialRun({ store: remoteBookStore(client, "b"), now: () => new Date() }, { preset: "brainstorm", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: {}, participants: {}, limits: { maxCalls: 1 } }, { createdBy: "author" });
    assert.deepEqual(created.problems, []);
    const runId = created.state.config.runId;
    const started = await api("POST", startRoute(), { editorial: { runs: [runId] }, options: OPTIONS });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const done = await finished(client, "b");
    assert.ok(done.state.editorial?.done.some((entry) => entry.runId === runId), JSON.stringify(done.state.editorial ?? done.state.lastError));
    const [file] = await client.readFiles("b", [`editorial/runs/${runId}/run.json`]);
    assert.ok(EDITORIAL_FINAL_STATUSES.includes(JSON.parse(file.content).status), "the autopilot took the run to its end");
  });
});

test("B04: an `editorial` start may carry the selection of the pilot with its plan in `options.pilot`: the personal server keeps them and drives the units as the browser does; a selection that is not one is 400", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b");
    const api = await rawApi(server);
    const store = remoteBookStore(client, "b");
    const plan = pilotPreset("auto-design", { roster: pilotFixtureRoster("en"), chapters: [1], gating: "skip" });
    for (const stage of PILOT_STAGES) plan.stages[stage].squad = `builtin-${splitStage(stage).family}-minimal`;
    plan.directorMayApprove = true;
    const prepared = await preparePilotRuns(store, plan, { now: new Date() });
    assert.deepEqual(prepared.problems, []);
    assert.deepEqual(prepared.runs, [], "the runs of the units are made when their turn comes");
    const refused = await api("POST", startRoute(), { editorial: { runs: [], selection: { input: { phases: [] } } }, options: OPTIONS });
    assert.deepEqual([refused.status, refused.json?.code], [400, "invalid_request"]);
    assert.match(refused.json.message, /selection/);
    const started = await api("POST", startRoute(), { editorial: { runs: [], purpose: "campaign", selection: prepared.selection }, options: { ...OPTIONS, ...prepared.options } });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const done = await finished(client, "b");
    const editorial = done.state.editorial;
    assert.deepEqual(editorial?.selection?.input.chapters, [1], JSON.stringify(editorial ?? done.state.lastError));
    assert.ok(editorial.selection.units.some((unit) => unit.stage === "design-create"), "the unit of the first stage was made");
    assert.equal(done.state.options.pilot?.stages["design-create"].squad, "builtin-design-minimal", "the plan is kept in the options");
    assert.ok(done.summary?.pilot?.next?.headline, "the summary carries what the engine says is next");
  });
});

test("A09: a start of a book that has no description begins with the overview the room proposes: an editorial run, nothing planned or written", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "bare", { chapters: 0 });
    const api = await rawApi(server);
    const started = await api("POST", startRoute("bare"), { options: OPTIONS });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const overview = await finished(client, "bare");
    assert.equal(overview.state.editorial?.purpose, "overview", overview.state.lastError?.message);
    assert.deepEqual(overview.activities.map((activity) => activity.task).filter((task) => task !== "editorial"), [], "only the editorial run: nothing planned or written");
    const [description] = await client.readFiles("bare", ["outline/book.md"]);
    assert.equal(description, undefined, "the description is a proposal, never written");
  });
});
