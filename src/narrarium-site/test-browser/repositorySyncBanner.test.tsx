import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import i18n from "@/i18n";
import { RepositorySyncBanner } from "@/components/layout/RepositorySyncBanner";
import { RepositorySyncConflictError } from "@/repository/repositoryService";
import { markRepositoryInSync, useRepositorySyncStore, type RepositorySyncRegistration } from "@/store/repositorySyncStore";
import { pillOfSyncState } from "@/components/layout/repositoryPill";
import { useRepositorySyncState } from "@/store/repositorySyncState";
import { useBranchSyncStore } from "@/branches/syncStore";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const target = { bookId: "book", owner: "octo", repo: "novel", branch: "main", accountIdentity: "device" };

const ready = (extra: Partial<RepositorySyncRegistration> = {}): RepositorySyncRegistration => ({ busy: false, sync: () => undefined, target, availability: "ready", localChanges: 0, statusError: false, ...extra });
const markDiverged = () => useBranchSyncStore.setState({ books: { book: { status: "done", failures: 0, branches: { main: { outcome: "diverged", at: Date.now() } } } } });
/** What the pill of the top bar says for the same state, drawn beside the banner. */
function PillProbe() {
  const state = useRepositorySyncState();
  return <span data-testid="pill">{pillOfSyncState(state, i18n.t.bind(i18n))?.label ?? "copy"}</span>;
}

afterEach(() => {
  cleanup();
  useRepositorySyncStore.setState({ current: null, conflict: null, operation: null, failure: null, divergenceCheck: null, nextSyncAt: null });
  useBranchSyncStore.setState({ books: {} });
});

test("shows a prominent disconnected GitHub warning with local changes and a 44px reconnect action", () => {
  useRepositorySyncStore.setState({
    current: { busy: false, sync: () => undefined, target, availability: "no-credential", localChanges: 2, statusError: false },
  });
  render(<MemoryRouter><RepositorySyncBanner /></MemoryRouter>);

  expect(screen.getByRole("alert")).toHaveTextContent(t("localFirst.disconnectedBannerNoCredential", { count: 2 }));
  const reconnect = screen.getByRole("link", { name: t("localFirst.connectGitHub") });
  expect(reconnect).toHaveAttribute("href", "/app/settings/github");
  expect(reconnect).toHaveClass("min-h-11");
});

test("keeps an unresolved conflict visible after its dialog is dismissed and offers to reopen it", () => {
  let opened = 0;
  window.addEventListener("narrarium:open-repository-conflicts", () => { opened += 1; }, { once: true });
  const error = new RepositorySyncConflictError([{
    path: "book.md", kind: "text", localContent: "local", remoteContent: "remote", localDeleted: false, remoteDeleted: false,
    localHash: "l", remoteSha: "r", localBaseSha: "b", localChanged: true,
  }]);
  useRepositorySyncStore.setState({ current: { busy: false, sync: () => undefined, target, availability: "ready", localChanges: 1, statusError: false }, conflict: { error, target } });
  render(<MemoryRouter><RepositorySyncBanner /></MemoryRouter>);

  expect(screen.getByRole("alert")).toHaveTextContent(t("repoStatus.conflictBanner", { count: 1 }));
  fireEvent.click(screen.getByRole("button", { name: t("repoStatus.openConflictResolver") }));
  expect(opened).toBe(1);
});

test("a diverged banner opens recovery choices directly with its repository target", () => {
  let detail: unknown;
  window.addEventListener("narrarium:open-repository-conflicts", (event) => { detail = (event as CustomEvent).detail; }, { once: true });
  useRepositorySyncStore.setState({ current: { busy: false, sync: () => { throw new Error("must not sync from this action"); }, target, availability: "no-credential", localChanges: 2, statusError: false } });
  useBranchSyncStore.setState({ books: { book: { status: "done", failures: 0, branches: { main: { outcome: "diverged", at: Date.now() } } } } });
  render(<MemoryRouter><RepositorySyncBanner /></MemoryRouter>);

  fireEvent.click(screen.getByRole("button", { name: t("repoStatus.checkAndFix") }));
  expect(detail).toEqual({ target });
});

