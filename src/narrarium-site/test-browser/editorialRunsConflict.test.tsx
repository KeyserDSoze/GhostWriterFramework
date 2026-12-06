import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditorialRunState, resolveEditorialConfig, runStatePath, serializeEditorialRun, type BookStore, type ServerInfo } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  conflict: false,
  runtime: null as unknown as { start: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
// The working copy as it is, except that its next commit may find the file changed since it was read (another tab, the autopilot).
vi.mock("@/autopilot/browserStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/autopilot/browserStore")>();
  const { BookConflictError: Conflict } = await import("narrarium-engine");
  return {
    ...actual,
    createBrowserBookStore: (...args: Parameters<typeof actual.createBrowserBookStore>): BookStore => {
      const store = actual.createBrowserBookStore(...args);
      return {
        ...store,
        commit: async (changes, message) => {
          if (mocks.conflict) {
            mocks.conflict = false;
            throw new Conflict(`${changes[0]?.path} changed since it was read`);
          }
          return store.commit(changes, message);
        },
      };
    },
  };
});

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { SERVER_INFO } from "./helpers/fakeBookServer";

// What the Studio says when a run moved on while the author was looking at it (never written over: read it again), and when the personal server of the
// book cannot carry out editorial runs (the run is kept, to be continued later).

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const RUN = "run-ffffff666";

async function seedQueued(book: LocalFirstBook) {
  const { config } = resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The book" } }, runId: RUN, now: "2026-11-28T09:00:00.000Z", createdBy: "author" });
  await createBrowserBookStore(book.book, book.branch).commit([{ path: runStatePath(RUN), content: serializeEditorialRun(newEditorialRunState(config, "2026-11-28T09:00:00.000Z")), expectedHash: null }], "Editorial: fixture");
}

async function readStatus(book: LocalFirstBook): Promise<unknown> {
  const file = await createBrowserBookStore(book.book, book.branch).read(runStatePath(RUN));
  return file ? JSON.parse(file.content).status : null;
}

function show(book: LocalFirstBook) {
  render(<MemoryRouter><EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={[]} language="en" /></MemoryRouter>);
}

const runItem = () => document.querySelector<HTMLElement>(`[data-editorial-run="${RUN}"]`);

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.conflict = false;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  mocks.runtime = {
    start: vi.fn(async () => undefined),
    assertEditorialStartReady: vi.fn(async () => undefined),
    describeError: vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error))),
    refresh: vi.fn(async () => null),
  };
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState((state) => ({ views: {}, server: { ...state.server, info: null } }));
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("when a run cannot be changed or started (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("never writes over a run that changed meanwhile: it says so and offers to read it again", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedQueued(book);
    show(book);
    await waitFor(() => expect(runItem()).not.toBeNull());
    fireEvent.click(within(runItem()!).getByRole("button", { name: new RegExp(`^${t("editorialRuns.run.cancel")}`) }));
    mocks.conflict = true;
    fireEvent.click(within(runItem()!).getByRole("button", { name: t("editorialRuns.run.cancelConfirm") }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.errors.conflict"));
    expect(await readStatus(book)).toBe("queued");
    fireEvent.click(within(alert).getByRole("button", { name: t("editorialRuns.outcome.reload") }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(within(runItem()!).getByText(t("editorialRuns.status.queued"))).toBeInTheDocument();
  });

  it("asks nothing of the version of the personal server: a start the server refuses is said in its own words, and the run stays created, to continue later", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const onServer = { ...book, book: { ...book.book, autopilotHost: "server" as const } };
    useAutopilotStore.setState((state) => ({ server: { ...state.server, info: { ...SERVER_INFO, features: [] } as ServerInfo } }));
    const refusal = "The autopilot of this book is busy on the server.";
    mocks.runtime.start.mockRejectedValueOnce(Object.assign(new Error(refusal), { name: "ServerRequestError", code: "busy" }));
    show(onServer);
    fireEvent.click(await screen.findByRole("button", { name: t("editorialRuns.section.new") }));
    expect(document.querySelector("[data-editorial-server-without]")).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.synopsis.label") }));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.createdNotStarted", { error: refusal }));
    expect(alert).toHaveTextContent(t("editorialRuns.dialog.continueLater"));
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    const runId = (mocks.runtime.start.mock.calls[0][1] as { editorial: { runs: string[] } }).editorial.runs[0];
    await waitFor(() => expect(document.querySelector(`[data-editorial-run="${runId}"]`)).not.toBeNull());
  });

  it("a refusal coded as a missing feature is said in the runtime's words, as any other", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    await seedQueued(book);
    const words = "The server answered 501.";
    mocks.runtime.start.mockRejectedValueOnce(Object.assign(new Error(words), { name: "ServerRequestError", code: "feature_unavailable" }));
    show(book);
    await waitFor(() => expect(runItem()).not.toBeNull());
    fireEvent.click(within(runItem()!).getByRole("button", { name: new RegExp(`^${t("editorialRuns.run.continue")}`) }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(words);
  });
});
