import { afterEach, beforeEach, expect, test } from "vitest";
import i18n from "@/i18n";
import { pillOfCopy, pillOfSyncState } from "@/components/layout/repositoryPill";
import { RepositorySyncConflictError } from "@/repository/repositoryService";
import type { LocalRepoStatus, LocalRepositoryMeta } from "@/repository/localRepository";
import { useBranchSyncStore } from "@/branches/syncStore";
import { markRepositoryInSync, runRepositoryOperation, useRepositorySyncStore, type RepositorySyncRegistration } from "@/store/repositorySyncStore";
import { deriveRepositorySyncState, type RepositorySyncFacts } from "@/store/repositorySyncState";

// One derived state for the banner, the pill, its menu and the window of recovery: they cannot disagree because they read the same answer.

const t = i18n.t.bind(i18n);
const target = { bookId: "book", owner: "octo", repo: "novel", branch: "main", accountIdentity: "device" };
const other = { ...target, branch: "draft" };
const registration = (extra: Partial<RepositorySyncRegistration> = {}): RepositorySyncRegistration => ({ busy: false, sync: () => true, target, availability: "ready", localChanges: 0, statusError: false, ...extra });
const facts = (extra: Partial<RepositorySyncFacts> = {}): RepositorySyncFacts => ({ registration: registration(), conflict: null, operation: null, failure: null, divergenceCheck: null, nextSyncAt: null, branchOutcome: undefined, ...extra });
const conflictError = new RepositorySyncConflictError([{ path: "book.md", kind: "text", localContent: "a", remoteContent: "b", localDeleted: false, remoteDeleted: false, localHash: "l", remoteSha: "r", localBaseSha: "b", localChanged: true }]);
const operation = { kind: "sync" as const, reason: "manual" as const, startedAt: 1, id: 1, target };
const cleanCopy = () => pillOfCopy({ id: "r", cloneComplete: true, remoteStatus: "clean" } as LocalRepositoryMeta, { clean: 3, modified: 0, new: 0, deleted: 0, dirty: 0, ahead: 0 } as LocalRepoStatus, false, t);

beforeEach(() => {
  useRepositorySyncStore.setState({ current: null, conflict: null, operation: null, failure: null, divergenceCheck: null, nextSyncAt: null });
  useBranchSyncStore.setState({ books: {} });
});
afterEach(() => { useRepositorySyncStore.setState({ current: null, conflict: null, operation: null, failure: null, divergenceCheck: null }); });

test("nothing is said while no book is registered", () => {
  expect(deriveRepositorySyncState(facts({ registration: null }))).toBeNull();
});

test("the states, in the order of what matters: syncing, diverged, unreadable copy, failure, no GitHub, waiting, in sync", () => {
  expect(deriveRepositorySyncState(facts())).toEqual({ kind: "in-sync" });
  expect(deriveRepositorySyncState(facts({ registration: registration({ availability: "local" }) }))).toEqual({ kind: "device-only" });
  expect(deriveRepositorySyncState(facts({ registration: registration({ localChanges: 3 }), nextSyncAt: 99 }))).toEqual({ kind: "waiting", changes: 3, nextSyncAt: 99 });
  expect(deriveRepositorySyncState(facts({ registration: registration({ availability: "offline", localChanges: 2 }) }))).toEqual({ kind: "offline", changes: 2 });
  expect(deriveRepositorySyncState(facts({ registration: registration({ availability: "no-credential", localChanges: 2 }) }))).toEqual({ kind: "not-connected", changes: 2 });
  expect(deriveRepositorySyncState(facts({ failure: { message: "GitHub could not be reached.", at: 1, target } }))).toEqual({ kind: "failed", message: "GitHub could not be reached.", changes: 0 });
  expect(deriveRepositorySyncState(facts({ registration: registration({ statusError: true }), failure: { message: "x", at: 1, target } }))).toEqual({ kind: "needs-recovery" });
  expect(deriveRepositorySyncState(facts({ branchOutcome: "diverged", registration: registration({ statusError: true }) }))).toMatchObject({ kind: "diverged" });
  expect(deriveRepositorySyncState(facts({ branchOutcome: "diverged", operation }))).toMatchObject({ kind: "syncing" });
});

test("diverged says how many files conflict when GitHub was asked, and that the versions can be combined when the check found none", () => {
  expect(deriveRepositorySyncState(facts({ conflict: { error: conflictError, target } }))).toEqual({ kind: "diverged", files: 1, mergeable: false });
  expect(deriveRepositorySyncState(facts({ branchOutcome: "diverged" }))).toEqual({ kind: "diverged", files: null, mergeable: false });
  expect(deriveRepositorySyncState(facts({ branchOutcome: "diverged", divergenceCheck: { outcome: "mergeable", at: 1, target } }))).toEqual({ kind: "diverged", files: null, mergeable: true });
});

