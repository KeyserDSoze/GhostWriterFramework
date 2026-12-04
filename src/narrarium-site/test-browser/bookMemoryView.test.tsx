import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOOK_MEMORY_FILE,
  BOOK_MEMORY_LOG_FILE,
  appendMemoryLog,
  applyMemoryPatch,
  emptyBookMemory,
  emptyMemoryLog,
  memorySecretRule,
  readBookMemory,
  readMemoryLog,
  serializeBookMemory,
  serializeMemoryLog,
  type AiPort,
  type BookMemory,
} from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ ai: null as null | { complete: (request: unknown) => Promise<unknown>; calls: Array<{ label: string }> } }));
// The AI of the page is the shared client; here it is a fake that answers the patch of the memory and counts what was asked.
vi.mock("@/autopilot/browserAi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/autopilot/browserAi")>();
  return { ...actual, createBrowserAi: (): AiPort => ({ complete: (request) => mocks.ai!.complete(request) as ReturnType<AiPort["complete"]> }) };
});

import i18n from "@/i18n";
import "@/i18n/bookMemory";
import { BookMemoryView } from "@/components/bookMemory/BookMemoryView";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { accessibilityProblems } from "./helpers/a11y";

// The book memory page: the state of the facts of the book by section, each entry with its sources; the author edits, pins, excludes and adds; the budget
// (this month, the limits, how far behind a limit left it); the log with costs; the rebuild from scratch after an estimate. Every write is the engine's.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date();
const RULES = [memorySecretRule({ slug: "the-wreck", title: "The Wreck Was Staged", truth: "Orrin sank the freighter himself", revealIn: 6 })];
const REGISTER = "/app/books/book-1/planning/memory";
const SUMMARY = "---\ntype: resume\n---\n\n# Chapter Summary\n\nMira returns to the harbor and learns that Orrin keeps the lighthouse key.\n";

function memoryOf(extra: Partial<BookMemory> = {}): BookMemory {
  const { memory } = applyMemoryPatch(emptyBookMemory(), [
    { op: "add", section: "premise", text: "A glassmaker's daughter reads the tide.", refs: ["book"] },
    { op: "add", section: "characters", text: "Mira is back in the harbor, wary of Orrin.", refs: ["chapter:1"] },
    { op: "add", section: "threads", text: "Whose ledger did Mira find?", refs: ["chapter:2"], tier: "extended" },
    { op: "add", section: "facts", text: "Orrin sank the freighter himself.", refs: ["chapter:2", "secret:the-wreck"], secret: "the-wreck" },
    { op: "add", section: "decisions", text: "The book ends in the harbor.", refs: ["decision:d-001"] },
  ], { now: NOW, secrets: RULES, lastChapter: 2 });
  return { ...memory, covered: 2, ...extra };
}

function logOf(cost = 0.0123) {
  return appendMemoryLog(emptyMemoryLog(), { at: NOW.toISOString(), event: { kind: "chapter-approved", ref: "2" }, mode: "patch", summary: "Chapter 2 read.", added: ["m-001", "m-002"], modified: ["m-003"], removed: [], rejected: 1, cost, currency: "USD", costKnown: true, proposal: "cand-abc" });
}

async function seeded(memory: BookMemory = memoryOf(), log = logOf(), files: Array<{ path: string; content: string }> = []): Promise<LocalFirstBook> {
  return createLocalOnlyBook("The Glass Harbor", [
    { path: BOOK_MEMORY_FILE, content: serializeBookMemory(memory, "en") },
    { path: BOOK_MEMORY_LOG_FILE, content: serializeMemoryLog(log) },
    { path: "resumes/chapters/001-the-arrival.md", content: SUMMARY },
    ...files,
  ]);
}

