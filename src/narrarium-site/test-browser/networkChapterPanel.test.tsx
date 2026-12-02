import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/network";
import { ChapterNetworkPanel } from "@/components/network/ChapterNetworkPanel";
import type { BookEntry } from "@/types/settings";

// The network of one chapter, next to its text: what leads to it, what it must plant, recall and pay off, what depends on it, what it must not reveal
// yet, its obligations and what its characters do not know, and how much of what is designed is written. A chapter nothing reaches says so.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const pad = (n: number) => String(n).padStart(3, "0");
const ch = (n: number) => `ch-c${String(n).padStart(6, "0")}`;
const sc = (n: number, s = 1) => `sc-s${pad(n)}${pad(s)}`;
const chapterAt = (n: number) => `chapter:${ch(n)}`;
const md = (frontmatter: Record<string, unknown>, body = "") => renderMarkdown(frontmatter, body);
const TITLES: Record<number, string> = { 8: "The letter", 21: "The return" };
const titleOf = (n: number) => TITLES[n] ?? `Chapter ${n}`;

function bookFiles(): Record<string, string> {
  const files: Record<string, string> = {
    ...seedBookFiles({ chapters: 0 }),
    "book.md": md({ type: "book", id: "book", title: "The Glass Harbor", language: "en", uid: "bk-book1aaaaaaa" }, "# Book"),
    "chapters/008-the-letter/chapter.md": md({ type: "chapter", id: "chapter:008-the-letter", number: 8, title: "The letter", uid: ch(8) }, "# The letter"),
    "chapters/008-the-letter/001-scene.md": md({ type: "paragraph", id: "paragraph:008-the-letter:001-scene", chapter: "chapter:008-the-letter", number: 1, title: "The drawer", uid: sc(8) }, "Elena opened the drawer."),
    "bible/threads.md": md({
      type: "bible", id: "bible:threads", title: "Threads", schema_version: 2,
      threads: [
        {
          id: "t-001", title: "The father's fate", kind: "mystery", status: "active", secret_ref: "secret:father-alive",
          points: [
            { id: "p-setup00001", role: "setup", target: chapterAt(1), instruction: "The funeral of Elena's father." },
            { id: "p-clue000008", role: "clue", target: `${chapterAt(8)}/scene:${sc(8)}`, threads: ["t-002"], instruction: "A letter dated after the funeral.", prose_status: "verified", evidence: { quote: "Elena opened the drawer.", ref: `${chapterAt(8)}/scene:${sc(8)}` } },
            { id: "p-call000008", role: "reminder", target: chapterAt(8), instruction: "The watch again, on the table." },
            { id: "p-payo000021", role: "payoff", target: chapterAt(21), instruction: "He walks in, alive." },
          ],
        },
        { id: "t-002", title: "Elena and Marco", kind: "relationship", status: "active", points: [{ id: "p-rel0000002", role: "setup", target: chapterAt(2), instruction: "They meet." }] },
      ],
    }),
    "bible/arcs.md": md({ type: "bible", id: "bible:arcs", title: "Arcs", arcs: [{ id: "arc-elena00001", title: "Elena learns to trust", subject_refs: ["character:elena"], stages: [{ id: "p-stage00001", target: chapterAt(8), kind: "test", state: "She hides the letter", change: "She chooses silence" }] }] }),
    "bible/knowledge.md": md({ type: "bible", id: "bible:knowledge", title: "Knowledge", propositions: [{ id: "kn-father0001", statement: "Elena's father is alive", truth: true, holders: [{ who: "character:marco", state: "believes_false", belief: "Elena killed him", from: chapterAt(10) }] }] }),
    "characters/elena.md": md({ type: "character", id: "character:elena", name: "Elena Vale" }, "Elena."),
    "characters/marco.md": md({ type: "character", id: "character:marco", name: "Marco Dorr" }, "Marco."),
    "secrets/father-alive.md": md({ type: "secret", id: "secret:father-alive", title: "The father is alive", reveal_in: chapterAt(21), holders: ["character:elena"] }, "He faked his death."),
  };
  for (let n = 1; n <= 24; n += 1) {
    const design = n === 8 ? {
      pov: ["Elena Vale"],
      characters: ["Marco Dorr"],
      contract: {
        objective: "Elena finds the letter",
        must: [{ id: "must-1", text: "Elena reads the date on the letter", refs: [] }],
        must_not: [{ id: "not-1", text: "Do not say that the father lives", refs: ["secret:father-alive"] }],
        may: [{ id: "may-1", text: "It rains" }],
      },
    } : undefined;
    files[`outline/chapters/${pad(n)}.md`] = md({ type: "outline-chapter", id: `outline-chapter:${pad(n)}`, number: n, title: titleOf(n), origin: "author", uid: ch(n), ...(design ? { design } : {}) }, `Event ${n}.`);
  }
  return files;
}

