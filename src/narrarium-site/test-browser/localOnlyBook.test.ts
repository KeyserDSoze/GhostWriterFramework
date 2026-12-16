import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { resetLocalWorkspaceIdentityForTests, localWorkspaceScope } from "@/account/deviceIdentity";
import { getExistingLocalBookStructure } from "@/repository/repositoryService";
import { createLocalOnlyBook } from "./helpers/localFirst";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { attachLocalRepositoryToGitHub, getLocalFile, getLocalRepository, writeLocalText } from "@/repository/localRepository";

describe("local-only books", () => {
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

  afterEach(() => localStorage.clear());

  it("creates and reopens a complete book without a GitHub identity or token", async () => {
    const created = await createLocalOnlyBook("Offline novel");
    const { book } = created;
    expect(created.meta.remoteKind).toBe("none");
    expect(created.structure.title).toBe(book.name);
    const scope = captureRepositoryOperationScope();
    const original = await getLocalFile(created.meta.id, "books/book_001/book.md", scope);
    await writeLocalText(created.meta.id, "books/book_001/book.md", `${original!.text}\nOffline edit\n`, scope);

    const reopened = await getExistingLocalBookStructure(book.id, "", "", book.activeBranch!, localWorkspaceScope(), { entry: book });
    expect(reopened?.meta.id).toBe(created.meta.id);
    expect((await getLocalFile(created.meta.id, "books/book_001/book.md", captureRepositoryOperationScope()))?.text).toContain("Offline edit");
  });

  it("attaches a remote target without replacing the local repository identity or files", async () => {
    const created = await createLocalOnlyBook("Attach later");
    const scope = captureRepositoryOperationScope();
    const attached = await attachLocalRepositoryToGitHub({ repoId: created.meta.id, scope, owner: "writer", repo: "attach-later", branch: "main", defaultBranch: "main", remoteHeadSha: "remote-head" });
    expect(attached.id).toBe(created.meta.id);
    expect(attached).toMatchObject({ remoteKind: "github", owner: "writer", repo: "attach-later", branch: "main" });
    expect((await getLocalRepository("writer", "attach-later", "main", scope))?.id).toBe(created.meta.id);
    expect((await getLocalFile(created.meta.id, "books/book_001/book.md", scope))?.text).toContain("Attach later");
  });
});
