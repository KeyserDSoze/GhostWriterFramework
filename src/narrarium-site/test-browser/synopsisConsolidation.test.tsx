import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutopilotState, outlineChapterPath, parseOutline, readConsolidationLedger, serializeOutlineBook, serializeOutlineChapter, writeSynopsisCandidate, type PlannedChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { openMenu, polyfillRadix } from "./helpers/radix";

// B03 (mandate 2 §5.2): the entries of the Synopsis are approved — consolidated — and reopened by hand, in Design: the state of each entry is said apart
// from the prose's, an approved entry is read-only until it is reopened, reopening keeps the baseline and never touches the locks, the freeze, the Scripts
// or the prose. The card «Approve the Synopsis entries» says what approving means and approves every entry that is ready, after a confirmation that lists
// them; what holds the others (a draft of the Synopsis that waits for a choice, unsaved changes, an empty entry) is said, and holds them. A selection is
// approved or reopened in one confirmed batch that says what happened to each entry; the entries are filtered by state, from the page or from its address.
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
  await waitFor(() => expect(card().querySelector("[data-design-approval-count]")).not.toBeNull());
}

const entryOf = (number: number) => document.getElementById(`outline-chapter-${number}`) as HTMLElement;
const records = () => readConsolidationLedger(mocks.store.files.get(LEDGER), "design").value.records;
const recordOf = (ref: string) => records().find((record) => record.ref === ref);
const titleField = (number: number) => within(entryOf(number)).getByLabelText(t("outline.entry.title", { number })) as HTMLInputElement;
const results = () => document.querySelector<HTMLElement>("[data-consolidation-results]");
const card = () => document.querySelector<HTMLElement>("[data-design-approval='synopsis']") as HTMLElement;
const reason = (key: string) => card().querySelector<HTMLElement>(`[data-design-approval-reason='${key}']`);
const bar = () => screen.getByRole("group", { name: t("environments.consolidation.barLabel") });
const outcomeOf = (number: number) => within(results()!).getByText(new RegExp(`^${t("environments.hub.chapter", { number })}\\b`)).closest("li")?.textContent ?? "";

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
  it("says each entry's state in Design apart from its prose's, and calls the prose chip what it is", async () => {
    await open();
    expect(within(entryOf(1)).getByText(t("environments.phase.design.working"))).toBeInTheDocument();
    expect(within(entryOf(4)).getByText(t("environments.phase.design.todo"))).toBeInTheDocument();
    expect(t("outline.status.approved")).toBe("Prose approved by the autopilot");
    expect(within(entryOf(1)).getByText(t("outline.status.approved")), "the autopilot closed the prose of chapter 1: that chip is about the prose").toBeInTheDocument();
    expect(within(entryOf(1)).queryByText(t("environments.phase.design.consolidated")), "and it is not the consolidation of the design").toBeNull();
    expect(within(entryOf(4)).queryByRole("button", { name: t("environments.consolidation.approveEntry", { number: 4 }) }), "an empty entry has nothing to approve: its state says so").toBeNull();
  });

  it("approves one entry by hand: the record and its baseline, the entry read-only, nothing else of the book written, and the focus on its «Reopen»", async () => {
    await open();
    const before = new Map(mocks.store.files);
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 1 }) }));
    await waitFor(() => expect(recordOf("chapter:ch-111111111111")?.status).toBe("consolidated"));
    await waitFor(() => expect(within(entryOf(1)).getByText(t("environments.phase.design.consolidated"))).toBeInTheDocument());
    expect(titleField(1)).toHaveAttribute("readonly");
    expect(within(entryOf(1)).getByText(t("environments.consolidation.readOnly"))).toBeInTheDocument();
    const reopen = within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.reopenEntry", { number: 1 }) });
    await waitFor(() => expect(document.activeElement).toBe(reopen));
    expect(entryOf(1).querySelector("[data-outline-entry-notice]")).toHaveTextContent(t("environments.consolidation.outcome.consolidated"));
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path));
    expect(changed.sort()).toEqual(["editorial/consolidation/baselines/design/chapter_ch-111111111111.md", LEDGER]);
    // The card says it too: one entry of four is consolidated.
    await waitFor(() => expect(card().querySelector("[data-design-approval-count]")).toHaveTextContent(t("environments.approval.count", { consolidated: 1, total: 4 })));
    expect(mocks.fetch, "no AI call").not.toHaveBeenCalled();
  });

  it("approves every ready entry from the card, after a confirmation that lists them, and says what happened to each", async () => {
    await open();
    expect(card()).toHaveTextContent(t("environments.approval.explain"));
    expect(card().querySelector("[data-design-approval-count]")).toHaveTextContent(t("environments.approval.count", { consolidated: 0, total: 4 }));
    expect(reason("ready")).toHaveTextContent(t("environments.approval.ready", { count: 3 }));
    expect(reason("empty")).toHaveTextContent(t("environments.approval.empty", { count: 1 }));
    expect(within(card()).queryByRole("link", { name: t("environments.approval.openSynopsis") }), "the Synopsis does not link to itself").toBeNull();
    expect(accessibilityProblems()).toEqual([]);

    const before = new Map(mocks.store.files);
    fireEvent.click(within(card()).getByRole("button", { name: t("environments.approval.approve", { count: 3 }) }));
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
      const section = card().querySelector<HTMLElement>("[data-consolidation-results]");
      expect(section).not.toBeNull();
      return section!;
    });
    expect(within(outcomes).getAllByRole("listitem").map((item) => item.getAttribute("data-consolidation-outcome"))).toEqual(["consolidated", "consolidated", "consolidated"]);
    await waitFor(() => expect(document.activeElement, "the focus goes to what happened to each entry").toBe(outcomes));
    await waitFor(() => expect(card().querySelector("[data-design-approval-count]")).toHaveTextContent(t("environments.approval.count", { consolidated: 3, total: 4 })));
    expect(reason("done")).toHaveTextContent(t("environments.approval.allDone"));
    expect(within(card()).queryByRole("button", { name: /^Approve/ }), "nothing is left to approve").toBeNull();
    expect(within(entryOf(2)).getByText(t("environments.phase.design.consolidated"))).toBeInTheDocument();
    const changed = [...mocks.store.files.keys()].filter((path) => mocks.store.files.get(path) !== before.get(path)).sort();
    expect(changed, "the ledger and a baseline of each entry: no entry, lock, freeze, Script or draft").toEqual([
      "editorial/consolidation/baselines/design/chapter_3.md",
      "editorial/consolidation/baselines/design/chapter_ch-111111111111.md",
      "editorial/consolidation/baselines/design/chapter_ch-222222222222.md",
      LEDGER,
    ]);
    expect(mocks.fetch, "no AI call").not.toHaveBeenCalled();
  });

  it("holds an entry whose draft of the Synopsis waits for a choice, and one with unsaved changes, and says why", async () => {
    await open({ draftOf: 2 });
    await waitFor(() => expect(reason("drafts")).toHaveTextContent(t("environments.approval.drafts", { count: 1 })));
    expect(within(reason("drafts")!).getByRole("link", { name: t("environments.approval.openFirst", { number: 2, count: 1 }) })).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    expect(reason("ready")).toHaveTextContent(t("environments.approval.ready", { count: 2 }));
    // The entry says it too: it awaits a decision, and its approval is off with the reason beside it.
    expect(within(entryOf(2)).getByText(t("environments.phase.design.decision"))).toBeInTheDocument();
    const held = within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) });
    expect(held).toBeDisabled();
    expect(document.getElementById(held.getAttribute("aria-describedby")!)).toHaveTextContent(t("environments.consolidation.blockedDrafts", { count: 1 }));

    // Chapter 3 changed and not saved: only what is saved is approved.
    fireEvent.change(titleField(3), { target: { value: "The Vault, by hand" } });
    await waitFor(() => expect(reason("unsaved")).toHaveTextContent(t("environments.approval.unsaved", { count: 1 })));
    expect(reason("ready")).toHaveTextContent(t("environments.approval.ready", { count: 1 }));
    const unsaved = within(entryOf(3)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 3 }) });
    expect(unsaved).toBeDisabled();
    expect(document.getElementById(unsaved.getAttribute("aria-describedby")!)).toHaveTextContent(t("environments.consolidation.blockedUnsaved"));

    fireEvent.click(within(card()).getByRole("button", { name: t("environments.approval.approve", { count: 1 }) }));
    const dialog = await screen.findByRole("dialog");
    expect([...dialog.querySelectorAll("[data-batch-entry]")].map((item) => item.getAttribute("data-batch-entry"))).toEqual(["1"]);
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 1 }) }));
    await waitFor(() => expect(records().map((record) => [record.ref, record.status])).toEqual([["chapter:ch-111111111111", "consolidated"]]));
    expect(mocks.store.files.get(outlineChapterPath(3)), "the unsaved change is not written").not.toContain("by hand");
  });

  it("never says a draft waits when none does: a draft the entry changed under leaves the approval enabled, and the card lists nothing held", async () => {
    await open({ staleDraftOf: 2 });
    await waitFor(() => expect(reason("ready")).toHaveTextContent(t("environments.approval.ready", { count: 3 })));
    expect(reason("drafts")).toBeNull();
    expect(entryOf(2).querySelector("[data-outline-approve-blocked]")).toBeNull();
    expect(within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) })).toBeEnabled();
    expect(within(entryOf(2)).queryByText(t("environments.phase.design.decision"))).toBeNull();
  });

  it("says which chapters are held and links each to the Studio on that chapter, the first link on the first chapter that really waits", async () => {
    await open({ draftOf: 3 });
    await draftFor(mocks.store, 2);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(reason("drafts")).toHaveTextContent(t("environments.approval.drafts", { count: 2 })));
    const held = reason("drafts")!;
    expect(within(held).getByRole("link", { name: t("environments.approval.openFirst", { number: 2, count: 2 }) })).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts");
    const which = held.querySelector<HTMLElement>("[data-design-approval-which='drafts']")!;
    const links = [...which.querySelectorAll<HTMLAnchorElement>("a[data-design-approval-chapter]")];
    expect(links.map((link) => [link.dataset.designApprovalChapter, link.getAttribute("href")])).toEqual([
      ["2", "/app/books/book-1/planning/studio?studioChapter=2#synopsis-drafts"],
      ["3", "/app/books/book-1/planning/studio?studioChapter=3#synopsis-drafts"],
    ]);
    expect(links[0]).toHaveTextContent("The Storm");
    expect(which).toHaveTextContent(t("environments.approval.draftsOf", { count: 1 }));
    // The entry's own line names how many wait and links to that chapter.
    expect(within(entryOf(3)).getByRole("link", { name: t("environments.consolidation.openDrafts", { number: 3 }) })).toHaveAttribute("href", "/app/books/book-1/planning/studio?studioChapter=3#synopsis-drafts");
    // Unsaved changes are listed with a link to the card of their chapter in the Synopsis.
    fireEvent.change(titleField(1), { target: { value: "Arrival, by hand" } });
    await waitFor(() => expect(reason("unsaved")).toHaveTextContent(t("environments.approval.unsaved", { count: 1 })));
    expect(reason("unsaved")!.querySelector("a[data-design-approval-chapter='1']")).toHaveAttribute("href", "/app/books/book-1/planning#outline-chapter-1");
  });

  it("reads the drafts again when the book changes under the page (the window back in focus): a draft written elsewhere holds the entry, and a decided one frees it, without reloading the page", async () => {
    await open();
    expect(reason("drafts")).toBeNull();
    const approve = () => within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 2 }) });
    expect(approve()).toBeEnabled();
    await draftFor(mocks.store, 2);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(approve()).toBeDisabled());
    expect(reason("drafts")).toHaveTextContent(t("environments.approval.drafts", { count: 1 }));
    const path = [...mocks.store.files.keys()].find((file) => file.startsWith("editorial/candidates/synopsis/"))!;
    mocks.store.write(path, mocks.store.files.get(path)!.replace(/^status: .*$/m, "status: kept_current"));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(approve()).toBeEnabled());
    expect(reason("drafts")).toBeNull();
  });

  it("approves and reopens a selection in batches the author confirms, says what happened to each, and never touches the locks, the freeze, the Scripts or the drafts", async () => {
    await open();
    expect(within(bar()).getByText(t("environments.consolidation.selectFirst")), "with nothing selected the bar says how to choose").toBeInTheDocument();
    expect(within(bar()).queryByRole("button", { name: t("environments.consolidation.approveSelected") })).toBeNull();
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.selectShown") }));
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
    expect(within(bar()).getByText(t("environments.consolidation.selectFirst")), "a confirmed batch clears the selection").toBeInTheDocument();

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
    await waitFor(() => expect(within(entryOf(2)).getByText(t("environments.phase.design.reopened"))).toBeInTheDocument());
    expect(titleField(2)).not.toHaveAttribute("readonly");
    expect(within(entryOf(2)).getByRole("button", { name: t("environments.consolidation.approveEntryAgain", { number: 2 }) })).toHaveTextContent(t("environments.consolidation.approveAgain"));
  }, 60_000);

  it("a batch the author cancels writes nothing", async () => {
    await open();
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.selectShown") }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("environments.consolidation.approveSelected") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.store.files.has(LEDGER)).toBe(false);
  });

  it("filters the entries by their state, from the page and from its address", async () => {
    await open();
    fireEvent.click(within(entryOf(3)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 3 }) }));
    await waitFor(() => expect(recordOf("chapter:3")?.status).toBe("consolidated"));
    const filter = screen.getByLabelText(t("environments.consolidation.filterLabel")) as HTMLSelectElement;
    expect([...filter.options].map((option) => option.value)).toEqual(["all", "toApprove", "decision", "consolidated", "modified", "reopened", "todo"]);
    fireEvent.change(filter, { target: { value: "consolidated" } });
    await waitFor(() => expect(entryOf(1)).toBeNull());
    expect(entryOf(3)).not.toBeNull();
    fireEvent.change(filter, { target: { value: "todo" } });
    await waitFor(() => expect(entryOf(3)).toBeNull());
    expect(entryOf(4)).not.toBeNull();
    fireEvent.change(filter, { target: { value: "toApprove" } });
    await waitFor(() => expect([...document.querySelectorAll("[data-outline-entry]")].map((entry) => entry.getAttribute("data-outline-entry"))).toEqual(["1", "2"]));
  });

  it("opens filtered on the entries to approve when the address asks for it (the link of the Scripting and of the Studio)", async () => {
    await open({ path: "/app/books/book-1/planning?state=toApprove" });
    expect(screen.getByLabelText(t("environments.consolidation.filterLabel"))).toHaveValue("toApprove");
    await waitFor(() => expect([...document.querySelectorAll("[data-outline-entry]")].map((entry) => entry.getAttribute("data-outline-entry"))).toEqual(["1", "2", "3"]));
  });
});

