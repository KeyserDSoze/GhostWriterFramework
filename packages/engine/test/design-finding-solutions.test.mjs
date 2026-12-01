import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, TestingAutopilotSession, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// #134, Phase 1: every finding of the analysis of a design has a solution (the analysis' own proposal, or one the Brainstormer writes with the director's taste right
// after the analysis), the author asks for another one, sees them all and chooses the one that stands, or writes her own; the one that stands is what a revision reads.

const {
  ANALYSIS_SOLUTION,
  AutopilotDesignError,
  BRAINSTORMER_FILE,
  FINDING_SOLUTIONS_KEPT,
  SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS,
  decideFinding,
  findingNote,
  findingsWithoutSolution,
  mergeCoherence,
  nextSolvingBatch,
  normalizeAutopilotState,
  parseAutopilotState,
  readDesignSolving,
  readFindingSolutions,
  readFindingSolving,
  readSolutionsStart,
  serializeAutopilotState,
  serializeBrainstormer,
  defaultBrainstormer,
  serializeOutlineChapter,
  solutionsOf,
  standingSolution,
  withSolution,
  writeOutlineBrief,
} = engine;

const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const STATE = "autopilot/state.json";
const DESIGN = { design: { chapters: 6, workflow: { rubric: true, chapterReview: true, coherence: true } }, options: { readersOnPlan: false, pauseAfterPlan: false } };
const FERRY = { severity: "major", kind: "timeline", chapters: [4, 5], requires: [5], text: "The ferry runs on a closed day.", proposal: "Move it a day." };
const ORRIN = { severity: "minor", kind: "character", chapters: [2], requires: [2], text: "Orrin is kind for no reason." };

function clock(start = "2026-11-29T09:00:00.000Z") {
  let tick = Date.parse(start);
  return () => new Date((tick += 1000));
}

function makeSession(store, ai, now) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "browser", hostLabel: "test", retryDelayMs: 0, now, manualPlanning: true });
  session.subscribe((event) => events.push(event));
  return { session, events, state: () => parseAutopilotState(store.files.get(STATE)) };
}

async function run(store, ai, start, now) {
  const made = makeSession(store, ai, now);
  await made.session.start(start);
  await made.session.waitForIdle();
  return { ...made, state: made.state() };
}

const names = (ai) => ai.calls.map((call) => call.json?.name ?? call.label);
const ended = (events) => events.filter((event) => event.type === "run-ended").at(-1)?.code;
const findingOf = (state, text) => state.design.coherence.findings.find((finding) => finding.text === text);

/** A book the autopilot designed, whose analysis found the ferry (with a proposal) and Orrin (without one). */
async function designed(now, brainstormer = true, findings = [FERRY, ORRIN]) {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0, title: "The Glass Harbor" }));
  await writeOutlineBrief(store, { idea: IDEA, genre: "mystery", audience: "adults", wordsPerScene: 200 });
  if (brainstormer) await store.commit([{ path: BRAINSTORMER_FILE, content: serializeBrainstormer({ ...defaultBrainstormer("en"), name: "Vera Lune", persona: "A brainstormer who loves the harbor." }), expectedHash: null }], "The Brainstormer");
  const ai = createFakeAutopilotAi({ coherence: () => ({ findings, summary: `${findings.length} things.` }) });
  const first = await run(store, ai, DESIGN, now);
  assert.equal(first.state.design.outcome, "target", first.state.lastError?.message);
  return { store, first, ai };
}

