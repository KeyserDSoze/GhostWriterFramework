import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";
import { fakeNetwork, json, scriptedAi, wikipedia } from "./research-fakes.mjs";

// The Researchers inside the editorial runs (§12, B39, A58, A41, B50): the Director chooses an enabled researcher with a structured request, the
// request is written before the research is asked (`awaiting_research`), the research runs through the engine's one research (`runResearch`, its
// providers, its archive), the run goes on from the right step adopting the report of the request, and a research that cannot be made is a
// truthful state the Director decides on. Fakes only at the boundary: the providers' network and the models.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const QUERY = "Daily meals in Judea in the early first century";

function historianFile(changes = {}) {
  const historian = engine.builtinResearchers("en").find((entry) => entry.id === "researcher:historian");
  return engine.serializeResearcher({ ...historian, enabled: true, ...changes });
}

function bookWith(extra = {}) {
  return new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "researchers/historian.md": historianFile(), ...extra });
}

/** What the Director asks in its first decision: one structured research request (the fields of §12). */
const ASKED = {
  researcher: "researcher:historian",
  mode: "deep",
  query: QUERY,
  questions: ["At what time was the main meal?"],
  reason: "Chapter 2 has a dinner: the meal must be right for the period.",
  period: "early first century AD (not a year zero)",
  place: "rural Judea",
  constraints: ["Ask only about the world: never the plot or the characters."],
  intents: ["encyclopedia"],
  output: "Meal times and foods, with the evidence and its uncertainty.",
  depth: "low",
};

/** The research of the host, over the engine's own research: the researchers of the book, a network faked at the providers, a scripted model, the book's archive. */
function researchHost(store, options = {}) {
  const network = options.network ?? fakeNetwork({ "en.wikipedia.org": wikipedia("Meals_in_Judea", "In Roman-era Judea the main meal was usually eaten in the evening; bread, olives and lentils were common.") }, { environment: "test", pageFetch: false });
  // The research's model answers in the currency of the run's own (one router, one currency).
  const scripted = scriptedAi({ synthesize: () => ({ text: "# Meals in Judea\n\nThe main meal was usually in the evening [1].\n\n## Sources\n\n- https://en.wikipedia.org/wiki/Meals_in_Judea\n\n## Limits\n\nOne encyclopedia; rural practice varied.\n" }) });
  const ai = options.ai ?? { calls: scripted.calls, complete: async (request) => ({ ...(await scripted.complete(request)), currency: "USD" }) };
  const port = engine.createResearchPort({
    researchers: (language) => engine.loadBookResearchers(store, language),
    host: () => ({ environment: "test", network: true, pageFetch: false, internal: true, noWebAi: true, keys: {} }),
    ports: () => ({ ai, noWebAi: ai, network: network.network, internal: engine.bookInternalSources(store), archive: engine.bookStoreResearchArchive(store), now: () => NOW }),
  });
  return { port, network, ai };
}

async function start(store, request = {}) {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    research: { enabled: true, maxRequests: 2, depth: "medium" },
    participants: { provocateurs: [], guardians: [], readers: [], auditors: [], researcher: true },
    ...request,
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return created.state;
}

const decision = (extra = {}) => ({ verdict: "revise", score: 6, summary: "The dinner needs facts.", decisions: [], instructions: ["Fix the dinner."], preserve: [], ...extra });

/** The Director: research in its first decision of round 1, then `then` (its later decisions). */
function director(first, then = () => decision({ verdict: "approve", score: 9, summary: "Approved with the facts." })) {
  return createFakeAutopilotAi({ editorialDecision: (request) => (request.label === "editorial:director:decide" && /Round 1 of/.test(request.user) ? first(request) : then(request)) });
}

/** Every commit of the store, with the status of the run file and of its research requests as each commit wrote them. */
function watchCommits(store) {
  const log = [];
  store.beforeCommit = (changes) => {
    const run = changes.find((change) => /^editorial\/runs\/[^/]+\/run\.json$/.test(change.path) && typeof change.content === "string");
    const state = run ? JSON.parse(run.content) : null;
    log.push({ paths: changes.map((change) => change.path), status: state?.status, research: state?.research?.map((entry) => entry.status) ?? [] });
  };
  return log;
}

