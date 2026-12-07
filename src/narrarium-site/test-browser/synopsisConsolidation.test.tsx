import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutopilotState, outlineChapterPath, parseOutline, readConsolidationLedger, serializeOutlineBook, serializeOutlineChapter, writeSynopsisCandidate, type PlannedChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { openMenu, polyfillRadix } from "./helpers/radix";
import { expandEntry } from "./helpers/outlineRows";

// B03 (mandate 2 §5.2): the entries of the Synopsis are approved — consolidated — and reopened by hand, in Design: the state of each entry is said apart
// from the prose's, an approved entry is read-only until it is reopened, reopening keeps the baseline and never touches the locks, the freeze, the Scripts
// or the prose. The overview of the page says how many entries are approved and calls to the one next step (approve the ready entries after a confirmation that
// lists them, decide a draft, save); each row says ONE state and offers ONE action, and what holds an entry (a draft of the Synopsis that waits for a choice, unsaved
// changes, an empty entry) is said and holds it. A selection is approved or reopened in one confirmed batch that says what happened to each entry; the entries are
// filtered by state, from the overview or from the address.
// B02: the AI actions of an entry are a menu of their own, reached without selecting text, and saving never calls the AI.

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
import { accessibilityProblems } from "./helpers/a11y";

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

/** A draft of the Synopsis for the entry of a chapter, made on the entry as it is: it waits for the author's choice. */
async function draftFor(store: MemoryBookStore, number: number) {
  const outline = await parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))));
  const entry = outline.chapters.find((candidate) => candidate.number === number)!;
  await store.commit([writeSynopsisCandidate({ target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: new Date("2026-12-03T10:00:00.000Z"), title: entry.title, body: `${entry.body} Mira hesitates.` })], "a draft of the Synopsis");
}

