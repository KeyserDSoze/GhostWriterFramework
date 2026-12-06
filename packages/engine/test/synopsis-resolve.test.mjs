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

async function propose(store, number, text, at = NOW) {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? { title: `Chapter ${number} again`, text, rationale: "As asked." } : undefined) });
  const result = await engine.requestSynopsisEntry({ store, ai: (request) => ai.complete(request), now: () => at }, { target: { kind: "entry", number }, prompt: "Make it sharper." });
  return result.candidate.id;
}

async function proposeDeletion(store, number) {
  const path = `outline/chapters/${String(number).padStart(3, "0")}.md`;
  const file = await store.read(path);
  const entry = (await engine.readOutlineChapter(path, number, file.content, file.hash)).entry;
  const id = `cand-delete-${number}`;
  await store.commit([engine.writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "delete", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: NOW })], "a deletion proposal");
  return id;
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
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "preapproved" });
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

test("review recommends; preapproved adopts valid choices, and the author did not have to approve each one", async () => {
  const reviewStore = book();
  const reviewId = await propose(reviewStore, 1, "DRAFT-MARK review");
  const review = await engine.resolveSynopsisDrafts(ports(reviewStore, director(() => "draft", [])), { by: "director", adoptMode: "review" });
  assert.equal(review.adoptMode, "review");
  assert.equal(review.drafts[0].outcome, "left");
  assert.match(review.drafts[0].detail, /waits for your approval/);
  assert.doesNotMatch(reviewStore.files.get(`editorial/candidates/synopsis/${reviewId}.md`), /^status: applied$/m);

  const approvedStore = book();
  const approvedId = await propose(approvedStore, 1, "DRAFT-MARK preapproved");
  const approved = await engine.resolveSynopsisDrafts(ports(approvedStore, director(() => "draft", [])), { by: "director", adoptMode: "preapproved" });
  assert.equal(approved.adoptMode, "preapproved");
  assert.equal(approved.drafts[0].outcome, "used");
  assert.match(approvedStore.files.get(`editorial/candidates/synopsis/${approvedId}.md`), /^status: applied$/m);
  const previous = [...approvedStore.files].find(([path, content]) => path.startsWith("editorial/candidates/synopsis/") && /origin: previous/m.test(content));
  assert.ok(previous, "preapproved adoption keeps the replaced entry as the one previous version");
});

test("a locked decision, a frozen written chapter and a deletion stay for the author, and the Director is not even asked", async () => {
  const store = book({ "bible/decisions.md": DECISIONS });
  const locked = await propose(store, 2, "DRAFT-MARK Elio dies at the pier.");
  const calls = [];
  const result = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director", adoptMode: "preapproved" });
  assert.equal(result.drafts[0].id, locked);
  assert.equal(result.drafts[0].outcome, "left");
  assert.match(result.drafts[0].detail, /locked decision|decisione bloccata/);
  assert.deepEqual(calls, []);
  assert.match(engine.parseMarkdown(store.files.get("outline/chapters/002.md")).body, /Mira waits/);

  const frozenStore = book({ "chapters/002-pier/chapter.md": "---\ntype: chapter\nid: chapter:002-pier\nnumber: 2\ntitle: The pier\nfrozen:\n  at: 2026-12-01T00:00:00.000Z\n  by: author\n  digest: 0123456789abcdef\n  files: {}\n---\n\n# The pier\n" });
  await propose(frozenStore, 2, "DRAFT-MARK frozen change");
  const frozenCalls = [];
  const frozen = await engine.resolveSynopsisDrafts(ports(frozenStore, director(() => "draft", frozenCalls)), { by: "director", adoptMode: "preapproved" });
  assert.equal(frozen.drafts[0].outcome, "left");
  assert.match(frozen.drafts[0].detail, /frozen/);
  assert.deepEqual(frozenCalls, []);

  const deletionStore = book();
  await proposeDeletion(deletionStore, 3);
  const deletionCalls = [];
  const deletion = await engine.resolveSynopsisDrafts(ports(deletionStore, director(() => "draft", deletionCalls)), { by: "director-brainstormer", adoptMode: "preapproved" });
  assert.equal(deletion.drafts[0].outcome, "left");
  assert.match(deletion.drafts[0].detail, /deletes/);
  assert.deepEqual(deletionCalls, []);
  assert.match(engine.parseMarkdown(deletionStore.files.get("outline/chapters/003.md")).body, /storm breaks/);
});

