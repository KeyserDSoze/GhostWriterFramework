import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, designSnapshotChange, outlineChapterPath, readDesignSnapshot, serializeOutlineBook, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// Phase 4 of #108 in the Studio: the versions of the Synopsis and the Bible, kept when the author asks (and before a restore), compared with the files as they are, and
// restored only once confirmed.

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
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { OutlinePage } from "@/pages/OutlinePage";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/planning/studio"]}>
      <Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string>) {
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

const entry = (number: number, body: string) => serializeOutlineChapter({ number, title: `Chapter ${number}`, body, origin: "author" });
const BIBLE_WORLD = "---\ntype: bible\nid: bible:world\nrules:\n  - Glass breaks.\n---\n";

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

afterEach(() => cleanup());

/** The versions, in their closed part of the Studio: opened as the author opens it, then read. */
const history = async () => {
  const disclosure = await waitFor(() => {
    const found = document.querySelector<HTMLElement>("#studio-versions");
    if (!found) throw new Error("no Studio yet");
    return found;
  });
  const toggle = disclosure.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  expect(toggle, "closed until the author opens it").toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveTextContent(t("design.studio.tools.versions.title"));
  expect(disclosure.querySelector("[data-design-history]"), "and not read while closed").toBeNull();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-design-history]");
    if (!found) throw new Error("no history yet");
    return found;
  });
};
const versionsIn = (store: MemoryBookStore) => [...store.files.keys()].filter((path) => path.startsWith("history/design/")).sort();

describe("the versions of the Synopsis and the Bible", () => {
  it("are kept when the author asks, with the files of the Synopsis and the Bible, the newest first", async () => {
    const older = designSnapshotChange([{ path: OUTLINE_BOOK_FILE, content: serializeOutlineBook({ body: `${IDEA} Before.`, origin: "author" }) }], { at: "2026-11-01T12:00:00.000Z", reason: "restore" })!;
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), [outlineChapterPath(1)]: entry(1, "One."), "bible/world.md": BIBLE_WORLD, [older.path]: older.content! });
    const section = await history();
    await waitFor(() => expect(section.querySelectorAll("[data-history-version]")).toHaveLength(1));
    fireEvent.click(within(section).getByRole("button", { name: t("design.history.save") }));
    await waitFor(() => expect(section.querySelector("[data-history-outcome='saved']")).not.toBeNull());
    await waitFor(() => expect(section.querySelectorAll("[data-history-version]")).toHaveLength(2));
    expect([...section.querySelectorAll("[data-history-version]")].map((item) => item.getAttribute("data-history-version"))).toEqual(["request", "restore"]);
    const saved = versionsIn(mocks.store).map((path) => readDesignSnapshot(mocks.store.files.get(path))!).find((snapshot) => snapshot.reason === "request")!;
    expect(Object.keys(saved.files)).toEqual(["bible/world.md", "outline/book.md", "outline/chapters/001.md"]);
  });

  it("are compared with the files as they are now, file by file, and restored only once the author confirms, keeping the files as they were in a version first", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), [outlineChapterPath(1)]: entry(1, "One."), "bible/world.md": BIBLE_WORLD });
    const section = await history();
    fireEvent.click(within(section).getByRole("button", { name: t("design.history.save") }));
    await waitFor(() => expect(section.querySelectorAll("[data-history-version]")).toHaveLength(1));
    // Meanwhile chapter 1 is rewritten and chapter 2 is added.
    const one = await mocks.store.read(outlineChapterPath(1));
    await mocks.store.commit([{ path: outlineChapterPath(1), content: entry(1, "One, rewritten."), expectedHash: one!.hash }, { path: outlineChapterPath(2), content: entry(2, "Two."), expectedHash: null }], "The author writes");
    const version = section.querySelector<HTMLElement>("[data-history-version]")!;
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.compare") }));
    await waitFor(() => expect(version).toHaveTextContent(t("design.history.differences", { count: 2 })));
    expect([...version.querySelectorAll("[data-history-item]")].map((item) => [item.getAttribute("data-history-item"), item.querySelector("code")?.textContent])).toEqual([["changed", "outline/chapters/001.md"], ["removed", "outline/chapters/002.md"]]);
    fireEvent.click(within(version.querySelector<HTMLElement>("[data-history-item='changed']")!).getByText("outline/chapters/001.md"));
    expect(version.querySelector("[data-history-item='changed']")).toHaveTextContent("One, rewritten.");
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.restore") }));
    await waitFor(() => expect(within(version).getByText(t("design.history.ask", { count: 2 })), "the question takes the focus of the button it replaces").toHaveFocus());
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.cancel") }));
    await waitFor(() => expect(within(version).getByRole("button", { name: t("design.history.restore") }), "and gives it back when the author lets it be").toHaveFocus());
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.restore") }));
    expect(mocks.store.files.get(outlineChapterPath(2)), "nothing is written before the confirmation").toBeDefined();
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.confirm") }));
    await waitFor(() => expect(section.querySelector("[data-history-outcome='restored']")).toHaveTextContent(t("design.history.outcome.restored", { count: 2 })));
    expect(section.querySelector("[data-history-outcome='restored']"), "the outcome has the focus once the confirmation is gone").toHaveFocus();
    expect(mocks.store.files.get(outlineChapterPath(1))).toBe(entry(1, "One."));
    expect(mocks.store.files.has(outlineChapterPath(2))).toBe(false);
    const journal = mocks.store.files.get("outline/changes.yml")!;
    expect(journal, "the restore is a series of the journal of the Synopsis, by the author").toMatch(/by: author/);
    expect(journal).toContain("Restore the version of");
    const kept = versionsIn(mocks.store).map((path) => readDesignSnapshot(mocks.store.files.get(path))!);
    const before = kept.find((snapshot) => snapshot.reason === "restore")!;
    expect(before.files[outlineChapterPath(2)], "the files as they were before the restore are a version of their own").toBe(entry(2, "Two."));
  });

  it("list the newest twenty, and say how many older ones are kept in the folder", async () => {
    const versions = Object.fromEntries(Array.from({ length: 22 }, (_, index) => {
      const change = designSnapshotChange([{ path: OUTLINE_BOOK_FILE, content: serializeOutlineBook({ body: `${IDEA} ${index}`, origin: "author" }) }], { at: new Date(Date.UTC(2026, 10, 1 + index, 12)).toISOString(), reason: "request" })!;
      return [change.path, change.content!];
    }));
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), ...versions });
    const section = await history();
    await waitFor(() => expect(section.querySelectorAll("[data-history-version]")).toHaveLength(20));
    expect(section.querySelector("[data-history-older]")).toHaveTextContent(t("design.history.older", { count: 2, folder: "history/design/" }));
    expect(section.querySelector("[data-history-version] .font-medium")).toHaveTextContent(/22/);
  });

  it("say there is nothing to restore when a version is the files as they are", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), [outlineChapterPath(1)]: entry(1, "One.") });
    const section = await history();
    fireEvent.click(within(section).getByRole("button", { name: t("design.history.save") }));
    await waitFor(() => expect(section.querySelectorAll("[data-history-version]")).toHaveLength(1));
    const version = section.querySelector<HTMLElement>("[data-history-version]")!;
    fireEvent.click(within(version).getByRole("button", { name: t("design.history.compare") }));
    await waitFor(() => expect(version).toHaveTextContent(t("design.history.same")));
    expect(within(version).queryByRole("button", { name: t("design.history.restore") })).toBeNull();
  });
});
