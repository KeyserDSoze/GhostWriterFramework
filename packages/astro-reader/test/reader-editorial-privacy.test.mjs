import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// What the editorial work of a book leaves in its repository — editorial runs, Synopsis candidates, prose drafts made by a run, the memory of the
// room, the author's Constitution, auditor profiles, sandboxes — is the author's, never the reader's: the reader shows the final text and the canon
// only (A71).

async function writeBook(root) {
  const files = {
    "book.md": "---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: en\n---\n\nA harbor of glass.\n",
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nThe final text the reader reads.\n",
    "drafts/001-one/001-a.md": "---\ntype: paragraph-draft\nid: draft:paragraph:001-one:001-a\nparagraph: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\ncandidate: cand-aaaaaaaaaaaa\nrun: run-aaaaaaaaaaaa\norigin: editorial\n---\n\nA DRAFT OF AN EDITORIAL RUN.\n",
    "editorial/runs/run-aaaaaaaaaaaa/run.json": JSON.stringify({ type: "editorial-run", config: { objective: "SECRET OBJECTIVE OF THE RUN" } }),
    "editorial/candidates/synopsis/cand-bbbbbbbbbbbb.md": "---\ntype: synopsis-candidate\n---\n\nA CANDIDATE OF THE SYNOPSIS.\n",
    "editorial/sandboxes/sb-cccccccccccc/files/chapters/001-one/001-a.md": "---\ntype: paragraph\n---\n\nAN ALTERNATIVE ENDING IN A SANDBOX.\n",
    "bible/ideas.yml": "entries:\n  - ideas:\n      - title: AN IDEA OF THE ROOM\n",
    "bible/vision.md": "---\ntype: bible\nid: bible:vision\nmessages_primary:\n  - id: v-001\n    text: THE AUTHOR'S PRIVATE INTENT\n    status: locked\n    by: author\n---\n",
    "auditors/show-dont-tell.md": "---\ntype: auditor\nname: A PRIVATE AUDITOR\n---\n",
  };
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
}

test("the reader's data of a book with editorial work holds the final text and the canon, never what the editorial work left (A71)", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "narrarium-reader-editorial-"));
  const previous = process.env.NARRARIUM_BOOK_ROOT;
  try {
    await writeBook(root);
    process.env.NARRARIUM_BOOK_ROOT = root;
    const { loadHomePageData, loadChapterPageData, loadEntityIndexData } = await import("../cli-dist/lib/book.js");
    const home = await loadHomePageData();
    assert.equal(home.ready, true);
    assert.deepEqual(home.chapters.map((chapter) => chapter.metadata?.title ?? chapter.title), ["One"]);
    const chapter = await loadChapterPageData("001-one");
    const everything = JSON.stringify([home, chapter, ...(await Promise.all(["character", "location", "faction", "item", "secret", "timeline-event"].map((kind) => loadEntityIndexData(kind))))]);
    assert.match(everything, /The final text the reader reads\./);
    for (const leaked of ["A DRAFT OF AN EDITORIAL RUN", "SECRET OBJECTIVE OF THE RUN", "A CANDIDATE OF THE SYNOPSIS", "AN ALTERNATIVE ENDING IN A SANDBOX", "AN IDEA OF THE ROOM", "THE AUTHOR'S PRIVATE INTENT", "A PRIVATE AUDITOR"]) {
      assert.doesNotMatch(everything, new RegExp(leaked), leaked);
    }
  } finally {
    if (previous === undefined) delete process.env.NARRARIUM_BOOK_ROOT;
    else process.env.NARRARIUM_BOOK_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
});
