import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// #131, Phase 2: the prompts the author writes next to the chapters in «Before and after». A prompt is kept with the choice of its chapter; a run of its own carries the
// prompts out (`StartOptions.merge`): the AI reads the two versions of the entry and the prompt, and its version is kept with the choice, never written into the Synopsis
// until the author applies it. The run does nothing else, stops when the prompts are done, and one cut short is finished by the next start, never taken for a go-ahead.

const {
  compareOutlineVersion,
  designSnapshotChange,
  estimateSynopsisMerge,
  mergeReadyMessage,
  nextMergeChapter,
  normalizeAutopilotState,
  normalizeMerge,
  outlineChoiceFor,
  outlineChoicePath,
  outlinePromptChapters,
  outlinePromptDigest,
  outlineResultChanges,
  outlineResultState,
  parseAutopilotState,
  readMergeStart,
  readOutlineChoice,
  serializeAutopilotState,
  createAutopilotState,
  serializeOutlineBook,
  serializeOutlineChapter,
  serializeOutlineChoice,
} = engine;

const STATE = "autopilot/state.json";
const RUN_AT = "2026-11-27T09:00:00.000Z";
const VERSION = "history/design/2026-11-27T09-00-00-000Z-run.json";
const clock = () => new Date("2026-11-28T08:00:00.000Z");
const chapterPath = (number) => `outline/chapters/${String(number).padStart(3, "0")}.md`;
const chapter = (number, title, body, extra = {}) => serializeOutlineChapter({ number, title, body, origin: "author", ...extra });

const BEFORE = {
  "outline/book.md": serializeOutlineBook({ body: "A harbor town built on glass hides a lie.", origin: "author" }),
  [chapterPath(1)]: chapter(1, "Arrival", "Mira arrives."),
  [chapterPath(2)]: chapter(2, "The key", "Mira finds the key.", { origin: "autopilot", design: { goal: "Find the key." } }),
  [chapterPath(3)]: chapter(3, "The vault", "Mira opens the vault."),
};
const AFTER = {
  "outline/book.md": BEFORE["outline/book.md"],
  [chapterPath(1)]: BEFORE[chapterPath(1)],
  [chapterPath(2)]: chapter(2, "The key under the wall", "Mira finds the key under the sea wall.", { origin: "autopilot", design: { goal: "Find the key before Orrin." } }),
  [chapterPath(3)]: chapter(3, "The vault", "Mira opens the vault, and Orrin is waiting."),
  [chapterPath(4)]: chapter(4, "The flood", "The harbor floods."),
};

async function choices(prompts) {
  const comparison = await compareOutlineVersion({ files: BEFORE }, Object.entries(AFTER).map(([path, content]) => ({ path, content })));
  const files = {};
  for (const [number, prompt] of Object.entries(prompts)) {
    const difference = comparison.chapters.find((entry) => entry.number === Number(number));
    files[outlineChoicePath(VERSION, Number(number))] = serializeOutlineChoice(outlineChoiceFor(VERSION, difference, "prompt", "2026-11-27T12:00:00.000Z", prompt));
  }
  return { comparison, files };
}

async function book(prompts, state = {}) {
  const version = designSnapshotChange(Object.entries(BEFORE).map(([path, content]) => ({ path, content })), { at: RUN_AT, reason: "run", run: RUN_AT });
  const base = createAutopilotState(new Date(RUN_AT), { idea: "A harbor town built on glass hides a lie." });
  base.design = { startedAt: RUN_AT, chapters: 4, endedAt: RUN_AT, outcome: "target", rounds: [] };
  base.plan = { chapters: [], approved: false, rounds: 1, revisionNotes: [], readerReactions: [], readersDone: true };
  base.status = "paused";
  const files = { ...seedBookFiles({ chapters: 0, title: "The Glass Harbor" }), ...AFTER, [version.path]: version.content, ...(await choices(prompts)).files, [STATE]: serializeAutopilotState({ ...base, ...state }) };
  return new MemoryBookStore(files);
}

function session(store, ai = createFakeAutopilotAi()) {
  const events = [];
  const made = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock, manualPlanning: true });
  made.subscribe((event) => events.push(event));
  return { session: made, events, ai };
}