function show(chapter: { number: number; slug: string; uid?: string; title: string }, language = "en") {
  return render(<MemoryRouter><ChapterNetworkPanel book={BOOK} branch="main" chapter={chapter} refreshKey="r1" language={language} /></MemoryRouter>);
}

const section = (key: string) => screen.getByRole("region", { name: t(`network.chapter.${key}`) });

beforeEach(async () => {
  mocks.store = new MemoryBookStore(bookFiles());
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the network of a chapter (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("says what leads here, what to plant, recall and pay off, what depends on it and what must not be revealed yet", async () => {
    show({ number: 8, slug: "008-the-letter", uid: ch(8), title: "The letter" }, language);
    await screen.findByRole("region", { name: t("network.chapter.plant") });
    expect(within(section("incoming")).getByText("The funeral of Elena's father.")).toBeInTheDocument();
    expect(within(section("incoming")).getByText("They meet.")).toBeInTheDocument();
    // The clue is one point shared by two threads: one line, both threads named.
    const plant = section("plant");
    expect(within(plant).getAllByText("A letter dated after the funeral.")).toHaveLength(1);
    expect(within(plant).getByText(t("network.chapter.inThread", { thread: "Elena and Marco" }))).toBeInTheDocument();
    expect(within(plant).getByText(t("network.chapter.inThread", { thread: "The father's fate" }))).toBeInTheDocument();
    expect(within(section("recall")).getByText("The watch again, on the table.")).toBeInTheDocument();
    expect(within(section("outgoing")).getByText("He walks in, alive.")).toBeInTheDocument();
    expect(within(section("secrets")).getByText(t("network.chapter.secretUntil", { title: "The father is alive", chapter: 21 }))).toBeInTheDocument();
    expect(within(section("arcs")).getByText(/She hides the letter/)).toBeInTheDocument();
    expect(screen.getByText(t("network.chapter.written"))).toBeInTheDocument();
  });

  it("gives the obligations of the chapter, what its characters do not know yet, and how much of the design is written", async () => {
    show({ number: 8, slug: "008-the-letter", title: "The letter" }, language);
    const obligations = await screen.findByRole("region", { name: t("network.chapter.obligations") });
    expect(within(obligations).getByText(t("network.chapter.objective", { text: "Elena finds the letter" }))).toBeInTheDocument();
    expect(within(obligations).getByText("Elena reads the date on the letter")).toBeInTheDocument();
    expect(within(obligations).getByText("Do not say that the father lives")).toBeInTheDocument();
    expect(within(obligations).getByText("It rains")).toBeInTheDocument();
    const limits = section("limits");
    expect(within(limits).getByText(t("network.chapter.limit", { who: "Marco Dorr", state: t("network.knowledgeStates.ignores"), statement: "Elena's father is alive" }))).toBeInTheDocument();
    expect(within(limits).getAllByText(t("network.chapter.until", { place: t("network.place.chapterTitled", { number: 10, title: "Chapter 10" }) })).length).toBeGreaterThan(0);
    // Designed: the shared clue, the reminder and the stage of the arc; written: the clue only.
    expect(screen.getByText(t("network.chapter.status", { designed: 3, written: 1, toVerify: 0, notWritten: 2 }))).toBeInTheDocument();
    // Each point says its design and its prose apart.
    expect(within(section("plant")).getByText(t("network.statusLine.prose", { status: t("network.proseStatus.verified") }))).toBeInTheDocument();
    expect(within(section("recall")).getByText(t("network.statusLine.prose", { status: t("network.proseStatus.not_written") }))).toBeInTheDocument();
  });

  it("collapses and opens again", async () => {
    show({ number: 8, slug: "008-the-letter", uid: ch(8), title: "The letter" }, language);
    await screen.findByRole("region", { name: t("network.chapter.plant") });
    const toggle = screen.getByRole("button", { name: t("network.chapter.title") });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region", { name: t("network.chapter.plant") })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("region", { name: t("network.chapter.plant") })).toBeInTheDocument();
  });
});

describe("a chapter nothing reaches", () => {
  it("says there is nothing, without empty sections", async () => {
    mocks.store = new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }) });
    show({ number: 2, slug: "002-the-road", title: "The road" });
    expect(await screen.findByText(t("network.chapter.none"))).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: t("network.chapter.plant") })).toBeNull();
  });

  it("says when the chapter is not in the network", async () => {
    show({ number: 99, slug: "099-nowhere", title: "Nowhere" });
    expect(await screen.findByText(t("network.chapter.notFound"))).toBeInTheDocument();
  });
});