const reportsOf = (store) => [...store.files.keys()].filter((path) => /^research\/[^/]+\.md$/.test(path));

test("B39/A58: the Director chooses an enabled researcher with a structured request; it is written before the research is asked, and the report is archived with the run, the round and the step", async () => {
  const store = bookWith();
  const run = await start(store);
  const commits = watchCommits(store);
  const { port, network, ai: researchAi } = researchHost(store);
  const editorialAi = director(() => decision({ research: [ASKED] }));
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);

  // The Director was told which researchers it may choose, with their modes here.
  const decide = editorialAi.calls.find((request) => request.label === "editorial:director:decide");
  assert.match(decide.system, /researcher:historian/);
  assert.match(decide.system, /researcher:deep-research/);
  assert.doesNotMatch(decide.system, /researcher:scientist/, "a researcher that is turned off is not offered");

  const [request] = state.research;
  assert.equal(request.status, "done", JSON.stringify(request));
  assert.equal(request.researcher, "researcher:historian");
  assert.equal(request.mode, "deep");
  assert.equal(request.period, ASKED.period);
  assert.equal(request.place, ASKED.place);
  assert.deepEqual(request.constraints, ASKED.constraints);
  assert.deepEqual(request.intents, ["encyclopedia"]);
  assert.equal(request.output, ASKED.output);
  assert.ok(request.startedAt && request.endedAt, "when it started and ended");
  assert.match(request.report, /^research\/2026-12-01-[a-z0-9-]+\.md$/);

  // Persisted before the call: the run waited (`awaiting_research`, the request `running`) in a commit before the report was saved.
  const waiting = commits.findIndex((entry) => entry.status === "awaiting_research");
  const saved = commits.findIndex((entry) => entry.paths.some((path) => /^research\/[^/]+\.md$/.test(path)));
  assert.ok(waiting >= 0, "the run waited for its research in a commit of its own");
  assert.deepEqual(commits[waiting].research, ["running"]);
  assert.ok(saved > waiting, "the report came after the wait was written");
  assert.notEqual(state.status, "awaiting_research", "the run went on after the research");

  // The report is in the one archive, with where it comes from.
  const entry = engine.readResearchArchiveEntry(request.report, store.files.get(request.report));
  assert.equal(entry.origin.kind, "director");
  assert.equal(entry.origin.requestId, request.id);
  assert.equal(entry.origin.runId, run.config.runId);
  assert.equal(entry.origin.round, 1);
  assert.equal(entry.origin.step, `r1:research:researcher:${request.id}`);
  assert.equal(entry.researcher.id, "researcher:historian");
  assert.equal(entry.sources[0].url, "https://en.wikipedia.org/wiki/Meals_in_Judea");
  // The structured question reached the researcher; only the encyclopedia was asked (the sources the Director allowed).
  assert.match(researchAi.calls.find((call) => /synthesize/.test(call.label)).user, /rural Judea[\s\S]*Ask only about the world/);
  assert.deepEqual(network.hosts(), ["en.wikipedia.org"]);

  // The Director decided again with the report (the last round): its digest, as external data.
  const redecide = editorialAi.calls.find((call) => call.label === "editorial:director:redecide");
  assert.ok(redecide, "the Director decided again with the research");
  assert.match(redecide.user, /RESEARCH «Meals in Judea»/);
  assert.ok(state.usage.calls >= editorialAi.calls.length + researchAi.calls.length, "the research's calls count in the run");
});

