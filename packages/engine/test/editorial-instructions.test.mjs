import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The author's persistent instructions per unit (mandate 2 §10, B32, B33): kept in `editorial/instructions.md`, apart from the units they are about,
// with scope, provenance, status and version; below the Constitution and the locks in priority; read by the agents that work on the unit; never
// made from a one-off request; untouched by a consolidation, a reopening or a regeneration; a conflict with a lock is put to the author.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const LATER = new Date("2026-12-02T11:00:00.000Z");
const FILE = "editorial/instructions.md";
const UID5 = "ch-555555555555";
const UID6 = "ch-666666666666";

const {
  INSTRUCTIONS_FILE,
  INSTRUCTION_SCOPES,
  readInstructions,
  serializeInstructions,
  loadInstructions,
  saveInstruction,
  setInstructionStatus,
  instructionsFor,
  instructionsBlock,
  instructionConflicts,
  instructionTargetOfRun,
  InstructionsError,
} = engine;

const entry = (number, uid, body = `What happens in chapter ${number}.`) => engine.serializeOutlineChapter({ number, title: `Chapter ${number}`, body, frontmatter: uid ? { uid } : {} });
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [6]\n    avoid: [Elio dies]\n---\n";

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 4 }),
    "outline/chapters/005.md": entry(5, UID5),
    "outline/chapters/006.md": entry(6, UID6),
    "bible/decisions.md": DECISIONS,
    ...extra,
  });
}

async function drive(store, request) {
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] }, ...request }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId);
  return { state, ai };
}

const chapterRun = (number, uid, preset = "chapter-design") => ({ preset, mode: "refine", scope: { kind: "chapter", ref: `chapter:${uid}`, chapter: number, label: `Chapter ${number}` } });

test("an instruction is saved with its scope, its target, who made it and its version, in a file of its own", async () => {
  assert.equal(INSTRUCTIONS_FILE, FILE);
  assert.deepEqual([...INSTRUCTION_SCOPES], ["saga", "book", "synopsis", "chapter", "script", "scene", "draft", "prose", "proposal"]);
  const store = book();
  const saved = await saveInstruction(store, { scope: "chapter", target: `chapter:${UID5}`, label: "Chapter 5", text: "Keep Mira silent until the last page.", now: NOW });
  assert.equal(saved.status, "saved");
  assert.equal(saved.instruction.id, "in-001");
  assert.equal(saved.instruction.rev, 1);
  assert.equal(saved.instruction.by, "author");
  assert.equal(saved.instruction.status, "active");
  assert.equal(saved.instruction.created, NOW.toISOString());
  assert.deepEqual(store.commits.map((commit) => commit.paths), [[FILE]], "only its own file, in one commit");

  const edited = await saveInstruction(store, { id: "in-001", scope: "chapter", target: `chapter:${UID5}`, text: "Keep Mira silent until the very last line.", now: LATER });
  assert.equal(edited.instruction.rev, 2);
  assert.equal(edited.instruction.created, NOW.toISOString());
  assert.equal(edited.instruction.updated, LATER.toISOString());
  assert.equal(edited.instruction.history.at(-1).text, "Keep Mira silent until the last page.", "the version before is kept");

  const disabled = await setInstructionStatus(store, { id: "in-001", status: "disabled", now: LATER });
  assert.equal(disabled.status, "disabled");
  assert.equal(disabled.rev, 3);
  const reread = (await loadInstructions(store)).set;
  assert.equal(reread.instructions[0].status, "disabled", "it survives a reload");
  const unchanged = await saveInstruction(store, { id: "in-001", scope: "chapter", target: `chapter:${UID5}`, text: "Keep Mira silent until the very last line.", now: LATER });
  assert.equal(unchanged.status, "unchanged");
});

