import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, parseMarkdown, captureDecision, setDecisionStatus, readBibleDecisions, readNarrativeThreads, serializeOutlineBook, serializeOutlineChapter, wholeDesignPatch } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";
import { BIBLE_ANCHORS } from "@/outline/bibleModel";

// The Planning pages: the design of an entry in the Synopsis, the Studio and the Bible (the book's files composed, the decisions, the threads, the rules
// of the world edited, the findings of the checks).

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  runtime: {
    start: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    pause: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    refresh: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  },
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/autopilot/useBookFiles", () => ({ useBookFiles: () => ({ files: new Map(), failed: false }) }));

import i18n from "@/i18n";
import "@/i18n/outline";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import "@/i18n/network";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { triggerCurrentSave, useSaveStore } from "@/store/saveStore";
import { OutlinePage } from "@/pages/OutlinePage";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
let locationPath = "";
function Where() {
  const location = useLocation();
  locationPath = `${location.pathname}${location.search}${location.hash}`;
  return null;
}

function Page({ path = "/app/books/book-1/planning" }: { path?: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/planning/*" element={<><OutlinePage /><Where /></>} />
        <Route path="/app/books/:bookId/planning/*" element={<><OutlinePage /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string>, path?: string) {
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page path={path} />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

vi.mock("@/autopilot/browserStore", async (original) => ({ ...await original<typeof import("@/autopilot/browserStore")>(), createBrowserBookStore: () => mocks.store }));

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.book = { ...BOOK };
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.pause = vi.fn(async () => undefined);
  mocks.runtime.refresh = vi.fn(async () => null);
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
});
afterEach(() => {
  cleanup();
  useSaveStore.setState({ current: null, parts: {} });
});

const NOW = new Date("2026-11-28T08:00:00.000Z");
const BIBLE = "/app/books/book-1/planning/bible";

async function bible(files: Record<string, string>, path = BIBLE) {
  await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), ...files }, path);
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-bible]");
    if (!found) throw new Error("not read yet");
    return found;
  });
}

/** Opens what holds an anchor of the Bible (its accordion, and the disclosure inside it when it is one) and gives the element of the anchor. */
function reveal(root: HTMLElement, anchor: string): HTMLElement {
  for (const id of BIBLE_ANCHORS[anchor]) {
    const toggle = root.querySelector<HTMLElement>(`[id="${id}-toggle"]`)!;
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  }
  return root.querySelector<HTMLElement>(`[id="${anchor}"]`)!;
}
/** Opens the form that adds a decision. */
const openCapture = (section: HTMLElement) => {
  const opener = within(section).getByRole("button", { name: t("bibleStudio.decisions.add.open") });
  if (opener.getAttribute("aria-expanded") !== "true") fireEvent.click(opener);
};

const content = (result: unknown) => (result as { content: string }).content;
/** A log with two decisions (one locked) and one open question. */
function log(): string {
  let text = content(captureDecision(null, { decision: "Elio is the keeper's son.", reason: "The second act depends on it.", chapters: [3], by: "author", status: "locked" }, NOW));
  text = content(captureDecision(text, { decision: "Mara leaves in the end.", by: "brainstorming" }, NOW));
  return text.replace(/\n---\n/, "\nquestions:\n  - { id: q-001, question: Who sent the letter?, by: director, date: 2026-11-27 }\n---\n");
}

describe("the decisions and the open questions", () => {
  it("lists the log with who made each decision and what it covers, and locks one at the author's word: the file is written, a lock is the author's act", async () => {
    const root = await bible({ "bible/decisions.md": log() });
    const section = reveal(root, "bible-decisions");
    const rows = [...section.querySelectorAll<HTMLElement>("[data-decision]")];
    expect(rows.map((row) => [row.dataset.decision, row.dataset.decisionStatus])).toEqual([["d-001", "locked"], ["d-002", "open"]]);
    expect(rows[0]).toHaveTextContent("Elio is the keeper's son.");
    expect(rows[0]).toHaveTextContent("Why: The second act depends on it.");
    expect(rows[0]).toHaveTextContent("Covers: chapters 3");
    expect(rows[1]).toHaveTextContent("by Brainstorming");
    fireEvent.click(within(section).getByRole("button", { name: t("bibleStudio.decisions.lockFor", { id: "d-002" }) }));
    await waitFor(() => expect(readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value.decisions.map((decision) => decision.status)).toEqual(["locked", "locked"]));
    expect(await within(section).findByText(`${t("bibleStudio.decisions.locking", { id: "d-002" })} ${t("design.bible.savedIn", { file: "bible/decisions.md" })}`)).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: t("bibleStudio.decisions.unlockFor", { id: "d-001" }) }));
    await waitFor(() => expect(readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value.decisions.map((decision) => decision.status)).toEqual(["open", "locked"]));
    // The filter shows only the locked ones.
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.decisions.filterLabel")), { target: { value: "locked" } });
    expect([...section.querySelectorAll<HTMLElement>("[data-decision]")].map((row) => row.dataset.decision)).toEqual(["d-002"]);
  });

  it("says nothing of the personal server that runs the autopilot of a book: it knows the decisions, and a lock binds it", async () => {
    mocks.book = { ...BOOK, autopilotHost: "server" };
    useAutopilotStore.setState((state) => ({ server: { ...state.server, info: { features: [] } as never } }));
    const root = await bible({ "bible/decisions.md": log() });
    expect(reveal(root, "bible-decisions").querySelector("[data-decision='d-001']")).not.toBeNull();
    expect(root.querySelector("[data-server-without-decisions]")).toBeNull();
    expect(within(reveal(root, "bible-decisions")).queryByRole("alert")).toBeNull();
  });

  it("captures a decision with its chapters and the phrases it forbids, open or locked at once, in a book that has no log yet", async () => {
    const root = await bible({});
    const section = reveal(root, "bible-decisions");
    expect(section).toHaveTextContent(t("bibleStudio.decisions.empty"));
    openCapture(section);
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.decisions.add.decision")), { target: { value: "The sea is never named." } });
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.decisions.add.chapters")), { target: { value: "1, 2; 2" } });
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.decisions.add.avoid")), { target: { value: "the Atlantic\nthe North Sea" } });
    fireEvent.click(within(section).getByRole("button", { name: t("bibleStudio.decisions.add.captureLocked") }));
    await waitFor(() => expect(mocks.store.files.has("bible/decisions.md")).toBe(true));
    const [decision] = readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value.decisions;
    expect(decision).toMatchObject({ id: "d-001", decision: "The sea is never named.", by: "author", status: "locked", chapters: [1, 2], avoid: ["the Atlantic", "the North Sea"] });
    await waitFor(() => expect(section.querySelector("[data-decision='d-001'][data-decision-status='locked']")).not.toBeNull());
    expect(within(section).getByLabelText(t("bibleStudio.decisions.add.decision"))).toHaveValue("");
  });

  it("says what a form is missing instead of a button that stays off, and writes nothing without it", async () => {
    const root = await bible({ "bible/decisions.md": log() });
    const section = reveal(root, "bible-decisions");
    const before = mocks.store.files.get("bible/decisions.md");
    openCapture(section);
    const capture = within(section).getByRole("button", { name: t("bibleStudio.decisions.add.capture") });
    expect(capture).toBeEnabled();
    fireEvent.click(capture);
    const decision = within(section).getByLabelText(t("bibleStudio.decisions.add.decision"));
    expect(decision).toHaveAttribute("aria-invalid", "true");
    expect(decision).toHaveAccessibleDescription(t("bibleStudio.decisions.add.missing"));
    expect(document.activeElement).toBe(decision);
    fireEvent.change(decision, { target: { value: "The sea" } });
    expect(decision, "typing clears what was missing").not.toHaveAttribute("aria-invalid");

    fireEvent.click(within(section).getByRole("button", { name: t("bibleStudio.questions.askSend") }));
    expect(within(section).getByLabelText(t("bibleStudio.questions.askLabel"))).toHaveAccessibleDescription(t("bibleStudio.questions.askMissing"));
    const question = section.querySelector<HTMLElement>("[data-question='q-001']")!;
    fireEvent.click(within(question).getByRole("button", { name: t("bibleStudio.questions.send") }));
    expect(within(question).getByLabelText(t("bibleStudio.questions.answerFor", { id: "q-001" }))).toHaveAccessibleDescription(t("bibleStudio.questions.answerMissing"));
    expect(mocks.store.files.get("bible/decisions.md"), "nothing is written").toBe(before);
  });

  it("says why a save of the Bible is off while nothing changed", async () => {
    const root = await bible({});
    const themes = reveal(root, "bible-themes");
    const save = within(themes).getByRole("button", { name: t("design.bible.themes.save") });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(t("bibleStudio.save.nothing"));
  });

  it("answers an open question, and records the answer as a locked decision when the author says so", async () => {
    const root = await bible({ "bible/decisions.md": log() });
    reveal(root, "bible-decisions");
    const questions = root.querySelector<HTMLElement>("[data-bible-questions]")!;
    expect(questions.querySelector("[data-question='q-001']")).toHaveTextContent("Who sent the letter?");
    expect(questions.querySelector("[data-question='q-001']")).toHaveTextContent("by the director");
    fireEvent.change(within(questions).getByLabelText(t("bibleStudio.questions.answerFor", { id: "q-001" })), { target: { value: "The harbour master." } });
    fireEvent.click(within(questions).getByLabelText(t("bibleStudio.questions.alsoDecision")));
    fireEvent.click(within(questions).getByRole("button", { name: t("bibleStudio.questions.send") }));
    await waitFor(() => expect(readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value.questions[0].status).toBe("answered"));
    const value = readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value;
    expect(value.questions[0].answer).toBe("The harbour master.");
    expect(value.decisions[value.decisions.length - 1]).toMatchObject({ decision: "The harbour master.", status: "locked", by: "author" });
  });

  it("saves independent decision drafts in one write so every draft is kept", async () => {
    const root = await bible({});
    const section = reveal(root, "bible-decisions");
    openCapture(section);
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.decisions.add.decision")), { target: { value: "The bell is a warning, not an alarm." } });
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.questions.askLabel")), { target: { value: "Who rings the bell?" } });
    await triggerCurrentSave();
    await waitFor(() => {
      const value = readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value;
      expect(value.decisions).toHaveLength(1);
      expect(value.questions).toHaveLength(1);
    });
    const value = readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value;
    expect(value.decisions[0].decision).toBe("The bell is a warning, not an alarm.");
    expect(value.questions[0].question).toBe("Who rings the bell?");
  });

  it("does not overwrite a log that changed elsewhere: it says so, reads it again, and nothing is lost", async () => {
    const root = await bible({ "bible/decisions.md": log() });
    const section = reveal(root, "bible-decisions");
    // Another tab locks a decision first.
    mocks.store.files.set("bible/decisions.md", setDecisionStatus(log(), "d-002", "locked")!);
    fireEvent.click(within(section).getByRole("button", { name: t("bibleStudio.decisions.lockFor", { id: "d-002" }) }));
    expect(await within(section).findByText(t("design.bible.conflict"))).toBeInTheDocument();
    expect(readBibleDecisions(mocks.store.files.get("bible/decisions.md")).value.decisions[1].status).toBe("locked");
  });
});

