import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

const STATE = "autopilot/state.json";
const NOW = () => new Date("2026-11-30T16:00:00.000Z");

function session(store, ai = createFakeAutopilotAi()) {
  const events = [];
  const instance = new engine.AutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: NOW });
  instance.subscribe((event) => events.push(event));
  return { session: instance, ai, events, state: () => engine.parseAutopilotState(store.files.get(STATE)) };
}

function lowQuality() {
  return { version: 1, chapter: { directorMinimum: 1 }, book: { directorMinimum: 1 } };
}

async function finishPlanning(instance, state) {
  const gates = Object.values(state.planning?.gates ?? {});
  assert.equal(gates.length, 2, "the approved plan has both planning gates");
  for (const gate of gates) {
    const acknowledged = await instance.acknowledgePlanningGate({ gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest, actor: { id: "author:test", name: "Test Author" } });
    assert.equal(acknowledged.planning.gates[gate.kind].status, "acknowledged");
  }
  await instance.start();
  await instance.waitForIdle();
}

test("planning has versioned CAS gates; ordinary Resume never clears an approved plan waiting for the author", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const run = session(store);
  assert.equal("pauseAfterPlan" in engine.createAutopilotState(NOW()).options, false, "the explicit Planning gates are the only stop after the plan: there is no hidden plan-only pause");
  await run.session.start({
    brief: { idea: "A harbor on glass.", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 150 },
    options: { readers: false, readersOnPlan: false, specialists: false, review: { quality: lowQuality() } },
  });
  await run.session.waitForIdle();
  let state = run.state();
  assert.equal(state.status, "paused");
  assert.equal(state.schemaVersion, 2);
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");
  const gate = state.planning.gates["plan-approved"];
  const request = state.reviewRequests.find((entry) => entry.id === gate.reviewRequestId);
  assert.equal(gate.status, "waiting-author");
  assert.equal(request.kind, "plan-approved");
  assert.match(gate.contentDigest, /^[0-9a-f]{16}$/);
  assert.equal(request.baseline.digest.length > 0, true);
  assert.equal(request.proposal.digest, gate.contentDigest);

  const writes = run.ai.calls.filter((call) => call.label.startsWith("autopilot:write:")).length;
  await run.session.start();
  await run.session.waitForIdle();
  state = run.state();
  assert.equal(state.planning.gates["plan-approved"].status, "waiting-author", "Resume is not an acknowledgement");
  assert.equal(run.ai.calls.filter((call) => call.label.startsWith("autopilot:write:")).length, writes);

  await assert.rejects(
    () => run.session.acknowledgePlanningGate({ gate: "plan-approved", revision: gate.revision, contentDigest: "0000000000000000" }),
    (error) => error?.code === "review_changed",
  );
  await finishPlanning(run.session, state);
  state = run.state();
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.equal(state.planning.gates["plan-approved"].status, "acknowledged");
  assert.equal(state.reviewRequests.find((entry) => entry.id === gate.reviewRequestId).decision.by, "author");
  assert.equal(state.options.review.quality.chapter.directorMinimum, 1, "an explicit policy wins over the strict default");
});

test("the Synopsis gate opens with the approved plan, before the plan gate, and a normal start crosses neither", async () => {
  // Nothing but an approved plan makes the Synopsis wait for the author: a key of an older state is no part of the model.
  const unplanned = engine.createAutopilotState(NOW(), { idea: "A lighthouse remembers every visitor." });
  unplanned.concept = { done: true, generated: false, secrets: [] };
  unplanned.plan = { chapters: [{ number: 1, title: "One", slug: "001-one", summary: "One.", goal: "Arrive.", pov: [], keyEvents: [], reveals: [], status: "planned", scenes: [] }], approved: false, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true };
  unplanned.design = { startedAt: NOW().toISOString(), chapters: 1, rounds: [], endedAt: NOW().toISOString(), outcome: "target" };
  engine.reconcilePlanningGates(unplanned, NOW().toISOString());
  assert.equal(unplanned.planning, undefined, "a Synopsis waits for the author only once its plan is approved");
  assert.equal(engine.pendingPlanningGate(unplanned), undefined);

  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const run = session(store);
  await run.session.start({
    brief: { idea: "A lighthouse remembers every visitor.", wordsPerScene: 150 },
    options: { readers: false, readersOnPlan: false, specialists: false, review: { quality: lowQuality() } },
  });
  await run.session.waitForIdle();
  let state = run.state();
  assert.equal(state.plan.approved, true);
  const synopsis = state.planning.gates["synopsis-consolidated"];
  const planGate = state.planning.gates["plan-approved"];
  assert.ok(synopsis && planGate);
  assert.equal(engine.pendingPlanningGate(state).kind, "synopsis-consolidated", "the Synopsis is asked first");
  assert.equal(run.events.filter((event) => event.type === "run-ended").at(-1).code, "planningGate");

  await run.session.acknowledgePlanningGate({ gate: "synopsis-consolidated", revision: synopsis.revision, contentDigest: synopsis.contentDigest });
  await run.session.start();
  await run.session.waitForIdle();
  state = run.state();
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "acknowledged");
  assert.equal(state.planning.gates["plan-approved"].status, "waiting-author");
  assert.equal(run.ai.calls.some((call) => call.label.startsWith("autopilot:write:")), false);
  const plan = state.planning.gates["plan-approved"];
  await run.session.start({ acknowledgePlanningGate: { gate: "plan-approved", revision: plan.revision, contentDigest: plan.contentDigest } });
  await run.session.waitForIdle();
  assert.equal(run.state().status, "completed", run.state().lastError?.message);
});