test("the instructions that apply to a unit: its own, its chapter's and the book's, by level, the disabled ones left out", () => {
  const items = [
    { id: "in-001", scope: "book", text: "Short chapters.", status: "active" },
    { id: "in-002", scope: "synopsis", text: "Every entry ends on a question.", status: "active" },
    { id: "in-003", scope: "chapter", target: `chapter:${UID5}`, text: "Mira stays silent.", status: "active" },
    { id: "in-004", scope: "script", target: `chapter:${UID5}`, text: "Dialogues as intentions only.", status: "active" },
    { id: "in-005", scope: "prose", target: `chapter:${UID5}`, text: "Present tense.", status: "active" },
    { id: "in-006", scope: "chapter", target: `chapter:${UID6}`, text: "The storm breaks.", status: "active" },
    { id: "in-007", scope: "chapter", target: `chapter:${UID5}`, text: "Old idea.", status: "disabled" },
    { id: "in-008", scope: "chapter", target: "chapter:5", text: "Legacy key by number.", status: "active" },
  ].map((item) => ({ by: "author", created: NOW.toISOString(), updated: NOW.toISOString(), rev: 1, history: [], ...item }));
  const ids = (target) => instructionsFor(items, target).map((item) => item.id);
  const five = { uid: UID5, number: 5 };
  assert.deepEqual(ids({ level: "design", chapter: five }), ["in-001", "in-002", "in-003", "in-008"]);
  assert.deepEqual(ids({ level: "scripting", chapter: five }), ["in-001", "in-003", "in-008", "in-004"]);
  assert.deepEqual(ids({ level: "writing", chapter: five }), ["in-001", "in-003", "in-008", "in-005"]);
  assert.deepEqual(ids({ level: "design", chapter: { uid: UID6, number: 6 } }), ["in-001", "in-002", "in-006"]);
  assert.deepEqual(ids({ level: "design", allChapters: true }), ["in-001", "in-002", "in-003", "in-006", "in-008"], "a run on the whole Synopsis reads every chapter's");
  const block = instructionsBlock(instructionsFor(items, { level: "writing", chapter: five }));
  assert.match(block, /PERSISTENT INSTRUCTIONS OF THE AUTHOR/);
  assert.match(block, /Constitution/);
  assert.match(block, /locked/i);
  assert.match(block, /Present tense\./);
  assert.doesNotMatch(block, /Old idea/);
  assert.equal(instructionsBlock([]), "");
});

test("B32: the agents of a run on chapter 5 read its instructions, those of chapter 6 do not, and a one-off objective never becomes one", async () => {
  const store = book();
  await saveInstruction(store, { scope: "chapter", target: `chapter:${UID5}`, text: "INSTR-FIVE: Mira never raises her voice.", now: NOW });
  await saveInstruction(store, { scope: "book", text: "INSTR-BOOK: no flashbacks.", now: NOW });
  await saveInstruction(store, { scope: "chapter", target: `chapter:${UID5}`, text: "INSTR-OFF: an idea the author dropped.", now: NOW });
  await setInstructionStatus(store, { id: "in-003", status: "disabled", now: NOW });
  const before = store.files.get(FILE);

  const five = await drive(store, { ...chapterRun(5, UID5), objective: "ONE-OFF: make the harbour colder this time." });
  const writer = five.ai.calls.find((request) => request.label === "editorial:chapter-design:materialize");
  assert.ok(writer, "the materializer was called");
  assert.match(writer.user, /INSTR-FIVE/);
  assert.match(writer.user, /INSTR-BOOK/);
  assert.doesNotMatch(writer.user, /INSTR-OFF/, "a disabled instruction is not read");
  const director = five.ai.calls.find((request) => request.label.startsWith("editorial:director"));
  assert.match(director.user, /INSTR-FIVE/, "the Director reads it too");
  assert.equal(store.files.get(FILE), before, "the one-off objective of the run is never written as an instruction");

  const six = await drive(store, chapterRun(6, UID6));
  const other = six.ai.calls.find((request) => request.label === "editorial:chapter-design:materialize");
  assert.doesNotMatch(other.user, /INSTR-FIVE/);
  assert.match(other.user, /INSTR-BOOK/);
  assert.deepEqual(instructionTargetOfRun(five.state.config), { level: "design", chapter: { uid: UID5, number: 5 } });
});

test("B32: the Director's choice between the active version and the run's reads the instructions of the unit (the author delegated it)", async () => {
  const store = book();
  await saveInstruction(store, { scope: "chapter", target: `chapter:${UID5}`, text: "INSTR-FIVE: Mira never raises her voice.", now: NOW });
  const { ai, state } = await drive(store, { ...chapterRun(5, UID5), apply: "delegate" });
  const choice = ai.calls.find((request) => request.label === "editorial:director:choice");
  assert.ok(choice, `the Director was asked to choose (${state.status})`);
  assert.match(choice.user, /INSTR-FIVE/);
  assert.match(choice.user, /PERSISTENT INSTRUCTIONS OF THE AUTHOR/);
  const six = await drive(store, { ...chapterRun(6, UID6), apply: "delegate" });
  assert.doesNotMatch(six.ai.calls.find((request) => request.label === "editorial:director:choice").user, /INSTR-FIVE/);
});

