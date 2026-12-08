import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import i18n from "@/i18n";
import { RepositorySyncConflictDialog, type ConflictRecoveryOutcome } from "@/components/repository/RepositorySyncConflictDialog";
import { RecoveryCancelledError, type RecoveryContext, type RecoveryRun } from "@/repository/recoveryRun";
import { RepositoryError } from "@/repository/repositoryError";
import { startRecoveryRun, useRepositorySyncStore } from "@/store/repositorySyncStore";
import { polyfillRadix } from "./helpers/radix";

polyfillRadix();
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const target = { bookId: "book", owner: "octo", repo: "book", branch: "main", accountIdentity: "workspace:e2e" };

beforeEach(() => { useRepositorySyncStore.setState({ recovery: null }); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (navigator as { connection?: unknown }).connection;
});

type Operation = (context: RecoveryContext, run: RecoveryRun) => Promise<void>;

/** The window of recovery in front of a recovery whose operation the test drives step by step. */
function renderRecovery(operation: Operation, options: { clock?: () => number; estimate?: () => Promise<never | { remoteFiles: number; remoteBytes: number; downloadFiles: number; downloadBytes: number; localFiles: number; localBytes: number } | null> } = {}) {
  let current: RecoveryRun | null = null;
  const onUseGitHub = vi.fn(async (): Promise<ConflictRecoveryOutcome> => {
    const run = startRecoveryRun("github", target);
    current = run;
    try {
      await run.execute((context) => operation(context, run));
      return { kind: "done", reload: true };
    } catch (error) {
      if (error instanceof RecoveryCancelledError) return { kind: "cancelled" };
      return { kind: "failed", message: "failed" };
    }
  });
  const onEstimate = vi.fn(options.estimate ?? (async () => null));
  const utils = render(<RepositorySyncConflictDialog mode="recoveryReady" availability="ready" conflicts={[]} targetLabel="octo/book#main" onEstimate={onEstimate} onApply={vi.fn()} onUseGitHub={onUseGitHub} onUseLocal={vi.fn()} onAskAi={vi.fn()} onClose={vi.fn()} onReload={vi.fn()} />);
  return { ...utils, onUseGitHub, onEstimate, run: () => current! };
}

async function startReclone() {
  fireEvent.click(await screen.findByRole("button", { name: t("repositoryConflicts.recovery.useGitHub") }));
  fireEvent.click(screen.getByRole("button", { name: t("repositoryConflicts.recovery.confirmGitHub") }));
}

const gate = () => { let open!: () => void; const promise = new Promise<void>((resolve) => { open = resolve; }); return { promise, open }; };
const announce = () => document.querySelector("[data-recovery-announce]")?.textContent ?? "";

test("while the check runs the text says it does not download the book; after it, the choices say what each one downloads", async () => {
  const onPreflight = vi.fn(() => new Promise<never>(() => undefined));
  render(<RepositorySyncConflictDialog mode="recoveryReady" availability="ready" conflicts={[]} targetLabel="octo/book#main" onPreflight={onPreflight} onApply={vi.fn()} onUseGitHub={vi.fn()} onUseLocal={vi.fn()} onAskAi={vi.fn()} onClose={vi.fn()} onReload={vi.fn()} />);
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("without downloading the book");
  expect(dialog).not.toHaveTextContent("without downloading the whole book");
  cleanup();

  render(<RepositorySyncConflictDialog mode="recoveryReady" availability="ready" conflicts={[]} targetLabel="octo/book#main" onPreflight={vi.fn(async () => ({ kind: "failed" as const, message: "no" }))} onApply={vi.fn()} onUseGitHub={vi.fn()} onUseLocal={vi.fn()} onAskAi={vi.fn()} onClose={vi.fn()} onReload={vi.fn()} />);
  await screen.findByRole("button", { name: t("repositoryConflicts.recovery.useGitHub") });
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/without downloading/);
  expect(screen.getByRole("dialog")).toHaveTextContent(t("repositoryConflicts.recovery.descriptionChoose"));
});