test("what was found for another branch or book is not said for this one", () => {
  expect(deriveRepositorySyncState(facts({ conflict: { error: conflictError, target: other }, operation: { ...operation, target: other }, failure: { message: "x", at: 1, target: other }, divergenceCheck: { outcome: "mergeable", at: 1, target: other } }))).toEqual({ kind: "in-sync" });
});

test("the pill never says Clean while the repository is diverged, failed, unreadable or at work; the banner and the pill read the same state", () => {
  expect(cleanCopy()).toMatchObject({ label: "Clean", tone: "clean" });
  const states = [
    deriveRepositorySyncState(facts({ branchOutcome: "diverged" })),
    deriveRepositorySyncState(facts({ conflict: { error: conflictError, target } })),
    deriveRepositorySyncState(facts({ failure: { message: "x", at: 1, target } })),
    deriveRepositorySyncState(facts({ registration: registration({ statusError: true }) })),
    deriveRepositorySyncState(facts({ operation })),
  ];
  for (const state of states) {
    const pill = pillOfSyncState(state, t);
    expect(pill, state?.kind).not.toBeNull();
    expect(pill!.tone).not.toBe("clean");
    expect(pill!.label).not.toBe("Clean");
  }
  // The states that only add to what the copy holds leave the pill of the copy.
  expect(pillOfSyncState(deriveRepositorySyncState(facts()), t)).toBeNull();
  expect(pillOfSyncState(deriveRepositorySyncState(facts({ registration: registration({ localChanges: 2 }) })), t)).toBeNull();
});

test("each operation has words for the pill, in English and Italian", async () => {
  for (const kind of ["sync", "check", "apply", "recover-github", "recover-local"] as const) {
    const pill = pillOfSyncState({ kind: "syncing", operation: { ...operation, kind }, changes: 0 }, t);
    expect(pill?.label, kind).not.toBe(`repoStatus.pill.${kind}`);
  }
  await i18n.changeLanguage("it");
  try {
    expect(pillOfSyncState({ kind: "syncing", operation, changes: 0 }, i18n.t.bind(i18n))?.label).toBe("Sincronizzo…");
    expect(pillOfSyncState({ kind: "diverged", files: null, mergeable: false }, i18n.t.bind(i18n))?.label).toBe("Serve attenzione");
  } finally {
    await i18n.changeLanguage("en");
  }
});

test("a sync of the working copy that a book of a project shares clears the state of that book's own entry too", () => {
  useBranchSyncStore.setState({ books: { book: { status: "done", failures: 0, branches: { main: { outcome: "diverged", at: 1 } } }, member: { status: "done", failures: 0, branches: { main: { outcome: "diverged", at: 1 } } } } });
  markRepositoryInSync(target, ["member"]);
  expect(useBranchSyncStore.getState().books.member.branches.main.outcome).toBe("synced");
  expect(useBranchSyncStore.getState().books.book.branches.main.outcome).toBe("synced");
});

test("an operation shows its steps to every surface and clears itself, whatever ends it", async () => {
  const seen: Array<string | undefined> = [];
  const unsubscribe = useRepositorySyncStore.subscribe((state) => seen.push(state.operation?.step ?? (state.operation ? "start" : "none")));
  await runRepositoryOperation({ kind: "sync", reason: "manual", target }, async (report) => { report({ step: "checking" }); report({ step: "publishing", done: 1, total: 4 }); });
  expect(useRepositorySyncStore.getState().operation).toBeNull();
  await expect(runRepositoryOperation({ kind: "check", target }, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(useRepositorySyncStore.getState().operation).toBeNull();
  unsubscribe();
  expect(seen).toEqual(["start", "checking", "publishing", "none", "start", "none"]);
});

test("a sync that ends well makes the repository whole everywhere at once: the conflict, the failure, the check and the branch's «diverged» go", () => {
  useRepositorySyncStore.setState({ conflict: { error: conflictError, target }, failure: { message: "x", at: 1, target }, divergenceCheck: { outcome: "conflicts", at: 1, target } });
  useBranchSyncStore.setState({ books: { book: { status: "done", failures: 0, branches: { main: { outcome: "diverged", at: 1 }, draft: { outcome: "diverged", at: 1 } } } } });
  markRepositoryInSync(target);
  const state = useRepositorySyncStore.getState();
  expect([state.conflict, state.failure, state.divergenceCheck]).toEqual([null, null, null]);
  expect(useBranchSyncStore.getState().books.book.branches.main.outcome).toBe("synced");
  // Another branch's own trouble stays: this sync did not touch it.
  expect(useBranchSyncStore.getState().books.book.branches.draft.outcome).toBe("diverged");
  expect(deriveRepositorySyncState(facts({ branchOutcome: useBranchSyncStore.getState().books.book.branches.main.outcome }))).toEqual({ kind: "in-sync" });
});