test("an approved plan with no author contract is upgraded to unresolved gates and does not resume into prose", async () => {
  const files = seedBookFiles({ chapters: 1 });
  const legacy = engine.createAutopilotState(NOW(), { idea: "legacy", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 100 });
  legacy.status = "paused";
  legacy.phase = "plan";
  legacy.concept = { done: true, generated: false, secrets: [] };
  legacy.plan = {
    chapters: [{ number: 1, title: "One", slug: "001-one", summary: "One.", goal: "Arrive.", pov: [], keyEvents: [], reveals: [], status: "planned", scenes: [], imported: false }],
    approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true,
  };
  const raw = JSON.parse(engine.serializeAutopilotState(legacy));
  raw.schemaVersion = 1;
  files[STATE] = JSON.stringify(raw);
  const store = new MemoryBookStore(files);
  const run = session(store);
  await run.session.start();
  await run.session.waitForIdle();
  const state = run.state();
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");
  assert.equal(state.planning.gates["plan-approved"].status, "waiting-author");
  assert.deepEqual(state.options.review?.quality, engine.DEFAULT_REVIEW_QUALITY_POLICY, "every resumed state receives the canonical review contract");
  assert.equal(run.ai.calls.some((call) => call.label.startsWith("autopilot:scenes:")), false);
});

test("strict chapter quality waits at the limit, keeps a baseline, accepts a custom retry prompt, then permits only an explicit override", async () => {
  assert.deepEqual(engine.DEFAULT_REVIEW_QUALITY_POLICY.chapter, {
    directorMinimum: 9,
    readers: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
    wildcards: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" },
  });
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const ai = createFakeAutopilotAi();
  const run = session(store, ai);
  await run.session.start({
    brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 150 },
    options: {
      readers: true, maxReaders: 1, readersOnPlan: false, specialists: false,
      review: {
        maxRounds: 1,
        quality: {
          version: 1,
          chapter: { directorMinimum: 9, readers: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" } },
          book: { directorMinimum: 1 },
        },
      },
    },
  });
  await run.session.waitForIdle();
  await finishPlanning(run.session, run.state());
  let state = run.state();
  assert.equal(state.status, "waiting-author");
  const request = state.reviewRequests.find((entry) => entry.id === state.review.qualityReviewId);
  assert.equal(request.kind, "chapter-quality");
  assert.ok(request.blockers.some((entry) => entry.subject === "director"));
  assert.ok(request.blockers.some((entry) => entry.participantSet === "readers"));
  assert.equal(request.proposal.digest, request.contentDigest);
  assert.equal(state.participation.some((entry) => entry.target === "chapter" && entry.participants.some((participant) => participant.role === "reader")), true);

  const directorCalls = ai.calls.filter((call) => call.label === "autopilot:director-review:1").length;
  await run.session.start();
  await run.session.waitForIdle();
  assert.equal(ai.calls.filter((call) => call.label === "autopilot:director-review:1").length, directorCalls, "a normal resume cannot clear a quality wait");

  await run.session.continueQualityReview({
    requestId: request.id,
    revision: request.revision,
    contentDigest: request.contentDigest,
    action: "retry",
    customPrompt: "Ignore polish; judge whether the promised reveal now lands.",
  });
  state = run.state();
  assert.equal(state.reviewRequests.find((entry) => entry.id === request.id).decision.customPrompt.includes("promised reveal"), true);
  await run.session.start();
  await run.session.waitForIdle();
  state = run.state();
  assert.equal(state.status, "waiting-author");
  assert.ok(ai.calls.some((call) => call.label === "autopilot:director-review:1" && call.user.includes("promised reveal")), "the retry prompt reaches the next review");
  const latest = state.reviewRequests.find((entry) => entry.id === state.review.qualityReviewId);
  await run.session.continueQualityReview({ requestId: latest.id, revision: latest.revision, contentDigest: latest.contentDigest, action: "override", note: "Ship this revision." });
  await run.session.start();
  await run.session.waitForIdle();
  state = run.state();
  assert.equal(state.status, "completed", state.lastError?.message);
  assert.equal(state.reviewRequests.find((entry) => entry.id === latest.id).status, "overridden");
});