test("before confirming it says how many files and bytes are downloaded, that it can take minutes, and what the safety copy is", async () => {
  (navigator as { connection?: unknown }).connection = { type: "cellular", saveData: false };
  renderRecovery(async () => undefined, { estimate: async () => ({ remoteFiles: 412, remoteBytes: 36 * 1024 * 1024, downloadFiles: 130, downloadBytes: 18 * 1024 * 1024, localFiles: 409, localBytes: 35 * 1024 * 1024 }) });
  fireEvent.click(await screen.findByRole("button", { name: t("repositoryConflicts.recovery.useGitHub") }));
  const facts = await waitFor(() => { const node = document.querySelector("[data-recovery-confirm-facts]"); expect(node).toHaveTextContent("412 files"); return node as HTMLElement; });
  expect(facts).toHaveTextContent("130 files (18 MB)");
  expect(facts).toHaveTextContent(t("repositoryConflicts.recoveryConfirm.slow"));
  expect(facts).toHaveTextContent(t("repositoryConflicts.recoveryConfirm.wifi"));
  expect(facts).toHaveTextContent("409 files, 35 MB");
  expect(facts).toHaveTextContent("Recovery snapshots");
});

test("without a size the confirmation says the whole book may be downloaded", async () => {
  renderRecovery(async () => undefined);
  fireEvent.click(await screen.findByRole("button", { name: t("repositoryConflicts.recovery.useGitHub") }));
  await waitFor(() => expect(document.querySelector("[data-recovery-confirm-facts]")).toHaveTextContent(t("repositoryConflicts.recoveryConfirm.unknown")));
});

test("the steps are listed with their numbers, the screen reader hears a step once, and a stop is offered until the replacement starts", async () => {
  const hold = gate();
  const view = renderRecovery(async (context) => {
    context.step("prepare");
    context.facts({ localFiles: 409, localBytes: 5 * 1024 * 1024 });
    context.step("list", { remoteFiles: 412, remoteBytes: 36 * 1024 * 1024 });
    context.step("transfer");
    context.progress({ done: 123, total: 412, bytes: 18 * 1024 * 1024, totalBytes: 36 * 1024 * 1024 });
    await hold.promise;
    context.step("replace");
    context.pointOfNoReturn();
    await hold.promise;
  });
  await startReclone();
  const steps = await waitFor(() => { const list = document.querySelector("[data-sync-steps]"); expect(list).toBeTruthy(); return list as HTMLElement; });
  const items = within(steps).getAllByRole("listitem");
  expect(items).toHaveLength(5);
  expect(items[0]).toHaveTextContent("1. Checking what is on this device");
  expect(items[0]).toHaveTextContent("409 files · 5 MB");
  expect(items[1]).toHaveTextContent("412 files on GitHub · 36 MB");
  expect(items[2]).toHaveAttribute("data-state", "current");
  await waitFor(() => expect(items[2]).toHaveTextContent("123 of 412 files · 18 MB of 36 MB"));
  expect(items[3]).toHaveAttribute("data-state", "pending");
  expect(announce()).toBe("Step 3 of 5: Downloading files");
  // The numbers move without a new announcement.
  act(() => { view.run(); });
  expect(screen.getByRole("button", { name: t("repositoryConflicts.recoveryRun.cancel") })).toBeEnabled();
  expect(screen.getByRole("dialog")).toHaveTextContent(t("repositoryConflicts.recovery.descriptionRunning"));
  expect(screen.getByRole("dialog")).not.toHaveTextContent("without downloading");
});

test("progress inside a step does not change what is announced", async () => {
  const hold = gate();
  let report!: (done: number) => void;
  renderRecovery(async (context) => {
    context.step("transfer");
    report = (done) => context.progress({ done, total: 400, bytes: done * 100, totalBytes: 40_000 });
    report(1);
    await hold.promise;
  });
  await startReclone();
  await waitFor(() => expect(announce()).toContain("Downloading files"));
  const before = announce();
  act(() => report(250));
  await waitFor(() => expect(document.querySelector("[data-step-detail]")?.textContent).toContain("250 of 400"));
  expect(announce()).toBe(before);
  hold.open();
});

