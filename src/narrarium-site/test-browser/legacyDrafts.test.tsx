import "fake-indexeddb/auto";
import { inBook } from "@/repository/bookLocator";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { LegacyDraftsNotice } from "@/components/book/LegacyDraftsNotice";
import { LegacyDraftsChangedError, legacyDraftsOf, moveLegacyDrafts } from "@/narrarium/legacyDrafts";
import { buildLocalBookStructure, getLocalFile, listUnpushedLocalCommits } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import type { BookStructure } from "@/types/book";
import { blockNetwork, createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { putCleanLocalFile } from "./helpers/localRepositorySeed";

// Drafts that an older layout kept inside the chapter folders (chapters/<chapter>/drafts/, chapters/<chapter>/draft.md) are read by nothing: the page of
// the book's chapters says how many there are, and «Move them» moves them to drafts/<chapter>/ in one commit of the book, never over a draft that is
// there and never removing one without its text at the new place.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const chapterMd = (slug: string, number: number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Title ${slug}\n---\n`;
const sceneMd = (chapter: string, slug: string, number: number, title: string) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\n---\n\nThe gate stood open.\n`;
const draftMd = (chapter: string, slug: string, text: string) => `---\ntype: paragraph-draft\nparagraph: paragraph:${chapter}:${slug}\ncanon: draft\n---\n\n${text}\n`;

const OLD_KEY = draftMd("001-gate", "002-the-key", "The key, roughly, as the old folder kept it.");
const OLD_ARRIVAL = draftMd("001-gate", "001-arrival", "An older arrival.");
const ARRIVAL = draftMd("001-gate", "001-arrival", "The arrival, roughly.");
const OLD_CHAPTER = "---\ntype: chapter-draft\n---\n\nThe pier, as an old chapter draft.\n";

const FILES = [
  { path: "chapters/001-gate/chapter.md", content: chapterMd("001-gate", 1) },
  { path: "chapters/001-gate/001-arrival.md", content: sceneMd("001-gate", "001-arrival", 1, "Arrival") },
  { path: "chapters/001-gate/002-the-key.md", content: sceneMd("001-gate", "002-the-key", 2, "The key") },
  { path: "chapters/001-gate/drafts/002-the-key.md", content: OLD_KEY },
  { path: "chapters/001-gate/drafts/001-arrival.md", content: OLD_ARRIVAL },
  { path: "drafts/001-gate/001-arrival.md", content: ARRIVAL },
  { path: "chapters/002-pier/chapter.md", content: chapterMd("002-pier", 2) },
  { path: "chapters/002-pier/001-dinner.md", content: sceneMd("002-pier", "001-dinner", 1, "Dinner") },
  { path: "chapters/002-pier/draft.md", content: OLD_CHAPTER },
];

const text = async (local: LocalFirstBook, path: string) => (await getLocalFile(local.meta.id, inBook(local.book, path), captureRepositoryOperationScope()))?.text ?? null;

beforeEach(async () => {
  await resetLocalWorkspace();
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("moving the drafts of the old folders", () => {
  it("moves every draft to drafts/<chapter>/ in one local commit, beside a draft that is there, and the book reads them again", async () => {
    const network = blockNetwork();
    const local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const moves = legacyDraftsOf(local.structure);
    expect(moves.map((move) => [move.from, move.to, move.renamed])).toEqual([
      ["chapters/001-gate/drafts/001-arrival.md", "drafts/001-gate/001-arrival-from-chapter-folder.md", true],
      ["chapters/001-gate/drafts/002-the-key.md", "drafts/001-gate/002-the-key.md", false],
      ["chapters/002-pier/draft.md", "drafts/002-pier/chapter.md", false],
    ]);
    const before = (await listUnpushedLocalCommits(local.meta.id)).length;

    await moveLegacyDrafts({ token: local.token, book: local.book, branch: local.branch, moves });

    expect(await text(local, "drafts/001-gate/002-the-key.md")).toBe(OLD_KEY);
    expect(await text(local, "drafts/001-gate/001-arrival-from-chapter-folder.md")).toBe(OLD_ARRIVAL);
    expect(await text(local, "drafts/001-gate/001-arrival.md")).toBe(ARRIVAL);
    expect(await text(local, "drafts/002-pier/chapter.md")).toBe(OLD_CHAPTER);
    for (const move of moves) expect(await text(local, move.from)).toBeNull();
    // One commit holds every write and every removal.
    const commits = await listUnpushedLocalCommits(local.meta.id);
    expect(commits).toHaveLength(before + 1);
    expect(commits[commits.length - 1].files.map((file) => file.path).sort()).toEqual([...moves.map((move) => move.from), ...moves.map((move) => move.to)].map((path) => inBook(local.book, path)).sort());
    // Read again, the book has its drafts where they are read, and nothing is left to move.
    const structure = await buildLocalBookStructure(local.meta, local.book);
    const gate = structure.chapters.find((chapter) => chapter.slug === "001-gate");
    expect(gate?.paragraphs.find((paragraph) => paragraph.path.endsWith("002-the-key.md"))?.draftPath).toBe("drafts/001-gate/002-the-key.md");
    expect(structure.chapters.find((chapter) => chapter.slug === "002-pier")?.draftPath).toBe("drafts/002-pier/chapter.md");
    expect(legacyDraftsOf(structure)).toEqual([]);
    expect(network.requests).toEqual([]);
  });

  it("moves nothing when the book changed since the drafts were listed: a new place taken meanwhile is never written over", async () => {
    blockNetwork();
    const local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const moves = legacyDraftsOf(local.structure);
    await putCleanLocalFile({ repoId: local.meta.id, path: inBook(local.book, "drafts/002-pier/chapter.md"), kind: "text", text: "Written meanwhile.\n", size: 18 });
    await expect(moveLegacyDrafts({ token: local.token, book: local.book, branch: local.branch, moves })).rejects.toBeInstanceOf(LegacyDraftsChangedError);
    expect(await text(local, "drafts/002-pier/chapter.md")).toBe("Written meanwhile.\n");
    for (const move of moves) expect(await text(local, move.from)).not.toBeNull();
    expect(await text(local, "drafts/001-gate/002-the-key.md")).toBeNull();
  });
});

describe.each(["en", "it"] as const)("the notice of the drafts in the old folders (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  function show(local: LocalFirstBook, structure: BookStructure, onMoved = vi.fn()) {
    return render(<LegacyDraftsNotice book={local.book} token={local.token} branch={local.branch} structure={structure} onMoved={onMoved} />);
  }

  it("says how many drafts are in the old folders and where they go, and «Move them» moves them in one commit", async () => {
    blockNetwork();
    const local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const onMoved = vi.fn();
    show(local, local.structure, onMoved);
    const notice = screen.getByRole("region", { name: t("bookPage.legacyDrafts.title") });
    expect(notice).toHaveTextContent(t("bookPage.legacyDrafts.text", { count: 3 }));
    expect(notice).toHaveTextContent(t("bookPage.legacyDrafts.renamed", { count: 1 }));
    expect(within(notice).getByText("chapters/001-gate/drafts/001-arrival.md")).toBeInTheDocument();
    expect(within(notice).getByText("drafts/001-gate/001-arrival-from-chapter-folder.md")).toBeInTheDocument();
    fireEvent.click(within(notice).getByRole("button", { name: t("bookPage.legacyDrafts.move", { count: 3 }) }));
    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("status")).toHaveTextContent(t("bookPage.legacyDrafts.done", { count: 3 }));
    expect(await text(local, "drafts/001-gate/002-the-key.md")).toBe(OLD_KEY);
    expect(await text(local, "chapters/001-gate/drafts/002-the-key.md")).toBeNull();
  });

  it("says that the book changed when a new place was taken meanwhile, and moves nothing", async () => {
    blockNetwork();
    const local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const onMoved = vi.fn();
    show(local, local.structure, onMoved);
    await putCleanLocalFile({ repoId: local.meta.id, path: inBook(local.book, "drafts/001-gate/002-the-key.md"), kind: "text", text: "Written meanwhile.\n", size: 18 });
    const notice = screen.getByRole("region", { name: t("bookPage.legacyDrafts.title") });
    fireEvent.click(within(notice).getByRole("button", { name: t("bookPage.legacyDrafts.move", { count: 3 }) }));
    expect(await within(notice).findByText(t("bookPage.legacyDrafts.changed"))).toBeInTheDocument();
    expect(onMoved).not.toHaveBeenCalled();
    expect(await text(local, "drafts/001-gate/002-the-key.md")).toBe("Written meanwhile.\n");
    expect(await text(local, "chapters/001-gate/drafts/002-the-key.md")).toBe(OLD_KEY);
  });

  it("is not there when no draft is in an old folder", async () => {
    blockNetwork();
    const local = await createLocalOnlyBook("The Glass Harbor", FILES.filter((file) => !["chapters/001-gate/drafts/002-the-key.md", "chapters/001-gate/drafts/001-arrival.md", "chapters/002-pier/draft.md"].includes(file.path)));
    show(local, local.structure);
    expect(screen.queryByRole("region", { name: t("bookPage.legacyDrafts.title") })).toBeNull();
  });
});