describe("the actions of an entry", () => {
  it("B02: offers Develop and Check in a menu of their own, without selecting text, from a button reached with the keyboard or a tap", async () => {
    await open();
    const trigger = within(entryOf(2)).getByRole("button", { name: t("outline.entry.aiActions", { number: 2 }) });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveTextContent(t("outline.entry.ai"));
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([t("outline.assist.develop"), t("outline.assist.check"), t("environments.regenerate.action")]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("outline.assist.develop") }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(t("outline.assist.developTitle", { number: 2 }));
  });

  it("keeps the moves, the inserts, the rounds with the room and the deletion in «More», so the row of an entry keeps to what is used most", async () => {
    await open();
    const group = within(entryOf(2)).getByRole("group", { name: t("outline.entry.actions", { number: 2 }) });
    expect(within(group).getAllByRole("button").map((button) => button.getAttribute("data-outline-action"))).toEqual(["approve", "ai", "more"]);
    const menu = openMenu(within(group).getByRole("button", { name: t("outline.entry.more", { number: 2 }) }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent?.replace(/Alt\+.$/, ""))).toEqual([
      t("outline.entry.moveUp"), t("outline.entry.moveDown"), t("outline.entry.insertBefore"), t("outline.entry.insertAfter"), t("outline.entry.editorialRun"), t("outline.entry.remove"),
    ]);
    expect(within(menu).getByRole("menuitem", { name: t("outline.entry.editorialRun") })).toHaveAttribute("href", expect.stringContaining("editorial=chapter-design&chapter=2"));
    fireEvent.click(within(menu).getByRole("menuitem", { name: t("outline.entry.remove") }));
    expect(await screen.findByRole("alertdialog"), "a deletion is asked first").toHaveTextContent(t("outline.delete.title", { number: 2 }));
  });

  it("B05: «Regenerate with a prompt» is in the menu of the entry, on an approved entry too, and opens its dialog (no AI call until the author asks)", async () => {
    await open();
    fireEvent.click(within(entryOf(1)).getByRole("button", { name: t("environments.consolidation.approveEntry", { number: 1 }) }));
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

  it("«Regenerate the idea with a prompt…» is beside the idea of the book it regenerates", async () => {
    await open();
    const book = screen.getByRole("region", { name: t("outline.book.title") });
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
