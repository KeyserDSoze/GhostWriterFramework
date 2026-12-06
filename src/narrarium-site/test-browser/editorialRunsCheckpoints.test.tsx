import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditorialRunState, resolveEditorialConfig, runStatePath, serializeEditorialRun, stopRun, type EditorialRunRequest, type EditorialRunState } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ runtime: null as unknown as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The Studio and what a run does with the replies it saved (D12, D13, B63): a run that waits for an agent the AI could not reach is resumed, not
// continued as if nothing had happened; a cancellation of a run this tab's autopilot carries out goes to that autopilot, which stops its calls at once.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const T0 = "2026-12-01T09:00:00.000Z";
const WAITING = "run-ffffff666";
const QUEUED = "run-gggggg777";

function runState(runId: string, request: EditorialRunRequest): EditorialRunState {
  const { config, problems } = resolveEditorialConfig({ request, runId, now: T0, createdBy: "author" });
  if (problems.length) throw new Error(problems.join("; "));
  return newEditorialRunState(config, T0);
}

async function seed(book: LocalFirstBook) {
  const waiting = stopRun(runState(WAITING, { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" } }), "awaiting_agent", "agent_unavailable", "The run waits for devils-advocate: every integration of its route failed.", T0);
  const queued = runState(QUEUED, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The book" } });
  await createBrowserBookStore(book.book, book.branch).commit([waiting, queued].map((state) => ({ path: runStatePath(state.config.runId), content: serializeEditorialRun(state), expectedHash: null })), "Editorial: fixtures");
}

async function readRun(book: LocalFirstBook, runId: string): Promise<Record<string, unknown> | null> {
  const file = await createBrowserBookStore(book.book, book.branch).read(runStatePath(runId));
  return file ? JSON.parse(file.content) : null;
}

const runItem = (runId: string) => document.querySelector<HTMLElement>(`[data-editorial-run="${runId}"]`);
const action = (runId: string, label: string) => within(runItem(runId)!).queryByRole("button", { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });

function show(book: LocalFirstBook) {
  render(
    <MemoryRouter>
      <EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={[]} language="en" />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await resetLocalWorkspace();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  mocks.runtime = {
    start: vi.fn(async () => undefined),
    assertEditorialStartReady: vi.fn(async () => undefined),
    describeError: vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error))),
    refresh: vi.fn(async () => null),
    isRunningHere: vi.fn(() => false),
    cancelEditorialRun: vi.fn(async () => null),
  };
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {}, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the Studio and the saved replies of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("resumes a run that waits for an agent the AI could not reach, and asks the autopilot to go on from that participant", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book);
    show(book);
    await waitFor(() => expect(runItem(WAITING)).not.toBeNull());
    expect(within(runItem(WAITING)!).getByText(t("editorialRuns.status.awaiting_agent"))).toBeInTheDocument();
    expect(action(WAITING, t("editorialRuns.run.continue"))).toBeNull();
    fireEvent.click(action(WAITING, t("editorialRuns.run.resume"))!);
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith(book.book.id, { editorial: { runs: [WAITING] } }, { signal: expect.any(AbortSignal) }));
    const resumed = await readRun(book, WAITING);
    expect(resumed).toMatchObject({ status: "queued" });
    expect(resumed).not.toHaveProperty("stop");
  });

  it("hands the cancellation of a run this tab's autopilot carries out to that autopilot, which stops its calls at once (B63)", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book);
    mocks.runtime.isRunningHere.mockReturnValue(true);
    mocks.runtime.cancelEditorialRun.mockImplementation(async () => ({ ...(await readRun(book, QUEUED)), status: "cancelled" }));
    show(book);
    await waitFor(() => expect(runItem(QUEUED)).not.toBeNull());
    fireEvent.click(action(QUEUED, t("editorialRuns.run.cancel"))!);
    fireEvent.click(within(within(runItem(QUEUED)!).getByRole("group", { name: t("editorialRuns.run.cancelAsk") })).getByRole("button", { name: t("editorialRuns.run.cancelConfirm") }));
    await waitFor(() => expect(mocks.runtime.cancelEditorialRun).toHaveBeenCalledWith(book.book.id, QUEUED));
    expect(await screen.findByText(t("editorialRuns.outcome.cancelled"))).toBeInTheDocument();
    // The autopilot writes it: the page did not write a second cancellation beside it.
    expect(await readRun(book, QUEUED)).toMatchObject({ status: "queued" });
  });

  it("writes the cancellation in the book itself when no autopilot of this tab carries the run out", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seed(book);
    show(book);
    await waitFor(() => expect(runItem(QUEUED)).not.toBeNull());
    fireEvent.click(action(QUEUED, t("editorialRuns.run.cancel"))!);
    fireEvent.click(within(within(runItem(QUEUED)!).getByRole("group", { name: t("editorialRuns.run.cancelAsk") })).getByRole("button", { name: t("editorialRuns.run.cancelConfirm") }));
    await waitFor(async () => expect(await readRun(book, QUEUED)).toMatchObject({ status: "cancelled", stop: { code: "cancelled" } }));
    expect(mocks.runtime.cancelEditorialRun).not.toHaveBeenCalled();
  });
});
