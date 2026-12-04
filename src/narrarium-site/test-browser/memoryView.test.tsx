import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  mergeIdeasJournals,
  parseIdeasJournal,
  readIdeaMemory,
  readIdeasArchive,
  recordContributionIdeas,
  serializeIdeasJournal,
  setIdeaStatus,
  type BookStore,
  type IdeasJournalEntry,
  type IdeasJournalIdea,
} from "narrarium-engine";

const mocks = vi.hoisted(() => ({ conflict: false, commits: [] as Array<{ paths: string[]; message: string }> }));
// The working copy as it is, with every commit recorded; the next one may find a file changed since it was read (another tab, the autopilot).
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
          mocks.commits.push({ paths: changes.map((change) => change.path), message });
          return store.commit(changes, message);
        },
      };
    },
  };
});

import i18n from "@/i18n";
import "@/i18n/memory";
import { MemoryView, type MemoryViewProps } from "@/components/memory/MemoryView";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { accessibilityProblems } from "./helpers/a11y";

// The editorial memory of a book (the planning view «Memory»): every idea and finding the agents gave, with where it came from, what was decided of
// it and why; the author decides, reopens, forgets and exports, and every write expects the file as it was read.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const DAY = 86_400_000;
const ago = (days: number, minutes = 0) => new Date(Date.now() - days * DAY + minutes * 60_000);
const RUN = "run-abc123def456";
const CHAPTER3 = { kind: "chapter" as const, label: "Chapter 3: The harbour", chapter: 3 };
const VOICE = { id: "wildcard:subversive", slug: "subversive", name: "The Subversive", group: "provocateur" as const };

const ideasOf = (text: string): IdeasJournalIdea[] => parseIdeasJournal(text).entries.flatMap((entry) => entry.ideas);
const ideaIn = (text: string, title: string): IdeasJournalIdea => ideasOf(text).find((idea) => idea.title === title)!;

/** One round of an editorial run (the Director, a simulated reader, the brainstormer) and an older consultation of a wildcard, decided by the author. */
function journalText(): string {
  let text = recordContributionIdeas(null, {
    run: RUN,
    round: 1,
    by: "editorial",
    target: CHAPTER3,
    ideas: [
      { role: "director", persona: { id: "director:main", slug: "director", name: "The Director" }, title: "Cut the prologue", idea: "Open on the storm, cut the prologue.", why: "Pace.", target_refs: ["scene:sc-aaaaaaaa"] },
      { role: "reader", persona: { slug: "marta", name: "Marta" }, kind: "finding", title: "Lost speaker", idea: "I lost track of who speaks in scene 2.", severity: "major" },
      { role: "brainstormer", title: "Ledger", idea: "Mira finds the ledger under the floor.", chapters: [9] },
    ],
  }, ago(3));
  const accepted = setIdeaStatus(text, ideaIn(text, "Cut the prologue").id, "accepted", { by: "director", reason: "It lifts the chapter.", at: ago(3, 10).toISOString() });
  if ("problem" in accepted) throw new Error(accepted.problem);
  text = accepted.content;
  const legacy: IdeasJournalEntry = {
    id: "c-legacy",
    at: ago(2).toISOString(),
    by: "author",
    target: CHAPTER3,
    preset: "creative-room",
    voices: ["subversive"],
    ideas: [{
      id: "i-backwards",
      kind: "idea",
      persona: VOICE,
      title: "Backwards",
      idea: "Tell chapter three backwards.",
      why: "Surprise.",
      changes: { chapters: [3], secrets: [], summary: "" },
      risk: "",
      audacity: 7,
      advisory: true,
      decision: { verdict: "rejected", reason: "Not this book.", by: "author", at: ago(2, 5).toISOString() },
    }],
  };
  return serializeIdeasJournal(mergeIdeasJournals(text, { entries: [legacy] }));
}

async function seeded(content = journalText()): Promise<{ book: LocalFirstBook; content: string }> {
  const book = await createLocalOnlyBook("The Glass Harbor", [{ path: IDEAS_JOURNAL_FILE, content }]);
  return { book, content };
}

async function read(book: LocalFirstBook, path: string): Promise<string | null> {
  return (await createBrowserBookStore(book.book, book.branch).read(path))?.content ?? null;
}