describe("a chapter of a book whose threads are in the old format", () => {
  const OLD = "---\ntype: bible\nid: bible:threads\ntitle: Setups and payoffs\nthreads:\n  - id: t-001\n    title: The letter\n    setup: { chapter: 8, note: A letter in the drawer. }\n    payoff: { chapter: 21, note: Who wrote it. }\n    status: open\n---\n";

  beforeEach(() => {
    mocks.store = new MemoryBookStore({ ...bookFiles(), "bible/threads.md": OLD });
  });

  it.each(["en", "it"] as const)("does not say that nothing reaches it: it offers the conversion, and once converted the chapter has its points (%s)", async (language) => {
    await act(async () => { await i18n.changeLanguage(language); });
    const store = mocks.store as MemoryBookStore;
    const onWritten = vi.fn();
    render(<MemoryRouter><ChapterNetworkPanel book={BOOK} branch="main" chapter={{ number: 8, slug: "008-the-letter", uid: ch(8), title: "The letter" }} refreshKey="r1" language={language} onWritten={onWritten} /></MemoryRouter>);
    const upgrade = await screen.findByRole("region", { name: t("network.upgrade.title") });
    expect(within(upgrade).getByRole("heading", { level: 4, name: t("network.upgrade.title") })).toBeInTheDocument();
    expect(screen.queryByText(t("network.chapter.none"))).toBeNull();
    expect(screen.queryByText("A letter in the drawer.")).toBeNull();
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.upgrade.preview") }));
    fireEvent.click(within(upgrade).getByRole("button", { name: t("network.upgrade.confirm") }));
    expect(await within(await screen.findByRole("region", { name: t("network.chapter.plant") })).findByText("A letter in the drawer.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(t("network.upgrade.done"));
    expect(store.files.get("bible/threads.md")).toMatch(/schema_version: 2/);
    expect(onWritten).toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: t("network.upgrade.title") })).toBeNull();
  });

  it("only says it to a viewer who may not change the book", async () => {
    render(<MemoryRouter><ChapterNetworkPanel book={BOOK} branch="main" chapter={{ number: 8, slug: "008-the-letter", uid: ch(8), title: "The letter" }} refreshKey="r1" canEdit={false} /></MemoryRouter>);
    expect(await screen.findByText(t("network.upgrade.title"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("network.upgrade.preview") })).toBeNull();
  });

  it("never says that nothing reaches a chapter whose threads are not read yet", async () => {
    mocks.store = new MemoryBookStore({ ...seedBookFiles({ chapters: 3 }), "bible/threads.md": OLD.replace("chapter: 8", "chapter: 2") });
    show({ number: 2, slug: "002-the-road", title: "The road" });
    expect(await screen.findByRole("region", { name: t("network.upgrade.title") })).toBeInTheDocument();
    expect(screen.queryByText(t("network.chapter.none"))).toBeNull();
  });
});
