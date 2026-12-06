import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { graphCheckText, parseMarkdown, readNarrativeThreads, renderMarkdown, type GraphCheckFinding } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/network";
import { NetworkView } from "@/components/network/NetworkView";
import { ThreadsNetworkSection } from "@/components/network/ThreadsNetworkSection";
import type { BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

// The Network of a book: one structure, the engine's narrative graph, feeds the matrix of threads and arcs by chapter, the explorer of the graph, the
// timelines of knowledge and causes, the issues of the deterministic checks, the indicative curve and the preview of the impact of a change. What is
// shown is what the files say (read through the engine); what is written expects the file as it was read.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const BOOK_UID = "bk-book1aaaaaaa";
const BOOK4 = "bk-book4aaaaaaa";
const THREADS = "bible/threads.md";
const pad = (n: number) => String(n).padStart(3, "0");
const ch = (n: number) => `ch-c${String(n).padStart(6, "0")}`;
const sc = (n: number, s = 1) => `sc-s${pad(n)}${pad(s)}`;
const chapterAt = (n: number) => `chapter:${ch(n)}`;
const sceneAt = (n: number, s = 1) => `${chapterAt(n)}/scene:${sc(n, s)}`;
const md = (frontmatter: Record<string, unknown>, body = "") => renderMarkdown(frontmatter, body);
const CLUE_QUOTE = "The letter was dated the ninth of March.";
const RETURN_TEXT = "The door opened on the harbor wind.";
const TITLES: Record<number, string> = { 1: "The funeral", 8: "The letter", 21: "The return" };
const titleOf = (n: number) => TITLES[n] ?? `Chapter ${n}`;

function outlineFiles(count: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let n = 1; n <= count; n += 1) {
    const design = n === 8
      ? {
        goal: "The letter",
        pov: ["Elena Vale"],
        characters: ["Marco Dorr"],
        contract: {
          objective: "Elena finds the letter",
          must: [{ id: "must-1", text: "Elena reads the date on the letter", refs: ["character:elena"] }, { id: "must-2", text: "Marco is not told", refs: ["character:marco"] }],
          must_not: [{ id: "not-1", text: "Do not say that the father lives", refs: ["secret:father-alive"] }],
          may: [{ id: "may-1", text: "It rains" }],
        },
        scene_plan: [{ id: sc(8), title: "The drawer", pov: "character:elena", goal: "Find the letter", beats: ["She opens the drawer"] }],
        curve: { tension: 6, curiosity: 8, custom: { dread: 7 } },
      }
      : n === 9 ? { curve: { tension: 4 } } : undefined;
    files[`outline/chapters/${pad(n)}.md`] = md({ type: "outline-chapter", id: `outline-chapter:${pad(n)}`, number: n, title: titleOf(n), origin: "author", uid: ch(n), ...(design ? { design } : {}) }, `Event ${n}.`);
  }
  return files;
}

function writtenChapter(n: number, slug: string, text: string): Record<string, string> {
  const folder = `${pad(n)}-${slug}`;
  return {
    [`chapters/${folder}/chapter.md`]: md({ type: "chapter", id: `chapter:${folder}`, number: n, title: titleOf(n), uid: ch(n) }, `# ${titleOf(n)}`),
    [`chapters/${folder}/001-scene.md`]: md({ type: "paragraph", id: `paragraph:${folder}:001-scene`, chapter: `chapter:${folder}`, number: 1, title: "Scene 1", uid: sc(n, 1) }, text),
  };
}

function threadsV2(): string {
  return md({
    type: "bible", id: "bible:threads", title: "Threads", schema_version: 2,
    threads: [
      {
        id: "t-001", title: "The father's fate", kind: "mystery", priority: "essential", status: "active", secret_ref: "secret:father-alive", character_refs: ["character:elena"],
        points: [
          { id: "p-setup00001", role: "setup", target: chapterAt(1), instruction: "The funeral of Elena's father." },
          { id: "p-setup00003", role: "setup", target: chapterAt(3), instruction: "His watch is not in the coffin." },
          { id: "p-clue000008", role: "clue", target: sceneAt(8), threads: ["t-002"], instruction: "A letter in his hand, dated after the funeral.", prose_status: "verified", evidence: { quote: CLUE_QUOTE, ref: sceneAt(8) } },
          { id: "p-redh000010", role: "red_herring", target: chapterAt(10), instruction: "Marco suspects that Elena killed him." },
          { id: "p-part000018", role: "partial_payoff", target: chapterAt(18), instruction: "Someone has been tending his grave." },
          { id: "p-payo000021", role: "payoff", target: chapterAt(21), instruction: "Elena's father walks into the harbor, alive." },
          { id: "p-payo000022", role: "payoff", target: chapterAt(22), instruction: "Why he hid: the debt to the harbor." },
        ],
      },
      {
        id: "t-002", title: "Elena and Marco", kind: "relationship", priority: "important", status: "active", character_refs: ["character:elena", "character:marco"],
        points: [
          { id: "p-rel0000002", role: "setup", target: chapterAt(2), instruction: "They meet at the funeral." },
          { id: "p-rel0000020", role: "payoff", target: chapterAt(20), instruction: "Marco asks Elena to forgive him." },
        ],
      },
      {
        id: "t-003", title: "The lighthouse promise", kind: "promise", priority: "important", status: "open", expected_resolution: { book: `book:${BOOK4}` },
        points: [
          { id: "p-prom000005", role: "promise", target: chapterAt(5), instruction: "Elena swears to light the lamp again." },
          { id: "p-prom0b4003", role: "payoff", target: `book:${BOOK4}/chapter:ch-b4000003`, instruction: "The lamp is lit again." },
        ],
      },
      { id: "t-004", title: "The missing key", kind: "setup", priority: "important", status: "open", points: [{ id: "p-key0000004", role: "setup", target: chapterAt(4), instruction: "A key nobody can place." }] },
      { id: "t-005", title: "The flashback", kind: "subplot", priority: "minor", status: "open", points: [{ id: "p-fb00000002", role: "payoff", target: chapterAt(2) }, { id: "p-fb00000006", role: "setup", target: chapterAt(6) }] },
    ],
  }, "The threads of the book.");
}

// The threads file as an older Narrarium wrote it: one setup and one payoff per thread, no `schema_version`. The engine reads it only once converted.
const V1 = `---
type: bible
id: bible:threads
title: Setups and payoffs
custom_file_key: keep me
threads:
  - id: t-001
    title: The keeper's watch
    setup: { chapter: 3, note: The watch stops at midnight. }
    payoff: { chapter: 9, note: The watch is found on the wreck. }
    status: paid
    color: blue
  - id: t-002
    title: The letter nobody opens
    setup: { chapter: 4, note: A letter nobody opens. }
    status: open
---

Notes the author keeps.
`;

