import assert from "node:assert/strict";
import test from "node:test";
import { resolveParagraphArtifactPaths } from "../src/narrarium/paragraphArtifacts.ts";
import { paragraphSlug, slugify } from "../../../packages/core/src/slug.ts";
import { paragraphRenameTarget } from "../src/narrarium/paragraphSave.ts";

const target = (path, title) => {
  const [, chapterSlug, filename] = path.split("/");
  return { path, chapterSlug, paragraphSlug: filename.replace(/\.md$/, ""), title };
};

test("finds the draft of a paragraph in drafts/<chapter>/", () => {
  const paragraph = target("chapters/001-arrival/001-at-the-gate.md", "At the Gate");
  const draft = "drafts/001-arrival/001-at-the-gate.md";
  const result = resolveParagraphArtifactPaths("draft", [draft], [paragraph], {});

  assert.equal(result.get(paragraph.path), draft);
});

test("a file in the old chapters/<chapter>/drafts/ folder is not a draft, even with the paragraph's name or identity", () => {
  const paragraph = target("chapters/001-arrival/001-at-the-gate.md", "At the Gate");
  const old = "chapters/001-arrival/drafts/001-at-the-gate.md";
  const result = resolveParagraphArtifactPaths("draft", [paragraph.path, old], [paragraph], {
    [old]: { title: "At the Gate", paragraph: "paragraph:001-arrival:001-at-the-gate" },
  });

  assert.equal(result.has(paragraph.path), false);
});

test("the chapter's own files in drafts/<chapter>/ (its draft, notes, ideas) are never the draft of a paragraph", () => {
  const paragraph = target("chapters/001-arrival/001-at-the-gate.md", "At the Gate");
  const own = ["drafts/001-arrival/chapter.md", "drafts/001-arrival/notes.md"];
  for (const path of own) {
    const result = resolveParagraphArtifactPaths("draft", [paragraph.path, path], [paragraph], { [path]: { title: "At the Gate" } });
    assert.equal(result.has(paragraph.path), false, path);
  }
});

test("finds a title-derived artifact for a paragraph with a bare ordinal filename", () => {
  const paragraph = target("chapters/001-arrival/001.md", "At the Gate");
  const script = "scripts/001-arrival/001-at-the-gate.md";
  const result = resolveParagraphArtifactPaths("script", [script], [paragraph], {
    [script]: { title: "At the Gate", paragraph: "paragraph:001-arrival:001-at-the-gate" },
  });

  assert.equal(result.get(paragraph.path), script);
});

test("uses exact frontmatter identity even when the artifact basename differs", () => {
  const paragraph = target("chapters/001-arrival/001-at-the-gate.md", "At the Gate");
  const draft = "drafts/001-arrival/001-old-name.md";
  const result = resolveParagraphArtifactPaths("draft", [draft], [paragraph], {
    [draft]: { title: "Old Name", paragraph: "paragraph:001-arrival:001-at-the-gate" },
  });

  assert.equal(result.get(paragraph.path), draft);
});

test("matches reordered artifacts by title instead of stale ordinals", () => {
  const first = target("chapters/001-arrival/001-first.md", "First");
  const second = target("chapters/001-arrival/002-second.md", "Second");
  const oldFirst = "scripts/001-arrival/002-first.md";
  const oldSecond = "scripts/001-arrival/001-second.md";
  const result = resolveParagraphArtifactPaths("script", [oldFirst, oldSecond], [first, second], {
    [oldFirst]: { title: "First" },
    [oldSecond]: { title: "Second" },
  });

  assert.equal(result.get(first.path), oldFirst);
  assert.equal(result.get(second.path), oldSecond);
});

test("does not guess when duplicate titles make the match ambiguous", () => {
  const first = target("chapters/001-arrival/001-first.md", "A Door");
  const second = target("chapters/001-arrival/002-second.md", "A Door");
  const oldFirst = "scripts/009-old/004-a-door.md";
  const oldSecond = "scripts/009-old/005-a-door.md";
  const result = resolveParagraphArtifactPaths("script", [oldFirst, oldSecond], [first, second], {
    [oldFirst]: { title: "A Door" },
    [oldSecond]: { title: "A Door" },
  });

  assert.equal(result.size, 0);
});

test("does not assign a stale duplicate to an unresolved paragraph with the same title", () => {
  const first = target("chapters/001-arrival/001-first.md", "A Door");
  const second = target("chapters/001-arrival/002-second.md", "A Door");
  const exact = "scripts/001-arrival/001-first.md";
  const staleDuplicate = "scripts/009-old/004-a-door.md";
  const result = resolveParagraphArtifactPaths("script", [exact, staleDuplicate], [first, second], {
    [staleDuplicate]: { title: "A Door" },
  });

  assert.equal(result.get(first.path), exact);
  assert.equal(result.has(second.path), false);
});

test("site slug helpers use the canonical apostrophe and accent behavior", () => {
  assert.equal(slugify("Don't Stop"), "don-t-stop");
  assert.equal(slugify("L'amour"), "l-amour");
  assert.equal(paragraphSlug(4, "Crème brûlée"), "004-creme-brulee");
});

test("paragraph saves preserve legacy paths until the title actually changes", () => {
  assert.equal(paragraphRenameTarget("chapters/001-arrival/001-legacy-name.md", 1, "", ""), null);
  assert.equal(paragraphRenameTarget("chapters/001-arrival/001-legacy-name.md", 1, "Legacy Name", "Legacy Name"), null);
  assert.deepEqual(
    paragraphRenameTarget("chapters/001-arrival/001-legacy-name.md", 1, "Don't Stop", "Legacy Name"),
    { slug: "001-don-t-stop", path: "chapters/001-arrival/001-don-t-stop.md" },
  );
});

test("D16: a script follows its scene by the scene's uid before its path: a renamed scene keeps its script, and a script at the path of another scene is not taken", () => {
  const renamed = { ...target("chapters/001-arrival/002-the-gate-again.md", "The Gate Again"), uid: "sc-gate00000001" };
  const other = { ...target("chapters/001-arrival/001-at-the-gate.md", "At the Gate"), uid: "sc-other0000001" };
  const script = "scripts/001-arrival/001-at-the-gate.md";
  const result = resolveParagraphArtifactPaths("script", [script], [other, renamed], { [script]: { title: "At the Gate", paragraph: "paragraph:001-arrival:001-at-the-gate", sceneUid: "sc-gate00000001" } });
  assert.equal(result.get(renamed.path), script);
  assert.equal(result.has(other.path), false);
});