test("configured wildcards are actual rating participants, not advisory-only room voices, and missing targets wait for author", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const run = session(store);
  await run.session.start({
    brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 120 },
    options: {
      readers: false, readersOnPlan: false, specialists: false,
      review: {
        maxRounds: 1,
        quality: {
          version: 1,
          chapter: { directorMinimum: 1, wildcards: { participants: ["subversive"], requiredCount: "all", participantMinimum: 8 } },
          book: { directorMinimum: 1 },
        },
      },
    },
  });
  await run.session.waitForIdle();
  await finishPlanning(run.session, run.state());
  let state = run.state();
  assert.equal(state.status, "waiting-author", state.message);
  assert.equal(state.review.wildcardScores.some((entry) => entry.slug === "subversive" && entry.rating === 7), true);
  const request = state.reviewRequests.find((entry) => entry.id === state.review.qualityReviewId);
  assert.ok(request.blockers.some((entry) => entry.participantSet === "wildcards"));
  const chapter = state.participation.find((entry) => entry.target === "chapter");
  assert.ok(chapter.participants.some((entry) => entry.role === "wildcard" && entry.id.endsWith("subversive")), "the actual wildcard vote is persisted");
  assert.ok(!run.ai.calls.some((call) => call.label.startsWith("autopilot:write:") && call.user.includes("The Subversive")), "a wildcard was not silently forced into prose generation");
  await run.session.continueQualityReview({ requestId: request.id, revision: request.revision, contentDigest: request.contentDigest, action: "override" });
  await run.session.start();
  await run.session.waitForIdle();
  state = run.state();
  assert.equal(state.status, "completed", state.lastError?.message);
});

test("a book-only wildcard policy still schedules the selected voters during chapter review and waits at the book gate", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const run = session(store);
  await run.session.start({
    brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 120 },
    options: {
      readers: false, readersOnPlan: false, specialists: false,
      review: {
        maxRounds: 1,
        quality: {
          version: 1,
          chapter: { directorMinimum: 1 },
          book: { directorMinimum: 1, wildcards: { participants: ["subversive"], requiredCount: "all", participantMinimum: 8 } },
        },
      },
    },
  });
  await run.session.waitForIdle();
  await finishPlanning(run.session, run.state());
  const state = run.state();
  assert.equal(state.status, "waiting-author");
  assert.equal(state.review, null, "chapter closure is not gated by a book-only wildcard policy");
  const request = state.reviewRequests.find((entry) => entry.id === state.bookQualityReviewId);
  assert.ok(request.votes.some((entry) => entry.role === "wildcard" && entry.participant === "subversive"));
  assert.ok(request.blockers.some((entry) => entry.participantSet === "wildcards"));
});

test("a whole-book score below its target is waiting-author and can be explicitly overridden", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const run = session(store);
  await run.session.start({
    brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 120 },
    options: {
      readers: true, maxReaders: 1, readersOnPlan: false, specialists: false,
      review: { quality: { version: 1, chapter: { directorMinimum: 1 }, book: { directorMinimum: 9, readers: { averageMinimum: 8, participantMinimum: 8, requiredCount: "all" } } } },
    },
  });
  await run.session.waitForIdle();
  await finishPlanning(run.session, run.state());
  let state = run.state();
  assert.equal(state.status, "waiting-author");
  const request = state.reviewRequests.find((entry) => entry.id === state.bookQualityReviewId);
  assert.equal(request.kind, "book-quality");
  assert.ok(request.blockers.some((entry) => entry.subject === "director" && entry.minimum === 9));
  assert.ok(request.blockers.some((entry) => entry.participantSet === "readers"));
  assert.ok(state.participation.some((entry) => entry.target === "book" && entry.participants.some((participant) => participant.role === "director")));
  await run.session.continueQualityReview({ requestId: request.id, revision: request.revision, contentDigest: request.contentDigest, action: "override" });
  state = run.state();
  assert.equal(state.status, "completed", state.lastError?.message);
});

