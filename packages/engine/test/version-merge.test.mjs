import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi, MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { mergeVersions, resumeVersionMerge, loadVersionMerge, versionMergePath, versionMergeInputsChanged, readVersionProvenance, VersionOperationError } from "../dist/editorial/versions/index.js";
import { readSynopsisCandidate, synopsisCandidatePath, synopsisCandidateState, writeSynopsisCandidate } from "../dist/editorial/versions/synopsis.js";
import { loadProseCandidate, proseCandidateHash, writeProseCandidate } from "../dist/editorial/versions/prose.js";
import { planWritingPromotion } from "../dist/writing/promote.js";
import { readOutlineChapter } from "../dist/book/outline.js";
import { parseMarkdown } from "../dist/markdown/frontmatter.js";

// «Merge with a prompt» (mandate 2 §8, B28, B30, B31, A27): the Director instructs (a real call that sees both versions and the author's prompt), the
// Ghostwriter materializes C, the Director validates the C that was written; C is a NEW proposal of its level with its parents and their fingerprints, A and
// B stay as they were, and nothing is applied unless the author delegated it and C is valid, fresh and unlocked. Every reply is committed as it arrives.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const ENTRY_PATH = "outline/chapters/003.md";
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\nmood: grey\ndesign:\n  goal: Reach the harbour.\n  custom_key: kept\n---\n\nMira reaches the harbour at dawn and finds the boats gone.\n";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";
const LOCKED_DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n  - id: d-001\n    decision: Nobody says the word lighthouse before chapter 9.\n    reason: The reveal.\n    status: locked\n    avoid:\n      - lighthouse\n    date: 2026-11-20\n---\n";
const B_BODY = "Mira reaches the harbour at night: the lamp is out and the tide is wrong.";
const C_BODY = "Mira reaches the harbour at night and finds the boats gone; the tide is wrong.";
const PROMPT = "Keep the night of B and the missing boats of A.";

async function designBook(decisions = DECISIONS) {
  const store = new MemoryBookStore({ ...seedBookFiles(), [ENTRY_PATH]: ENTRY, "bible/decisions.md": decisions });
  const file = await store.read(ENTRY_PATH);
  const { entry } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: "cand-bbbbbbbbbbbb", target: { kind: "entry", number: 3, uid: "ch-a1b2c3d4e5f6" }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-abcdef123456", round: 2, now: NOW, title: "The Harbour at Night", body: B_BODY, design: { goal: "Reach the harbour unseen.", pov: ["Mira Vale"] }, note: "Night raises the stakes." });
  await store.commit([change], "a draft");
  return { store, entry, bPath: change.path };
}

