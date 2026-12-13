import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, readOutlineChapter, serializeOutlineBook, serializeOutlineChapter, writeSynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// The Studio as the author meets it (Planning › Studio, through the page): what waits and the one button that starts a new editorial run at the top, with where the work runs;
// then the runs, kept short; then the drafts, where the author decides; then the tools, each closed in one line until opened. Nothing is said twice: one count of the drafts,
// one «New editorial run», one Brainstorming (the page's).

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  runtime: { start: vi.fn(), pause: vi.fn(), refresh: vi.fn(async () => null), assertEditorialStartReady: vi.fn(async () => undefined), describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)) },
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
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { useStudioChapterNavigationStore } from "@/outline/studioChapterNavigation";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import "@/i18n/environments";
import { OutlinePage } from "@/pages/OutlinePage";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");

async function bookStore(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore({
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author" }),
  });
  const file = (await store.read(outlineChapterPath(1)))!;
  const { entry } = await readOutlineChapter(outlineChapterPath(1), 1, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: "cand-one", target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash!, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-7", round: 1, now: NOW, title: "Arrival by night", body: "Mira arrives at night.", note: "Sharper." });
  store.write(change.path, change.content!);
  return store;
}

async function open(path: string, book: BookEntry = BOOK) {
  mocks.store = await bookStore();
  mocks.book = { ...book };
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  // The runs, the drafts and the approval of the entries are loaded apart: the Studio is read once they are there.
  return waitFor(() => {
    const studio = document.querySelector<HTMLElement>("[data-studio]");
    if (!studio?.querySelector("[data-synopsis-drafts] li[data-draft-candidate]") || !studio.querySelector("[data-editorial-runs]") || !studio.querySelector("[data-design-approval='studio']")) throw new Error("the Studio is not read yet");
    return studio;
  });
}

const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn() as never;
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
  useStudioChapterNavigationStore.setState({ books: {} });
});

afterEach(() => cleanup());