test("B33: an instruction survives a consolidation, a reopening, a regeneration, a reload and a renumbering of its chapter", async () => {
  const store = book();
  await saveInstruction(store, { scope: "chapter", target: `chapter:${UID5}`, text: "INSTR-FIVE: Mira never raises her voice.", now: NOW });
  const before = store.files.get(FILE);
  const outline = async () => engine.parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))));
  const units = engine.designUnits(await outline()).filter((unit) => unit.chapter === 5);
  await engine.consolidateUnits(store, { level: "design", units, now: NOW });
  await engine.reopenUnits(store, { level: "design", refs: [`chapter:${UID5}`], now: LATER });
  await drive(store, chapterRun(5, UID5));
  assert.equal(store.files.get(FILE), before, "consolidating, reopening and regenerating leave the instructions as they were");
  assert.equal((await loadInstructions(store)).set.instructions[0].text, "INSTR-FIVE: Mira never raises her voice.");

  // The entry of chapter 5 becomes chapter 7: the instruction follows it by its uid.
  await store.commit([
    { path: "outline/chapters/005.md", content: null },
    { path: "outline/chapters/007.md", content: entry(7, UID5) },
  ], "move chapter 5 to 7");
  const moved = await drive(store, chapterRun(7, UID5));
  assert.match(moved.ai.calls.find((request) => request.label === "editorial:chapter-design:materialize").user, /INSTR-FIVE/);
});

test("B33: an instruction that conflicts with a locked decision is put to the author, and the lock is said to win", async () => {
  const store = book();
  const decisions = engine.readBibleDecisions(DECISIONS).value;
  const conflicts = instructionConflicts({ scope: "chapter", target: `chapter:${UID6}`, text: "In the end Elio dies in the storm." }, decisions, { chapterNumber: 6 });
  assert.deepEqual(conflicts.map((conflict) => [conflict.kind, conflict.decision.id]), [["avoid", "d-001"], ["scope", "d-001"]]);
  assert.deepEqual(instructionConflicts({ scope: "chapter", target: `chapter:${UID5}`, text: "Mira stays silent." }, decisions, { chapterNumber: 5 }), []);

  const held = await saveInstruction(store, { scope: "chapter", target: `chapter:${UID6}`, text: "In the end Elio dies in the storm.", now: NOW });
  assert.equal(held.status, "conflict");
  assert.equal(held.conflicts[0].decision.id, "d-001");
  assert.equal(store.files.has(FILE), false, "nothing is saved until the author confirms");

  const confirmed = await saveInstruction(store, { scope: "chapter", target: `chapter:${UID6}`, text: "In the end Elio dies in the storm.", confirmLocks: ["d-001"], now: NOW });
  assert.equal(confirmed.status, "saved");
  assert.deepEqual(confirmed.instruction.acknowledgedLocks, ["d-001"]);
  assert.match(instructionsBlock([confirmed.instruction]), /the lock wins/i);
});

test("an unreadable instructions file is never written over, and the run that would read it is refused rather than run without it", async () => {
  const store = book({ [FILE]: "---\ninstructions: [\n---\n" });
  await assert.rejects(() => saveInstruction(store, { scope: "book", text: "Anything.", now: NOW }), (error) => error instanceof InstructionsError && error.code === "unreadable");
  assert.deepEqual(store.commits, []);
  await assert.rejects(
    () => engine.createEditorialRun({ store, now: () => NOW }, { ...chapterRun(5, UID5), rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }, { createdBy: "author" }),
    (error) => error instanceof engine.FrontmatterError && error.path === FILE,
    "no agent works without the instructions it should read",
  );
  assert.deepEqual(store.commits, []);
});

test("the file keeps the keys and the notes it does not manage", () => {
  const raw = "---\ntype: instructions\nowner: kept\ninstructions:\n  - id: in-004\n    scope: chapter\n    target: chapter:3\n    text: Keep it short.\n    status: active\n    by: author\n    created: 2026-12-01T10:00:00.000Z\n    updated: 2026-12-01T10:00:00.000Z\n    rev: 1\n    custom: kept too\n  - id: bad\n    scope: nowhere\n---\n\nFree notes of the author.\n";
  const read = readInstructions(raw);
  assert.equal(read.unreadable, false);
  assert.equal(read.value.instructions.length, 1);
  assert.equal(read.problems.length, 1);
  const written = serializeInstructions(read.value, raw);
  assert.match(written, /owner: kept/);
  assert.match(written, /custom: kept too/);
  assert.match(written, /Free notes of the author\./);
  assert.deepEqual(readInstructions(written).value.instructions, read.value.instructions);
});