test("a diverged book says so with one action, and says that the versions can be combined once GitHub was asked and no file conflicts", () => {
  useRepositorySyncStore.setState({ current: ready({ localChanges: 2 }) });
  markDiverged();
  render(<MemoryRouter><RepositorySyncBanner /><PillProbe /></MemoryRouter>);
  expect(screen.getByRole("alert")).toHaveTextContent(t("localFirst.divergedBanner"));
  expect(screen.getByRole("button", { name: t("repoStatus.checkAndFix") })).toHaveClass("min-h-11");
  expect(screen.getByTestId("pill")).toHaveTextContent(t("repoStatus.pill.diverged"));

  act(() => useRepositorySyncStore.setState({ divergenceCheck: { outcome: "mergeable", at: Date.now(), target } }));
  expect(screen.getByRole("alert")).toHaveTextContent(t("localFirst.divergedMergeableBanner"));
  expect(screen.getByRole("button", { name: t("repoStatus.combineAndSync") })).toBeInTheDocument();
});

test("the banner and the pill both go the moment a sync ends well: no stale «both changed» next to a clean pill", () => {
  useRepositorySyncStore.setState({ current: ready() });
  markDiverged();
  render(<MemoryRouter><RepositorySyncBanner /><PillProbe /></MemoryRouter>);
  expect(screen.getByRole("alert")).toBeInTheDocument();
  act(() => markRepositoryInSync(target));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByTestId("pill")).toHaveTextContent("copy");
});

test("a sync under way says its step in the banner and in the pill; a quiet automatic one with nothing waiting does not move the page", () => {
  useRepositorySyncStore.setState({ current: ready({ localChanges: 3 }), operation: { kind: "sync", reason: "manual", step: "publishing", startedAt: 1, id: 1, target } });
  render(<MemoryRouter><RepositorySyncBanner /><PillProbe /></MemoryRouter>);
  expect(screen.getByRole("status")).toHaveTextContent(t("localFirst.syncingBanner", { step: t("repoStatus.step.publishing") }));
  expect(screen.getByTestId("pill")).toHaveTextContent(t("repoStatus.pill.sync"));

  act(() => useRepositorySyncStore.setState({ current: ready({ localChanges: 0 }), operation: { kind: "sync", reason: "automatic", startedAt: 2, id: 2, target } }));
  expect(document.querySelector("[data-repository-sync-banner]")).toBeNull();
  expect(screen.getByTestId("pill")).toHaveTextContent(t("repoStatus.pill.sync"));
});

test("a failed sync says why in a sentence, that the changes are safe, and offers to try again and to recover", () => {
  let detail: unknown;
  window.addEventListener("narrarium:open-repository-conflicts", (event) => { detail = (event as CustomEvent).detail; }, { once: true });
  const sync = vi.fn(() => true);
  useRepositorySyncStore.setState({ current: ready({ localChanges: 1, sync }), failure: { message: "GitHub could not be reached.", at: Date.now(), target } });
  render(<MemoryRouter><RepositorySyncBanner /><PillProbe /></MemoryRouter>);
  expect(screen.getByRole("alert")).toHaveTextContent(t("localFirst.failedBanner", { reason: "GitHub could not be reached." }));
  expect(screen.getByTestId("pill")).toHaveTextContent(t("repoStatus.pill.failed"));
  fireEvent.click(screen.getByRole("button", { name: t("repoStatus.recoveryOptions") }));
  expect(detail).toEqual({ target });
  expect(screen.getByRole("button", { name: t("localFirst.retrySync") })).toHaveClass("min-h-11");
});

test("changes waiting say how many and when the next sync is, and Sync now is one click", () => {
  useRepositorySyncStore.setState({ current: ready({ localChanges: 1 }), nextSyncAt: Date.now() + 4 * 60_000 });
  render(<MemoryRouter><RepositorySyncBanner /></MemoryRouter>);
  const banner = document.querySelector("[data-repository-sync-banner='pending']")!;
  expect(banner).toHaveTextContent(`${t("localFirst.pendingChanges", { count: 1 })} · ${t("localFirst.pendingMinutes", { count: 4 })}`);
  expect(banner).toHaveTextContent("1 change waiting");
  expect(screen.getByRole("button", { name: t("repoStatus.sync") })).toHaveTextContent("Sync now");
});

test("the words of the banner exist in Italian", async () => {
  await i18n.changeLanguage("it");
  try {
    useRepositorySyncStore.setState({ current: ready({ localChanges: 2 }) });
    markDiverged();
    render(<MemoryRouter><RepositorySyncBanner /></MemoryRouter>);
    expect(screen.getByRole("alert")).toHaveTextContent("Sia GitHub sia questo dispositivo hanno modificato il libro");
    expect(screen.getByRole("button", { name: "Controlla e risolvi" })).toBeInTheDocument();
  } finally {
    await i18n.changeLanguage("en");
  }
});
