import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { captureDecision, proposeVisionItems, readBibleDecisions, serializeBibleThemes, serializeBibleWorld, setVisionItemStatus, type OutlineChapterEntry } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import i18n from "@/i18n";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import "@/i18n/constitution";
import { BibleTab } from "@/components/outline/bible/BibleTab";
import { storeOutlineSource } from "@/outline/outlineSource";
import { polyfillRadix } from "./helpers/radix";

// The Bible tab as the author meets it: an overview and one line for each part, every part closed until it is opened or linked to, and the common path (read a rule, lock it, answer a question, add a decision, read a warning
// and go to its chapter) one or two actions away.

const NOW = new Date("2026-11-28T08:00:00.000Z");
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const content = (result: unknown) => (result as { content: string }).content;
let hash = "";
let shown: number[] = [];
let synopsis = 0;
function Where() {
  hash = useLocation().hash;
  return null;
}

function decisionsLog(count = 2): string {
  let text: string | null = null;
  for (let index = 1; index <= count; index += 1) text = content(captureDecision(text, { decision: `Decision number ${index}.`, by: "author", status: index === 1 ? "locked" : "open" }, NOW));
  return (text as string).replace(/\n---\n/, "\nquestions:\n  - { id: q-001, question: Who sent the letter?, by: director, date: 2026-11-27 }\n  - { id: q-002, question: Where is the silver?, by: autopilot, date: 2026-11-27 }\n---\n");
}

function visionFile(): string {
  let text = content(proposeVisionItems(null, [
    { section: "experience", text: "The reader feels the cold before they understand it." },
    { section: "boundaries", text: "No graphic violence." },
    { section: "principles", text: "Every reveal is paid for by a clue." },
    { section: "principles", text: "Let the lamp carry the grief." },
  ], "director", NOW));
  for (const id of ["v-001", "v-002"]) text = setVisionItemStatus(text, id, "author", { by: "author" }, NOW);
  text = setVisionItemStatus(text, "v-003", "locked", { by: "author" }, NOW);
  return text;
}

const entry = (number: number, design: OutlineChapterEntry["design"]): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title: `Chapter ${number}`, body: "", origin: "author", contentDigest: "", intact: true, frontmatter: {}, design });

const FILES = () => ({
  "bible/vision.md": visionFile(),
  "bible/decisions.md": decisionsLog(),
  "bible/themes.md": serializeBibleThemes({ themes: ["truth", "grief"], tone: "Quiet", audience: "Adults" }),
  "bible/world.md": serializeBibleWorld({ rules: ["Glass remembers", "No magic", "The lamp never goes out"] }),
  "characters/mara-voss.md": "---\ntype: character\nname: Mara Voss\n---\n\n# Mara Voss\n\nA glassmaker.",
  "locations/harbour.md": "---\ntype: location\nname: The Harbour\n---\n\n# The Harbour\n\nSalt.",
  "secrets/the-letter.md": "---\ntype: secret\ntitle: The Letter\n---\n\nNobody read it.",
  "secrets/the-wreck.md": "---\ntype: secret\ntitle: The wreck\nreveal_in: chapter:004\n---\n\nHe sank it.",
  "guidelines/voice.md": "---\ntype: guideline\ntitle: Voice\n---\n\nWrite plainly.",
  "timelines/events/storm.md": "---\ntype: timeline-event\ntitle: The storm\ndate: 1348-03-15\nreveal_in: chapter:002\n---\n\nThe storm.",
});

let store: MemoryBookStore;
function mount(files: Record<string, string> = FILES(), initial = "/planning/bible", entries: OutlineChapterEntry[] = [entry(1, { goal: "g", pov: ["Mara"], events: ["e"], ending: "x" }), entry(2, { goal: "g", pov: ["Mara"], events: ["e"], ending: "x", time: "1348-04-02" })]) {
  store = new MemoryBookStore(files);
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <BibleTab bookId="book-1" source={storeOutlineSource(store)} entries={entries} state={null} refreshKey="1" onShowEntry={(number) => shown.push(number)} onShowSynopsis={() => { synopsis += 1; }} />
      <Where />
    </MemoryRouter>,
  );
}
const ready = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>("[data-bible]");
  if (!found) throw new Error("not read yet");
  return found;
});
const accordion = (key: string) => document.querySelector<HTMLElement>(`[data-bible-accordion="bible-${key}"]`)!;
const toggle = (key: string) => within(accordion(key)).getAllByRole("button")[0];
const summaryOf = (key: string) => accordion(key).querySelector("[data-bible-summary]")!;

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  shown = [];
  synopsis = 0;
  hash = "";
});
afterEach(() => cleanup());

