import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// #131: the Synopsis before and after a run of the design. A version is compared with the files as they are, chapter by chapter and field by field; the author's
// choice for each chapter is a file of its own, and carrying out the choices writes back only the entries the author asked for.

const {
  compareOutlineVersion,
  outlineChoiceChange,
  outlineChoiceChanges,
  outlineChoiceFor,
  outlineChoicePath,
  outlineChoiceState,
  outlineReviewKey,
  readOutlineChoice,
  serializeOutlineBook,
  serializeOutlineChapter,
  serializeOutlineChoice,
} = engine;

const VERSION = "history/design/2026-11-28T08-00-00-000Z-run.json";

const entry = (number, fields = {}) => ({ path: `outline/chapters/${String(number).padStart(3, "0")}.md`, content: serializeOutlineChapter({ number, origin: "author", ...fields }) });
const withHash = (file, hash) => ({ ...file, hash });

const BEFORE = {
  "outline/book.md": serializeOutlineBook({ body: "A harbor town built on glass.", origin: "author" }),
  [entry(1).path]: entry(1, { title: "Arrival", body: "Mira arrives." }).content,
  [entry(2).path]: entry(2, { title: "The key", body: "Mira finds the key.", origin: "autopilot", design: { goal: "Find the key.", pov: ["Mira Vale"], cliffhanger: false } }).content,
  [entry(3).path]: entry(3, { title: "The vault", body: "Mira opens the vault." }).content,
  "bible/themes.md": "---\ntype: bible\nthemes:\n  - Trust\n---\n",
};

const NOW = [
  withHash({ path: "outline/book.md", content: serializeOutlineBook({ body: "A harbor town built on glass hides a lie.", origin: "author" }) }, "h-book"),
  withHash(entry(1, { title: "Arrival", body: "Mira arrives." }), "h-1"),
  withHash(entry(2, { title: "The key", body: "Mira finds the key of the old vault.", origin: "autopilot", design: { goal: "Find the key before Orrin.", pov: ["Mira Vale"], scenes: ["The dive", "The key"], cliffhanger: true } }), "h-2"),
  withHash(entry(4, { title: "The flood", body: "The harbor floods." }), "h-4"),
  withHash({ path: "bible/themes.md", content: BEFORE["bible/themes.md"] }, "h-themes"),
  withHash({ path: "bible/world.md", content: "---\ntype: bible\nrules:\n  - Glass breaks.\n---\n" }, "h-world"),
  withHash({ path: "outline/changes.yml", content: "series: []\n" }, "h-journal"),
  withHash({ path: "characters/mira.md", content: "# Mira\n" }, "h-mira"),
];

test("a version is compared with the Synopsis as it is: every entry that changed, came or went, with the fields that differ, and the other files of the Synopsis and the Bible", async () => {
  const comparison = await compareOutlineVersion({ files: BEFORE }, NOW);
  assert.deepEqual(comparison.unchanged, [1]);
  assert.deepEqual(comparison.chapters.map((chapter) => [chapter.number, chapter.kind]), [[2, "changed"], [3, "removed"], [4, "added"]]);
  const [two, three, four] = comparison.chapters;
  assert.deepEqual(two.fields.map((field) => [field.key, field.design]), [["body", false], ["goal", true], ["scenes", true], ["cliffhanger", true]]);
  assert.deepEqual(two.fields.find((field) => field.key === "scenes"), { key: "scenes", design: true, before: null, after: ["The dive", "The key"] });
  assert.deepEqual(two.fields.find((field) => field.key === "cliffhanger"), { key: "cliffhanger", design: true, before: false, after: true });
  assert.equal(two.before.body, "Mira finds the key.");
  assert.equal(two.after.hash, "h-2", "the entry as it is now, with the hash a change of it expects");
  assert.deepEqual(three.fields.map((field) => field.key), ["title", "body", "origin"], "an entry that went: every field it had");
  assert.equal(three.after, null);
  assert.deepEqual(four.fields.map((field) => [field.key, field.before, field.after]), [["title", null, "The flood"], ["body", null, "The harbor floods."], ["origin", null, "author"]]);
  assert.deepEqual(comparison.files.map((file) => [file.path, file.kind]), [["bible/world.md", "added"], ["outline/book.md", "changed"]], "the journal and the canon are never compared");
});

test("an entry whose fields are the same is unchanged, whatever else of its file moved (the order of its keys, the line endings, the fingerprint of the autopilot)", async () => {
  const before = { [entry(1).path]: "---\ntype: outline-chapter\nnumber: 1\ntitle: Arrival\norigin: author\n---\n\nMira arrives.\n" };
  const now = [{ path: entry(1).path, content: "---\norigin: author\ntitle: Arrival\nnumber: 1\ntype: outline-chapter\n---\r\n\r\nMira arrives.\r\n" }];
  assert.deepEqual(await compareOutlineVersion({ files: before }, now), { chapters: [], files: [], unchanged: [1] });
});