describe("the threads of the Bible", () => {
  const V1 = "---\ntype: bible\nthreads:\n  - id: t-001\n    title: The lamp\n    setup: { chapter: 2 }\n    status: open\n---\n";

  it("says a threads file of the old format at the top and in its threads, lists none of them, adds nothing to it, and offers its conversion, which writes nothing until it is confirmed", async () => {
    const root = await bible({ "bible/threads.md": V1 });
    const [problem] = readNarrativeThreads(V1).problems;
    const top = within(root).getByText(t("design.bible.unreadableTitle")).closest("[role='alert']") as HTMLElement;
    expect(top).toHaveTextContent("bible/threads.md");
    expect(top).toHaveTextContent(problem);
    const section = reveal(root, "bible-threads");
    const said = await within(section).findByText(t("network.threads.unreadable"));
    expect(said.closest("[role='alert']")).toHaveTextContent(problem);
    expect(within(section).queryByRole("button", { name: /The lamp/ })).toBeNull();
    expect(within(section).queryByRole("group", { name: t("network.threads.add.legend") })).toBeNull();
    const upgrade = within(section).getByRole("region", { name: t("network.upgrade.title") });
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.upgrade.preview") }));
    expect(within(upgrade).getByText(t("network.upgrade.report", { threads: 1, points: 1 }))).toBeInTheDocument();
    expect(mocks.store.files.get("bible/threads.md")).toBe(V1);
  });

  it("adds a thread in the multi-point format from the Bible, and lists it with the way to its points", async () => {
    const root = await bible({});
    const section = reveal(root, "bible-threads");
    expect(await within(section).findByText(t("network.threads.empty"))).toBeInTheDocument();
    const form = within(section).getByRole("group", { name: t("network.threads.add.legend") });
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.title")), { target: { value: "The keeper's lamp" } });
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.kind")), { target: { value: "mystery" } });
    fireEvent.click(within(form).getByRole("button", { name: t("network.threads.add.submit") }));
    await waitFor(() => expect(mocks.store.files.has("bible/threads.md")).toBe(true));
    const written = mocks.store.files.get("bible/threads.md")!;
    expect(parseMarkdown(written).frontmatter.schema_version).toBe(2);
    expect(readNarrativeThreads(written).value.threads).toEqual([expect.objectContaining({ id: "t-001", title: "The keeper's lamp", kind: "mystery", status: "open", points: [] })]);
    expect(await within(section).findByRole("button", { name: t("network.panel.edit", { thread: "The keeper's lamp" }) })).toBeInTheDocument();
  });
});