const instructions = (overrides = {}) => ({ verdict: "merge", summary: "The night of B, the missing boats of A.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night", "the wrong tide"], instructions: ["Set it at night.", "Keep the boats gone."], constraints: ["The entry is a plan, not prose."], conflicts: [], rationale: "Both together raise the stakes.", ...overrides });
const designVersion = (body = C_BODY) => ({ rationale: "As instructed.", kept_from_a: ["the boats"], kept_from_b: ["the night"], version: { title: "The Harbour at Night", text: body, design: { goal: "Reach the harbour unseen.", events: ["Mira arrives at night.", "The boats are gone."], ending: "She hides." } } });
const valid = { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions and keeps both." };
const invalid = { valid: false, problems: ["The boats are not gone."], repair: ["Say the boats are gone."], fix_parts: [], rationale: "It forgot A." };

function fakeAi(answers) {
  const counts = new Map();
  return createFakeAutopilotAi({
    answer: (request) => {
      const name = request.json?.name;
      const answer = answers[name];
      if (answer === undefined) return undefined;
      const count = (counts.get(name) ?? 0) + 1;
      counts.set(name, count);
      return typeof answer === "function" ? answer(request, count) : answer;
    },
  });
}

const ports = (store, ai, extra = {}) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en", ...extra });
const unit = { level: "design", target: "entry", number: 3 };
const B = { kind: "candidate", id: "cand-bbbbbbbbbbbb" };
const A = { kind: "current" };

test("B28: the Director instructs, the Ghostwriter materializes, the Director validates; C is a new proposal with its parents, A and B untouched (A27: not applied)", async () => {
  const { store, entry, bPath } = await designBook();
  const before = store.toObject();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT });
  assert.equal(result.status, "completed");
  // Three separate calls, in order, each through its agent's task of the router.
  assert.deepEqual(ai.calls.map((call) => [call.capability, call.json?.name]), [["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
  const [instruct, materialize, validate] = ai.calls;
  assert.match(instruct.user, /finds the boats gone/, "the Director reads A");
  assert.match(instruct.user, /the lamp is out and the tide is wrong/, "the Director reads B");
  assert.match(instruct.user, /Keep the night of B and the missing boats of A\./, "the Director reads the author's prompt");
  assert.match(instruct.system, /never unlock/i);
  assert.match(materialize.user, /Set it at night\./, "the Ghostwriter reads the Director's instructions");
  assert.match(validate.user, /the tide is wrong\./, "the Director validates the C that was written");
  assert.match(validate.user, /THE DETERMINISTIC CHECK FOUND NOTHING/);
  // C: a new candidate of the Synopsis, origin merge, made on the active entry as it was, with the prompt, the parents and their fingerprints.
  assert.ok(result.candidate?.valid);
  const cPath = synopsisCandidatePath(result.candidate.id);
  const cFile = await store.read(cPath);
  const c = readSynopsisCandidate(cFile.content, cFile.path, cFile.hash).value;
  assert.equal(c.origin, "merge");
  assert.equal(c.status, "proposed");
  assert.equal(c.body, C_BODY);
  assert.equal(c.base_hash, entry.hash);
  const provenance = readVersionProvenance(c.extra.version_op);
  assert.equal(provenance.origin, "merge");
  assert.equal(provenance.operation, result.id);
  assert.equal(provenance.prompt, PROMPT);
  assert.deepEqual(provenance.parents.map((parent) => parent.ref), [A, B]);
  assert.equal(provenance.parents[0].fingerprint, entry.contentDigest);
  assert.deepEqual(provenance.details.instructions.instructions, ["Set it at night.", "Keep the boats gone."]);
  assert.equal(provenance.details.validation.valid, true);
  // A and B are as they were, and C waits for the author: nothing applied.
  assert.equal(store.files.get(ENTRY_PATH), before[ENTRY_PATH]);
  assert.equal(store.files.get(bPath), before[bPath]);
  assert.equal(synopsisCandidateState(c, entry), "pending");
  // The record keeps every reply, committed as it arrived (one commit a reply; C with the last).
  const record = await loadVersionMerge(store, result.id);
  assert.deepEqual(record.steps.map((step) => [step.step, step.agent, step.attempt]), [["instruct", "director", 1], ["materialize", "ghostwriter", 1], ["validate", "director", 1]]);
  assert.deepEqual(record.result, { candidate: c.id, path: cPath, valid: true });
  const merges = store.commits.filter((commit) => commit.paths.includes(versionMergePath(result.id)));
  assert.equal(merges.length, 3);
  assert.ok(merges[2].paths.includes(cPath), "C is written with the last reply's record, in one commit");
  assert.equal(result.usage.calls, 3);
});

test("an invalid C gets ONE repair inside the operation; still invalid, it is kept as incomplete with its problems, never applied", async () => {
  const { store } = await designBook();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: (_request, count) => (count === 1 ? invalid : { ...invalid, problems: ["Still no boats."] }) });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, apply: "delegate" });
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_director_instructions", "merge_version", "merge_validation", "merge_version", "merge_validation"]);
  assert.match(ai.calls[3].user, /The boats are not gone\./, "the repair says what the Director found");
  assert.match(ai.calls[3].user, /YOUR PREVIOUS VERSION OF C/);
  assert.equal(result.status, "incomplete");
  assert.deepEqual(result.problems, ["Still no boats."]);
  assert.equal(result.candidate.valid, false);
  // The last proposal is kept (it was paid for), and a delegated merge applies nothing that is not valid.
  assert.ok(store.files.has(synopsisCandidatePath(result.candidate.id)));
  assert.equal(store.files.get(ENTRY_PATH), ENTRY);
  assert.equal(result.record.delegation.applied, false);
});

test("a request that would break a lock: the Director answers needs_author and no Ghostwriter is called", async () => {
  const { store } = await designBook(LOCKED_DECISIONS);
  const ai = fakeAi({ merge_director_instructions: instructions({ verdict: "needs_author", instructions: [], conflicts: ["The prompt asks to name the lighthouse: the locked decision d-001 forbids it before chapter 9."] }) });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: "Name the lighthouse." });
  assert.equal(result.status, "needs_author");
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_director_instructions"]);
  assert.match(ai.calls[0].user, /LOCKED DECISIONS/);
  assert.match(result.problems[0], /d-001/);
  assert.equal(result.candidate, undefined);
  assert.equal([...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).length, 1, "no C");
});