function Page({ path = "/app/books/book-1/planning" }: { path?: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open(options: { draftOf?: number; staleDraftOf?: number; path?: string } = {}) {
  mocks.store = new MemoryBookStore(files());
  if (options.draftOf) await draftFor(mocks.store, options.draftOf);
  if (options.staleDraftOf) {
    // A draft the entry changed under: it can never be used, so it waits for nobody (the Studio says the chapter is decided).
    await draftFor(mocks.store, options.staleDraftOf);
    mocks.store.write(outlineChapterPath(options.staleDraftOf), serializeOutlineChapter({ number: options.staleDraftOf, title: "The Storm", body: "The author rewrote the storm.", frontmatter: { uid: "ch-222222222222" } }));
  }
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [{ slug: "001-arrival", title: "Arrival", paragraphs: [{}] }, { slug: "002-the-storm", title: "The Storm", paragraphs: [{}] }], readerPersonas: [], loadedBranch: "main" };
  render(<Page {...(options.path ? { path: options.path } : {})} />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(document.getElementById("outline-chapter-4") ?? document.querySelector("[data-outline-entry]")).not.toBeNull());
  // The states of the entries come with the records of Design: the rows say them once they are read.
  await waitFor(() => expect(facets()).toContain("toApprove"));
}

const entryOf = (number: number) => document.getElementById(`outline-chapter-${number}`) as HTMLElement;
const records = () => readConsolidationLedger(mocks.store.files.get(LEDGER), "design").value.records;
const recordOf = (ref: string) => records().find((record) => record.ref === ref);
const titleField = (number: number) => {
  expandEntry(number);
  return within(entryOf(number)).getByLabelText(t("outline.entry.title", { number })) as HTMLInputElement;
};
const results = () => document.querySelector<HTMLElement>("[data-consolidation-results]");
const overview = () => document.querySelector<HTMLElement>("[data-outline-overview]") as HTMLElement;
const next = (kind: string) => overview().querySelector<HTMLElement>(`[data-outline-next='${kind}']`);
const approvedCount = () => overview().querySelector("[data-outline-approved]");
const facets = () => [...overview().querySelectorAll("[data-outline-facet]")].map((facet) => facet.getAttribute("data-outline-facet"));
const chipOf = (number: number) => entryOf(number).querySelector("[data-outline-chip]")?.getAttribute("data-outline-chip");
const bar = () => screen.getByRole("group", { name: t("environments.consolidation.barLabel") });
const noBar = () => screen.queryByRole("group", { name: t("environments.consolidation.barLabel") });
const selectShown = () => fireEvent.click(screen.getByRole("button", { name: t("environments.consolidation.selectShown") }));
const outcomeOf = (number: number) => within(results()!).getByText(new RegExp(`^${t("environments.hub.chapter", { number })}\\b`)).closest("li")?.textContent ?? "";
const openBook = () => {
  const book = document.querySelector<HTMLElement>("[data-outline-book]") as HTMLElement;
  const toggle = within(book).getAllByRole("button")[0];
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  return book;
};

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

describe("the approval of the Synopsis, entry by entry (B03)", () => {
  it("says ONE state on each row, and everything else of the entry in words once it is opened, the prose apart from the design", async () => {
    await open();
    expect(chipOf(1)).toBe("notApproved");
    expect(chipOf(4)).toBe("empty");
    expect(within(entryOf(1)).getByText(t("outline.state.notApproved"))).toBeInTheDocument();
    expect(t("outline.status.approved")).toBe("Prose approved by the autopilot");
    expandEntry(1);
    expect(within(entryOf(1)).getByText(t("outline.status.approved")), "the autopilot closed the prose of chapter 1: that line is about the prose").toBeInTheDocument();
    expect(within(entryOf(1)).queryByText(t("outline.state.approved")), "and it is not the approval of the design").toBeNull();
    expect(entryOf(1).querySelector("[data-unit-phase='working']")).not.toBeNull();
    expect(within(entryOf(4)).queryByRole("button", { name: t("environments.consolidation.approveEntry", { number: 4 }) }), "an empty entry has nothing to approve: its state says so").toBeNull();
    expect(within(entryOf(4)).getByRole("button", { name: t("outline.entry.writeLabel", { number: 4 }) }), "its one action is to write it").toBeInTheDocument();
  });

  it("approves one entry by hand: the record and its baseline, the entry read-only, nothing else of the book written, and the focus on its «Reopen»", async () => {
    await open();
    const before = new Map(mocks.store.files);
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 1 }) }));
    await waitFor(() => expect(recordOf("chapter:ch-111111111111")?.status).toBe("consolidated"));
    await waitFor(() => expect(chipOf(1)).toBe("approved"));
    const reopen = within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.reopenEntry", { number: 1 }) });
    await waitFor(() => expect(document.activeElement).toBe(reopen));
    expect(titleField(1)).toHaveAttribute("readonly");
    expect(within(entryOf(1)).getByText(t("environments.consolidation.readOnly"))).toBeInTheDocument();
    expect(entryOf(1).querySelector("[data-outline-entry-notice]")).toHaveTextContent(t("environments.consolidation.outcome.consolidated"));
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path));
    expect(changed.sort()).toEqual(["editorial/consolidation/baselines/design/chapter_ch-111111111111.md", LEDGER]);
    // The overview says it too: one entry of four is approved.
    await waitFor(() => expect(approvedCount()).toHaveTextContent(t("outline.overview.approvedOf", { approved: "1", total: "4" })));
    expect(mocks.fetch, "no AI call").not.toHaveBeenCalled();
  });

  it("approves every ready entry from the overview, after a confirmation that lists them, and says what happened to each", async () => {
    await open();
    expect(approvedCount()).toHaveTextContent(t("outline.overview.approvedOf", { approved: "0", total: "4" }));
    expect(next("approve")).toHaveTextContent(t("outline.overview.next.approve", { count: 3 }));
    expect(facets()).toEqual(["all", "toApprove", "todo"]);
    expect(accessibilityProblems()).toEqual([]);

    const before = new Map(mocks.store.files);
    fireEvent.click(within(next("approve")!).getByRole("button", { name: t("environments.approval.approve", { count: 3 }) }));
    const dialog = await screen.findByRole("dialog", { name: t("environments.approval.confirm.title", { count: 3 }) });
    expect(within(dialog).getByText(t("environments.approval.confirm.body"))).toBeInTheDocument();
    expect([...dialog.querySelectorAll("[data-batch-entry]")].map((item) => item.getAttribute("data-batch-entry"))).toEqual(["1", "2", "3"]);
    expect(mocks.store.files, "nothing is written before the author confirms").toEqual(before);
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 3 }) }));

    await waitFor(() => expect(records().map((record) => [record.ref, record.status, record.via])).toEqual([
      ["chapter:ch-111111111111", "consolidated", "batch"],
      ["chapter:ch-222222222222", "consolidated", "batch"],
      ["chapter:3", "consolidated", "batch"],
    ]));
    const outcomes = await waitFor(() => {
      const section = results();
      expect(section).not.toBeNull();
      return section!;
    });
    expect(within(outcomes).getAllByRole("listitem").map((item) => item.getAttribute("data-consolidation-outcome"))).toEqual(["consolidated", "consolidated", "consolidated"]);
    await waitFor(() => expect(document.activeElement, "the focus goes to what happened to each entry").toBe(outcomes));
    await waitFor(() => expect(approvedCount()).toHaveTextContent(t("outline.overview.approvedOf", { approved: "3", total: "4" })));
    expect(next("done"), "nothing is left to approve: the next step is the Scripts").toHaveTextContent(t("outline.overview.next.done"));
    expect(overview().querySelector("[data-outline-approve-ready]")).toBeNull();
    expect(chipOf(2)).toBe("approved");
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path)).sort();
    expect(changed, "the ledger and a baseline of each entry: no entry, lock, freeze, Script or draft").toEqual([
      "editorial/consolidation/baselines/design/chapter_3.md",
      "editorial/consolidation/baselines/design/chapter_ch-111111111111.md",
      "editorial/consolidation/baselines/design/chapter_ch-222222222222.md",
      LEDGER,
    ]);
    expect(mocks.fetch, "no AI call").not.toHaveBeenCalled();
  });

  it("holds an entry whose draft of the Synopsis waits for a choice, and one with unsaved changes: the row offers the way out instead of a disabled button, and a batch skips them with the reason", async () => {
    await open({ draftOf: 2 });
    await waitFor(() => expect(next("decide")).toHaveTextContent(t("outline.overview.next.decide", { count: 1 })));
    expect(within(next("decide")!).getByRole("link", { name: t("environments.consolidation.openDrafts", { number: 2 }) })).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    // The row says it awaits a decision and offers that decision, not an approval that waits.
    expect(chipOf(2)).toBe("decide");
    expect(within(entryOf(2)).queryByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) })).toBeNull();
    expect(entryOf(2).querySelector("a[data-outline-action='decide']")).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    expandEntry(2);
    expect(entryOf(2).querySelector("[data-outline-approve-blocked='drafts']")).toHaveTextContent(t("environments.consolidation.blockedDrafts", { count: 1 }));

    // Chapter 3 changed and not saved: only what is saved is approved. Its action is to save it.
    fireEvent.change(titleField(3), { target: { value: "The Vault, by hand" } });
    await waitFor(() => expect(chipOf(3)).toBe("unsaved"));
    expect(next("unsaved")).toHaveTextContent(t("outline.overview.next.unsaved", { count: 1 }));
    expect(within(entryOf(3)).queryByRole("button", { name: t("environments.consolidation.approveEntry", { number: 3 }) })).toBeNull();

    // Collapsed, the row of an entry with unsaved changes offers its own Save; nothing else of it is lost by closing it.
    expandEntry(1);
    expect(entryOf(3).querySelector("[data-outline-action='save-row']")).not.toBeNull();
    selectShown();
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.approveSelected") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 4 }) }));
    await waitFor(() => expect(results()).not.toBeNull());
    expect(outcomeOf(1)).toContain(t("environments.consolidation.outcome.consolidated"));
    expect(outcomeOf(2)).toContain(t("environments.consolidation.outcome.skipped.held"));
    expect(outcomeOf(3)).toContain(t("environments.consolidation.outcome.skipped.held"));
    expect(records().map((record) => [record.ref, record.status])).toEqual([["chapter:ch-111111111111", "consolidated"]]);
    expect(mocks.store.files.get(outlineChapterPath(3)), "the unsaved change is not written").not.toContain("by hand");
  });

  it("never says a draft waits when none does: a draft the entry changed under leaves the approval offered", async () => {
    await open({ staleDraftOf: 2 });
    await waitFor(() => expect(next("approve")).toHaveTextContent(t("outline.overview.next.approve", { count: 3 })));
    expect(next("decide")).toBeNull();
    expect(entryOf(2).querySelector("[data-outline-approve-blocked]")).toBeNull();
    expect(within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) })).toBeEnabled();
    expect(chipOf(2)).toBe("notApproved");
  });

  it("says which chapters wait for a decision (a state to filter by) and links each to the Studio on that chapter, the first link on the first chapter that really waits", async () => {
    await open({ draftOf: 3 });
    await draftFor(mocks.store, 2);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(next("decide")).toHaveTextContent(t("outline.overview.next.decide", { count: 2 })));
    expect(within(next("decide")!).getByRole("link", { name: t("environments.consolidation.openDrafts", { number: 2 }) })).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    fireEvent.click(overview().querySelector<HTMLElement>("[data-outline-facet='decision']")!);
    await waitFor(() => expect([...document.querySelectorAll("[data-outline-entry]")].map((entry) => entry.getAttribute("data-outline-entry"))).toEqual(["2", "3"]));
    expect(entryOf(2).querySelector("a[data-outline-action='decide']")).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    expect(entryOf(3).querySelector("a[data-outline-action='decide']")).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=3#synopsis-drafts");
    // Opened, the entry names how many wait and links to that chapter.
    expandEntry(3);
    expect(entryOf(3).querySelector("[data-outline-approve-blocked='drafts']")).toHaveTextContent(t("environments.consolidation.blockedDrafts", { count: 1 }));
    // An entry with unsaved changes is said first: its state is «unsaved», and the overview calls to save before it says anything else.
    fireEvent.click(overview().querySelector<HTMLElement>("[data-outline-facet='all']")!);
    await waitFor(() => expect(entryOf(1)).not.toBeNull());
    fireEvent.change(titleField(1), { target: { value: "Arrival, by hand" } });
    await waitFor(() => expect(next("unsaved")).toHaveTextContent(t("outline.overview.next.unsaved", { count: 1 })));
    expect(chipOf(1)).toBe("unsaved");
  });

  it("reads the drafts again when the book changes under the page (the window back in focus): a draft written elsewhere holds the entry, and a decided one frees it, without reloading the page", async () => {
    await open();
    expect(next("decide")).toBeNull();
    const approve = () => within(entryOf(2)).queryByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) });
    expect(approve()).toBeEnabled();
    await draftFor(mocks.store, 2);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(approve()).toBeNull());
    expect(chipOf(2)).toBe("decide");
    expect(next("decide")).toHaveTextContent(t("outline.overview.next.decide", { count: 1 }));
    const path = [...mocks.store.files.keys()].find((file) => file.startsWith("editorial/candidates/synopsis/"))!;
    mocks.store.write(path, mocks.store.files.get(path)!.replace(/^status: .*$/m, "status: kept_current"));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(approve()).toBeEnabled());
    expect(next("decide")).toBeNull();
  });

  it("approves and reopens a selection in batches the author confirms, says what happened to each, and never touches the locks, the freeze, the Scripts or the drafts", async () => {
    await open();
    expect(noBar(), "with nothing selected there is no bar: the boxes of the rows and «Select the entries shown» are the way in").toBeNull();
    selectShown();
    expect(within(bar()).getByText(t("environments.consolidation.selection", { count: 4 }))).toBeInTheDocument();
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.approveSelected") }));
    let dialog = await screen.findByRole("dialog", { name: t("environments.approval.confirm.title", { count: 4 }) });
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 4 }) }));
    await waitFor(() => expect(results()).not.toBeNull());
    expect(outcomeOf(1)).toContain(t("environments.consolidation.outcome.consolidated"));
    expect(outcomeOf(3)).toContain(t("environments.consolidation.outcome.consolidated"));
    expect(outcomeOf(4)).toContain(t("environments.consolidation.outcome.skipped.empty"));
    await waitFor(() => expect(document.activeElement).toBe(results()));
    expect(records().map((record) => [record.ref, record.status, record.via])).toEqual([
      ["chapter:ch-111111111111", "consolidated", "batch"],
      ["chapter:ch-222222222222", "consolidated", "batch"],
      ["chapter:3", "consolidated", "batch"],
    ]);
    expect(noBar(), "a confirmed batch clears the selection, and the bar with it").toBeNull();

    const before = new Map(mocks.store.files);
    fireEvent.click(within(entryOf(2)).getByRole("checkbox", { name: t("environments.consolidation.select", { number: 2 }) }));
    fireEvent.click(within(entryOf(3)).getByRole("checkbox", { name: t("environments.consolidation.select", { number: 3 }) }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.reopenSelected") }));
    dialog = await screen.findByRole("dialog", { name: t("environments.approval.confirm.reopenTitle", { count: 2 }) });
    expect(within(dialog).getByText(t("environments.approval.confirm.reopenBody"))).toBeInTheDocument();
    expect(mocks.store.files, "nothing is written before the author confirms").toEqual(before);
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.reopen", { count: 2 }) }));
    await waitFor(() => expect(recordOf("chapter:ch-222222222222")?.status).toBe("reopened"));
    expect(recordOf("chapter:3")?.status).toBe("reopened");
    expect(recordOf("chapter:ch-111111111111")?.status, "the entry not selected stays consolidated").toBe("consolidated");
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path));
    expect(changed, "only the ledger: the locks, the freeze, the Scripts, the drafts and the baselines are as they were").toEqual([LEDGER]);
    expect(mocks.store.files.get(recordOf("chapter:ch-222222222222")!.baseline!.path), "the baseline is kept").toBe(before.get(outlineChapterPath(2)));
    await waitFor(() => expect(chipOf(2)).toBe("reopened"));
    expect(titleField(2)).not.toHaveAttribute("readonly");
    expect(within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntryAgain", { number: 2 }) })).toHaveTextContent(t("environments.consolidation.approveAgain"));
  }, 60_000);

  it("a batch the author cancels writes nothing", async () => {
    await open();
    selectShown();
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.approveSelected") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.store.files.has(LEDGER)).toBe(false);
  });

  it("filters the entries by their state with the states of the overview, from the page and from its address", async () => {
    await open();
    fireEvent.click(within(entryOf(3)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 3 }) }));
    await waitFor(() => expect(recordOf("chapter:3")?.status).toBe("consolidated"));
    await waitFor(() => expect(facets()).toEqual(["all", "toApprove", "consolidated", "todo"]));
    const facet = (value: string) => overview().querySelector<HTMLElement>(`[data-outline-facet='${value}']`)!;
    expect(facet("all")).toHaveAttribute("aria-pressed", "true");
    expect(facet("toApprove")).toHaveTextContent("2");
    fireEvent.click(facet("consolidated"));
    await waitFor(() => expect(entryOf(1)).toBeNull());
    expect(facet("consolidated")).toHaveAttribute("aria-pressed", "true");
    expect(entryOf(3)).not.toBeNull();
    fireEvent.click(facet("todo"));
    await waitFor(() => expect(entryOf(3)).toBeNull());
    expect(entryOf(4)).not.toBeNull();
    fireEvent.click(facet("toApprove"));
    await waitFor(() => expect([...document.querySelectorAll("[data-outline-entry]")].map((entry) => entry.getAttribute("data-outline-entry"))).toEqual(["1", "2"]));
  });

  it("opens filtered on the entries to approve when the address asks for it (the link of the Scripting and of the Studio)", async () => {
    await open({ path: "/app/books/book-1/planning?state=toApprove" });
    expect(overview().querySelector("[data-outline-facet='toApprove']")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect([...document.querySelectorAll("[data-outline-entry]")].map((entry) => entry.getAttribute("data-outline-entry"))).toEqual(["1", "2", "3"]));
  });
});