function bookFiles(overrides: Record<string, string | null> = {}): Record<string, string> {
  const files: Record<string, string | null> = {
    ...seedBookFiles({ chapters: 0 }),
    "book.md": md({ type: "book", id: "book", title: "The Glass Harbor", language: "en", uid: BOOK_UID }, "# Book"),
    ...outlineFiles(24),
    ...writtenChapter(8, "the-letter", `Elena opened the drawer. ${CLUE_QUOTE} She folded it twice.`),
    ...writtenChapter(21, "the-return", RETURN_TEXT),
    [THREADS]: threadsV2(),
    "bible/arcs.md": md({
      type: "bible", id: "bible:arcs", title: "Arcs",
      arcs: [{
        id: "arc-elena00001", title: "Elena learns to trust", kind: "character", subject_refs: ["character:elena"],
        stages: [
          { id: "p-stage00001", target: chapterAt(8), kind: "test", state: "She hides the letter", change: "She chooses silence" },
          { id: "p-stage00002", target: chapterAt(21), kind: "transformation", state: "She trusts Marco", change: "She speaks" },
        ],
      }],
    }),
    "bible/knowledge.md": md({
      type: "bible", id: "bible:knowledge", title: "Knowledge",
      propositions: [{
        id: "kn-father0001", statement: "Elena's father is alive", truth: true, secret_ref: "secret:father-alive", visibility: "private",
        holders: [
          { who: "character:elena", state: "knows", from: chapterAt(1) },
          { who: "character:marco", state: "believes_false", belief: "Elena killed her father", from: chapterAt(10) },
          { who: "reader", state: "suspects", from: chapterAt(18) },
          { who: "reader", state: "knows", from: chapterAt(21) },
        ],
      }],
    }),
    "characters/elena.md": md({ type: "character", id: "character:elena", name: "Elena Vale" }, "Elena."),
    "characters/marco.md": md({ type: "character", id: "character:marco", name: "Marco Dorr" }, "Marco."),
    "secrets/father-alive.md": md({ type: "secret", id: "secret:father-alive", title: "The father is alive", reveal_in: chapterAt(21), holders: ["character:elena"] }, "He faked his death."),
    "timelines/events/the-storm.md": md({ type: "timeline-event", id: "timeline-event:the-storm", title: "The storm", date: "1899-03-01", causes: ["timeline-event:the-wreck"] }),
    "timelines/events/the-wreck.md": md({ type: "timeline-event", id: "timeline-event:the-wreck", title: "The wreck", date: "1899-03-02", enables: [chapterAt(8)] }),
    ...overrides,
  };
  return Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== null));
}

let store: MemoryBookStore;

function show(props: Partial<Parameters<typeof NetworkView>[0]> = {}) {
  return render(
    <MemoryRouter>
      <NetworkView book={BOOK} branch="main" refreshKey="r1" language={i18n.language} {...props} />
    </MemoryRouter>,
  );
}

async function ready() {
  await screen.findByRole("table", { name: t("network.matrix.label") });
}

const cell = (column: string, chapter: number | string) => document.querySelector(`[data-network-cell][data-column="${column}"][data-chapter="${chapter}"]`) as HTMLElement | null;
const panel = () => document.querySelector("[data-network-panel]") as HTMLElement;
const tab = (key: string) => screen.getByRole("tab", { name: t(`network.tabs.${key}`) });

beforeEach(async () => {
  store = new MemoryBookStore(bookFiles());
  mocks.store = store;
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the matrix of the network (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows a thread's several setups, its clue, red herring, partial payoff and two payoffs, each in its own cell, and the point it shares in both threads (A45)", async () => {
    show();
    await ready();
    expect(screen.getByRole("heading", { level: 2, name: t("network.title") })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /The father's fate/ })).toBeInTheDocument();
    const roles: Array<[number, string]> = [[1, "setup"], [3, "setup"], [8, "clue"], [10, "red_herring"], [18, "partial_payoff"], [21, "payoff"], [22, "payoff"]];
    for (const [chapter, role] of roles) {
      const found = cell("thread:t-001", chapter);
      expect(found, `chapter ${chapter}`).not.toBeNull();
      expect(found!).toHaveTextContent(t(`network.roles.${role}`));
    }
    expect(cell("thread:t-001", 2)).toBeNull();
    // One record, two threads: the clue of chapter 8 is in the cell of each of them, and says it is shared.
    expect(cell("thread:t-002", 8)).toHaveTextContent(t("network.roles.clue"));
    fireEvent.click(cell("thread:t-002", 8)!);
    expect(within(panel()).getByText(t("network.panel.shared", { thread: "The father's fate" }))).toBeInTheDocument();
    // The arcs are columns of the matrix too.
    expect(cell("arc:arc-elena00001", 8)).toHaveTextContent(t("network.stageKinds.test"));
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("says, with icon and text, the design and the prose of a point apart: a point written and verified, with its evidence and the text to open, and one only designed (A47)", async () => {
    show();
    await ready();
    const clue = cell("thread:t-001", 8)!;
    expect(clue).toHaveAccessibleName(expect.stringContaining(t("network.matrix.pointSummary", { role: t("network.roles.clue"), design: t("network.designStatus.approved"), prose: t("network.proseStatus.verified") })));
    fireEvent.click(clue);
    const side = within(panel());
    expect(side.getByRole("heading", { name: t("network.panel.title", { column: "The father's fate", place: t("network.place.chapterTitled", { number: 8, title: "The letter" }) }) })).toBeInTheDocument();
    expect(side.getByText(t("network.statusLine.design", { status: t("network.designStatus.approved") }))).toBeInTheDocument();
    expect(side.getByText(t("network.statusLine.prose", { status: t("network.proseStatus.verified") }))).toBeInTheDocument();
    expect(side.getByText("A letter in his hand, dated after the funeral.")).toBeInTheDocument();
    expect(side.getByText(new RegExp(CLUE_QUOTE.replace(/\./g, "\\.")))).toBeInTheDocument();
    expect(side.getByRole("link", { name: t("network.panel.openText") })).toHaveAttribute("href", "/app/books/book-1/chapters/008-the-letter");

    fireEvent.click(cell("thread:t-001", 21)!);
    expect(side.getByText(t("network.statusLine.design", { status: t("network.designStatus.approved") }))).toBeInTheDocument();
    expect(side.getByText(t("network.statusLine.prose", { status: t("network.proseStatus.not_written") }))).toBeInTheDocument();
    expect(side.getByText(t("network.panel.noEvidence"))).toBeInTheDocument();
  });

  it("shows a point in another book of the saga as external, never in a chapter of this book", async () => {
    show();
    await ready();
    const external = cell("thread:t-003", "external")!;
    expect(external).toHaveTextContent(t("network.roles.payoff"));
    expect(screen.getByRole("rowheader", { name: t("network.matrix.external") })).toBeInTheDocument();
    fireEvent.click(external);
    expect(within(panel()).getAllByText(t("network.place.external", { ref: `book:${BOOK4}/chapter:ch-b4000003` })).length).toBeGreaterThan(0);
    expect(within(panel()).queryByRole("link", { name: t("network.panel.openText") })).toBeNull();
  });

  it("filters the threads and arcs by kind, and the points by their prose", async () => {
    show();
    await ready();
    fireEvent.change(screen.getByLabelText(t("network.matrix.filters.kind")), { target: { value: "promise" } });
    expect(screen.getByRole("columnheader", { name: /The lighthouse promise/ })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /The father's fate/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("network.matrix.filters.clear") }));
    fireEvent.change(screen.getByLabelText(t("network.matrix.filters.prose")), { target: { value: "verified" } });
    expect(cell("thread:t-001", 8)).not.toBeNull();
    expect(cell("thread:t-001", 1)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /The missing key/ })).toBeNull();
  });

  it("shows the scenes of a chapter on request, with the points of each scene", async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("network.matrix.showScenes", { number: 8 }) }));
    expect(cell("thread:t-001", `scene:${sc(8)}`)).toHaveTextContent(t("network.roles.clue"));
    // The chapter's own row keeps what is on the chapter as a whole: the stage of the arc.
    expect(cell("thread:t-001", 8)).toBeNull();
    expect(cell("arc:arc-elena00001", 8)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("network.matrix.hideScenes", { number: 8 }) }));
    expect(cell("thread:t-001", 8)).not.toBeNull();
  });
});

