import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutopilotState, outlineChapterPath, readConsolidationLedger, serializeOutlineBook, serializeOutlineChapter, type PlannedChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// B03 (mandate 2 §5.2): the Synopsis is consolidated and reopened chapter by chapter, by hand, in Design: the state of each entry is said apart from the
// prose's, a consolidated entry is read-only until it is reopened, reopening keeps the baseline and never touches the locks, the freeze, the Scripts or the
// prose; a selection is consolidated or reopened in one batch that says what happened to each chapter; the entries can be filtered by state. B02: the AI
// actions of an entry are a menu of their own, reached without selecting text, and saving never calls the AI.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  reload: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: mocks.reload }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});

import i18n from "@/i18n";
import "@/i18n/outline";
import "@/i18n/environments";
import { OutlinePage } from "@/pages/OutlinePage";
import { useSaveStore } from "@/store/saveStore";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const LEDGER = "editorial/consolidation/design.yml";
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: The sea wall breaks in chapter 2.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [2]\n---\n";
const FROZEN = "---\ntype: chapter\nid: chapter:002-the-storm\nnumber: 2\ntitle: The Storm\nfrozen:\n  at: 2026-11-30T10:00:00.000Z\n  by: author\n  chapter: 0123456789abcdef\n  scenes: {}\n---\n\n# The Storm\n";

function files(): Record<string, string> {
  const state = createAutopilotState(new Date("2026-11-21T00:00:00.000Z"), { idea: "Glass" });
  state.plan = { chapters: [{ number: 1, title: "Arrival", slug: "001-arrival", summary: "", goal: "", pov: [], keyEvents: [], reveals: [], status: "done", scenes: [] } as PlannedChapter], approved: true, rounds: 0, revisionNotes: [], readerReactions: [], readersDone: true };
  return {
    "outline/book.md": serializeOutlineBook({ body: "A harbour built on glass." }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour.", frontmatter: { uid: "ch-111111111111" } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks.", frontmatter: { uid: "ch-222222222222" } }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The Vault", body: "The vault opens." }),
    [outlineChapterPath(4)]: serializeOutlineChapter({ number: 4, origin: "autopilot" }),
    "bible/decisions.md": DECISIONS,
    "chapters/002-the-storm/chapter.md": FROZEN,
    "scripts/002-the-storm/001-wall.md": "---\ntype: script\n---\n\n{scene}\n",
    "drafts/002-the-storm/001-wall.md": "---\ntype: paragraph-draft\n---\n\nDraft.\n",
    "autopilot/state.json": JSON.stringify(state),
  };
}

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/planning"]}>
      <Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open() {
  mocks.store = new MemoryBookStore(files());
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [{ slug: "001-arrival", title: "Arrival", paragraphs: [{}] }, { slug: "002-the-storm", title: "The Storm", paragraphs: [{}] }], readerPersonas: [], loadedBranch: "main" };
  render(<Page />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(document.getElementById("outline-chapter-4")).not.toBeNull());
  await waitFor(() => expect(within(entryOf(1)).getByText(t("environments.phase.design.working"))).toBeInTheDocument());
}

