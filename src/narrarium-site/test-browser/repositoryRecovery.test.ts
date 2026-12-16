import "fake-indexeddb/auto";
import { BOOK_ROOT, PROJECT_BLOB_SHA, PROJECT_MD, PROJECT_TREE_ENTRY } from "./helpers/projectTree";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// «Take GitHub's version» as a recovery: the steps it tells, the downloads several at a time without the files that are already here, a stop before the replacement,
// a failure on the way that leaves this device exactly as it was, and a retry that keeps what was downloaded.

const octokit = vi.hoisted(() => ({ getRef: vi.fn(), getCommit: vi.fn(), getTree: vi.fn(), getBlob: vi.fn() }));
vi.mock("@octokit/rest", () => ({ Octokit: class { rest = { git: octokit, repos: { get: vi.fn() } }; } }));
vi.mock("@/repository/repositoryBlobTransport", () => ({
  fetchRepositoryBlobBytes: vi.fn(async (input: { owner: string; repo: string; sha: string; kind: "text" | "binary"; meter: { add: (kind: "text" | "binary", size: number) => void }; signal?: AbortSignal }) => {
    const blob = await octokit.getBlob({ owner: input.owner, repo: input.repo, file_sha: input.sha, request: { signal: input.signal } });
    input.signal?.throwIfAborted();
    const bytes = Uint8Array.from(atob(blob.data.content), (character) => character.charCodeAt(0));
    input.meter.add(input.kind, bytes.byteLength);
    return bytes;
  }),
}));

import { localWorkspaceScope, resetLocalWorkspaceIdentityForTests } from "@/account/deviceIdentity";
import { recloneLocalWorkingCopy } from "@/repository/repositoryService";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { countLocalFiles, getLocalRepositoryById, listAllLocalFiles, listLocalRecoverySnapshots, putCleanLocalFile, putLocalRepository, writeLocalText } from "@/repository/localRepository";
import { RecoveryCancelledError, RecoveryRun, type RecoverySnapshot } from "@/repository/recoveryRun";
import { RepositoryError } from "@/repository/repositoryError";

const FILES = 400;
const target = { bookId: "book", owner: "owner", repo: "repo", branch: "main" };
const book = { id: "book", owner: "owner", repo: "repo", root: BOOK_ROOT } as never;
let identity = "";
let repoId = "";

beforeEach(async () => {
  localStorage.clear();
  resetLocalWorkspaceIdentityForTests();
  identity = localWorkspaceScope();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase("narrarium-local-repositories");
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});
afterEach(() => vi.clearAllMocks());

/** A copy of 400 files at GitHub's old head, of which 12 were changed on GitHub since, and one edited here (the two versions diverged). */
async function diverged() {
  const scope = captureRepositoryOperationScope();
  const meta = await putLocalRepository({ ...target, defaultBranch: "main", remoteHeadSha: "old-head", clonedAt: new Date().toISOString(), cloneComplete: true }, scope);
  repoId = meta.id;
  for (let index = 0; index < FILES; index += 1) await putCleanLocalFile({ repoId, path: `chapters/${String(index).padStart(3, "0")}.md`, kind: "text", text: `chapter ${index}\n`, baseSha: `blob-${index}`, size: 12 }, scope);
  await putCleanLocalFile({ repoId, path: "project.md", kind: "text", text: PROJECT_MD, baseSha: PROJECT_BLOB_SHA, size: PROJECT_MD.length }, scope);
  await writeLocalText(repoId, "chapters/001.md", "an edit made on this device\n", scope);
  const remote = [PROJECT_TREE_ENTRY, ...Array.from({ length: FILES }, (_, index) => ({ type: "blob", path: `chapters/${String(index).padStart(3, "0")}.md`, sha: index >= 100 && index < 112 ? `new-${index}` : `blob-${index}`, size: 12 }))];
  octokit.getRef.mockResolvedValue({ data: { object: { sha: "new-head" } } });
  octokit.getCommit.mockImplementation(async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: `tree-of-${commit_sha}` } } }));
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: remote } });
  return { meta, scope };
}

function makeRun() {
  const published: RecoverySnapshot[] = [];
  const run = new RecoveryRun({ kind: "github", publish: (snapshot) => published.push(snapshot), progressThrottleMs: 0 });
  return { run, published };
}

const reclone = (run: RecoveryRun) => run.execute((recovery) => recloneLocalWorkingCopy({ bookId: "book", book, token: "token", accountIdentity: identity, branch: "main", signal: recovery.signal, recovery }));

