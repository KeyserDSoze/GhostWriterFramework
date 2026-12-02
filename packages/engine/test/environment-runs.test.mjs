import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";
import * as script from "../dist/script/index.js";

// The selective autopilot (mandate 2 §5.2, §9; B04, B34): the author picks the chapters and the phases (Design, Scripting, Writing, or the whole
// cycle), and the autopilot works on those units only — the others stay byte for byte as they are. Each phase is planned from the consolidation
// states: a consolidated unit is skipped unless the author asks for it (and then what is made for it stays a proposal); an upstream unit that waits
// for the author's decision is never canon (the phase after it waits, or works in a sandbox linked to the proposal when the author allows it); what
// exists follows the author's policies; the quality target, the rounds and the participants reach every run.

const NOW = new Date("2026-12-02T10:00:00.000Z");
/** A clock that moves a second at each reading: two applications are never at the same instant (their history records are named by it). */
function ticking() {
  let tick = 0;
  return () => new Date(NOW.getTime() + 1000 * tick++);
}
const OPTIONS = { now: NOW, createdBy: "author" };
const SLUGS = { 1: "001-gate", 2: "002-pier", 3: "003-storm", 4: "004-light" };
const uidOf = (number) => `ch-${String(number).repeat(12)}`;
const NO_ROOM = { provocateurs: [], guardians: [], readers: [], auditors: [] };

function bookFiles() {
  const files = { ...seedBookFiles(), "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }) };
  for (const number of [1, 2, 3, 4]) {
    const slug = SLUGS[number];
    files[engine.outlineChapterPath(number)] = engine.serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `What happens in chapter ${number}.`, frontmatter: { uid: uidOf(number) } });
    files[`chapters/${slug}/chapter.md`] = `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\nuid: ${uidOf(number)}\n---\n\n# Chapter ${number}\n`;
    files[`chapters/${slug}/001-scene.md`] = `---\ntype: paragraph\nid: paragraph:${slug}:001-scene\nchapter: chapter:${slug}\nnumber: 1\ntitle: Scene\nuid: sc-${String(number).repeat(12)}\n---\n\nThe prose of chapter ${number}, as the author wrote it.\n`;
  }
  return files;
}

async function outlineOf(store) {
  return engine.loadOutline(store, await engine.loadBookSnapshot(store));
}

async function consolidateEntries(store, numbers) {
  const units = engine.designUnits(await outlineOf(store)).filter((unit) => numbers.includes(unit.chapter));
  await engine.consolidateUnits(store, { level: "design", units, now: NOW });
}

async function proposeEntry(store, number, id) {
  const entry = (await outlineOf(store)).chapters.find((item) => item.number === number);
  const change = engine.writeSynopsisCandidate({ id, target: { kind: "entry", number, uid: uidOf(number) }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: NOW, title: `Chapter ${number}, again`, body: "Another plan for it." });
  await store.commit([change], `a proposal for chapter ${number}`);
}

const items = (prepared, phase) => prepared.plans.find((plan) => plan.phase === phase).items;

