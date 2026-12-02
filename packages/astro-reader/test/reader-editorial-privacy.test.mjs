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
    // The three environments (mandate 2): the consolidation ledgers and their baselines, the author's persistent instructions, every candidate (of the
    // Synopsis, of the Scripts, of the prose, of a brainstorm), the history of what was replaced, the checkpoints of the autopilot and of a run, and the
    // Researchers' profiles.
    "editorial/consolidation/design.yml": "type: consolidation\nlevel: design\nrecords:\n  - ref: chapter:1\n    status: consolidated\n    note: A CONSOLIDATION NOTE\n",
    "editorial/consolidation/baselines/design/chapter-1.md": "---\ntype: outline-chapter\n---\n\nA CONSOLIDATED BASELINE.\n",
    "editorial/instructions.md": "---\ntype: instructions\ninstructions:\n  - id: in-001\n    scope: book\n    text: A PERSISTENT INSTRUCTION\n---\n",
    "editorial/candidates/script/cand-dddddddddddd.md": "---\ntype: script-candidate\n---\n\nA CANDIDATE SCRIPT.\n",
    "editorial/candidates/prose/cand-eeeeeeeeeeee/manifest.json": JSON.stringify({ type: "prose-candidate", note: "A PROSE PROPOSAL" }),
    "editorial/candidates/prose/cand-eeeeeeeeeeee/001-a.md": "---\ntype: paragraph\n---\n\nA PROPOSED CONSOLIDATED SCENE.\n",
    "history/design/2026-12-02T10-00-00-000Z-restore.json": JSON.stringify({ note: "A REPLACED VERSION IN THE HISTORY" }),
    "history/scripts/001-one/001-a.md": "---\ntype: script\n---\n\nAN OLD SCRIPT IN THE HISTORY.\n",
    "autopilot/checkpoints/step-1/reply-1.json": JSON.stringify({ text: "A CHECKPOINT OF THE AUTOPILOT" }),
    "editorial/runs/run-aaaaaaaaaaaa/checkpoints/step-1.json": JSON.stringify({ text: "A CHECKPOINT OF A RUN" }),
    "researchers/archivist.md": "---\ntype: researcher\nname: A PRIVATE RESEARCHER\n---\n",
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
    for (const leaked of [
      "A DRAFT OF AN EDITORIAL RUN", "SECRET OBJECTIVE OF THE RUN", "A CANDIDATE OF THE SYNOPSIS", "AN ALTERNATIVE ENDING IN A SANDBOX", "AN IDEA OF THE ROOM", "THE AUTHOR'S PRIVATE INTENT", "A PRIVATE AUDITOR",
      "A CONSOLIDATION NOTE", "A CONSOLIDATED BASELINE", "A PERSISTENT INSTRUCTION", "A CANDIDATE SCRIPT", "A PROSE PROPOSAL", "A PROPOSED CONSOLIDATED SCENE", "A REPLACED VERSION IN THE HISTORY",
      "AN OLD SCRIPT IN THE HISTORY", "A CHECKPOINT OF THE AUTOPILOT", "A CHECKPOINT OF A RUN", "A PRIVATE RESEARCHER",
    ]) {
      assert.doesNotMatch(everything, new RegExp(leaked), leaked);
    }
  } finally {
    if (previous === undefined) delete process.env.NARRARIUM_BOOK_ROOT;
    else process.env.NARRARIUM_BOOK_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
});