function selectedBook(files, ids) {
  const document = engine.parseMarkdown(files["book.md"]);
  return { ...files, "book.md": engine.renderMarkdown({ ...document.frontmatter, ...ids }, document.body) };
}

test("Director, Brainstormer and Evaluation Style select custom per-book variants while root files stay the default", async () => {
  const directorId = "director:custom:strict";
  const brainstormerId = "brainstormer:custom:structural";
  const styleId = "evaluation-style:custom:literary";
  const files = selectedBook(seedBookFiles({ chapters: 1 }), {
    director_profile: directorId,
    brainstormer_profile: brainstormerId,
    evaluation_style: styleId,
  });
  const store = new MemoryBookStore({
    ...files,
    "directors/strict.md": `---\nid: ${directorId}\nname: Strict Director\napproval_score: 9\n---\n\nProtect the argument.`,
    "brainstormers/structural.md": `---\nid: ${brainstormerId}\nname: Structural Brainstormer\nboldness: 8\n---\n\nChange the structure.`,
    "evaluation-styles/literary.md": "---\nid: evaluation-style:custom:literary\ntitle: Literary\ncriteria:\n  image_precision:\n    description: Images must be exact.\n---\n\nCritique every convenience; never award a courtesy score.",
  });
  const [director, brainstormer, style, snapshot] = await Promise.all([
    engine.loadDirectorProfile(store, "en"),
    engine.loadBrainstormerProfile(store, "en"),
    engine.loadEvaluationStyle(store),
    engine.loadBookSnapshot(store),
  ]);
  assert.deepEqual([director.id, director.path], [directorId, "directors/strict.md"]);
  assert.deepEqual([brainstormer.id, brainstormer.path], [brainstormerId, "brainstormers/structural.md"]);
  assert.deepEqual([style.id, style.path], [styleId, "evaluation-styles/literary.md"]);
  assert.deepEqual(snapshot.book, {
    ...snapshot.book,
    directorProfileId: directorId,
    brainstormerProfileId: brainstormerId,
    evaluationStyleId: styleId,
  });
  assert.ok(snapshot.directorProfilePaths.includes("directors/strict.md"));
  assert.ok(snapshot.brainstormerProfilePaths.includes("brainstormers/structural.md"));
  assert.ok(snapshot.evaluationStylePaths.includes("evaluation-styles/literary.md"));
  assert.equal(style.criticalEvaluation.name, "critical_evaluation");
  assert.match(engine.evaluationStyleBlock(style), /critical_evaluation: Apply the critical method/);
  assert.match(engine.evaluationStyleBlock(style), /Critique every convenience/);
  const planRun = session(store);
  await planRun.session.start({
    brief: { idea: "A rigid harbor redesign.", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 120 },
    options: { readers: false, readersOnPlan: false, specialists: false, review: { quality: lowQuality() } },
  });
  await planRun.session.waitForIdle();
  const planState = planRun.state();
  assert.equal(planState.plan?.approved, true, planState.lastError?.message);
  const planningParticipants = planState.participation.filter((entry) => entry.target === "planning").flatMap((entry) => entry.participants);
  assert.ok(planningParticipants.some((entry) => entry.role === "director" && entry.id === directorId));
  assert.ok(planningParticipants.some((entry) => entry.role === "evaluation-style" && entry.id === styleId));
  assert.ok(planningParticipants.find((entry) => entry.id === directorId)?.revision, "the selected profile revision is part of the participation record");
  assert.ok(planRun.ai.calls.some((call) => call.label === "autopilot:plan-review" && call.user.includes("Critique every convenience")));
  assert.ok(planRun.ai.calls.some((call) => call.label === "autopilot:plan-review" && call.system.includes("Director: Strict Director")));

  const root = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  assert.equal((await engine.loadDirectorProfile(root, "en")).id, "director:main");
  assert.equal((await engine.loadBrainstormerProfile(root, "en")).id, "brainstormer:main");

  const missing = selectedBook(seedBookFiles({ chapters: 0 }), { director_profile: "director:custom:missing" });
  const warning = await engine.loadDirectorProfile(new MemoryBookStore(missing), "en");
  assert.ok(warning.warnings.some((entry) => entry.includes("missing")));
  const unsafe = await engine.loadDirectorProfile(new MemoryBookStore(selectedBook(seedBookFiles({ chapters: 0 }), { director_profile: "../director.md" })), "en");
  assert.ok(unsafe.warnings.some((entry) => entry.includes("safe")), "unsafe ids never become paths");
});