test("B39: a run that stopped after its research saved the report adopts it on resume: the research is never asked twice, and its cost is counted once", async () => {
  const store = bookWith();
  const run = await start(store);
  const { port, network, ai: researchAi } = researchHost(store);
  // The first drive stops right after the report is saved: the commit that would record the research fails (a lost connection).
  let fail = false;
  store.beforeCommit = (changes) => {
    if (changes.some((change) => /^research\/[^/]+\.md$/.test(change.path))) fail = true;
    else if (fail && changes.some((change) => change.path.endsWith("/run.json"))) {
      fail = false;
      throw new Error("the connection was lost");
    }
  };
  const editorialAi = director(() => decision({ research: [ASKED] }));
  await assert.rejects(engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId), /connection was lost/);
  const stopped = await engine.readEditorialRunFromStore(store, run.config.runId);
  assert.equal(stopped.state.status, "awaiting_research", "the run says it waits for its research");
  assert.equal(stopped.state.research[0].status, "running");
  assert.equal(reportsOf(store).length, 1);
  const searched = network.requests.length;
  const researchCalls = researchAi.calls.length;

  store.beforeCommit = undefined;
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);
  assert.equal(network.requests.length, searched, "no provider was asked again");
  assert.equal(researchAi.calls.length, researchCalls, "no model call of the research was made again");
  assert.equal(reportsOf(store).length, 1, "no second report");
  const [request] = state.research;
  assert.equal(request.status, "done");
  assert.equal(request.adopted, true);
  assert.equal(request.report, reportsOf(store)[0]);
  assert.equal(request.usage.calls, researchCalls, "the adopted report's calls are counted now, once");
  const researchSteps = state.steps.filter((step) => step.phase === "research");
  assert.equal(researchSteps.length, 1);
  assert.equal(researchSteps[0].usage.calls, researchCalls);
});

test("B39/B50: a researcher that is turned off, a mode it does not allow, a provider out of reach — truthful states the Director decides on; nothing is invented, nothing reaches the canon", async () => {
  // A researcher that is turned off, and a mode the General researcher allows but this one does not: refused before any call, with the reason.
  const store = bookWith();
  const run = await start(store);
  const { port, ai: researchAi, network } = researchHost(store);
  let redecided = null;
  const editorialAi = director(
    () => decision({ research: [{ ...ASKED, researcher: "researcher:scientist" }, { ...ASKED, query: "Bread in Galilee", mode: "internal" }] }),
    (request) => {
      if (request.label === "editorial:director:redecide") redecided = request;
      return decision({ verdict: "needs_author", score: 5, summary: "The facts could not be checked.", questions: ["May I enable the Scientific researcher?"] });
    },
  );
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);
  assert.deepEqual(state.research.map((entry) => entry.status), ["refused", "refused"]);
  assert.match(state.research[0].problem, /turned off/);
  assert.match(state.research[1].problem, /does not work in the internal mode/);
  assert.equal(researchAi.calls.length, 0, "nothing was asked of the research's model");
  assert.equal(network.requests.length, 0, "nothing was asked of the providers");
  assert.ok(redecided, "the Director was told and decided again");
  assert.match(redecided.user, /refused/);
  assert.match(redecided.user, /declare the uncertainty|ask the author/i);
  assert.equal(state.status, "needs_human");
  assert.deepEqual(reportsOf(store), [], "a refused research writes no report");

  // Offline: every provider out of reach. The research fails with its cause, its record has no source, and only the run and the archive change.
  const offline = bookWith();
  const before = new Map(offline.files);
  const second = await start(offline);
  const host = researchHost(offline, { network: fakeNetwork({}, { environment: "test", pageFetch: false }) });
  const asks = director(() => decision({ research: [ASKED] }), () => decision({ verdict: "revise", score: 6, summary: "Going on with the uncertainty declared." }));
  const failed = await engine.driveEditorialRun({ store: offline, ai: (request) => asks.complete(request), research: host.port, now: () => NOW }, second.config.runId);
  const [request] = failed.research;
  assert.equal(request.status, "failed");
  assert.equal(request.errorKind, "offline");
  assert.match(request.problem, /no provider could be reached/);
  assert.equal(request.sources, undefined, "no source is invented");
  assert.equal(request.digest, undefined);
  const changed = [...offline.files.keys()].filter((path) => before.get(path) !== offline.files.get(path));
  assert.ok(changed.every((path) => path.startsWith("editorial/") || path.startsWith("research/")), `only the run and the archive changed: ${changed.join(", ")}`);
  const record = reportsOf(offline).map((path) => engine.readResearchArchiveEntry(path, offline.files.get(path)));
  assert.equal(record.length, 1, "the failed research is recorded in the archive as failed");
  assert.equal(record[0].status, "failed");
  assert.deepEqual(record[0].sources, []);
  assert.notEqual(failed.status, "approved");
});