describe("the Bible opens on an overview and one line for each part", () => {
  it("says the figures of what the book has agreed, the Constitution in three lines and the one thing to do next", async () => {
    mount();
    const root = await ready();
    const overview = root.querySelector<HTMLElement>("[data-bible-overview]")!;
    expect(within(overview).getByRole("heading", { name: t("bibleStudio.studio.title") })).toBeInTheDocument();
    expect(overview.querySelector("[data-figure='binding']")).toHaveTextContent("3 binding rules in the Constitution");
    expect(overview.querySelector("[data-figure='locked']")).toHaveTextContent("1 locked decision");
    expect(overview.querySelector("[data-figure='questions']")).toHaveTextContent("2 open questions");
    expect(overview.querySelector("[data-figure='findings']")).toHaveTextContent(/finding/);
    const lines = overview.querySelectorAll("[data-bible-glance] li");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent("The reader feels the cold before they understand it.");
    // The proposal of the director waits first.
    const next = overview.querySelector("[data-bible-next]")!;
    expect(next).toHaveAttribute("data-bible-next", "proposals");
    expect(next).toHaveTextContent("Judge 1 proposal for the Constitution");
  });

  it("gives every part a summary in its header, readable while it is closed: the counts, and what needs the author", async () => {
    mount();
    await ready();
    expect(summaryOf("constitution")).toHaveTextContent("3 binding rules · 1 proposal to judge");
    expect(summaryOf("decisions")).toHaveTextContent("2 decisions, 1 locked · 2 open questions");
    expect(summaryOf("shape")).toHaveTextContent("2 themes · tone set · 3 world rules");
    expect(summaryOf("canon")).toHaveTextContent("1 character · 1 place");
    expect(summaryOf("secrets")).toHaveTextContent("2 secrets · 1 without a chapter that reveals it");
    expect(summaryOf("threads")).toHaveTextContent(t("design.bible.summary.threadsEmpty"));
    expect(summaryOf("timeline")).toHaveTextContent("1 event");
    expect(summaryOf("guidelines")).toHaveTextContent("1 guideline");
    expect(summaryOf("checks")).toHaveTextContent(/warning/);
  });

  it("keeps every part closed until it is opened: the header is a button that says what it opens, and the panel is not read before", async () => {
    mount();
    await ready();
    for (const key of ["constitution", "decisions", "shape", "canon", "secrets", "threads", "timeline", "guidelines", "checks"]) {
      const button = toggle(key);
      expect(button, key).toHaveAttribute("aria-expanded", "false");
      const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
      expect(panel, key).toHaveAttribute("hidden");
      expect(panel.children, `${key} draws nothing before it is opened`).toHaveLength(0);
    }
    fireEvent.click(toggle("decisions"));
    expect(toggle("decisions")).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(toggle("decisions").getAttribute("aria-controls")!)!;
    expect(panel).not.toHaveAttribute("hidden");
    expect(panel).toHaveTextContent("Decision number 1.");
    expect(panel.querySelector("[data-bible-read-by]")).toHaveTextContent(t("design.bible.readBy.decisions"));
    fireEvent.click(toggle("decisions"));
    expect(panel, "closing keeps what was drawn, so a draft is never lost").toHaveAttribute("hidden");
  });

  it("opens the part that holds a figure, and the next action opens the part that needs the author", async () => {
    mount();
    const root = await ready();
    fireEvent.click(root.querySelector("[data-figure='questions']")!);
    await waitFor(() => expect(toggle("decisions")).toHaveAttribute("aria-expanded", "true"));
    expect(hash).toBe("#bible-decisions");
    fireEvent.click(within(root.querySelector<HTMLElement>("[data-bible-next]")!).getByRole("button", { name: t("design.bible.next.proposalsAction") }));
    await waitFor(() => expect(toggle("constitution")).toHaveAttribute("aria-expanded", "true"));
  });

  it("says nothing waits when nothing does, and starts a book with nothing written on its Constitution", async () => {
    mount({ "bible/themes.md": serializeBibleThemes({ themes: ["truth"] }), "bible/world.md": serializeBibleWorld({ rules: ["Glass remembers"] }) });
    const root = await ready();
    expect(root.querySelector("[data-bible-next]")).toHaveAttribute("data-bible-next", "none");
    expect(root.querySelector("[data-bible-next]")).toHaveTextContent(t("design.bible.next.none"));
    cleanup();
    mount({});
    const bare = await ready();
    expect(bare.querySelector("[data-bible-next]")).toHaveAttribute("data-bible-next", "start");
    expect(bare.querySelector("[data-bible-glance]")).toHaveTextContent(t("design.bible.overview.constitutionEmpty"));
    expect(summaryOf("constitution")).toHaveTextContent(t("design.bible.summary.constitutionEmpty"));
    expect(summaryOf("decisions")).toHaveTextContent(t("design.bible.summary.decisionsEmpty"));
  });

  it("says its summaries in Italian when the interface is in Italian", async () => {
    await i18n.changeLanguage("it");
    try {
      mount();
      await ready();
      expect(summaryOf("decisions")).toHaveTextContent("2 decisioni, 1 bloccata · 2 domande aperte");
      expect(summaryOf("constitution")).toHaveTextContent("3 regole vincolanti · 1 proposta da giudicare");
      expect(document.querySelector("[data-bible-overview] [data-figure='locked']")).toHaveTextContent("1 decisione bloccata");
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});

describe("a link to an anchor opens what holds it", () => {
  it.each<[string, string[], string]>([
    ["#bible-decisions", ["decisions"], "bible-decisions"],
    ["#bible-questions", ["decisions"], "bible-questions"],
    ["#bible-world", ["shape"], "bible-world"],
    ["#bible-themes", ["shape"], "bible-themes"],
    ["#bible-cast", ["canon"], "bible-cast"],
    ["#bible-guidelines", ["guidelines"], "bible-guidelines"],
    ["#bible-premise", ["shape"], "bible-premise"],
    ["#bible-table", ["checks"], "bible-table"],
  ])("%s opens %j and draws its anchor", async (anchor, keys, id) => {
    mount(FILES(), `/planning/bible${anchor}`);
    await ready();
    for (const key of keys) await waitFor(() => expect(toggle(key)).toHaveAttribute("aria-expanded", "true"));
    for (const other of ["constitution", "decisions", "shape", "canon", "secrets", "timeline", "guidelines", "checks"].filter((key) => !keys.includes(key))) expect(toggle(other), other).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(document.getElementById(id)).not.toBeNull());
    const element = document.getElementById(id)!;
    expect(element.closest("[hidden]"), "the anchor is in view, not inside a closed part").toBeNull();
  });

  it("opens the disclosure of the premise and of the table with their own button", async () => {
    mount(FILES(), "/planning/bible#bible-premise");
    await ready();
    const premise = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-bible-disclosure='bible-premise']");
      if (!found) throw new Error("not drawn");
      return found;
    });
    expect(within(premise).getByRole("button", { name: new RegExp(t("design.bible.sections.premise")) })).toHaveAttribute("aria-expanded", "true");
    expect(toggle("checks"), "the table of the designs is in the checks, which stay closed").toHaveAttribute("aria-expanded", "false");
  });

  it("opens nothing for an anchor that is not the Bible's", async () => {
    mount(FILES(), "/planning/bible#outline-chapter-3");
    await ready();
    expect(document.querySelectorAll("[data-bible-accordion][data-state='open']")).toHaveLength(0);
  });
});