test("what a finding keeps of its solutions is read where it is used: the whole ones, at most eight, the chosen one only if it has it; the state passes it through", () => {
  const at = "2026-11-29T09:00:00.000Z";
  const solution = (index, by = "ai") => ({ id: `s-0000000${index}`, text: `Solution ${index}.`, chapters: [index], by, at });
  assert.equal(readFindingSolving(undefined), undefined);
  assert.equal(readFindingSolving({ solutions: [{ id: "x", text: "no" }] }), undefined);
  const read = readFindingSolving({ solutions: [solution(1), { ...solution(2), by: "robot" }, { ...solution(3), text: "  " }, solution(4, "author"), solution(4)], chosen: "s-00000009", applied: { run: at, at, solution: "s-00000001" } });
  assert.deepEqual(read, { solutions: [solution(1), solution(4, "author")], applied: { run: at, at, solution: "s-00000001" } }, "the broken ones, the repeated id and a chosen one it does not have are left out");
  assert.equal(readFindingSolving({ solutions: [solution(1)], chosen: ANALYSIS_SOLUTION }).chosen, "proposal", "the analysis' own proposal can be the one chosen");
  const finding = { id: "a-0123abcd", source: "ai", kind: "timeline", severity: "major", chapters: [4], requires: [5], text: "Wrong.", proposal: "Fix it.", owner: "autopilot", status: "open", round: 1, seen: 1 };
  let many = { ...finding, solving: { solutions: [solution(1)], chosen: "s-00000001" } };
  for (let index = 2; index <= FINDING_SOLUTIONS_KEPT + 2; index += 1) many = withSolution(many, { ...solution(index % 10), id: `s-000000a${index.toString(16)}` });
  const kept = readFindingSolving(many.solving);
  assert.equal(kept.solutions.length, FINDING_SOLUTIONS_KEPT);
  assert.equal(kept.solutions[0].id, "s-00000001", "the one chosen is never the one that goes");
  assert.equal(kept.chosen, "s-00000001");
  // The state that every page reads keeps the record as it is.
  const base = JSON.parse(serializeAutopilotState(engine.createAutopilotState(new Date(at), { idea: IDEA })));
  const design = { startedAt: at, chapters: 6, rounds: [], endedAt: at, outcome: "target", solving: { findings: ["a-0123abcd"], done: [], startedAt: at }, coherence: { sig: "0123abcd", round: 1, at, findings: [{ ...finding, solving: { solutions: [solution(1)] } }], summary: "x" } };
  const state = normalizeAutopilotState({ ...base, design });
  assert.deepEqual(state.design.coherence.findings[0].solving, { solutions: [solution(1)] });
  assert.deepEqual(readDesignSolving(state.design.solving), { findings: ["a-0123abcd"], done: [], startedAt: at });
  assert.equal(readDesignSolving({ findings: ["nope"], startedAt: at }), undefined);
});

test("every finding has a solution: the analysis' own proposal, else one the Brainstormer writes with the director's taste right after the analysis, in the design run", async () => {
  const now = clock();
  const { first, ai } = await designed(now);
  assert.deepEqual(names(ai).slice(-3), ["design_coherence", "design_finding_solutions", "design_review"], "after the analysis, before the director's review");
  const call = ai.calls.find((entry) => entry.json?.name === "design_finding_solutions");
  assert.match(call.system, /Brainstormer: Vera Lune\. A brainstormer who loves the harbor\./, "in the Brainstormer's voice");
  assert.match(call.user, /THE DIRECTOR'S TASTE:/);
  assert.match(call.user, /PROBLEM \[a-[0-9a-f]{8}\] \(minor, character; chapters 2; revise 2\): Orrin is kind for no reason\./);
  assert.doesNotMatch(call.user, /The ferry runs on a closed day/, "the finding with the analysis' proposal is not asked");
  const ferry = findingOf(first.state, FERRY.text);
  const orrin = findingOf(first.state, ORRIN.text);
  assert.deepEqual(solutionsOf(ferry).map((entry) => [entry.id, entry.by, entry.text]), [["proposal", "analysis", "Move it a day."]]);
  assert.equal(standingSolution(orrin).by, "ai");
  assert.match(standingSolution(orrin).text, /^Solution 1 for a-[0-9a-f]{8}: change chapter 2/);
  assert.deepEqual(standingSolution(orrin).chapters, [2]);
  assert.deepEqual(findingsWithoutSolution(first.state.design), []);
  assert.equal(findingNote(orrin), `${ORRIN.text} → ${standingSolution(orrin).text}`, "what a revision reads");
});

test("more than three batches of findings keep advancing instead of being mistaken for a loop", async () => {
  const now = clock();
  const texts = [
    "The ferry timetable contradicts the market scene.",
    "Mira's debt to Orrin has no earlier setup.",
    "The council learns of the breach before any witness reports it.",
    "The lighthouse signal appears before its keeper arrives.",
    "A clue to the hidden ledger vanishes between chapters.",
    "The tide returns too soon for the rescue plan.",
    "Orrin hides the map but later acts as though he never saw it.",
    "The shard changes owner without a handoff.",
    "The storm removes a bridge that a later scene uses.",
    "Mira forgives Ilyan without a cost to explain it.",
    "A secret meeting happens twice at the same hour.",
    "The harbor bell's damage is forgotten after the escape.",
    "The glassmaker's promise conflicts with the opening vow.",
    "A witness names the culprit before hearing the testimony.",
    "The floodgate needs a key that no chapter introduces.",
    "The letter reaches the council after they quote its contents.",
    "The villain abandons the ledger and later retrieves it from home.",
    "The sisters split up, then share information neither could know.",
    "The final bargain repeats the stakes of the previous bargain.",
  ];
  const findings = texts.map((text, index) => ({ ...ORRIN, chapters: [(index % 6) + 1], requires: [(index % 6) + 1], text }));
  const { first, ai } = await designed(now, false, findings);
  assert.equal(first.state.lastError, null, "the design run did not stop for lack of progress");
  assert.equal(names(ai).filter((name) => name === "design_finding_solutions").length, 4, "six, six, six and one finding");
  assert.equal(first.state.design.coherence.findings.length, 19);
  assert.deepEqual(findingsWithoutSolution(first.state.design), []);
});

test("a finding a check found gets a solution too, in a review on request, and what the next analysis finds again keeps its solutions", async () => {
  const now = clock();
  const { store, first } = await designed(now);
  // The author keeps only the goal of chapter 3: a check finds its design incomplete.
  const entry = [...store.files].find(([path]) => path === "outline/chapters/003.md");
  await store.commit([{ path: entry[0], content: serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault.", design: { goal: "Open the vault." }, origin: "author" }), expectedHash: (await store.read(entry[0])).hash }], "The author trims chapter 3");
  const ai = createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY, ORRIN], summary: "Two things, again." }) });
  const made = await run(store, ai, { design: { reviewOnly: true } }, now);
  assert.equal(ended(made.events), "designReviewed", made.state.lastError?.message);
  const check = made.state.design.coherence.findings.find((finding) => finding.source === "check" && finding.chapters.includes(3));
  assert.ok(check, "the check found it");
  assert.equal(standingSolution(check).by, "ai", "the check's finding has a solution");
  const solved = ai.calls.find((call) => call.json?.name === "design_finding_solutions");
  assert.match(solved.user, new RegExp(`PROBLEM \\[${check.id}\\]`));
  assert.doesNotMatch(solved.user, /Orrin is kind/, "the one that has a solution is not asked again");
  assert.deepEqual(findingOf(made.state, ORRIN.text).solving, findingOf(first.state, ORRIN.text).solving, "found again, it keeps its solutions");
});