test("no research loop: research asked again in the second decision of the round is not carried out, and a run asks a research at most once per round", async () => {
  const store = bookWith();
  const run = await start(store);
  const { port, ai: researchAi } = researchHost(store);
  const editorialAi = director(
    () => decision({ research: [ASKED] }),
    (request) => decision({ verdict: "revise", score: 7, summary: "More facts.", ...(request.label === "editorial:director:redecide" ? { research: [{ ...ASKED, query: "Wine in Judea" }] } : {}) }),
  );
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);
  assert.deepEqual(state.research.map((entry) => entry.status), ["done", "skipped"]);
  assert.match(state.research[1].problem, /once per round|no research loop/i);
  assert.equal(state.steps.filter((step) => step.phase === "research").length, 1);
  assert.equal(researchAi.calls.filter((call) => /synthesize/.test(call.label)).length, 1);
  assert.equal(reportsOf(store).length, 1);
});

test("A41: the run's budget is shared — a research may spend only what the run has left after the Director's decisions, and its calls, tokens and cost are counted once in the run", async () => {
  const store = bookWith();
  // 1 round, a materializer and the Director: the decision of the round and its second decision must stay paid for.
  const run = await start(store, { limits: { maxCalls: 6, maxRetries: 0 } });
  const { port, ai: researchAi } = researchHost(store);
  const editorialAi = director(() => decision({ research: [ASKED, { ...ASKED, query: "Wine in Judea in the first century" }] }));
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);
  const research = state.research.filter((entry) => entry.status === "done");
  assert.ok(research.length >= 1, JSON.stringify(state.research));
  const spent = research.reduce((sum, entry) => sum + entry.usage.calls, 0);
  assert.equal(spent, researchAi.calls.length, "every call of the research is counted, once");
  assert.ok(state.usage.calls <= 6, `the run kept within its calls (${state.usage.calls})`);
  assert.equal(state.usage.calls, editorialAi.calls.length + researchAi.calls.length, "the run's calls are its own and its research's, nothing twice");
  assert.equal(typeof state.usage.inputTokens, "number", "the research's tokens are known, so the run's stay known");
  const expected = editorialAi.calls.length * 0.001 + researchAi.calls.length * 0.01;
  assert.ok(Math.abs(state.usage.cost - expected) < 1e-9, `the cost is the sum of both, once (${state.usage.cost} vs ${expected})`);
  assert.ok(state.steps.some((step) => step.phase === "redecide" && step.status === "done"), "the Director's second decision was still paid for");
  assert.ok(state.research.every((entry) => entry.usage === undefined || entry.usage.requests >= 0));
  assert.ok((state.usage.networkRequests ?? 0) >= 1, "the requests to the providers are counted in the run");
});

test("factsBlocking: a version that rests on a research that could not be made is not approved — the author decides", async () => {
  const store = bookWith();
  const run = await start(store, { research: { enabled: true, maxRequests: 1, factsBlocking: true } });
  const host = researchHost(store, { network: fakeNetwork({ "en.wikipedia.org": () => json({ error: "busy" }, 429) }, { environment: "test", pageFetch: false }) });
  const editorialAi = director(() => decision({ research: [ASKED] }));
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: host.port, now: () => NOW }, run.config.runId);
  assert.equal(state.research[0].status, "failed");
  assert.equal(state.research[0].errorKind, "rate-limited");
  assert.equal(state.status, "needs_human");
  assert.equal(state.stop.code, "facts_unverified");
  assert.match(state.stop.message, /could not be verified|not verified/);
});