/** The Director of the fake model always chooses the draft (the versions are shown blind: the current one is the one with the author's words). */
function chooseDraft(request) {
  const first = /VERSION A:([^]*?)VERSION B:/.exec(request.user)?.[1] ?? "";
  const current = /What happens in chapter|as the author wrote it/.test(first);
  return { choice: current ? "B" : "A", rationale: "The draft serves the book better.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
}

/** The files of the chapters given (their entries, their folders, their drafts and Scripts): what must not change for an unselected chapter. */
function chapterFiles(store, numbers) {
  const prefixes = numbers.flatMap((number) => [engine.outlineChapterPath(number), `chapters/${SLUGS[number]}/`, `drafts/${SLUGS[number]}/`, `scripts/${SLUGS[number]}/`]);
  return Object.fromEntries([...store.files].filter(([path]) => prefixes.some((prefix) => path === prefix || path.startsWith(prefix))).sort(([left], [right]) => left.localeCompare(right)));
}

test("B04: a selection works on the chapters chosen only, in the phase chosen; the others have no item and no run", async () => {
  const store = new MemoryBookStore(bookFiles());
  const before = new Set(store.files.keys());
  const prepared = await engine.prepareEnvironmentRuns(store, { phases: ["design"], chapters: [3, 2], language: "en" }, OPTIONS);
  assert.deepEqual(prepared.problems, []);
  assert.equal(prepared.phase, "design");
  assert.deepEqual(items(prepared, "design").map((item) => [item.chapter, item.ref, item.action, item.mode, item.apply]), [[2, `chapter:${uidOf(2)}`, "run", "refine", "ask"], [3, `chapter:${uidOf(3)}`, "run", "refine", "ask"]]);
  assert.deepEqual(prepared.runs.map((run) => [run.request.preset, run.request.scope.chapter, run.request.scope.ref, run.request.apply]), [["chapter-design", 2, `chapter:${uidOf(2)}`, "ask"], ["chapter-design", 3, `chapter:${uidOf(3)}`, "ask"]]);
  assert.match(prepared.runs[0].request.objective, /Chapter 2 is already written/, "a change of the entry of a written chapter says what it leaves to rewrite");
  assert.deepEqual([...store.files.keys()].filter((path) => !before.has(path)), [], "preparing writes nothing");
  assert.deepEqual(prepared.selection.next, []);
  assert.deepEqual(prepared.selection.runs.map((run) => [run.phase, run.chapter]), [["design", 2], ["design", 3]]);
  // The description of the book is a unit of Design too, when the author selects it.
  const withBook = await engine.prepareEnvironmentRuns(store, { phases: ["design"], chapters: [], book: true, language: "en" }, OPTIONS);
  assert.deepEqual(withBook.runs.map((run) => [run.request.preset, run.request.mode, run.request.scope.kind]), [["book-overview", "refine", "book"]]);
});

test("B04: consolidated units are skipped unless the author asks for them, and then what is made for them stays a proposal", async () => {
  const store = new MemoryBookStore(bookFiles());
  await consolidateEntries(store, [3]);
  const base = { phases: ["design"], chapters: [2, 3], existing: { synopsis: "delegate", prose: "draft" }, language: "en" };
  const skipped = await engine.prepareEnvironmentRuns(store, base, OPTIONS);
  assert.deepEqual(items(skipped, "design").map((item) => [item.chapter, item.action, item.reason ?? null]), [[2, "run", null], [3, "hold", "consolidated"]]);
  const included = await engine.prepareEnvironmentRuns(store, { ...base, includeConsolidated: true }, OPTIONS);
  assert.deepEqual(items(included, "design").map((item) => [item.chapter, item.action, item.apply, item.reason ?? null]), [[2, "run", "delegate", null], [3, "run", "ask", "consolidated"]]);
  assert.ok(included.invasive, "the Director applies chapter 2: the host asks the author to confirm");
});

test("B34: an upstream unit that waits for the author's decision is never canon: the next phase waits, works in a sandbox linked to the proposal, or (authorised) on the active entry", async () => {
  const store = new MemoryBookStore(bookFiles());
  await consolidateEntries(store, [3]);
  await proposeEntry(store, 2, "cand-two");
  const plan = (gating) => engine.prepareEnvironmentRuns(store, { phases: ["writing"], chapters: [2, 3, 4], gating, existing: { synopsis: "draft", prose: "delegate" }, language: "en" }, OPTIONS);

  const required = await plan("require-upstream");
  assert.deepEqual(items(required, "writing").map((item) => [item.chapter, item.action, item.reason ?? null]), [[2, "hold", "upstream-decision"], [3, "run", null], [4, "hold", "upstream-open"]]);
  assert.deepEqual(required.runs.map((run) => [run.request.preset, run.request.mode, run.request.scope.chapter, run.request.apply]), [["chapter-writing", "rewrite", 3, "delegate"]]);

  const assumed = await plan("allow-assumed");
  assert.deepEqual(items(assumed, "writing").map((item) => [item.chapter, item.action, item.apply, item.assumes ?? [], item.sandbox === true]), [[2, "run", "ask", ["cand-two"], true], [3, "run", "delegate", [], false], [4, "run", "ask", [], true]]);
  assert.deepEqual(assumed.runs.find((run) => run.request.scope.chapter === 2).request.assumes, ["cand-two"], "the sandbox run is linked to the proposal it assumes: rejected, it is stale");
  assert.equal(assumed.runs.find((run) => run.request.scope.chapter === 4).request.assumes, undefined);

  const skip = await plan("skip");
  assert.deepEqual(items(skip, "writing").map((item) => [item.chapter, item.action, item.apply]), [[2, "run", "delegate"], [3, "run", "delegate"], [4, "run", "delegate"]]);
});

test("B34: what cannot be worked on is held with its reason: a frozen or unwritten chapter in Writing, what the policy keeps, a phase the engine has no preset for", async () => {
  const files = bookFiles();
  delete files["chapters/004-light/001-scene.md"];
  const store = new MemoryBookStore(files);
  await store.commit(engine.freezeChapterChanges(await engine.loadBookSnapshot(store), "001-gate", "author", "2026-12-01T10:00:00.000Z"), "freeze");
  const writing = await engine.prepareEnvironmentRuns(store, { phases: ["writing"], chapters: [1, 2, 4], gating: "skip", existing: { synopsis: "draft", prose: "draft", chapters: { 2: { prose: "keep" } } }, language: "en" }, OPTIONS);
  assert.deepEqual(items(writing, "writing").map((item) => [item.chapter, item.action, item.reason]), [[1, "hold", "frozen"], [2, "hold", "keep"], [4, "hold", "unwritten"]]);
  assert.deepEqual(writing.runs, []);
  assert.equal(writing.phase, null, "nothing to start");

  const scripting = await engine.prepareEnvironmentRuns(store, { phases: ["scripting"], chapters: [2], gating: "skip", language: "en" }, OPTIONS);
  const preset = engine.environmentPhasePreset("scripting");
  if (preset) assert.deepEqual(scripting.runs.map((run) => run.request.preset), [preset]);
  else assert.deepEqual(items(scripting, "scripting").map((item) => [item.chapter, item.action, item.reason]), [[2, "hold", "unavailable"]], "no Scripting preset yet: said, never guessed");
  assert.equal(engine.environmentPhasePreset("design"), "chapter-design");
  assert.equal(engine.environmentPhasePreset("writing"), "chapter-writing");
});

test("B04: the author's prompt, the quality target, the rounds and the participants reach every run, and what a phase sets for itself wins", async () => {
  const store = new MemoryBookStore(bookFiles());
  const input = {
    phases: ["design", "writing"],
    chapters: [2],
    gating: "skip",
    prompt: "Make the storm the turning point.",
    request: { targets: { score: 8 }, rounds: { count: 3, mode: "exact", forceFinalDecision: true }, participants: NO_ROOM, limits: { maxCalls: 60 } },
    phaseRequests: { writing: { rounds: { count: 1, mode: "up-to" } } },
    language: "en",
  };
  const prepared = await engine.prepareEnvironmentRuns(store, input, OPTIONS);
  assert.deepEqual(prepared.problems, []);
  assert.deepEqual(prepared.selection.next, ["writing"], "the writing is planned when the design is over");
  assert.deepEqual(prepared.later, ["writing"]);
  const [design] = prepared.runs;
  assert.deepEqual([design.request.targets, design.request.rounds, design.request.limits], [{ score: 8 }, { count: 3, mode: "exact", forceFinalDecision: true }, { maxCalls: 60 }]);
  assert.match(design.request.objective, /^Make the storm the turning point\./);
  await store.commit(prepared.changes, "plan");
  const state = engine.readEditorialRun(store.files.get(`editorial/runs/${design.runId}/run.json`));
  assert.deepEqual([state.config.targets.score, state.config.rounds.count, state.config.rounds.mode, state.config.createdBy], [8, 3, "exact", "author"]);

  const writing = engine.environmentPhasePlan(prepared.selection.input, "writing", await engine.loadEnvironmentView(store));
  assert.deepEqual(writing.runs.map((run) => [run.targets, run.rounds]), [[{ score: 8 }, { count: 1, mode: "up-to" }]]);
  assert.match(writing.runs[0].objective, /^Make the storm the turning point\./);
  // The prompt is the run's objective, never an instruction of the chapter.
  assert.equal(store.files.has(engine.INSTRUCTIONS_FILE), false);
});

test("B04: the selection is read softly from a start: a start that names one is refused when it is not one", () => {
  const selection = { input: { phases: ["design", "writing"], chapters: [2, 3], language: "en", gating: "nonsense", decision: "director" }, next: ["writing"], phase: "design", runs: [{ runId: "run-aaaaaaaaaaaa", phase: "design", ref: "chapter:2", chapter: 2 }] };
  const read = engine.readEditorialStart({ runs: ["run-aaaaaaaaaaaa"], purpose: "campaign", selection });
  assert.deepEqual(read.selection.input.phases, ["design", "writing"]);
  assert.equal(read.selection.input.gating, "require-upstream", "an unknown gating is the safe default");
  assert.equal(read.selection.input.decision, "director");
  assert.deepEqual(read.selection.next, ["writing"]);
  assert.throws(() => engine.readEditorialStart({ runs: ["run-aaaaaaaaaaaa"], selection: { input: { phases: [] } } }), /selection/);
  assert.equal(engine.readEditorialStart({ runs: ["run-aaaaaaaaaaaa"] }).selection, undefined);
});

test("B04/B34 with the autopilot: design then writing on chapters 2 and 3 only, the Director deciding; what it applied is consolidated, chapters 1 and 4 stay byte for byte", async () => {
  const store = new MemoryBookStore(bookFiles());
  const untouched = chapterFiles(store, [1, 4]);
  const input = { phases: ["design", "writing"], chapters: [2, 3], decision: "director", existing: { synopsis: "delegate", prose: "delegate" }, request: { rounds: { count: 2, mode: "up-to" }, participants: NO_ROOM, targets: { score: 7 } }, language: "en" };
  const prepared = await engine.prepareEnvironmentRuns(store, input, OPTIONS);
  assert.deepEqual(prepared.problems, []);
  await store.commit(prepared.changes, "the selection");
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi({ versionChoice: chooseDraft }), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  const events = [];
  session.subscribe((event) => events.push(event));
  await session.start({ editorial: { runs: prepared.runs.map((run) => run.runId), purpose: "campaign", selection: prepared.selection } });
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.equal(events.filter((event) => event.type === "run-ended").at(-1).code, "editorialReady");
  const phases = state.editorial.selection.runs.map((run) => [run.phase, run.chapter]);
  assert.deepEqual(phases, [["design", 2], ["design", 3], ["writing", 2], ["writing", 3]], "the writing was planned once the design was over");
  assert.ok(state.editorial.done.every((run) => run.status === "applied"), JSON.stringify(state.editorial.done));

  const design = (await engine.loadConsolidationLedger(store, "design")).ledger;
  for (const number of [2, 3]) {
    const record = engine.consolidationRecord(design, `chapter:${uidOf(number)}`);
    assert.deepEqual([record?.status, record?.by], ["consolidated", "director"], `entry ${number}`);
    assert.match(record.via, /^run:run-/);
  }
  const writing = (await engine.loadConsolidationLedger(store, "writing")).ledger;
  assert.deepEqual(writing.records.filter((record) => record.ref.startsWith("chapter:")).map((record) => [record.ref, record.status, record.by]), [[`chapter:${uidOf(2)}`, "consolidated", "director"], [`chapter:${uidOf(3)}`, "consolidated", "director"]]);
  assert.equal(engine.consolidationRecord(design, `chapter:${uidOf(1)}`), undefined);
  assert.notEqual(store.files.get("chapters/002-pier/001-scene.md"), bookFiles()["chapters/002-pier/001-scene.md"], "chapter 2 was rewritten and applied");
  assert.deepEqual(chapterFiles(store, [1, 4]), untouched, "the chapters not selected are byte for byte as they were");
});

test("B34: the whole cycle with the author deciding stops after the design: the proposals wait, and the writing of their chapters waits for her (or works in a sandbox linked to them)", async () => {
  for (const gating of ["require-upstream", "allow-assumed"]) {
    const store = new MemoryBookStore(bookFiles());
    const untouched = chapterFiles(store, [1, 2, 3, 4]);
    const input = { phases: ["design", "writing"], chapters: [2, 3], gating, request: { rounds: { count: 2, mode: "up-to" }, participants: NO_ROOM }, language: "en" };
    const prepared = await engine.prepareEnvironmentRuns(store, input, OPTIONS);
    await store.commit(prepared.changes, "the selection");
    const session = new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
    await session.start({ editorial: { runs: prepared.runs.map((run) => run.runId), purpose: "campaign", selection: prepared.selection } });
    await session.waitForIdle();
    const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
    assert.equal(state.lastError, null, state.lastError?.message);
    const candidates = engine.listSynopsisCandidates([...store.files].filter(([path]) => path.startsWith(engine.SYNOPSIS_CANDIDATES_DIRECTORY)).map(([path, content]) => ({ path, content }))).candidates;
    assert.deepEqual(candidates.map((candidate) => [candidate.target.number, candidate.status]), [[2, "proposed"], [3, "proposed"]], gating);
    assert.deepEqual(chapterFiles(store, [1, 2, 3, 4]), untouched, `${gating}: nothing of the book is applied while the author has not decided`);
    assert.equal((await engine.loadConsolidationLedger(store, "design")).ledger.records.length, 0, "the author consolidates");
    const writing = state.editorial.selection.plans.writing;
    if (gating === "require-upstream") {
      assert.deepEqual(writing.map((item) => [item.chapter, item.action, item.reason]), [[2, "hold", "upstream-decision"], [3, "hold", "upstream-decision"]]);
      assert.deepEqual(state.editorial.selection.runs.map((run) => run.phase), ["design", "design"]);
    } else {
      const runs = state.editorial.selection.runs.filter((run) => run.phase === "writing");
      assert.equal(runs.length, 2);
      for (const run of runs) {
        const config = engine.readEditorialRun(store.files.get(`editorial/runs/${run.runId}/run.json`)).config;
        const candidate = candidates.find((entry) => entry.target.number === run.chapter);
        assert.deepEqual([config.assumes, config.apply], [[candidate.id], "ask"], "a sandbox linked to the proposal it assumes");
        assert.equal((await engine.editorialUpstreamState(store, { config })).state, "pending");
      }
    }
  }
});

// ─── The leftovers of the integration round: Writing from drafts, the Scripts upstream of the prose, the Director's consolidation of Scripts ────

const draftFile = (chapter, slot, number, title, body) => `---\ntype: paragraph-draft\nid: draft:paragraph:${chapter}:${slot}\nparagraph: paragraph:${chapter}:${slot}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\ncanon: draft\n---\n\n${body}\n`;
const scriptFile = (chapter, slot, body) => `---\ntype: script\nid: script:${chapter}:${slot}\nchapter: chapter:${chapter}\n---\n\n${body}\n`;
const ghostwriterScene = (request) => (request.json?.name === "ghostwriter_scene" ? { prose: "The tide rose over the quay, and Mira counted what it took.", summary: "The tide takes the quay." } : undefined);

test("B34: in Writing, a chapter not written yet is made as the Ghostwriter's proposal from its working drafts (the Writing's own request); one with nothing to write from is held", async () => {
  const files = bookFiles();
  files[engine.outlineChapterPath(5)] = engine.serializeOutlineChapter({ number: 5, title: "The Tide", body: "The tide takes the quay.", frontmatter: { uid: uidOf(5) } });
  files[engine.outlineChapterPath(6)] = engine.serializeOutlineChapter({ number: 6, title: "The Bell", body: "The bell rings." });
  files["drafts/005-tide/001-quay.md"] = draftFile("005-tide", "001-quay", 1, "Quay", "the tide takes the quay, Mira counts the boats");
  const store = new MemoryBookStore(files);
  const prepared = await engine.prepareEnvironmentRuns(store, { phases: ["writing"], chapters: [5, 6], gating: "skip", prompt: "Cold, short sentences.", language: "en" }, OPTIONS);
  assert.deepEqual(prepared.problems, []);
  assert.equal(prepared.phase, "writing");
  assert.deepEqual(items(prepared, "writing").map((item) => [item.chapter, item.action, item.via ?? null, item.source ?? null, item.apply ?? null, item.reason ?? null]), [[5, "run", "ghostwriter", "draft", "ask", null], [6, "hold", null, null, null, "unwritten"]]);
  assert.deepEqual(prepared.runs, [], "no editorial run: the Writing's request writes the proposal");
  assert.deepEqual(prepared.proposals.map((job) => [job.chapter, job.slug, job.source]), [[5, "005-tide", "draft"]]);
  assert.ok(engine.readEditorialStart({ runs: [], purpose: "campaign", selection: prepared.selection }).selection, "a start with the proposals of a selection and no run is one");
  assert.throws(() => engine.readEditorialStart({ runs: [] }), /editorial\.runs/);

  const before = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/") || path.startsWith("drafts/")));
  const ai = createFakeAutopilotAi({ answer: ghostwriterScene });
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  await session.start({ editorial: { runs: [], purpose: "campaign", selection: prepared.selection } });
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  assert.equal(state.lastError, null, state.lastError?.message);
  const [job] = state.editorial.selection.proposals;
  assert.deepEqual([job.chapter, job.status], [5, "proposed"]);
  const manifest = store.files.get(`editorial/candidates/prose/${job.candidate}/candidate.md`);
  assert.match(manifest, /slug: 005-tide/, "a proposal of chapter 5's first consolidated text");
  const asked = ai.calls.filter((call) => call.json?.name === "ghostwriter_scene");
  assert.equal(asked.length, 1, "one call per scene, no room");
  assert.match(asked[0].user, /Cold, short sentences\./, "the author's prompt reaches the Ghostwriter");
  assert.deepEqual(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/") || path.startsWith("drafts/"))), before, "nothing is written in the chapters or the drafts: a proposal waits for the author");
});

test("B34: in Writing, the Scripts are upstream of the prose: a Script not consolidated holds it (or a sandbox when allowed), a Script proposal waiting always holds it", async () => {
  const files = bookFiles();
  files["scripts/002-pier/001-scene.md"] = scriptFile("002-pier", "001-scene", "{section title=\"The pier\"\n  [action] Mira counts the boats.\n}");
  files["scripts/003-storm/001-scene.md"] = scriptFile("003-storm", "001-scene", "{section title=\"The storm\"\n  [action] The wall breaks.\n}");
  const store = new MemoryBookStore(files);
  // The Scripts of chapter 3 are consolidated; chapter 2's are not.
  const units = (await engine.scriptingConsolidationUnits(store)).filter((unit) => unit.chapter === 3);
  await engine.consolidateUnits(store, { level: "scripting", units, now: NOW });
  const plan = (gating) => engine.prepareEnvironmentRuns(store, { phases: ["writing"], chapters: [2, 3], gating, existing: { synopsis: "draft", prose: "draft" }, language: "en" }, OPTIONS);
  // The designs are not consolidated: `skip` lets the Scripts decide alone.
  const skipDesign = { ...(await plan("skip")) };
  assert.deepEqual(items(skipDesign, "writing").map((item) => [item.chapter, item.action]), [[2, "run"], [3, "run"]], "the author's skip lets every unit go");
  await consolidateEntries(store, [2, 3]);
  const required = await plan("require-upstream");
  assert.deepEqual(items(required, "writing").map((item) => [item.chapter, item.action, item.reason ?? null]), [[2, "hold", "script-open"], [3, "run", null]]);
  const assumed = await plan("allow-assumed");
  assert.deepEqual(items(assumed, "writing").map((item) => [item.chapter, item.action, item.apply, item.sandbox === true]), [[2, "run", "ask", true], [3, "run", "ask", false]]);
  // A proposal of chapter 3's Scripts waits for the author: its prose waits too, whatever the gating.
  await script.generateSceneScripts({ store, ai: (request) => createFakeAutopilotAi().complete(request), now: () => NOW }, { chapters: [3], mode: "all" });
  const pending = await plan("skip");
  assert.deepEqual(items(pending, "writing").map((item) => [item.chapter, item.action, item.reason ?? null]), [[2, "run", null], [3, "hold", "script-decision"]]);
});

test("B34: in Scripting with the Director deciding, the Scripts it applied are consolidated by it at the end of the phase (the Scripting's own units)", async () => {
  const files = bookFiles();
  files["scripts/002-pier/001-scene.md"] = scriptFile("002-pier", "001-scene", "{section title=\"The pier\"\n  [action] CURRENT-SCRIPT Mira counts the boats.\n}");
  const store = new MemoryBookStore(files);
  await consolidateEntries(store, [2]);
  const input = { phases: ["scripting"], chapters: [2], decision: "director", existing: { synopsis: "draft", prose: "draft", script: "delegate" }, request: { rounds: { count: 1, mode: "exact" }, participants: NO_ROOM }, language: "en" };
  const prepared = await engine.prepareEnvironmentRuns(store, input, OPTIONS);
  assert.deepEqual(prepared.problems, []);
  assert.deepEqual(items(prepared, "scripting").map((item) => [item.chapter, item.action, item.apply]), [[2, "run", "delegate"]]);
  await store.commit(prepared.changes, "the selection");
  // The Director of the fake model chooses the version that is not the Script the book has.
  const choose = (request) => {
    if (request.json?.name !== "director_version_choice") return undefined;
    const first = /VERSION A:([^]*?)VERSION B:/.exec(request.user)?.[1] ?? "";
    return { choice: first.includes("CURRENT-SCRIPT") ? "B" : "A", rationale: "The new Scripts serve the chapter.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
  };
  const session = new TestingAutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi({ answer: choose }), host: "browser", hostLabel: "test", retryDelayMs: 0, now: ticking() });
  await session.start({ editorial: { runs: prepared.runs.map((run) => run.runId), purpose: "campaign", selection: prepared.selection } });
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  assert.equal(state.lastError, null, state.lastError?.message);
  assert.deepEqual(state.editorial.done.map((run) => run.status), ["applied"], JSON.stringify(state.editorial.done));
  assert.doesNotMatch(store.files.get("scripts/002-pier/001-scene.md"), /CURRENT-SCRIPT/, "the Director applied the new Scripts");
  const ledger = (await engine.loadConsolidationLedger(store, "scripting")).ledger;
  const chapterRecord = ledger.records.find((record) => record.ref === `chapter:${uidOf(2)}`);
  assert.deepEqual([chapterRecord?.status, chapterRecord?.by], ["consolidated", "director"]);
  assert.match(chapterRecord.via, /^run:run-/);
  assert.ok(ledger.records.some((record) => record.ref.startsWith("scene:") && record.status === "consolidated"), "and the Script of its scene");
});
