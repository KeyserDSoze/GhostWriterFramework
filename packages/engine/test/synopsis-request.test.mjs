import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B05 (mandate 2 §5, §8): one entry of the Synopsis (or the description of the book) generated again from a prompt, from its card, without the autopilot:
// one call of the Brainstormer through the shared AI client (`brainstormer` capability), with the context of the entry, the Constitution, the locked
// decisions and the author's persistent instructions; the result is a PROPOSAL of the Synopsis beside the active entry (compared and adopted like any
// other), with its prompt in its provenance; the entry, the autopilot and the rest of the book stay as they are. The prompt becomes an instruction only
// when the author says so, and a lock it meets is put to her.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const UID = "ch-333333333333";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [3]\n    avoid: [Elio dies]\n---\n";

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/002.md": engine.serializeOutlineChapter({ number: 2, title: "The pier", body: "Mira waits on the pier. BEFORE-MARK" }),
    "outline/chapters/003.md": engine.serializeOutlineChapter({ number: 3, title: "The storm", body: "The storm breaks the wall.", frontmatter: { uid: UID } }),
    "outline/chapters/004.md": engine.serializeOutlineChapter({ number: 4, title: "The light", body: "The lighthouse goes dark. AFTER-MARK" }),
    "bible/decisions.md": DECISIONS,
  });
}

function brainstormer(reply = { title: "The storm, from the wall", text: "The storm breaks the wall while Mira counts the boats.", rationale: "The prompt asked for the boats." }) {
  const calls = [];
  const fake = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "synopsis_entry" ? reply : undefined) });
  return { calls, ai: (request) => { calls.push(request); return fake.complete(request); } };
}

test("B05: one entry generated again from a prompt is a proposal of the Synopsis beside the active entry, with its prompt; nothing else changes", async () => {
  const store = book();
  await engine.saveInstruction(store, { scope: "chapter", target: `chapter:${UID}`, text: "INSTR-THREE: the storm is heard before it is seen.", now: NOW });
  const before = new Map(store.files);
  const entryHash = (await engine.loadOutline(store, await engine.loadBookSnapshot(store))).chapters.find((entry) => entry.number === 3).hash;
  const { calls, ai } = brainstormer();
  const result = await engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 3 }, prompt: "Make Mira count the boats." });

  assert.equal(calls.length, 1, "one call, no loop");
  const [call] = calls;
  assert.equal(call.capability, engine.BRAINSTORMER_CAPABILITY);
  assert.equal(call.json.name, "synopsis_entry");
  for (const mark of ["Make Mira count the boats.", "INSTR-THREE", "Elio never dies.", "BEFORE-MARK", "AFTER-MARK", "The storm breaks the wall."]) assert.match(call.user, new RegExp(mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), mark);

  const candidate = engine.readSynopsisCandidate(store.files.get(result.candidate.path), result.candidate.path).value;
  assert.deepEqual([candidate.status, candidate.op, candidate.origin, candidate.target.number, candidate.target.uid], ["proposed", "update", "brainstorming", 3, UID]);
  assert.deepEqual([candidate.title, candidate.body], ["The storm, from the wall", "The storm breaks the wall while Mira counts the boats."]);
  assert.equal(candidate.extra.prompt, "Make Mira count the boats.");
  assert.equal(candidate.base_hash, entryHash, "made on the active entry as it was read");
  const changed = [...store.files.keys()].filter((path) => before.get(path) !== store.files.get(path));
  assert.deepEqual(changed, [result.candidate.path], "only the proposal is written: the entry, the instructions and the autopilot stay as they are");
  assert.equal(result.instruction, undefined, "a one-off prompt never becomes an instruction by itself");
});

test("B05: the description of the book, a chapter with no entry yet, and the prompt kept as an instruction when the author says so (a lock it meets is put to her)", async () => {
  const store = book();
  const { ai } = brainstormer({ title: "Glass", text: "A harbour of glass hides a lie.", rationale: "Shorter." });
  const description = await engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "book" }, prompt: "Say the lie." });
  const bookCandidate = engine.readSynopsisCandidate(store.files.get(description.candidate.path)).value;
  assert.deepEqual([bookCandidate.target.kind, bookCandidate.op, bookCandidate.body], ["book", "update", "A harbour of glass hides a lie."]);

  const fresh = await engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 7 }, prompt: "A chapter at sea." });
  const created = engine.readSynopsisCandidate(store.files.get(fresh.candidate.path)).value;
  assert.deepEqual([created.target.kind, created.op, created.target.number], ["new-entry", "create", 7]);

  const kept = await engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 3 }, prompt: "Elio dies in the storm.", keepAsInstruction: true });
  assert.equal(kept.instruction?.status, "conflict", "the prompt meets the locked decision d-001: the author confirms it first");
  assert.deepEqual([...new Set(kept.instruction.conflicts.map((conflict) => conflict.decision.id))], ["d-001"]);
  assert.deepEqual(kept.instruction.conflicts.map((conflict) => conflict.kind).sort(), ["avoid", "scope"], "it names what the lock avoids, in a chapter the lock covers");
  assert.equal(store.files.has(engine.INSTRUCTIONS_FILE), false, "nothing saved before she confirms");
  const confirmed = await engine.saveInstruction(store, { ...kept.instructionInput, confirmLocks: ["d-001"], now: NOW });
  assert.deepEqual([confirmed.status, confirmed.instruction.target, confirmed.instruction.acknowledgedLocks], ["saved", `chapter:${UID}`, ["d-001"]], "confirmed, it is saved with the lock it meets");
  const calm = await engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 4 }, prompt: "The light comes back at the end.", keepAsInstruction: true });
  assert.equal(calm.instruction?.status, "saved");
  assert.deepEqual([calm.instruction.instruction.scope, calm.instruction.instruction.target, calm.instruction.instruction.text], ["chapter", "chapter:4", "The light comes back at the end."]);
});

test("B05: what cannot be asked is refused before any call: no prompt, an entry that cannot be read; a reply that is not an entry writes nothing", async () => {
  const store = new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/001.md": "---\ntitle: \"unterminated\n---\n\nbroken\n" });
  const { calls, ai } = brainstormer();
  await assert.rejects(engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 2 }, prompt: "   " }), (error) => error instanceof engine.SynopsisRequestError && error.code === "invalid");
  await assert.rejects(engine.requestSynopsisEntry({ store, ai, now: () => NOW }, { target: { kind: "entry", number: 1 }, prompt: "Fix it." }), (error) => error instanceof engine.SynopsisRequestError && error.code === "unreadable");
  assert.equal(calls.length, 0);
  const empty = brainstormer({ title: "", text: "", rationale: "" });
  const before = new Map(store.files);
  await assert.rejects(engine.requestSynopsisEntry({ store, ai: empty.ai, now: () => NOW }, { target: { kind: "entry", number: 2 }, prompt: "Something." }));
  assert.deepEqual(new Map(store.files), before);
});