const read = async (book: LocalFirstBook, path: string) => (await createBrowserBookStore(book.book, book.branch).read(path))?.content ?? null;
const memoryNow = async (book: LocalFirstBook) => readBookMemory(await read(book, BOOK_MEMORY_FILE)).memory;
const show = (book: LocalFirstBook) => render(<MemoryRouter><BookMemoryView book={book.book} branch={book.branch} language="en" registerHref={REGISTER} /></MemoryRouter>);
const entryOf = async (text: string): Promise<HTMLElement> => (await screen.findByText(text)).closest("li") as HTMLElement;
const sectionOf = (name: string): HTMLElement => screen.getByRole("heading", { level: 2, name }).closest("section") as HTMLElement;
const patchAi = (answer: Record<string, unknown>) => {
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "book_memory_patch" ? answer : undefined) });
  mocks.ai = ai as unknown as typeof mocks.ai;
  return ai;
};

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.ai = null;
  patchAi({ summary: "x", ops: [] });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the book memory (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows the sections with their entries and where each comes from, the secret with the chapter a reader may know it from, the sizes, the always-on note and a link to the decision register", async () => {
    const book = await seeded();
    show(book);
    const mira = await entryOf("Mira is back in the harbor, wary of Orrin.");
    expect(within(mira).getByText(new RegExp(t("bookMemory.entry.ref.chapter", { number: 1 })))).toBeInTheDocument();
    for (const section of ["premise", "characters", "threads", "facts", "timeline", "style", "decisions"]) expect(sectionOf(t(`bookMemory.sections.${section}`))).toBeInTheDocument();
    const secret = await entryOf("Orrin sank the freighter himself.");
    expect(secret).toHaveTextContent(t("bookMemory.entry.secret", { chapter: 6 }));
    expect(await entryOf("Whose ledger did Mira find?")).toHaveTextContent(t("bookMemory.entry.extended"));
    expect(sectionOf(t("bookMemory.sections.decisions"))).toHaveTextContent(t("bookMemory.sectionHint.decisions"));
    expect(within(sectionOf(t("bookMemory.sections.decisions"))).queryByRole("button", { name: new RegExp(t("bookMemory.entry.edit")) })).toBeNull();
    expect(document.querySelector("[data-book-memory-sizes]")).toHaveTextContent(/\d/);
    expect(document.querySelector("[data-book-memory-always-on]")).toHaveTextContent(t("bookMemory.alwaysOn.text"));
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("link", { name: t("bookMemory.registerLink") })).toHaveAttribute("href", REGISTER);
    expect(accessibilityProblems()).toEqual([]);
  });

  it("shows the budget: this month's spending, the last update with its cost, and the log with the event, what changed and what it cost", async () => {
    const book = await seeded();
    show(book);
    await entryOf("Mira is back in the harbor, wary of Orrin.");
    const budget = document.querySelector("[data-book-memory-budget]") as HTMLElement;
    expect(budget).toHaveTextContent(/0[.,]01/);
    expect(budget).toHaveTextContent(t("bookMemory.budget.updates", { count: 1 }));
    const log = document.querySelector("[data-book-memory-log]") as HTMLElement;
    expect(log).toHaveTextContent(t("bookMemory.log.event.chapter-approved"));
    expect(log).toHaveTextContent(t("bookMemory.log.changes", { added: 2, modified: 1, removed: 0 }));
    expect(log).toHaveTextContent(t("bookMemory.log.rejected", { count: 1 }));
    expect(log).toHaveTextContent(t("bookMemory.log.proposal"));
    expect(log).toHaveTextContent(/0[.,]01/);
  });

  it("edits an entry: it becomes the author's, the change is written and logged as the author's, and an update cannot take it back", async () => {
    const book = await seeded();
    show(book);
    const row = await entryOf("Mira is back in the harbor, wary of Orrin.");
    fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${t("bookMemory.entry.edit")}`) }));
    const field = screen.getByLabelText(t("bookMemory.entry.editLabel"));
    fireEvent.change(field, { target: { value: "Mira, home again, trusts no one." } });
    fireEvent.click(screen.getByRole("button", { name: t("bookMemory.entry.save") }));
    await waitFor(async () => expect((await memoryNow(book)).entries.some((item) => item.text === "Mira, home again, trusts no one.")).toBe(true));
    const memory = await memoryNow(book);
    const entry = memory.entries.find((item) => item.text === "Mira, home again, trusts no one.")!;
    expect(entry.by).toBe("author");
    const log = readMemoryLog(await read(book, BOOK_MEMORY_LOG_FILE)).log;
    expect(log.entries.slice(-1)[0]).toMatchObject({ mode: "author", event: { kind: "author-edit" }, modified: [entry.id] });
    await waitFor(async () => expect(within(await entryOf("Mira, home again, trusts no one.")).getByText(t("bookMemory.entry.author"))).toBeInTheDocument());
  });

  it("pins and unpins, excludes and includes again, each written to the file", async () => {
    const book = await seeded();
    show(book);
    const row = await entryOf("Mira is back in the harbor, wary of Orrin.");
    fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${t("bookMemory.entry.pin")}`) }));
    await waitFor(async () => expect((await memoryNow(book)).entries.find((item) => item.text.startsWith("Mira"))!.pinned).toBe(true));
    await waitFor(async () => expect(await entryOf("Mira is back in the harbor, wary of Orrin.")).toHaveTextContent(t("bookMemory.entry.pinned")));
    fireEvent.click(within(await entryOf("Mira is back in the harbor, wary of Orrin.")).getByRole("button", { name: new RegExp(`^${t("bookMemory.entry.unpin")}`) }));
    await waitFor(async () => expect((await memoryNow(book)).entries.find((item) => item.text.startsWith("Mira"))!.pinned).toBe(false));

    fireEvent.click(within(await entryOf("Whose ledger did Mira find?")).getByRole("button", { name: new RegExp(`^${t("bookMemory.entry.exclude")}`) }));
    await waitFor(async () => expect((await memoryNow(book)).entries.find((item) => item.text.startsWith("Whose"))!.excluded).toBe(true));
    await waitFor(async () => expect(await entryOf("Whose ledger did Mira find?")).toHaveTextContent(t("bookMemory.entry.excluded")));
    fireEvent.click(within(await entryOf("Whose ledger did Mira find?")).getByRole("button", { name: new RegExp(`^${t("bookMemory.entry.include")}`) }));
    await waitFor(async () => expect((await memoryNow(book)).entries.find((item) => item.text.startsWith("Whose"))!.excluded).toBe(false));
  });

  it("adds an entry of the author's to a section, with the author as its source, and refuses an empty one", async () => {
    const book = await seeded();
    show(book);
    await entryOf("Mira is back in the harbor, wary of Orrin.");
    const style = sectionOf(t("bookMemory.sections.style"));
    fireEvent.click(within(style).getByRole("button", { name: new RegExp(`^${t("bookMemory.add.open")}`) }));
    const submit = within(style).getByRole("button", { name: t("bookMemory.add.submit") });
    expect(submit).toBeDisabled();
    fireEvent.change(within(style).getByLabelText(t("bookMemory.add.label", { section: t("bookMemory.sections.style") })), { target: { value: "Never explain the tide." } });
    fireEvent.click(submit);
    await waitFor(async () => expect((await memoryNow(book)).entries.find((item) => item.text === "Never explain the tide.")).toMatchObject({ section: "style", by: "author", refs: ["author"] }));
    await waitFor(() => expect(within(sectionOf(t("bookMemory.sections.style"))).getByRole("list")).toHaveTextContent("Never explain the tide."));
  });

  it("saves the monthly limit and the limit of one update in the currency of the settings, empty is none, and refuses what is not a number", async () => {
    const book = await seeded();
    show(book);
    await entryOf("Mira is back in the harbor, wary of Orrin.");
    const budget = document.querySelector("[data-book-memory-budget]") as HTMLElement;
    const monthly = within(budget).getByLabelText(new RegExp(t("bookMemory.budget.monthly", { currency: "USD" }).split("(")[0]));
    const one = within(budget).getByLabelText(new RegExp(t("bookMemory.budget.perUpdate", { currency: "USD" }).split("(")[0]));
    fireEvent.change(monthly, { target: { value: "abc" } });
    fireEvent.click(within(budget).getByRole("button", { name: t("bookMemory.budget.save") }));
    expect(await within(budget).findByRole("alert")).toHaveTextContent(t("bookMemory.budget.invalid"));
    expect((await memoryNow(book)).limits).toEqual({});
    fireEvent.change(monthly, { target: { value: "5" } });
    fireEvent.change(one, { target: { value: "0,25" } });
    fireEvent.click(within(budget).getByRole("button", { name: t("bookMemory.budget.save") }));
    await waitFor(async () => expect((await memoryNow(book)).limits).toEqual({ monthly: 5, perUpdate: 0.25, currency: "USD" }));
    fireEvent.change(monthly, { target: { value: "" } });
    fireEvent.click(within(budget).getByRole("button", { name: t("bookMemory.budget.save") }));
    await waitFor(async () => expect((await memoryNow(book)).limits).toEqual({ perUpdate: 0.25, currency: "USD" }));
  });

  it("says how far behind a limit left the memory, and «Update now» catches up with the AI and clears it", async () => {
    const behind = { events: 2, since: NOW.toISOString(), reason: "monthly-cap" as const };
    const book = await seeded(memoryOf({ behind, limits: { monthly: 1, currency: "USD" } }));
    const ai = patchAi({ summary: "Caught up.", ops: [{ op: "add", section: "facts", text: "Orrin keeps the lighthouse key.", refs: ["chapter:1"] }] });
    show(book);
    await entryOf("Mira is back in the harbor, wary of Orrin.");
    expect(document.querySelector("[data-book-memory-behind]")).toHaveTextContent(t("bookMemory.budget.behind", { count: 2 }));
    fireEvent.click(screen.getByRole("button", { name: t("bookMemory.budget.updateNow") }));
    expect(await screen.findByText("Orrin keeps the lighthouse key.")).toBeInTheDocument();
    expect(ai.calls.filter((call) => call.label === "memory:update")).toHaveLength(1);
    expect((await memoryNow(book)).behind).toBeUndefined();
    expect(document.querySelector("[data-book-memory-outcome]")).toHaveTextContent(t("bookMemory.outcome.updated"));
    expect(document.querySelector("[data-book-memory-behind]")).toBeNull();
  });

  it("rebuilds from scratch only after the author is told what it reads and costs and confirms; cancelling asks the AI nothing", async () => {
    const book = await seeded();
    const ai = patchAi({ summary: "Rebuilt.", ops: [{ op: "add", section: "characters", text: "Mira, who stopped trusting Orrin.", refs: ["chapter:1"] }] });
    show(book);
    await entryOf("Mira is back in the harbor, wary of Orrin.");
    fireEvent.click(screen.getByRole("button", { name: t("bookMemory.rebuild.button") }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("bookMemory.rebuild.body"));
    expect(await within(dialog).findByText(new RegExp(t("bookMemory.rebuild.estimate", { tokens: "0", chapters: 1 }).split("0")[0]))).toBeInTheDocument();
    expect(within(dialog).getByText(t("bookMemory.rebuild.costUnknown"))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: t("bookMemory.rebuild.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(ai.calls).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: t("bookMemory.rebuild.button") }));
    const again = await screen.findByRole("dialog");
    await within(again).findByText(t("bookMemory.rebuild.costUnknown"));
    fireEvent.click(within(again).getByRole("button", { name: t("bookMemory.rebuild.confirm") }));
    expect(await screen.findByText("Mira, who stopped trusting Orrin.")).toBeInTheDocument();
    expect(ai.calls.filter((call) => call.label === "memory:rebuild")).toHaveLength(1);
    expect(screen.queryByText("Mira is back in the harbor, wary of Orrin.")).toBeNull();
    expect(readMemoryLog(await read(book, BOOK_MEMORY_LOG_FILE)).log.entries.slice(-1)[0]?.mode).toBe("rebuild");
  });

  it("builds the memory from the existing summaries when it is empty", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", [{ path: "resumes/chapters/001-the-arrival.md", content: SUMMARY }]);
    const ai = patchAi({ summary: "First.", ops: [{ op: "add", section: "facts", text: "Orrin keeps the lighthouse key.", refs: ["chapter:1"] }] });
    show(book);
    expect(await screen.findByText(t("bookMemory.empty"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("bookMemory.buildNow") }));
    expect(await screen.findByText("Orrin keeps the lighthouse key.")).toBeInTheDocument();
    expect(ai.calls).toHaveLength(1);
  });

  it("never writes over a memory file that cannot be read: it says so and holds the actions back", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", [{ path: BOOK_MEMORY_FILE, content: "---\nentries: [unclosed\n---\n" }]);
    show(book);
    expect(await screen.findByText(new RegExp(t("bookMemory.unreadable", { detail: "X" }).split("X")[0].slice(0, 20)))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("bookMemory.rebuild.button") })).toBeDisabled();
    expect(await read(book, BOOK_MEMORY_FILE)).toBe("---\nentries: [unclosed\n---\n");
  });
});
