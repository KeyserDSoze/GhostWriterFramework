import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, readOutlineChapter, renderMarkdown, serializeOutlineBook, serializeOutlineChapter, writeProseCandidate, writeSynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

// What the Studio says of the drafts that wait, once: the overview at its top counts the chapters of the Synopsis to decide and their drafts, and how many are decided — the same
// numbers the navigator and the view «To decide» say, published by the drafts —, and the drafts say in one line which chapters have a proposal for their prose, with the way to each.

const mocks = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { StudioOverview } from "@/components/outline/studio/StudioOverview";
import { storeOutlineSource } from "@/outline/outlineSource";
import { useStudioChapterNavigationStore } from "@/outline/studioChapterNavigation";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const SLUG = "002-the-key";

async function book(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore({
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author" }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault.", origin: "author" }),
    [`chapters/${SLUG}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${SLUG}`, number: 2, title: "The Key" }, "# The Key"),
    [`chapters/${SLUG}/001-the-stone.md`]: renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:001-the-stone`, chapter: `chapter:${SLUG}`, number: 1, title: "The stone" }, "Under the stone."),
  });
  for (const [id, number, status] of [["cand-a", 1, "proposed"], ["cand-b", 2, "proposed"], ["cand-c", 3, "kept_current"], ["cand-d", 2, "proposed"]] as const) {
    const path = outlineChapterPath(number);
    const file = (await store.read(path))!;
    const entry = (await readOutlineChapter(path, number, file.content, file.hash)).entry;
    const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: NOW, title: entry.title, body: `${entry.body} And more, in ${id}.` });
    store.write(change.path, change.content!.replace("status: proposed", `status: ${status}`));
  }
  const prose = await writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: SLUG, title: "The Key" }, scenes: [{ slug: "001-the-stone", number: 1, title: "The stone", body: "Under the salt." }], id: "cand-prose", origin: "editorial", now: NOW });
  await store.commit(prose.changes, "draft");
  return store;
}

/** The top of the Studio and its drafts, as the Studio puts them. */
function studio(entry: BookEntry = BOOK, onNewRun = vi.fn()) {
  render(
    <MemoryRouter>
      <StudioOverview book={entry} opening={false} onNewRun={onNewRun} />
      <SynopsisDraftsCompare book={entry} branch="main" source={storeOutlineSource(mocks.store)} refreshKey="1" language="en" />
    </MemoryRouter>,
  );
  return { onNewRun };
}

const overview = () => document.querySelector<HTMLElement>("[data-studio-overview]")!;
const status = () => waitFor(() => {
  const found = overview().querySelector<HTMLElement>("[data-studio-status]");
  if (!found || found.dataset.studioStatus === "loading") throw new Error("not counted yet");
  return found;
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
  useStudioChapterNavigationStore.setState({ books: {} });
});

afterEach(() => {
  cleanup();
  useStudioChapterNavigationStore.setState({ books: {} });
});

describe.each(["en", "it"])("the drafts that wait for a choice, in the Studio (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it("counts once the chapters to decide, their drafts and the chapters decided, and says which chapters have a proposal for their prose, with the way to each", async () => {
    mocks.store = await book();
    studio();
    const line = await status();
    const chapters = t("design.studio.overview.chapters", { count: 2 });
    const drafts = t("design.studio.overview.drafts", { count: 3 });
    expect(line).toHaveAttribute("data-studio-status", "pending");
    expect(line).toHaveTextContent(t("design.studio.overview.toDecide", { chapters, drafts }));
    expect(line).toHaveTextContent(t("design.studio.overview.decided", { decided: 1, count: 3 }));
    expect(within(line).getByRole("link", { name: t("design.studio.overview.toDecide", { chapters, drafts }) })).toHaveAttribute("href", "#synopsis-drafts");
    // The view «To decide» says the same number of chapters.
    expect(document.querySelector("[data-drafts-view='pending']")).toHaveTextContent("2");
    const prose = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-pending-prose]");
      if (!found) throw new Error("not read yet");
      return found;
    });
    expect(prose).toHaveTextContent(t("compare.synopsis.prose", { count: 1 }));
    expect(within(prose).getByRole("link", { name: "The Key" })).toHaveAttribute("href", `/app/books/book-1/chapters/${SLUG}`);
  });

  it("says where the work of the book runs, and starts a new editorial run from its one button", async () => {
    mocks.store = await book();
    const { onNewRun } = studio();
    await status();
    expect(overview().querySelector("[data-book-status][data-lives='browser']")).toHaveTextContent(t("bookStatus.lives.browser"));
    const button = within(overview()).getByRole("button", { name: t("editorialRuns.section.new") });
    expect(button).toHaveAttribute("data-editorial-new");
    expect(document.querySelectorAll("[data-editorial-new]")).toHaveLength(1);
    fireEvent.click(button);
    expect(onNewRun).toHaveBeenCalledTimes(1);
    cleanup();
    useStudioChapterNavigationStore.setState({ books: {} });
    studio({ ...BOOK, autopilotHost: "server" });
    await status();
    expect(overview().querySelector("[data-book-status][data-lives='server']")).toHaveTextContent(t("bookStatus.lives.server"));
  });
});

describe.each(["en", "it"])("the version a use replaced is not a draft that waits for a choice (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  async function withPrevious(extraProposal: boolean): Promise<MemoryBookStore> {
    const store = new MemoryBookStore({
      [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass.", origin: "author" }),
      [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
      [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author" }),
    });
    const drafts: Array<[string, number, "previous" | "editorial"]> = [["cand-previous", 1, "previous"], ...(extraProposal ? [["cand-proposal", 2, "editorial"] as [string, number, "previous" | "editorial"]] : [])];
    for (const [id, number, origin] of drafts) {
      const path = outlineChapterPath(number);
      const file = (await store.read(path))!;
      const entry = (await readOutlineChapter(path, number, file.content, file.hash)).entry;
      const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin, now: NOW, title: entry.title, body: `${entry.body} And more, in ${id}.` });
      store.write(change.path, change.content!);
    }
    return store;
  }

  it("says that none waits when only the version a use replaced is there, and counts the real proposals only", async () => {
    mocks.store = await withPrevious(false);
    studio();
    expect(await status()).toHaveAttribute("data-studio-status", "none");
    expect(overview()).toHaveTextContent(t("design.studio.overview.none"));
    expect(document.querySelector("[data-drafts-view='previous']")).toHaveTextContent("1");
    cleanup();
    useStudioChapterNavigationStore.setState({ books: {} });
    mocks.store = await withPrevious(true);
    studio();
    const line = await status();
    expect(line).toHaveTextContent(t("design.studio.overview.toDecide", { chapters: t("design.studio.overview.chapters", { count: 1 }), drafts: t("design.studio.overview.drafts", { count: 1 }) }));
    expect(line).toHaveTextContent(t("design.studio.overview.decided", { decided: 0, count: 1 }));
  });
});

it("says that every draft is decided once none waits", async () => {
  await i18n.changeLanguage("en");
  mocks.store = new MemoryBookStore({
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
  });
  const file = (await mocks.store.read(outlineChapterPath(1)))!;
  const entry = (await readOutlineChapter(outlineChapterPath(1), 1, file.content, file.hash)).entry;
  const change = writeSynopsisCandidate({ id: "cand-kept", target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: NOW, title: entry.title, body: "Mira arrives by night." });
  mocks.store.write(change.path, change.content!.replace("status: proposed", "status: kept_current"));
  studio();
  const line = await status();
  expect(line).toHaveAttribute("data-studio-status", "decided");
  expect(line).toHaveTextContent("The drafts of 1 chapter are all decided.");
});