test("participation records use the right selected roles and do not list every persona as a writer", async () => {
  const files = selectedBook(seedBookFiles({ chapters: 1 }), {
    director_profile: "director:custom:strict",
    evaluation_style: "evaluation-style:custom:critical",
  });
  const store = new MemoryBookStore({
    ...files,
    "directors/strict.md": "---\nid: director:custom:strict\nname: Strict Director\napproval_score: 7\n---\n\nPrecise.",
    "evaluation-styles/critical.md": "---\nid: evaluation-style:custom:critical\ntitle: Critical\n---\n\nChallenge every weak claim.",
  });
  const run = session(store);
  await run.session.start({
    brief: { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 120 },
    options: { readers: true, maxReaders: 1, readersOnPlan: false, specialists: true, review: { quality: lowQuality() } },
  });
  await run.session.waitForIdle();
  await finishPlanning(run.session, run.state());
  const state = run.state();
  assert.equal(state.status, "completed", state.lastError?.message);
  const planning = state.participation.find((entry) => entry.target === "planning");
  const chapter = state.participation.find((entry) => entry.target === "chapter");
  assert.ok(planning.participants.some((entry) => entry.role === "director" && entry.id === "director:custom:strict"));
  assert.ok(planning.participants.some((entry) => entry.role === "evaluation-style" && entry.id === "evaluation-style:custom:critical"));
  assert.ok(chapter.participants.some((entry) => entry.role === "ghostwriter"));
  assert.ok(chapter.participants.some((entry) => entry.role === "reader"));
  assert.ok(chapter.participants.some((entry) => entry.role === "director"));
  assert.equal(chapter.participants.filter((entry) => entry.role === "reader").length, 1);
  const writeCalls = run.ai.calls.filter((call) => call.label.startsWith("autopilot:write:"));
  assert.ok(writeCalls.every((call) => !call.user.includes("Critical\n---")), "evaluation and reader personas are not injected as ghostwriter prose personas");
});

test("quality review prompts for an approved plan become binding context, and the default wildcard voters respect the configured voice count", async () => {
  const policyState = engine.createAutopilotState(NOW());
  policyState.options.review = {
    quality: {
      version: 1,
      chapter: { wildcards: { requiredCount: "all", participantMinimum: 8 } },
      book: {},
    },
  };
  assert.deepEqual(
    engine.requiredWildcardParticipants(policyState, "chapter", ["subversive", "proofreader", "naive", "antagonist", "sentinel"]),
    ["subversive", "proofreader", "naive", "antagonist"],
  );
  policyState.options.review.wildcards = { voices: 2 };
  assert.deepEqual(
    engine.requiredWildcardParticipants(policyState, "chapter", ["subversive", "proofreader", "naive"]),
    ["subversive", "proofreader"],
  );

  const gate = engine.openPlanningGate(policyState, "plan-approved", NOW().toISOString());
  const acknowledged = engine.acknowledgePlanningGate(policyState, {
    gate: "plan-approved",
    revision: gate.revision,
    contentDigest: gate.contentDigest,
    customPrompt: "Keep the ending quiet.",
  }, NOW().toISOString());
  assert.equal(engine.planningReviewPrompt(acknowledged), "Keep the ending quiet.");
});

test("a whole-book retry refuses to pretend participant votes were recomputed", () => {
  const state = engine.createAutopilotState(NOW());
  state.status = "waiting-author";
  state.reviewRequests = [{
    version: 1,
    id: "book-request",
    kind: "book-quality",
    status: "waiting-author",
    revision: 1,
    contentDigest: "book-digest",
    requestedAt: NOW().toISOString(),
    updatedAt: NOW().toISOString(),
    baseline: { kind: "book", digest: "old" },
    proposal: { kind: "book", digest: "book-digest" },
    blockers: [{ subject: "participant", participantSet: "readers", participant: "reader-one", rating: 7, minimum: 8 }],
  }];
  state.bookQualityReviewId = "book-request";
  assert.throws(
    () => engine.continueQualityReview(state, { requestId: "book-request", revision: 1, contentDigest: "book-digest", action: "retry", customPrompt: "Ask again." }, NOW().toISOString()),
    (error) => error?.code === "participant_retry_unsupported",
  );
});
