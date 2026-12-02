import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

// The pages that show a chapter's proposals (its page, a scene's page) read the book's structure again when the panel wrote (a proposal used, kept, made
// again). They do it in place: a reload drops the structure first, so the page left for its spinner and came back as new, and the panel came back without
// what the author had just been told (A73, A74: «The chapter now has the proposal's text» never stayed on the screen).

const mocks = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  read: vi.fn(),
  local: vi.fn(),
  reload: vi.fn(),
  mounts: 0,
  toast: vi.fn(),
}));

vi.mock("@/frozen/chapterFolder", async () => {
  const { MemoryBookStore: Store } = await import("narrarium-engine/testing");
  return { readChapterFolder: async () => ({ store: new Store(mocks.files), hasAutopilot: false }) };
});
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ frozenStatus: async () => ({ mode: "ask", pending: [], warnings: [], changes: [] }), describeError: (error: unknown) => String(error) }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/github/githubClient", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/github/githubClient")>()), readFileWithSha: mocks.read }));
vi.mock("@/repository/repositoryService", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/repository/repositoryService")>()), getExistingLocalBookStructure: mocks.local }));
// The hook as the pages have it: the book's structure from the store, and a reload that drops it first and brings it back when it is read (as
// `retryBookStructureLoad` does).
vi.mock("@/hooks/useBookStructure", async () => {
  const { useBooksStore } = await import("@/store/booksStore");
  const { useSettingsStore } = await import("@/store/settingsStore");
  return {
    useBookStructure: (bookId: string | undefined) => {
      const id = bookId ?? "";
      const book = useSettingsStore((state) => state.settings.books.find((entry) => entry.id === id));
      const structure = useBooksStore((state) => state.structures[id]);
      const loading = useBooksStore((state) => state.loadingIds.has(id));
      return { book, structure, loading, error: undefined, reload: mocks.reload, cloneProgress: undefined };
    },
  };
});
// The proposals' panel, as far as the page is concerned: what the author did stays said in it, and it tells the page that it wrote.
vi.mock("@/components/compare/ProseDraftsCompare", async () => {
  const { useEffect, useState } = await import("react");
  return {
    default: function Panel({ onChanged }: { onChanged?: () => void }) {
      const [said, setSaid] = useState(false);
      useEffect(() => {
        mocks.mounts += 1;
      }, []);
      return (
        <section data-prose-drafts="">
          <button type="button" onClick={() => { mocks.files[SCENE_PATH] = scene(USED); mocks.files[CHAPTER_PATH] = chapterFile("The Cellar, again"); setSaid(true); onChanged?.(); }}>Use the proposal</button>
          {said && <p role="status">The chapter now has the proposal&apos;s text</p>}
        </section>
      );
    },
  };
});

import { ChapterPage } from "@/pages/ChapterPage";
import { ParagraphPage } from "@/pages/ParagraphPage";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import type { BookStructure, Chapter } from "@/types/book";

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const SLUG = "001-the-cellar";
const CHAPTER_PATH = `chapters/${SLUG}/chapter.md`;
const SCENE_PATH = `chapters/${SLUG}/001-the-jars.md`;
const USED = "The proposal's jars, counted twice.";
const scene = (text: string) => `---\ntype: paragraph\nid: paragraph:${SLUG}:001-the-jars\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: The Jars\n---\n\n${text}\n`;
const chapterFile = (title: string) => `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: ${title}\n---\n\n# ${title}\n`;

function structure(scenes: Array<{ title: string; slug: string; revision: string }>): BookStructure {
  const chapter = { slug: SLUG, path: `chapters/${SLUG}`, title: "The Cellar", paragraphs: scenes.map((entry, index) => ({ number: String(index + 1).padStart(3, "0"), title: entry.title, path: `chapters/${SLUG}/${entry.slug}.md`, revision: entry.revision })), hasResume: false, hasEvaluation: false } as Chapter;
  return { title: "The Glass Harbor", language: "en", ghostwriters: [], readerEvaluationFiles: [], researchFiles: [], searchableFiles: [], loadedBranch: "main", chapters: [chapter] } as unknown as BookStructure;
}
const BEFORE = structure([{ title: "The Jars", slug: "001-the-jars", revision: "r1" }]);
// What the working copy has once the proposal is used: the scene's new text, and a scene the proposal added.
const AFTER = structure([{ title: "The Jars", slug: "001-the-jars", revision: "r2" }, { title: "The Door", slug: "002-the-door", revision: "r1" }]);

function reloadAsTheHookDoes() {
  const books = useBooksStore.getState();
  const generation = books.invalidateStructure(BOOK.id);
  books.beginStructureOperation(BOOK.id, `reload-${generation}`, books.structureLoadEpoch, generation);
  setTimeout(() => {
    useBooksStore.getState().setStructure(BOOK.id, AFTER, generation);
    useBooksStore.getState().endStructureOperation(BOOK.id, `reload-${generation}`);
  }, 20);
}

const readsOf = (path: string) => mocks.read.mock.calls.filter((call) => call[4] === path).length;

beforeEach(() => {
  mocks.files = { ...seedBookFiles(), [CHAPTER_PATH]: chapterFile("The Cellar"), [SCENE_PATH]: scene("The jars, as they were.") };
  mocks.mounts = 0;
  mocks.toast.mockReset();
  mocks.reload.mockReset().mockImplementation(reloadAsTheHookDoes);
  mocks.local.mockReset().mockImplementation(async () => ({ meta: { cloneComplete: true }, structure: AFTER }));
  mocks.read.mockReset().mockImplementation(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
    const content = mocks.files[path];
    if (content === undefined) throw new Error(`unexpected read of ${path}`);
    return { content, sha: `sha-${content.length}` };
  });
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
  useBooksStore.setState({ structures: { [BOOK.id]: BEFORE }, loadingIds: new Set() });
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useBooksStore.setState({ structures: {}, loadingIds: new Set() });
});

