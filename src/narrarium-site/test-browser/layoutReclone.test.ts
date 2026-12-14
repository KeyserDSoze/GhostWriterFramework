import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const octokit = vi.hoisted(() => ({
  getRepo: vi.fn(),
  getRef: vi.fn(),
  getCommit: vi.fn(),
  getTree: vi.fn(),
  getBlob: vi.fn(),
  createBlob: vi.fn(),
  createTree: vi.fn(),
  createCommit: vi.fn(),
  updateRef: vi.fn(),
}));

vi.mock("@octokit/rest", () => ({ Octokit: class { rest = { git: octokit, repos: { get: octokit.getRepo } }; } }));
vi.mock("@/repository/repositoryBlobTransport", () => ({
  fetchRepositoryBlobBytes: vi.fn(async (input: { owner: string; repo: string; sha: string; kind: "text" | "binary"; meter: { add: (kind: "text" | "binary", size: number) => void } }) => {
    const blob = await octokit.getBlob({ owner: input.owner, repo: input.repo, file_sha: input.sha });
    const bytes = new TextEncoder().encode(decodeURIComponent(escape(atob(blob.data.content))));
    input.meter.add(input.kind, bytes.byteLength);
    return bytes;
  }),
}));

import { readFileWithSha, updateFile } from "@/github/githubClient";
import { buildLocalBookStructure, getLocalFile, listDirtyLocalFiles, listLocalFiles, listUnpushedLocalCommits } from "@/repository/localRepository";
import { inBook, workingCopyOwnerId } from "@/repository/bookLocator";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { recloneLocalWorkingCopy } from "@/repository/repositoryService";
import { useAuthStore } from "@/store/authStore";
import { resetLocalWorkspace } from "./helpers/localFirst";
import { createLayoutProjectClone, layoutProjectFiles } from "./helpers/layoutProject";
import { templateTree } from "narrarium-engine/testing";


const identity = "google:sub-writer";
const user = { provider: "google" as const, providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" };
const base64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

beforeEach(async () => {
  await resetLocalWorkspace();
  useAuthStore.setState({ user });
});
afterEach(() => vi.clearAllMocks());

test("a working copy of a book at the root of its repository is re-cloned after the repository became a project, and the book reads through its folder", async () => {
  const oldFiles = Object.fromEntries(Object.entries(templateTree().files).filter(([path]) => /^(book\.md|chapters\/|characters\/)/.test(path)));
  const project = await createLayoutProjectClone({ files: oldFiles });
  const entry = { ...project.one, root: undefined, bookUid: undefined, projectId: undefined } as typeof project.one;
  const migrated = Object.fromEntries(Object.entries(layoutProjectFiles()).filter(([path]) => !path.startsWith("books/book_002/") && !path.startsWith("sagas/")));
  const files = new Map(Object.entries(migrated).map(([path, text]) => [path, { sha: `new-${path}`, text }]));
  octokit.getRepo.mockResolvedValue({ data: { default_branch: "main", private: true } });
  octokit.getRef.mockResolvedValue({ data: { object: { sha: "migrated-head" } } });
  octokit.getCommit.mockImplementation(async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: `${commit_sha}-tree` } } }));
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [...files].map(([path, file]) => ({ type: "blob", path, sha: file.sha })) } });
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => ({ data: { encoding: "base64", content: base64([...files.values()].find((f) => f.sha === file_sha)?.text ?? "") } }));

  const result = await recloneLocalWorkingCopy({ bookId: workingCopyOwnerId(entry), book: entry, token: project.token, accountIdentity: identity, branch: project.branch });

  const paths = (await listLocalFiles(project.meta.id)).map((file) => file.path);
  expect(paths).toContain("books/book_001/book.md");
  expect(paths).not.toContain("book.md");
  expect(result.structure.chapters.length).toBeGreaterThan(0);
  void inBook; void getLocalFile; void buildLocalBookStructure; void listDirtyLocalFiles; void listUnpushedLocalCommits; void readFileWithSha; void updateFile; void captureRepositoryOperationScope;
});
