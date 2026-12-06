import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test } from "vitest";
import i18n from "@/i18n";
import { RepositorySyncBanner } from "@/components/layout/RepositorySyncBanner";
import { RepositorySyncConflictError } from "@/repository/repositoryService";
import { useRepositorySyncStore } from "@/store/repositorySyncStore";
import { useBranchSyncStore } from "@/branches/syncStore";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const target = { bookId: "book", owner: "octo", repo: "novel", branch: "main", accountIdentity: "device" };

afterEach(() => {
  cleanup();
  useRepositorySyncStore.setState({ current: null, conflict: null });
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

  fireEvent.click(screen.getByRole("button", { name: t("repoStatus.recoveryChoices") }));
  expect(detail).toEqual({ target });
});
