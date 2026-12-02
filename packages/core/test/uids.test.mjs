import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createChapter, createChapterDraft, createChapterFromDraft, createParagraph, initializeBookRepo, readChapter, renameChapter, renameParagraph } from "../dist/index.js";

// D16 (mandate 2): every new chapter and scene gets its stable uid when it is created, so that consolidation, Scripts and the narrative network
// never depend on numbers and slugs that change. The chapter of a Synopsis entry takes the entry's uid (one identity in Design, Scripting and
// Writing); renames and renumbering keep the uid.

const CHAPTER_UID = /^ch-[0-9a-z]{12}$/;
const SCENE_UID = /^sc-[0-9a-z]{12}$/;

test("D16: a chapter and a scene get a stable uid when they are created, and renames keep it", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-uids-"));
  try {
    await initializeBookRepo(rootPath, { title: "Uids", language: "en" });
    await createChapter(rootPath, { number: 1, title: "Opening" });
    await createParagraph(rootPath, { chapter: "001-opening", number: 1, title: "The Door" });
    await createParagraph(rootPath, { chapter: "001-opening", number: 2, title: "The Hall" });
    const chapter = await readChapter(rootPath, "001-opening");
    assert.match(String(chapter.metadata.uid), CHAPTER_UID);
    const scenes = chapter.paragraphs.map((paragraph) => paragraph.metadata.uid);
    for (const uid of scenes) assert.match(String(uid), SCENE_UID);
    assert.notEqual(scenes[0], scenes[1], "every scene has its own");

    await renameChapter(rootPath, { chapter: "001-opening", newTitle: "The Opening", newNumber: 4 });
    const renamed = await readChapter(rootPath, "004-the-opening");
    assert.equal(renamed.metadata.uid, chapter.metadata.uid, "a renumbered chapter keeps its uid");
    await renameParagraph(rootPath, { chapter: "004-the-opening", paragraph: "001-the-door", newTitle: "The Gate" });
    const after = await readChapter(rootPath, "004-the-opening");
    assert.equal(after.paragraphs.find((paragraph) => paragraph.metadata.title === "The Gate").metadata.uid, scenes[0], "a renamed scene keeps its uid");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("D16: the chapter of a Synopsis entry takes the entry's uid, and a uid given is kept", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-uids-entry-"));
  try {
    await initializeBookRepo(rootPath, { title: "Uids", language: "en" });
    await mkdir(path.join(rootPath, "outline", "chapters"), { recursive: true });
    await writeFile(path.join(rootPath, "outline", "chapters", "002.md"), "---\ntype: outline-chapter\nid: outline-chapter:002\nnumber: 2\ntitle: Second\norigin: author\nuid: ch-abcdefabcdef\n---\n\nIt happens.\n", "utf8");
    await createChapter(rootPath, { number: 2, title: "Second" });
    assert.equal((await readChapter(rootPath, "002-second")).metadata.uid, "ch-abcdefabcdef", "one identity for the entry and the chapter");
    await createChapter(rootPath, { number: 3, title: "Third", frontmatter: { uid: "ch-333333333333" } });
    assert.equal((await readChapter(rootPath, "003-third")).metadata.uid, "ch-333333333333");

    // A chapter made from its draft is a new chapter too.
    await createChapterDraft(rootPath, { number: 5, title: "Fifth" });
    await createChapterFromDraft(rootPath, { chapter: "005-fifth" });
    assert.match(String((await readChapter(rootPath, "005-fifth")).metadata.uid), CHAPTER_UID);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});
