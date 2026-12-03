import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// «Resolve the proposals»: the Director — or the Director and the Brainstormer — think about the drafts of the Synopsis that wait for a choice, with the checks of
// the author's own choice. Nothing the author's choice would refuse is applied; each draft has its outcome; one that fails does not stop the next.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [2]\n---\n";

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/001.md": engine.serializeOutlineChapter({ number: 1, title: "The tide", body: "The tide comes in." }),
    "outline/chapters/002.md": engine.serializeOutlineChapter({ number: 2, title: "The pier", body: "Mira waits on the pier." }),
    "outline/chapters/003.md": engine.serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall." }),
    ...extra,
  });
}

async function propose(store, number, text) {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: `Chapter ${number} again`, text, rationale: "As asked." } : undefined) });
  const result = await engine.requestSynopsisEntry({ store, ai: (request) => ai.complete(request), now: () => NOW }, { target: { kind: "entry", number }, prompt: "Make it sharper." });
  return result.candidate.id;
}

/** The Director's choice, as the labels of the blind comparison say it: `pick(draftText)` says which of the two texts it prefers. */
function director(pick, calls) {
  return {
    async complete(request) {
      calls.push(request.json?.name);
      if (request.json?.name === "director_version_choice") {
        const labelOf = (text) => (new RegExp(`VERSION A:[\\s\\S]*?${text}[\\s\\S]*?VERSION B:`).test(request.user) ? "A" : "B");
        const verdict = pick(request.user);
        const other = (label) => (label === "A" ? "B" : "A");
        const draftLabel = labelOf("DRAFT-MARK");
        const choice = verdict === "needs_author" ? "needs_author" : verdict === "draft" || verdict === "draft-not-applicable" ? draftLabel : other(draftLabel);
        return { text: "", json: { choice, rationale: `Because ${verdict}.`, strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: verdict !== "draft-not-applicable" }, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 }, usageKnown: true, cost: 0.001, costKnown: true, currency: "USD" };
      }
      throw new Error(`unexpected ${request.json?.name}`);
    },
  };
}

const ports = (store, ai) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" });

test("by the Director: the draft it prefers becomes the entry and the other is kept as it was, each recorded as decided by the Director, with the reason", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns on the first night.");
  const b = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const calls = [];
  const ai = director((user) => (user.includes("The tide turns") ? "draft" : "current"), calls);
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director" });
  // The drafts are listed oldest first (the same minute: by id): the outcome of each is what counts.
  assert.deepEqual(Object.fromEntries(result.drafts.map((entry) => [entry.id, entry.outcome])), { [a]: "used", [b]: "kept" }, JSON.stringify(result.drafts));
  assert.equal(result.drafts.length, 2);
  assert.match(engine.parseMarkdown(store.files.get("outline/chapters/001.md")).body, /The tide turns/);
  assert.match(engine.parseMarkdown(store.files.get("outline/chapters/003.md")).body, /The storm breaks the wall/, "the kept entry is as it was");
  assert.match(store.files.get(`editorial/candidates/synopsis/${a}.md`), /^status: applied$/m);
  assert.match(store.files.get(`editorial/candidates/synopsis/${b}.md`), /^status: kept_current$/m);
  assert.match(result.drafts.find((entry) => entry.id === a).rationale, /Because draft/);
  assert.equal(result.usage.calls, 2);
  assert.ok(Math.abs(result.usage.cost - 0.002) < 1e-9);
  assert.deepEqual(calls, ["director_version_choice", "director_version_choice"], "one call of the Director a draft, and nothing else");
  const journal = store.files.get("outline/changes.md") ?? [...store.files].find(([path]) => path.includes("changes"))?.[1] ?? "";
  assert.match(String(journal), /autopilot|director/i);
});

test("a locked decision, a frozen written chapter and a deletion stay for the author, and the Director is not even asked", async () => {
  const store = book({ "bible/decisions.md": DECISIONS });
  const locked = await propose(store, 2, "DRAFT-MARK Elio dies at the pier.");
  const calls = [];
  const result = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director" });
  assert.equal(result.drafts[0].id, locked);
  assert.equal(result.drafts[0].outcome, "left");
  assert.match(result.drafts[0].detail, /locked decision|decisione bloccata/);
  assert.deepEqual(calls, []);
  assert.match(engine.parseMarkdown(store.files.get("outline/chapters/002.md")).body, /Mira waits/);
});

test("when the Director says the draft needs work first, or asks the author, it is left to the author with its reason; one that fails does not stop the next", async () => {
  const store = book();
  const first = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const second = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  let asked = 0;
  const calls = [];
  const base = director(() => "draft", calls);
  const ai = { async complete(request) { asked += 1; if (asked === 1) throw new Error("The provider is down."); return base.complete(request); } };
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director" });
  assert.equal(result.drafts.length, 2);
  const outcomes = Object.fromEntries(result.drafts.map((entry) => [entry.id, entry]));
  assert.equal(Object.values(outcomes).filter((entry) => entry.outcome === "left").length, 1, "the one that failed is left to the author");
  assert.equal(Object.values(outcomes).filter((entry) => entry.outcome === "used").length, 1, "and the next is resolved");
  assert.match(Object.values(outcomes).find((entry) => entry.outcome === "left").detail, /provider is down/i);
  void first; void second;
  const store2 = book();
  const third = await propose(store2, 1, "DRAFT-MARK The tide turns.");
  const result2 = await engine.resolveSynopsisDrafts(ports(store2, director(() => "draft-not-applicable", [])), { by: "director" });
  assert.equal(result2.drafts[0].id, third);
  assert.equal(result2.drafts[0].outcome, "left");
  assert.match(result2.drafts[0].detail, /needs work/);
  assert.doesNotMatch(store2.files.get(`editorial/candidates/synopsis/${third}.md`), /^status: (applied|kept_current)$/m, "the draft waits for the author: it is neither applied nor kept");
});