describe("the common path", () => {
  it("locks a decision and says what it saved and where; the focus stays on the button", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("decisions"));
    const row = document.querySelector<HTMLElement>("[data-decision='d-002']")!;
    fireEvent.click(within(row).getByRole("button", { name: t("bibleStudio.decisions.lockFor", { id: "d-002" }) }));
    await waitFor(() => expect(readBibleDecisions(store.files.get("bible/decisions.md")).value.decisions.map((decision) => decision.status)).toEqual(["locked", "locked"]));
    expect(await screen.findByText(`${t("bibleStudio.decisions.locking", { id: "d-002" })} ${t("design.bible.savedIn", { file: "bible/decisions.md" })}`)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole("button", { name: t("bibleStudio.decisions.unlockFor", { id: "d-002" }) })));
    // The overview counts it at once.
    expect(document.querySelector("[data-figure='locked']")).toHaveTextContent("2 locked decisions");
  });

  it("puts the open questions first, answers one, says where it saved, and brings the focus back to the questions", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("decisions"));
    const questions = document.getElementById("bible-questions")!;
    const list = document.querySelector<HTMLElement>("[data-bible-decisions]")!;
    expect(questions.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING, "the questions come before the decisions").toBeTruthy();
    expect(within(questions).getByRole("heading", { name: t("bibleStudio.questions.title", { count: 2 }) })).toBeInTheDocument();
    fireEvent.change(within(questions).getByLabelText(t("bibleStudio.questions.answerFor", { id: "q-001" })), { target: { value: "The harbour master." } });
    fireEvent.click(within(questions.querySelector<HTMLElement>("[data-question='q-001']")!).getByRole("button", { name: t("bibleStudio.questions.send") }));
    await waitFor(() => expect(readBibleDecisions(store.files.get("bible/decisions.md")).value.questions[0].status).toBe("answered"));
    expect(await within(questions).findByText(t("design.bible.savedIn", { file: "bible/decisions.md" }), { exact: false })).toBeInTheDocument();
    await waitFor(() => expect(within(questions).getByRole("heading", { name: t("bibleStudio.questions.title", { count: 1 }) })).toHaveFocus());
    // The answered one is kept, closed, with the others answered.
    expect(questions.querySelector("[data-bible-answered]")).toHaveTextContent(t("bibleStudio.questions.answeredList", { count: 1 }));
  });

  it("adds a decision from a form that is closed until asked, with its details closed too", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("decisions"));
    const opener = screen.getByRole("button", { name: t("bibleStudio.decisions.add.open") });
    expect(opener).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText(t("bibleStudio.decisions.add.decision")).closest("form")).toHaveAttribute("hidden");
    fireEvent.click(opener);
    expect(opener).toHaveAttribute("aria-expanded", "true");
    const decision = screen.getByLabelText(t("bibleStudio.decisions.add.decision"));
    await waitFor(() => expect(decision).toHaveFocus());
    const details = screen.getByRole("button", { name: t("bibleStudio.decisions.add.details") });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(details.getAttribute("aria-controls")!)).toHaveAttribute("hidden");
    fireEvent.click(details);
    expect(screen.getByLabelText(t("bibleStudio.decisions.add.chapters"))).toBeVisible();
    fireEvent.change(decision, { target: { value: "The bell is a warning." } });
    fireEvent.click(screen.getByRole("button", { name: t("bibleStudio.decisions.add.captureLocked") }));
    await waitFor(() => expect(readBibleDecisions(store.files.get("bible/decisions.md")).value.decisions.slice(-1)[0]).toMatchObject({ decision: "The bell is a warning.", status: "locked", by: "author" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(opener).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the six most recent decisions of a long log, and all of them on demand", async () => {
    mount({ "bible/decisions.md": decisionsLog(20) });
    await ready();
    fireEvent.click(toggle("decisions"));
    const ids = () => [...document.querySelectorAll<HTMLElement>("[data-bible-decisions] [data-decision]")].map((row) => row.dataset.decision);
    expect(ids()).toEqual(["d-015", "d-016", "d-017", "d-018", "d-019", "d-020"]);
    const more = screen.getByRole("button", { name: t("bibleStudio.decisions.showAll", { count: 20, hidden: 14 }) });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(ids()).toHaveLength(20);
    expect(more).toHaveAttribute("aria-expanded", "true");
  });

  it("lists the warnings before what is only to look at, and goes to the chapter of a warning", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("checks"));
    const list = document.querySelector<HTMLElement>("[data-bible-checks]")!;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-design-finding]")];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.dataset.findingSeverity === "warning"), "only the warnings at first").toBe(true);
    expect(screen.getByLabelText(t("bibleStudio.decisions.filterLabel"))).toHaveValue("warning");
    const jump = within(list).getAllByRole("button", { name: /^Show chapter \d+$/ })[0];
    const number = Number(/\d+/.exec(jump.textContent!)![0]);
    fireEvent.click(jump);
    expect(shown).toEqual([number]);
    // All of them one choice away.
    fireEvent.change(screen.getByLabelText(t("bibleStudio.decisions.filterLabel")), { target: { value: "all" } });
    expect(list.querySelectorAll("[data-design-finding]").length).toBeGreaterThan(rows.length);
  });

  it("cuts a long list of findings and says how many are left", async () => {
    const many = Array.from({ length: 20 }, (_, index) => entry(index + 1, { goal: "g" }));
    mount({ "bible/themes.md": serializeBibleThemes({ themes: ["truth"] }) }, "/planning/bible", many);
    await ready();
    fireEvent.click(toggle("checks"));
    const rows = () => document.querySelectorAll("[data-bible-checks] [data-design-finding]").length;
    expect(rows()).toBe(12);
    const more = screen.getByRole("button", { name: t("design.bible.checks.more", { count: 8 }) });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(rows()).toBe(20);
  });

  it("keeps the secrets, the canon and the timeline of the book one open away, each with its own way to the page or the chapter", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("canon"));
    expect(within(accordion("canon")).getByRole("link", { name: t("design.bible.open", { name: "Mara Voss" }) })).toHaveAttribute("href", "/app/books/book-1/canon/characters/mara-voss");
    fireEvent.click(toggle("secrets"));
    expect(accordion("secrets").querySelector("[data-bible-secret='the-wreck'] [data-secret-reveal]")).toHaveTextContent("chapter 4");
    fireEvent.click(toggle("timeline"));
    fireEvent.click(within(accordion("timeline")).getByRole("button", { name: t("bibleStudio.timeline.chapter", { number: 2 }) }));
    expect(shown).toEqual([2]);
    fireEvent.click(toggle("shape"));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(t("design.bible.sections.premise")) }));
    fireEvent.click(screen.getByRole("button", { name: t("design.bible.premise.editDescription") }));
    expect(synopsis).toBe(1);
  });
});

