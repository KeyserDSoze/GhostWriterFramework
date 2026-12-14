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
import { isRepositoryLayoutError } from "@/repository/repositoryLayoutError";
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
  migrated["project.md"] = migrated["project.md"].replace(/\n  - uid: bk-7g8h9i0j1k2l[\s\S]*?(?=\n[a-z]|\n---)/, "").replace(/\nsagas:[\s\S]*?(?=\n---)/, "");
  const files = new Map(Object.entries(migrated).map(([path, text]) => [path, { sha: `new-${path}`, text }]));
  octokit.getRepo.mockResolvedValue({ data: { default_branch: "main", private: true } });
  octokit.getRef.mockResolvedValue({ data: { object: { sha: "migrated-head" } } });
  octokit.getCommit.mockImplementation(async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: `${commit_sha}-tree` } } }));
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [...files].map(([path, file]) => ({ type: "blob", path, sha: file.sha })) } });
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => ({ data: { encoding: "base64", content: base64([...files.values()].find((f) => f.sha === file_sha)?.text ?? "") } }));

  const reclone = (book: typeof entry) => recloneLocalWorkingCopy({ bookId: workingCopyOwnerId(book), book, token: project.token, accountIdentity: identity, branch: project.branch });
  // The entry has no folder yet: the project names it, and the caller corrects the entry and runs again (the status dialog does).
  const refused = await reclone(entry).catch((error: unknown) => error);
  expect(isRepositoryLayoutError(refused) && refused.healed).toMatchObject({ root: "books/book_001" });
  const healed = (refused as { healed: { root: string; bookUid?: string } }).healed;
  const result = await reclone({ ...entry, root: healed.root, ...(healed.bookUid ? { bookUid: healed.bookUid } : {}) });

  const paths = (await listLocalFiles(project.meta.id)).map((file) => file.path);
  expect(paths).toContain("books/book_001/book.md");
  expect(paths).not.toContain("book.md");
  expect(result.structure.chapters.length).toBeGreaterThan(0);
  void inBook; void getLocalFile; void buildLocalBookStructure; void listDirtyLocalFiles; void listUnpushedLocalCommits; void readFileWithSha; void updateFile; void captureRepositoryOperationScope;
});