describe("tone and audience, the timeline and the guidelines", () => {
  it("saves the audience beside the tone, keeping what the file has", async () => {
    const root = await bible({ "bible/themes.md": "---\ntype: bible\nid: bible:themes\nthemes:\n  - truth\ntone: Tense\nowner: me\n---\n\nMy notes.\n" });
    const section = reveal(root, "bible-themes");
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.themes.audience")), { target: { value: "Adults who read slow mysteries" } });
    fireEvent.click(within(section).getByRole("button", { name: t("design.bible.themes.save") }));
    await waitFor(() => expect(mocks.store.files.get("bible/themes.md")).toContain("audience: Adults who read slow mysteries"));
    expect(mocks.store.files.get("bible/themes.md")).toMatch(/owner: me[\s\S]*My notes\./);
  });

  it("registers the Bible editors with the page-wide Save action", async () => {
    const root = await bible({});
    const section = reveal(root, "bible-themes");
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.themes.audience")), { target: { value: "Young adults" } });
    await waitFor(() => expect(useSaveStore.getState().current?.dirty).toBe(true));
    expect(within(root).getByLabelText(t("bibleStudio.themes.audience"))).toHaveValue("Young adults");
    await triggerCurrentSave();
    await waitFor(() => expect(mocks.store.files.get("bible/themes.md")).toContain("audience: Young adults"));
  });

  it("does not adopt a new file hash underneath an edited Bible form", async () => {
    const before = "---\ntype: bible\nthemes: [truth]\ntone: Tense\n---\n\nMy notes.\n";
    const root = await bible({ "bible/themes.md": before });
    const section = reveal(root, "bible-themes");
    fireEvent.change(within(section).getByLabelText(t("bibleStudio.themes.audience")), { target: { value: "Adults" } });
    const elsewhere = "---\ntype: bible\nthemes: [mercy]\ntone: Tense\naudience: Another tab\n---\n\nTheir notes.\n";
    mocks.store.files.set("bible/themes.md", elsewhere);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(within(section).getByLabelText(t("bibleStudio.themes.audience"))).toHaveValue("Adults"));
    fireEvent.click(within(section).getByRole("button", { name: t("design.bible.themes.save") }));
    expect(await within(section).findByText(t("design.bible.conflict"))).toBeInTheDocument();
    expect(mocks.store.files.get("bible/themes.md")).toBe(elsewhere);
    fireEvent.click(within(section).getByRole("button", { name: t("design.bible.reloadDraft") }));
    await waitFor(() => expect(within(section).getByLabelText(t("bibleStudio.themes.audience"))).toHaveValue("Another tab"));
  });

  it("shows the events of the timeline in the order of their dates, with their chapter, and what the checks say when an event disagrees with its chapter", async () => {
    const root = await bible({
      "timelines/events/fair.md": "---\ntype: timeline-event\ntitle: The fair\ndate: 1348-06-01\nparticipants: [Mira Vale]\n---\n\nThe fair opens.\n",
      "timelines/events/storm.md": "---\ntype: timeline-event\ntitle: The great storm\ndate: 1348-03-15\nreveal_in: chapter:002-storm\n---\n\nThe storm.\n",
      "timelines/events/ghost.md": "---\ntype: timeline-event\ntitle: An undated event\n---\n",
      [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "Storm", body: "x", design: wholeDesignPatch({ goal: "g", pov: ["Mira Vale"], events: ["e"], ending: "x", time: "1348-04-02" }), origin: "author" }),
      "characters/mira-vale.md": "---\ntype: character\nname: Mira Vale\n---\n",
    });
    const section = reveal(root, "bible-timeline");
    expect([...section.querySelectorAll<HTMLElement>("[data-timeline-event]")].map((row) => row.dataset.timelineEvent)).toEqual(["storm", "fair", "ghost"]);
    const storm = section.querySelector<HTMLElement>("[data-timeline-event='storm']")!;
    expect(storm).toHaveTextContent("1348-03-15");
    expect(storm).toHaveTextContent(t("bibleStudio.timeline.chapter", { number: 2 }));
    await waitFor(() => expect(storm).toHaveTextContent("The timeline event «The great storm», anchored to chapter 2, has another date than the time of the chapter"));
    expect(section.querySelector("[data-timeline-event='ghost']")).toHaveTextContent(t("bibleStudio.timeline.noDate"));
  });

  it("edits a guideline in place, keeping its frontmatter", async () => {
    const root = await bible({ "guidelines/voice.md": "---\ntype: guideline\ntitle: The voice\nkeep: yes\n---\n\nWrite plainly.\n" });
    const section = reveal(root, "bible-guidelines");
    const item = section.querySelector<HTMLElement>("[data-guideline='voice']")!;
    expect(item).toHaveTextContent("The voice");
    fireEvent.click(within(item).getByText("The voice"));
    fireEvent.change(within(item).getByLabelText(t("bibleStudio.guidelines.text", { title: "The voice" })), { target: { value: "Write plainly.\nNever use adverbs." } });
    fireEvent.click(within(item).getByRole("button", { name: t("bibleStudio.guidelines.save", { title: "The voice" }) }));
    await waitFor(() => expect(mocks.store.files.get("guidelines/voice.md")).toContain("Never use adverbs."));
    expect(mocks.store.files.get("guidelines/voice.md")).toMatch(/title: The voice[\s\S]*keep: yes/);
  });
});