function show(book: LocalFirstBook, props: Partial<MemoryViewProps> = {}) {
  return render(<MemoryRouter><MemoryView book={book.book} branch={book.branch} language="en" {...props} /></MemoryRouter>);
}

const item = (title: string): HTMLElement => screen.getByRole("heading", { level: 3, name: title }).closest("li") as HTMLElement;
const findItem = async (title: string): Promise<HTMLElement> => (await screen.findByRole("heading", { level: 3, name: title })).closest("li") as HTMLElement;
const titles = (): string[] => [...document.querySelectorAll("[data-memory-record] h3")].map((heading) => heading.textContent ?? "");
const named = (action: string, title: string) => t("editorialMemory.actions.named", { action: t(`editorialMemory.actions.${action}`), title });
const outcome = () => document.querySelector("[data-memory-outcome]");

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.conflict = false;
  mocks.commits = [];
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the editorial memory (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("names itself the decision register and links to the book memory, the state of the facts, which is another page", async () => {
    const { book } = await seeded();
    show(book);
    await findItem("Cut the prologue");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(t("editorialMemory.title"));
    expect(t("editorialMemory.title")).toBe(language === "en" ? "Decision register" : "Registro delle decisioni");
    expect(screen.getByRole("link", { name: t("editorialMemory.bookMemoryLink") })).toHaveAttribute("href", `/app/books/${encodeURIComponent(book.book.id)}/memory`);
  });

  it("lists the ideas and findings of every agent with who gave them, when, in which run and round, what they are about, and their status in words", async () => {
    const { book } = await seeded();
    const onOpenRun = vi.fn();
    const onOpenChapter = vi.fn();
    show(book, { onOpenRun, onOpenChapter });
    const director = await findItem("Cut the prologue");
    expect(titles().sort()).toEqual(["Backwards", "Cut the prologue", "Ledger", "Lost speaker"]);
    expect(director).toHaveTextContent(t("editorialMemory.provenance.byRole", { name: "The Director", role: t("editorialMemory.role.director") }));
    expect(director).toHaveTextContent(t("editorialMemory.askedBy.editorial"));
    expect(director).toHaveTextContent(RUN);
    expect(director).toHaveTextContent(t("editorialMemory.provenance.round", { round: 1 }));
    expect(director).toHaveTextContent("scene:sc-aaaaaaaa");
    expect(within(director).getByText(t("editorialMemory.status.accepted"))).toBeInTheDocument();
    expect(director).toHaveTextContent(t("editorialMemory.body.reason", { text: "It lifts the chapter." }));
    // Accepted is not implemented: nothing says it is in the book yet.
    expect(director).not.toHaveTextContent(t("editorialMemory.status.implemented"));
    expect(director).not.toHaveTextContent(t("editorialMemory.status.verified"));

    const marta = item("Lost speaker");
    expect(marta).toHaveTextContent(t("editorialMemory.provenance.byRole", { name: "Marta", role: t("editorialMemory.role.reader") }));
    expect(marta).toHaveTextContent(t("editorialMemory.findingSeverity", { severity: t("editorialMemory.severity.major") }));
    expect(within(marta).getByText(t("editorialMemory.status.proposed"))).toBeInTheDocument();
    expect(item("Ledger")).toHaveTextContent(t("editorialMemory.role.brainstormer"));

    const backwards = item("Backwards");
    expect(backwards).toHaveTextContent(t("editorialMemory.provenance.byRole", { name: "The Subversive", role: t("editorialMemory.role.provocateur") }));
    expect(backwards).toHaveTextContent(t("editorialMemory.askedBy.author"));
    expect(within(backwards).getByText(t("editorialMemory.status.rejected"))).toBeInTheDocument();
    expect(backwards).toHaveTextContent(t("editorialMemory.body.reason", { text: "Not this book." }));
    expect(backwards).not.toHaveTextContent(RUN);

    // The status is said with an icon too, never with a colour alone.
    expect(within(director).getByText(t("editorialMemory.status.accepted")).closest("[data-memory-status-badge]")?.querySelector("svg")).not.toBeNull();

    fireEvent.click(within(director).getByRole("button", { name: t("editorialMemory.provenance.openRunNamed", { title: "Cut the prologue" }) }));
    expect(onOpenRun).toHaveBeenCalledWith(RUN);
    fireEvent.click(within(director).getByRole("button", { name: t("editorialMemory.provenance.openChapter", { number: 3 }) }));
    expect(onOpenChapter).toHaveBeenCalledWith(3);
    // No objective of a run is offered when nobody can start one.
    expect(within(director).queryByRole("button", { name: named("promote", "Cut the prologue") })).toBeNull();
    expect(mocks.commits).toEqual([]);
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("filters by status, by agent, by kind, by run, by what it is about and by words", async () => {
    const { book } = await seeded();
    show(book);
    await findItem("Cut the prologue");
    const select = (label: string, value: string) => fireEvent.change(screen.getByLabelText(t(`editorialMemory.filters.${label}`)), { target: { value } });

    select("status", "rejected");
    expect(titles()).toEqual(["Backwards"]);
    select("status", "accepted");
    expect(titles()).toEqual(["Cut the prologue"]);
    select("status", "");
    select("role", "reader");
    expect(titles()).toEqual(["Lost speaker"]);
    select("role", "");
    select("target", "chapter:9");
    expect(titles()).toEqual(["Ledger"]);
    select("target", "chapter:3");
    expect(titles().sort()).toEqual(["Backwards", "Cut the prologue", "Lost speaker"]);
    select("kind", "finding");
    expect(titles()).toEqual(["Lost speaker"]);
    fireEvent.click(screen.getByRole("button", { name: t("editorialMemory.filters.clear") }));
    expect(titles()).toHaveLength(4);
    select("run", "none");
    expect(titles()).toEqual(["Backwards"]);
    select("run", RUN);
    expect(titles().sort()).toEqual(["Cut the prologue", "Ledger", "Lost speaker"]);
    select("run", "");
    select("role", "reader");
    select("profile", "marta");
    expect(titles()).toEqual(["Lost speaker"]);
    select("role", "");
    fireEvent.change(screen.getByLabelText(t("editorialMemory.filters.search")), { target: { value: "LEDGER" } });
    expect(titles()).toEqual(["Ledger"]);
    fireEvent.change(screen.getByLabelText(t("editorialMemory.filters.search")), { target: { value: "nothing like this" } });
    expect(titles()).toEqual([]);
    expect(screen.getByText(t("editorialMemory.noMatch"))).toBeInTheDocument();
  });

  it("previews what the agents are told about what «About» selects, in the language of the book", async () => {
    const { book } = await seeded();
    show(book);
    await findItem("Cut the prologue");
    fireEvent.change(screen.getByLabelText(t("editorialMemory.filters.target")), { target: { value: "chapter:3" } });
    const details = document.querySelector("[data-memory-agents]") as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    const block = await waitFor(() => {
      const value = details.querySelector("pre");
      expect(value).not.toBeNull();
      return value as HTMLElement;
    });
    expect(block).toHaveTextContent(/^EDITORIAL MEMORY/);
    expect(block).toHaveTextContent("[rejected] «Backwards»");
    expect(block).toHaveTextContent("«Cut the prologue»");
    expect(block).not.toHaveTextContent("Ledger");
  });

  it("says which ideas are similar and who gave them, shows the group on demand, and never merges them", async () => {
    const content = recordContributionIdeas(null, {
      run: RUN,
      round: 2,
      by: "editorial",
      target: CHAPTER3,
      ideas: [
        { role: "provocateur", persona: { slug: "subversive", name: "The Subversive" }, title: "Tide narrates", idea: "Let the tide narrate the night of the flood." },
        { role: "reader", persona: { slug: "marta", name: "Marta" }, title: "The tide speaks", idea: "The tide narrates the flood night." },
        { role: "director", title: "Orrin", idea: "Give Orrin a plan of his own." },
      ],
    }, ago(1));
    const { book } = await seeded(content);
    show(book);
    const tide = await findItem("Tide narrates");
    expect(titles()).toHaveLength(3);
    expect(tide).toHaveTextContent(t("editorialMemory.cluster.similar", { count: 1, who: t("editorialMemory.provenance.byRole", { name: "Marta", role: t("editorialMemory.role.reader") }) }));
    expect(item("Orrin")).not.toHaveTextContent(t("editorialMemory.cluster.show"));
    fireEvent.click(within(tide).getByRole("button", { name: t("editorialMemory.cluster.showNamed", { title: "Tide narrates" }) }));
    expect(titles().sort()).toEqual(["The tide speaks", "Tide narrates"]);
    expect(screen.getByText(t("editorialMemory.cluster.showing"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("editorialMemory.cluster.all") }));
    expect(titles()).toHaveLength(3);
  });

  it("keeps accepted, implemented and verified apart: only an accepted idea is implemented, by what implemented it, and then verified", async () => {
    const { book, content } = await seeded();
    show(book);
    const director = await findItem("Cut the prologue");
    // A proposed idea is not implemented before it is accepted.
    expect(within(item("Ledger")).queryByRole("button", { name: named("implemented", "Ledger") })).toBeNull();
    expect(within(director).queryByRole("button", { name: named("verified", "Cut the prologue") })).toBeNull();

    fireEvent.click(within(director).getByRole("button", { name: named("implemented", "Cut the prologue") }));
    const form = within(director).getByRole("form", { name: named("implemented", "Cut the prologue") });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.implemented") }));
    expect(within(form).getByRole("alert")).toHaveTextContent(t("editorialMemory.form.implementedRequired"));
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(content);
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.changeset")), { target: { value: "cs-abcdef123456" } });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.implemented") }));
    await waitFor(() => expect(within(item("Cut the prologue")).getByText(t("editorialMemory.status.implemented"))).toBeInTheDocument());
    expect(item("Cut the prologue")).toHaveTextContent(t("editorialMemory.implementedBy.changeset", { id: "cs-abcdef123456" }));
    expect(item("Cut the prologue")).not.toHaveTextContent(t("editorialMemory.status.verified"));
    let memo = readIdeaMemory(ideaIn((await read(book, IDEAS_JOURNAL_FILE))!, "Cut the prologue")).value;
    expect(memo.status).toBe("implemented");
    expect(memo.implemented_by).toEqual({ changeset: "cs-abcdef123456" });

    fireEvent.click(within(item("Cut the prologue")).getByRole("button", { name: named("verified", "Cut the prologue") }));
    const verify = within(item("Cut the prologue")).getByRole("form", { name: named("verified", "Cut the prologue") });
    fireEvent.change(within(verify).getByLabelText(t("editorialMemory.form.evidence")), { target: { value: "The storm opens chapter 3." } });
    fireEvent.click(within(verify).getByRole("button", { name: t("editorialMemory.form.confirm.verified") }));
    await waitFor(() => expect(within(item("Cut the prologue")).getByText(t("editorialMemory.status.verified"))).toBeInTheDocument());
    memo = readIdeaMemory(ideaIn((await read(book, IDEAS_JOURNAL_FILE))!, "Cut the prologue")).value;
    expect(memo.history.map((change) => [change.to, change.by])).toEqual([["accepted", "director"], ["implemented", "author"], ["verified", "author"]]);
    expect(memo.verified_by).toEqual(expect.objectContaining({ by: "author", evidence: "The storm opens chapter 3." }));
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE], [IDEAS_JOURNAL_FILE]]);
  });

  it("decides an idea with a reason the author must give: the decision and its reason are recorded by the author", async () => {
    const { book, content } = await seeded();
    show(book);
    const ledger = await findItem("Ledger");
    fireEvent.click(within(ledger).getByRole("button", { name: named("rejected", "Ledger") }));
    const form = within(ledger).getByRole("form", { name: named("rejected", "Ledger") });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.rejected") }));
    expect(within(form).getByRole("alert")).toHaveTextContent(t("editorialMemory.form.reasonRequired"));
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(content);
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.reason")), { target: { value: "The ledger is found in chapter 12." } });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.rejected") }));
    await waitFor(() => expect(within(item("Ledger")).getByText(t("editorialMemory.status.rejected"))).toBeInTheDocument());
    expect(outcome()).toHaveTextContent(t("editorialMemory.outcome.saved", { title: "Ledger", status: t("editorialMemory.statusName.rejected") }));
    const idea = ideaIn((await read(book, IDEAS_JOURNAL_FILE))!, "Ledger");
    expect(idea.decision).toEqual(expect.objectContaining({ verdict: "rejected", by: "author", reason: "The ledger is found in chapter 12." }));
  });

  it("shows why a rejected idea was rejected; reopening it needs a reason, keeps the old decision in the history and records the reopening (A38)", async () => {
    const { book, content } = await seeded();
    show(book);
    const backwards = await findItem("Backwards");
    expect(backwards).toHaveTextContent(t("editorialMemory.body.reason", { text: "Not this book." }));
    fireEvent.click(within(backwards).getByRole("button", { name: named("reopen", "Backwards") }));
    const form = within(backwards).getByRole("form", { name: named("reopen", "Backwards") });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.reopen") }));
    expect(within(form).getByRole("alert")).toHaveTextContent(t("editorialMemory.form.reasonRequired"));
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(content);
    expect(mocks.commits).toEqual([]);

    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.reason")), { target: { value: "The flood changes everything." } });
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.newEvidence")), { target: { value: "chapter 9" } });
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.reopen") }));
    await waitFor(() => expect(within(item("Backwards")).getByText(t("editorialMemory.reopenedStatus"))).toBeInTheDocument());
    expect(outcome()).toHaveTextContent(t("editorialMemory.outcome.reopened", { title: "Backwards" }));
    const history = item("Backwards").querySelector("[data-memory-history]") as HTMLElement;
    expect(history).toHaveTextContent("Not this book.");
    expect(history).toHaveTextContent("The flood changes everything.");
    expect(history).toHaveTextContent("chapter 9");
    expect(history.querySelectorAll("[data-memory-event]").length).toBeGreaterThanOrEqual(2);

    const memo = readIdeaMemory(ideaIn((await read(book, IDEAS_JOURNAL_FILE))!, "Backwards")).value;
    expect(memo.status).toBe("proposed");
    expect(memo.history.map((change) => [change.from, change.to, change.by, change.reason])).toEqual([
      ["proposed", "rejected", "author", "Not this book."],
      ["rejected", "proposed", "author", "The flood changes everything."],
    ]);
    expect(memo.reopened).toEqual([expect.objectContaining({ by: "author", reason: "The flood changes everything.", evidence: "chapter 9" })]);
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE]]);
  });

  it("forgets an idea only after a confirmation, and leaves the mark of its deletion in the journal and in the archive", async () => {
    const { book, content } = await seeded();
    const ledgerId = ideaIn(content, "Ledger").id;
    show(book);
    const ledger = await findItem("Ledger");
    fireEvent.click(within(ledger).getByRole("button", { name: named("forget", "Ledger") }));
    expect(within(ledger).getByText(t("editorialMemory.forget.ask", { title: "Ledger" }))).toBeInTheDocument();
    fireEvent.click(within(ledger).getByRole("button", { name: t("editorialMemory.forget.keep") }));
    expect(within(ledger).queryByText(t("editorialMemory.forget.ask", { title: "Ledger" }))).toBeNull();
    expect(mocks.commits).toEqual([]);
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(content);

    fireEvent.click(within(item("Ledger")).getByRole("button", { name: named("forget", "Ledger") }));
    fireEvent.click(within(item("Ledger")).getByRole("button", { name: t("editorialMemory.forget.confirm") }));
    await waitFor(() => expect(screen.queryByRole("heading", { level: 3, name: "Ledger" })).toBeNull());
    expect(outcome()).toHaveTextContent(t("editorialMemory.outcome.forgotten", { count: 1 }));
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE]]);
    const journal = (await read(book, IDEAS_JOURNAL_FILE))!;
    expect(ideasOf(journal).map((idea) => idea.id)).not.toContain(ledgerId);
    expect(ideasOf(journal)).toHaveLength(3);
    expect(journal).toMatch(new RegExp(`forgotten:\\n\\s+- ${ledgerId}`));
    expect(readIdeasArchive(await read(book, IDEAS_ARCHIVE_FILE)).value.forgotten.map((mark) => [mark.id, mark.by])).toEqual([[ledgerId, "author"]]);
  });

  it("never writes over a memory that changed since it was read: it says so and offers to read it again", async () => {
    const { book, content } = await seeded();
    show(book);
    const ledger = await findItem("Ledger");
    fireEvent.click(within(ledger).getByRole("button", { name: named("deferred", "Ledger") }));
    const form = within(ledger).getByRole("form", { name: named("deferred", "Ledger") });
    fireEvent.change(within(form).getByLabelText(t("editorialMemory.form.reason")), { target: { value: "After the first draft." } });
    mocks.conflict = true;
    fireEvent.click(within(form).getByRole("button", { name: t("editorialMemory.form.confirm.deferred") }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("editorialMemory.errors.conflict"));
    expect(await read(book, IDEAS_JOURNAL_FILE)).toBe(content);
    fireEvent.click(within(alert).getByRole("button", { name: t("editorialMemory.errors.reload") }));
    await waitFor(() => expect(screen.queryByText(t("editorialMemory.errors.conflict"))).toBeNull());
    expect(within(await findItem("Ledger")).getByText(t("editorialMemory.status.proposed"))).toBeInTheDocument();
  });

  it("makes an idea the objective of a new editorial run, with what it is about, and writes nothing", async () => {
    const { book } = await seeded();
    const onStartRun = vi.fn();
    show(book, { onStartRun });
    const director = await findItem("Cut the prologue");
    fireEvent.click(within(director).getByRole("button", { name: named("promote", "Cut the prologue") }));
    expect(onStartRun).toHaveBeenCalledWith(expect.stringContaining("Open on the storm, cut the prologue."), ["scene:sc-aaaaaaaa"], expect.objectContaining({ chapters: [3] }));
    expect(mocks.commits).toEqual([]);
  });

  it("exports the selected records as Markdown, without writing anything to the book", async () => {
    const created: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => { created.push(blob as Blob); return "blob:memory"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const { book } = await seeded();
    show(book);
    await findItem("Backwards");
    expect(screen.getByRole("button", { name: t("editorialMemory.selection.export") })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialMemory.actions.select", { title: "Backwards" }) }));
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialMemory.actions.select", { title: "Cut the prologue" }) }));
    expect(screen.getByText(t("editorialMemory.selection.count", { count: 2 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("editorialMemory.selection.export") }));
    expect(click).toHaveBeenCalledTimes(1);
    const text = await created[0].text();
    expect(text).toMatch(/^# /);
    expect(text).toContain("Backwards");
    expect(text).toContain("Not this book.");
    expect(text).toContain("Cut the prologue");
    expect(text).toContain(t("editorialMemory.status.rejected"));
    expect(text).toContain(t("editorialMemory.status.accepted"));
    expect(text).not.toContain("Ledger");
    expect(outcome()).toHaveTextContent(t("editorialMemory.outcome.exported", { count: 2 }));
    expect(mocks.commits).toEqual([]);
  });

  it("pages a large memory fifty records at a time", async () => {
    const target = { kind: "book" as const, label: "The book" };
    const words = ["anchor", "beacon", "cellar", "drowning", "ember", "ferry", "gull", "harpoon", "inlet", "jetty", "kelp", "lantern", "mast", "net", "oar", "pier", "quay", "rope", "sail", "tide", "undertow", "vessel", "wharf", "yawl", "zephyr", "buoy", "cove", "dock", "eddy", "fjord"];
    const ideas = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({ role: "brainstormer" as const, title: `Idea ${from + index}`, idea: `${words[(from + index) % words.length]} ${words[(from + index * 7) % words.length]} ${from + index}` }));
    let content = recordContributionIdeas(null, { id: "c-first", by: "brainstorming", target, ideas: ideas(1, 35) }, ago(2));
    content = recordContributionIdeas(content, { id: "c-second", by: "brainstorming", target, ideas: ideas(36, 25) }, ago(1));
    const { book } = await seeded(content);
    show(book);
    await waitFor(() => expect(document.querySelectorAll("[data-memory-record]")).toHaveLength(50));
    expect(document.querySelector("[data-memory-results]")).toHaveTextContent(t("editorialMemory.range", { from: 1, to: 50, total: 60 }));
    const pages = screen.getByRole("navigation", { name: t("editorialMemory.pages.label") });
    expect(within(pages).getByRole("button", { name: t("editorialMemory.pages.previous") })).toBeDisabled();
    fireEvent.click(within(pages).getByRole("button", { name: t("editorialMemory.pages.next") }));
    expect(document.querySelectorAll("[data-memory-record]")).toHaveLength(10);
    expect(document.querySelector("[data-memory-results]")).toHaveTextContent(t("editorialMemory.range", { from: 51, to: 60, total: 60 }));
    expect(pages).toHaveTextContent(t("editorialMemory.pages.page", { page: 2, pages: 2 }));
    expect(within(pages).getByRole("button", { name: t("editorialMemory.pages.next") })).toBeDisabled();
  });

  it("says when nothing was recorded yet", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    show(book);
    expect(await screen.findByText(t("editorialMemory.empty"))).toBeInTheDocument();
    expect(screen.getByRole("region", { name: t("editorialMemory.compaction.title") })).toHaveTextContent(t("editorialMemory.compaction.none"));
  });
});