test("a lock no reply can overrule: a C that breaks a locked decision is invalid whatever the Director says (deterministic check)", async () => {
  const { store } = await designBook(LOCKED_DECISIONS);
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion("Mira reaches the harbour at night; the lighthouse is dark."), merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, apply: "delegate" });
  assert.equal(result.status, "incomplete");
  assert.match(result.record.validation.deterministic.join(" "), /d-001/);
  assert.equal(result.record.validation.directorValid, true);
  assert.equal(result.record.validation.valid, false);
  assert.match(ai.calls[2].user, /THE DETERMINISTIC CHECK FOUND \(each makes C invalid\)/);
  assert.equal(store.files.get(ENTRY_PATH), ENTRY, "a delegated merge never applies a locked C");
});

test("B31: the active entry changed while the merge ran — C is kept, marked stale, and a delegated merge applies nothing", async () => {
  const { store } = await designBook();
  const EDITED = ENTRY.replace("at dawn", "at noon");
  const ai = fakeAi({
    merge_director_instructions: instructions(),
    merge_version: () => {
      store.write(ENTRY_PATH, EDITED); // the author edits the entry while the Ghostwriter writes
      return designVersion();
    },
    merge_validation: valid,
  });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, apply: "delegate" });
  assert.equal(result.status, "stale");
  assert.deepEqual(result.record.stale.sort(), ["a", "base"]);
  assert.equal(store.files.get(ENTRY_PATH), EDITED, "the author's edit stays: nothing applied");
  assert.equal(result.record.delegation.applied, false);
  const cFile = await store.read(synopsisCandidatePath(result.candidate.id));
  const c = readSynopsisCandidate(cFile.content, cFile.path, cFile.hash).value;
  const now = await store.read(ENTRY_PATH);
  const { entry } = await readOutlineChapter(now.path, 3, now.content, now.hash);
  assert.equal(synopsisCandidateState(c, entry), "stale", "C, made on the entry as it was, is stale: «Use» refuses it until compared again");
});

test("B31: B changed after the merge — its inputs say so, so C is applied only after a new comparison", async () => {
  const { store, bPath } = await designBook();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT });
  assert.equal(result.status, "completed");
  assert.deepEqual(await versionMergeInputsChanged({ store, record: result.record }), []);
  store.write(bPath, store.files.get(bPath).replace(B_BODY, `${B_BODY} A storm.`));
  assert.deepEqual(await versionMergeInputsChanged({ store, record: result.record }), ["b"]);
});

test("a delegated merge that is valid, fresh and unlocked is adopted by the Director: the entry takes C, keeping its keys, as a ChangeSet", async () => {
  const { store } = await designBook();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, apply: "delegate" });
  assert.equal(result.status, "completed");
  assert.equal(result.record.delegation.applied, true);
  const entry = parseMarkdown(store.files.get(ENTRY_PATH));
  assert.equal(entry.body, C_BODY);
  assert.equal(entry.frontmatter.uid, "ch-a1b2c3d4e5f6");
  assert.equal(entry.frontmatter.mood, "grey");
  assert.ok([...store.files.keys()].some((path) => path.startsWith("editorial/changes/")), "the adoption is a ChangeSet of the book");
});

test("a merge stopped by a failure goes on from its next step, without asking again what it saved", async () => {
  const { store } = await designBook();
  const failing = createFakeAutopilotAi({ failOn: { call: 2, error: new Error("The provider is down.") }, answer: (request) => ({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid })[request.json?.name] });
  const first = await mergeVersions(ports(store, failing), { unit, a: A, b: B, prompt: PROMPT });
  assert.equal(first.status, "failed");
  assert.match(first.error, /provider is down/);
  const saved = await loadVersionMerge(store, first.id);
  assert.deepEqual(saved.steps.map((step) => step.step), ["instruct"], "the Director's reply was saved");
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid });
  const resumed = await resumeVersionMerge(ports(store, ai), first.id);
  assert.equal(resumed.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_version", "merge_validation"], "the instructions are not asked again");
});

test("the same idempotency key finds the same merge: no second operation, no new call", async () => {
  const { store } = await designBook();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: designVersion(), merge_validation: valid });
  const first = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, idempotencyKey: "mcp-42" });
  const again = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: PROMPT, idempotencyKey: "mcp-42" });
  assert.equal(again.id, first.id);
  assert.equal(again.candidate.id, first.candidate.id);
  assert.equal(ai.calls.length, 3);
});

test("the Brainstormer contributes in Design when asked: a call of its own, its ideas read by the Ghostwriter", async () => {
  const { store } = await designBook();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_brainstormer_ideas: { ideas: [{ idea: "Let a single bell ring in the empty harbour.", why: "It makes the absence heard." }] }, merge_version: designVersion(), merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, mode: "creative", brainstormer: true });
  assert.equal(result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.capability), ["director", "brainstormer", "merge", "director"]);
  assert.match(ai.calls[0].user, /choose creatively/);
  assert.match(ai.calls[2].user, /a single bell ring/);
});

