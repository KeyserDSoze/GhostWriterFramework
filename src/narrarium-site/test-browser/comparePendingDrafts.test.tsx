import { cleanup, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, readOutlineChapter, renderMarkdown, serializeOutlineBook, serializeOutlineChapter, writeProseCandidate, writeSynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

// What the Studio says of the drafts that wait: how many drafts of the Synopsis and of the prose wait for the author's choice, with the way to each.

const mocks = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import PendingDraftsSummary from "@/components/compare/PendingDraftsSummary";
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
    [`chapters/${SLUG}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${SLUG}`, number: 2, title: "The Key" }, "# The Key"),
    [`chapters/${SLUG}/001-the-stone.md`]: renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:001-the-stone`, chapter: `chapter:${SLUG}`, number: 1, title: "The stone" }, "Under the stone."),
  });
  for (const [id, number, status] of [["cand-a", 1, "proposed"], ["cand-b", 2, "proposed"], ["cand-c", 2, "kept_current"], ["cand-d", 2, "proposed"]] as const) {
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

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => cleanup());

describe.each(["en", "it"])("the drafts that wait for a choice, in the Studio (%s)", (language) => {
  it("counts the drafts of the Synopsis and of the prose that wait, with the way to each", async () => {
    await i18n.changeLanguage(language);
    mocks.store = await book();
    const onOpenSynopsis = vi.fn();
    render(<MemoryRouter><PendingDraftsSummary book={BOOK} branch="main" refreshKey="1" onOpenSynopsis={onOpenSynopsis} /></MemoryRouter>);
    const summary = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-pending-drafts]");
      if (!found?.querySelector("[data-pending-synopsis]")) throw new Error("not counted yet");
      return found;
    });
    expect(summary.querySelector("[data-pending-synopsis]")).toHaveTextContent(t("compare.pending.synopsis", { count: 2, drafts: 3 }));
    const open = within(summary).getByRole("link", { name: t("compare.pending.openSynopsis") });
    expect(open).toHaveAttribute("href", "#synopsis-drafts");
    open.click();
    expect(onOpenSynopsis).toHaveBeenCalled();
    expect(summary.querySelector("[data-pending-prose]")).toHaveTextContent(t("compare.pending.prose", { count: 1 }));
    expect(within(summary).getByRole("link", { name: "The Key" })).toHaveAttribute("href", `/app/books/book-1/chapters/${SLUG}`);
  });
});

it("says when no draft waits", async () => {
  mocks.store = new MemoryBookStore({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass.", origin: "author" }) });
  render(<MemoryRouter><PendingDraftsSummary book={BOOK} branch="main" /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector("[data-pending-drafts='none']")).toHaveTextContent(t("compare.pending.none")));
});

describe.each(["en", "it"])("the version a use replaced is not a draft that waits for a choice (%s)", (language) => {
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
    await i18n.changeLanguage(language);
    mocks.store = await withPrevious(false);
    const { unmount } = render(<MemoryRouter><PendingDraftsSummary book={BOOK} branch="main" refreshKey="1" language={language} /></MemoryRouter>);
    await waitFor(() => expect(document.querySelector("[data-pending-drafts='none']")).toHaveTextContent(t("compare.pending.none")));
    unmount();
    mocks.store = await withPrevious(true);
    render(<MemoryRouter><PendingDraftsSummary book={BOOK} branch="main" refreshKey="2" language={language} /></MemoryRouter>);
    const summary = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-pending-synopsis]");
      if (!found) throw new Error("not counted yet");
      return found;
    });
    expect(summary).toHaveTextContent(t("compare.pending.synopsis", { count: 1, drafts: 1 }));
    expect(summary).not.toHaveTextContent(t("compare.pending.stale", { count: 1 }));
  });
});