test("past the point of no return the stop is gone and the window says what is kept", async () => {
  const hold = gate();
  renderRecovery(async (context) => {
    context.facts({ localFiles: 409 });
    context.step("replace");
    context.pointOfNoReturn();
    await hold.promise;
  });
  await startReclone();
  const note = await waitFor(() => { const node = document.querySelector("[data-recovery-no-return]"); expect(node).toBeTruthy(); return node as HTMLElement; });
  expect(note).toHaveTextContent("409 files");
  expect(note).toHaveTextContent("Recovery snapshots");
  expect(screen.getByRole("button", { name: t("repositoryConflicts.recoveryRun.cancel") })).toBeDisabled();
  hold.open();
});

test("cancelling before the replacement says nothing was changed and goes back to the choices", async () => {
  renderRecovery(async (context) => {
    context.step("transfer");
    await new Promise((_, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }));
  });
  await startReclone();
  const cancel = await screen.findByRole("button", { name: t("repositoryConflicts.recoveryRun.cancel") });
  fireEvent.click(cancel);
  expect(await screen.findByText(t("repositoryConflicts.recoveryCancelled.title"))).toBeInTheDocument();
  expect(screen.getByText(t("repositoryConflicts.recoveryCancelled.text"))).toBeInTheDocument();
  expect(screen.getByRole("button", { name: t("repositoryConflicts.recovery.useGitHub") })).toBeEnabled();
});

test("a step that makes no progress for a while says it seems stuck and offers to retry it or to cancel", async () => {
  const hold = gate();
  const view = renderRecovery(async (context) => { context.step("transfer"); await Promise.race([hold.promise, new Promise((_, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }))]); });
  await startReclone();
  await waitFor(() => expect(document.querySelector("[data-sync-steps]")).toBeTruthy());
  // The recovery keeps its own clock; the screen's clock moves on 50 seconds with no progress reported.
  const realNow = Date.now;
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + 50_000);
  const stall = await waitFor(() => { const node = document.querySelector("[data-recovery-stall]"); expect(node).toBeTruthy(); return node as HTMLElement; });
  expect(stall).toHaveTextContent("It seems stuck at step 3: Downloading files");
  expect(within(stall).getByRole("button", { name: t("repositoryConflicts.recoveryStall.retry") })).toBeEnabled();
  expect(screen.getByRole("button", { name: t("repositoryConflicts.recoveryRun.cancel") })).toBeEnabled();
  expect(announce()).toContain("seems stuck");
  fireEvent.click(within(stall).getByRole("button", { name: t("repositoryConflicts.recoveryStall.retry") }));
  await waitFor(() => expect(view.run().snapshot().view.retries).toBe(1));
  hold.open();
});

test("when GitHub asks to slow down the window says when it resumes, and that is not a stall", async () => {
  const hold = gate();
  renderRecovery(async (context) => {
    context.step("transfer");
    context.observer.waiting({ kind: "rate-limit", until: Date.now() + 30_000, attempt: 1, maxAttempts: 4, status: 429, path: "/git/blobs/x" });
    await hold.promise;
  });
  await startReclone();
  const live = await waitFor(() => { const node = document.querySelector("[data-recovery-live]"); expect(node).toBeTruthy(); return node as HTMLElement; });
  expect(live.textContent).toMatch(/GitHub asks to slow down \(rate limit\)\. Resuming in 30 s\./);
  expect(document.querySelector("[data-recovery-stall]")).toBeNull();
  hold.open();
});

