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
import { syncFullRepository } from "@/repository/repositoryService";
import { useAuthStore } from "@/store/authStore";
import { resetLocalWorkspace } from "./helpers/localFirst";
import { BOOK_ONE, BOOK_TWO, createLayoutProjectClone, type LayoutProject } from "./helpers/layoutProject";

const identity = "google:sub-writer";
const user = { provider: "google" as const, providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" };
const base64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

beforeEach(async () => {
  await resetLocalWorkspace();
  useAuthStore.setState({ user });
});
afterEach(() => vi.clearAllMocks());

/** GitHub as the working copy was cloned from it (every file at its base sha), plus what the other device changed. */
async function remoteOf(project: LayoutProject, changed: Record<string, string> = {}, head = "remote-head") {
  const local = await listLocalFiles(project.meta.id);
  const files = new Map(local.map((file) => [file.path, { sha: file.baseSha ?? file.currentHash, text: file.text ?? "" }]));
  for (const [path, text] of Object.entries(changed)) files.set(path, { sha: `remote-${path}`, text });
  octokit.getRef.mockResolvedValue({ data: { object: { sha: head } } });
  octokit.getCommit.mockImplementation(async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: `${commit_sha}-tree` } } }));
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [...files].map(([path, file]) => ({ type: "blob", path, sha: file.sha })) } });
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => ({ data: { encoding: "base64", content: base64([...files.values()].find((entry) => entry.sha === file_sha)?.text ?? "") } }));
  const pushed = new Map<string, string>();
  octokit.createBlob.mockImplementation(async ({ content, encoding }: { content: string; encoding: string }) => {
    const sha = `pushed-${pushed.size}`;
    pushed.set(sha, encoding === "utf-8" ? content : decodeURIComponent(escape(atob(content))));
    return { data: { sha } };
  });
  octokit.createTree.mockResolvedValue({ data: { sha: "pushed-tree" } });
  octokit.createCommit.mockResolvedValue({ data: { sha: "pushed-head" } });
  octokit.updateRef.mockResolvedValue({ data: {} });
  return pushed;
}

const targetOf = (project: LayoutProject) => ({ bookId: workingCopyOwnerId(project.two), owner: project.owner, repo: project.repo, branch: project.branch, accountIdentity: identity });

test("an edit of a book of a project is pushed under its folder, and only that file", async () => {
  const project = await createLayoutProjectClone();
  const path = "chapters/001-first/001-opening.md";
  const file = await readFileWithSha(project.token, project.owner, project.repo, project.branch, inBook(project.one, path));
  await updateFile(project.token, project.owner, project.repo, project.branch, inBook(project.one, path), file.sha, file.content.replace("He woke.", "He woke at last."), "Edit the opening");
  expect((await listDirtyLocalFiles(project.meta.id)).map((entry) => entry.path)).toEqual([`${BOOK_ONE}/${path}`]);
  const pushed = await remoteOf(project);

  const result = await syncFullRepository({ ...targetOf(project), token: project.token });

  expect(result).toMatchObject({ pushed: 1 });
  expect(octokit.createTree).toHaveBeenCalledWith(expect.objectContaining({ base_tree: "remote-head-tree", tree: [{ path: `${BOOK_ONE}/${path}`, mode: "100644", type: "blob", sha: "pushed-0" }] }));
  expect([...pushed.values()].join("")).toContain("He woke at last.");
  expect(await listDirtyLocalFiles(project.meta.id)).toEqual([]);
  expect(await listUnpushedLocalCommits(project.meta.id)).toEqual([]);
});

test("a change made on another device to the other book of the project is pulled under its folder and read through its root", async () => {
  const project = await createLayoutProjectClone();
  const path = `${BOOK_TWO}/chapters/001-first/001-opening.md`;
  await remoteOf(project, { [path]: "---\ntitle: Marta opens again\n---\n\nShe woke early.\n" }, "newer-head");

  await syncFullRepository({ ...targetOf(project), token: project.token });

  expect((await getLocalFile(project.meta.id, path, captureRepositoryOperationScope()))?.text).toContain("She woke early.");
  const second = await buildLocalBookStructure(project.meta, project.two);
  expect(second.chapters[0].paragraphs.map((paragraph) => [paragraph.path, paragraph.title])).toEqual([["chapters/001-first/001-opening.md", "Marta opens again"]]);
  const first = await buildLocalBookStructure(project.meta, project.one);
  expect(first.chapters[0].paragraphs[0].title).toBe("Opening");
  expect((await readFileWithSha(project.token, project.owner, project.repo, project.branch, inBook(project.two, "chapters/001-first/001-opening.md"))).content).toContain("She woke early.");
});