describe("the actions of an entry", () => {
  it("B02: offers Develop and Check in a menu of their own in the opened entry, without selecting text, from a button reached with the keyboard or a tap", async () => {
    await open();
    expandEntry(2);
    const trigger = within(entryOf(2)).getByRole("button", { name: t("outline.entry.aiActions", { number: 2 }) });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveTextContent(t("outline.entry.ai"));
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([t("outline.assist.develop"), t("outline.assist.check"), t("environments.regenerate.action")]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("outline.assist.develop") }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(t("outline.assist.developTitle", { number: 2 }));
  });

  it("keeps the moves, the inserts, the rounds with the room and the deletion in «More», so the row of an entry keeps to its state, its one action and this menu", async () => {
    await open();
    const group = within(entryOf(2)).getByRole("group", { name: t("outline.entry.actions", { number: 2 }) });
    expect(within(group).getAllByRole("button").map((button) => button.getAttribute("data-outline-action"))).toEqual(["approve", "more"]);
    const menu = openMenu(within(group).getByRole("button", { name: t("outline.entry.more", { number: 2 }) }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent?.replace(/Alt\+.$/, ""))).toEqual([
      t("outline.entry.moveUp"), t("outline.entry.moveDown"), t("outline.entry.insertBefore"), t("outline.entry.insertAfter"), t("outline.entry.editorialRun"), t("outline.entry.remove"),
    ]);
    expect(within(menu).getByRole("menuitem", { name: t("outline.entry.editorialRun") })).toHaveAttribute("href", expect.stringContaining("editorial=chapter-design&chapter=2"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("outline.entry.remove") }));
    expect(await screen.findByRole("alertdialog"), "a deletion is asked first").toHaveTextContent(t("outline.delete.title", { number: 2 }));
  });

  it("offers no move that goes nowhere: the first entry cannot go up and the last cannot go down", async () => {
    await open();
    const items = within(openMenu(within(entryOf(1)).getByRole("button", { name: t("outline.entry.more", { number: 1 }) }))).getAllByRole("menuitem").map((item) => item.getAttribute("data-outline-action"));
    expect(items).not.toContain("move-up");
    expect(items).toContain("move-down");
  });

  it("B05: «Regenerate with a prompt» is in the menu of the entry, on an approved entry too, and opens its dialog (no AI call until the author asks)", async () => {
    await open();
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 1 }) }));
    await waitFor(() => expect(chipOf(1)).toBe("approved"));
    expandEntry(1);
    await waitFor(() => expect(within(entryOf(1)).getByText(t("environments.consolidation.readOnly"))).toBeInTheDocument());
    const trigger = within(entryOf(1)).getByRole("button", { name: t("outline.entry.aiActions", { number: 1 }) });
    expect(trigger).not.toBeDisabled();
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    const develop = within(menu).getByRole("menuitem", { name: new RegExp(t("outline.assist.develop")) });
    expect(develop).toHaveAttribute("aria-disabled", "true");
    expect(develop, "a disabled item says why").toHaveTextContent(t("outline.entry.lockedReason"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("environments.regenerate.action") }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("environments.regenerate.consolidated"));
    expect(within(dialog).getByRole("button", { name: t("environments.regenerate.generate") })).toBeDisabled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("«Regenerate the idea with a prompt…» is beside the idea of the book it regenerates", async () => {
    await open();
    const book = openBook();
    fireEvent.click(within(book).getByRole("button", { name: t("outline.book.regenerate") }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("environments.regenerate.title", { label: t("outline.book.regenerateLabel") }));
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