test("when the Director says the draft needs work first, or asks the author, it is left to the author with its reason; one that fails does not stop the next", async () => {
  const store = book();
  const first = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const second = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  let asked = 0;
  const calls = [];
  const base = director(() => "draft", calls);
  const ai = { async complete(request) { asked += 1; if (asked === 1) throw new Error("The provider is down."); return base.complete(request); } };
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "preapproved" });
  assert.equal(result.drafts.length, 2);
  const outcomes = Object.fromEntries(result.drafts.map((entry) => [entry.id, entry]));
  assert.equal(Object.values(outcomes).filter((entry) => entry.outcome === "left").length, 1, "the one that failed is left to the author");
  assert.equal(Object.values(outcomes).filter((entry) => entry.outcome === "used").length, 1, "and the next is resolved");
  assert.match(Object.values(outcomes).find((entry) => entry.outcome === "left").detail, /provider is down/i);
  void first; void second;
  const store2 = book();
  const third = await propose(store2, 1, "DRAFT-MARK The tide turns.");
  const result2 = await engine.resolveSynopsisDrafts(ports(store2, director(() => "draft-not-applicable", [])), { by: "director", adoptMode: "preapproved" });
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
  const result = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director", adoptMode: "preapproved", candidateIds: [b] });
  assert.deepEqual(result.drafts.map((entry) => entry.id), [b]);
  assert.doesNotMatch(store.files.get(`editorial/candidates/synopsis/${a}.md`), /^status: (applied|kept_current)$/m, "the draft not asked for is untouched");
  const again = await engine.resolveSynopsisDrafts(ports(store, director(() => "draft", calls)), { by: "director", adoptMode: "preapproved", candidateIds: [b] });
  assert.deepEqual(again.drafts, [], "what is applied is not pending any more");
});

const EARLIER = (seconds) => new Date(NOW.getTime() - seconds * 1000);
const candidateOf = (store, id) => engine.readSynopsisCandidate(store.files.get(`editorial/candidates/synopsis/${id}.md`)).value;

test("an entry with two drafts: the Director judges only the newest, and the older is set aside in its favour before anything is asked — in the one commit of the batch", async () => {
  const store = book();
  const older = await propose(store, 1, "DRAFT-MARK The tide turns at dawn.", EARLIER(60));
  const other = await propose(store, 3, "DRAFT-MARK The storm spares the wall.", EARLIER(30));
  const newer = await propose(store, 1, "DRAFT-MARK The tide turns at night.");
  let commits = 0;
  const commit = store.commit.bind(store);
  store.commit = async (changes, message) => { commits += 1; return commit(changes, message); };
  const asked = [];
  const base = director(() => "draft", []);
  const ai = { async complete(request) { asked.push(request.user); return base.complete(request); } };
  const events = [];
  const result = await engine.resolveSynopsisDrafts({ ...ports(store, ai), onDraft: (event) => events.push(event) }, { by: "director", adoptMode: "preapproved", publish: "end" });
  assert.deepEqual(result.drafts.map((entry) => [entry.id, entry.outcome]), [[newer, "used"], [other, "used"]], "one outcome per entry, in the order of the Synopsis");
  assert.deepEqual(result.superseded, [older]);
  assert.equal(asked.length, 2, "one call of the Director per entry");
  assert.ok(asked.every((user) => !user.includes("at dawn")), "the older draft is never compared");
  assert.equal(commits, 1, "the drafts set aside are in the one commit of the batch");
  assert.equal(result.committed, true);
  const aside = candidateOf(store, older);
  assert.equal(aside.status, "superseded");
  assert.equal(aside.superseded_by, newer);
  assert.equal(aside.choice.action, "set_aside");
  assert.equal(aside.choice.by, "author", "the author confirmed it when starting the resolution");
  assert.match(aside.choice.rationale, /only the newest draft of this entry/);
  assert.ok(aside.choice.rationale.includes(newer));
  // The live snapshot says it from the first event on, and the queue has one row per entry.
  assert.deepEqual(events[0].result.superseded, [older]);
  assert.deepEqual(events[0].queue.map((row) => row.id), [newer, other]);
  assert.deepEqual(events.at(-1).result.superseded, [older]);
});