describe("the design of every chapter, at once", () => {
  const entry = (number: number, design: Record<string, unknown>) => serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `Summary ${number}`, design: wholeDesignPatch(design), origin: "author" });

  async function seeded() {
    return bible({
      [outlineChapterPath(1)]: entry(1, { goal: "Open", pov: ["Mira Vale"], events: ["She lands"], ending: "A door closes", cliffhanger: true, notes: "Slow" }),
      [outlineChapterPath(2)]: entry(2, { goal: "Turn", pov: ["Mira Vale"], events: ["The storm"] }),
      [outlineChapterPath(3)]: entry(3, { clues: ["A wet footprint"] }),
    });
  }

  it("is a table with a row for each chapter and a column for each field, the gaps in the needed fields marked in words", async () => {
    const root = await seeded();
    reveal(root, "bible-table");
    const table = await waitFor(() => {
      const found = root.querySelector<HTMLElement>("[data-design-table] table");
      if (!found) throw new Error("not loaded");
      return found;
    });
    expect(within(table).getAllByRole("columnheader")).toHaveLength(18);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(table.querySelector("[data-design-row='1'] [data-field]")).toBeNull();
    const second = table.querySelector<HTMLElement>("[data-design-row='2']")!;
    // Chapter 2 has no ending: a needed field, a gap marked in words for a screen reader and in colour.
    const gaps = [...second.querySelectorAll<HTMLElement>("td[data-gap='key']")];
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toHaveTextContent(`${t("outline.design.fields.ending")} of chapter 2: ${t("bibleStudio.table.gap")}`);
    expect(table.querySelectorAll("[data-design-row='3'] td[data-gap='key']")).toHaveLength(4);
    expect(root.querySelector("[data-design-table] [role='region']")).toHaveAttribute("tabindex", "0");
  });

  it("filters the chapters: the search, only the gaps in a needed field, only the chapters missing one field, only those with a finding", async () => {
    const root = await seeded();
    reveal(root, "bible-table");
    const view = await waitFor(() => {
      const found = root.querySelector<HTMLElement>("[data-design-table]");
      if (!found || !found.querySelector("table")) throw new Error("not loaded");
      return found;
    });
    const rows = () => [...view.querySelectorAll<HTMLElement>("tbody tr")].map((row) => row.dataset.designRow);
    expect(rows()).toEqual(["1", "2", "3"]);
    fireEvent.click(within(view).getByLabelText(t("bibleStudio.table.filters.gaps")));
    expect(rows()).toEqual(["2", "3"]);
    fireEvent.click(within(view).getByLabelText(t("bibleStudio.table.filters.gaps")));
    fireEvent.change(within(view).getByLabelText(t("bibleStudio.table.filters.field")), { target: { value: "ending" } });
    expect(rows()).toEqual(["2", "3"]);
    fireEvent.change(within(view).getByLabelText(t("bibleStudio.table.filters.field")), { target: { value: "" } });
    fireEvent.change(within(view).getByLabelText(t("bibleStudio.table.filters.search")), { target: { value: "footprint" } });
    expect(rows()).toEqual(["3"]);
    expect(within(view).getByRole("status")).toHaveTextContent(t("bibleStudio.table.caption", { shown: 1, total: 3 }));
    fireEvent.change(within(view).getByLabelText(t("bibleStudio.table.filters.search")), { target: { value: "nothing like this" } });
    expect(within(view).getByText(t("bibleStudio.table.nothing"))).toBeInTheDocument();
    fireEvent.click(within(view).getByRole("button", { name: t("bibleStudio.table.filters.reset") }));
    expect(rows()).toEqual(["1", "2", "3"]);
  });

  it("opens a chapter in the Synopsis from its row, and says nothing but that no chapter has a design when none has", async () => {
    const root = await seeded();
    reveal(root, "bible-table");
    const view = await waitFor(() => {
      const found = root.querySelector<HTMLElement>("[data-design-table] table");
      if (!found) throw new Error("not loaded");
      return found;
    });
    fireEvent.click(within(view).getByRole("button", { name: t("bibleStudio.table.show", { number: 2 }) }));
    await waitFor(() => expect(locationPath).toBe("/app/books/book-1/planning#outline-chapter-2"));
    cleanup();
    const bare = await bible({ [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "One", body: "x", origin: "author" }) });
    expect(reveal(bare, "bible-table")).toHaveTextContent(t("bibleStudio.table.empty"));
  });
});