test("refusals before any call: the same version twice, B as the current one, an instructed merge without a prompt", async () => {
  const { store } = await designBook();
  const ai = fakeAi({});
  await assert.rejects(mergeVersions(ports(store, ai), { unit, a: B, b: B, prompt: PROMPT }), (error) => error instanceof VersionOperationError && error.code === "invalid");
  await assert.rejects(mergeVersions(ports(store, ai), { unit, a: B, b: A, prompt: PROMPT }), (error) => error instanceof VersionOperationError);
  await assert.rejects(mergeVersions(ports(store, ai), { unit, a: A, b: B, mode: "instructed", prompt: " " }), (error) => error instanceof VersionOperationError);
  await assert.rejects(mergeVersions(ports(store, ai), { unit: { level: "design", target: "entry", number: 4 }, a: A, b: B, prompt: PROMPT }), (error) => error instanceof VersionOperationError);
  assert.equal(ai.calls.length, 0);
});

// ─── B30: the prose ─────────────────────────────────────────────────────────

const CHAPTER = "003-the-harbour";
const FINAL_1 = `---\ntype: paragraph\nid: paragraph:${CHAPTER}:001-dawn\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: Dawn\nuid: sc-dawn00000001\nsummary: Mira arrives.\n---\n\nMira walked to the harbour at dawn. The boats were gone.\n`;
const FINAL_2 = `---\ntype: paragraph\nid: paragraph:${CHAPTER}:002-tide\nchapter: chapter:${CHAPTER}\nnumber: 2\ntitle: Tide\nuid: sc-tide00000002\n---\n\nThe tide came in, slow and wrong.\n`;

async function proseBook() {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 3\ntitle: The Harbour\nuid: ch-a1b2c3d4e5f6\n---\n\n# The Harbour\n`,
    [`chapters/${CHAPTER}/001-dawn.md`]: FINAL_1,
    [`chapters/${CHAPTER}/002-tide.md`]: FINAL_2,
    [`drafts/${CHAPTER}/001-dawn.md`]: "---\ntype: paragraph-draft\n---\n\nmy notes on dawn\n",
    "bible/decisions.md": DECISIONS,
  });
  const write = await writeProseCandidate({
    read: (path) => store.read(path),
    id: "cand-prose0000001",
    chapter: { slug: CHAPTER, number: 3, title: "The Harbour" },
    scenes: [
      { slug: "001-dawn", number: 1, title: "Dawn", uid: "sc-dawn00000001", body: "Night. Mira ran to the harbour; the lamp was out." },
      { slug: "002-tide", number: 2, title: "Tide", uid: "sc-tide00000002", body: "The tide rose against the moon." },
    ],
    origin: "editorial",
    now: NOW,
  });
  await store.commit(write.changes, "a proposal");
  return { store };
}