const entryOf = (number: number) => document.getElementById(`outline-chapter-${number}`) as HTMLElement;
const records = () => readConsolidationLedger(mocks.store.files.get(LEDGER), "design").value.records;
const recordOf = (ref: string) => records().find((record) => record.ref === ref);
const titleField = (number: number) => within(entryOf(number)).getByLabelText(t("outline.entry.title", { number })) as HTMLInputElement;
const results = () => document.querySelector<HTMLElement>("[data-consolidation-results]");

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  mocks.book = { ...BOOK };
  mocks.reload.mockClear();
  mocks.fetch.mockReset();
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  useSaveStore.setState({ current: null });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the consolidation of the Synopsis, chapter by chapter (B03)", () => {
  it("says each entry's state in Design apart from its prose's, and calls the prose chip what it is", async () => {
    await open();
    expect(within(entryOf(1)).getByText(t("environments.phase.design.working"))).toBeInTheDocument();
    expect(within(entryOf(4)).getByText(t("environments.phase.design.todo"))).toBeInTheDocument();
    expect(t("outline.status.approved")).toBe("Prose approved by the autopilot");
    expect(within(entryOf(1)).getByText(t("outline.status.approved")), "the autopilot closed the prose of chapter 1: that chip is about the prose").toBeInTheDocument();
    expect(within(entryOf(1)).queryByText(t("environments.phase.design.consolidated")), "and it is not the consolidation of the design").toBeNull();
  });

  it("consolidates one entry by hand: the record and its baseline, the entry read-only, nothing else of the book written", async () => {
    await open();
    const before = new Map(mocks.store.files);
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.consolidateEntry", { number: 1 }) }));
    await waitFor(() => expect(recordOf("chapter:ch-111111111111")?.status).toBe("consolidated"));
    await waitFor(() => expect(within(entryOf(1)).getByText(t("environments.phase.design.consolidated"))).toBeInTheDocument());
    expect(titleField(1)).toHaveAttribute("readonly");
    expect(within(entryOf(1)).getByText(t("environments.consolidation.readOnly"))).toBeInTheDocument();
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path));
    expect(changed.sort()).toEqual(["editorial/consolidation/baselines/design/chapter_ch-111111111111.md", LEDGER]);
    expect(mocks.fetch, "no AI call").not.toHaveBeenCalled();
  });

  it("consolidates a selection in one batch, says what happened to each chapter, and reopens some without touching the locks, the freeze, the Scripts or the drafts", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: t("environments.consolidation.selectShown") }));
    expect(screen.getByText(t("environments.consolidation.selection", { count: 4 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("environments.consolidation.consolidateSelected") }));
    await waitFor(() => expect(results()).not.toBeNull());
    const outcome = (number: number) => within(results()!).getByText(new RegExp(`^${t("environments.hub.chapter", { number })}\\b`)).closest("li")?.textContent ?? "";
    expect(outcome(1)).toContain(t("environments.consolidation.outcome.consolidated"));
    expect(outcome(3)).toContain(t("environments.consolidation.outcome.consolidated"));
    expect(outcome(4)).toContain(t("environments.consolidation.outcome.skipped.empty"));
    expect(records().map((record) => [record.ref, record.status, record.via])).toEqual([
      ["chapter:ch-111111111111", "consolidated", "batch"],
      ["chapter:ch-222222222222", "consolidated", "batch"],
      ["chapter:3", "consolidated", "batch"],
    ]);

    const before = new Map(mocks.store.files);
    fireEvent.click(screen.getByRole("button", { name: t("environments.consolidation.clear") }));
    fireEvent.click(within(entryOf(2)).getByRole("checkbox", { name: t("environments.consolidation.select", { number: 2 }) }));
    fireEvent.click(within(entryOf(3)).getByRole("checkbox", { name: t("environments.consolidation.select", { number: 3 }) }));
    fireEvent.click(screen.getByRole("button", { name: t("environments.consolidation.reopenSelected") }));
    await waitFor(() => expect(recordOf("chapter:ch-222222222222")?.status).toBe("reopened"));
    expect(recordOf("chapter:3")?.status).toBe("reopened");
    expect(recordOf("chapter:ch-111111111111")?.status, "the chapter not selected stays consolidated").toBe("consolidated");
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path));
    expect(changed, "only the ledger: the locks, the freeze, the Scripts, the drafts and the baselines are as they were").toEqual([LEDGER]);
    expect(mocks.store.files.get(recordOf("chapter:ch-222222222222")!.baseline!.path), "the baseline is kept").toBe(before.get(outlineChapterPath(2)));
    await waitFor(() => expect(within(entryOf(2)).getByText(t("environments.phase.design.reopened"))).toBeInTheDocument());
    expect(titleField(2)).not.toHaveAttribute("readonly");
  }, 60_000);

  it("filters the entries by their state", async () => {
    await open();
    fireEvent.click(within(entryOf(3)).getByRole("button", { name: t("environments.consolidation.consolidateEntry", { number: 3 }) }));
    await waitFor(() => expect(recordOf("chapter:3")?.status).toBe("consolidated"));
    fireEvent.change(screen.getByLabelText(t("environments.consolidation.filterLabel")), { target: { value: "consolidated" } });
    await waitFor(() => expect(entryOf(1)).toBeNull());
    expect(entryOf(3)).not.toBeNull();
    fireEvent.change(screen.getByLabelText(t("environments.consolidation.filterLabel")), { target: { value: "todo" } });
    await waitFor(() => expect(entryOf(3)).toBeNull());
    expect(entryOf(4)).not.toBeNull();
  });
});

describe("the AI of an entry is a menu of its own (B02)", () => {
  it("offers Develop and Check without selecting text, from a button reached with the keyboard or a tap", async () => {
    await open();
    const trigger = within(entryOf(2)).getByRole("button", { name: t("outline.entry.aiActions", { number: 2 }) });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([t("outline.assist.develop"), t("outline.assist.check"), t("environments.regenerate.action")]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("outline.assist.develop") }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(t("outline.assist.developTitle", { number: 2 }));
  });

  it("B05: «Regenerate with a prompt» is in the menu of the entry, on a consolidated entry too, and opens its dialog (no AI call until the author asks)", async () => {
    await open();
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.consolidateEntry", { number: 1 }) }));
    await waitFor(() => expect(within(entryOf(1)).getByText(t("environments.consolidation.readOnly"))).toBeInTheDocument());
    const trigger = within(entryOf(1)).getByRole("button", { name: t("outline.entry.aiActions", { number: 1 }) });
    expect(trigger).not.toBeDisabled();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: t("outline.assist.develop") })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("environments.regenerate.action") }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("environments.regenerate.consolidated"));
    expect(within(dialog).getByRole("button", { name: t("environments.regenerate.generate") })).toBeDisabled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("saves an entry written by hand with no AI call", async () => {
    await open();
    fireEvent.change(titleField(3), { target: { value: "The Vault, by hand" } });
    fireEvent.click(within(entryOf(3)).getByRole("button", { name: t("outline.entry.save", { number: 3 }) }));
    await waitFor(() => expect(mocks.store.files.get(outlineChapterPath(3))).toContain("The Vault, by hand"));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

vi.setConfig({ testTimeout: 60_000 });