function blobAnswer(sha: string) { return { data: { encoding: "base64", content: btoa(sha === PROJECT_BLOB_SHA ? PROJECT_MD : `remote text of ${sha}\n`) } }; }

test("re-clones a 400-file copy: downloads only what differs, several at a time, tells every step, keeps the old copy as a safety copy", async () => {
  await diverged();
  let inFlight = 0;
  let peak = 0;
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return blobAnswer(file_sha);
  });
  const { run, published } = makeRun();
  const result = await reclone(run);

  // (project.md is in both copies and unchanged.) 12 files changed on GitHub and the edited one is downloaded again (its base is GitHub's own blob): 13 requests, not 400.
  expect(octokit.getBlob).toHaveBeenCalledTimes(13);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(6);
  expect(result.meta.remoteHeadSha).toBe("new-head");
  const files = await listAllLocalFiles(repoId);
  expect(files).toHaveLength(FILES + 1);
  expect(files.every((file) => file.status === "clean" && !file.committed)).toBe(true);
  expect(files.find((file) => file.path === "chapters/001.md")?.text).toBe("remote text of blob-1\n");
  expect(files.find((file) => file.path === "chapters/105.md")?.text).toBe("remote text of new-105\n");
  expect(await countLocalFiles(repoId)).toBe(FILES + 1);
  const safety = await listLocalRecoverySnapshots(repoId, identity);
  expect(safety).toHaveLength(1);
  expect(safety[0].files.find((file) => file.path === "chapters/001.md")?.text).toBe("an edit made on this device\n");

  const { view } = run.snapshot();
  expect(view.state).toBe("succeeded");
  expect(view.facts).toMatchObject({ localFiles: FILES + 1, remoteFiles: FILES + 1, unchangedFiles: FILES + 1 - 13 });
  expect(view.steps.find((step) => step.id === "transfer")).toMatchObject({ done: 13, total: 13 });
  const order = published.map((entry) => entry.view.steps.find((step) => step.status === "current")?.id).filter((id, index, all) => id && id !== all[index - 1]);
  expect(order).toEqual(["prepare", "list", "transfer", "replace", "verify"]);
  expect(view.pastPointOfNoReturn).toBe(true);
  expect(view.replaced).toBe(true);
});

test("a 500 on the 60th file fails the step, stops the other downloads, and leaves this device exactly as it was", async () => {
  await diverged();
  // Make every file different on GitHub so that all 400 have to be downloaded.
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [PROJECT_TREE_ENTRY, ...Array.from({ length: FILES }, (_, index) => ({ type: "blob", path: `chapters/${String(index).padStart(3, "0")}.md`, sha: `other-${index}`, size: 12 }))] } });
  let calls = 0;
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => {
    calls += 1;
    if (calls === 60) throw new RepositoryError("REPOSITORY_SERVICE_UNAVAILABLE", "service-unavailable", "read", 500);
    await new Promise((resolve) => setTimeout(resolve, 1));
    return blobAnswer(file_sha);
  });
  const before = await listAllLocalFiles(repoId);
  const headBefore = (await getLocalRepositoryById(repoId, identity))?.remoteHeadSha;
  const { run } = makeRun();
  await expect(reclone(run)).rejects.toMatchObject({ kind: "service-unavailable" });

  expect(calls).toBeLessThan(80);
  const after = await listAllLocalFiles(repoId);
  expect(after).toEqual(before);
  expect(after.find((file) => file.path === "chapters/001.md")).toMatchObject({ text: "an edit made on this device\n", status: "modified" });
  expect((await getLocalRepositoryById(repoId, identity))?.remoteHeadSha).toBe(headBefore);
  expect(await listLocalRecoverySnapshots(repoId, identity)).toEqual([]);
  const { view } = run.snapshot();
  expect(view.failure).toMatchObject({ code: "service-unavailable", stepId: "transfer", status: 500, safe: "unchanged" });
  expect(view.replaced).toBe(false);
});