const stateOf = (store) => parseAutopilotState(store.files.get(STATE));
const kinds = (events) => events.filter((event) => event.type === "task-started").map((event) => event.activity.task);

test("a run of the prompts is asked with the version and the chapters, stands alone, and is read back from the state as it was saved", () => {
  assert.deepEqual(readMergeStart({ version: VERSION, chapters: [4, 2, 4] }), { version: VERSION, chapters: [2, 4] });
  for (const bad of [null, [], "x", {}, { version: VERSION }, { version: "outline/book.md", chapters: [1] }, { version: VERSION, chapters: [] }, { version: VERSION, chapters: [0] }, { version: VERSION, chapters: ["1"] }, { version: VERSION, chapters: [1], more: true }]) {
    assert.throws(() => readMergeStart(bad), /merge/, JSON.stringify(bad));
  }
  const merge = { version: VERSION, chapters: [2, 4], done: [2], startedAt: "2026-11-28T08:00:00.000Z" };
  assert.deepEqual(normalizeMerge(merge), merge);
  assert.equal(normalizeMerge({ ...merge, version: "elsewhere.json" }), undefined);
  assert.deepEqual(normalizeMerge({ ...merge, done: [2, 9] }).done, [2], "a chapter that is not asked is not done");
  assert.equal(nextMergeChapter({ merge }), 4);
  assert.equal(nextMergeChapter({ merge: { ...merge, done: [2, 4] } }), undefined);
  assert.deepEqual(normalizeAutopilotState({ ...JSON.parse(serializeAutopilotState(createAutopilotState(clock(), { idea: "x" }))), merge }).merge, merge);
  assert.match(mergeReadyMessage({ ...merge, done: [2, 4] }, "en"), /^The 2 prompts are done/);
  assert.match(mergeReadyMessage({ ...merge, done: [2] }, "it"), /^Il prompt è stato eseguito/);
});

test("the AI's version is kept with the choice, and it holds while the prompt and the two entries are the ones it was made from", async () => {
  const { comparison } = await choices({});
  const two = comparison.chapters.find((entry) => entry.number === 2);
  const choice = outlineChoiceFor(VERSION, two, "prompt", "2026-11-27T12:00:00.000Z", "Keep the new title, the old goal.");
  assert.equal(await outlineResultState(two, choice), "none");
  const result = { at: "2026-11-28T08:00:00.000Z", title: "The key under the wall", body: "Mira finds the key.", design: { goal: "Find the key." }, note: "The new title, the old goal.", from: { prompt: await outlinePromptDigest(choice.prompt), before: two.before.contentDigest, after: two.after.contentDigest } };
  const kept = readOutlineChoice(serializeOutlineChoice({ ...choice, result }));
  assert.deepEqual(kept.result, result, "kept with the choice, the design included");
  assert.equal(await outlineResultState(two, kept), "proposed");
  assert.equal(await outlineResultState(two, { ...kept, prompt: "Something else." }), "stale", "another prompt");
  assert.equal(await outlineResultState({ ...two, after: { ...two.after, contentDigest: "changed0" } }, kept), "stale", "another entry now");
  assert.equal(await outlineResultState(two, { ...kept, result: { ...result, discarded: "2026-11-28T09:00:00.000Z" } }), "discarded");
  const changes = await outlineResultChanges(two, kept, { hash: "h-choice" }, "2026-11-28T09:00:00.000Z");
  assert.equal(changes[0].path, chapterPath(2));
  assert.equal(changes[0].expectedHash ?? null, two.after.hash ?? null);
  assert.match(changes[0].content, /origin: author/, "the version the author chose is the author's");
  assert.match(changes[0].content, /title: The key under the wall/);
  assert.match(changes[0].content, /goal: Find the key\./);
  assert.doesNotMatch(changes[0].content, /digest:/);
  const after = readOutlineChoice(changes[1].content);
  assert.equal(after.result.applied, "2026-11-28T09:00:00.000Z");
  assert.equal(changes[1].expectedHash, "h-choice");
  assert.equal(await outlineResultChanges(two, { ...kept, prompt: "Something else." }, null, "now"), null, "a version that no longer holds is not written");
});

