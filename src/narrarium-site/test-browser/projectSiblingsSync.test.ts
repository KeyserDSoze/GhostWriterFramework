import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  listByBook: vi.fn(),
  ensure: vi.fn(),
  autoSyncBranch: vi.fn(),
  existing: vi.fn(),
}));

vi.mock("@/repository/localRepository", async (original) => ({
  ...(await original<typeof import("@/repository/localRepository")>()),
  listLocalRepositoriesByBook: calls.listByBook,
  getLocalRepositoryStatusSnapshot: vi.fn(async () => ({ status: { dirty: 0, ahead: 0 } })),
}));
vi.mock("@/repository/repositoryService", async (original) => ({
  ...(await original<typeof import("@/repository/repositoryService")>()),
  ensureLocalBookStructure: calls.ensure,
  getExistingLocalBookStructure: calls.existing,
}));
vi.mock("@/repository/branchSync", () => ({ autoSyncBranch: calls.autoSyncBranch }));
vi.mock("@/branches/remoteBranches", () => ({
  listRemoteBranches: vi.fn(async () => ({ heads: new Map([["main", "head-1"]]), complete: true, rate: { remaining: 5000 } })),
  rememberRemoteHead: vi.fn(),
}));

import { runBookSyncCycle, refreshLoadedBranch, type AutoSyncHost } from "@/branches/autoSync";
import { AUTOPILOT_LOCK_PREFIX } from "@/branches/locks";
import { useBranchSyncStore } from "@/branches/syncStore";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

const entry = (id: string, extra: Partial<BookEntry>): BookEntry => ({ id, owner: "writer", repo: "saga", name: id, tokenIndex: null, bookToken: "ghp_x", addedAt: "2026-11-01T00:00:00.000Z", ...extra });
const owner = entry("owner-entry", { root: "books/book_001", bookUid: "bk-1" });
const sibling = entry("sibling-entry", { root: "books/book_002", bookUid: "bk-2", projectId: "owner-entry" });
const host = (held: string[] = []): AutoSyncHost => ({ now: () => Date.now(), heldLocks: async () => new Set(held), serverAutopilotRunning: () => false, branchUpdated: () => undefined });

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.setState({ accountIdentity: "workspace:test", accountGeneration: 0, settings: { ...DEFAULT_SETTINGS, books: [owner, sibling] } });
  useBranchSyncStore.setState({ books: {} });
  useBooksStore.setState({ structures: {}, workingBranches: {}, errors: {} });
  calls.listByBook.mockResolvedValue([{ id: "copy", owner: "writer", repo: "saga", branch: "main", cloneComplete: true, remoteHeadSha: "head-0" }]);
  calls.autoSyncBranch.mockResolvedValue({ outcome: "synced", remoteHeadSha: "head-1" });
});

describe("a book of a project that shares the working copy of another entry", () => {
  it("syncs the working copy under the id of its owner, not under its own", async () => {
    await runBookSyncCycle("sibling-entry", "manual", host());
    expect(calls.listByBook).toHaveBeenCalledWith("owner-entry", expect.anything());
    expect(calls.autoSyncBranch).toHaveBeenCalledWith(expect.objectContaining({ bookId: "owner-entry", repoId: "copy" }));
  });

  it("does not sync while the autopilot of another book of the same working copy runs", async () => {
    const state = await runBookSyncCycle("sibling-entry", "manual", host([`${AUTOPILOT_LOCK_PREFIX}owner-entry`]));
    expect(state.status).toBe("autopilot");
    expect(calls.autoSyncBranch).not.toHaveBeenCalled();
  });

  it("tells every book of the working copy that a pull brought files, not only the one that ran the cycle", async () => {
    calls.autoSyncBranch.mockResolvedValue({ outcome: "pulled", remoteHeadSha: "head-1", files: 2 });
    const told: string[] = [];
    await runBookSyncCycle("sibling-entry", "manual", { ...host(), branchUpdated: (id) => { told.push(id); } });
    expect(told.sort()).toEqual(["owner-entry", "sibling-entry"]);
  });

  it("reads the structure it refreshes from the owner's copy, through the entry's root", async () => {
    useBooksStore.setState({ structures: { "sibling-entry": { loadedBranch: "main" } as never } });
    calls.existing.mockResolvedValue({ structure: { loadedBranch: "main", title: "fresh" } });
    await refreshLoadedBranch("sibling-entry", "main");
    expect(calls.existing).toHaveBeenCalledWith("owner-entry", "writer", "saga", "main", expect.anything(), { entry: sibling });
  });
});