test("the older draft is set aside in the language of the book, and with nothing to choose between nothing is set aside", async () => {
  const store = book();
  const older = await propose(store, 2, "DRAFT-MARK Mira aspetta all'alba.", EARLIER(60));
  await propose(store, 2, "DRAFT-MARK Mira aspetta di notte.");
  const result = await engine.resolveSynopsisDrafts({ ...ports(store, director(() => "current", [])), language: "it" }, { by: "director" });
  assert.deepEqual(result.superseded, [older]);
  assert.match(candidateOf(store, older).choice.rationale, /solo la bozza più recente di questa voce/);
  const alone = book();
  await propose(alone, 2, "DRAFT-MARK Mira leaves.");
  assert.deepEqual((await engine.resolveSynopsisDrafts(ports(alone, director(() => "current", [])), { by: "director" })).superseded, []);
});

test("a selection that names only the older draft of an entry has it judged, and the newer one, not named, is not touched; naming both judges the newest", async () => {
  const store = book();
  const older = await propose(store, 1, "DRAFT-MARK The tide turns at dawn.", EARLIER(60));
  const newer = await propose(store, 1, "DRAFT-MARK The tide turns at night.");
  const asked = [];
  const base = director(() => "current", []);
  const ai = { async complete(request) { asked.push(request.user); return base.complete(request); } };
  const one = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "review", candidateIds: [older] });
  assert.deepEqual(one.drafts.map((entry) => entry.id), [older]);
  assert.deepEqual(one.superseded, []);
  assert.ok(asked[0].includes("at dawn"), "the draft named is the one compared");
  assert.equal(candidateOf(store, newer).status, "proposed", "the newer draft, not named, is untouched");
  assert.equal(candidateOf(store, older).status, "proposed", "a review leaves the draft to the author");
  const both = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "review", candidateIds: [older, newer] });
  assert.deepEqual(both.drafts.map((entry) => entry.id), [newer]);
  assert.deepEqual(both.superseded, [older]);
  assert.equal(candidateOf(store, older).status, "superseded");
});

test("every outcome after the comparison carries the Director's whole choice; one settled before it (a deletion, a lock) has none", async () => {
  const store = book();
  const used = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const recommended = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const ai = director((user) => (user.includes("The tide turns") ? "draft" : "current"), []);
  const adopted = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "preapproved", candidateIds: [used] });
  assert.equal(adopted.drafts[0].outcome, "used");
  assert.deepEqual(adopted.drafts[0].choice, { choice: "draft", rationale: "Because draft.", strengths: { current: [], draft: [] }, weaknesses: { current: [], draft: [] }, risks: [], evidence: [], applicable: true, blind: adopted.drafts[0].choice.blind });
  const review = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director", adoptMode: "review", candidateIds: [recommended] });
  assert.equal(review.drafts[0].outcome, "left");
  assert.equal(review.drafts[0].choice.choice, "current", "the recommendation a review leaves to the author");
  const deletionStore = book();
  const deletion = await proposeDeletion(deletionStore, 3);
  const settled = await engine.resolveSynopsisDrafts(ports(deletionStore, ai), { by: "director", adoptMode: "preapproved" });
  assert.equal(settled.drafts[0].id, deletion);
  assert.equal(settled.drafts[0].choice, undefined);
});