test("the chapters whose prompt waits for the AI: a prompt that holds, written, without a version of the AI that holds", async () => {
  const { comparison } = await choices({});
  const at = "2026-11-27T12:00:00.000Z";
  const of = (number) => comparison.chapters.find((entry) => entry.number === number);
  const proposed = outlineChoiceFor(VERSION, of(3), "prompt", at, "Merge them.");
  proposed.result = { at, title: "x", body: "y", from: { prompt: await outlinePromptDigest("Merge them."), before: of(3).before.contentDigest, after: of(3).after.contentDigest } };
  const map = new Map([
    [2, outlineChoiceFor(VERSION, of(2), "prompt", at, "Keep the new title.")],
    [3, proposed],
    [4, outlineChoiceFor(VERSION, of(4), "prompt", at, "   ")],
  ]);
  assert.deepEqual(await outlinePromptChapters(comparison, map), [2]);
});

test("a run of the prompts carries them out one chapter a step and stops: nothing else runs, nothing of the Synopsis is written, the plan that waits still waits", async () => {
  const store = await book({ 2: "Keep the new title, but the old goal.", 3: "Merge the two endings." });
  const outline = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/")));
  const { session: made, events, ai } = session(store);
  await made.start({ merge: { version: VERSION, chapters: [2, 3] } });
  await made.waitForIdle();
  const state = stateOf(store);
  assert.equal(state.status, "paused");
  assert.deepEqual(state.merge.done, [2, 3]);
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author", "a run of the prompts is not the go-ahead to the plan");
  const asked = ai.calls.map((call) => call.json?.name);
  assert.deepEqual(asked, ["synopsis_merge", "synopsis_merge"], "two calls, of the prompts only");
  assert.ok(ai.calls[0].user.includes("THE AUTHOR'S PROMPT"));
  assert.ok(ai.calls[0].user.includes("Keep the new title, but the old goal."));
  assert.ok(ai.calls[0].user.includes("Mira finds the key.") && ai.calls[0].user.includes("Mira finds the key under the sea wall."), "the two versions");
  for (const chapter of [2, 3]) {
    const choice = readOutlineChoice(store.files.get(outlineChoicePath(VERSION, chapter)));
    assert.equal(choice.result.title, `The merged chapter ${chapter}`);
    assert.equal(choice.result.note, "The dive of the new version, the ending of the old one.");
  }
  assert.deepEqual(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("outline/"))), outline, "the Synopsis is as it was");
  const stopped = events.filter((event) => event.type === "run-ended").at(-1);
  assert.equal(stopped.status, "paused");
  assert.deepEqual(kinds(events), ["synopsis-merge", "synopsis-merge"], "the steps of the prompts, and nothing else");
});

test("a run of the prompts cut short is finished by the next start, whoever makes it, and is never the go-ahead to the plan; any other start leaves it", async () => {
  const store = await book({ 2: "Keep the new title.", 3: "Merge the endings." });
  const first = session(store);
  await first.session.start({ merge: { version: VERSION, chapters: [2, 3] }, limits: { steps: 1 } });
  await first.session.waitForIdle();
  assert.deepEqual(stateOf(store).merge.done, [2], "cut short after one chapter");
  const second = session(store);
  await second.session.start({});
  await second.session.waitForIdle();
  const state = stateOf(store);
  assert.deepEqual(state.merge.done, [2, 3], "the resume finished it");
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");
  assert.deepEqual(second.ai.calls.map((call) => call.json?.name), ["synopsis_merge"]);
  // Done, the next start leaves it.
  const third = session(store);
  await third.session.start({ options: { pauseAfterPlan: true }, limits: { steps: 1 } });
  await third.session.waitForIdle();
  assert.equal(stateOf(store).merge, undefined);
});

test("a prompt that no longer holds (the entry changed after the author wrote it) is skipped and said, and a merge never goes with a design", async () => {
  const store = await book({ 2: "Keep the new title." });
  await store.commit([{ path: chapterPath(2), content: chapter(2, "Rewritten by hand", "Something else.", { origin: "author" }), expectedHash: (await store.read(chapterPath(2))).hash }], "The author changed it");
  const { session: made, events, ai } = session(store);
  await made.start({ merge: { version: VERSION, chapters: [2] } });
  await made.waitForIdle();
  assert.deepEqual(ai.calls, []);
  assert.deepEqual(stateOf(store).merge.done, [2]);
  assert.ok(events.some((event) => event.type === "insight" && /no longer has a prompt that holds/.test(event.title)));
  assert.equal(readOutlineChoice(store.files.get(outlineChoicePath(VERSION, 2))).result, undefined);
  await assert.rejects(session(store).session.start({ merge: { version: VERSION, chapters: [2] }, design: {} }), /merge stands alone/);
});

