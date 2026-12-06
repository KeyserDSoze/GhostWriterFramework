import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, runStatePath, serializeOutlineBook, serializeOutlineChapter, type OutlineChapterEntry } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  runtime: null as unknown as { start: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// A loop for each chapter, from the list of editorial runs of the Studio: «All the chapters» starts one run for each chapter of the Synopsis, all written in the book first and handed to
// the autopilot once, in order; the list says that they were started together and which of them waits for its turn.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: outlineChapterPath(number), title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const ENTRIES = [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")];
const FILES = [
  { path: OUTLINE_BOOK_FILE, content: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }) },
  ...ENTRIES.map((item) => ({ path: outlineChapterPath(item.number), content: serializeOutlineChapter({ number: item.number, title: item.title, body: item.body, origin: "author" }) })),
];

function show(book: LocalFirstBook) {
  render(
    <MemoryRouter>
      <EditorialRunsSection book={book.book} branch={book.branch} entries={ENTRIES} chapters={[]} language="en" />
    </MemoryRouter>,
  );
}

const runItems = () => [...document.querySelectorAll<HTMLElement>("[data-editorial-run]")];
const runItem = (runId: string) => document.querySelector<HTMLElement>(`[data-editorial-run="${runId}"]`)!;
async function readRun(book: LocalFirstBook, runId: string): Promise<{ status: string; config: { preset: string; scope: { ref: string }; objective: string; rounds: { count: number } } }> {
  const file = await createBrowserBookStore(book.book, book.branch).read(runStatePath(runId));
  return JSON.parse(file!.content);
}

async function openLauncher() {
  await screen.findByText(t("editorialRuns.section.empty"));
  fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
  return screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
}

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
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
  useAutopilotStore.setState({ views: {}, server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("a loop for each chapter from the list of runs (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("starts one run for each chapter of the Synopsis: all written in the book with the same settings, the autopilot asked once to carry them out in order, and the list shows them", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    show(book);
    const dialog = await openLauncher();
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.all.label") }));
    fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.objective.label")), { target: { value: "Every chapter ends on a question." } });
    fireEvent.change(within(dialog).getByLabelText(t("editorialRuns.dialog.rounds.count")), { target: { value: "1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.startMany", { count: 3 }) }));

    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const [bookId, options] = mocks.runtime.start.mock.calls[0] as [string, { editorial: { runs: string[] } }];
    expect(bookId).toBe(book.book.id);
    const runIds = options.editorial.runs;
    expect(runIds).toHaveLength(3);
    expect(new Set(runIds).size).toBe(3);
    const saved = await Promise.all(runIds.map((runId) => readRun(book, runId)));
    // In the order of the chapters, each a loop of its own with what the author asked.
    expect(saved.map((run) => run.config.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3"]);
    for (const run of saved) expect(run).toMatchObject({ status: "queued", config: { preset: "chapter-design", objective: "Every chapter ends on a question.", rounds: { count: 1 } } });

    await waitFor(() => expect(screen.queryByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeNull());
    await waitFor(() => expect(runItems()).toHaveLength(3));
    expect(runItems().map((item) => item.dataset.editorialRun).sort()).toEqual([...runIds].sort());
    // What the section says is of all of them, not of one run.
    expect(await screen.findByText(t("editorialRuns.outcome.startedMany", { count: 3 }))).toBeInTheDocument();
    expect(screen.queryByText(t("editorialRuns.outcome.started"))).toBeNull();
  });

  it("starts the chapters ticked and no other, and a single one as one run with the usual words", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    show(book);
    const dialog = await openLauncher();
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.some.label") }));
    const list = within(dialog).getByRole("group", { name: t("editorialRuns.dialog.chapters.list.legend") });
    fireEvent.click(within(list).getByRole("checkbox", { name: t("editorialRuns.scopeLabel.chapter", { number: 3, title: "The Vault" }) }));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const runIds = (mocks.runtime.start.mock.calls[0][1] as { editorial: { runs: string[] } }).editorial.runs;
    expect(runIds).toHaveLength(1);
    expect((await readRun(book, runIds[0])).config.scope.ref).toBe("chapter:3");
    expect(await screen.findByText(t("editorialRuns.outcome.started"))).toBeInTheDocument();
  });

  it("says that the runs are saved but none was started when the autopilot refuses, and the list offers to continue each of them later", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    mocks.runtime.start.mockRejectedValueOnce(new Error("The autopilot is busy in another tab."));
    show(book);
    const dialog = await openLauncher();
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.all.label") }));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.startMany", { count: 3 }) }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialRuns.redo.createdNotStarted", { count: 3, error: "The autopilot is busy in another tab." }));
    expect(alert).toHaveTextContent(t("editorialRuns.redo.continueLater"));
    fireEvent.click(within(dialog).getAllByRole("button", { name: t("editorialRuns.dialog.close") }).find((button) => button.hasAttribute("data-editorial-close"))!);
    await waitFor(() => expect(runItems()).toHaveLength(3));
    for (const item of runItems()) expect(within(item).getByRole("button", { name: new RegExp(`^${t("editorialRuns.run.continue")}`) })).toBeEnabled();
  });

  it("says which run is carried out and which wait for their turn, in the order the autopilot has them", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    show(book);
    const dialog = await openLauncher();
    fireEvent.click(within(dialog).getByRole("radio", { name: t("editorialRuns.dialog.chapters.mode.all.label") }));
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.startMany", { count: 3 }) }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const runIds = (mocks.runtime.start.mock.calls[0][1] as { editorial: { runs: string[] } }).editorial.runs;
    await waitFor(() => expect(runItems()).toHaveLength(3));
    expect(document.querySelector("[data-editorial-waiting]")).toBeNull();

    // The autopilot goes on with the first and has the others queued.
    await act(async () => {
      useAutopilotStore.setState({ views: { [book.book.id]: { ...emptyView(book.book.id), snapshot: { running: true, state: { editorial: { runs: runIds, cursor: 0, done: [] } } } as never } } });
    });
    await waitFor(() => expect(runItem(runIds[1]).querySelector("[data-editorial-waiting]")).not.toBeNull());
    expect(runItem(runIds[0])).toHaveTextContent(t("editorialRuns.run.driving"));
    expect(runItem(runIds[0]).querySelector("[data-editorial-waiting]")).toBeNull();
    expect(runItem(runIds[1])).toHaveTextContent(t("editorialRuns.run.waiting", { position: 2, total: 3 }));
    expect(runItem(runIds[2])).toHaveTextContent(t("editorialRuns.run.waiting", { position: 3, total: 3 }));
  });
});