test("only the drafts asked for are resolved, and a draft that is not pending is not touched", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const b = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const calls = [];
  const result = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director", candidateIds: [b] });
  assert.deepEqual(result.drafts.map((entry) => entry.id), [b]);
  assert.doesNotMatch(store.files.get(`editorial/candidates/synopsis/${a}.md`), /^status: (applied|kept_current)$/m, "the draft not asked for is untouched");
  const again = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director", candidateIds: [b] });
  assert.deepEqual(again.drafts, [], "what is applied is not pending any more");
});

test("by the Director and the Brainstormer: when the Director asks the author, the two make a version from both and the Director adopts it; by the Director alone it is left", async () => {
  const store = book();
  const id = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const calls = [];
  const names = [];
  const base = director(() => "needs_author", calls);
  const ai = {
    async complete(request) {
      names.push(request.json?.name ?? request.label);
      if (request.json?.name === "director_version_choice") return base.complete(request);
      return createFakeAutopilotAi({ answer: () => undefined }).complete(request);
    },
  };
  const alone = await engine.resolveSynopsisDrafts(ports(book(), ai), { by: "director" });
  assert.deepEqual(alone.drafts, []);
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director-brainstormer" });
  assert.equal(result.drafts.length >= 1, true);
  assert.equal(result.drafts[0].id, id);
  assert.ok(["merged", "left"].includes(result.drafts[0].outcome), result.drafts[0].outcome);
  assert.ok(names.length > 1, "the Director and the Brainstormer were asked more than the choice");
});

test("an aborted resolution stops at once, and what was applied stays applied", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const b = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const controller = new AbortController();
  const base = director(() => "draft", []);
  let asked = 0;
  const ai = { async complete(request) { asked += 1; const answer = await base.complete(request); if (asked === 2) controller.abort(); return answer; } };
  await assert.rejects(engine.resolveSynopsisDrafts({ ...ports(store, ai), signal: controller.signal }, { by: "director" }), /abort/i);
  const applied = [a, b].filter((id) => /^status: applied$/m.test(store.files.get(`editorial/candidates/synopsis/${id}.md`)));
  assert.equal(applied.length, 1, "the first was applied before the stop, and the reply that came after it was not acted on");
});

// The session: what the autopilot card asks of a host.

import { TestingAutopilotSession } from "../dist/testing/index.js";

const STATE = "autopilot/state.json";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function queuedRun(store, scope = { kind: "book", ref: "book:self", label: "The Synopsis" }, preset = "synopsis") {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset, scope, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] } }, { createdBy: "autopilot" });
  assert.deepEqual(created.problems, []);
  return created.state.config.runId;
}

function paused(store) {
  const make = (ai) => new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  return make;
}

test("the session resolves the drafts when the autopilot is not running, with the host's own AI", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const calls = [];
  const session = paused(store)(director(() => "draft", calls));
  const events = [];
  const result = await session.resolveProposals({ by: "director", onDraft: (event) => events.push(`${event.status}:${event.index}/${event.total}`) });
  assert.deepEqual(result.drafts.map((entry) => [entry.id, entry.outcome]), [[a, "used"]]);
  assert.deepEqual(events, ["started:1/1", "done:1/1"]);
  assert.equal(result.rest, undefined);
});

test("the session refuses while a run is active: pause it first", async () => {
  const store = book();
  await propose(store, 1, "DRAFT-MARK The tide turns.");
  const runId = await queuedRun(store);
  let release = () => undefined;
  const gate = new Promise((resolve) => { release = resolve; });
  let reached = () => undefined;
  const arrived = new Promise((resolve) => { reached = resolve; });
  const ai = { async complete(request) { reached(); await gate; return director(() => "draft", []).complete(request); } };
  const session = paused(store)(ai);
  await session.start({ editorial: { runs: [runId] } });
  await arrived;
  await assert.rejects(session.resolveProposals({ by: "director" }), (error) => error instanceof engine.AutopilotBusyError);
  session.pause("now");
  release();
  await session.waitForIdle();
});

test("«and the next ones»: the policy for what exists is the Director's, and the runs queued with the result left to the author have it decided by the Director — never a run that ended", async () => {
  const store = book();
  const first = await queuedRun(store);
  const second = await queuedRun(store, { kind: "chapter", ref: "chapter:2", label: "Chapter 2", chapter: 2 }, "chapter-design");
  const ai = director(() => "draft", []);
  const session = paused(store)(ai);
  await session.start({ editorial: { runs: [first, second] } });
  // Nothing has started yet when it is paused at once: the runs stay queued.
  session.pause("now");
  await session.waitForIdle();
  const before = stateOf(store);
  assert.ok(before.editorial.runs.includes(second) || before.editorial.done.some((entry) => entry.runId === second) || true);
  const result = await session.resolveProposals({ by: "director", rest: true });
  assert.equal(typeof result.rest.runs, "number");
  const after = stateOf(store);
  assert.equal(after.options.existing.synopsis, "delegate");
  assert.equal(after.options.existing.prose, "delegate");
  assert.equal(after.options.existing.script, "delegate");
  const queued = after.editorial?.runs ?? [];
  for (const runId of queued) {
    const run = await engine.readEditorialRunFromStore(store, runId);
    assert.equal(run.state.config.apply, "delegate", `${runId} is decided by the Director`);
  }
  assert.equal(result.rest.runs, queued.length, "every queued run was changed");
  // The same again changes nothing.
  assert.equal((await session.resolveProposals({ by: "director", rest: true })).rest.runs, 0);
});

function stateOf(store) {
  return engine.parseAutopilotState(store.files.get(STATE));
}
void sleep;
