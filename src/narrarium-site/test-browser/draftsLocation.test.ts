import "fake-indexeddb/auto";
import { BOOK_ENTRY_FIELDS, BOOK_ROOT, projectFilesOf } from "./helpers/projectTree";
import { afterEach, describe, expect, it, vi } from "vitest";

const octokit = vi.hoisted(() => ({ getRepo: vi.fn(), getTree: vi.fn() }));

vi.mock("@octokit/rest", () => ({
  Octokit: class {
    rest = { repos: { get: octokit.getRepo }, git: { getTree: octokit.getTree } };
  },
}));

import { loadBookStructure, reorderParagraphsInChapter } from "@/github/githubClient";
import { buildLocalBookStructure, getLocalFile as getLocalFileScoped, putLocalRepository, removeLocalRepository } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useAuthStore } from "@/store/authStore";
import type { BookStructure } from "@/types/book";
import { putCleanLocalFile } from "./helpers/localRepositorySeed";

// The drafts of a book live in drafts/<chapter>/: a scene's draft is drafts/<chapter>/<NNN-slug>.md and the chapter's own draft drafts/<chapter>/chapter.md.
// The old places inside the chapter's folder (chapters/<chapter>/drafts/, chapters/<chapter>/draft.md) are no drafts, and no scenes either: the GitHub
// reader and the working copy's reader say the same, and a reorder moves only the drafts where they are kept.

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });
const getLocalFile = (repoId: string, path: string) => getLocalFileScoped(repoId, path, captureRepositoryOperationScope());

const chapterMd = (slug: string, number: number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Title ${slug}\n---\n`;
const sceneMd = (chapter: string, slug: string, number: number, title: string) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\n---\n\nThe gate stood open.\n`;
const draftMd = (chapter: string, slug: string, title: string) => `---\ntype: paragraph-draft\nparagraph: paragraph:${chapter}:${slug}\ntitle: ${title}\ncanon: draft\n---\n\nA rough version.\n`;

const FILES: Record<string, string> = {
  "book.md": "---\ntitle: The Glass Harbor\n---\n",
  "chapters/001-gate/chapter.md": chapterMd("001-gate", 1),
  "chapters/001-gate/001-arrival.md": sceneMd("001-gate", "001-arrival", 1, "Arrival"),
  "chapters/001-gate/002-the-key.md": sceneMd("001-gate", "002-the-key", 2, "The key"),
  "drafts/001-gate/001-arrival.md": draftMd("001-gate", "001-arrival", "Arrival"),
  "drafts/001-gate/chapter.md": "---\ntype: chapter-draft\n---\n\nThe chapter, roughly.\n",
  // The old place of the scenes' drafts, with the very name and identity of a scene of the chapter.
  "chapters/001-gate/drafts/002-the-key.md": draftMd("001-gate", "002-the-key", "The key"),
  "chapters/002-pier/chapter.md": chapterMd("002-pier", 2),
  "chapters/002-pier/001-dinner.md": sceneMd("002-pier", "001-dinner", 1, "Dinner"),
  // The old place of the chapter's draft, and the chapter's own notes beside the drafts.
  "chapters/002-pier/draft.md": "---\ntype: chapter-draft\n---\n\nAn old chapter draft.\n",
  "drafts/002-pier/notes.md": "---\ntype: notes\ntitle: Dinner\n---\n\nNotes of the chapter.\n",
};

function expectDraftsOnlyInDraftsFolder(structure: BookStructure) {
  const [gate, pier] = structure.chapters;
  expect(gate.paragraphs.map((paragraph) => [paragraph.path, paragraph.draftPath])).toEqual([
    ["chapters/001-gate/001-arrival.md", "drafts/001-gate/001-arrival.md"],
    ["chapters/001-gate/002-the-key.md", undefined],
  ]);
  expect(gate.draftPath).toBe("drafts/001-gate/chapter.md");
  expect(pier.paragraphs.map((paragraph) => [paragraph.path, paragraph.draftPath])).toEqual([["chapters/002-pier/001-dinner.md", undefined]]);
  expect(pier.draftPath).toBeUndefined();
}

describe("where the drafts of a book are", () => {
  let repoId = "";

  afterEach(async () => {
    if (repoId) await removeLocalRepository(repoId, captureRepositoryOperationScope());
    repoId = "";
  });

  async function seed(files: Record<string, string>) {
    const suffix = crypto.randomUUID();
    const repo = await putLocalRepository({ bookId: `book-${suffix}`, owner: "owner", repo: `repo-${suffix}`, branch: "main", defaultBranch: "main", remoteHeadSha: "head", clonedAt: new Date().toISOString(), cloneComplete: true }, captureRepositoryOperationScope());
    repoId = repo.id;
    await Promise.all(Object.entries(projectFilesOf(files)).map(([path, text]) => putCleanLocalFile({ repoId, path, kind: "text", text, size: new TextEncoder().encode(text).byteLength })));
    return repo;
  }

  it("in the working copy: only drafts/<chapter>/ holds them, and the old places are neither drafts nor scenes", async () => {
    expectDraftsOnlyInDraftsFolder(await buildLocalBookStructure(await seed(FILES), BOOK_ENTRY_FIELDS));
  });

  it("on GitHub: the reader of the repository says the same", async () => {
    octokit.getRepo.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.getTree.mockResolvedValue({ data: { tree: Object.keys(FILES).map((path) => ({ path, type: "blob", sha: `sha-${path}`, size: 10 })) } });
    expectDraftsOnlyInDraftsFolder(await loadBookStructure("token", "owner", "repo"));
  });

  it("a reorder of the scenes moves their drafts in drafts/<chapter>/, and a file of the old place stays where it is", async () => {
    const repo = await seed(FILES);
    const chapter = (await buildLocalBookStructure(repo, BOOK_ENTRY_FIELDS)).chapters[0];
    const outcome = await reorderParagraphsInChapter("token", repo.owner, repo.repo, repo.branch, chapter.path, chapter.paragraphs, [chapter.paragraphs[1], chapter.paragraphs[0]], undefined, { root: BOOK_ROOT });
    expect(outcome.paragraphs.map((paragraph) => [paragraph.path, paragraph.draftPath])).toEqual([
      ["chapters/001-gate/001-the-key.md", undefined],
      ["chapters/001-gate/002-arrival.md", "drafts/001-gate/002-arrival.md"],
    ]);
    expect(await getLocalFile(repoId, `${BOOK_ROOT}/drafts/001-gate/002-arrival.md`)).not.toBeNull();
    expect(await getLocalFile(repoId, `${BOOK_ROOT}/drafts/001-gate/001-arrival.md`)).toBeNull();
    expect(await getLocalFile(repoId, `${BOOK_ROOT}/chapters/001-gate/drafts/002-the-key.md`)).not.toBeNull();
    expect(await getLocalFile(repoId, `${BOOK_ROOT}/chapters/001-gate/drafts/001-the-key.md`)).toBeNull();
  });
});
