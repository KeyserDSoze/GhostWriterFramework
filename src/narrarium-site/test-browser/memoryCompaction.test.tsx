import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  compactIdeasMemory,
  emptyIdeasArchive,
  mergeIdeasJournals,
  parseIdeasJournal,
  readIdeaMemory,
  readIdeasArchive,
  serializeIdeasArchive,
  serializeIdeasJournal,
  type BookStore,
  type IdeasJournalEntry,
  type IdeasJournalIdea,
  type WildcardDecision,
} from "narrarium-engine";

const mocks = vi.hoisted(() => ({ commits: [] as Array<{ paths: string[]; message: string }> }));
// The working copy as it is, with every commit recorded: an archiving is one commit of the journal and of the archive together.
vi.mock("@/autopilot/browserStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/autopilot/browserStore")>();
  return {
    ...actual,
    createBrowserBookStore: (...args: Parameters<typeof actual.createBrowserBookStore>): BookStore => {
      const store = actual.createBrowserBookStore(...args);
      return {
        ...store,
        commit: async (changes, message) => {
          mocks.commits.push({ paths: changes.map((change) => change.path), message });
          return store.commit(changes, message);
        },
      };
    },
  };
});

import i18n from "@/i18n";
import "@/i18n/memory";
import { MemoryView } from "@/components/memory/MemoryView";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The journal keeps a year of consultations; before an older one leaves it, its decisions move to the archive of the memory in one commit, and stay
// listed under «Archived». A journal or an archive that cannot be read is said, and never written over.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const DAY = 86_400_000;
const OLD = new Date(Date.now() - 400 * DAY).toISOString();
const RECENT = new Date(Date.now() - 2 * DAY).toISOString();
const CHAPTER3 = { kind: "chapter" as const, label: "Chapter 3: The harbour", chapter: 3 };
const VOICE = { id: "wildcard:subversive", slug: "subversive", name: "The Subversive", group: "provocateur" as const };

function legacyIdea(id: string, title: string, text: string, decision?: WildcardDecision): IdeasJournalIdea {
  return { id, kind: "idea", persona: VOICE, title, idea: text, why: "w", changes: { chapters: [3], secrets: [], summary: "s" }, risk: "r", audacity: 7, advisory: true, ...(decision ? { decision } : {}) };
}

function entry(id: string, at: string, ideas: IdeasJournalIdea[]): IdeasJournalEntry {
  return { id, at, by: "author", target: CHAPTER3, preset: "creative-room", voices: ["subversive"], ideas };
}

/** A consultation of more than a year ago with two decisions and an undecided idea, and a recent one. */
const JOURNAL = serializeIdeasJournal(mergeIdeasJournals({
  entries: [
    entry("old", OLD, [
      legacyIdea("o1", "Backwards", "Tell it backwards.", { verdict: "rejected", reason: "Not this book.", by: "author", at: OLD }),
      legacyIdea("o2", "Lamp", "The lamp speaks."),
      legacyIdea("o3", "Harbour bell", "The harbour bell rings at every death.", { verdict: "adopted", reason: "It binds the deaths.", by: "director", at: OLD }),
    ]),
    entry("new", RECENT, [legacyIdea("n1", "Tide", "Let the tide narrate.")]),
  ],
}));

async function read(book: LocalFirstBook, path: string): Promise<string | null> {
  return (await createBrowserBookStore(book.book, book.branch).read(path))?.content ?? null;
}

