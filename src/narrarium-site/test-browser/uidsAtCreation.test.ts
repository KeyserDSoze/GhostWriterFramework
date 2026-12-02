import { describe, expect, it } from "vitest";
import { composeOutlineEdits, outlineChapterPath, parseMarkdown, serializeOutlineChapter } from "narrarium-engine";
import { buildChapterDocuments, buildParagraphDocument } from "@/narrarium/canon";
import { composeOptions, composerSource, snapshotOf } from "@/outline/outlineModel";
import { composeOutlineProposal } from "@/assistant/outlineProposal";

// D16 (mandate 2): the web app's creators give a new chapter, scene and Synopsis entry its stable uid when they make it (the Book page and the Copilot
// create chapters and scenes with the documents of `canon.ts`; the Synopsis page and the Copilot add entries through `composeOptions`), so that
// consolidation, Scripts and the network never depend on a number or a slug.

const CHAPTER_UID = /^ch-[0-9a-z]{12}$/;
const SCENE_UID = /^sc-[0-9a-z]{12}$/;
const uidOf = (content: string | null | undefined) => parseMarkdown(content ?? "").frontmatter.uid;

describe("the uids the web app gives at creation (D16)", () => {
  it("are in a new chapter and in a new scene, each its own, and a uid given is kept", () => {
    const chapter = buildChapterDocuments({ number: 3, title: "The Tide" });
    const document = chapter.documents.find((entry) => entry.path === chapter.chapterFilePath)!;
    expect(uidOf(document.content)).toMatch(CHAPTER_UID);
    expect(uidOf(buildChapterDocuments({ number: 3, title: "The Tide" }).documents[0].content)).not.toBe(uidOf(document.content));
    expect(uidOf(buildChapterDocuments({ number: 4, title: "Kept", uid: "ch-444444444444" }).documents[0].content)).toBe("ch-444444444444");
    const scene = buildParagraphDocument({ chapterSlug: "003-the-tide", number: 1, title: "Low Water" });
    expect(uidOf(scene.content)).toMatch(SCENE_UID);
    expect(uidOf(buildParagraphDocument({ chapterSlug: "003-the-tide", number: 2, title: "Kept", uid: "sc-222222222222" }).content)).toBe("sc-222222222222");
  });

  it("are in every entry the Synopsis page or the Copilot adds, and the entries that move keep theirs", async () => {
    const snapshot = await snapshotOf([{ path: outlineChapterPath(1), content: serializeOutlineChapter({ number: 1, title: "One", frontmatter: { uid: "ch-111111111111" } }), hash: "h1" }]);
    const composed = await composeOutlineEdits(composerSource(snapshot), [{ kind: "insert", at: 1, entry: { title: "Prologue" } }, { kind: "append", entry: { title: "Epilogue" } }], composeOptions(["default"]));
    const written = new Map(composed.changes.map((change) => [change.path, change.content]));
    expect(uidOf(written.get(outlineChapterPath(1)))).toMatch(CHAPTER_UID);
    expect(uidOf(written.get(outlineChapterPath(2))), "the entry that moved keeps its uid").toBe("ch-111111111111");
    expect(uidOf(written.get(outlineChapterPath(3)))).toMatch(CHAPTER_UID);
    expect(uidOf(written.get(outlineChapterPath(1)))).not.toBe(uidOf(written.get(outlineChapterPath(3))));
  });

  it("give the entry made for a written chapter that chapter's uid, so the chapter is one in Design and in Writing", async () => {
    const snapshot = await snapshotOf([{ path: outlineChapterPath(1), content: serializeOutlineChapter({ number: 1, title: "One", frontmatter: { uid: "ch-111111111111" } }), hash: "h1" }]);
    // Chapters 1 and 2 are written; entry 1 holds chapter 1's uid, chapter 2 has no entry yet.
    const chapters = [{ slug: "001-one", uid: "ch-111111111111" }, { slug: "002-two", uid: "ch-222222222222" }];
    const composed = await composeOutlineEdits(composerSource(snapshot), [{ kind: "append", entry: { title: "Two" } }, { kind: "append", entry: { title: "Three" } }], composeOptions(["default"], { snapshot, chapters }));
    const written = new Map(composed.changes.map((change) => [change.path, change.content]));
    expect(uidOf(written.get(outlineChapterPath(2))), "the entry of written chapter 2").toBe("ch-222222222222");
    expect(uidOf(written.get(outlineChapterPath(3)))).toMatch(CHAPTER_UID);
    expect(uidOf(written.get(outlineChapterPath(3)))).not.toBe("ch-222222222222");
  });

  it("give the entry the Copilot proposes for a written chapter that chapter's uid too", async () => {
    const snapshot = await snapshotOf([{ path: outlineChapterPath(1), content: serializeOutlineChapter({ number: 1, title: "One", frontmatter: { uid: "ch-111111111111" } }), hash: "h1" }]);
    const chapters = [{ slug: "001-one", uid: "ch-111111111111" }, { slug: "002-two", uid: "ch-222222222222" }];
    const proposal = await composeOutlineProposal(snapshot, [{ kind: "append", entry: { title: "Two" } }, { kind: "append", entry: { title: "Three" } }], ["default"], "", chapters);
    const written = new Map(proposal.changes.map((change) => [change.path, change.content]));
    expect(uidOf(written.get(outlineChapterPath(2))), "the entry of written chapter 2").toBe("ch-222222222222");
    expect(uidOf(written.get(outlineChapterPath(3)))).toMatch(CHAPTER_UID);
    expect(uidOf(written.get(outlineChapterPath(3)))).not.toBe("ch-222222222222");
  });
});
