import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_REPLY_CHECKPOINT_TYPE, AI_REPLY_CHECKPOINT_VERSION, CheckpointJournal, checkpointResponseOf, type AutopilotCheckpointInfo, type AutopilotStats } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as ReturnType<typeof import("./helpers/quickCommands").makeRuntime> }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useAutopilotStore } from "@/autopilot/store";
import { checkpointTime } from "@/autopilot/checkpointModel";
import { ErrorPanel } from "@/components/autopilot/ErrorPanel";
import { CheckpointLine } from "@/components/autopilot/live/CheckpointLine";
import { markLocalCommitsPushed, listUnpushedLocalCommits } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLinkedBookClone, resetLocalWorkspace } from "./helpers/localFirst";
import { LOCAL_BOOK, makeRuntime, seedBar, t } from "./helpers/quickCommands";
import { eventOf, ingest } from "./helpers/autopilotBand";

// What the run saved last and where it is (D13, B62): «on this device» and «synced to GitHub» are told apart, from the book's own local commits; the requests
// that may have been billed twice are said; a run that paused because no AI answered, or the storage failed, says why and resumes from where it stopped.

const AT = "2026-12-01T10:00:00.000Z";
const line = () => document.querySelector<HTMLElement>("[data-checkpoint]");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function withCheckpoint(bookId: string, checkpoint: AutopilotCheckpointInfo, stats: Partial<AutopilotStats> = {}) {
  useAutopilotStore.setState((store) => {
    const view = store.views[bookId];
    const summary = { ...view.snapshot!.summary!, checkpoint, stats: { ...view.snapshot!.summary!.stats, ...stats } };
    return { summaries: { ...store.summaries, [bookId]: summary }, views: { ...store.views, [bookId]: { ...view, snapshot: { ...view.snapshot!, summary } } } };
  });
}