const item = (title: string): HTMLElement => screen.getByRole("heading", { level: 3, name: title }).closest("li") as HTMLElement;
const findItem = async (title: string): Promise<HTMLElement> => (await screen.findByRole("heading", { level: 3, name: title })).closest("li") as HTMLElement;
const titles = (): string[] => [...document.querySelectorAll("[data-memory-record] h3")].map((heading) => heading.textContent ?? "");
const named = (action: string, title: string) => t("editorialMemory.actions.named", { action: t(`editorialMemory.actions.${action}`), title });
const panel = () => screen.getByRole("region", { name: t("editorialMemory.compaction.title") });
const where = (value: string) => fireEvent.change(screen.getByLabelText(t("editorialMemory.filters.where")), { target: { value } });

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.commits = [];
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the archive of the editorial memory (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("moves the decisions of old consultations to the archive in one commit; they stay listed under «Archived» with their decisions (A39)", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", [{ path: IDEAS_JOURNAL_FILE, content: JOURNAL }]);
    render(<MemoryRouter><MemoryView book={book.book} branch={book.branch} language="en" /></MemoryRouter>);
    await findItem("Tide");
    expect(panel()).toHaveTextContent(t("editorialMemory.compaction.waiting", { count: 2 }));
    // Moving many decisions at once is asked first, with how many; nothing is written until the author confirms.
    fireEvent.click(within(panel()).getByRole("button", { name: t("editorialMemory.compaction.archive") }));
    const ask = within(panel()).getByRole("group", { name: t("editorialMemory.compaction.confirm", { count: 2 }) });
    expect(mocks.commits, "nothing is written before the author confirms").toEqual([]);
    fireEvent.click(within(ask).getByRole("button", { name: t("editorialMemory.compaction.confirmYes") }));
    await waitFor(() => expect(panel()).toHaveTextContent(t("editorialMemory.compaction.none")));
    expect(document.querySelector("[data-memory-outcome]")).toHaveTextContent(t("editorialMemory.outcome.archived", { count: 2 }));
    expect(panel()).toHaveTextContent(t("editorialMemory.compaction.kept", { count: 2 }));

    // One commit, the journal and the archive together; nothing of the decisions is lost.
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE]]);
    const archive = readIdeasArchive(await read(book, IDEAS_ARCHIVE_FILE));
    expect(archive.problems).toEqual([]);
    expect(archive.value.records.map((record) => [record.id, record.status, record.reason, record.by])).toEqual([
      ["o1", "rejected", "Not this book.", "author"],
      ["o3", "accepted", "It binds the deaths.", "director"],
    ]);
    expect(parseIdeasJournal(await read(book, IDEAS_JOURNAL_FILE)).entries.map((value) => value.id)).toEqual(["new"]);

    where("archive");
    expect(titles().sort()).toEqual(["Backwards", "Harbour bell"]);
    const backwards = item("Backwards");
    expect(backwards).toHaveAttribute("data-memory-source", "archive");
    expect(backwards).toHaveTextContent(t("editorialMemory.source.archive"));
    expect(within(backwards).getByText(t("editorialMemory.status.rejected"))).toBeInTheDocument();
    expect(backwards).toHaveTextContent(t("editorialMemory.body.reason", { text: "Not this book." }));
    const bell = item("Harbour bell");
    expect(within(bell).getByText(t("editorialMemory.status.accepted"))).toBeInTheDocument();
    expect(bell).toHaveTextContent(t("editorialMemory.body.reason", { text: "It binds the deaths." }));
    expect(bell).toHaveTextContent(t("editorialMemory.body.decidedBy", { who: t("editorialMemory.actor.director") }));
    where("journal");
    expect(titles()).toEqual(["Tide"]);
    where("all");
    expect(titles().sort()).toEqual(["Backwards", "Harbour bell", "Tide"]);
  });

  it("brings an archived idea back to the table when the author reopens it with a reason", async () => {
    const archived = compactIdeasMemory(parseIdeasJournal(JOURNAL), emptyIdeasArchive(), new Date());
    const book = await createLocalOnlyBook("The Glass Harbor", [
      { path: IDEAS_JOURNAL_FILE, content: serializeIdeasJournal(archived.journal) },
      { path: IDEAS_ARCHIVE_FILE, content: serializeIdeasArchive(archived.archive) },
    ]);
    const archive = serializeIdeasArchive(archived.archive);
    render(<MemoryRouter><MemoryView book={book.book} branch={book.branch} language="en" /></MemoryRouter>);
    const backwards = await findItem("Backwards");
    fireEvent.click(within(backwards).getByRole("button", { name: named("reopen", "Backwards") }));
    const form = within(backwards).getByRole("form", { name: named("reopen", "Backwards") });
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.reason")), { target: { value: "The flood changes everything." } });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.reopen") }));
    await waitFor(() => expect(item("Backwards")).toHaveAttribute("data-memory-source", "journal"));
    expect(within(item("Backwards")).getByText(t("editorialMemory.reopenedStatus"))).toBeInTheDocument();
    expect(item("Backwards").querySelector("[data-memory-history]")).toHaveTextContent("Not this book.");
    const idea = parseIdeasJournal(await read(book, IDEAS_JOURNAL_FILE)).entries.flatMap((value) => value.ideas).find((value) => value.id === "o1")!;
    expect(readIdeaMemory(idea).value.history.map((change) => [change.to, change.reason])).toEqual([["rejected", "Not this book."], ["proposed", "The flood changes everything."]]);
    // The archive is append-only: its record of the decision stays.
    expect(await read(book, IDEAS_ARCHIVE_FILE)).toBe(archive);
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE]]);
  });

  it("says that a journal that cannot be read cannot be read, shows nothing of it and never writes it (A76)", async () => {
    const broken = "entries: [unclosed\n  - id: c1\n";
    const archive = serializeIdeasArchive(compactIdeasMemory(parseIdeasJournal(JOURNAL), emptyIdeasArchive(), new Date()).archive);
    const book = await createLocalOnlyBook("The Glass Harbor", [
      { path: IDEAS_JOURNAL_FILE, content: broken },
      { path: IDEAS_ARCHIVE_FILE, content: archive },
    ]);
    render(<MemoryRouter><MemoryView book={book.book} branch={book.branch} language="en" /></MemoryRouter>);
    await waitFor(() => expect(document.querySelector("[data-memory-journal-unreadable]")).not.toBeNull());
    const alert = document.querySelector("[data-memory-journal-unreadable]") as HTMLElement;
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(IDEAS_JOURNAL_FILE);
    // What the archive keeps is still listed, and nothing that would write the journal can be done.
    const backwards = await findItem("Backwards");
    expect(titles().sort()).toEqual(["Backwards", "Harbour bell"]);
    expect(within(backwards).getByRole("button", { name: named("reopen", "Backwards") })).toBeDisabled();
    expect(within(backwards).getByRole("button", { name: named("forget", "Backwards") })).toBeDisabled();
    expect(panel()).toHaveTextContent(t("editorialMemory.compaction.held"));
    expect(within(panel()).queryByRole("button", { name: t("editorialMemory.compaction.archive") })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialMemory.actions.select", { title: "Backwards" }) }));
    expect(screen.getByRole("button", { name: t("editorialMemory.selection.forget") })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: t("editorialMemory.refresh") }));
    await waitFor(() => expect(document.querySelector("[data-memory-journal-unreadable]")).not.toBeNull());
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(broken);
    expect(await read(book, IDEAS_ARCHIVE_FILE)).toBe(archive);
    expect(mocks.commits).toEqual([]);
  });

  it("never writes over an archive that cannot be read: archiving and forgetting wait, the decisions of the journal go on", async () => {
    const broken = "records: [unclosed\n";
    const book = await createLocalOnlyBook("The Glass Harbor", [
      { path: IDEAS_JOURNAL_FILE, content: JOURNAL },
      { path: IDEAS_ARCHIVE_FILE, content: broken },
    ]);
    render(<MemoryRouter><MemoryView book={book.book} branch={book.branch} language="en" /></MemoryRouter>);
    const tide = await findItem("Tide");
    const alert = document.querySelector("[data-memory-archive-unreadable]") as HTMLElement;
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(IDEAS_ARCHIVE_FILE);
    expect(panel()).toHaveTextContent(t("editorialMemory.compaction.held"));
    expect(within(tide).getByRole("button", { name: named("forget", "Tide") })).toBeDisabled();

    fireEvent.click(within(tide).getByRole("button", { name: named("accepted", "Tide") }));
    const form = within(tide).getByRole("form", { name: named("accepted", "Tide") });
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.reason")), { target: { value: "It gives the chapter a voice." } });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.accepted") }));
    await waitFor(() => expect(within(item("Tide")).getByText(t("editorialMemory.status.accepted"))).toBeInTheDocument());
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE]]);
    expect(await read(book, IDEAS_ARCHIVE_FILE)).toBe(broken);
  });
});