describe("a threads file that is not in the multi-point format", () => {
  beforeEach(() => {
    store = new MemoryBookStore(bookFiles({ [THREADS]: V1 }));
    mocks.store = store;
  });

  it("is said with the engine's problem, which says how to convert it: none of its threads is read, and nothing writes over it until the author converts it", async () => {
    const commit = vi.spyOn(store, "commit");
    show();
    await ready();
    const [problem] = readNarrativeThreads(V1).problems;
    expect(problem).toMatch(/can be converted/);
    const note = screen.getByText(t("network.filesProblems")).closest("[role='note']") as HTMLElement;
    expect(within(note).getByText(THREADS)).toBeInTheDocument();
    expect(note).toHaveTextContent(problem);
    expect(screen.queryByRole("columnheader", { name: /The keeper's watch/ })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /The letter nobody opens/ })).toBeNull();
    // The rest of the network is still read: the arc of the book is in the matrix.
    expect(cell("arc:arc-elena00001", 8)).toHaveTextContent(t("network.stageKinds.test"));
    const upgrade = document.querySelector("[data-network-upgrade]") as HTMLElement;
    expect(within(upgrade).getByRole("heading", { name: t("network.upgrade.title") })).toBeInTheDocument();
    expect(within(upgrade).getByRole("button", { name: t("network.upgrade.preview") })).toBeInTheDocument();
    expect(commit).not.toHaveBeenCalled();
    expect(store.files.get(THREADS)).toBe(V1);
  });

  it.each(["en", "it"] as const)("converts it on request (%s): a preview of what it does, then one commit that expects the file as it was read, and the threads are in the network", async (language) => {
    await act(async () => { await i18n.changeLanguage(language); });
    const onWritten = vi.fn();
    const commit = vi.spyOn(store, "commit");
    const read = await store.read(THREADS);
    show({ onWritten, language });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("network.upgrade.preview") }));
    const preview = document.querySelector("[data-network-upgrade-preview]") as HTMLElement;
    expect(preview).toHaveTextContent(t("network.upgrade.report", { threads: 2, points: 3 }));
    expect(preview).toHaveTextContent(t("network.upgrade.converted", { list: "t-001, t-002" }));
    expect(preview).toHaveTextContent(t("network.upgrade.resolved", { list: "t-001" }));
    expect(commit).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole("button", { name: t("network.upgrade.confirm") }));
    expect(await screen.findByText(t("network.upgrade.done"))).toBeInTheDocument();
    expect(commit).toHaveBeenCalledTimes(1);
    const [changes] = commit.mock.calls[0];
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: THREADS, expectedHash: read?.hash });
    // Ids, titles, notes, statuses, unknown keys and the notes of the file are kept; the chapters are named by their stable ids.
    const written = store.files.get(THREADS) ?? "";
    const reading = readNarrativeThreads(written);
    expect(reading.problems).toEqual([]);
    expect(reading.value.notes).toBe("Notes the author keeps.");
    expect(parseMarkdown(written).frontmatter.custom_file_key).toBe("keep me");
    const [watch, letter] = reading.value.threads;
    expect([watch.id, watch.title, watch.status, watch.extra]).toEqual(["t-001", "The keeper's watch", "resolved", { color: "blue" }]);
    expect(watch.points.map((point) => [point.id, point.role, point.target, point.proseStatus, point.instruction])).toEqual([
      ["p-t001setup", "setup", chapterAt(3), "to_verify", "The watch stops at midnight."],
      ["p-t001payoff", "payoff", chapterAt(9), "to_verify", "The watch is found on the wreck."],
    ]);
    expect(letter.points.map((point) => [point.id, point.target])).toEqual([["p-t002setup", chapterAt(4)]]);
    expect(onWritten).toHaveBeenCalled();
    // Read again, the threads are in the matrix and nothing is offered to convert.
    expect(await screen.findByRole("columnheader", { name: /The keeper's watch/ })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector("[data-network-upgrade]")).toBeNull());
  });

  it("converts nothing when the file changed since it was read, and reads the book again on request", async () => {
    show();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("network.upgrade.preview") }));
    const changed = V1.replace("Notes the author keeps.", "Notes changed meanwhile.");
    store.write(THREADS, changed);
    fireEvent.click(screen.getByRole("button", { name: t("network.upgrade.confirm") }));
    const upgrade = document.querySelector("[data-network-upgrade]") as HTMLElement;
    expect(await within(upgrade).findByText(t("network.conflict"))).toBeInTheDocument();
    expect(store.files.get(THREADS)).toBe(changed);
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.reload") }));
    await waitFor(() => expect(within(document.querySelector("[data-network-upgrade]") as HTMLElement).queryByText(t("network.conflict"))).toBeNull());
  });

  it("says why a file cannot be converted, and writes nothing", async () => {
    const broken = V1.replace("  - id: t-002\n    title: The letter nobody opens\n", "  - id: t-002\n");
    store = new MemoryBookStore(bookFiles({ [THREADS]: broken }));
    mocks.store = store;
    const commit = vi.spyOn(store, "commit");
    show();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("network.upgrade.preview") }));
    const upgrade = document.querySelector("[data-network-upgrade]") as HTMLElement;
    const alert = within(upgrade).getByRole("alert");
    expect(alert).toHaveTextContent(t("network.upgrade.refused"));
    expect(alert).toHaveTextContent("the thread t-002 has no title");
    expect(within(upgrade).queryByRole("button", { name: t("network.upgrade.confirm") })).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    expect(store.files.get(THREADS)).toBe(broken);
  });

  it("offers no conversion to a viewer who may not change the book", async () => {
    show({ canEdit: false });
    await ready();
    expect(document.querySelector("[data-network-upgrade]")).toBeNull();
  });
});