beforeAll(async () => {
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.runtime = makeRuntime();
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [] });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the last checkpoint of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("a reply saved in this browser is on this device until a sync takes its local commit to GitHub (B62)", async () => {
    const linked = await createLinkedBookClone({ files: [{ path: "book.md", content: "---\ntype: book\ntitle: The Harbor\n---\n" }] });
    // The engine's journal saves a reply in the book's working copy: a local commit, not on GitHub yet.
    const store = createBrowserBookStore(linked.book, linked.branch);
    const journal = await CheckpointJournal.open({ store, folder: "autopilot/checkpoints/0123456789abcdef", namespace: linked.book.id });
    const request = { label: "editorial:provocateur:poet", capability: "provocateurs", system: "s", user: "u" };
    const id = await journal.identify(request);
    journal.record({ type: AI_REPLY_CHECKPOINT_TYPE, version: AI_REPLY_CHECKPOINT_VERSION, requestId: id.requestId, label: request.label, occurrence: id.occurrence, promptHash: id.promptHash, capability: request.capability, at: AT, response: checkpointResponseOf({ text: "", json: { ideas: [] }, cost: 0.01, currency: "USD" }) });
    await journal.settle();
    const revision = journal.last?.revision;
    expect(revision).toBeTruthy();
    expect((await listUnpushedLocalCommits(linked.meta.id)).map((commit) => commit.id)).toContain(revision);

    seedBar({ book: linked.book, status: "running", running: true });
    withCheckpoint(linked.book.id, { kind: "reply", at: AT, label: request.label, requestId: id.requestId, revision, replies: 1, reused: 2 });
    render(<CheckpointLine bookId={linked.book.id} />);
    await waitFor(() => expect(line()).toHaveAttribute("data-checkpoint-sync", "device"));
    expect(line()).toHaveTextContent(t("autopilot.checkpoint.title"));
    expect(within(line()!).getByText(t("autopilot.checkpoint.sync.device"))).toBeInTheDocument();
    expect(within(line()!).getByText(t("autopilot.checkpoint.reused", { count: 2 }))).toBeInTheDocument();

    // The sync pushes the local commits: the same checkpoint is on GitHub now, and the line says so once the page hears of the sync.
    await markLocalCommitsPushed(linked.meta.id, captureRepositoryOperationScope(), [revision!], "remote-head-2", {});
    act(() => useAutopilotStore.getState().patchView(linked.book.id, { sync: { kind: "published", at: new Date().toISOString(), message: "Published", uploaded: 1, downloaded: 0, conflicts: [] } as never }));
    await waitFor(() => expect(line()).toHaveAttribute("data-checkpoint-sync", "github"));
    expect(within(line()!).getByText(t("autopilot.checkpoint.sync.github"))).toBeInTheDocument();
  });

  it("each reply saved as it completes moves the line on, and the requests that may have been billed twice are said, never hidden", async () => {
    seedBar({ book: LOCAL_BOOK, status: "running", running: true });
    withCheckpoint(LOCAL_BOOK.id, { kind: "step", at: AT, label: "Writing scene 1 of chapter 2" }, { possibleDuplicateCalls: 2 });
    render(<CheckpointLine bookId={LOCAL_BOOK.id} />);
    expect(line()).toHaveAttribute("data-checkpoint-sync", "device-only");
    expect(line()).toHaveTextContent("Writing scene 1 of chapter 2");
    expect(screen.getByText(t("autopilot.checkpoint.duplicates", { count: 2 }))).toBeInTheDocument();
    await ingest(eventOf({ type: "checkpoint", activityId: "live-write", checkpoint: { kind: "reply", at: "2026-12-01T10:05:00.000Z", label: "autopilot:scene-summary:2.1", requestId: "req_0123456789abcdef", replies: 3 } }, 1, LOCAL_BOOK.id));
    expect(line()).toHaveTextContent(t("autopilot.checkpoint.reply", { time: checkpointTime("2026-12-01T10:05:00.000Z", new Date(), i18n.resolvedLanguage ?? language), count: 3 }));
    await ingest(eventOf({ type: "checkpoint", activityId: "live-write", checkpoint: { kind: "reply", at: "2026-12-01T10:06:00.000Z", label: "autopilot:write:2.2", requestId: "req_fedcba9876543210", replies: 3, unsaved: 1 } }, 2, LOCAL_BOOK.id));
    expect(line()).toHaveAttribute("data-checkpoint-sync", "unsaved");
    expect(line()).toHaveTextContent(t("autopilot.checkpoint.sync.unsaved", { count: 1 }));
  });

  it("a run that paused because no AI answered says why, keeps what it saved, and «Retry» resumes it (B57)", async () => {
    seedBar({ book: LOCAL_BOOK, status: "paused", statePatch: { message: "Paused: no AI integration answered after the retries and the fallbacks.", lastError: { message: "Every integration of the route failed.", at: AT, task: "editorial", errorKind: "provider", code: "aiExhausted" } } });
    render(<MemoryRouter><ErrorPanel bookId={LOCAL_BOOK.id} /></MemoryRouter>);
    const panel = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-autopilot-error]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(panel).toHaveAttribute("data-kind", "provider");
    expect(within(panel).getByText(t("autopilot.failure.kind.provider.title"))).toBeInTheDocument();
    expect(within(panel).getByText(t("autopilot.insight.aiExhausted"))).toHaveAttribute("data-error-paused", "aiExhausted");
    fireEvent.click(within(panel).getByRole("button", { name: new RegExp(`^${escaped(t("autopilot.failure.actions.retry"))}`) }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith(LOCAL_BOOK.id));
  });

  it("a run that paused because the book's storage failed says it in its own words", async () => {
    seedBar({ book: LOCAL_BOOK, status: "paused", statePatch: { lastError: { message: "QuotaExceededError: the working copy is full", at: AT, task: "write", errorKind: "persistence", code: "persistenceFailed" } } });
    render(<MemoryRouter><ErrorPanel bookId={LOCAL_BOOK.id} /></MemoryRouter>);
    const panel = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-autopilot-error]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(panel).toHaveAttribute("data-kind", "persistence");
    expect(within(panel).getByText(t("autopilot.failure.kind.persistence.title"))).toBeInTheDocument();
    expect(within(panel).getByText(t("autopilot.failure.kind.persistence.explain"))).toBeInTheDocument();
    expect(within(panel).getByText(t("autopilot.insight.persistenceFailed"))).toHaveAttribute("data-error-paused", "persistenceFailed");
  });
});