describe("the Studio, in the order the author works in it", () => {
  it("puts what waits and the one button that starts a run at the top, then the runs, the drafts, the approval of the entries, and the tools closed in one line each", async () => {
    const studio = await open("/app/books/book-1/planning/studio");
    const overview = studio.querySelector<HTMLElement>("[data-studio-overview]")!;
    const runs = studio.querySelector<HTMLElement>("[data-editorial-runs]")!;
    const drafts = studio.querySelector<HTMLElement>("[data-synopsis-drafts]")!;
    const approval = studio.querySelector<HTMLElement>("[data-design-approval='studio']")!;
    const tools = studio.querySelector<HTMLElement>("[data-studio-tools]")!;
    expect(follows(overview, runs) && follows(runs, drafts) && follows(drafts, approval) && follows(approval, tools)).toBe(true);
    // The approval comes right after the drafts: the entry whose draft waits is held, and the card does not send the author to the Studio she is in.
    expect(await within(approval).findByRole("heading", { name: t("environments.approval.title") })).toBeInTheDocument();
    const held = await waitFor(() => {
      const found = approval.querySelector<HTMLElement>("[data-design-approval-reason='drafts']");
      if (!found) throw new Error("not read yet");
      return found;
    });
    expect(held).toHaveTextContent(t("environments.approval.drafts", { count: 1 }));
    // It says WHICH chapter waits, and every link of the card opens the Studio on that chapter (never on the first one).
    const links = [...approval.querySelectorAll<HTMLAnchorElement>("a[href*='/planning/studio']")];
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.getAttribute("href")).toBe("/app/books/book-1/planning/studio?studioChapter=1#synopsis-drafts");
    expect(approval.querySelector("[data-design-approval-first]")).toHaveTextContent(t("environments.approval.openFirst", { number: 1, count: 1 }));
    expect(studio.querySelectorAll("a[href$='#synopsis-drafts']")).toHaveLength(3);
    // One count of the drafts, at the top: the same as the view «To decide».
    await waitFor(() => expect(overview.querySelector("[data-studio-status]")).toHaveAttribute("data-studio-status", "pending"));
    expect(overview.querySelector("[data-studio-status]")).toHaveTextContent(t("design.studio.overview.toDecide", { chapters: t("design.studio.overview.chapters", { count: 1 }), drafts: t("design.studio.overview.drafts", { count: 1 }) }));
    expect(drafts.querySelector("[data-drafts-view='pending']")).toHaveTextContent("1");
    expect(overview.querySelector("[data-book-status][data-lives='browser']")).toHaveTextContent(t("bookStatus.lives.browser"));
    // One «New editorial run», in the overview; no second entry to Brainstorming on the page: it is the Copilot, whose pill says «Copilot · Brainstorm» here.
    expect(document.querySelectorAll("[data-editorial-new]")).toHaveLength(1);
    expect(overview.contains(document.querySelector("[data-editorial-new]"))).toBe(true);
    expect(document.querySelectorAll("[data-brainstorm-open]")).toHaveLength(0);
    // The tools: closed, each saying what it holds, and not read until opened.
    const parts = [...tools.querySelectorAll<HTMLElement>(":scope > div[id]")];
    expect(parts.map((part) => part.id)).toEqual(expect.arrayContaining(["studio-alternatives", "studio-changes", "studio-versions"]));
    for (const part of parts) {
      const toggle = part.querySelector("button[aria-expanded]")!;
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAttribute("aria-controls", `${part.id}-panel`);
      expect(toggle.textContent?.trim()).not.toBe("");
    }
    expect(tools.querySelector("#studio-alternatives button[aria-expanded]")).toHaveTextContent(t("design.studio.tools.alternatives.summary"));
    expect(tools.querySelector("#studio-changes button[aria-expanded]")).toHaveTextContent(t("design.studio.tools.changes.title"));
    for (const hook of ["[data-sandbox-alternatives]", "[data-changesets]", "[data-design-history]"]) expect(tools.querySelector(hook), hook).toBeNull();
    fireEvent.click(tools.querySelector("#studio-changes button[aria-expanded]")!);
    await waitFor(() => expect(tools.querySelector("[data-changesets]")).not.toBeNull());
  });

  it("opens the launcher of the runs from the overview's button", async () => {
    const studio = await open("/app/books/book-1/planning/studio");
    fireEvent.click(within(studio.querySelector<HTMLElement>("[data-studio-overview]")!).getByRole("button", { name: t("editorialRuns.section.new") }));
    expect(await screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") })).toBeInTheDocument();
  });

  it("says a resolution of the Director once, at the top: its summary takes the place of where the work runs, and the drafts show what it goes through without a second Stop", async () => {
    useProposalsResolution.getState().set(BOOK.id, { state: "running", host: "browser", by: "director", adoptMode: "review", jobId: "resolve_1", startedAt: NOW.toISOString(), rows: [{ id: "cand-one", target: "chapter 1", state: "running", step: "comparing" }], progress: { index: 1, total: 1 }, current: { id: "cand-one", target: "chapter 1", step: "comparing" } });
    try {
      const studio = await open("/app/books/book-1/planning/studio");
      const overview = studio.querySelector<HTMLElement>("[data-studio-overview]")!;
      const summary = await waitFor(() => {
        const found = overview.querySelector<HTMLElement>("[data-studio-job] [data-resolution-summary]");
        if (!found) throw new Error("no summary yet");
        return found;
      });
      expect(summary).toHaveAttribute("data-state", "running");
      expect(summary.querySelector("[data-resolution-host='browser']")).toHaveTextContent(t("autopilot.host.browser"));
      expect(overview.querySelector("[data-studio-host]")).toBeNull();
      // On a narrow screen the drafts the Director goes through are open at the top of the drafts, without what the summary says.
      const inline = await waitFor(() => {
        const found = studio.querySelector<HTMLElement>("[data-resolution-inline]");
        if (!found) throw new Error("no panel yet");
        return found;
      });
      expect(inline.querySelectorAll("[data-resolution-row-state]")).toHaveLength(1);
      expect(document.querySelectorAll("[data-resolution-stop]")).toHaveLength(1);
      expect(summary.contains(document.querySelector("[data-resolution-stop]"))).toBe(true);
      expect(document.querySelectorAll("[data-resolution-host]")).toHaveLength(1);
    } finally {
      useProposalsResolution.getState().set(BOOK.id, null);
    }
  });

  it("says that the work of a book on the personal server runs there", async () => {
    const studio = await open("/app/books/book-1/planning/studio", { ...BOOK, autopilotHost: "server" });
    expect(studio.querySelector("[data-book-status][data-lives='server']")).toHaveTextContent(t("bookStatus.lives.server"));
  });

  it("opens the versions of the Synopsis and the Bible when a link names them (the history of a draft does)", async () => {
    const studio = await open("/app/books/book-1/planning/studio#studio-versions");
    const versions = studio.querySelector<HTMLElement>("#studio-versions")!;
    const expanded = (element: HTMLElement) => element.querySelector("button[aria-expanded]")!.getAttribute("aria-expanded");
    await waitFor(() => expect(expanded(versions)).toBe("true"));
    await waitFor(() => expect(document.activeElement, "the focus goes to the button of the part a link named").toBe(versions.querySelector("button[aria-expanded]")));
    await waitFor(() => expect(versions.querySelector("[data-design-history]")).not.toBeNull());
    expect(expanded(studio.querySelector<HTMLElement>("#studio-alternatives")!)).toBe("false");
  });
});
