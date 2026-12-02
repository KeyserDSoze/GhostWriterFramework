import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi, MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { mergeVersions, askReadersAboutVersions, readVersionProvenance } from "../dist/editorial/versions/index.js";
import { loadScriptCandidate, scriptBodyProblems, writeScriptCandidate } from "../dist/script/candidates.js";

// B29: the Scripts are merged by the same protocol — the Director instructs, the Ghostwriter writes C scene by scene in the Script's syntax, the Director
// validates — into a proposal of the Scripting that is a VALID Script (the lossless parser reads it with no error) and keeps every block the author locked;
// the current Script and the proposal B stay as they were. A reader of a blind comparison of Scripts reads them as the direction of a scene.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const CHAPTER = "003-the-harbour";
const SCRIPT_PATH = `scripts/${CHAPTER}/001-dawn.md`;
const CURRENT_BODY = [
  "{section title=\"Dawn\" goal=\"Mira finds the boats gone\"",
  "  [event] Mira reaches the harbour at dawn.",
  "  [action] She counts the empty moorings.",
  "  {contract",
  "    [must locked=true] The boats are gone.",
  "  }",
  "}",
  "",
].join("\n");
const CURRENT = `---\ntype: script\nid: script:${CHAPTER}:001-dawn\nchapter: chapter:${CHAPTER}\ntitle: Dawn\n---\n\n${CURRENT_BODY}`;
const B_BODY = [
  "{section title=\"Night\" goal=\"Mira finds the lamp out\"",
  "  [event] Mira reaches the harbour at night.",
  "  [reaction] The lamp is out; she freezes.",
  "}",
  "",
].join("\n");
const MERGED = [
  "{section title=\"Night\" goal=\"Mira finds the boats gone and the lamp out\"",
  "  [event] Mira reaches the harbour at night.",
  "  [action] She counts the empty moorings.",
  "  [reaction] The lamp is out; she freezes.",
  "  {contract",
  "    [must locked=true] The boats are gone.",
  "  }",
  "}",
  "",
].join("\n");
const DROPPED = MERGED.replace("    [must locked=true] The boats are gone.\n", "    [must] The boats might be gone.\n");

async function scriptBook() {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "bible/decisions.md": "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 3\ntitle: The Harbour\n---\n\n# The Harbour\n`,
    [`chapters/${CHAPTER}/001-dawn.md`]: `---\ntype: paragraph\nnumber: 1\ntitle: Dawn\n---\n\nMira walked to the harbour.\n`,
    [SCRIPT_PATH]: CURRENT,
  });
  const write = await writeScriptCandidate({ read: (path) => store.read(path), id: "cand-script000001", chapter: { slug: CHAPTER, number: 3, title: "The Harbour" }, scenes: [{ slug: "001-dawn", number: 1, title: "Dawn", body: B_BODY }], origin: "ghostwriter", now: NOW });
  await store.commit(write.changes, "a proposal of the Scripts");
  return store;
}

const answers = (versions) => {
  let materialized = 0;
  return createFakeAutopilotAi({
    answer: (request) => {
      switch (request.json?.name) {
        case "merge_director_instructions":
          return { verdict: "merge", summary: "Night of B, the moorings of A.", keep_from_a: ["the empty moorings", "the locked obligation"], keep_from_b: ["the night", "the lamp"], instructions: ["Set it at night.", "Keep the locked must block as it is."], constraints: ["The block [must locked=true] stays word for word."], conflicts: [], rationale: "Both." };
        case "merge_version":
          return { rationale: "As instructed.", version: { script: versions[Math.min(materialized++, versions.length - 1)] } };
        case "merge_validation":
          return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions." };
        default:
          return undefined;
      }
    },
  });
};

const ports = (store, ai) => ({ store, ai: (request) => ai.complete(request), now: () => NOW, language: "en" });
const unit = { level: "scripting", chapter: CHAPTER };
const A = { kind: "current" };
const B = { kind: "candidate", id: "cand-script000001" };

test("B29: a Script merge writes a VALID Script that keeps the locked block, as a new proposal of the Scripting; A and B stay", async () => {
  const store = await scriptBook();
  const before = store.toObject();
  const ai = answers([MERGED]);
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, prompt: "The night of B, the moorings of A." });
  assert.equal(result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => [call.capability, call.json?.name]), [["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
  assert.match(ai.calls[0].user, /PARTS THE AUTHOR LOCKED/, "the Director is told what the author locked");
  assert.match(ai.calls[0].user, /locked=true/);
  assert.match(ai.calls[1].system, /Narrarium Script/, "the Ghostwriter writes in the Script's syntax");
  const loaded = await loadScriptCandidate((path) => store.read(path), result.candidate.id);
  const c = loaded.candidate;
  assert.equal(c.origin, "merge");
  assert.deepEqual(c.parents, ["cand-script000001"]);
  assert.equal(c.prompt, "The night of B, the moorings of A.");
  assert.equal(c.scenes[0].body, MERGED);
  assert.deepEqual(scriptBodyProblems(c.scenes[0].body), [], "C is a valid Script");
  assert.equal(c.scenes[0].base_hash, (await store.read(SCRIPT_PATH)).hash, "made on the Script as it was");
  assert.equal(readVersionProvenance(c.extra.version_op).origin, "merge");
  // The current Script and B are as they were: nothing was written over them.
  for (const path of Object.keys(before)) assert.equal(store.files.get(path), before[path], path);
});

test("B29: a reply that is not a valid Script is asked again inside the call; one that loses a locked block is invalid whatever the Director says", async () => {
  const store = await scriptBook();
  const broken = "{section title=\"Night\"\n  [event] Mira reaches the harbour at night.\n";
  const ai = answers([broken, MERGED]);
  const result = await mergeVersions(ports(store, ai), { unit, a: A, b: B, mode: "creative" });
  assert.equal(result.status, "completed");
  assert.deepEqual(ai.calls.map((call) => call.json?.name), ["merge_director_instructions", "merge_version", "merge_version", "merge_validation"]);
  assert.match(ai.calls[2].user, /Your previous reply was rejected/);

  const other = await scriptBook();
  const dropping = answers([DROPPED]);
  const lost = await mergeVersions(ports(other, dropping), { unit, a: A, b: B, mode: "creative" });
  assert.equal(lost.status, "incomplete", "the lost locked block makes C invalid, after one repair");
  assert.match(lost.record.validation.deterministic.join(" "), /locked block/);
  assert.equal(lost.candidate.valid, false);
  assert.equal(other.files.get(SCRIPT_PATH), CURRENT);
});

test("B14/A63: the readers judge Scripts blind as the direction of a scene, on the Scripting's rubric", async () => {
  const store = await scriptBook();
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "version_reader_judgement" ? { preferred: "tie", scores: [{ criterion: "events", version_1: 7, version_2: 7 }], reasons: "Both hold.", evidence: [] } : undefined) });
  const record = await askReadersAboutVersions(ports(store, ai), { unit, a: A, b: B, readers: ["standard-general"] });
  assert.equal(record.status, "done");
  const [call] = ai.calls;
  assert.match(call.system, /Never penalise the absence of polished sentences/);
  assert.match(call.user, /- events: /);
  assert.match(call.user, /- dialogue_intent: /);
  assert.equal(call.user.includes("the current Scripts"), false);
  assert.equal(record.summary.preferred.tie, 1);
});