describe.each(["en", "it"] as const)("the issues of the network (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  const finding = (draft: Omit<GraphCheckFinding, "message">) => graphCheckText({ ...draft, message: "" }, language);

  it("lists a missing payoff and a payoff before its setup with the engine's texts, and filters them by severity (A46)", async () => {
    show({ language });
    await ready();
    fireEvent.click(tab("issues"));
    const missing = finding({ code: "missing_payoff", severity: "warning", refs: ["thread:t-004"], data: { variant: "none", thread: "The missing key" } });
    const order = finding({ code: "payoff_before_setup", severity: "warning", refs: [], data: { thread: "The flashback", payoffChapter: 2, setupChapter: 6 } });
    expect(await screen.findByText(missing)).toBeInTheDocument();
    expect(screen.getByText(order)).toBeInTheDocument();
    // A promise meant for a later book is no missing payoff.
    expect(screen.queryByText(finding({ code: "missing_payoff", severity: "warning", refs: [], data: { variant: "none", thread: "The lighthouse promise" } }))).toBeNull();
    const item = screen.getByText(missing).closest("[data-network-issue]") as HTMLElement;
    expect(within(item).getByText(t("network.severities.warning"))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(t("network.issues.severity")), { target: { value: "error" } });
    expect(screen.queryByText(missing)).toBeNull();
    fireEvent.change(screen.getByLabelText(t("network.issues.severity")), { target: { value: "warning" } });
    expect(screen.getByText(missing)).toBeInTheDocument();
  });

  it("starts a loop on an issue, or asks for a solution, through the editorial runs", async () => {
    const onStartLoop = vi.fn();
    show({ language, onStartLoop });
    await ready();
    fireEvent.click(tab("issues"));
    const missing = finding({ code: "missing_payoff", severity: "warning", refs: ["thread:t-004"], data: { variant: "none", thread: "The missing key" } });
    const item = (await screen.findByText(missing)).closest("[data-network-issue]") as HTMLElement;
    fireEvent.click(within(item).getByRole("button", { name: t("network.issues.startLoop") }));
    expect(onStartLoop).toHaveBeenLastCalledWith(expect.objectContaining({
      intent: "loop",
      scope: expect.objectContaining({ kind: "book", ref: "book:self" }),
      objective: t("network.issues.objectiveLoop", { message: missing }),
      finding: expect.objectContaining({ code: "missing_payoff", refs: ["thread:t-004"] }),
    }));
    fireEvent.click(within(item).getByRole("button", { name: t("network.issues.proposeSolution") }));
    expect(onStartLoop).toHaveBeenLastCalledWith(expect.objectContaining({ intent: "solution", preset: "finding-resolution", objective: t("network.issues.objectiveSolution", { message: missing }) }));
  });
});

describe("marking an issue intentional", () => {
  it("writes the exception with its reason into the point, expecting the file it read, and the check then calls it intentional", async () => {
    const before = await store.read(THREADS);
    show();
    await ready();
    fireEvent.click(tab("issues"));
    const text = graphCheckText({ code: "payoff_before_setup", severity: "warning", refs: [], message: "", data: { thread: "The flashback", payoffChapter: 2, setupChapter: 6 } }, "en");
    const item = (await screen.findByText(text)).closest("[data-network-issue]") as HTMLElement;
    fireEvent.click(within(item).getByRole("button", { name: t("network.issues.markIntentional") }));
    const confirm = within(item).getByRole("button", { name: t("network.issues.confirmIntentional") });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(item).getByLabelText(t("network.issues.reason")), { target: { value: "A cold open." } });
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(confirm);
    expect(await screen.findByText(t("network.issues.marked"))).toBeInTheDocument();
    expect(commit.mock.calls[0][0]).toEqual([expect.objectContaining({ path: THREADS, expectedHash: before!.hash })]);
    const point = readNarrativeThreads(store.files.get(THREADS)).value.threads.find((thread) => thread.id === "t-005")!.points.find((entry) => entry.id === "p-fb00000002")!;
    expect(point.intentional?.reason).toBe("A cold open.");
    const intentional = graphCheckText({ code: "payoff_before_setup", severity: "info", intentional: true, refs: [], message: "", data: { thread: "The flashback", payoffChapter: 2, setupChapter: 6, reason: "A cold open." } }, "en");
    const after = (await screen.findByText(intentional)).closest("[data-network-issue]") as HTMLElement;
    expect(within(after).getByText(t("network.issues.intentional"))).toBeInTheDocument();
    expect(within(after).getByText(t("network.severities.info"))).toBeInTheDocument();
  });

  it("is not offered to a viewer who may not change the book", async () => {
    show({ canEdit: false });
    await ready();
    fireEvent.click(tab("issues"));
    await screen.findByText(graphCheckText({ code: "payoff_before_setup", severity: "warning", refs: [], message: "", data: { thread: "The flashback", payoffChapter: 2, setupChapter: 6 } }, "en"));
    expect(screen.queryByRole("button", { name: t("network.issues.markIntentional") })).toBeNull();
  });
});