test("the author chooses the solution that stands, the analysis' own or one of hers, and the director's review reads it", async () => {
  const now = clock();
  const { first } = await designed(now);
  const at = "2026-11-29T10:00:00.000Z";
  const orrin = findingOf(first.state, ORRIN.text);
  const ferry = findingOf(first.state, FERRY.text);
  let state = decideFinding(first.state, { id: orrin.id, action: "choose", text: "Give Orrin a debt to Mira's father, in chapter 2." }, at);
  let chosen = findingOf(state, ORRIN.text);
  assert.equal(standingSolution(chosen).by, "author");
  assert.equal(standingSolution(chosen).text, "Give Orrin a debt to Mira's father, in chapter 2.");
  assert.equal(solutionsOf(chosen).length, 2, "her own is kept with the others");
  assert.equal(chosen.status, "open", "choosing decides nothing else");
  state = decideFinding(state, { id: orrin.id, action: "choose", solution: solutionsOf(chosen)[0].id }, at);
  assert.equal(standingSolution(findingOf(state, ORRIN.text)).by, "ai", "the earlier one stands again");
  state = decideFinding(state, { id: ferry.id, action: "choose", solution: "proposal" }, at);
  assert.equal(readFindingSolving(findingOf(state, FERRY.text).solving).chosen, "proposal");
  for (const [input, code] of [[{ id: orrin.id, action: "choose", solution: "s-ffffffff" }, "invalid_request"], [{ id: orrin.id, action: "choose", text: "  " }, "invalid_request"], [{ id: orrin.id, action: "choose", text: "x".repeat(701) }, "invalid_request"], [{ id: "a-00000000", action: "choose", solution: "proposal" }, "unknown_finding"]]) {
    assert.throws(() => decideFinding(state, input, at), (error) => error instanceof AutopilotDesignError && error.code === code, JSON.stringify(input).slice(0, 60));
  }
  // Asked to fix it, the director's review reads the solution that stands.
  const store = new MemoryBookStore(Object.fromEntries([...(await designedStore(now)).files]));
  await store.commit([{ path: STATE, content: serializeAutopilotState(decideFinding(decideFinding(parseAutopilotState(store.files.get(STATE)), { id: orrin.id, action: "choose", text: "Give Orrin a debt to Mira's father, in chapter 2." }, at), { id: orrin.id, action: "fix" }, at)), expectedHash: (await store.read(STATE)).hash }], "The author's choice, and a fix");
  const ai = createFakeAutopilotAi({ coherence: () => ({ findings: [FERRY, ORRIN], summary: "Two things." }) });
  await run(store, ai, { design: {}, limits: { steps: 8 } }, now);
  const review = ai.calls.find((call) => call.json?.name === "design_review");
  assert.ok(review, names(ai).join(", "));
  assert.match(review.user, /Orrin is kind for no reason\. → Give Orrin a debt to Mira's father, in chapter 2\./);
});

async function designedStore(now) {
  return (await designed(now)).store;
}

test("another solution is a run of its own: one call for the findings asked, a solution different from the ones they have, and the run stops for the author", async () => {
  const now = clock();
  const { store, first } = await designed(now);
  const orrin = findingOf(first.state, ORRIN.text);
  const ferry = findingOf(first.state, FERRY.text);
  const ai = createFakeAutopilotAi();
  const made = await run(store, ai, { solutions: { findings: [orrin.id, ferry.id] } }, now);
  assert.deepEqual(names(ai), ["design_finding_solutions"], "one call, nothing else");
  assert.equal(ended(made.events), "findingSolutionsReady");
  assert.equal(made.state.message, "New solutions for 2 problems wait for you in the Studio: choose the one that stands for each problem.");
  assert.equal(made.state.planning.gates["plan-approved"].status, first.state.planning.gates["plan-approved"].status, "not the go-ahead to the plan");
  assert.match(ai.calls[0].user, /Solutions it has \(propose a different one\):\n  1\. Move it a day\./, "the solutions it has are told");
  assert.deepEqual(solutionsOf(findingOf(made.state, FERRY.text)).map((entry) => entry.by), ["analysis", "ai"]);
  assert.equal(standingSolution(findingOf(made.state, ORRIN.text)).text.startsWith("Solution 2 for"), true, "the newest stands");
  assert.deepEqual(readDesignSolving(made.state.design.solving).done.sort(), [orrin.id, ferry.id].sort());
  assert.equal(made.state.design.outcome, first.state.design.outcome, "the design is not touched");
  // Done, the next start leaves it.
  const after = await run(store, createFakeAutopilotAi(), { limits: { steps: 1 } }, now);
  assert.equal(after.state.design.solving, undefined);
});

test("a run of solutions is refused for findings the design does not have or that are fixed, and stands alone", async () => {
  const now = clock();
  const { store, first } = await designed(now);
  const refused = async (start, code) => assert.rejects(makeSession(store, createFakeAutopilotAi(), now).session.start(start), (error) => error instanceof AutopilotDesignError && error.code === code, JSON.stringify(start));
  await refused({ solutions: { findings: ["a-00000000"] } }, "unknown_finding");
  await refused({ solutions: { findings: [] } }, "invalid_request");
  await refused({ solutions: { findings: ["nope"] } }, "invalid_request");
  await refused({ solutions: { ids: ["a-00000000"] } }, "invalid_request");
  await refused({ solutions: { findings: [findingOf(first.state, FERRY.text).id] }, design: { reviewOnly: true } }, "invalid_request");
  assert.deepEqual(readSolutionsStart({ findings: ["a-0123abcd", "a-0123abcd"] }), { findings: ["a-0123abcd"] });
});

test("#130 with the solutions: a run of solutions cut short is finished by the next start, whoever makes it, and is never the go-ahead to the plan", async () => {
  for (const resume of [{}, { afterRestart: true }]) {
    const now = clock();
    const { store, first } = await designed(now);
    const many = first.state.design.coherence.findings.map((finding) => finding.id);
    const cut = makeSession(store, createFakeAutopilotAi({ delayMs: 40 }), now);
    await cut.session.start({ solutions: { findings: many } });
    cut.session.pause("now");
    await cut.session.waitForIdle();
    assert.ok(nextSolvingBatch(cut.state()).length, "cut short");
    const ai = createFakeAutopilotAi();
    const resumed = await run(store, ai, resume, now);
    assert.equal(ended(resumed.events), "findingSolutionsReady", JSON.stringify(resume));
    assert.deepEqual(names(ai), ["design_finding_solutions"], "the solutions, and nothing else");
    assert.equal(resumed.state.planning.gates["plan-approved"].status, first.state.planning.gates["plan-approved"].status);
  }
});

test("a reply of solutions is checked: one for every problem asked, whole, new, naming chapters of the book", () => {
  const asked = [{ id: "a-0123abcd", requires: [5], proposal: "Move it a day.", solving: undefined }, { id: "c-89abcdef", requires: [3], solving: undefined }];
  const chapters = new Set([1, 2, 3, 4, 5]);
  const read = readFindingSolutions([{ id: "a-0123abcd", text: "Set it on Tuesday.", chapters: [5, 9] }, { id: "[c-89abcdef]", text: "Fill the design of chapter 3.", chapters: [] }], { asked, chapters });
  assert.deepEqual([...read], [["a-0123abcd", { text: "Set it on Tuesday.", chapters: [5] }], ["c-89abcdef", { text: "Fill the design of chapter 3.", chapters: [3] }]]);
  for (const [reply, problem] of [
    [[{ id: "a-0123abcd", text: "Set it on Tuesday.", chapters: [5] }], /no solution for c-89abcdef/],
    [[{ id: "a-0123abcd", text: "move it a  day.", chapters: [5] }, { id: "c-89abcdef", text: "x", chapters: [3] }], /repeats one it has/],
    [[{ id: "a-0123abcd", text: "x".repeat(701), chapters: [5] }, { id: "c-89abcdef", text: "x", chapters: [3] }], /over the 700 allowed/],
    [[{ id: "a-99999999", text: "x", chapters: [5] }], /is not a problem that was asked/],
    ["nope", /must be a list/],
  ]) assert.throws(() => readFindingSolutions(reply, { asked, chapters }), problem);
});

test("the engine's client sends solutions and choices only to a personal server that announces autopilot-design-findings-solutions", async () => {
  assert.equal(SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS, "autopilot-design-findings-solutions");
  const serverWith = (features) => {
    const log = [];
    const fetch = async (input, init = {}) => {
      const url = new URL(input);
      log.push({ method: init.method ?? "GET", path: url.pathname, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.35", engineVersion: "0.1.43", serverId: "s", label: "Test", git: true, features, publicKey: "k", fingerprint: "f", supervised: false });
      return Response.json({ bookId: "b", state: null, summary: null, activities: [], live: null, running: true, host: "server" });
    };
    return { log, client: new engine.NarrariumServerClient({ baseUrl: "http://127.0.0.1:24242", token: "nrs_me", fetch }) };
  };
  const base = ["autopilot", "autopilot-outline-brief", "autopilot-design", "autopilot-design-review"];
  const old = serverWith(base);
  for (const call of [() => old.client.startAutopilot("b", { solutions: { findings: ["a-0123abcd"] } }), () => old.client.decideDesignFinding("b", { id: "a-0123abcd", action: "choose", solution: "proposal" })]) {
    const refusal = await call().then(() => null, (failure) => failure);
    assert.deepEqual([refusal?.status, refusal?.code], [501, "feature_unavailable"]);
  }
  assert.deepEqual(old.log.filter((request) => request.path !== "/api/v1/info"), [], "nothing is sent");
  await old.client.decideDesignFinding("b", { id: "a-0123abcd", action: "mine" });
  assert.equal(old.log.at(-1).path, "/api/v1/books/b/autopilot/design/finding", "the other decisions still go");
  const current = serverWith([...base, "autopilot-design-findings-solutions"]);
  await current.client.startAutopilot("b", { solutions: { findings: ["a-0123abcd"] } });
  assert.deepEqual(current.log.at(-1).body, { solutions: { findings: ["a-0123abcd"] } });
  await current.client.decideDesignFinding("b", { id: "a-0123abcd", action: "choose", text: "Mine." });
  assert.deepEqual(current.log.at(-1).body, { id: "a-0123abcd", action: "choose", text: "Mine." });
});

test("merging a new analysis keeps the solutions and the choice of a finding found again", () => {
  const at = "2026-11-29T09:00:00.000Z";
  const old = { id: "a-0123abcd", source: "ai", kind: "timeline", severity: "major", chapters: [4, 5], requires: [5], text: "The ferry runs on a closed day.", owner: "autopilot", status: "mine", round: 1, seen: 1, solving: { solutions: [{ id: "s-00000001", text: "Tuesday.", chapters: [5], by: "author", at }], chosen: "s-00000001" } };
  const fresh = { ...old, id: "a-99999999", status: "open", round: 2, seen: 2, text: "The ferry runs on a day when the harbor is closed.", solving: undefined };
  const [merged] = mergeCoherence([old], [fresh], 2);
  assert.equal(merged.id, "a-0123abcd");
  assert.deepEqual(merged.solving, old.solving);
  assert.equal(merged.status, "mine");
});
