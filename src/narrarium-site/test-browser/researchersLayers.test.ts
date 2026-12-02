import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinResearchers, serializeResearcher } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { accountResearchersWith, loadResearcherCatalog, researchersForBook } from "@/research/researchers";
import { mergeAccountResearchers } from "@/research/accountResearchers";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

// The layers of the researchers (§11): built-in → the author's account (every book) → the saga → the book, each saying only what it changes. A research
// of a book, the Director's choice and the Researchers page read the same merge; the account's layer is kept with the account data and survives a
// divergence of its copies.

const builtin = (slug: string) => builtinResearchers("en").find((entry) => entry.slug === slug)!;

let settings: AppSettings;
beforeEach(async () => {
  await resetLocalWorkspace();
  settings = { ...DEFAULT_SETTINGS, books: [] };
  useSettingsStore.setState({ settings });
});
afterEach(() => useSettingsStore.setState({ settings: DEFAULT_SETTINGS }));

describe("the layers of the researchers", () => {
  it("merges built-in → account → saga → book, each layer changing only what it says, and tells where each comes from", async () => {
    const saga = await createLocalOnlyBook("The Glass Chronicles");
    const book = await createLocalOnlyBook("The Glass Harbor");
    const sagaEntry: BookEntry = { ...saga.book, kind: "saga" };
    const bookEntry: BookEntry = { ...book.book, sagaId: sagaEntry.id };
    // The account turns the Scientific researcher on for every book; the saga turns the Historian on; the book turns the Historian off again.
    const account = accountResearchersWith(undefined, [{ path: "researchers/scientist.md", content: serializeResearcher({ ...builtin("scientist"), enabled: true }), expectedHash: null }], new Date("2026-12-02T10:00:00.000Z"));
    settings = { ...settings, books: [sagaEntry, bookEntry], researchers: account };
    useSettingsStore.setState({ settings });
    await createBrowserBookStore(sagaEntry, saga.branch).commit([{ path: "researchers/historian.md", content: serializeResearcher({ ...builtin("historian"), enabled: true }), expectedHash: null }], "The saga's historian");

    const before = (await researchersForBook(bookEntry, book.branch, "en", { settings })).researchers;
    expect(before.find((entry) => entry.slug === "scientist")).toMatchObject({ enabled: true, source: "account" });
    expect(before.find((entry) => entry.slug === "historian")).toMatchObject({ enabled: true, source: "saga" });
    expect(before.find((entry) => entry.slug === "geographer")).toMatchObject({ enabled: false, source: "builtin" });

    await createBrowserBookStore(bookEntry, book.branch).commit([{ path: "researchers/historian.md", content: "---\ntype: researcher\nid: researcher:historian\nenabled: false\n---\n", expectedHash: null }], "The book's historian");
    const after = (await researchersForBook(bookEntry, book.branch, "en", { settings })).researchers;
    expect(after.find((entry) => entry.slug === "historian")).toMatchObject({ enabled: false, source: "book" });

    // The saga's layer, as the page reads it: its own file, over the account's.
    const sagaCatalog = await loadResearcherCatalog(bookEntry, book.branch, "en", { layer: "saga", settings });
    expect(Object.keys(sagaCatalog.files)).toEqual(["researchers/historian.md"]);
    expect(sagaCatalog.researchers.find((entry) => entry.slug === "scientist")).toMatchObject({ enabled: true, source: "account" });
    expect(sagaCatalog.below?.find((entry) => entry.slug === "historian")?.enabled, "what a reset of the saga's change goes back to").toBe(false);
  });

  it("keeps the account's layer as entries with tombstones, refuses a write over a change it did not read, and merges diverged copies", () => {
    const first = accountResearchersWith(undefined, [{ path: "researchers/historian.md", content: serializeResearcher({ ...builtin("historian"), enabled: true }), expectedHash: null }], new Date("2026-12-02T10:00:00.000Z"));
    const [entry] = first.entries!;
    expect(entry).toMatchObject({ id: "researcher:historian", slug: "historian", updatedAt: "2026-12-02T10:00:00.000Z" });
    expect(() => accountResearchersWith(first, [{ path: "researchers/historian.md", content: null, expectedHash: "an older reading" }], new Date())).toThrow(/changed since it was read/);
    const removed = accountResearchersWith(first, [{ path: "researchers/historian.md", content: null, expectedHash: entry.updatedAt }], new Date("2026-12-02T11:00:00.000Z"));
    expect(removed.entries![0]).toMatchObject({ slug: "historian", text: "", deletedAt: "2026-12-02T11:00:00.000Z" });
    // Two copies diverged: the deletion is newer than the other copy's edit, and wins; an entry of either copy is never lost.
    const other = accountResearchersWith(undefined, [{ path: "researchers/scientist.md", content: serializeResearcher({ ...builtin("scientist"), enabled: true }), expectedHash: null }], new Date("2026-12-02T10:30:00.000Z"));
    const merged = mergeAccountResearchers(removed, first, other)!;
    expect(merged.entries!.map((item) => [item.slug, Boolean(item.deletedAt)])).toEqual([["historian", true], ["scientist", false]]);
    expect(() => accountResearchersWith(undefined, [{ path: "researchers/../x.md", content: "x", expectedHash: null }], new Date())).toThrow(/not the file of a researcher/);
  });
});