describe.each(["en", "it"] as const)("the timelines, the impact, the curve and the graph (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("follows what the reader and what a character know of a secret, in reading order: they differ (A48)", async () => {
    show({ language });
    await ready();
    fireEvent.click(tab("timelines"));
    const timeline = await screen.findByRole("list", { name: t("network.timelines.knowledge") });
    const steps = () => [...timeline.querySelectorAll("[data-network-step]")] as HTMLElement[];
    const stepAt = (label: string) => steps().find((step) => step.querySelector("[data-network-step-at]")?.textContent === label);
    const knows = t("network.timelines.entry", { state: t("network.knowledgeStates.knows"), statement: "The father is alive" });
    // The reader learns it with the reveal, in chapter 21; before, only suspects the proposition of the book.
    expect(stepAt(t("network.place.start"))).toBeUndefined();
    expect(stepAt(t("network.place.chapterTitled", { number: 21, title: "The return" }))).toHaveTextContent(knows);
    expect(stepAt(t("network.place.chapterTitled", { number: 18, title: "Chapter 18" }))).toHaveTextContent(t("network.timelines.entry", { state: t("network.knowledgeStates.suspects"), statement: "Elena's father is alive" }));
    // Elena holds the secret from the start.
    fireEvent.change(screen.getByLabelText(t("network.timelines.holder")), { target: { value: "character:elena" } });
    await waitFor(() => expect(stepAt(t("network.place.start"))).toHaveTextContent(knows));
    expect(stepAt(t("network.place.chapterTitled", { number: 21, title: "The return" }))).toBeUndefined();
    // The story's own time: the storm causes the wreck, which enables chapter 8.
    expect(screen.getByText(t("network.timelines.link", { cause: "The storm", kind: t("network.causalKinds.causes"), effect: "The wreck" }))).toBeInTheDocument();
    expect(screen.getByText(t("network.timelines.link", { cause: "The wreck", kind: t("network.causalKinds.enables"), effect: t("network.place.chapterTitled", { number: 8, title: "The letter" }) }))).toBeInTheDocument();
  });

  it("previews what removing a character touches: the chapter of her clue and the chapter of the payoff, the certain apart from the risks (A65)", async () => {
    show({ language });
    await ready();
    fireEvent.click(tab("impact"));
    fireEvent.change(await screen.findByLabelText(t("network.impact.search")), { target: { value: "Elena V" } });
    fireEvent.click(screen.getByRole("button", { name: /Elena Vale/ }));
    expect(screen.getByText(t("network.impact.selected", { label: "Elena Vale" }))).toBeInTheDocument();
    expect(screen.getByLabelText(t("network.impact.change"))).toHaveValue("remove");
    fireEvent.click(screen.getByRole("button", { name: t("network.impact.run") }));
    const chapters = await screen.findByRole("list", { name: t("network.impact.chapters") });
    expect(within(chapters).getByText(t("network.place.chapterTitled", { number: 8, title: "The letter" }))).toBeInTheDocument();
    expect(within(chapters).getByText(t("network.place.chapterTitled", { number: 21, title: "The return" }))).toBeInTheDocument();
    const certain = screen.getByRole("list", { name: t("network.impact.deterministic") });
    const risks = screen.getByRole("list", { name: t("network.impact.risks") });
    expect(within(certain).getAllByText(/The father's fate/).length).toBeGreaterThan(0);
    expect(within(certain).getAllByText(t("network.impact.kinds.arc")).length).toBeGreaterThan(0);
    expect(within(risks).getAllByText(t("network.impact.kinds.point")).length).toBeGreaterThan(0);
    expect(within(certain).queryByText(t("network.impact.kinds.point"))).toBeNull();
  });

  it("draws the curve as indicative, planned apart from what readers perceived, with where every value comes from (A69)", async () => {
    show({ language, perceived: [
      { chapter: "chapter:8", source: "simulated", reader: "Anna", values: { tension: 7 } },
      { chapter: chapterAt(8), source: "simulated", reader: "Bruno", values: { tension: 8 } },
    ] });
    await ready();
    fireEvent.click(tab("curve"));
    expect(await screen.findByText(t("network.curve.indicative"))).toBeInTheDocument();
    const table = screen.getByRole("table", { name: t("network.curve.title") });
    const row = within(table).getByRole("row", { name: new RegExp(t("network.place.chapterTitled", { number: 8, title: "The letter" })) });
    const number = (value: number) => new Intl.NumberFormat(language).format(value);
    expect(within(row).getByText(t("network.curve.value", { value: number(6) }))).toBeInTheDocument();
    expect(within(row).getByText(t("network.curve.fromEntry", { path: "outline/chapters/008.md" }))).toBeInTheDocument();
    expect(within(row).getByText(t("network.curve.value", { value: number(7.5) }))).toBeInTheDocument();
    expect(within(row).getByText(t("network.curve.fromReaders", { number: 2, readers: "Anna, Bruno" }))).toBeInTheDocument();
    expect(screen.getByRole("img", { name: t("network.curve.chart", { axis: t("network.curve.axes.tension"), chapters: 2 }) })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(t("network.curve.axis")), { target: { value: "dread" } });
    expect(within(screen.getByRole("table", { name: t("network.curve.title") })).getByText(t("network.curve.value", { value: 7 }))).toBeInTheDocument();
  });

  it("explores the graph around a node, level by level, and opens the page of a canon entry", async () => {
    show({ language });
    await ready();
    fireEvent.click(tab("graph"));
    fireEvent.change(await screen.findByLabelText(t("network.graph.search")), { target: { value: "Marco" } });
    fireEvent.click(screen.getByRole("button", { name: t("network.graph.focusOn", { label: "Marco Dorr" }) }));
    expect(screen.getByText(t("network.graph.focus", { label: "Marco Dorr" }))).toBeInTheDocument();
    const incoming = screen.getByRole("list", { name: t("network.graph.incoming") });
    expect(within(incoming).getByText(/Elena and Marco/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Marco Dorr/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("network.graph.openPage", { label: "Marco Dorr" }) })).toHaveAttribute("href", "/app/books/book-1/canon/characters/marco");
    const shown = () => Number(screen.getByTestId("network-graph-shown").getAttribute("data-shown"));
    const one = shown();
    fireEvent.change(screen.getByLabelText(t("network.graph.depth")), { target: { value: "2" } });
    await waitFor(() => expect(shown()).toBeGreaterThan(one));
  });
});

describe("the network of a volume of a saga", () => {
  it("says the order of the volumes, and keeps a point of a later volume outside this book's chapters", async () => {
    const onOpenChapter = vi.fn();
    show({ volumes: [{ uid: BOOK_UID, title: "The Glass Harbor" }, { uid: BOOK4, title: "The Lighthouse" }], onOpenChapter });
    await ready();
    expect(cell("thread:t-003", "external")).toHaveTextContent(t("network.roles.payoff"));
    fireEvent.click(cell("thread:t-003", 5)!);
    fireEvent.click(within(panel()).getByRole("button", { name: t("network.panel.openEntry") }));
    expect(onOpenChapter).toHaveBeenCalledWith(5);
    fireEvent.click(tab("timelines"));
    const volumes = await screen.findByRole("region", { name: t("network.timelines.volumes") });
    const items = within(volumes).getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual([`The Glass Harbor · ${t("network.timelines.thisBook")}`, "The Lighthouse"]);
  });
});

