import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attachLocalBookToGitHub } from "@/repository/repositoryService";
import { browserProjectPorts, createProject } from "@/project/projectActions";
import { attachedProjectEntries } from "@/project/projectAttach";
import { getLocalRepository, listLocalFiles } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createFakeGitHub } from "./helpers/fakeGitHub";
import { resetLocalWorkspace } from "./helpers/localFirst";

// A project made on this device (the only way a new book is made) is published as ONE repository: whichever of its entries the author connects, the working copy
// is found under the project's id, and every entry of the project follows the repository (they share one working copy).

describe("publishing a local project to GitHub", () => {
  beforeEach(async () => {
    await resetLocalWorkspace();
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [] } });
  });

  async function localProject() {
    const created = await createProject(browserProjectPorts({ save: vi.fn(async () => true) }), { storage: "local-only", title: "Names", language: "en", saga: { title: "Names" }, books: [{ title: "Alessandro" }, { title: "Marta" }] });
    return created.entries;
  }

  it("finds the working copy from an entry that is not the owner of it, and publishes the folders of the project", async () => {
    const [, , marta] = await localProject();
    expect(marta.projectId).not.toBe(marta.id);
    const fake = createFakeGitHub();
    const attached = await attachLocalBookToGitHub({ book: marta, token: "never-used", owner: "", repo: "names", octokit: fake.octokit });
    const remote = fake.filesAt("ada", "names")!;
    expect(remote.has("project.md")).toBe(true);
    expect(remote.has("books/book_002/book.md")).toBe(true);
    expect(remote.has("sagas/saga_001/saga.md")).toBe(true);
    expect(remote.has("book.md")).toBe(false);
    expect(remote.has("books/book_001/book.md")).toBe(true);
    const meta = await getLocalRepository("ada", "names", "main", captureRepositoryOperationScope());
    expect(meta).toMatchObject({ bookId: marta.projectId, remoteKind: "github", remoteHeadSha: attached.remoteHeadSha });
    expect((await listLocalFiles(meta!.id)).every((file) => file.status === "clean")).toBe(true);
  });

  it("every entry of the project follows the repository, not only the one the author used", async () => {
    const entries = await localProject();
    const fake = createFakeGitHub();
    const attached = await attachLocalBookToGitHub({ book: entries[1], token: "never-used", owner: "", repo: "names", octokit: fake.octokit });
    const next = attachedProjectEntries(entries, entries[1], { owner: attached.owner, repo: attached.repo, branch: attached.branch });
    expect(next).toHaveLength(3);
    for (const entry of next) expect(entry).toMatchObject({ storageMode: "github", owner: "ada", repo: "names", activeBranch: "main" });
    expect(next.map((entry) => entry.root)).toEqual(entries.map((entry) => entry.root));
  });
});