test("a retry after the failure keeps the files already downloaded and asks GitHub only for the rest", async () => {
  await diverged();
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [PROJECT_TREE_ENTRY, ...Array.from({ length: 50 }, (_, index) => ({ type: "blob", path: `chapters/${String(index).padStart(3, "0")}.md`, sha: `other-${index}`, size: 12 }))] } });
  let failing = true;
  const asked: string[] = [];
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => {
    asked.push(file_sha);
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (failing && file_sha === "other-30") throw new RepositoryError("REPOSITORY_SERVICE_UNAVAILABLE", "service-unavailable", "read", 500);
    return blobAnswer(file_sha);
  });
  const { run } = makeRun();
  await expect(reclone(run)).rejects.toBeInstanceOf(RepositoryError);
  const firstAttempt = asked.length;
  failing = false;
  asked.length = 0;
  await reclone(run);
  expect(run.snapshot().view).toMatchObject({ state: "succeeded", attempt: 2 });
  expect(firstAttempt).toBeLessThan(50);
  // The second attempt downloads only what the first did not bring (at most the failed file and the ones not started).
  expect(asked.length).toBeLessThanOrEqual(50 - 30 + 6);
  expect(asked.length).toBeLessThan(50);
  expect(await countLocalFiles(repoId)).toBe(51);
});

test("a stop during the download changes nothing and is the person's, not a failure", async () => {
  await diverged();
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [PROJECT_TREE_ENTRY, ...Array.from({ length: FILES }, (_, index) => ({ type: "blob", path: `chapters/${String(index).padStart(3, "0")}.md`, sha: `other-${index}`, size: 12 }))] } });
  const { run } = makeRun();
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => {
    if (file_sha === "other-20") run.cancel();
    await new Promise((resolve) => setTimeout(resolve, 1));
    return blobAnswer(file_sha);
  });
  const before = await listAllLocalFiles(repoId);
  await expect(reclone(run)).rejects.toBeInstanceOf(RecoveryCancelledError);
  expect(await listAllLocalFiles(repoId)).toEqual(before);
  expect(await listLocalRecoverySnapshots(repoId, identity)).toEqual([]);
  expect(run.snapshot().view).toMatchObject({ state: "cancelled", replaced: false });
});

test("a safety copy that cannot be stored is said before anything is downloaded", async () => {
  const scope = captureRepositoryOperationScope();
  const meta = await putLocalRepository({ ...target, defaultBranch: "main", remoteHeadSha: "old-head", clonedAt: new Date().toISOString(), cloneComplete: true }, scope);
  repoId = meta.id;
  const big = "x".repeat(2 * 1024 * 1024);
  for (let index = 0; index < 33; index += 1) await putCleanLocalFile({ repoId, path: `big/${index}.md`, kind: "text", text: big, baseSha: `big-${index}`, size: big.length }, scope);
  await writeLocalText(repoId, "big/1.md", "y".repeat(big.length), scope);
  octokit.getRef.mockResolvedValue({ data: { object: { sha: "new-head" } } });
  octokit.getCommit.mockImplementation(async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: `tree-of-${commit_sha}` } } }));
  octokit.getTree.mockResolvedValue({ data: { truncated: false, tree: [{ type: "blob", path: "book.md", sha: "b", size: 3 }] } });
  const { run } = makeRun();
  await expect(reclone(run)).rejects.toMatchObject({ code: "safety-too-large" });
  expect(octokit.getBlob).not.toHaveBeenCalled();
  expect(octokit.getTree).not.toHaveBeenCalled();
  expect(run.snapshot().view.failure).toMatchObject({ code: "safety-too-large", stepId: "prepare", safe: "unchanged" });
}, 120_000);

test("a write that lands while the download runs is not discarded: nothing is replaced, it says the copy changed, and the retry reuses the download", async () => {
  const { scope } = await diverged();
  let once = true;
  octokit.getBlob.mockImplementation(async ({ file_sha }: { file_sha: string }) => {
    if (once) { once = false; await writeLocalText(repoId, "chapters/002.md", "written during the download\n", scope); }
    return blobAnswer(file_sha);
  });
  const { run } = makeRun();
  await expect(reclone(run)).rejects.toMatchObject({ code: "changed" });
  expect((await listAllLocalFiles(repoId)).find((file) => file.path === "chapters/002.md")).toMatchObject({ text: "written during the download\n", status: "modified" });
  expect(await listLocalRecoverySnapshots(repoId, identity)).toEqual([]);
  expect(run.snapshot().view.failure).toMatchObject({ code: "changed", safe: "unchanged" });
  octokit.getBlob.mockClear();
  await reclone(run);
  // Only the file written meanwhile is asked for: the 13 downloaded before are reused.
  expect(octokit.getBlob).toHaveBeenCalledTimes(1);
  const safety = await listLocalRecoverySnapshots(repoId, identity);
  expect(safety[0].files.find((file) => file.path === "chapters/002.md")?.text).toBe("written during the download\n");
});