describe("the shell of the network", () => {
  it("moves between the views with the arrow keys, Home and End, and only the selected view is drawn", async () => {
    show();
    await ready();
    const matrix = tab("matrix");
    expect(matrix).toHaveAttribute("aria-selected", "true");
    matrix.focus();
    fireEvent.keyDown(matrix, { key: "ArrowRight" });
    expect(tab("graph")).toHaveAttribute("aria-selected", "true");
    expect(tab("graph")).toHaveFocus();
    expect(screen.queryByRole("table", { name: t("network.matrix.label") })).toBeNull();
    fireEvent.keyDown(tab("graph"), { key: "End" });
    expect(tab("impact")).toHaveFocus();
    fireEvent.keyDown(tab("impact"), { key: "ArrowRight" });
    expect(tab("matrix")).toHaveFocus();
    fireEvent.keyDown(tab("matrix"), { key: "ArrowLeft" });
    expect(tab("impact")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tab("impact"), { key: "Home" });
    expect(tab("matrix")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: t("network.tabs.matrix") })).toBeInTheDocument();
  });

  it("on a phone the side panel stacks under the matrix, and only the matrix scrolls sideways", async () => {
    show();
    await ready();
    const root = document.querySelector("[data-network]") as HTMLElement;
    expect(root.className).toMatch(/\bmin-w-0\b/);
    const layout = document.querySelector("[data-network-layout]") as HTMLElement;
    expect(layout.className).toMatch(/\bgrid-cols-1\b/);
    expect(layout.className).toMatch(/\blg:grid-cols-/);
    const scroll = document.querySelector("[data-network-scroll]") as HTMLElement;
    expect(scroll.className).toMatch(/\boverflow-x-auto\b/);
    expect(scroll.compareDocumentPosition(panel()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.querySelector('[role="tablist"]')!.className).toMatch(/\boverflow-x-auto\b/);
  });

  it("a book without threads, arcs or secrets says so instead of drawing an empty matrix", async () => {
    store = new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }) });
    mocks.store = store;
    show();
    expect(await screen.findByText(t("network.matrix.empty"))).toBeInTheDocument();
    fireEvent.click(tab("issues"));
    expect(await screen.findByText(t("network.issues.none"))).toBeInTheDocument();
  });
});