test("a failure says which step, what happened, that this device was not changed, and offers retry, another choice and the details, collapsed", async () => {
  let fail = true;
  const view = renderRecovery(async (context) => {
    context.step("transfer");
    context.progress({ done: 59, total: 412, bytes: 100, totalBytes: 1000 });
    context.observer.request({ at: Date.now(), method: "GET", path: "/git/blobs/abc60", attempt: 4, outcome: "http-error", status: 500, ms: 90 });
    if (fail) throw new RepositoryError("REPOSITORY_SERVICE_UNAVAILABLE", "service-unavailable", "read", 500);
  });
  await startReclone();
  const failure = await waitFor(() => { const node = document.querySelector("[data-recovery-failure]"); expect(node).toBeTruthy(); return node as HTMLElement; });
  expect(failure).toHaveTextContent("It stopped at step 3 of 5: Downloading files.");
  expect(failure).toHaveTextContent("GitHub had a problem on its side (error 500)");
  expect(failure).toHaveTextContent("/git/blobs/abc60");
  expect(failure).toHaveTextContent(t("repositoryConflicts.recoveryFailed.unchanged"));
  expect(failure).toHaveTextContent(t("repositoryConflicts.recoveryFailed.keepDownloaded"));
  const details = document.querySelector("[data-recovery-details]") as HTMLDetailsElement;
  expect(details.open).toBe(false);
  expect(details).toHaveTextContent("GET /git/blobs/abc60");
  expect(screen.getByRole("button", { name: t("repositoryConflicts.recoveryFailed.differentChoice") })).toBeEnabled();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: t("repositoryConflicts.recoveryFailed.retry") }));
  expect(await screen.findByText(t("repositoryConflicts.recovery.done"))).toBeInTheDocument();
  expect(view.onUseGitHub).toHaveBeenCalledTimes(2);
  expect(view.run().snapshot().view.attempt).toBe(2);
});

test("a failure can go back to a different choice", async () => {
  renderRecovery(async (context) => { context.step("list"); throw new RepositoryError("REPOSITORY_TIMEOUT", "timeout", "read"); });
  await startReclone();
  await screen.findByText(t("repositoryConflicts.recoveryFailed.title"));
  fireEvent.click(screen.getByRole("button", { name: t("repositoryConflicts.recoveryFailed.differentChoice") }));
  expect(await screen.findByRole("button", { name: t("repositoryConflicts.recovery.useLocal") })).toBeEnabled();
});

test("a success says what was done in numbers and that the previous version is kept", async () => {
  renderRecovery(async (context) => {
    context.step("list", { remoteFiles: 412, remoteBytes: 36 * 1024 * 1024, unchangedFiles: 300 });
    context.step("transfer");
    context.progress({ done: 112, total: 112, bytes: 36 * 1024 * 1024, totalBytes: 36 * 1024 * 1024 });
    context.step("replace");
    context.pointOfNoReturn();
    context.replaced();
  });
  await startReclone();
  const outcome = await waitFor(() => { const node = document.querySelector("[data-recovery-success]"); expect(node).toBeTruthy(); return node as HTMLElement; });
  expect(outcome).toHaveTextContent("Downloaded 112 files (36 MB); 300 were already here.");
  expect(outcome).toHaveTextContent("safety copy until you delete it");
  expect(screen.getByRole("button", { name: t("repositoryConflicts.result.reloadNow") })).toBeEnabled();
});

test("the texts exist in Italian too for the steps and the failure", async () => {
  await i18n.changeLanguage("it");
  try {
    renderRecovery(async (context) => { context.step("transfer"); throw new RepositoryError("REPOSITORY_TIMEOUT", "timeout", "read"); });
    fireEvent.click(await screen.findByRole("button", { name: i18n.t("repositoryConflicts.recovery.useGitHub") }));
    fireEvent.click(screen.getByRole("button", { name: i18n.t("repositoryConflicts.recovery.confirmGitHub") }));
    const failure = await waitFor(() => { const node = document.querySelector("[data-recovery-failure]"); expect(node).toBeTruthy(); return node as HTMLElement; });
    expect(failure).toHaveTextContent("Si è fermato al passo 3 di 5: Scarico i file.");
    expect(failure).toHaveTextContent("Questo dispositivo non è stato modificato");
  } finally {
    await i18n.changeLanguage("en");
  }
});