test("a choice is a file of its own, outside the Synopsis, that says the version, the chapter, the choice, the prompt, the two entries it was made on and when", () => {
  assert.equal(outlineReviewKey(VERSION), "2026-11-28T08-00-00-000Z-run");
  assert.equal(outlineReviewKey("outline/chapters/001.md"), null);
  assert.equal(outlineChoicePath(VERSION, 7), "outline-review/2026-11-28T08-00-00-000Z-run/007.md");
  assert.ok(!outlineChoicePath(VERSION, 7).startsWith("outline/"), "never a file of the Synopsis");
  const choice = { version: VERSION, chapter: 7, choice: "prompt", prompt: "Keep the dive, but from Orrin's eyes.", before: "aaaa1111", after: "bbbb2222", at: "2026-11-28T09:00:00.000Z" };
  const file = serializeOutlineChoice(choice);
  assert.match(file, /^---\ntype: outline-review-choice\n/);
  assert.deepEqual(readOutlineChoice(file), choice);
  assert.deepEqual(readOutlineChoice(serializeOutlineChoice({ ...choice, choice: "old", prompt: "", applied: "2026-11-28T10:00:00.000Z" })), { ...choice, choice: "old", prompt: "", applied: "2026-11-28T10:00:00.000Z" });
  const odd = [null, "", "# not a choice", file.replace("choice: prompt", "choice: maybe"), file.replace("format: 1", "format: 2"), file.replace(`compared_with: ${VERSION}`, "compared_with: outline/book.md"), file.replace("chapter: 7", "chapter: 0")];
  for (const content of odd) assert.equal(readOutlineChoice(content), null, String(content).slice(0, 80));
});

test("a choice holds while the entry it was made on is the one the Synopsis has; once the entry changes, it is chosen again", async () => {
  const comparison = await compareOutlineVersion({ files: BEFORE }, NOW);
  const two = comparison.chapters[0];
  const choice = outlineChoiceFor(VERSION, two, "new", "2026-11-28T09:00:00.000Z");
  assert.deepEqual({ before: choice.before, after: choice.after }, { before: two.before.contentDigest, after: two.after.contentDigest });
  assert.equal(outlineChoiceState(two, undefined), "undecided");
  assert.equal(outlineChoiceState(two, choice), "chosen");
  assert.equal(outlineChoiceState({ after: { ...two.after, contentDigest: "changed0" } }, choice), "stale");
  assert.equal(outlineChoiceState(comparison.chapters[1], outlineChoiceFor(VERSION, comparison.chapters[1], "old", "2026-11-28T09:00:00.000Z")), "chosen", "an entry that went: its choice holds while it stays gone");
  assert.deepEqual(outlineChoiceChange(choice), { path: outlineChoicePath(VERSION, 2), content: serializeOutlineChoice(choice), expectedHash: null });
  assert.equal(outlineChoiceChange(choice, { hash: "h-choice" }).expectedHash, "h-choice");
});

test("carrying out the choices writes back only the entries the author wants as they were, each expecting the file as it was read; keeping the new one writes nothing", async () => {
  const comparison = await compareOutlineVersion({ files: BEFORE }, NOW);
  const at = "2026-11-28T09:00:00.000Z";
  const [two, three, four] = comparison.chapters;
  const choices = new Map([
    [2, outlineChoiceFor(VERSION, two, "old", at)],
    [3, outlineChoiceFor(VERSION, three, "old", at)],
    [4, outlineChoiceFor(VERSION, four, "new", at)],
  ]);
  const { changes, restored } = outlineChoiceChanges({ files: BEFORE }, comparison, choices);
  assert.deepEqual(restored, [2, 3]);
  assert.deepEqual(changes, [
    { path: "outline/chapters/002.md", content: BEFORE["outline/chapters/002.md"], expectedHash: "h-2" },
    { path: "outline/chapters/003.md", content: BEFORE["outline/chapters/003.md"], expectedHash: null },
  ]);
  // An entry that came after the version goes; a choice made on another entry than the one now (stale) and a prompt are not carried out here.
  const gone = outlineChoiceChanges({ files: BEFORE }, comparison, new Map([[4, outlineChoiceFor(VERSION, four, "old", at)]]));
  assert.deepEqual(gone, { changes: [{ path: "outline/chapters/004.md", content: null, expectedHash: "h-4" }], restored: [4] });
  const stale = { ...outlineChoiceFor(VERSION, two, "old", at), after: "00000000" };
  assert.deepEqual(outlineChoiceChanges({ files: BEFORE }, comparison, new Map([[2, stale], [3, outlineChoiceFor(VERSION, three, "prompt", at, "Merge them.")]])), { changes: [], restored: [] });
  // The entry was renamed since the version (a name padded otherwise): the file of now goes and the version's comes back.
  const renamed = await compareOutlineVersion({ files: BEFORE }, [withHash({ path: "outline/chapters/2.md", content: NOW[2].content }, "h-2b")]);
  const back = outlineChoiceChanges({ files: BEFORE }, renamed, new Map([[2, outlineChoiceFor(VERSION, renamed.chapters.find((chapter) => chapter.number === 2), "old", at)]]));
  assert.deepEqual(back.changes, [{ path: "outline/chapters/2.md", content: null, expectedHash: "h-2b" }, { path: "outline/chapters/002.md", content: BEFORE["outline/chapters/002.md"], expectedHash: null }]);
});