describe("the findings of the checks and the spoilers in written text", () => {
  it("filters the findings by severity, and says them in Italian when the interface is in Italian", async () => {
    await i18n.changeLanguage("it");
    const root = await bible({
      "secrets/the-wreck.md": "---\ntype: secret\ntitle: Il naufragio\nreveal_in: chapter:003-x\n---\n\nIl custode lo ha affondato.\n",
      [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "Due", body: "x", design: wholeDesignPatch({ goal: "g", pov: ["Mara"], events: ["e"], ending: "x", reveals: ["secret:the-wreck", "Il naufragio"] }), origin: "author" }),
      [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "Tre", body: "x", design: wholeDesignPatch({ goal: "g", pov: ["Mara"], events: ["e"], ending: "x" }), origin: "author" }),
    });
    const checks = reveal(root, "bible-checks");
    await waitFor(() => expect(checks.querySelector("[data-design-finding='reveal-too-early']")).not.toBeNull());
    expect(checks).toHaveTextContent("Il capitolo 2 fa scoprire al lettore il segreto «Il naufragio», che si rivela solo dal capitolo 3");
    fireEvent.change(within(checks).getByLabelText(t("bibleStudio.decisions.filterLabel")), { target: { value: "all" } });
    const all = checks.querySelectorAll("[data-design-finding]").length;
    fireEvent.change(within(checks).getByLabelText(t("bibleStudio.decisions.filterLabel")), { target: { value: "warning" } });
    const warnings = [...checks.querySelectorAll<HTMLElement>("[data-design-finding]")];
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.length).toBeLessThanOrEqual(all);
    expect(warnings.every((row) => row.dataset.findingSeverity === "warning")).toBe(true);
  });

  it("reads the written chapters when the author asks, and lists a sentence that states a secret before its reveal", async () => {
    const truth = "The keeper scuttled the Aurora himself, to hide the smuggled silver beneath the lighthouse.";
    const root = await bible({
      "secrets/the-wreck.md": `---\ntype: secret\ntitle: The wreck of the Aurora\nreveal_in: chapter:005-the-reveal\n---\n\n${truth}\n`,
      "chapters/002-the-pier/chapter.md": "---\ntype: chapter\nid: chapter:002-the-pier\nnumber: 2\ntitle: The pier\n---\n\n# The pier\n",
      "chapters/002-the-pier/001-dinner.md": `---\ntype: paragraph\nid: paragraph:002-the-pier:001-dinner\nchapter: chapter:002-the-pier\nnumber: 1\ntitle: Dinner\n---\n\nTam said it plainly. ${truth}\n`,
    });
    const checks = reveal(root, "bible-checks");
    reveal(root, "bible-spoilers");
    const button = await within(checks).findByRole("button", { name: t("bibleStudio.checks.spoilers.run") });
    expect(checks.querySelector("[data-design-finding='spoiler-in-prose']")).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(checks.querySelector("[data-design-finding='spoiler-in-prose']")).not.toBeNull());
    expect(checks).toHaveTextContent("The written text of chapter 2 states the secret «The wreck of the Aurora» before its reveal (chapter 5)");
    expect(checks.querySelector("[data-spoiler-summary]")).toHaveTextContent("Read 1 written chapters: 1 possible early statements.");
  });
});

describe("the Studio says what the book has agreed", () => {
  it("counts the locked decisions, the open questions and the findings in one closed line, and opens the Bible", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), "bible/decisions.md": log() }, "/app/books/book-1/planning/studio");
    const agreed = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-studio-agreed]");
      if (!found) throw new Error("not read yet");
      return found;
    });
    // The counts are its summary, there while it is closed.
    const summary = agreed.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(summary).toHaveTextContent(t("bibleStudio.studio.title"));
    expect(summary.querySelector("[data-agreed='locked']")).toHaveTextContent("1 locked decision");
    expect(summary.querySelector("[data-agreed='questions']")).toHaveTextContent("1 open question");
    expect(within(agreed).queryByRole("button", { name: t("bibleStudio.studio.open") })).toBeNull();
    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(await within(agreed).findByRole("button", { name: t("bibleStudio.studio.open") }));
    await screen.findByRole("heading", { name: t("design.bible.title") });
    expect(locationPath).toBe("/app/books/book-1/planning/bible");
  });
});