test("B30: the prose is merged scene by scene — Director, Ghostwriter per scene, Director — into a new proposal; the finals, the draft and B stay, and every version is recoverable", async () => {
  const { store } = await proseBook();
  const before = store.toObject();
  const ai = fakeAi({
    merge_director_instructions: instructions({ summary: "B's night, A's missing boats.", instructions: ["Night, the boats gone.", "Keep the wrong tide."] }),
    merge_version: (request) => ({ rationale: "As instructed.", version: { prose: /key 001-dawn/.test(request.user) ? "Night. Mira ran to the harbour: the lamp was out, the boats were gone." : "The tide rose, wrong, against the moon.", summary: "Mira finds the harbour empty." } }),
    merge_validation: valid,
  });
  const result = await mergeVersions(ports(store, ai), { unit: { level: "writing", chapter: CHAPTER }, a: A, b: { kind: "candidate", id: "cand-prose0000001" }, prompt: "Night of B, the boats of A." });
  assert.equal(result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => [call.capability, call.json?.name]), [["director", "merge_director_instructions"], ["merge", "merge_version"], ["merge", "merge_version"], ["director", "merge_validation"]]);
  assert.match(ai.calls[1].user, /The boats were gone\./, "scene 1 of A");
  assert.match(ai.calls[1].user, /the lamp was out\./, "scene 1 of B");
  const loaded = await loadProseCandidate((path) => store.read(path), result.candidate.id);
  const c = loaded.candidate;
  assert.equal(c.origin, "merge");
  assert.deepEqual(c.parents, ["cand-prose0000001"]);
  assert.equal(c.prompt, "Night of B, the boats of A.");
  assert.deepEqual(c.scenes.map((scene) => [scene.slot, scene.body]), [["001-dawn", "Night. Mira ran to the harbour: the lamp was out, the boats were gone."], ["002-tide", "The tide rose, wrong, against the moon."]]);
  assert.equal(c.scenes[0].base_hash, (await store.read(`chapters/${CHAPTER}/001-dawn.md`)).hash, "made on the finals as they were");
  // Nothing of the book changed; B and the working draft are there as they were.
  for (const path of Object.keys(before)) assert.equal(store.files.get(path), before[path], path);
  // Using C: the finals take it, the previous text is archived (recoverable), B and the draft untouched.
  const plan = await planWritingPromotion(store, { candidateId: c.id, by: "author", expectedHash: proseCandidateHash(c) }, { now: NOW, language: "en" });
  assert.equal(plan.status, "ok");
  await store.commit(plan.changes, "use C");
  assert.equal(parseMarkdown(store.files.get(`chapters/${CHAPTER}/001-dawn.md`)).body, "Night. Mira ran to the harbour: the lamp was out, the boats were gone.");
  const archived = [...store.files.keys()].filter((path) => path.startsWith(`history/prose/${CHAPTER}/001-dawn/`));
  assert.equal(archived.length, 1);
  assert.equal(store.files.get(archived[0]), FINAL_1);
  assert.equal(store.files.get(`drafts/${CHAPTER}/001-dawn.md`), before[`drafts/${CHAPTER}/001-dawn.md`]);
  assert.equal((await loadProseCandidate((path) => store.read(path), "cand-prose0000001")).candidate.scenes[0].body, "Night. Mira ran to the harbour; the lamp was out.");
});

test("B30: a repair rewrites only the scenes the Director names", async () => {
  const { store } = await proseBook();
  const ai = fakeAi({
    merge_director_instructions: instructions(),
    merge_version: (request) => ({ rationale: "ok", version: { prose: `Prose of ${/key (\d{3}-[a-z]+)/.exec(request.user)?.[1]}.`, summary: "s" } }),
    merge_validation: (_request, count) => (count === 1 ? { ...invalid, fix_parts: ["002-tide"] } : valid),
  });
  const result = await mergeVersions(ports(store, ai), { unit: { level: "writing", chapter: CHAPTER }, a: A, b: { kind: "candidate", id: "cand-prose0000001" }, mode: "creative" });
  assert.equal(result.status, "completed");
  const parts = ai.calls.filter((call) => call.json?.name === "merge_version").map((call) => /key (\d{3}-[a-z]+)/.exec(call.user)?.[1]);
  assert.deepEqual(parts, ["001-dawn", "002-tide", "002-tide"]);
});

// ─── Brainstorming ──────────────────────────────────────────────────────────

test("B28: two alternatives of a Brainstorming run are merged into a proposal of their own, the run untouched", async () => {
  const run = "run-brainstorm001";
  const payload = (title, change) => JSON.stringify({ type: "editorial-candidate", id: title === "One" ? "c-1" : "c-2", run, round: title === "One" ? 1 : 2, origin: "round", payload: { kind: "proposal", title, summary: `${title}: ${change}`, proposals: [{ target: "chapter 3", change, why: "Tension." }] } }, null, 2);
  const store = new MemoryBookStore({ ...seedBookFiles(), "bible/decisions.md": DECISIONS, [`editorial/runs/${run}/c-1.json`]: payload("One", "The keeper lies."), [`editorial/runs/${run}/c-2.json`]: payload("Two", "The tide speaks.") });
  const before = store.toObject();
  const ai = fakeAi({ merge_director_instructions: instructions(), merge_version: { rationale: "both", version: { title: "One and Two", summary: "The keeper lies, and the tide tells it.", proposals: [{ target: "chapter 3", change: "The tide reveals the keeper's lie.", why: "Both ideas at once." }] } }, merge_validation: valid });
  const result = await mergeVersions(ports(store, ai), { unit: { level: "brainstorming", run }, a: { kind: "run", run, candidate: "c-1" }, b: { kind: "run", run, candidate: "c-2" }, prompt: "Both ideas." });
  assert.equal(result.status, "completed");
  assert.match(result.candidate.path, /^editorial\/candidates\/brainstorm\/cand-/);
  const c = parseMarkdown(store.files.get(result.candidate.path));
  assert.equal(c.frontmatter.origin, "merge");
  assert.deepEqual(c.frontmatter.parents, [`${run}/c-1`, `${run}/c-2`]);
  for (const path of Object.keys(before)) assert.equal(store.files.get(path), before[path], path);
});