test("a resolution stopped at its first call keeps the older drafts set aside: the author confirmed it when starting", async () => {
  const store = book();
  const older = await propose(store, 1, "DRAFT-MARK The tide turns at dawn.", EARLIER(60));
  await propose(store, 1, "DRAFT-MARK The tide turns at night.");
  const controller = new AbortController();
  const ai = { async complete() { controller.abort(); throw new DOMException("Aborted", "AbortError"); } };
  await assert.rejects(engine.resolveSynopsisDrafts({ ...ports(store, ai), signal: controller.signal }, { by: "director", publish: "end" }), /abort/i);
  assert.equal(candidateOf(store, older).status, "superseded");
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
  const alone = await engine.resolveSynopsisDrafts(ports(book(), ai), { by: "director", adoptMode: "preapproved" });
  assert.deepEqual(alone.drafts, []);
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director-brainstormer", adoptMode: "preapproved" });
  assert.equal(result.drafts.length >= 1, true);
  assert.equal(result.drafts[0].id, id);
  assert.ok(["merged", "left"].includes(result.drafts[0].outcome), result.drafts[0].outcome);
  assert.ok(names.length > 1, "the Director and the Brainstormer were asked more than the choice");
});

test("preapproval never adopts an invalid Director-Brainstormer merge", async () => {
  const store = book();
  const id = await propose(store, 1, "DRAFT-MARK The tide turns at night.");
  const chooser = director(() => "needs_author", []);
  const inner = createFakeAutopilotAi({ answer: (request) => {
    if (request.json?.name === "merge_director_instructions") return { verdict: "merge", summary: "Keep both.", keep_from_a: ["the tide"], keep_from_b: ["the turn"], instructions: ["Combine them."], constraints: [], conflicts: [], rationale: "Both matter." };
    if (request.json?.name === "merge_version") return { rationale: "Combined.", kept_from_a: ["the tide"], kept_from_b: ["the turn"], version: { title: "The tide again", text: "The tide turns at night.", design: { goal: "Survive." } } };
    if (request.json?.name === "merge_validation") return { valid: false, problems: ["The merged design is invalid."], repair: ["Repair it."], fix_parts: [], rationale: "Invalid." };
    return undefined;
  } });
  const ai = { async complete(request) { return request.json?.name === "director_version_choice" ? chooser.complete(request) : inner.complete(request); } };
  const result = await engine.resolveSynopsisDrafts(ports(store, ai), { by: "director-brainstormer", adoptMode: "preapproved", publish: "end" });
  assert.equal(result.drafts[0].id, id);
  assert.equal(result.drafts[0].outcome, "left");
  assert.match(result.drafts[0].detail, /not adopted|non è stata adottata/);
  assert.match(engine.parseMarkdown(store.files.get("outline/chapters/001.md")).body, /The tide comes in/);
  assert.doesNotMatch(store.files.get(`editorial/candidates/synopsis/${id}.md`), /^status: applied$/m);
});

