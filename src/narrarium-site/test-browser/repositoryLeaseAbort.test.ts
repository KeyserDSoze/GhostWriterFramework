import "fake-indexeddb/auto";
import { beforeEach, expect, test, vi } from "vitest";

// A check of GitHub that has to wait for another operation on the same working copy (the batched sync, a push of another tab) never waits past the person's stop:
// the wait for the lease ends with the signal, the check never starts, and the operations queued behind it are not held up.

vi.mock("@octokit/rest", () => ({ Octokit: class { rest = { git: {}, repos: {} }; } }));

import { localWorkspaceScope, resetLocalWorkspaceIdentityForTests } from "@/account/deviceIdentity";
import { syncFullRepository, withRepositoryMutationLease, type RepositorySyncProgress } from "@/repository/repositoryService";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { putLocalRepository } from "@/repository/localRepository";

beforeEach(async () => {
  localStorage.clear();
  resetLocalWorkspaceIdentityForTests();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase("narrarium-local-repositories");
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});

async function copy() {
  const scope = captureRepositoryOperationScope();
  const target = { bookId: "book", owner: "owner", repo: "repo", branch: "main", accountIdentity: localWorkspaceScope() };
  const meta = await putLocalRepository({ ...target, defaultBranch: "main", remoteHeadSha: "head", clonedAt: new Date().toISOString(), cloneComplete: true }, scope);
  return { meta, target };
}

test("a lease wait ends with its signal, and the operation behind it still gets the lease", async () => {
  const { meta } = await copy();
  let finishHolder!: () => void;
  const holder = withRepositoryMutationLease(meta.id, () => new Promise<void>((resolve) => { finishHolder = resolve; }));
  await vi.waitFor(() => expect(finishHolder).toBeTypeOf("function"));

  const stop = new AbortController();
  const ran = vi.fn();
  const waiting = withRepositoryMutationLease(meta.id, async () => { ran(); }, stop.signal);
  const behind = withRepositoryMutationLease(meta.id, async () => "behind");
  stop.abort();

  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  expect(ran).not.toHaveBeenCalled();
  finishHolder();
  await holder;
  await expect(behind).resolves.toBe("behind");
});

test("a check of GitHub waiting for the working copy says it waits, and stops when asked", async () => {
  const { meta, target } = await copy();
  let finishHolder!: () => void;
  const holder = withRepositoryMutationLease(meta.id, () => new Promise<void>((resolve) => { finishHolder = resolve; }));
  await vi.waitFor(() => expect(finishHolder).toBeTypeOf("function"));
  const steps: RepositorySyncProgress[] = [];
  const stop = new AbortController();

  const check = syncFullRepository({ ...target, token: "token", preflightOnly: true, signal: stop.signal, onProgress: (progress) => steps.push(progress) });
  const ended = check.then(() => "finished", (error: unknown) => error);
  await vi.waitFor(() => expect(steps).toContainEqual({ step: "waiting" }), { timeout: 3000 });
  stop.abort();

  await expect(ended).resolves.toBeDefined();
  expect(await ended).not.toBe("finished");
  expect(steps.map((step) => step.step)).not.toContain("checking");
  finishHolder();
  await holder;
});
