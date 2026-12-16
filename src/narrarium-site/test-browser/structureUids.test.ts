import "fake-indexeddb/auto";
import { BOOK_ENTRY_FIELDS, projectFilesOf } from "./helpers/projectTree";
import { afterEach, describe, expect, it, vi } from "vitest";

const octokit = vi.hoisted(() => ({ getRepo: vi.fn(), getTree: vi.fn(), graphql: vi.fn() }));

vi.mock("@octokit/rest", () => ({
  Octokit: class {
    rest = { repos: { get: octokit.getRepo }, git: { getTree: octokit.getTree } };
    graphql = octokit.graphql;
  },
}));

import { loadBookStructure } from "@/github/githubClient";
import { buildLocalBookStructure, putLocalRepository, removeLocalRepository } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useAuthStore } from "@/store/authStore";
import type { BookStructure } from "@/types/book";
import { putCleanLocalFile } from "./helpers/localRepositorySeed";

// D16 in the web app: the structure of a book says the stable uid of every chapter and scene (from their frontmatter), and a Script that records the uid
// of its scene (`scene_uid`) belongs to that scene wherever the scene is now — the reader of the working copy and the reader of GitHub say the same.

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

const FILES: Record<string, string> = {
  "book.md": "---\ntitle: The Glass Harbor\n---\n",
  "chapters/001-gate/chapter.md": "---\ntype: chapter\nid: chapter:001-gate\nnumber: 1\ntitle: Gate\nuid: ch-111111111111\n---\n",
  // The scene was renamed after its Script was written: the Script still has the old name, and the scene's uid.
  "chapters/001-gate/001-the-arrival.md": "---\ntype: paragraph\nid: paragraph:001-gate:001-the-arrival\nchapter: chapter:001-gate\nnumber: 1\ntitle: The arrival\nuid: sc-aaaaaaaaaaaa\n---\n\nThe gate stood open.\n",
  "chapters/001-gate/002-the-key.md": "---\ntype: paragraph\nid: paragraph:001-gate:002-the-key\nchapter: chapter:001-gate\nnumber: 2\ntitle: The key\n---\n\nA key.\n",
  "scripts/001-gate/001-old-name.md": "---\ntype: script\nid: script:001-gate:001-old-name\ntitle: Old name\nscene_uid: sc-aaaaaaaaaaaa\n---\n\n{scene}\n",
  "chapters/002-pier/chapter.md": "---\ntype: chapter\nid: chapter:002-pier\nnumber: 2\ntitle: Pier\n---\n",
  "chapters/002-pier/001-dinner.md": "---\ntype: paragraph\nid: paragraph:002-pier:001-dinner\nchapter: chapter:002-pier\nnumber: 1\ntitle: Dinner\nuid: sc-bbbbbbbbbbbb\n---\n\nDinner.\n",
};

function expectUids(structure: BookStructure) {
  const [gate, pier] = structure.chapters;
  expect([gate.uid, pier.uid]).toEqual(["ch-111111111111", undefined]);
  expect(gate.paragraphs.map((paragraph) => [paragraph.path, paragraph.uid, paragraph.scriptPath])).toEqual([
    ["chapters/001-gate/001-the-arrival.md", "sc-aaaaaaaaaaaa", "scripts/001-gate/001-old-name.md"],
    ["chapters/001-gate/002-the-key.md", undefined, undefined],
  ]);
  expect(pier.paragraphs[0].uid).toBe("sc-bbbbbbbbbbbb");
}

describe("the uids of the structure of a book (D16)", () => {
  let repoId = "";

  afterEach(async () => {
    if (repoId) await removeLocalRepository(repoId, captureRepositoryOperationScope());
    repoId = "";
    octokit.graphql.mockReset();
  });

  it("in the working copy: every chapter and scene says its uid, and a Script follows its renamed scene by it", async () => {
    const suffix = crypto.randomUUID();
    const repo = await putLocalRepository({ bookId: `book-${suffix}`, owner: "owner", repo: `repo-${suffix}`, branch: "main", defaultBranch: "main", remoteHeadSha: "head", clonedAt: new Date().toISOString(), cloneComplete: true }, captureRepositoryOperationScope());
    repoId = repo.id;
    await Promise.all(Object.entries(projectFilesOf(FILES)).map(([path, text]) => putCleanLocalFile({ repoId, path, kind: "text", text, size: new TextEncoder().encode(text).byteLength })));
    expectUids(await buildLocalBookStructure(repo, BOOK_ENTRY_FIELDS));
  });

  it("on GitHub: the reader of the repository says the same", async () => {
    octokit.getRepo.mockResolvedValue({ data: { default_branch: "main" } });
    octokit.getTree.mockResolvedValue({ data: { tree: Object.keys(FILES).map((path) => ({ path, type: "blob", sha: `sha-${path}`, size: 10 })) } });
    octokit.graphql.mockImplementation(async (query: string) => {
      const repository: Record<string, { text: string }> = {};
      for (const match of query.matchAll(/f(\d+): object\(expression: "main:([^"]+)"\)/g)) {
        const text = FILES[match[2]];
        if (text) repository[`f${match[1]}`] = { text };
      }
      return { repository };
    });
    expectUids(await loadBookStructure("token", "owner", "repo"));
  });
});
