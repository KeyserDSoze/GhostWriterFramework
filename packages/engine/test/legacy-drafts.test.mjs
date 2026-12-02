import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The drafts of a book live in drafts/<chapter>/. An older layout kept them inside the chapter's folder (chapters/<chapter>/drafts/<name>.md, and the
// chapter's own draft as chapters/<chapter>/draft.md), which nothing reads any more: the plan says where each of them goes, the same on every host,
// never over a file that is there, and once they are moved there is nothing left to move.

const { legacyDraftMoves, LEGACY_DRAFT_SUFFIX } = engine;

const BOOK = [
  "book.md",
  "chapters/001-gate/chapter.md",
  "chapters/001-gate/001-arrival.md",
  "chapters/001-gate/002-the-key.md",
  "chapters/001-gate/drafts/001-arrival.md",
  "chapters/001-gate/drafts/002-the-key.md",
  "chapters/001-gate/drafts/notes.md",
  "chapters/001-gate/drafts/sketch.png",
  "chapters/001-gate/drafts/old/003-lost.md",
  "chapters/002-pier/chapter.md",
  "chapters/002-pier/draft.md",
  "chapters/002-pier/001-dinner.md",
  "chapters/003-storm/draft.md",
  "drafts/001-gate/001-arrival.md",
  "drafts/001-gate/001-arrival-from-chapter-folder.md",
  "drafts/002-pier/chapter.md",
  "drafts/002-pier/001-dinner.md",
];

test("every draft of the old places goes to drafts/<chapter>/ with its name, the chapter's own draft as chapter.md, and a name that is taken gets a free one beside it", () => {
  assert.equal(LEGACY_DRAFT_SUFFIX, "-from-chapter-folder");
  assert.deepEqual(legacyDraftMoves(BOOK), [
    // Its name is taken, and so is the first free one: the next.
    { from: "chapters/001-gate/drafts/001-arrival.md", to: "drafts/001-gate/001-arrival-from-chapter-folder-2.md", chapter: "001-gate", renamed: true },
    { from: "chapters/001-gate/drafts/002-the-key.md", to: "drafts/001-gate/002-the-key.md", chapter: "001-gate", renamed: false },
    { from: "chapters/001-gate/drafts/notes.md", to: "drafts/001-gate/notes.md", chapter: "001-gate", renamed: false },
    { from: "chapters/002-pier/draft.md", to: "drafts/002-pier/chapter-from-chapter-folder.md", chapter: "002-pier", renamed: true },
    { from: "chapters/003-storm/draft.md", to: "drafts/003-storm/chapter.md", chapter: "003-storm", renamed: false },
  ]);
});

test("nothing else moves: the drafts already in place, the scenes, a file that is no Markdown, a subfolder of the old drafts", () => {
  const moves = legacyDraftMoves(BOOK);
  const moved = new Set(moves.map((move) => move.from));
  for (const path of ["drafts/001-gate/001-arrival.md", "chapters/001-gate/001-arrival.md", "chapters/001-gate/drafts/sketch.png", "chapters/001-gate/drafts/old/003-lost.md", "chapters/002-pier/chapter.md"]) {
    assert.equal(moved.has(path), false, path);
  }
  assert.deepEqual(legacyDraftMoves(["book.md", "drafts/001-gate/chapter.md", "chapters/001-gate/001-scene.md"]), []);
  assert.deepEqual(legacyDraftMoves([]), []);
});

test("two drafts that would have the same place never meet there, no move lands on a file that is there, and once moved nothing is left to move (idempotent)", () => {
  const paths = ["chapters/004-sea/draft.md", "chapters/004-sea/drafts/chapter.md", "chapters/004-sea/drafts/001-wave.md", "chapters/004-sea/drafts/001-wave-from-chapter-folder.md"];
  const moves = legacyDraftMoves(paths);
  assert.deepEqual(moves.map((move) => [move.from, move.to]), [
    ["chapters/004-sea/draft.md", "drafts/004-sea/chapter.md"],
    ["chapters/004-sea/drafts/001-wave-from-chapter-folder.md", "drafts/004-sea/001-wave-from-chapter-folder.md"],
    ["chapters/004-sea/drafts/001-wave.md", "drafts/004-sea/001-wave.md"],
    ["chapters/004-sea/drafts/chapter.md", "drafts/004-sea/chapter-from-chapter-folder.md"],
  ]);
  const targets = moves.map((move) => move.to);
  assert.equal(new Set(targets).size, targets.length);
  for (const target of targets) assert.equal(paths.includes(target), false);
  const after = [...BOOK.filter((path) => !legacyDraftMoves(BOOK).some((move) => move.from === path)), ...legacyDraftMoves(BOOK).map((move) => move.to)];
  assert.deepEqual(legacyDraftMoves(after), []);
  // The order of the paths given does not change the plan.
  assert.deepEqual(legacyDraftMoves([...BOOK].reverse()), legacyDraftMoves(BOOK));
});
