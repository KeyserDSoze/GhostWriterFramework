import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The macro-design of a chapter guides the Ghostwriter without becoming the prose (A14): dialogues as intentions, obligations and links, never a
// conversation written out; and a plan of scenes keeps the ids of the scenes that exist, saying what was added, removed and reordered (A15).

const NOW = new Date("2026-12-01T10:00:00.000Z");

test("a chapter design that writes the dialogue out, or prose instead of a plan, is refused and asked again (A14)", () => {
  const design = { goal: "Mira finds the ledger.", events: ["She returns."], ending: "She hides it.", dialogue_intents: [{ speakers: ["Mira", "Orrin"], aim: "Orrin wants to know what she found.", hides: "The ledger." }], contract: { must: ["Mira finds the ledger"], must_not: ["Reveal what it says"] }, links_out: ["chapter:5"] };
  const ok = engine.readMaterializerReply({ unchanged: false, rationale: "A plan.", version: { title: "The harbour", text: "Mira returns and finds the ledger.", design } }, "chapter-design");
  assert.deepEqual(ok.payload.design.dialogue_intents, design.dialogue_intents, "the intentions of the dialogues are kept");
  assert.deepEqual(ok.payload.design.contract, design.contract);
  const scripted = "— Where were you? — asked Orrin.\n— At the harbour.\n— Doing what?\n— Nothing you need to know.\n— Mira, please.";
  assert.throws(() => engine.readMaterializerReply({ unchanged: false, rationale: "A plan.", version: { title: "The harbour", text: scripted, design } }, "chapter-design"), (error) => error instanceof engine.AiReplyRejectedError && /dialogue/i.test(error.message));
  const prose = "Mira walked along the harbour. ".repeat(160);
  assert.throws(() => engine.readMaterializerReply({ unchanged: false, rationale: "A plan.", version: { title: "The harbour", text: prose, design } }, "chapter-design"), (error) => error instanceof engine.AiReplyRejectedError && /prose|plan/i.test(error.message));
});

test("a plan of scenes for a written chapter starts from its scenes with their ids, and says what it adds, removes and reorders (A15)", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: The return\nsummary: Mira comes back.\nuid: sc-aaaaaaaaaaa1\n---\n\nText one.\n",
    "chapters/001-one/002-b.md": "---\ntype: paragraph\nid: paragraph:001-one:002-b\nchapter: chapter:001-one\nnumber: 2\ntitle: The council\nsummary: Orrin tests her.\nuid: sc-aaaaaaaaaaa2\n---\n\nText two.\n",
  });
  let seen = "";
  const ai = createFakeAutopilotAi({ editorialVersion: (request) => {
    seen = request.user;
    return { unchanged: false, rationale: "The council first.", version: { scenes: [
      { id: "sc-aaaaaaaaaaa2", title: "The council", goal: "Orrin tests her.", beats: ["A question"] },
      { id: "sc-aaaaaaaaaaa1", title: "The return", goal: "Mira comes back.", beats: ["Arrival"] },
      { id: "s3", title: "The storm", goal: "The wall cracks.", beats: ["Rain"] },
    ] } };
  } });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "scene-design", mode: "refine", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.match(seen, /sc-aaaaaaaaaaa1/, "the writer is given the scenes that exist, with their ids");
  const changes = engine.scenePlanChanges([{ id: "sc-aaaaaaaaaaa1" }, { id: "sc-aaaaaaaaaaa2" }], [{ id: "sc-aaaaaaaaaaa2" }, { id: "sc-aaaaaaaaaaa1" }, { id: "s3" }]);
  assert.deepEqual(changes, { kept: ["sc-aaaaaaaaaaa2", "sc-aaaaaaaaaaa1"], added: ["s3"], removed: [], reordered: true });
  assert.ok(state.open.some((line) => /added.*s3|aggiunt.*s3/i.test(line)) || state.open.some((line) => /reorder|riordin/i.test(line)), state.open.join("; "));
});

test("completing a Synopsis that exists adds only what is missing and never rewrites an entry (A11)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const before = Object.fromEntries([...store.files.entries()].filter(([path]) => path.startsWith("outline/")));
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "synopsis", mode: "complete", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  const writer = ai.calls.find((request) => request.label === "editorial:synopsis:materialize");
  assert.match(writer.system + writer.user, /Complete only what is missing/);
  const candidates = [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).map((path) => engine.readSynopsisCandidate(store.files.get(path), path).value);
  assert.deepEqual(candidates.map((candidate) => [candidate.op, candidate.target.number]), [["create", 3]], "only the missing chapter, never the two that exist");
  assert.deepEqual(Object.fromEntries([...store.files.entries()].filter(([path]) => path.startsWith("outline/"))), before);
});