describe("the chapter's page, after its proposals' panel wrote", () => {
  const open = () => render(<MemoryRouter initialEntries={[`/app/books/${BOOK.id}/chapters/${SLUG}`]}><Routes><Route path="/app/books/:bookId/chapters/:chapterId" element={<ChapterPage />} /></Routes></MemoryRouter>);

  it("shows the chapter as the working copy has it now without leaving the page: what the author did stays said where she did it", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Use the proposal" }));
    expect(await screen.findByRole("link", { name: "The Door" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("The chapter now has the proposal's text")).toBeInTheDocument();
    expect(mocks.mounts, "the panel was never made again").toBe(1);
    expect(mocks.reload, "the structure was not dropped").not.toHaveBeenCalled();
    // A proposal may carry the chapter's own text: chapter.md is read again, so that a later rename is made on what the file is now.
    await waitFor(() => expect(readsOf(CHAPTER_PATH)).toBe(2));
    await waitFor(() => expect(screen.getByDisplayValue("The Cellar, again")).toBeInTheDocument());
  });

  it("reloads the structure the usual way when the working copy cannot be read here", async () => {
    mocks.local.mockImplementation(async () => null);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Use the proposal" }));
    await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("link", { name: "The Door" }, { timeout: 5000 })).toBeInTheDocument();
  });
});

describe("a scene's page, after its proposals' panel wrote", () => {
  it("reads the scene again in place, and the panel keeps what it said", async () => {
    render(<MemoryRouter initialEntries={[`/app/books/${BOOK.id}/chapters/${SLUG}/paragraphs/001`]}><Routes><Route path="/app/books/:bookId/chapters/:chapterId/paragraphs/:paragraphNum" element={<ParagraphPage />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(readsOf(SCENE_PATH)).toBe(1));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Use the proposal" }));
    });
    await waitFor(() => expect(readsOf(SCENE_PATH)).toBe(2), { timeout: 5000 });
    expect(await screen.findByText(USED, { exact: false })).toBeInTheDocument();
    expect(screen.getByText("The chapter now has the proposal's text")).toBeInTheDocument();
    expect(mocks.mounts, "the panel was never made again").toBe(1);
    expect(mocks.reload, "the structure was not dropped").not.toHaveBeenCalled();
  });
});