describe("what is not saved is obvious", () => {
  it("marks the header of a part with a draft, and clears it once saved, saying which file was written", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("shape"));
    const themes = document.getElementById("bible-themes")!;
    expect(accordion("shape").querySelector("[data-bible-dirty]")).toBeNull();
    fireEvent.change(within(themes).getByLabelText(t("bibleStudio.themes.audience")), { target: { value: "Young adults" } });
    await waitFor(() => expect(accordion("shape").querySelector("[data-bible-dirty]")).toHaveTextContent(t("design.bible.unsaved")));
    // The mark stays when the part is closed: the draft is still there.
    fireEvent.click(toggle("shape"));
    expect(accordion("shape").querySelector("[data-bible-dirty]")).not.toBeNull();
    expect(accordion("decisions").querySelector("[data-bible-dirty]")).toBeNull();
    fireEvent.click(toggle("shape"));
    fireEvent.click(within(themes).getByRole("button", { name: t("design.bible.themes.save") }));
    await waitFor(() => expect(store.files.get("bible/themes.md")).toContain("audience: Young adults"));
    expect(await within(themes).findByText(t("design.bible.savedIn", { file: "bible/themes.md" }))).toBeInTheDocument();
    await waitFor(() => expect(accordion("shape").querySelector("[data-bible-dirty]")).toBeNull());
  });

  it("says why a button is off, here and in the Constitution", async () => {
    mount();
    await ready();
    fireEvent.click(toggle("shape"));
    const save = within(document.getElementById("bible-themes")!).getByRole("button", { name: t("design.bible.themes.save") });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(t("bibleStudio.save.nothing"));
  });
});