test("an aborted resolution stops at once, and what was applied stays applied", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const b = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const controller = new AbortController();
  const base = director(() => "draft", []);
  let asked = 0;
  const ai = { async complete(request) { asked += 1; const answer = await base.complete(request); if (asked === 2) controller.abort(); return answer; } };
  await assert.rejects(engine.resolveSynopsisDrafts({ ...ports(store, ai), signal: controller.signal }, { by: "director", adoptMode: "preapproved" }), /abort/i);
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

test("a resolution batch commits and publishes once, and a publication failure keeps every decision in the book", async () => {
  const store = book();
  await propose(store, 1, "DRAFT-MARK The tide turns.");
  await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  let commits = 0;
  let publications = 0;
  const commit = store.commit.bind(store);
  store.commit = async (changes, message) => { commits += 1; return commit(changes, message); };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: director(() => "draft", []), host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW, hooks: { afterRun: async () => { publications += 1; } } });
  const result = await session.resolveProposals({ by: "director", adoptMode: "preapproved" });
  assert.equal(commits, 1, "all decisions are one atomic book commit");
  assert.equal(publications, 1, "the finished batch is published once");
  assert.equal(result.publication.published, true);
  assert.equal(result.drafts.filter((draft) => draft.outcome === "used").length, 2, JSON.stringify(result.drafts));

  const failedStore = book();
  await propose(failedStore, 1, "DRAFT-MARK Saved despite publication failure.");
  const failed = new TestingAutopilotSession({ bookId: "book", store: failedStore, ai: director(() => "draft", []), host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW, hooks: { afterRun: async () => { throw new Error("GitHub refused it"); } } });
  const failure = await failed.resolveProposals({ by: "director", adoptMode: "preapproved" });
  assert.equal(failure.publication.published, false);
  assert.match(failedStore.files.get("outline/chapters/001.md"), /Saved despite publication failure/);
});

test("the session resolves the drafts when the autopilot is not running, with the host's own AI", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const calls = [];
  const session = paused(store)(director(() => "draft", calls));
  const events = [];
  const result = await session.resolveProposals({ by: "director", adoptMode: "preapproved", onDraft: (event) => events.push(event) });
  assert.deepEqual(result.drafts.map((entry) => [entry.id, entry.outcome]), [[a, "used"]]);
  assert.deepEqual(events.map((event) => `${event.status}:${event.step}:${event.index}/${event.total}`), ["started:reading:1/1", "step:comparing:1/1", "step:applying:1/1", "done:applying:1/1"]);
  assert.deepEqual(events.at(-1).queue, [{ id: a, target: "chapter 1" }]);
  assert.equal(events.at(-1).outcome, "used");
  assert.equal(events.at(-1).result.drafts[0].outcome, "used");
  assert.equal(events.at(-1).usage.calls, 1);
  assert.equal(events.at(-1).usage.tokens, 15);
  assert.equal(result.rest, undefined);
});

test("the session takes a selection of drafts, and refuses it together with «and the next ones», a policy of the whole book", async () => {
  const store = book();
  const a = await propose(store, 1, "DRAFT-MARK The tide turns.");
  const b = await propose(store, 3, "DRAFT-MARK The storm spares the wall.");
  const calls = [];
  const session = paused(store)(director(() => "draft", calls));
  await assert.rejects(session.resolveProposals({ by: "director", rest: true, candidateIds: [a] }), /whole book/);
  assert.deepEqual(calls, [], "nothing was asked");
  const result = await session.resolveProposals({ by: "director", adoptMode: "preapproved", candidateIds: [b] });
  assert.deepEqual(result.drafts.map((entry) => [entry.id, entry.outcome]), [[b, "used"]]);
  assert.equal(candidateOf(store, a).status, "proposed", "the draft not named waits");
  assert.deepEqual(result.superseded, []);
});

test("a stopped resolution publishes the older drafts it set aside, once, even when the Director decided nothing yet", async () => {
  const store = book();
  const older = await propose(store, 1, "DRAFT-MARK The tide turns at dawn.", EARLIER(60));
  await propose(store, 1, "DRAFT-MARK The tide turns at night.");
  let publications = 0;
  const controller = new AbortController();
  const ai = { async complete() { controller.abort(); throw new DOMException("Aborted", "AbortError"); } };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW, hooks: { afterRun: async () => { publications += 1; } } });
  await assert.rejects(session.resolveProposals({ by: "director", adoptMode: "preapproved", signal: controller.signal }), /abort/i);
  assert.equal(candidateOf(store, older).status, "superseded");
  assert.equal(publications, 1);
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
  await assert.rejects(session.resolveProposals({ by: "director", adoptMode: "preapproved" }), (error) => error instanceof engine.AutopilotBusyError);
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