test("what carrying out the prompts costs: a call for each chapter, two at most, the two versions and the prompt read, priced with the writer's model", () => {
  const estimate = estimateSynopsisMerge({ chapters: [{ beforeChars: 2000, afterChars: 3000, promptChars: 200 }, { beforeChars: 50_000, afterChars: 0, promptChars: 9_000 }], model: { pricing: { inputPerMTok: 3, outputPerMTok: 15 } }, currency: "EUR" });
  assert.deepEqual(estimate.calls, { min: 2, max: 4 });
  assert.equal(estimate.inputTokens.max, estimate.inputTokens.min * 2);
  assert.ok(estimate.inputTokens.min > (5_200 + 5_200 + 2_000 + 3_000 + 200 + 12_000 + 4_000) / 4, "the long version and the prompt are read up to their limits");
  assert.deepEqual(estimate.outputTokens, { min: 1200, max: 10_400 });
  assert.equal(estimate.cost.currency, "EUR");
  assert.ok(estimate.cost.max > estimate.cost.min && estimate.cost.min > 0);
  assert.equal(estimateSynopsisMerge({ chapters: [{ beforeChars: 1, afterChars: 1, promptChars: 1 }], model: null }).cost, null, "no price, no cost");
  assert.deepEqual(estimateSynopsisMerge({ chapters: [] }).cost, { min: 0, max: 0 });
});