test("B39 through the autopilot: the run waits for its research in a commit of its own before the research is asked, then goes on with the report", async () => {
  const { TestingAutopilotSession } = await import("../dist/testing/index.js");
  const store = bookWith();
  const run = await start(store);
  const { port, ai: researchAi } = researchHost(store);
  const closeServices = engine.registerEditorialServices(() => ({ research: port }));
  try {
    const commits = watchCommits(store);
    const editorialAi = director(() => decision({ research: [ASKED] }));
    const session = new TestingAutopilotSession({ bookId: "book", store, ai: { complete: (request) => editorialAi.complete(request) }, host: "browser", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
    await session.start({ editorial: { runs: [run.config.runId] } });
    await session.waitForIdle();
    const state = (await engine.readEditorialRunFromStore(store, run.config.runId)).state;
    assert.equal(state.research[0]?.status, "done", JSON.stringify(state.research));
    assert.equal(state.research[0].researcher, "researcher:historian");
    const waiting = commits.findIndex((entry) => entry.status === "awaiting_research");
    const saved = commits.findIndex((entry) => entry.paths.some((path) => /^research\/[^/]+\.md$/.test(path)));
    assert.ok(waiting >= 0 && saved > waiting, "the wait was written before the report");
    assert.deepEqual(commits[waiting].research, ["running"]);
    assert.ok(researchAi.calls.length > 0);
    assert.notEqual(state.status, "awaiting_research");
  } finally {
    closeServices();
  }
});

test("a refused request does not use a research slot: the Director's next request of the run is still carried out", async () => {
  const store = bookWith();
  const run = await start(store, { rounds: { count: 2, mode: "exact" }, research: { enabled: true, maxRequests: 1, depth: "low" } });
  const { port } = researchHost(store);
  const editorialAi = createFakeAutopilotAi({ editorialDecision: (request) => {
    const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
    if (request.label !== "editorial:director:decide") return decision({ verdict: "revise", score: 6 });
    return decision(round === 1 ? { research: [{ ...ASKED, researcher: "researcher:scientist" }] } : { research: [ASKED] });
  } });
  const state = await engine.driveEditorialRun({ store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW }, run.config.runId);
  assert.deepEqual(state.research.map((entry) => [entry.round, entry.status]), [[1, "refused"], [2, "done"]]);
});

test("a researcher that runs only with the author's authorisation: the run waits for her answer (nothing is asked); authorised, the research runs with it; refused, it frees its slot", async () => {
  const store = bookWith({ "researchers/historian.md": historianFile({ approval: "always" }) });
  const run = await start(store);
  const { port, network, ai: researchAi } = researchHost(store);
  const editorialAi = director(() => decision({ research: [ASKED] }));
  const ports = { store, ai: (request) => editorialAi.complete(request), research: port, now: () => NOW };
  const waiting = await engine.driveEditorialRun(ports, run.config.runId);
  assert.equal(waiting.status, "awaiting_human");
  assert.equal(waiting.stop.code, "research_approval");
  assert.match(waiting.stop.message, /authoris/);
  assert.equal(waiting.research[0].status, "needs_approval");
  assert.equal(network.requests.length + researchAi.calls.length, 0, "nothing was asked before her answer");
  assert.deepEqual(await engine.driveEditorialRun(ports, run.config.runId).then((state) => state.status), "awaiting_human", "driving it again changes nothing");

  // Authorised: the run is queued again, and the research runs with the authorisation.
  const answered = await engine.answerResearchApproval(store, run.config.runId, waiting.research[0].id, "approve", NOW);
  assert.equal(answered.status, "queued");
  assert.equal(answered.research[0].status, "requested");
  assert.equal(answered.research[0].approved, true);
  const done = await engine.driveEditorialRun(ports, run.config.runId);
  assert.equal(done.research[0].status, "done", JSON.stringify(done.research[0]));
  assert.ok(researchAi.calls.length > 0);

  // Refused: the request ends refused by the author, and its slot is free again.
  const other = bookWith({ "researchers/historian.md": historianFile({ approval: "always" }) });
  const second = await start(other);
  const host = researchHost(other);
  const asks = director(() => decision({ research: [ASKED] }), () => decision({ verdict: "revise", score: 6, summary: "Going on without it." }));
  const stopped = await engine.driveEditorialRun({ store: other, ai: (request) => asks.complete(request), research: host.port, now: () => NOW }, second.config.runId);
  const refused = await engine.answerResearchApproval(other, second.config.runId, stopped.research[0].id, "refuse", NOW);
  assert.equal(refused.research[0].status, "refused");
  assert.match(refused.research[0].problem, /author refused/);
  const ended = await engine.driveEditorialRun({ store: other, ai: (request) => asks.complete(request), research: host.port, now: () => NOW }, second.config.runId);
  assert.equal(host.network.requests.length, 0);
  assert.notEqual(ended.status, "awaiting_human");
  await assert.rejects(engine.answerResearchApproval(other, second.config.runId, "rq-unknown", "approve", NOW), /no research request rq-unknown waiting/);
});