describe.each(["en", "it"] as const)("the editor of a thread's points (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  async function openEditor(chapter: number, thread: string, title: string) {
    show({ language });
    await ready();
    fireEvent.click(cell(`thread:${thread}`, chapter)!);
    fireEvent.click(within(panel()).getByRole("button", { name: t("network.panel.edit", { thread: title }) }));
    return screen.findByRole("dialog", { name: t("network.editor.title", { thread: title }) });
  }
  const pointIn = (dialog: HTMLElement, id: string) => dialog.querySelector(`[data-network-edit-point="${id}"]`) as HTMLElement;

  it("changes a role and an instruction, moves a point, abandons one, adds evidence and a new point, and writes version 2 expecting the file it read", async () => {
    const dialog = await openEditor(3, "t-001", "The father's fate");
    const setup = pointIn(dialog, "p-setup00003");
    fireEvent.change(within(setup).getByLabelText(t("network.editor.role")), { target: { value: "foreshadowing" } });
    fireEvent.change(within(setup).getByLabelText(t("network.editor.instruction")), { target: { value: "His watch is missing from the coffin." } });
    const partial = pointIn(dialog, "p-part000018");
    fireEvent.change(within(partial).getByLabelText(t("network.editor.chapter")), { target: { value: "19" } });
    expect(within(partial).getByText(t("network.editor.chapterTitle", { number: 19, title: "Chapter 19" }))).toBeInTheDocument();
    const herring = pointIn(dialog, "p-redh000010");
    fireEvent.click(within(herring).getByRole("button", { name: t("network.editor.abandon") }));
    expect(within(herring).getByText(t("network.editor.abandoned"))).toBeInTheDocument();
    const payoff = pointIn(dialog, "p-payo000021");
    fireEvent.change(within(payoff).getByLabelText(t("network.editor.prose")), { target: { value: "verified" } });
    expect(within(payoff).getByText(t("network.editor.verifiedWithout"))).toBeInTheDocument();
    fireEvent.click(within(payoff).getByRole("button", { name: t("network.editor.addEvidence") }));
    fireEvent.change(within(payoff).getByLabelText(t("network.editor.quote")), { target: { value: RETURN_TEXT } });
    expect(within(payoff).queryByText(t("network.editor.verifiedWithout"))).toBeNull();
    fireEvent.change(within(pointIn(dialog, "p-payo000022")).getByLabelText(t("network.editor.design")), { target: { value: "proposed" } });
    const add = within(dialog).getByRole("group", { name: t("network.editor.addTitle") });
    fireEvent.change(within(add).getByLabelText(t("network.editor.role")), { target: { value: "consequence" } });
    fireEvent.change(within(add).getByLabelText(t("network.editor.chapter")), { target: { value: "23" } });
    fireEvent.change(within(add).getByLabelText(t("network.editor.instruction")), { target: { value: "The harbor pays its debt." } });
    fireEvent.click(within(add).getByRole("button", { name: t("network.editor.addSubmit") }));

    const before = await store.read(THREADS);
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(within(dialog).getByRole("button", { name: t("network.editor.save") }));
    expect(await screen.findByText(t("network.editor.saved", { thread: "The father's fate" }))).toBeInTheDocument();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0]).toEqual([expect.objectContaining({ path: THREADS, expectedHash: before!.hash })]);
    const written = store.files.get(THREADS)!;
    const reading = readNarrativeThreads(written);
    expect(reading.problems).toEqual([]);
    expect(parseMarkdown(written).frontmatter.schema_version).toBe(2);
    expect(parseMarkdown(written).body).toBe("The threads of the book.");
    const fate = reading.value.threads.find((thread) => thread.id === "t-001")!;
    const byId = (id: string) => fate.points.find((point) => point.id === id)!;
    expect(byId("p-setup00003")).toMatchObject({ role: "foreshadowing", instruction: "His watch is missing from the coffin." });
    expect(byId("p-part000018").target).toBe(chapterAt(19));
    expect(byId("p-redh000010").designStatus).toBe("abandoned");
    expect(byId("p-payo000021")).toMatchObject({ proseStatus: "verified", evidence: expect.objectContaining({ quote: RETURN_TEXT, ref: chapterAt(21) }) });
    expect(byId("p-payo000022").designStatus).toBe("proposed");
    const added = fate.points[fate.points.length - 1];
    expect(added).toMatchObject({ role: "consequence", target: chapterAt(23), instruction: "The harbor pays its debt.", designStatus: "approved", proseStatus: "not_written" });
    expect(added.id).toMatch(/^p-[0-9a-z]{6,32}$/);
    // What was not edited stays as it was: the shared clue with its evidence, the other threads.
    expect(byId("p-clue000008")).toMatchObject({ threads: ["t-002"], proseStatus: "verified", evidence: expect.objectContaining({ quote: CLUE_QUOTE }) });
    expect(reading.value.threads.map((thread) => thread.id)).toEqual(["t-001", "t-002", "t-003", "t-004", "t-005"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(cell("thread:t-001", 19)).toHaveTextContent(t("network.roles.partial_payoff")));
  });

  it("lists the points a thread shares from another thread apart, to edit there", async () => {
    const dialog = await openEditor(2, "t-002", "Elena and Marco");
    expect(pointIn(dialog, "p-clue000008")).toBeNull();
    const shared = within(dialog).getByRole("list", { name: t("network.editor.sharedTitle") });
    expect(within(shared).getByText(t("network.editor.shared", { role: t("network.roles.clue"), place: t("network.place.sceneTitled", { chapter: 8, number: 1, title: "Scene 1" }), thread: "The father's fate" }))).toBeInTheDocument();
  });

  it("renames the thread and changes its kind, priority, status and description, written with its points in one commit", async () => {
    const dialog = await openEditor(4, "t-004", "The missing key");
    const thread = within(dialog).getByRole("group", { name: t("network.editor.thread.legend") });
    expect(within(thread).getByLabelText(t("network.editor.thread.title"))).toHaveValue("The missing key");
    fireEvent.change(within(thread).getByLabelText(t("network.editor.thread.title")), { target: { value: "The key to the vault" } });
    fireEvent.change(within(thread).getByLabelText(t("network.editor.thread.kind")), { target: { value: "mystery" } });
    fireEvent.change(within(thread).getByLabelText(t("network.editor.thread.priority")), { target: { value: "essential" } });
    fireEvent.change(within(thread).getByLabelText(t("network.editor.thread.status")), { target: { value: "active" } });
    fireEvent.change(within(thread).getByLabelText(t("network.editor.thread.description")), { target: { value: "Who hid it, and why." } });
    fireEvent.change(within(pointIn(dialog, "p-key0000004")).getByLabelText(t("network.editor.instruction")), { target: { value: "A key to the vault." } });
    const before = await store.read(THREADS);
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(within(dialog).getByRole("button", { name: t("network.editor.save") }));
    expect(await screen.findByText(t("network.editor.saved", { thread: "The key to the vault" }))).toBeInTheDocument();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0]).toEqual([expect.objectContaining({ path: THREADS, expectedHash: before!.hash })]);
    const reading = readNarrativeThreads(store.files.get(THREADS));
    expect(reading.problems).toEqual([]);
    const key = reading.value.threads.find((entry) => entry.id === "t-004")!;
    expect(key).toMatchObject({ title: "The key to the vault", kind: "mystery", priority: "essential", status: "active", description: "Who hid it, and why." });
    expect(key.points).toEqual([expect.objectContaining({ id: "p-key0000004", instruction: "A key to the vault." })]);
    expect(reading.value.threads.find((entry) => entry.id === "t-001")?.title).toBe("The father's fate");
    await waitFor(() => expect(screen.getByRole("columnheader", { name: /The key to the vault/ })).toBeInTheDocument());
  });

  it("does not save a thread without a title", async () => {
    const dialog = await openEditor(4, "t-004", "The missing key");
    const thread = within(dialog).getByRole("group", { name: t("network.editor.thread.legend") });
    const title = within(thread).getByLabelText(t("network.editor.thread.title"));
    fireEvent.change(title, { target: { value: "   " } });
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(within(thread).getByText(t("network.editor.thread.titleMissing"))).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: t("network.editor.save") })).toBeDisabled();
  });

  it("refuses a point the engine would not read back, and a chapter the book does not have, writing nothing", async () => {
    const dialog = await openEditor(4, "t-004", "The missing key");
    const key = pointIn(dialog, "p-key0000004");
    fireEvent.change(within(key).getByLabelText(t("network.editor.chapter")), { target: { value: "99" } });
    expect(within(key).getByText(t("network.editor.unknownChapter", { number: 99 }))).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: t("network.editor.save") })).toBeDisabled();
    fireEvent.change(within(key).getByLabelText(t("network.editor.chapter")), { target: { value: "4" } });
    fireEvent.change(within(key).getByLabelText(t("network.editor.instruction")), { target: { value: "x".repeat(4001) } });
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(within(dialog).getByRole("button", { name: t("network.editor.save") }));
    expect(await within(dialog).findByText(t("network.editor.invalid"))).toBeInTheDocument();
    expect(commit).not.toHaveBeenCalled();
  });

  it("writes nothing when the file changed since it was read, and reads the book again on request", async () => {
    const dialog = await openEditor(4, "t-004", "The missing key");
    fireEvent.change(within(pointIn(dialog, "p-key0000004")).getByLabelText(t("network.editor.instruction")), { target: { value: "A key to the vault." } });
    const changed = threadsV2().replace("The threads of the book.", "Notes changed meanwhile.");
    store.write(THREADS, changed);
    fireEvent.click(within(dialog).getByRole("button", { name: t("network.editor.save") }));
    expect(await within(dialog).findByText(t("network.conflict"))).toBeInTheDocument();
    expect(store.files.get(THREADS)).toBe(changed);
    fireEvent.click(within(dialog).getByRole("button", { name: t("network.reload") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe.each(["en", "it"] as const)("the threads, point by point, for the Bible (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  function showSection(props: Partial<Parameters<typeof ThreadsNetworkSection>[0]> = {}) {
    return render(<MemoryRouter><ThreadsNetworkSection book={BOOK} branch="main" refreshKey="r1" language={language} {...props} /></MemoryRouter>);
  }

  it("lists every thread with its points in reading order, its design apart from its prose, and opens the editor of its points", async () => {
    const onOpenNetwork = vi.fn();
    showSection({ onOpenNetwork });
    const toggle = await screen.findByRole("button", { name: /The father's fate/ });
    expect(toggle).toHaveTextContent(t("network.threads.points", { count: 7 }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const points = screen.getByRole("list", { name: t("network.threads.pointsOf", { thread: "The father's fate" }) });
    const items = within(points).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-network-role"))).toEqual(["setup", "setup", "clue", "red_herring", "partial_payoff", "payoff", "payoff"]);
    expect(items[2]).toHaveTextContent(t("network.place.sceneTitled", { chapter: 8, number: 1, title: "Scene 1" }));
    expect(within(items[2]).getByText(t("network.statusLine.prose", { status: t("network.proseStatus.verified") }))).toBeInTheDocument();
    // A point of another book is said as such, last.
    fireEvent.click(screen.getByRole("button", { name: /The lighthouse promise/ }));
    const promise = within(screen.getByRole("list", { name: t("network.threads.pointsOf", { thread: "The lighthouse promise" }) })).getAllByRole("listitem");
    expect(promise[promise.length - 1]).toHaveTextContent(t("network.place.external", { ref: `book:${BOOK4}/chapter:ch-b4000003` }));
    fireEvent.click(screen.getByRole("button", { name: t("network.panel.edit", { thread: "The father's fate" }) }));
    expect(await screen.findByRole("dialog", { name: t("network.editor.title", { thread: "The father's fate" }) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("network.editor.cancel") }));
    fireEvent.click(screen.getByRole("button", { name: t("network.threads.openNetwork") }));
    expect(onOpenNetwork).toHaveBeenCalled();
  });

  it("adds a thread in the multi-point format, expecting the file it read, and shows it open with the way to its points", async () => {
    const onWritten = vi.fn();
    showSection({ onWritten });
    await screen.findByRole("button", { name: /The father's fate/ });
    const form = screen.getByRole("group", { name: t("network.threads.add.legend") });
    const submit = within(form).getByRole("button", { name: t("network.threads.add.submit") });
    // A thread without a title is not written: the form says what is missing, and the title takes the focus.
    const empty = vi.spyOn(store, "commit");
    fireEvent.click(submit);
    const title = within(form).getByLabelText(t("network.threads.add.title"));
    expect(within(form).getByRole("alert")).toHaveTextContent(t("network.threads.add.missing"));
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(document.activeElement).toBe(title);
    expect(empty).not.toHaveBeenCalled();
    empty.mockRestore();
    fireEvent.change(title, { target: { value: "The harbor debt" } });
    expect(within(form).queryByRole("alert"), "typing the title clears what was missing").toBeNull();
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.kind")), { target: { value: "danger" } });
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.priority")), { target: { value: "minor" } });
    const before = await store.read(THREADS);
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(submit);
    expect(await screen.findByText(t("network.threads.add.added", { thread: "The harbor debt" }))).toBeInTheDocument();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0]).toEqual([expect.objectContaining({ path: THREADS, expectedHash: before!.hash })]);
    expect(onWritten).toHaveBeenCalledTimes(1);
    const written = store.files.get(THREADS)!;
    expect(parseMarkdown(written).frontmatter.schema_version).toBe(2);
    expect(parseMarkdown(written).body).toBe("The threads of the book.");
    const reading = readNarrativeThreads(written);
    expect(reading.problems).toEqual([]);
    expect(reading.value.threads.map((thread) => thread.id)).toEqual(["t-001", "t-002", "t-003", "t-004", "t-005", "t-006"]);
    expect(reading.value.threads[5]).toMatchObject({ id: "t-006", title: "The harbor debt", kind: "danger", priority: "minor", status: "open", points: [] });
    expect(within(form).getByLabelText(t("network.threads.add.title"))).toHaveValue("");
    // Read again, it is listed open, with no point yet and the editor of its points.
    const toggle = await waitFor(() => {
      const found = screen.getAllByRole("button", { name: /The harbor debt/ }).find((button) => button.hasAttribute("aria-expanded"));
      if (!found) throw new Error("not listed yet");
      return found;
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(t("network.threads.noPoints"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("network.panel.edit", { thread: "The harbor debt" }) }));
    expect(await screen.findByRole("dialog", { name: t("network.editor.title", { thread: "The harbor debt" }) })).toBeInTheDocument();
  });

  it("writes the first thread of a book that has none into a new bible/threads.md", async () => {
    store = new MemoryBookStore(bookFiles({ [THREADS]: null }));
    mocks.store = store;
    showSection();
    expect(await screen.findByText(t("network.threads.empty"))).toBeInTheDocument();
    const form = screen.getByRole("group", { name: t("network.threads.add.legend") });
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.title")), { target: { value: "The keeper's lamp" } });
    const commit = vi.spyOn(store, "commit");
    fireEvent.click(within(form).getByRole("button", { name: t("network.threads.add.submit") }));
    expect(await screen.findByText(t("network.threads.add.added", { thread: "The keeper's lamp" }))).toBeInTheDocument();
    expect(commit.mock.calls[0][0]).toEqual([expect.objectContaining({ path: THREADS, expectedHash: null })]);
    const written = store.files.get(THREADS)!;
    expect(parseMarkdown(written).frontmatter.schema_version).toBe(2);
    expect(readNarrativeThreads(written).value.threads).toEqual([expect.objectContaining({ id: "t-001", title: "The keeper's lamp", kind: "setup", priority: "important", status: "open", points: [] })]);
    expect(await screen.findByRole("button", { name: t("network.panel.edit", { thread: "The keeper's lamp" }) })).toBeInTheDocument();
    expect(screen.queryByText(t("network.threads.empty"))).toBeNull();
  });

  it("adds nothing when the file changed since it was read, and reads the book again on request", async () => {
    showSection();
    await screen.findByRole("button", { name: /The father's fate/ });
    const form = screen.getByRole("group", { name: t("network.threads.add.legend") });
    fireEvent.change(within(form).getByLabelText(t("network.threads.add.title")), { target: { value: "The harbor debt" } });
    const changed = threadsV2().replace("The threads of the book.", "Notes changed meanwhile.");
    store.write(THREADS, changed);
    fireEvent.click(within(form).getByRole("button", { name: t("network.threads.add.submit") }));
    expect(await screen.findByText(t("network.conflict"))).toBeInTheDocument();
    expect(store.files.get(THREADS)).toBe(changed);
    fireEvent.click(screen.getByRole("button", { name: t("network.reload") }));
    await waitFor(() => expect(screen.queryByText(t("network.conflict"))).toBeNull());
  });

  it("says a file of the old format with the engine's problem, lists none of its threads, adds nothing to it, and offers its conversion: once converted, its threads are listed", async () => {
    store = new MemoryBookStore(bookFiles({ [THREADS]: V1 }));
    mocks.store = store;
    const commit = vi.spyOn(store, "commit");
    const onWritten = vi.fn();
    showSection({ onWritten });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(t("network.threads.unreadable"));
    expect(alert).toHaveTextContent(readNarrativeThreads(V1).problems[0]);
    expect(screen.queryByRole("button", { name: /The keeper's watch/ })).toBeNull();
    expect(screen.queryByRole("group", { name: t("network.threads.add.legend") })).toBeNull();
    expect(screen.queryByText(t("network.threads.empty"))).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    expect(store.files.get(THREADS)).toBe(V1);
    const upgrade = document.querySelector("[data-network-upgrade]") as HTMLElement;
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.upgrade.preview") }));
    expect(within(upgrade).getByText(t("network.upgrade.report", { threads: 2, points: 3 }))).toBeInTheDocument();
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.upgrade.confirm") }));
    expect(await screen.findByRole("button", { name: /The keeper's watch/ })).toBeInTheDocument();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(readNarrativeThreads(store.files.get(THREADS)).problems).toEqual([]);
    expect(onWritten).toHaveBeenCalled();
    expect(screen.getByRole("group", { name: t("network.threads.add.legend") })).toBeInTheDocument();
    expect(document.querySelector("[data-network-upgrade]")).toBeNull();
  });

  it("is read-only for a viewer who may not change the book", async () => {
    showSection({ canEdit: false });
    fireEvent.click(await screen.findByRole("button", { name: /The father's fate/ }));
    expect(screen.queryByRole("group", { name: t("network.threads.add.legend") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("network.panel.edit", { thread: "The father's fate" }) })).toBeNull();
  });

  it("says when the book has no thread", async () => {
    store = new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }) });
    mocks.store = store;
    showSection();
    expect(await screen.findByText(t("network.threads.empty"))).toBeInTheDocument();
  });
});