test("the engine's client sends the prompts only to a personal server that announces synopsis-merge: an older one would start a run of the book", async () => {
  assert.equal(engine.SERVER_FEATURE_SYNOPSIS_MERGE, "synopsis-merge");
  for (const odd of [null, undefined, {}, { features: "synopsis-merge" }, ["autopilot"]]) assert.equal(engine.serverSupportsSynopsisMerge(odd), false, JSON.stringify(odd));
  const serverWith = (features) => {
    const log = [];
    const fetch = async (input, init = {}) => {
      const url = new URL(input);
      log.push({ method: init.method ?? "GET", path: url.pathname, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.31", engineVersion: "0.1.37", serverId: "s", label: "Test", git: true, features, publicKey: "k", fingerprint: "f", supervised: false });
      return Response.json({ bookId: "b", state: null, summary: null, activities: [], live: null, running: true, host: "server" });
    };
    return { log, client: new engine.NarrariumServerClient({ baseUrl: "http://127.0.0.1:24242", token: "nrs_me", fetch }) };
  };
  const merge = { version: VERSION, chapters: [2] };
  const old = serverWith(["autopilot", "autopilot-outline-brief", "autopilot-design"]);
  const refused = await old.client.startAutopilot("b", { merge }).then(() => null, (failure) => failure);
  assert.deepEqual([refused?.status, refused?.code], [501, "feature_unavailable"]);
  assert.deepEqual(old.log.map((request) => request.path).filter((path) => path !== "/api/v1/info"), [], "nothing is sent but the question of the features");
  const current = serverWith(["autopilot", "autopilot-outline-brief", "autopilot-design", "synopsis-merge"]);
  await current.client.startAutopilot("b", { merge });
  assert.deepEqual(current.log.at(-1), { method: "POST", path: "/api/v1/books/b/autopilot/start", body: { merge } });
});

// #130 and the prompts together: a review on request cut short is finished by the next start, whoever makes it, and so are the prompts. Both can wait at once: the prompts
// come first, the start after them finishes the review, and no start of either is the go-ahead to the plan that waits.
const writers = (ai) => ai.calls.filter((call) => !["design_chapter_review", "design_coherence", "design_finding_solutions", "synopsis_merge"].includes(call.json?.name));
const ended = (events) => events.filter((event) => event.type === "run-ended").at(-1)?.code;
const sceneFiles = (store) => [...store.files.keys()].filter((path) => /^chapters\/[^/]+\/[^/]+\.md$/.test(path) && !path.endsWith("/chapter.md"));

async function reviewCutShort(store) {
  const cut = session(store, createFakeAutopilotAi({ delayMs: 40 }));
  await cut.session.start({ design: { reviewOnly: true } });
  cut.session.pause("now");
  await cut.session.waitForIdle();
  assert.ok(stateOf(store).design.reviewing, "the review was cut short");
}

test("prompts asked while a review on request cut short waits are the run, and the next start, whoever makes it, finishes the review: neither plans or writes anything", async () => {
  for (const resume of [{}, { afterRestart: true }]) {
    const label = JSON.stringify(resume);
    const store = await book({ 2: "Keep the new title, but the old goal.", 3: "Merge the two endings." });
    await reviewCutShort(store);
    const prompts = session(store);
    await prompts.session.start({ merge: { version: VERSION, chapters: [2, 3] } });
    await prompts.session.waitForIdle();
    assert.deepEqual(prompts.ai.calls.map((call) => call.json?.name), ["synopsis_merge", "synopsis_merge"], "the prompts, and nothing else");
    assert.equal(ended(prompts.events), "mergeReady");
    assert.ok(stateOf(store).design.reviewing, "the review cut short still waits: the prompts did not leave it");
    assert.equal(stateOf(store).planning.gates["synopsis-consolidated"].status, "waiting-author");

    const resumed = session(store);
    await resumed.session.start(resume);
    await resumed.session.waitForIdle();
    const state = stateOf(store);
    assert.equal(ended(resumed.events), "designReviewed", `the start finished the review (${label})`);
    assert.ok(resumed.ai.calls.some((call) => call.json?.name === "design_chapter_review"));
    assert.deepEqual(writers(resumed.ai).map((call) => call.json?.name ?? call.label), [], `no scene is planned and nothing is written (${label})`);
    assert.equal(resumed.ai.calls.filter((call) => call.json?.name === "synopsis_merge").length, 0, "the prompts were done: that start left them");
    assert.equal(state.merge, undefined);
    assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author", "the Synopsis still waits for the author");
    assert.deepEqual(sceneFiles(store), []);
  }
});

test("prompts cut short after a review cut short: the next start finishes the prompts, the start after it the review, and a review asked while prompts wait leaves them", async () => {
  const store = await book({ 2: "Keep the new title.", 3: "Merge the endings." });
  await reviewCutShort(store);
  const first = session(store);
  await first.session.start({ merge: { version: VERSION, chapters: [2, 3] }, limits: { steps: 1 } });
  await first.session.waitForIdle();
  assert.deepEqual(stateOf(store).merge.done, [2], "the prompts were cut short too");
  const again = session(store);
  await again.session.start({ afterRestart: true });
  await again.session.waitForIdle();
  assert.deepEqual(again.ai.calls.map((call) => call.json?.name), ["synopsis_merge"], "the prompts first");
  assert.equal(ended(again.events), "mergeReady");
  assert.ok(stateOf(store).design.reviewing);
  const then = session(store);
  await then.session.start({});
  await then.session.waitForIdle();
  assert.equal(ended(then.events), "designReviewed", "then the review");
  assert.deepEqual(writers(then.ai), []);
  assert.equal(stateOf(store).planning.gates["synopsis-consolidated"].status, "waiting-author");
  assert.deepEqual(sceneFiles(store), []);

  // The other way round: a review asked while prompts wait is the run, and leaves them (they stay written in the choices, to be carried out again).
  const other = await book({ 2: "Keep the new title.", 3: "Merge the endings." });
  const cut = session(other);
  await cut.session.start({ merge: { version: VERSION, chapters: [2, 3] }, limits: { steps: 1 } });
  await cut.session.waitForIdle();
  const review = session(other);
  await review.session.start({ design: { reviewOnly: true } });
  await review.session.waitForIdle();
  assert.equal(ended(review.events), "designReviewed");
  assert.equal(review.ai.calls.filter((call) => call.json?.name === "synopsis_merge").length, 0);
  assert.equal(stateOf(other).merge, undefined, "the review left the prompts");
  assert.equal(readOutlineChoice(other.files.get(outlineChoicePath(VERSION, 3))).prompt, "Merge the endings.", "the prompt is still there");
});
